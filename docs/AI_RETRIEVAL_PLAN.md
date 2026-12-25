# Vector Search & pgvector — Implementation Plan

Date: 2026-12-06
Status: **Stages 1–3 implemented; Stage 4 (corpus expansion) and Stage 5
(tickets) are not built.** See §0.1 for the exact split between what runs today
and what is still a plan. Phase 2 of [AI_AGENTS_PLAN.md](./AI_AGENTS_PLAN.md).
Scope: replace the in-memory keyword retriever behind the YekisBot assistant with a
Postgres/pgvector index, while keeping the citation contract and the deterministic
fallback intact.

Related: [AI_AGENTS_PLAN.md](./AI_AGENTS_PLAN.md) §4 Phase 2, §6 and §7;
[SYSTEM_DESIGN.md](./SYSTEM_DESIGN.md) §3.22 (the AI module), §3.8 (search);
[DATABASE.md](./DATABASE.md); [ARCHITECTURE.md](./ARCHITECTURE.md);
[COMPLIANCE_BLOCKERS.md](./COMPLIANCE_BLOCKERS.md).

---

## 0. One-paragraph summary

The assistant retrieves from 86 reviewed articles held in
`apps/backend/src/modules/ai/knowledge.ts` with a field-weighted keyword scorer.
That is enough to prove grounding and to gate it with tests, but it cannot hold
the FAQ, the policy documents or resolved tickets, and it fails on paraphrase and
on Amharic/Oromo/Tigrinya wording that does not share tokens with the article.
This plan stores chunk embeddings in Postgres with the `vector` extension, keeps
retrieval behind one function, and runs lexical + vector retrieval together
(hybrid) behind a feature flag that falls back to lexical. No new service, no new
dependency in the application process, and no change to the citation or eval
contract.

## 0.1 What is built today (verified) and what is not

**Knowledge-pack retrieval rules (2026-12-25).** The reviewed pack added 11 articles (14 total, three merged into existing `fees`, `disputes` and `reviews` entries) and introduced `searchKnowledge` rules that are now enforced: title, tags, keywords and reviewed `questions` are searchable (questions as phrases, not a bag of common words); low-signal tokens such as work/platform cannot select an article alone; broad platform questions route to `how-yekis-works`; a request for another member's contact data returns no article; results below `MIN_RELEVANCE_SCORE` are dropped; at most three articles are passed to any model prompt; the no-model path shows and cites one best article; and HIGH confidence requires the top match to clear `HIGH_CONFIDENCE_NORMALIZED`. A twelfth article, `dashboard-pipeline` (from the Pipeline-view brief), makes "what does the pipeline option do in the dashboard" return **The Pipeline view** rather than the generic dashboard-numbers article; `workspace-navigation` no longer owns that question. `eval:assistant --retrieval-only` now runs 89 cases at recall@4 **1.00** / MRR **0.84** (lexical). `tests/knowledge-pack.unit.test.ts` covers the pack's test questions and the Pipeline question.

**Retrieval policy enforcement (PR-7, 2026-12-24).** `searchKnowledgeForAssistant()` now loads `knowledge.settings` and enforces collection scope/staleness/weights for uploaded documents: a collection is stale when its newest document is older than 180 days; stale collections are out of scope by default; `collectionScopes[name]` overrides the default; `restrictToBusinessCollections=false` relaxes the default; `collectionWeights[name]` multiplies the lexical score (bounded). Archived `KnowledgeDocument` rows are removed from lexical candidates and from vector SQL (`archivedAt IS NULL`, `status IN ('INDEXED', 'PROCESSING')`), so archiving an indexed built-in or uploaded article removes it on the next request. Uploaded documents are embedded best-effort after upload/reindex when an embedding provider is configured (`indexKnowledgeDocumentById` in `indexer.ts`); when no provider is configured, or before the pass completes, they remain lexically searchable and are still included in lexical, hybrid and vector modes. `retrieval-test` reports `uploadedHits` and `uploadedLexicalOnly` (true while any returned upload has no completed embedding). The golden built-in corpus has no collection metadata and is controlled only by the archived-id filter.

