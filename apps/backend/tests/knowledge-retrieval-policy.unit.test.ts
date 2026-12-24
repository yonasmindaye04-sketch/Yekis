import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  aiSetting: { findUnique: vi.fn() },
  knowledgeDocument: { findMany: vi.fn() },
  $queryRawUnsafe: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));

import { env } from "../src/config/env.js";
import { searchKnowledge } from "../src/modules/ai/knowledge.js";
import { RETRIEVAL_CASES } from "../src/modules/ai/evals/golden.js";
import {
  applyCollectionWeight,
  collectionWeight,
  resolveCollectionScopes,
} from "../src/modules/ai/knowledgePolicy.js";
import { searchKnowledgeForAssistant } from "../src/modules/ai/retrieval.js";

const now = new Date("2026-12-24T00:00:00.000Z");

function uploadedDoc(overrides: Record<string, unknown> = {}) {
  return {
    articleId: "doc-fresh",
    sourceType: "custom",
    sourceRef: "admin-upload",
    contentHash: "abc123def4567890deadbeef",
    title: "Zzalpha Refund Guide",
    content: "zzalpha refund procedure for an approved request",
    category: "Support Operations",
    status: "INDEXED",
    archivedAt: null,
    updatedAt: new Date(now),
    chunks: [],
    ...overrides,
  };
}

