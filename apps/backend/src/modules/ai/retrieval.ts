// === IMPORTS ===
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import {
  embedTexts,
  resolveEmbeddingConfig,
  toVectorLiteral,
  type EmbeddingConfig,
} from "./embeddings.js";
import {
  KNOWLEDGE_BASE,
  applyIntentBoost,
  isRelevantScore,
  searchKnowledge,
  tokenize,
  type KnowledgeArticle,
  type KnowledgeHit,
} from "./knowledge.js";
import { evaluateAiSurface } from "./data-policy.js";
import {
  applyCollectionWeight,
  collectionNameOf,
  collectionWeight,
  resolveCollectionScopes,
  type KnowledgeScopeSettings,
} from "./knowledgePolicy.js";

/**
 * Retrieval for the assistant.
 *
 * THREE MODES, ONE INTERFACE
 * - `lexical` (default) is the checked-in keyword scorer. It needs no database,
 *   no network and no extension, so it is the kill switch and the rollback.
 * - `hybrid` runs the keyword scorer and pgvector together: the keyword
 *   ranking is the spine and the vector ranking backfills it. This is the
 *   mode to run when the index is healthy.
 * - `vector` uses pgvector alone, for measuring whether the index is actually
 *   better than keywords. If it returns nothing, lexical answers.
 *
 * The assistant only ever calls `searchKnowledgeForAssistant`. Prompts, the
 * citation validator and the eval harness are unchanged by any of this.
 *
 * FAILURE IS NOT FATAL
 * A missing extension, an empty index, an unreachable embedder or a bad model
 * id all degrade to lexical retrieval. That is the same contract the rest of
 * the AI module has: the deterministic assistant keeps working.
 */

export type RetrievalMode = "lexical" | "hybrid" | "vector";

export interface RetrievalOutcome {
  hits: KnowledgeHit[];
  /** The mode that was requested. */
  mode: RetrievalMode;
  /** The mode that actually produced the result. */
  used: RetrievalMode;
  lexicalHits: number;
  vectorHits: number;
  latencyMs: number;
  error?: string;
  /** Uploaded documents that contributed to this result (they are lexical-only). */
  uploadedHits?: number;
}

/** Candidates pulled from each signal before the merge. */
const CANDIDATES_PER_SIGNAL = 20;

interface VectorRow {
  articleId: string;
  title: string;
  content: string;
  similarity: number;
  sourceType?: string;
  sourceRef?: string;
  contentHash?: string;
  updatedAt?: Date | string;
}

/** Normalise a raw lexical score into the 0..1 band vector hits use. */
export function normalizeRetrievalScore(score: number): number {
  if (score <= 0) return 0;
  if (score <= 1) return Number(score.toFixed(4));
  return Number((score / (score + 10)).toFixed(4));
}

interface RetrievalConstraints {
  archivedArticleIds: Set<string>;
  uploadedCollections: Map<string, string>;
  collectionScopes: Map<string, boolean>;
  settings: KnowledgeScopeSettings;
}

function emptyConstraints(): RetrievalConstraints {
  return {
    archivedArticleIds: new Set(),
    uploadedCollections: new Map(),
    collectionScopes: new Map(),
    settings: {},
  };
}

/**
 * Load the admin-managed scope/staleness/weight rules and archived ids in one
 * pass. A database failure returns empty constraints so the checked-in KB
 * remains usable (the old fail-open behaviour for the optional corpus).
 */
