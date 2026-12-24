// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { chunkDocument, sha256, type DocumentChunk } from "./chunking.js";
import {
  EMBEDDING_DIMENSIONS,
  embedTexts,
  resolveEmbeddingConfig,
  toVectorLiteral,
  type EmbeddingConfig,
} from "./embeddings.js";
import { KNOWLEDGE_BASE } from "./knowledge.js";

/**
 * Ingestion for the retrieval index.
 *
 * WHAT THIS OWNS
 * - The pgvector table. It is created here, not in a Prisma migration, because
 *   `db:check-fresh` diffs a migrated database against `schema.prisma`; a table
 *   the schema cannot model would be permanent drift. The migration creates the
 *   two human-readable tables, and this CLI provisions the extension-dependent
 *   one only where an operator actually builds an index.
 * - Chunking, content hashing and the embed-when-changed cache.
 *
 * WHAT IT NEVER TOUCHES
 * Only the three `Knowledge*` tables. No user, contract, wallet or audit rows.
 */

/** Bumped when the chunker changes enough that old chunks must be re-embedded. */
export const CHUNKER_VERSION = "1";

const KB_SOURCE_REF = "apps/backend/src/modules/ai/knowledge.ts";

const VECTOR_TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS "KnowledgeChunkEmbedding" (
    "chunkId"      TEXT PRIMARY KEY,
    "embedding"    halfvec(${EMBEDDING_DIMENSIONS}) NOT NULL,
    "model"        TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "dimensions"   INTEGER NOT NULL,
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeChunkEmbedding_chunkId_fkey"
      FOREIGN KEY ("chunkId") REFERENCES "KnowledgeChunk"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
  )
`;

const VECTOR_INDEX_DDL = `
  CREATE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_hnsw_cosine"
    ON "KnowledgeChunkEmbedding"
    USING hnsw ("embedding" halfvec_cosine_ops)
`;

/**
 * Create the extension and its table if they are missing.
 *
 * `halfvec` rather than `vector`: pgvector's HNSW index rejects a full-precision
 * vector wider than 2000 dimensions, and the chosen NVIDIA embedder returns
 * 2048. Half precision keeps the index usable and costs a negligible amount of
 * recall at this scale. A host without pgvector fails here with a message that
 * says what to do, rather than leaving the operator to debug a missing relation
 * later.
 */
export async function ensureVectorStore(): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS vector`);
  } catch (err) {
    throw new Error(
      `pgvector is not available on this database (${err instanceof Error ? err.message : String(err)}). Install it (postgresql-16-pgvector or the pgvector/pgvector image) or keep AI_RETRIEVAL_MODE=lexical.`,
    );
  }
  await prisma.$executeRawUnsafe(VECTOR_TABLE_DDL);
  await prisma.$executeRawUnsafe(VECTOR_INDEX_DDL);
}

export interface IndexOptions {
  dryRun: boolean;
  force: boolean;
  /** `null` means every source; otherwise only these `sourceType` values. */
  sources: string[] | null;
  log: (line: string) => void;
}

export interface IndexSummary {
  documents: number;
  chunks: number;
  embedded: number;
  skipped: number;
  deletedChunks: number;
  /** Documents removed because the corpus no longer contains the article. */
  deletedDocuments: number;
}

interface PlannedDocument {
  articleId: string;
  sourceType: string;
  sourceRef: string;
  title: string;
  locale: string;
  contentHash: string;
  chunks: DocumentChunk[];
}

function planDocuments(): PlannedDocument[] {
  return KNOWLEDGE_BASE.map((article) => ({
    articleId: article.id,
    sourceType: "kb",
    sourceRef: KB_SOURCE_REF,
    title: article.title,
    locale: "en",
    contentHash: sha256(`${article.title}\n\n${article.body}`),
    chunks: chunkDocument({ title: article.title, body: article.body }),
  }));
}

const ADVISORY_LOCK_KEY = 8_723_111;

async function withIndexLock<T>(run: () => Promise<T>): Promise<T> {
  const rows = await prisma.$queryRawUnsafe<Array<{ locked: boolean }>>(
    `SELECT pg_try_advisory_lock($1) AS "locked"`,
    ADVISORY_LOCK_KEY,
  );
  if (rows[0]?.locked !== true) {
    throw new Error("Another indexer is already running (advisory lock held).");
  }
  try {
    return await run();
  } finally {
    await prisma.$executeRawUnsafe(
      `SELECT pg_advisory_unlock($1)`,
      ADVISORY_LOCK_KEY,
    );
  }
}

async function existingEmbeddingKeys(
  chunkIds: string[],
): Promise<Map<string, { model: string; modelVersion: string }>> {
  if (chunkIds.length === 0) return new Map();
  const placeholders = chunkIds.map((_, index) => `$${index + 1}`).join(", ");
  const rows = await prisma.$queryRawUnsafe<
    Array<{ chunkId: string; model: string; modelVersion: string }>
  >(
    `SELECT "chunkId", "model", "modelVersion" FROM "KnowledgeChunkEmbedding" WHERE "chunkId" IN (${placeholders})`,
    ...chunkIds,
  );
  return new Map(
    rows.map((row) => [
      row.chunkId,
      { model: row.model, modelVersion: row.modelVersion },
    ]),
  );
}