| Piece | State | Where |
|---|---|---|
| `KnowledgeDocument` / `KnowledgeChunk` tables + migration | **Built** | `prisma/schema.prisma`, `migrations/20261206140000_pgvector_knowledge_index` |
| `KnowledgeChunkEmbedding` (`halfvec(2048)`, HNSW cosine) | **Built, provisioned by the indexer** | `src/modules/ai/indexer.ts` (`ensureVectorStore`) |
| Chunking with title prefix, overlap and content hashes | **Built** | `src/modules/ai/chunking.ts` |
| Embedding client (Gemini, OpenAI, NVIDIA; batching, 429/5xx retry, width check) | **Built** | `src/modules/ai/embeddings.ts` |
| `ai:index` ingestion CLI (`--dry-run`, `--force`, `--source`) | **Built** | `scripts/index-knowledge.ts` |
| Hybrid / vector retrieval behind `AI_RETRIEVAL_MODE`, keyword-spine merge with vector backfill, lexical fallback | **Built** | `src/modules/ai/retrieval.ts` |
| Recall@4 / MRR metrics and `eval:assistant --retrieval-only` | **Built** | `evals/harness.ts`, `scripts/eval-assistant.ts` |
| FAQ / policy corpus, `faq.*` and `policy.*` ids | **Not built** (Stage 4) | — |
| Ticket and dispute ingestion, redaction pipeline | **Not built** (Stage 5, gated on a written PII decision) | — |
| HNSW / chunk-size tuning | **Not built** (Stage 6, needs a larger corpus) | — |

The default remains `AI_RETRIEVAL_MODE=lexical`. Hybrid retrieval is opt-in, and
an environment without pgvector keeps working exactly as before.

**Verified live on 2026-12-08** against a `pgvector/pgvector:pg16` database and
NVIDIA NIM: `ai:index` holds **74 documents / 74 chunks** (51 embedded, 23
unchanged on the run before this one); a run after an article was renamed removed
**1 retired document** and reported `0 stale chunk(s)`; `--retrieval-only`
reported recall@4 **1.00** / MRR **0.81** in both lexical and hybrid mode over the
**67-case** golden set. Stage 3's exit criterion (recall@4 ≥ 0.90) is met on this
corpus; it still needs a run on the deployment's managed Postgres before
production enablement.

---

**Citation provenance (PR-8, 2026-12-24).** Database-backed/uploaded hits carry `sourceType`, `sourceRef`, `contentHash` (exposed as citation/evidence `version`, first 16 chars) and `updatedAt` (effective update date). Policy citations and agent policy evidence pass these fields through; stale/archived documents are filtered from retrieval before citations are validated, so superseded/archived sources are not cited. The original 74-article KB has no per-article dates and is identified by its stable ids; the 11 knowledge-pack articles added on 2026-12-25 carry `updatedAt: 2026-12-25`.

## 1. What already works (do not rebuild)

| Piece | Where | Why it stays |
|---|---|---|
| Retrieval interface `searchKnowledge(query, topK): KnowledgeHit[]` | `apps/backend/src/modules/ai/knowledge.ts` | Prompts, orchestration and evals depend on it. The vector index is an implementation behind it, not a parallel path. |
| Stable citation ids (`escrow-flow`, `auto-release`, …) | `knowledge.ts`, `schemas.ts` | The anti-hallucination check validates ids against what was retrieved. Chunking must preserve article-level ids. |
| Zod output contracts + `invalidCitations()` / `sanitiseSources()` | `apps/backend/src/modules/ai/schemas.ts` | Unchanged by retrieval. |
| Replay eval harness | `apps/backend/src/modules/ai/evals/` | Extended with recall metrics; still no key and no network in CI. |
| Deterministic fallback | `service.ts`, `chat.service.ts` | A missing extension, a down embedder or a bad index must degrade to today's behaviour. |
| Postgres | `docker-compose.yml`, `infra/postgres/` | Already deployed and backed up. This is the whole argument. |

The articles remain the **seed corpus**. They are not deleted when the index
lands; they are the source of truth that is embedded, and the lexical scorer stays
as the always-available fallback. `ai:index` is built from all of them and now
holds **74 documents / 74 chunks** (51 embedded, 23 unchanged, 1 retired document
removed) after the corpus grew for full platform coverage.

---

## 2. Why Postgres/pgvector (and what is rejected)