async function loadRetrievalConstraints(
  now = new Date(),
): Promise<RetrievalConstraints> {
  try {
    const [setting, documents] = await Promise.all([
      prisma.aiSetting.findUnique({
        where: { key: "knowledge.settings" },
        select: { value: true },
      }),
      prisma.knowledgeDocument.findMany({
        select: {
          articleId: true,
          sourceType: true,
          category: true,
          updatedAt: true,
          archivedAt: true,
        },
      }),
    ]);
    const settings = (setting?.value ?? {}) as KnowledgeScopeSettings;
    const archivedArticleIds = new Set<string>();
    const uploads: Array<{
      articleId: string;
      category: string | null;
      updatedAt: Date;
    }> = [];
    const uploadedCollections = new Map<string, string>();
    for (const doc of documents) {
      if (doc.archivedAt) {
        archivedArticleIds.add(doc.articleId);
        continue;
      }
      if (doc.sourceType !== "kb") {
        uploads.push({
          articleId: doc.articleId,
          category: doc.category,
          updatedAt: doc.updatedAt,
        });
        uploadedCollections.set(doc.articleId, collectionNameOf(doc.category));
      }
    }
    return {
      archivedArticleIds,
      uploadedCollections,
      collectionScopes: resolveCollectionScopes(uploads, settings, now),
      settings,
    };
  } catch {
    return emptyConstraints();
  }
}

/**
 * Remove archived articles and collections explicitly/exclusively out of scope
 * from any candidate list (built-in lexical, uploaded lexical, or vector).
 */
function filterRetrievableHits(
  hits: KnowledgeHit[],
  constraints: RetrievalConstraints,
): KnowledgeHit[] {
  return hits.filter((hit) => {
    if (constraints.archivedArticleIds.has(hit.article.id)) return false;
    const collection = constraints.uploadedCollections.get(hit.article.id);
    if (collection && constraints.collectionScopes.get(collection) === false) {
      return false;
    }
    return true;
  });
}

function combineLexicalHits(
  builtIn: KnowledgeHit[],
  uploaded: KnowledgeHit[],
  limit: number,
): KnowledgeHit[] {
  if (uploaded.length === 0) return builtIn.slice(0, Math.max(1, limit));
  return [...builtIn, ...uploaded]
    .sort(
      (left, right) =>
        normalizeRetrievalScore(right.score) -
          normalizeRetrievalScore(left.score) ||
        left.article.id.localeCompare(right.article.id),
    )
    .slice(0, Math.max(1, limit));
}

/**
 * Lexical search across admin-uploaded / custom documents stored in the
 * knowledge tables. Built-in corpus articles still come from `knowledge.ts`
 * (so the golden set is deterministic without a database); this adds the
 * documents an admin manages in the AI Support Center, honouring collection
 * scope, staleness and weights from `knowledge.settings`.
 */
export async function searchUploadedKnowledge(
  query: string,
  limit: number,
  loadedConstraints?: RetrievalConstraints,
): Promise<KnowledgeHit[]> {
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (queryTokens.length === 0) return [];
  try {
    const constraints = loadedConstraints ?? (await loadRetrievalConstraints());
    const documents = await prisma.knowledgeDocument.findMany({
      where: {
        archivedAt: null,
        status: { in: ["INDEXED", "PROCESSING"] },
        sourceType: { not: "kb" },
      },
      include: {
        chunks: { orderBy: { chunkIndex: "asc" }, take: 8 },
      },
      take: 250,
    });
    const hits: KnowledgeHit[] = [];
    for (const doc of documents) {
      const content =
        doc.content && doc.content.trim().length > 0
          ? doc.content
          : doc.chunks.map((chunk) => chunk.content).join("\n");
      const titleTokens = new Set(tokenize(doc.title));
      const bodyTokens = new Set(tokenize(`${doc.title}\n${content}`));
      let matched = 0;
      let titleMatched = false;
      for (const token of queryTokens) {
        if (bodyTokens.has(token)) matched += 1;
        if (titleTokens.has(token)) titleMatched = true;
      }
      if (matched === 0) continue;
      const collection = collectionNameOf(doc.category);
      if (constraints.collectionScopes.get(collection) === false) continue;
      const coverage = matched / queryTokens.length;
      const rawScore = Math.min(1, coverage + (titleMatched ? 0.15 : 0));
      const score = applyCollectionWeight(
        rawScore,
        collectionWeight(constraints.settings, doc.category),
      );
      hits.push({
        article: {
          id: doc.articleId,
          title: doc.title,
          tags: doc.category ? [doc.category] : [],
          body: content,
          sourceType: doc.sourceType,
          sourceRef: doc.sourceRef,
          contentHash: doc.contentHash,
          updatedAt: doc.updatedAt.toISOString(),
        },
        score: Number(score.toFixed(4)),
      });
    }
    hits.sort(
      (left, right) =>
        right.score - left.score ||
        left.article.id.localeCompare(right.article.id),
    );
    return hits.slice(0, Math.max(1, limit));
  } catch {
    // The assistant must never fail because the optional database corpus is
    // unavailable; tests without a database fall through to the built-ins.
    return [];
  }
}