async function upsertEmbedding(
  chunkId: string,
  vector: number[],
  config: EmbeddingConfig,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO "KnowledgeChunkEmbedding"
        ("chunkId", "embedding", "model", "modelVersion", "dimensions")
      VALUES ($1, $2::halfvec, $3, $4, $5)
      ON CONFLICT ("chunkId") DO UPDATE SET
        "embedding"    = EXCLUDED."embedding",
        "model"        = EXCLUDED."model",
        "modelVersion" = EXCLUDED."modelVersion",
        "dimensions"   = EXCLUDED."dimensions",
        "createdAt"    = CURRENT_TIMESTAMP
    `,
    chunkId,
    toVectorLiteral(vector),
    config.model,
    CHUNKER_VERSION,
    config.dimensions,
  );
}

export interface DocumentIndexSummary {
  embedded: number;
  skipped: number;
  configured: boolean;
}

/**
 * Best-effort embedding index for one admin-uploaded/curated document.
 *
 * The upload/reindex endpoints call this after their chunk transaction. When
 * embeddings are not configured it returns immediately (the document remains
 * lexically searchable); when configured it uses the same model guard and
 * content-version cache as the built-in indexer. A failure is the caller's to
 * log: the document stays searchable lexically and can be reindexed again.
 */
export async function indexKnowledgeDocumentById(
  documentId: string,
  options: { force?: boolean } = {},
): Promise<DocumentIndexSummary> {
  const config = resolveEmbeddingConfig();
  if (!config) return { embedded: 0, skipped: 0, configured: false };
  const document = await prisma.knowledgeDocument.findUnique({
    where: { id: documentId },
    select: { id: true, articleId: true, archivedAt: true },
  });
  if (!document || document.archivedAt) {
    return { embedded: 0, skipped: 0, configured: true };
  }
  const chunks = await prisma.knowledgeChunk.findMany({
    where: { documentId },
    orderBy: { chunkIndex: "asc" },
    select: { id: true, content: true },
  });
  if (chunks.length === 0) {
    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { embeddingModel: null, embeddingVersion: null },
    });
    return { embedded: 0, skipped: 0, configured: true };
  }

  await ensureVectorStore();
  return withIndexLock(async () => {
    const known = await existingEmbeddingKeys(chunks.map((chunk) => chunk.id));
    const toEmbed: Array<{ chunkId: string; text: string }> = [];
    let skipped = 0;
    for (const chunk of chunks) {
      const current = known.get(chunk.id);
      const fresh =
        !options.force &&
        current !== undefined &&
        current.model === config.model &&
        current.modelVersion === CHUNKER_VERSION;
      if (fresh) skipped += 1;
      else toEmbed.push({ chunkId: chunk.id, text: chunk.content });
    }
    let embedded = 0;
    for (let offset = 0; offset < toEmbed.length; offset += config.batchSize) {
      const batch = toEmbed.slice(offset, offset + config.batchSize);
      const vectors = await embedTexts(
        batch.map((item) => item.text),
        config,
        { inputType: "passage" },
      );
      for (let index = 0; index < batch.length; index += 1) {
        const item = batch[index];
        const vector = vectors[index];
        if (!item || !vector) continue;
        await upsertEmbedding(item.chunkId, vector, config);
        embedded += 1;
      }
    }
    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: {
        embeddingModel: config.model,
        embeddingVersion: CHUNKER_VERSION,
      },
    });
    return { embedded, skipped, configured: true };
  });
}

/**
 * Build or refresh the index.
 *
 * `--dry-run` computes the plan without a database connection, so it is safe to
 * run anywhere and useful in a deployment checklist.
 */
export async function indexKnowledgeBase(
  options: IndexOptions,
): Promise<IndexSummary> {
  const summary: IndexSummary = {
    documents: 0,
    chunks: 0,
    embedded: 0,
    skipped: 0,
    deletedChunks: 0,
    deletedDocuments: 0,
  };

  const planned = planDocuments().filter(
    (document) =>
      options.sources === null || options.sources.includes(document.sourceType),
  );
  summary.documents = planned.length;
  summary.chunks = planned.reduce(
    (total, document) => total + document.chunks.length,
    0,
  );

  if (options.dryRun) {
    for (const document of planned) {
      options.log(
        `dry-run ${document.sourceType}:${document.articleId} — ${document.chunks.length} chunk(s)`,
      );
    }
    options.log(
      `dry-run plan: ${summary.documents} document(s), ${summary.chunks} chunk(s). Nothing was written.`,
    );
    return summary;
  }

  const config = resolveEmbeddingConfig();
  if (!config) {
    throw new Error(
      "Embeddings are not configured. Set AI_EMBEDDING_PROVIDER, AI_EMBEDDING_MODEL and an API key (AI_API_KEY or NVIDIA_API_KEY), or run with --dry-run.",
    );
  }

  await ensureVectorStore();

  return withIndexLock(async () => {
    // An article that was renamed or retired leaves its document, its chunks
    // and its vectors behind. This loop used to only upsert, so a stale id
    // stayed retrievable: "assistant-mini-me" was still a citation after the
    // corpus renamed the article to "assistant-yekis-bot", and a vector hit
    // could cite an article the code no longer had. Remove corpus documents
    // this run did not plan, before writing, so a renamed article is replaced
    // rather than doubled.
    if (
      planned.length > 0 &&
      (options.sources === null || options.sources.includes("kb"))
    ) {
      const plannedIds = planned.map((document) => document.articleId);
      const staleDocuments = await prisma.knowledgeDocument.findMany({
        where: {
          sourceType: "kb",
          sourceRef: KB_SOURCE_REF,
          articleId: { notIn: plannedIds },
        },
        select: { id: true, articleId: true },
      });
      if (staleDocuments.length > 0) {
        await prisma.knowledgeDocument.deleteMany({
          where: { id: { in: staleDocuments.map((document) => document.id) } },
        });
        summary.deletedDocuments = staleDocuments.length;
        for (const document of staleDocuments) {
          options.log(
            `removed kb:${document.articleId} — no longer in the corpus`,
          );
        }
      }
    }

    for (const document of planned) {
      const row = await prisma.knowledgeDocument.upsert({
        where: {
          articleId_sourceRef_locale: {
            articleId: document.articleId,
            sourceRef: document.sourceRef,
            locale: document.locale,
          },
        },
        create: {
          articleId: document.articleId,
          sourceType: document.sourceType,
          sourceRef: document.sourceRef,
          title: document.title,
          locale: document.locale,
          contentHash: document.contentHash,
          embeddingModel: config.model,
          embeddingVersion: CHUNKER_VERSION,
        },
        update: {
          title: document.title,
          contentHash: document.contentHash,
          embeddingModel: config.model,
          embeddingVersion: CHUNKER_VERSION,
        },
      });

      const existing = await prisma.knowledgeChunk.findMany({
        where: { documentId: row.id },
        select: { id: true, chunkIndex: true, contentHash: true },
      });
      const existingByIndex = new Map(
        existing.map((chunk) => [chunk.chunkIndex, chunk]),
      );

      const chunkIds: string[] = [];
      for (const chunk of document.chunks) {
        const current = existingByIndex.get(chunk.index);
        if (current) {
          if (current.contentHash !== chunk.contentHash) {
            await prisma.knowledgeChunk.update({
              where: { id: current.id },
              data: {
                content: chunk.content,
                tokenCount: chunk.tokenCount,
                contentHash: chunk.contentHash,
              },
            });
          }
          chunkIds.push(current.id);
        } else {
          const created = await prisma.knowledgeChunk.create({
            data: {
              documentId: row.id,
              chunkIndex: chunk.index,
              content: chunk.content,
              tokenCount: chunk.tokenCount,
              contentHash: chunk.contentHash,
            },
          });
          chunkIds.push(created.id);
        }
      }

      // A shorter document must not leave stale chunks (and stale vectors)
      // behind: they would keep surfacing text that no longer exists.
      const stale = existing.filter(
        (chunk) => chunk.chunkIndex >= document.chunks.length,
      );
      if (stale.length > 0) {
        await prisma.knowledgeChunk.deleteMany({
          where: { id: { in: stale.map((chunk) => chunk.id) } },
        });
        summary.deletedChunks += stale.length;
      }

      const known = await existingEmbeddingKeys(chunkIds);
      const toEmbed: Array<{ chunkId: string; text: string }> = [];
      for (const chunk of document.chunks) {
        const chunkId = chunkIds[chunk.index];
        if (!chunkId) continue;
        const current = known.get(chunkId);
        const fresh =
          !options.force &&
          current !== undefined &&
          current.model === config.model &&
          current.modelVersion === CHUNKER_VERSION;
        if (fresh) summary.skipped += 1;
        else toEmbed.push({ chunkId, text: chunk.content });
      }

      for (let offset = 0; offset < toEmbed.length; offset += config.batchSize) {
        const batch = toEmbed.slice(offset, offset + config.batchSize);
        const vectors = await embedTexts(
          batch.map((item) => item.text),
          config,
          { inputType: "passage" },
        );
        for (let index = 0; index < batch.length; index += 1) {
          const item = batch[index];
          const vector = vectors[index];
          if (!item || !vector) continue;
          await upsertEmbedding(item.chunkId, vector, config);
          summary.embedded += 1;
        }
      }

      options.log(
        `indexed kb:${document.articleId} — ${document.chunks.length} chunk(s), model ${config.model}`,
      );
    }

    options.log(
      `index complete: ${summary.documents} document(s), ${summary.chunks} chunk(s), ${summary.embedded} embedded, ${summary.skipped} unchanged, ${summary.deletedChunks} stale chunk(s) removed, ${summary.deletedDocuments} retired document(s) removed.`,
    );
    return summary;
  });
}