| Option | Verdict | Reason |
|---|---|---|
| **pgvector in the existing Postgres** | **Chosen** | One extension in an image we already run. Backups, migrations, retention and access rules already exist. No new service to secure, monitor or place on AletCloud. |
| OpenSearch | Rejected for retrieval | Optional in this repo, unauthenticated in the current compose, and job search does not use it. Adding a second index for the assistant would create a second thing to operate for no functional gain. |
| Chroma / Qdrant / Pinecone | Rejected | A new datastore and, for Pinecone, a cross-border vendor holding member text. Contradicts the residency note in `AI_AGENTS_PLAN.md` §6. |
| Client-side embeddings | Rejected | Would put a provider key and the corpus in the SPA. The key is server-side only by design. |
| A vector table in a separate database | Rejected | Joins to chunk metadata would cross a network boundary; Postgres gives transactional ingestion for free. |

The precedent is already in the repo: `searchIndex.service.ts` uses plain `fetch`
instead of a client package, and OpenSearch is optional. The same reasoning applies
to embeddings and SQL.

---

## 3. Constraints this plan must respect

1. **Migrations are additive and non-destructive.** `prisma migrate reset`,
   `db push` and seeding are never part of this work on a non-scratch database
   (see `AGENTS.md`, Database safety). `db:check-fresh` must keep passing: the
   schema is built from migrations alone.
2. **Prisma cannot type `vector`.** `Unsupported("vector(1024)")` is readable only
   through `$queryRaw`/`$executeRaw`. Keep the embedding in its own table so every
   human-readable read stays on the normal Prisma client.
3. **The citation contract cannot change.** A cited id names an article, not a
   chunk. Chunks carry a parent `articleId`; retrieval returns the parent.
4. **No key, no network in CI.** Unit tests and the replay harness must run with
   the extension present but no embedding provider configured, using a fixed
   fixture set.
5. **PII is not corpus by default.** Support threads contain names, phones and
   evidence. Ingesting them is a separate, explicitly gated decision, and any
   ticket retrieval must re-check conversation membership at request time — the
   same rule that governs `authorizeAttachmentAccess`.
6. **Free inference is not a residency answer.** NVIDIA's NIM embedders are
   convenient for development; production embeddings follow the same PDPP decision
   as the chat provider in `AI_AGENTS_PLAN.md` §6.
7. **No new npm dependency for the vector path.** `pg`/Prisma raw SQL plus plain
   `fetch` for the embedding endpoint. The lockfile gate stays green.
8. **Rollback is an env change, not a deploy.** The lexical path is always
   compiled in.

---

## 4. Target architecture

```
ingestion (offline CLI)                     request (chat.service.ts)
  documents -> chunk -> embed -> upsert       query -> embed -> hybrid top-k
        | | | | |
        v          v         v                    v           v
   source text   KnowledgeChunk rows        lexical scorer  pgvector cosine
   (Markdown,    (content, hash, ids,       (knowledge.ts)  ($queryRaw)
    KB articles)  embedding, model)                 \        /
                                                     v      v
                                            keyword spine + vector backfill
                                                       |
                                                       v
                                                 KnowledgeHit[]
```

### 4.1 Schema (as built)

```prisma
/// One embeddable slice of a reviewed source. The human-readable text lives
/// here; the vector lives in a companion table because Prisma cannot type it.
model KnowledgeDocument {
  id          String   @id @default(cuid())
  /// Stable citation id, e.g. "auto-release" or "faq.escrow.release".
  articleId   String
  sourceType  String   // "kb" | "faq" | "policy" | "ticket" | "dispute"
  sourceRef   String   // file path, ticket id; provenance for review
  title       String
  locale      String   @default("en") // en | am | om | ti
  contentHash String   // sha256 of normalised text; re-embed only when changed
  embeddingModel String?
  embeddingVersion String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  chunks      KnowledgeChunk[]

  @@unique([articleId, sourceRef, locale])
  @@index([sourceType])
}

model KnowledgeChunk {
  id          String   @id @default(cuid())
  documentId  String
  document    KnowledgeDocument @relation(fields: [documentId], references: [id], onDelete: Cascade)
  chunkIndex  Int
  content     String   // the text that is embedded and shown to the model
  tokenCount  Int
  /// sha256(content) — lets a re-index skip unchanged chunks.
  contentHash String
  createdAt   DateTime @default(now())

  @@unique([documentId, chunkIndex])
  @@index([documentId])
}
```

