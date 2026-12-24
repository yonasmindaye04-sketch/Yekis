import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  knowledgeDocument: { findUnique: vi.fn(), update: vi.fn() },
  knowledgeChunk: { findMany: vi.fn() },
  $queryRawUnsafe: vi.fn(),
  $executeRawUnsafe: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));

import { env } from "../src/config/env.js";
import { indexKnowledgeDocumentById } from "../src/modules/ai/indexer.js";

beforeEach(() => {
  prismaMock.knowledgeDocument.findUnique.mockReset();
  prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
    id: "doc-row-1",
    articleId: "doc.uploaded-abc123",
    archivedAt: null,
  });
  prismaMock.knowledgeDocument.update.mockReset();
  prismaMock.knowledgeDocument.update.mockResolvedValue({});
  prismaMock.knowledgeChunk.findMany.mockReset();
  prismaMock.knowledgeChunk.findMany.mockResolvedValue([
    { id: "chunk-1", content: "Uploaded policy content" },
  ]);
  prismaMock.$queryRawUnsafe.mockReset();
  prismaMock.$queryRawUnsafe.mockImplementation(async (sql: string) => {
    if (sql.includes("pg_try_advisory_lock")) return [{ locked: true }];
    if (sql.includes("SELECT \"chunkId\"")) return [];
    return [];
  });
  prismaMock.$executeRawUnsafe.mockReset();
  prismaMock.$executeRawUnsafe.mockResolvedValue(1);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uploaded-document embedding indexer", () => {
  it("returns immediately (lexical-only) when embeddings are not configured", async () => {
    const originals = {
      provider: env.AI_EMBEDDING_PROVIDER,
      embeddingProvider: env.AI_PROVIDER,
      model: env.AI_EMBEDDING_MODEL,
      apiKey: env.AI_API_KEY,
    };
    try {
      env.AI_EMBEDDING_PROVIDER = undefined;
      env.AI_PROVIDER = "none";
      const result = await indexKnowledgeDocumentById("doc-row-1");
      expect(result).toEqual({ embedded: 0, skipped: 0, configured: false });
      expect(prismaMock.knowledgeDocument.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
    } finally {
      env.AI_EMBEDDING_PROVIDER = originals.provider;
      env.AI_PROVIDER = originals.embeddingProvider;
      env.AI_EMBEDDING_MODEL = originals.model;
      env.AI_API_KEY = originals.apiKey;
    }
  });

  it("embeds uploaded chunks and marks the document's embedding model", async () => {
    const originals = {
      provider: env.AI_EMBEDDING_PROVIDER,
      model: env.AI_EMBEDDING_MODEL,
      apiKey: env.AI_API_KEY,
      baseUrl: env.AI_BASE_URL,
      dim: env.AI_EMBEDDING_DIM,
    };
    try {
      env.AI_EMBEDDING_PROVIDER = "openai";
      env.AI_EMBEDDING_MODEL = "test-embed";
      env.AI_API_KEY = "sk-test";
      env.AI_BASE_URL = undefined;
      env.AI_EMBEDDING_DIM = 2048;
      const fetchMock = vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [{ embedding: Array.from({ length: 2048 }, () => 0.02) }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await indexKnowledgeDocumentById("doc-row-1");
      expect(result).toEqual({ embedded: 1, skipped: 0, configured: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(
        prismaMock.$executeRawUnsafe.mock.calls.some((call) =>
          String(call[0]).includes('INSERT INTO "KnowledgeChunkEmbedding"'),
        ),
      ).toBe(true);
      expect(prismaMock.knowledgeDocument.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "doc-row-1" },
          data: expect.objectContaining({ embeddingModel: "test-embed" }),
        }),
      );
    } finally {
      env.AI_EMBEDDING_PROVIDER = originals.provider;
      env.AI_EMBEDDING_MODEL = originals.model;
      env.AI_API_KEY = originals.apiKey;
      env.AI_BASE_URL = originals.baseUrl;
      env.AI_EMBEDDING_DIM = originals.dim;
    }
  });
});