/** The mode the operator asked for, before the external-data policy is applied. */
export function requestedRetrievalMode(): RetrievalMode {
  const mode = env.AI_RETRIEVAL_MODE;
  return mode === "hybrid" || mode === "vector" ? mode : "lexical";
}

/**
 * The mode that may actually run. Hybrid/vector query embedding is an external
 * transmission of member text, so it stays off until explicitly approved.
 */
export function retrievalMode(): RetrievalMode {
  return retrievalStatus().effective;
}

export function retrievalStatus(): {
  requested: RetrievalMode;
  effective: RetrievalMode;
  blockedReason: string | null;
} {
  const requested = requestedRetrievalMode();
  if (requested === "lexical") {
    return { requested, effective: "lexical", blockedReason: null };
  }
  const policy = evaluateAiSurface("query_embedding");
  if (!policy.allowed) {
    return { requested, effective: "lexical", blockedReason: policy.reason };
  }
  if (!resolveEmbeddingConfig()) {
    return {
      requested,
      effective: "lexical",
      blockedReason:
        "embeddings are not configured (AI_EMBEDDING_MODEL or the embedding provider key is missing)",
    };
  }
  return { requested, effective: requested, blockedReason: null };
}

/**
 * Startup visibility for a requested retrieval mode that cannot actually run.
 * Lexical is the documented fallback, so this is a warning, not a crash (the
 * production safety check remains the boot-time failure).
 */
export function logRetrievalPreflight(): void {
  const status = retrievalStatus();
  if (status.requested !== "lexical" && status.effective === "lexical") {
    logger.warn(
      {
        ai: {
          requested: status.requested,
          effective: status.effective,
          reason: status.blockedReason,
        },
      },
      "ai.retrieval.degraded",
    );
  }
}

function articleFor(
  articleId: string,
  title: string,
  content: string,
  metadata?: {
    sourceType?: string;
    sourceRef?: string;
    contentHash?: string;
    updatedAt?: string;
  },
): KnowledgeArticle {
  // A corpus id (kb article) keeps its canonical article; anything else (a
  // future FAQ or policy chunk) is reconstructed from the row. Either way the
  // citation id is the document's `articleId`, so the validator is untouched.
  const known = KNOWLEDGE_BASE.find((article) => article.id === articleId);
  if (known) return known;
  return { id: articleId, title, tags: [], body: content, ...metadata };
}

/**
 * Merge the two rankings with the keyword ranking as the spine.
 *
 * The keyword scorer is the reviewed ranking: it reads the Amharic, Oromo and
 * Tigrinya keywords this corpus is written with, and it is the one the golden
 * set was tuned against. The vector ranking is a recall net, not a second
 * opinion on order. Fusing by reciprocal rank gave the vector list equal say,
 * and on the 74-article corpus that put an unrelated article ahead of the
 * reviewed one often enough to drop MRR to 0.65 (keywords alone: 0.81,
 * measured 2026-12-08). So keyword hits keep their order and
 * vector-only hits fill the remaining slots: the fuse can add an article the
 * keywords missed, but it cannot demote one they found.
 */
export function mergeRankings(
  lexicalHits: KnowledgeHit[],
  vectorHits: KnowledgeHit[],
  limit: number,
): KnowledgeHit[] {
  const merged = [...lexicalHits];
  const seen = new Set(merged.map((hit) => hit.article.id));

  for (const hit of vectorHits) {
    if (merged.length >= Math.max(1, limit)) break;
    if (seen.has(hit.article.id)) continue;
    seen.add(hit.article.id);
    merged.push(hit);
  }

  return merged.slice(0, Math.max(1, limit));
}