**The vector table is provisioned by the indexer, not by the migration.** That is
a deliberate correction to the first draft of this plan. `db:check-fresh` builds a
database from migrations and diffs it against `schema.prisma`; Prisma cannot model
`vector`, so a migration-created embedding table would be permanent drift. Instead
`ensureVectorStore()` in `src/modules/ai/indexer.ts` runs this only when an
operator actually builds an index:

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS "KnowledgeChunkEmbedding" (
  "chunkId"      TEXT PRIMARY KEY REFERENCES "KnowledgeChunk"("id") ON DELETE CASCADE,
  "embedding"    halfvec(2048) NOT NULL,
  "model"        TEXT NOT NULL,
  "modelVersion" TEXT NOT NULL,
  "dimensions"   INTEGER NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- HNSW: no training pass, good recall/latency trade-off at this corpus size.
CREATE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_hnsw_cosine"
  ON "KnowledgeChunkEmbedding"
  USING hnsw ("embedding" halfvec_cosine_ops);
```

Notes:

- **`halfvec`, not `vector`.** pgvector's HNSW index rejects a full-precision
  vector wider than 2000 dimensions, and the chosen embedder returns 2048. Half
  precision keeps the index usable; on the 67-case golden set it measured
  recall@4 1.00 in both lexical and hybrid mode and MRR 0.81 in both. This needs pgvector ≥ 0.7
  (the image ships 0.8.7).
- **Dimensions are pinned per index.** The column is `halfvec(2048)` because the
  chosen NVIDIA embedder returns 2048 dimensions. A model with a different width
  needs a new column or table plus a re-index; mixing widths in one column is not
  allowed by pgvector. `dimensions` is stored so a write with the wrong width is
  caught, and the retrieval query filters on it.
- **HNSW over IVFFlat.** IVFFlat needs a representative sample to build lists and
  retrains on growth; HNSW has no training step and better recall for a corpus
  this size. If the corpus stays under a few thousand chunks, an exact scan
  (no index) is also acceptable and simpler — measure before tuning.
- **Cosine distance** (`<=>`, `halfvec_cosine_ops`) because embeddings are
  normalised; cosine is scale-invariant and matches what the providers document.
- **`articleId` is the citation unit.** Several chunks share it; the retriever
  dedupes to the best chunk per article and returns the article-level id.

### 4.2 Embedding provider (as built)

Embeddings live in `modules/ai/embeddings.ts`, separate from `provider.ts` because
generation is a per-request path with a deterministic fallback, while embeddings
are a batch/query path whose failure must never break a chat.

```ts
export interface EmbeddingConfig {
  provider: "gemini" | "openai" | "nvidia";
  model: string;
  dimensions: number;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  batchSize: number;
}

export async function embedTexts(
  texts: string[],
  config?: EmbeddingConfig | null,
  options?: { inputType?: "query" | "passage" },
): Promise<number[][]>;
```

- Gemini: `POST {base}/models/{model}:batchEmbedContents`.
- OpenAI-compatible: `POST {base}/embeddings` with `input: string[]` and
  `dimensions`.
- NVIDIA NIM: `POST {base}/embeddings` with `input: string[]` and `input_type`
  (`query`/`passage`), **without** `dimensions` — the NIM endpoints reject unknown
  fields. Verified at the time of writing:
  `nvidia/nemotron-3.5-embed-1b` returns 2048 dimensions and
  `nvidia/nemotron-3.5-embed-8b` returns 4096; the column is built for the former.
- Batching: `AI_EMBEDDING_BATCH` inputs per request, retry `429`/`5xx` with capped
  exponential backoff, never retry a `4xx` schema error, and reject a vector whose
  width does not match `AI_EMBEDDING_DIM`.
- Cache: skip any chunk whose `contentHash` already has an embedding for the same
  `(model, modelVersion)`.

Env (validated the same way as the chat provider, blank = unset, production
refuses half-configuration when the mode is not lexical):

| Variable | Default | Meaning |
|---|---|---|
| `AI_EMBEDDING_PROVIDER` | follows `AI_PROVIDER` | `gemini` \| `openai` \| `nvidia` |
| `AI_EMBEDDING_MODEL` | **none — required** | A width cannot be guessed safely, so there is no default |
| `AI_EMBEDDING_DIM` | `2048` | Must match the `halfvec(2048)` column; production refuses anything else |
| `AI_EMBEDDING_BATCH` | `32` | Inputs per request (max 128) |
| `AI_RETRIEVAL_MODE` | `lexical` | `lexical` \| `hybrid` \| `vector` |

`AI_RETRIEVAL_MODE=lexical` is the default. It is the kill switch and the
rollback, and it means an empty index cannot take the assistant down. When the
mode is not lexical, production requires the provider, the model and a key
(`AI_API_KEY` or `NVIDIA_API_KEY`) at boot rather than silently serving lexical
while claiming hybrid.

### 4.3 Chunking (as built)

- `chunkDocument()` splits on blank lines (paragraphs), keeps paragraphs together
  up to ~512 estimated tokens, splits an oversized paragraph on sentences, then
  hard-splits anything still over the limit. 64-token overlap carries the tail of
  one chunk into the next so a fact split across a boundary is still retrievable.
- Every chunk is prefixed with the article title ("Automatic release — …"), because
  the title carries the topic that the body may only imply.
- `estimateTokens()` uses the character count, weighted for Ethiopic script
  (`chars / 3` vs `chars / 4`), so Amharic text is not systematically under-counted.
  It sizes chunks only; it never feeds a bill or a limit check.
- `sourceType` and `sourceRef` are stored so a reviewer can trace a chunk to a file
  or ticket.
- Chunk content is hashed with SHA-256; an unchanged chunk is never re-embedded.

### 4.4 Hybrid retrieval (as built)

`searchKnowledgeForAssistant(query, topK)` in `src/modules/ai/retrieval.ts`:

```
lexical = searchKnowledge(query, k = 20)            // the keyword scorer
vector  = topKByCosine(embed(query), k = 20)        // $queryRaw
merged  = mergeRankings(lexical, vector, k = 20)    // keyword order, vector tail
return merged.slice(0, topK)                        // dedupe by articleId
```

- **Why both.** Vector search handles paraphrase and cross-language wording; the
  lexical scorer handles exact policy names, ids, numbers ("7 days", "7%") and
  rare tokens that embeddings blur.
- **Why the keyword ranking is the spine, not an equal vote.** Reciprocal rank
  fusion gave the vector list equal weight, and on the 74-article corpus an
  English-first embedder put unrelated articles ahead of the article the member
  needed: hybrid MRR fell to **0.65** and the first quoted article was often the wrong
  one. The merge now keeps the keyword order and appends
  vector-only hits, so the vectors can add an article the keywords missed but
  cannot demote one they found. Measured MRR returned to **0.81**, matching
  lexical, with recall@4 still **1.00**.
- **Empty query.** `service.ts` substitutes the thread subject; retrieval itself
  returns lexical results without calling an embedder.
- **Embedding failure.** Log `ai.retrieval.completed` with the error and use
  lexical. Do not fail the request; do not return an ungrounded answer.
- **Dedupe.** One hit per `articleId`, keeping the highest-ranked chunk, so a long
  article cannot crowd out everything else.
- **Model filter.** The vector query filters on `model` and `dimensions`, so an
  index built with a different embedder cannot be mixed into the current vector
  space.
- **Locale.** The lexical scorer keeps Ethiopic script. Multilingual embedding
  quality is still an open question; the golden set must grow before hybrid is
  enabled broadly (see §10).

### 4.5 Ingestion CLI (as built)

`pnpm --filter backend ai:index`

- `--dry-run` prints the plan and needs no database, extension or key.
- `--source <sourceType>` limits the run (today only `kb` exists).
- `--force` re-embeds even when the content hash and model match.
- Idempotent: upsert by `(articleId, sourceRef, locale)` and `(documentId, chunkIndex)`,
  then delete chunks whose index no longer exists (a shortened article must not
  leave stale text retrievable).
- Refuses to run without an embedding provider configured (exit 2), unless
  `--dry-run`; refuses a width that does not match `halfvec(2048)`.
- Takes a Postgres advisory lock so two indexers cannot interleave.
- Prints documents, chunks, embedded, skipped and removed counts.
- Never touches anything outside the `Knowledge*` tables. The index is derived
  data and can be rebuilt at any time.

---

## 5. Sequencing

Each stage ships on its own and leaves the system working. Stages 1–3 are built;
4–6 are not.

### Stage 1 — Schema and pgvector provisioning — **built**
- `pgvector` is installed in the Postgres image (`infra/postgres/Dockerfile`) so a
  local/compose database can build an index.
- The migration creates `KnowledgeDocument` and `KnowledgeChunk` only. The
  extension + `KnowledgeChunkEmbedding` are created by `ensureVectorStore()` when
  the indexer runs. This keeps `db:check-fresh` honest on every environment,
  including a plain `postgres:16` with no extension.
- Exit criteria met: `db:check-fresh` passes, the app boots with and without
  pgvector, and `AI_RETRIEVAL_MODE=lexical` behaviour is unchanged.

### Stage 2 — Embedding client and indexer — **built**
- `embedTexts()` for the three providers, with batching, retry, width validation
  and the content-hash cache.
- `ai:index` for the articles only (it was last run against thirteen; a re-run
  embeds the whole corpus).
- Exit criteria met: a second run embeds zero chunks; a changed article re-embeds
  only its changed chunks; unit tests stub `fetch` exactly as the chat transport
  does.

### Stage 3 — Hybrid retrieval behind the flag — **built**
- `searchKnowledgeForAssistant()` routes on `AI_RETRIEVAL_MODE`; lexical remains
  the default.
- Logs `mode`, `used`, `latencyMs`, `lexicalHits`, `vectorHits`, `topScore` and any
  error as `ai.retrieval.completed`.
- Exit criterion met locally on 2026-12-08 over the 67-case golden set: recall@4
  1.00 in lexical and hybrid mode, MRR 0.81 in both. It still has to pass on the
  deployment's managed Postgres before hybrid is enabled there.

### Stage 4 — Corpus expansion — **not built**
- `docs/USER_FAQ.md`, the policy documents and the public guide copy.
- New citation ids are namespaced (`faq.*`, `policy.*`) and added to the golden
  set with real questions.
- Exit criteria: recall@4 on the golden set ≥ 0.9, no citation id collisions.
- Why it is not in this change: the FAQ and policy copy need a review-and-redaction
  pass and a decision on who owns those chunks; embedding un-reviewed public copy
  would trade a small recall gain for a new source of wrong answers.

### Stage 5 — Tickets and disputes (gated, opt-in) — **not built**
- Only after a written PII decision and redaction rules.
- Retrieval for a support thread passes `conversationId` and the query joins on
  membership; a chunk from a conversation the caller cannot access is never
  returned. Test this with two tenants and a malicious query.
- Consider per-user embedding of their own threads only, not a global ticket
  corpus. The simplest safe version is "summaries of resolved tickets, stripped of
  identifiers, reviewed before ingest".

### Stage 6 — Tuning (only with data) — **not built**
- HNSW `m`/`ef_construction`, `ef_search`, merge policy, chunk size.
- Only with a corpus large enough for the numbers to mean something and a live
  eval run to compare against. Do not tune on a corpus this small.

---

## 6. Evaluation and gates

The replay harness grows two metrics, both computed from the golden set against a
fixed index fixture (no network):

- **Recall@4** — the expected article appears in the top 4. Gate: ≥ 0.9.
- **MRR** — mean reciprocal rank of the first expected article. Reported, not
  gated until the corpus grows.

Every retrieval case keeps `expectIds`, so the same case works for lexical, hybrid
and vector modes:

```ts
{ id: "retrieval.auto-release", query: "…", expectIds: ["auto-release"] }
```

Live evaluation (`pnpm --filter backend eval:assistant -- --retrieval-only`)
embeds the queries against the configured provider and reports the same metrics.
It is never part of CI because it needs a key. The replay gate (`test:unit`) runs
the lexical mode with no key and no network.

Log event (as emitted):

```json
{ "ai": { "retrieval": { "mode": "hybrid", "used": "hybrid",
  "latencyMs": 84, "lexicalHits": 20, "vectorHits": 20,
  "topScore": 0.83 } } }
```

---

## 7. Security, PII and residency

1. **No cross-tenant retrieval.** KB and FAQ are public; tickets are not. Any
   ticket-backed retrieval carries the `conversationId` and re-checks membership at
   query time — never at ingestion time only.
2. **No KYC documents, receipts or evidence in the corpus.** Names, phone numbers,
   account numbers and file URLs are redacted before embedding if a ticket ever
   becomes a source.
3. **The index is server-side.** No embedding endpoint is exposed to the SPA and no
   key enters the frontend build.
4. **Residency.** Embeddings are produced by a provider outside Ethiopia unless
   `AI_BASE_URL` points somewhere else. The corpus text is the sensitive part, not
   the vector: choose the provider with the same PDPP review as the chat model in
   `AI_AGENTS_PLAN.md` §6.
5. **Deletion.** A document removal must delete its chunks and embeddings
   (`onDelete: Cascade`), and the erasure path must cover any ticket-derived rows.
6. **No prompt content in the index metadata.** `sourceRef` holds a path or an id,
   never a raw message.

---

## 8. Cost and operations

| Item | Approach |
|---|---|
| Embedding cost | Billed per token, usually far below generation. The content-hash cache means unchanged documents cost nothing. |
| Re-embedding a model change | `--force` run, plus a version column; keep the old embeddings until the new set passes the eval gate, then delete. |
| Rate limits | Batch 32, capped backoff, one indexer process at a time (a Postgres advisory lock). |
| Index growth | Log chunk count; HNSW memory grows with rows. At this size it is negligible, but the plan should not pretend it is free. |
| Monitoring | `ai.retrieval.*` log lines; a slow query is a latency problem, not a correctness one. |
| Backup | The index is derived data. `pg_dump` already covers it; it can be rebuilt from source documents. |

---

## 9. Out of scope (explicitly)

- A second search engine (OpenSearch, Qdrant, Pinecone, Chroma).
- Fine-tuning an embedding model.
- Re-ranking with a cross-encoder (revisit only if hybrid plateaus).
- Multimodal embeddings (images, PDFs, screenshots).
- Client-side or browser embeddings.
- Streaming retrieval-augmented answers.
- Automatic ingestion of every new ticket.
- Tuning HNSW on a 13-article corpus.

---

## 10. Decisions and open questions

**D1 — One extension, not one service.** pgvector in the existing Postgres is the
only option that adds no new thing to secure, back up and monitor on AletCloud.

**D2 — The interface does not change.** `searchKnowledge` stays; lexical stays
compiled in; the flag picks the strategy. This is what makes the change reversible.

**D3 — Article-level citations.** Chunks are an implementation detail. The model
cites `auto-release`, not `auto-release#3`, so `sanitiseSources` is unchanged.

**D4 — Hybrid before pure vector.** Exact policy numbers and ids matter more than
paraphrase tolerance in a marketplace; the keyword spine with a vector tail keeps
both without letting an English-first embedder outvote the reviewed keywords.

**D5 — Tickets last and gated.** The corpus that makes retrieval best is also the
one that carries the most PII. It waits for a written decision and a redaction
pipeline.

**D6 — The vector table is provisioned by the indexer, not the migration.**
Prisma cannot model `vector`, and `db:check-fresh` treats a migration-created table
missing from `schema.prisma` as drift. Creating the extension and table only where
an operator builds an index keeps every environment buildable and keeps the gate
meaningful.

**D7 — Embeddings are a separate module.** `embeddings.ts` rather than an
`embed()` on `provider.ts`: generation is a per-request path with a fallback, while
embeddings are a batch/query path with an explicit model and width.

Open questions:

1. Which embedding model actually handles Amharic, Oromo and Tigrinya well enough
   to beat lexical on the golden set? This is measurable and must be measured, not
   assumed. Until it is, hybrid stays off in production.
2. Does the deployment's managed Postgres allow `CREATE EXTENSION`? If not, the
   indexer cannot build an index there and lexical is the permanent mode.
3. Who reviews `faq.*` and `policy.*` chunks before they are embedded, and how is
   that review recorded?
4. Should the 2048-wide NVIDIA embedder stay the target, or does a smaller
   multilingual model give better recall per birr? A change is a new migration,
   not an env change.

---

## 11. Rollback

1. Set `AI_RETRIEVAL_MODE=lexical` — immediate, no deploy. The assistant returns to
   today's behaviour and the index is simply unused.
2. Ingested documents can be disabled per `sourceType` without deleting rows.
3. Dropping the tables is a separate, explicit migration run by a human, never part
   of a routine deploy. The derived data is rebuildable from the checked-in sources.

The assistant's contract is unchanged throughout: if retrieval is empty, slow or
broken, the deterministic implementation in `chat.service.ts` still answers.