beforeEach(() => {
  prismaMock.aiSetting.findUnique.mockReset();
  prismaMock.aiSetting.findUnique.mockResolvedValue(null);
  prismaMock.knowledgeDocument.findMany.mockReset();
  prismaMock.knowledgeDocument.findMany.mockResolvedValue([]);
  prismaMock.$queryRawUnsafe.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("knowledge collection policy", () => {
  it("resolves default scope, staleness, overrides and relaxations", () => {
    const docs = [
      {
        articleId: "fresh",
        category: "Support Operations",
        updatedAt: new Date(now.getTime() - 10 * 86_400_000),
      },
      {
        articleId: "old",
        category: "Legacy",
        updatedAt: new Date(now.getTime() - 200 * 86_400_000),
      },
    ];
    const defaults = resolveCollectionScopes(docs, {}, now);
    expect(defaults.get("Support Operations")).toBe(true);
    expect(defaults.get("Legacy")).toBe(false);

    const relaxed = resolveCollectionScopes(
      docs,
      { scopeRules: { restrictToBusinessCollections: false } },
      now,
    );
    expect(relaxed.get("Legacy")).toBe(true);

    const override = resolveCollectionScopes(
      docs,
      { collectionScopes: { Legacy: true, "Support Operations": false } },
      now,
    );
    expect(override.get("Legacy")).toBe(true);
    expect(override.get("Support Operations")).toBe(false);
  });

  it("bounds collection weights and ignores invalid values", () => {
    expect(collectionWeight({}, "Support Operations")).toBe(1);
    expect(
      collectionWeight(
        { collectionWeights: { "Support Operations": 0.5 } },
        "Support Operations",
      ),
    ).toBe(0.5);
    expect(
      collectionWeight({ collectionWeights: { Support: 100 } }, "Support"),
    ).toBe(4);
    expect(
      collectionWeight({ collectionWeights: { Support: -1 } }, "Support"),
    ).toBe(1);
    expect(applyCollectionWeight(1, 0.5)).toBe(0.5);
    expect(applyCollectionWeight(1, 4)).toBe(1);
  });
});

describe("retrieval honours knowledge settings and archive state", () => {
  it("finds a fresh uploaded document in lexical retrieval", async () => {
    prismaMock.knowledgeDocument.findMany.mockResolvedValue([uploadedDoc()]);
    const outcome = await searchKnowledgeForAssistant(
      "zzalpha refund procedure",
      4,
      "lexical",
    );
    expect(outcome.mode).toBe("lexical");
    const fresh = outcome.hits.find((hit) => hit.article.id === "doc-fresh");
    expect(fresh).toBeTruthy();
    expect(fresh?.article).toMatchObject({
      sourceType: "custom",
      sourceRef: "admin-upload",
      contentHash: "abc123def4567890deadbeef",
    });
    expect(outcome.uploadedHits).toBeGreaterThanOrEqual(1);
  });

  it("excludes a stale collection by default and includes it when explicitly scoped", async () => {
    const stale = uploadedDoc({
      articleId: "doc-stale",
      title: "Zzomega Legacy Article",
      content: "zzomega legacy content",
      category: "Legacy",
      updatedAt: new Date(now.getTime() - 200 * 86_400_000),
    });
    prismaMock.knowledgeDocument.findMany.mockResolvedValue([stale]);

    const excluded = await searchKnowledgeForAssistant(
      "zzomega legacy content",
      4,
      "lexical",
    );
    expect(excluded.hits.some((hit) => hit.article.id === "doc-stale")).toBe(false);

    prismaMock.aiSetting.findUnique.mockResolvedValue({
      value: { collectionScopes: { Legacy: true } },
    });
    const included = await searchKnowledgeForAssistant(
      "zzomega legacy content",
      4,
      "lexical",
    );
    expect(included.hits.some((hit) => hit.article.id === "doc-stale")).toBe(true);
  });

  it("excludes an upload when its collection is switched out of scope", async () => {
    prismaMock.knowledgeDocument.findMany.mockResolvedValue([uploadedDoc()]);
    prismaMock.aiSetting.findUnique.mockResolvedValue({
      value: { collectionScopes: { "Support Operations": false } },
    });
    const outcome = await searchKnowledgeForAssistant(
      "zzalpha refund procedure",
      4,
      "lexical",
    );
    expect(outcome.hits.some((hit) => hit.article.id === "doc-fresh")).toBe(false);
  });

  it("removes an archived built-in article from lexical answers", async () => {
    const feesCase = RETRIEVAL_CASES.find((testCase) =>
      testCase.expectIds.includes("fees"),
    );
    expect(feesCase).toBeTruthy();
    expect(
      searchKnowledge(feesCase!.query, 4).some((hit) => hit.article.id === "fees"),
    ).toBe(true);
    prismaMock.knowledgeDocument.findMany.mockResolvedValue([
      {
        articleId: "fees",
        sourceType: "kb",
        category: null,
        archivedAt: new Date(now),
        updatedAt: new Date(now),
        status: "ARCHIVED",
        title: "Fees",
        content: "archived",
        chunks: [],
      },
    ]);
    const outcome = await searchKnowledgeForAssistant(
      feesCase!.query,
      4,
      "lexical",
    );
    expect(outcome.hits.some((hit) => hit.article.id === "fees")).toBe(false);
  });

  it("filters archived documents in vector SQL and keeps uploaded docs reachable in vector mode", async () => {
    const originals = {
      provider: env.AI_EMBEDDING_PROVIDER,
      model: env.AI_EMBEDDING_MODEL,
      apiKey: env.AI_API_KEY,
      allow: env.AI_ALLOW_QUERY_EMBEDDINGS,
      dim: env.AI_EMBEDDING_DIM,
    };
    try {
      env.AI_EMBEDDING_PROVIDER = "openai";
      env.AI_EMBEDDING_MODEL = "test-embed";
      env.AI_API_KEY = "sk-test";
      env.AI_ALLOW_QUERY_EMBEDDINGS = true;
      env.AI_EMBEDDING_DIM = 2048;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          new Response(
            JSON.stringify({
              data: [{ embedding: Array.from({ length: 2048 }, () => 0.01) }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
      );
      prismaMock.$queryRawUnsafe.mockResolvedValue([
        {
          articleId: "auto-release",
          title: "Automatic release",
          content: "automatic release content",
          similarity: 0.95,
        },
      ]);
      prismaMock.knowledgeDocument.findMany.mockResolvedValue([
        uploadedDoc({
          articleId: "doc-vector",
          title: "Zzeta Uploaded Policy",
          content: "zzeta zzeta unique upload content",
        }),
      ]);

      const outcome = await searchKnowledgeForAssistant(
        "zzeta zzeta unique upload content",
        4,
        "vector",
      );
      const sql = String(prismaMock.$queryRawUnsafe.mock.calls[0]?.[0] ?? "");
      expect(sql).toContain('d."archivedAt" IS NULL');
      expect(outcome.mode).toBe("vector");
      expect(outcome.used).toBe("vector");
      expect(outcome.hits.some((hit) => hit.article.id === "auto-release")).toBe(true);
      expect(outcome.hits.some((hit) => hit.article.id === "doc-vector")).toBe(true);
      expect(outcome.uploadedHits).toBeGreaterThanOrEqual(1);
    } finally {
      env.AI_EMBEDDING_PROVIDER = originals.provider;
      env.AI_EMBEDDING_MODEL = originals.model;
      env.AI_API_KEY = originals.apiKey;
      env.AI_ALLOW_QUERY_EMBEDDINGS = originals.allow;
      env.AI_EMBEDDING_DIM = originals.dim;
    }
  });
});