/**
 * Nearest chunks by cosine distance, deduped to one hit per article.
 *
 * `e.model = $3` and `e.dimensions = $4` are not decoration: an index built
 * with a different embedding model is not comparable, and silently mixing two
 * vector spaces would return confident nonsense.
 */
async function searchVectors(
  query: string,
  limit: number,
  config: EmbeddingConfig,
): Promise<KnowledgeHit[]> {
  const [embedding] = await embedTexts([query], config, { inputType: "query" });
  if (!embedding) return [];

  const rows = await prisma.$queryRawUnsafe<VectorRow[]>(
    `
      SELECT d."articleId" AS "articleId",
             d."title"      AS "title",
             c."content"    AS "content",
             d."sourceType" AS "sourceType",
             d."sourceRef"  AS "sourceRef",
             d."contentHash" AS "contentHash",
             d."updatedAt"  AS "updatedAt",
             1 - (e."embedding" <=> $1::halfvec) AS "similarity"
      FROM "KnowledgeChunkEmbedding" e
      JOIN "KnowledgeChunk" c ON c."id" = e."chunkId"
      JOIN "KnowledgeDocument" d ON d."id" = c."documentId"
      WHERE e."model" = $3 AND e."dimensions" = $4
        AND d."archivedAt" IS NULL
        AND d."status" IN ('INDEXED', 'PROCESSING')
      ORDER BY e."embedding" <=> $1::halfvec
      LIMIT $2
    `,
    toVectorLiteral(embedding),
    CANDIDATES_PER_SIGNAL,
    config.model,
    config.dimensions,
  );

  const seen = new Set<string>();
  const hits: KnowledgeHit[] = [];
  for (const row of rows) {
    if (seen.has(row.articleId)) continue;
    seen.add(row.articleId);
    hits.push({
      article: articleFor(row.articleId, row.title, row.content, {
        sourceType: row.sourceType,
        sourceRef: row.sourceRef,
        contentHash: row.contentHash,
        updatedAt:
          row.updatedAt instanceof Date
            ? row.updatedAt.toISOString()
            : row.updatedAt,
      }),
      score: Number(row.similarity),
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * Retrieve grounding articles for one assistant request.
 *
 * Never throws. A retrieval problem is logged and answered with whatever the
 * lexical scorer can find, which may be nothing — in that case the prompt tells
 * the model it has no article and it must not pretend otherwise.
 */
export async function searchKnowledgeForAssistant(
  query: string,
  limit: number,
  modeOverride?: RetrievalMode,
  audience?: "member" | "staff",
): Promise<RetrievalOutcome> {
  const startedAt = Date.now();
  const requested = modeOverride ?? requestedRetrievalMode();
  const policy = evaluateAiSurface("query_embedding");
  const policyBlocked = requested !== "lexical" && !policy.allowed;
  const mode: RetrievalMode = policyBlocked ? "lexical" : requested;
  const constraints = await loadRetrievalConstraints();
  const uploadedCount = (hits: KnowledgeHit[]) =>
    hits.filter((hit) => constraints.uploadedCollections.has(hit.article.id)).length;

  const lexicalSearch = async (limit: number) => {
    const uploaded = await searchUploadedKnowledge(query, limit, constraints);
    const builtIn = filterRetrievableHits(searchKnowledge(query, limit), constraints);
    return {
      hits: combineLexicalHits(builtIn, uploaded, limit),
      uploaded,
    };
  };

  /** Staff-only articles are never returned to members. */
  const filterByAudience = (hits: KnowledgeHit[]): KnowledgeHit[] => {
    if (audience === "member") {
      return hits.filter((hit) => hit.article.audience !== "staff");
    }
    return hits;
  };

  if (mode === "lexical" || query.trim() === "") {
    const { hits } = await lexicalSearch(Math.max(1, limit));
    const relevant = hits
      .filter((hit) => isRelevantScore(hit.score))
      .filter((hit) => filterByAudience([hit]).length > 0);
    return {
      hits: relevant,
      mode,
      used: "lexical",
      lexicalHits: relevant.length,
      vectorHits: 0,
      uploadedHits: uploadedCount(relevant),
      latencyMs: Date.now() - startedAt,
      ...(policyBlocked ? { error: policy.reason ?? "query embeddings blocked" } : {}),
    };
  }

  const config = resolveEmbeddingConfig();
  if (!config) {
    const { hits } = await lexicalSearch(Math.max(1, limit));
    const relevant = hits.filter((hit) => isRelevantScore(hit.score));
    const outcome: RetrievalOutcome = {
      hits: relevant,
      mode,
      used: "lexical",
      lexicalHits: relevant.length,
      vectorHits: 0,
      uploadedHits: uploadedCount(relevant),
      latencyMs: Date.now() - startedAt,
      error: "embeddings not configured",
    };
    logRetrieval(outcome);
    return outcome;
  }

  let vectorHits: KnowledgeHit[] = [];
  let error: string | undefined;
  try {
    vectorHits = filterRetrievableHits(
      await searchVectors(query, CANDIDATES_PER_SIGNAL, config),
      constraints,
    );
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  const uploadedAll = await searchUploadedKnowledge(
    query,
    CANDIDATES_PER_SIGNAL,
    constraints,
  );
  const builtInLexical = filterRetrievableHits(
    searchKnowledge(query, CANDIDATES_PER_SIGNAL),
    constraints,
  );
  const lexicalHits = combineLexicalHits(
    builtInLexical,
    uploadedAll,
    CANDIDATES_PER_SIGNAL,
  );

  let hits: KnowledgeHit[];
  if (mode === "vector") {
    // A vector-only run that returns nothing is not an answer: fall back so an
    // unbuilt index cannot silence the assistant.
    if (vectorHits.length > 0) {
      // Uploaded documents are lexical-only until they are embedded by an
      // explicit indexing run. Reserve room so a relevant uploaded document is
      // still reachable in vector mode, then fill the rest from the vectors.
      const reserved = Math.min(uploadedAll.length, Math.floor(limit / 2));
      const primary = vectorHits.slice(0, Math.max(1, limit - reserved));
      const seen = new Set(primary.map((hit) => hit.article.id));
      const uploadedExtras = uploadedAll
        .filter((hit) => !seen.has(hit.article.id))
        .slice(0, Math.max(0, limit - primary.length));
      hits = applyIntentBoost([...primary, ...uploadedExtras], query).slice(0, limit);
    } else {
      hits = applyIntentBoost(lexicalHits.slice(0, limit), query).slice(0, limit);
    }
  } else {
    // The keyword ranking already carries the intent boost and the diversity
    // pass, so the merge must not re-sort it: a second boost can only disturb
    // an order that was chosen deliberately. Vector-only hits arrive after it
    // and are cut off by the limit.
    hits = mergeRankings(lexicalHits, vectorHits, CANDIDATES_PER_SIGNAL).slice(
      0,
      limit,
    );
  }

  hits = hits.filter((hit) => isRelevantScore(hit.score));
  hits = filterByAudience(hits);

  const outcome: RetrievalOutcome = {
    hits,
    mode,
    used: vectorHits.length > 0 ? mode : "lexical",
    lexicalHits: lexicalHits.length,
    vectorHits: vectorHits.length,
    uploadedHits: uploadedCount(hits),
    latencyMs: Date.now() - startedAt,
    ...(error ? { error } : {}),
  };
  logRetrieval(outcome);
  return outcome;
}

function logRetrieval(outcome: RetrievalOutcome): void {
  logger.info(
    {
      ai: {
        retrieval: {
          mode: outcome.mode,
          used: outcome.used,
          latencyMs: outcome.latencyMs,
          lexicalHits: outcome.lexicalHits,
          vectorHits: outcome.vectorHits,
          topScore: outcome.hits[0]?.score ?? 0,
          error: outcome.error,
        },
      },
    },
    "ai.retrieval.completed",
  );
}
