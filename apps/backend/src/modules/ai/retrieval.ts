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
import { detectActionRequest, detectIntent, intentArticles } from "./intent.js";
import {
  KNOWLEDGE_BASE,
  applyIntentBoost,
  searchKnowledge,
  type KnowledgeArticle,
  type KnowledgeHit,
} from "./knowledge.js";

/**
 * Retrieval for the assistant.
 *
 * THREE MODES, ONE INTERFACE
 * - `lexical` (default) is the checked-in keyword scorer. It needs no database,
 *   no network and no extension, so it is the kill switch and the rollback.
 * - `hybrid` runs the keyword scorer and pgvector together and fuses the two
 *   rankings. This is the mode to run when the index is healthy.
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
}

/** Fusion constant from the reciprocal-rank-fusion paper. */
export const RRF_K = 60;

/** Candidates pulled from each signal before fusion. */
const CANDIDATES_PER_SIGNAL = 20;

interface VectorRow {
  articleId: string;
  title: string;
  content: string;
  similarity: number;
}

export function retrievalMode(): RetrievalMode {
  const mode = env.AI_RETRIEVAL_MODE;
  return mode === "hybrid" || mode === "vector" ? mode : "lexical";
}

function articleFor(
  articleId: string,
  title: string,
  content: string,
): KnowledgeArticle {
  // A corpus id (kb article) keeps its canonical article; anything else (a
  // future FAQ or policy chunk) is reconstructed from the row. Either way the
  // citation id is the document's `articleId`, so the validator is untouched.
  const known = KNOWLEDGE_BASE.find((article) => article.id === articleId);
  if (known) return known;
  return { id: articleId, title, tags: [], body: content };
}

/**
 * Fuse two ranked lists with reciprocal rank fusion.
 *
 * RRF needs no score calibration between a keyword count and a cosine
 * similarity, which is exactly why it is used here: the two numbers are not
 * comparable, but their ranks are.
 */
export function reciprocalRankFusion(
  lists: KnowledgeHit[][],
  limit: number,
  k = RRF_K,
): KnowledgeHit[] {
  const fused = new Map<string, KnowledgeHit>();

  for (const list of lists) {
    list.forEach((hit, rank) => {
      const contribution = 1 / (k + rank + 1);
      const existing = fused.get(hit.article.id);
      if (existing) existing.score += contribution;
      else fused.set(hit.article.id, { article: hit.article, score: contribution });
    });
  }

  return [...fused.values()]
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.article.id.localeCompare(right.article.id),
    )
    .slice(0, Math.max(1, limit));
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
             1 - (e."embedding" <=> $1::halfvec) AS "similarity"
      FROM "KnowledgeChunkEmbedding" e
      JOIN "KnowledgeChunk" c ON c."id" = e."chunkId"
      JOIN "KnowledgeDocument" d ON d."id" = c."documentId"
      WHERE e."model" = $3 AND e."dimensions" = $4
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
      article: articleFor(row.articleId, row.title, row.content),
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
/**
 * True when an article is one the detected intent points at.
 *
 * The lexical scorer boosts these articles, so they are the ones a described
 * situation is answered by. The fused ranking has to keep them.
 */
function isIntentArticle(articleId: string, query: string): boolean {
  const detection = detectIntent(query);
  if (intentArticles(detection.intent).includes(articleId)) return true;
  return detectActionRequest(query) && articleId === "limits";
}

export async function searchKnowledgeForAssistant(
  query: string,
  limit: number,
  modeOverride?: RetrievalMode,
): Promise<RetrievalOutcome> {
  const startedAt = Date.now();
  const mode = modeOverride ?? retrievalMode();

  if (mode === "lexical" || query.trim() === "") {
    const hits = searchKnowledge(query, limit);
    return {
      hits,
      mode,
      used: "lexical",
      lexicalHits: hits.length,
      vectorHits: 0,
      latencyMs: Date.now() - startedAt,
    };
  }

  const config = resolveEmbeddingConfig();
  if (!config) {
    const outcome: RetrievalOutcome = {
      hits: searchKnowledge(query, limit),
      mode,
      used: "lexical",
      lexicalHits: 0,
      vectorHits: 0,
      latencyMs: Date.now() - startedAt,
      error: "embeddings not configured",
    };
    outcome.lexicalHits = outcome.hits.length;
    logRetrieval(outcome);
    return outcome;
  }

  let vectorHits: KnowledgeHit[] = [];
  let error: string | undefined;
  try {
    vectorHits = await searchVectors(query, CANDIDATES_PER_SIGNAL, config);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  const lexicalHits = searchKnowledge(query, CANDIDATES_PER_SIGNAL);

  let hits: KnowledgeHit[];
  if (mode === "vector") {
    // A vector-only run that returns nothing is not an answer: fall back so an
    // unbuilt index cannot silence the assistant.
    hits =
      vectorHits.length > 0
        ? vectorHits.slice(0, limit)
        : lexicalHits.slice(0, limit);
    hits = applyIntentBoost(hits, query).slice(0, limit);
  } else {
    hits = reciprocalRankFusion(
      [lexicalHits, vectorHits].filter((list) => list.length > 0),
      limit,
    );
    // The fusion is built from ranks, so the intent boost that the keyword
    // scorer applies is lost in it. Put it back, and keep the article that
    // answers the described situation even when the fusion dropped it.
    const merged = [...hits];
    for (const hit of lexicalHits) {
      const alreadyPresent = merged.some(
        (item) => item.article.id === hit.article.id,
      );
      if (!alreadyPresent && isIntentArticle(hit.article.id, query)) {
        merged.push(hit);
      }
    }
    hits = applyIntentBoost(merged, query).slice(0, limit);
  }

  const outcome: RetrievalOutcome = {
    hits,
    mode,
    used: vectorHits.length > 0 ? mode : "lexical",
    lexicalHits: lexicalHits.length,
    vectorHits: vectorHits.length,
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
