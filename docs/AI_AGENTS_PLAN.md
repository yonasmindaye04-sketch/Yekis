# AI Agents & Assistant — Build Plan

Date: 2026-12-06
Status: **Phase 1 (grounded assistant core) implemented. Phase 2's pgvector index
and hybrid retrieval path are implemented and verified live on a local pgvector
host, but hybrid remains off by default. PR-3 through PR-9 and the marketplace
read-tool follow-up (2026-12-24/25) added the bounded, read-only tool-using
agent layer (`modules/agent`, `/api/v1/agent/turn`): thirteen code-registered
read-only tools (wallet, fees, transactions, contracts, profile, verification,
gigs, gig orders, jobs, proposals, disputes, policy search, ticket preview),
deterministic answers, short-lived Redis sessions for a pending fee
clarification, and one confirmed write (support-ticket creation after an
explicit preview-bound confirmation). The 2026-12-25 knowledge pack merged 11
more reviewed articles, added reviewed question matching and enforced the
relevance floor, three-article cap and confidence threshold. Other write tools,
model-chosen plans, Telegram and everything later are not built.**
Scope: the AI-assisted surfaces of Yekis — the member-facing YekisBot co-pilot, a
support-desk assistant, and the staff/ops agents that may follow. This document is
the reference for what is live, what is deliberately deferred, and why.

Related: [SUPPORT_CHAT_PLAN.md](./SUPPORT_CHAT_PLAN.md) (the native support engine the
assistant plugs into), [SYSTEM_DESIGN.md](./SYSTEM_DESIGN.md) §3.10 and §3.22,
[API.md](./API.md), [USER_FAQ.md](./USER_FAQ.md).

---

## 0. The one-paragraph version

You do not train a marketplace assistant from scratch. Roughly 70% of the value is
**grounding** (retrieval over the platform's own policies, threads and records), 20%
is **tools** (the assistant can look things up through the same authorised services
the app uses), and 10% is **tuning** (fine-tuning for format, latency, cost and
Amharic/Oromo/Tigrinya quality). Phase 1 builds the grounding and the measurement
harness. It does **not** give the assistant the ability to act.

---

## 1. What is actually live now (verified)

| Capability | Where | Verified by |
|---|---|---|
| Provider abstraction (Gemini, OpenAI-compatible, NVIDIA NIM) over plain `fetch` | `apps/backend/src/modules/ai/provider.ts` | config resolver + request shape in `tests/ai-assistant.unit.test.ts`; NVIDIA transport exercised live via `eval:assistant` (2026-12-06) |
| Optional configuration; `AI_PROVIDER=none` is the default | `apps/backend/src/config/env.ts` | unit tests |
| Grounded knowledge base (86 reviewed articles, including 12 from the 2026-12-25 knowledge pack and Pipeline brief) with stable citation ids | `apps/backend/src/modules/ai/knowledge.ts` | retrieval golden set; `tests/knowledge-pack.unit.test.ts` |
| Deterministic keyword retrieval with field weighting, reviewed question-phrase matching, an intent boost and a diversity pass | `knowledge.ts` `searchKnowledge()` | retrieval golden set |
| Knowledge-pack retrieval rules: minimum relevance floor, three-article model cap, single-best no-model fallback and a tested HIGH-confidence threshold | `knowledge.ts`, `answer.ts`, `service.ts`, `retrieval.ts` | `tests/knowledge-pack.unit.test.ts`; 89-case golden set recall@4 1.00 / MRR 0.84 |
| Multilingual corpus: Amharic, Oromo and Tigrinya keywords per article | `knowledge.ts` `keywords` | Amharic retrieval cases |
| Ethiopic affixes read the way the question is written ("የክፍያ" is "the fee") | `knowledge.ts` `tokenize()`, `intent.ts` | Amharic intent cases |
| Localised citation titles, so an Amharic answer carries no English policy title | `yekisBotAssistantCopy.ts` `sourceTitles` | browser check in four languages |
| Intent routing: a described situation maps to the article, the step and the screen | `apps/backend/src/modules/ai/intent.ts` | intent unit tests |
| Grounding checks: every number traceable, no promised money movement | `apps/backend/src/modules/ai/grounding.ts` | grounding unit tests |
| The answer the platform can always give (quoted policy, no provider needed) | `apps/backend/src/modules/ai/answer.ts` | answer unit tests |
| Platform-wide assistant routes (`/api/v1/ai/ask`, `/feedback`, `/status`) | `apps/backend/src/modules/ai/ai.routes.ts` | live request test; route audit |
| Feedback capture (`AiAssistantFeedback`) and its audit trail | `apps/backend/src/modules/ai/ai.routes.ts`, `prisma/schema.prisma` | migration + `db:check-fresh` |
| The assistant panel in the member workspace and the operations console | `apps/frontend/src/components/assistant/` | browser check in four languages |
| Retrieval index: `KnowledgeDocument`/`KnowledgeChunk`, chunking, embedding client, `ai:index` | `chunking.ts`, `embeddings.ts`, `indexer.ts`, `scripts/index-knowledge.ts` | unit tests; `db:check-fresh`; `ai:index --dry-run` |
| Hybrid/vector retrieval behind `AI_RETRIEVAL_MODE`, keyword-spine merge with vector backfill, lexical fallback | `retrieval.ts` | unit tests (mode fallback, merge, metrics); live index run verified against local pgvector |
| Retrieval policy enforcement: collection scope, staleness (>180 days), weights and archived ids; uploaded docs lexical-only but included in every mode | `modules/ai/{retrieval,knowledgePolicy}.ts`, `tests/knowledge-retrieval-policy.unit.test.ts` | unit tests (scope/override/staleness/archived/vector SQL/uploaded in vector mode) |
| Three prompt builders carrying the guardrails | `apps/backend/src/modules/ai/prompts.ts` | prompt assertions |
| Zod output schemas + anti-hallucination citation validator | `apps/backend/src/modules/ai/schemas.ts` | output golden set |
| Orchestration with structured logging and deterministic fallback | `apps/backend/src/modules/ai/service.ts` | `type-check`; exercised only with a key |
| Replay eval harness (no key, no network) | `apps/backend/src/modules/ai/evals/` | `test:unit` |
| Live eval runner against the configured provider | `apps/backend/scripts/eval-assistant.ts` | `pnpm --filter backend eval:assistant` |
| The three existing YekisBot endpoints now use the grounded path | `apps/backend/src/modules/chat/chat.service.ts` | route surface unchanged (pinned by `tests/chat-routes.test.ts`); AI branch covered by `type-check` |
| Agent layer: deterministic router, code registry + Zod-validated executor, typed evidence, `POST /api/v1/agent/turn`, Redis sessions, confirmed ticket creation | `apps/backend/src/modules/agent/` (`router.ts`, `registry.ts`, `executor.ts`, `session.ts`, `ticketPreview.ts`, `tickets.ts`, `tools/`, `service.ts`, `agent.routes.ts`) | `tests/agent.unit.test.ts` and `tests/agent.integration.test.ts` (ownership, ticket confirmation/hash/idempotency); route baseline/API parity; read registry has thirteen read-only tools, only the confirmed ticket path writes |
| Default-deny external data policy: only public policy answers are sent to a hosted model by default | `apps/backend/src/modules/ai/data-policy.ts`, `provider.ts` (`generateJson` requires a surface), `config/env.ts` | unit tests: blocked surface throws before `fetch`; thread flags only open their own surface |

**Behaviour when `AI_PROVIDER=none`:** identical to before Phase 1. The three
endpoints run their deterministic implementations (templates and regex). No key is
required, no outbound call is made, and CI is unaffected.

**Behaviour with a key but no data-policy approval:** the member-facing policy Q&A
still runs. The three thread-scoped operations (smart replies, digest, deal
extraction) return `null` and the deterministic implementation answers, because
they carry member conversation and contract context. They stay off until
`AI_ALLOW_THREAD_CONTENT=true` is set after the privacy decision for that surface
is recorded. Hybrid/vector query embeddings are separately off until
`AI_ALLOW_QUERY_EMBEDDINGS=true`; lexical retrieval needs no outbound call.

**Implemented runtime limits (2026-12-24).** `modules/ai/redaction.ts` removes
emails, Ethiopian mobile numbers and long digit references from model-bound text
and drops sender names from thread prompts; generated output is scanned and a
model answer containing PII is discarded for the deterministic fallback.
`modules/ai/budget.ts` enforces per-user minute/day and per-conversation hourly
Redis budgets on `/api/v1/ai/ask` (429 `AI_BUDGET_EXCEEDED` with `Retry-After`)
and bounds approved thread assistance (which falls back to deterministic text
when exhausted). `modules/ai/circuit.ts` opens a small provider circuit after
consecutive transient failures and `generateJson` retries a 429 once using
`Retry-After`. Provider response bodies are never retained on errors.
`GET /api/v1/ai/status` reports `provider.circuit`; a requested hybrid/vector
mode that cannot run because embeddings are unconfigured is reported as
effective lexical with a `blockedReason`, and startup logs
`ai.retrieval.degraded`. `/api/v1/ai/ask` emits content-free
`AI_AGENT_TURN_COMPLETED`, `AI_AGENT_TURN_FAILED` and `AI_AGENT_BUDGET_DENIED`
audit events. `AiInvocation.answer` is a 500-character excerpt; a daily
`ai-telemetry-retention` worker deletes invocations older than
`AI_TELEMETRY_RETENTION_DAYS` (default 30, audited as `AI_TELEMETRY_PURGED`) and
memory erasure also deletes the user's/conversation's invocation rows.

**Verified live on 2026-12-08:** `pnpm --filter backend eval:assistant` ran all
three operations against NVIDIA NIM (`nvidia/nemotron-3.5-bolt-e4b`) and every case
produced a valid, grounded response; the embedding endpoint returned 2048-wide
vectors for `nvidia/nemotron-3.5-embed-1b`. The pgvector path was then exercised
end to end on a local pgvector-enabled Postgres: `ai:index` holds 74 documents /
74 chunks (51 embedded, 23 unchanged), a run after an article rename removed 1
retired document, and `eval:assistant --retrieval-only` scored recall@4 **1.00** /
MRR **0.81** over 67 cases in both lexical and hybrid mode. The index uses a
`halfvec(2048)` column because pgvector's HNSW index rejects full-precision
vectors above 2000 dimensions. It still has to be exercised against the
deployment's managed Postgres before production enablement; until then
`AI_RETRIEVAL_MODE` stays `lexical` by
default.

**Behaviour when a provider is configured:** the chat service builds a bounded
context from rows it has *already* authorised, retrieves knowledge articles,
calls the provider, validates the reply against the schema, strips any citation
that was not actually retrieved, and returns it. On timeout, HTTP error, invalid
JSON or schema failure it falls back to the deterministic answer. A provider
outage is a slower assistant, never a broken chat.

### Endpoints

The three thread-scoped routes already existed and are pinned by
`tests/chat-routes.test.ts`:

| Method | Path | Who |
|---|---|---|
| `POST` | `/api/v1/chat/conversations/:id/assistant/suggest-replies` | conversation participant / staff |
| `POST` | `/api/v1/chat/conversations/:id/assistant/summarize` | conversation participant / staff |
| `POST` | `/api/v1/chat/conversations/:id/assistant/extract-deal` | conversation participant / staff |

Responses optionally carry `sources: string[]` — the knowledge-base ids the
answer was grounded in. Older clients ignore the field.

The platform-wide routes are new and live (added 2026-12-07):

| Method | Path | Who | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/ai/ask` | any signed-in member or staff | Ask a question about Yekis from any screen. Always answers |
| `POST` | `/api/v1/ai/feedback` | any signed-in member or staff | Record whether an answer helped |
| `GET` | `/api/v1/ai/status` | any signed-in member or staff | Generated answers or quoted policy, and the corpus size |

They live under `/api/v1/ai` rather than under `/chat` because they are not
conversation-scoped: the ask route reads no conversation and no personal
record, only the question and the platform's own policy articles.

### Removed

The dev-only Gemini branch in `apps/frontend/vite.config.ts` was deleted. It read
`GEMINI_API_KEY` in the **frontend build context** and only ran when the backend
was unreachable, so it was never production behaviour and it put a provider key in
the wrong process. Provider calls now happen server-side only, behind
`requireAuth`, with the existing route authorization.

---

## 2. What "training" means here

Four distinct activities, in the order they pay off:

| Layer | What it is | Why it is first |
|---|---|---|
| Grounding | Retrieval over a reviewed corpus, with citations | It is where "knows Yekis" comes from. Without it the model invents fees and deadlines. |
| Tools | Read/write through the existing authorised services | It is where "can do something" comes from. Phase 1 has **no** tools. |
| Feedback | Accept/edit/reject captured on every suggestion | It is the only cheap source of preference data. **Capture is built** (`AiAssistantFeedback`, 2026-12-07); turning it into a golden set is not. |
| Fine-tuning | Weights changed for format, latency, cost, language | Last. Only for narrow, high-volume tasks. Not built, and not needed yet. |

Two things that look like training and are not: **prompt engineering** (iterate,
but it is not a moat) and **a bigger model** (costs more, does not know your fee
policy better).

---

## 3. Corpora the platform already owns

| Corpus | Source | Feeds |
|---|---|---|
| Product FAQ, policies, system design | `docs/`, `guideConfig.ts` | Guide agent, support T1 |
| Resolved support threads + internal notes | `Conversation`, `ChatMessage` | Support T1, KB writer |
| Dispute records + evidence + outcomes | `Dispute`, `DisputeEvidence` | Dispute analyst |
| KYC review decisions | `KycReviewEvent` | **Human-labelled data** — the best available |
| Action history | `AuditLog` (actor, role, before/after state) | Ops copilot, eval sets, AI audit |
| Risk alerts | `TransactionFlag`, TMS | Risk analyst |
| Contract / milestone / gig text | Postgres | Deal extraction, moderation |
| Translated UI strings | `bot/locales/{am,om,ti,en}.json` | Multilingual tone and terminology |

Phase 1 uses only the first row, checked in as `knowledge.ts`. The rest require
the ingestion work in §5.

---

## 4. Pipeline phases

### Phase 0 — Instrumentation *(capture built; the eval set is not)*
`AiAssistantFeedback` records every rating a member gives a YekisBot answer:
helpful or not, an optional comment, the question, the answer excerpt and the
citations. The thumbs-up / thumbs-down in the assistant panel writes it, and the
write is audited as `AI_ASSISTANT_FEEDBACK`.

What is **not** built is the second half of the loop: a script that turns the
captured rows into golden cases, and a review queue that turns a "not helpful"
into a corpus or prompt fix. The rows are captured; the flywheel is not turning
yet.

### Phase 1 — Grounded core *(implemented)*
- Provider abstraction, optional config, deterministic fallback.
- Checked-in corpus with stable ids and a keyword retriever.
- Zod output contracts and a citation validator.
- Replay eval harness in `test:unit`; live runner as a script.
- Structured logs: `ai.assistant.invoked` (kind, provider, model, latency,
  retrieved ids, sources, outcome) and `ai.assistant.fabricated_citation`.

### Phase 2 — Retrieval at scale *(index and hybrid path built and verified; corpus and tickets are not)*
1. **Built:** pgvector in `infra/postgres/Dockerfile`, `KnowledgeDocument` /
   `KnowledgeChunk` tables, an embedding client, `ai:index`, and hybrid retrieval
   behind `AI_RETRIEVAL_MODE` (default `lexical`). Verified end to end on
   2026-12-08: 74 documents / 74 chunks indexed, recall@4 1.00 and MRR 0.81 in
   lexical and hybrid mode over 67 cases.
2. **Not built:** ingesting `USER_FAQ.md`, the policy documents or resolved support
   threads.
3. Every chunk keeps a stable citation id; the validator is unchanged.

The full plan — schema, embedding client, hybrid retrieval, corpus stages, eval
gates, PII rules and rollback — is in
[AI_RETRIEVAL_PLAN.md](./AI_RETRIEVAL_PLAN.md). Its §0.1 table is the authoritative
split between what runs today and what is still a plan.

Do **not** build this on OpenSearch first: it is optional in this repository, it is
unauthenticated, and job search does not use it. Postgres is already deployed.

### Phase 3 — Tools *(planned)*
Thin wrappers over existing services, each re-checking membership:
```
get_my_contracts()        get_milestone_status(id)   get_wallet_ledger(range)
get_ticket_history(id)    search_kb(query)           get_kyc_status()
```
Never a generic SQL tool. Never a tool that moves money. Tools are authorized by
the session, never by the prompt.

### Phase 4 — Fine-tuning *(only if it earns it)*
Candidates: an intent router, structured extractors, and Amharic/Oromo/Tigrinya
tone. Prefer structured-output schemas and translation-before-reasoning before
changing weights.

---

## 5. The agent catalogue

Autonomy tiers:

| Tier | Meaning |
|---|---|
| **L0 Read** | Answers questions, no side effects |
| **L1 Suggest** | Produces text the user must send |
| **L2 Draft** | Fills a record or form; a human submits |
| **L3 Act-with-approval** | Calls a write tool after staff confirms |
| **L4 Autonomous** | Acts alone — **never** for money, KYC or disputes |

### Member-facing

| Agent | Job | Phase | Max tier |
|---|---|---|---|
| YekisBot deal co-pilot | Suggest replies, digest threads, draft milestone terms | **1 (live)** | L2 |
| Guide / onboarding | "How do I get verified? Why is my proposal hidden?" | 2 | L0 |
| Support T1 | Classify intent, answer from KB, collect references, hand off with a summary | 2 | L1 |
| Money explainer | "Where is my escrow/top-up?" | 2 | L0 |
| KYC helper | Explain steps and rejection reasons; check document quality | 3 | L0 |
| Telegram agent | Same brain, four languages, inside the bot | 3 | L0/L1 |

### Staff / admin

| Agent | Job | Phase | Max tier |
|---|---|---|---|
| Ops copilot | "Which disputes breach SLA?", "why did reconciliation fail?" | 3 | L0 |
| Dispute analyst | Brief the case, timeline, draft resolution options | 3 | L2 |
| KYC reviewer | Extract fields, flag mismatches, recommend | 3 | L2 |
| Risk / TMS analyst | Explain an alert, correlate flags, draft narrative | 4 | L2 |
| Moderation agent | Gig/profile/review policy classification | 3 | L1 |
| Finance analyst | Explain ledger vs provider mismatches | 4 | L0 |
| Support QA + KB writer | Summarise tickets, draft FAQ articles from resolved ones | 3 | L2 |

One **orchestrator** routes a request to the right agent and enforces the caller's
role in one place, rather than duplicating permission logic across prompts.

---

## 6. Guardrails (non-negotiable)

1. **Conversation content is untrusted input.** A prompt injection in a portfolio
   bio, gig description or dispute evidence must not reach a tool. Tool calls are
   authorised by the session, never by the prompt. The system prompt says so; the
   architecture enforces it.
2. **No money movement, ever, by an agent.** Escrow release, payouts and refunds
   are human actions.
3. **No KYC approval and no dispute ruling.** Agents recommend; the human writes
   the decision.
4. **Cross-tenant leakage is the primary failure mode.** Every future tool must
   re-check membership exactly as `authorizeAttachmentAccess` does.
5. **Every answer that makes a platform claim cites a retrieved article.** A
   citation that was not retrieved is stripped and logged.
6. **Audit the writes, log the reads.** Phase 1 performs no writes, so it emits
   structured invocation logs. Any future write-capable agent must call
   `recordAuditEvent` with `actorType: AI` semantics in `metadata`.
7. **Kill switch.** `AI_PROVIDER=none` disables the assistant without a deploy.
8. **Data residency.** The platform is deployed on AletCloud (Ethiopian sovereign
   cloud). Sending chat PII, KYC context or dispute evidence to a foreign model
   provider — Gemini, OpenAI or NVIDIA's hosted NIM catalogue — is a PDPP question,
   not an engineering one. Decide it before Phase 2, and price in a self-hosted or
   regional OpenAI-compatible endpoint (`AI_BASE_URL` exists for exactly this).
   NVIDIA's free tier removes the bill, not the cross-border transfer.
9. **Production refuses half-configuration.** `AI_PROVIDER` set without
   `AI_API_KEY`, or without an explicit `AI_MODEL`, fails the boot check rather
   than silently running the fallback.

---

## 7. The eval harness

Two halves, because there are two failure modes.

**Retrieval** (`RETRIEVAL_CASES`): does the right article come back? A wrong
article means the answer cannot be grounded no matter how good the model is.

**Output** (`OUTPUT_CASES`): does a reply satisfy the schema, and does it cite only
articles that were actually retrieved? These replay fixed payloads through the
same validators production uses, so a fabricated citation fails CI.

```powershell
pnpm --filter backend test:unit            # replay: no key, no network, runs in CI
pnpm --filter backend eval:assistant       # live: calls the configured provider
```

When adding a case, take a real question or a real bad reply. A case that only
restates the implementation is worthless.

---

## 8. Configuration

| Variable | Default | Meaning |
|---|---|---|
| `AI_PROVIDER` | `none` | `none` \| `gemini` \| `openai` \| `nvidia` |
| `AI_API_KEY` | — | Server-side only. Required when a provider is selected. |
| `AI_MODEL` | provider default | Required explicitly in production. |
| `AI_BASE_URL` | provider default | OpenAI-compatible gateway (self-hosted / regional). |
| `AI_TIMEOUT_MS` | `20000` | Per-call budget; timeout falls back. |
| `AI_MAX_OUTPUT_TOKENS` | `1200` | Caps cost per suggestion. |
| `AI_TEMPERATURE` | `0.4` | Low: suggestions should be predictable. |
| `AI_RETRIEVAL_TOP_K` | `4` | Articles retrieved per request. |
| `AI_ALLOW_THREAD_CONTENT` | `false` | Explicit privacy approval for sending thread messages/contract context to a hosted provider (smart replies, digest, deal extraction). |
| `AI_ALLOW_QUERY_EMBEDDINGS` | `false` | Explicit privacy approval for sending retrieval queries to the embedding provider in hybrid/vector mode. |
| `AI_USER_REQUESTS_PER_MINUTE` | `12` | Per-authenticated-user hosted-AI requests per fixed minute. |
| `AI_USER_REQUESTS_PER_DAY` | `200` | Per-authenticated-user hosted-AI requests per day. |
| `AI_CONVERSATION_REQUESTS_PER_HOUR` | `60` | Per-conversation thread-assistance requests per hour (when supplied/approved). |
| `AI_TELEMETRY_RETENTION_DAYS` | `30` | Age after which the daily worker deletes `AiInvocation` rows. |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `5` | Consecutive transient provider failures that open the generation circuit. |
| `AI_CIRCUIT_COOLDOWN_MS` | `60000` | How long an open circuit skips provider calls. |
| `AGENT_SESSION_TTL_MINUTES` | `30` | Sliding Redis TTL for the platform-wide agent session (sessionId + user-scoped key). |
| `AGENT_TICKET_CONFIRMATION_TTL_MINUTES` | `10` | Lifetime of a one-time support-ticket preview confirmation in Redis. |
| `AI_RETRIEVAL_MODE` | `lexical` | `lexical` \| `hybrid` \| `vector`. Kill switch for the index. |
| `AI_EMBEDDING_PROVIDER` | follows `AI_PROVIDER` | Embedding provider for `ai:index`. |
| `AI_EMBEDDING_MODEL` | **required with the index** | No safe default: widths differ per model. |
| `AI_EMBEDDING_DIM` | `2048` | Must match the `halfvec(2048)` column. |
| `AI_EMBEDDING_BATCH` | `32` | Inputs per embedding request. |

Build the index with `pnpm --filter backend ai:index` (`--dry-run` needs no key or
database). See [AI_RETRIEVAL_PLAN.md](./AI_RETRIEVAL_PLAN.md).

See `.env.example`. The key never enters the SPA bundle or the frontend build. A
blank value is treated as unset, so an operator can leave `AI_TIMEOUT_MS=` empty
without turning it into `0` and failing startup.

### NVIDIA's free endpoint (`AI_PROVIDER=nvidia`)

`integrate.api.nvidia.com/v1` is OpenAI-compatible and has a free tier, so it
works as the assistant's LLM. It is a first-class provider rather than a
`AI_BASE_URL` override because of one difference that matters:

- **JSON mode is not uniform.** NVIDIA's catalogue rotates and includes models
  that reject `response_format: { type: "json_object" }` with a `400`. The
  `nvidia` transport omits it and relies on the prompt plus `parseJsonPayload`,
  which strips a markdown fence and slices the outermost object. Sending JSON
  mode blindly would turn a working model into a permanent fallback.
- **Model ids rotate.** `/v1/models` listed `nvidia/nemotron-3.5-lightning-30b-a3b`,
  `nvidia/nemotron-3-ultra-550b-a55b`, `moonshotai/kimi-k3.1-pro` and several
  embedders when this was written. The development default is the fast Nemotron;
  production must set `AI_MODEL` and is refused at boot if it does not.
- **Free is a price, not a jurisdiction.** Inference still happens on NVIDIA's
  infrastructure outside Ethiopia. Treat it as a third-party processor: do not
  point it at real member conversations until the PDPP/residency question in
  §6 is answered. For production, prefer `AI_BASE_URL` to a self-hosted or
  regional OpenAI-compatible endpoint.

```powershell
# apps/backend/.env
AI_PROVIDER=nvidia
AI_API_KEY=nvapi-...        # from build.nvidia.com; never committed
AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
```

Then `pnpm --filter backend eval:assistant` exercises the three operations
against the live endpoint. macOS/Linux shells use the same values.

An existing NIM setup may keep `NVIDIA_API_KEY`, `NVIDIA_BASE_URL`, `NVIDIA_MODEL`
and `NVIDIA_TIMEOUT_SECONDS`: they are read as aliases when `AI_PROVIDER=nvidia`,
and the canonical `AI_*` values win when both are set. A key on its own does not
turn the assistant on — `AI_PROVIDER` must say `nvidia`.

---

## 9. Explicitly not built (do not describe these as live)

- Ingesting support threads, disputes, KYC decisions or the audit log into
  retrieval. (The pgvector index itself is built and verified on a local pgvector
  host, but it holds only the 86 reviewed KB articles; `AI_RETRIEVAL_MODE` defaults
  to `lexical` and hybrid has not been cleared for production use.)
- Ingestion of the FAQ and policy documents (Stage 4).
- Write tools for money, KYC, disputes, roles or other records. The only write built is confirmed support-ticket creation (`POST /api/v1/agent/tickets/preview` + `/confirm`, reusing `createConversation()`/`sendMessage()`); the read-only registry contains `account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status` and `support.ticket.prepare`.
- Ops-console copilot, dispute analyst, KYC reviewer, moderation agent. (The
  assistant panel *is* mounted in the ops console, but it is the same
  read-and-explain agent as everywhere else, not a console-specific agent.)
- Turning the captured `AiAssistantFeedback` rows into a golden set, and the
  preference data they hold.
- Fine-tuning of any kind.
- Streaming responses.
- Translation of chat (still out of scope in `SUPPORT_CHAT_PLAN.md`).

---

## 10. Decisions

**D1 — Grounding before autonomy.** Phase 1 ships read-and-draft only. A suggestion
a human must send is safe to be wrong; an action is not.

**D2 — A checked-in corpus, not a live crawl.** Thirteen reviewed articles with
stable ids beat a half-ingested index for the first release: CI can prove the right
article is found, and every answer has a citation. Scale comes in Phase 2. The
corpus is now **24** articles: the same thirteen, plus the ones the platform-wide
assistant needed — jobs and proposals, contracts and milestones, gig orders,
the wallet balance, notifications, account security, safety, data privacy, the
languages, getting started, and the assistant itself. Every new id is new and
stable; no id was ever reused for different content.

**D3 — Deterministic fallback, not an error.** The assistant is an enhancement to
chat, not a dependency of it. Provider failure degrades to the existing behaviour.

**D4 — Zod is the contract.** The model is asked for JSON; the schema decides
whether the JSON is accepted. A malformed reply is discarded, not repaired.

**D5 — No new dependency.** Three REST shapes over `fetch`. This keeps the lockfile
gate and the image small, and matches the OpenSearch client decision.

**D6 — Server-side key only.** The dev-only frontend Gemini path was removed
rather than copied. There is no configuration in which the SPA holds a provider
key.

**D7 — The assistant answers from every screen.** YekisBot was a chat feature
with three conversation-scoped routes, which meant it could only help a member
who was already inside a thread. A member meets their question at the wallet
screen or the verification screen, so the assistant got its own router
(`/api/v1/ai`) and its own panel that lives in the corner of every workspace
and console page. It reads no conversation and no personal record there — only
the question and the platform's own policy.

**D8 — Always answer, never go silent.** The other three operations return
`null` on failure and let a deterministic implementation answer. The
platform-wide answer cannot do that: a member who asks "what are the fees?"
and gets nothing has been told the platform does not know its own fees. With no
provider configured — and after any provider failure — the answer is the
platform's own policy text, quoted verbatim and cited. The response shape is
the same either way; `answeredBy` says which path produced it.

**D9 — Every number has to be traceable.** A citation proves an article was
available, not that the answer only says what the article says. Every concrete
number in a generated answer must be found in a retrieved article or in the
member's own question; one that is not is reported and the confidence drops.
A number the member supplied themselves is allowed, because it came from them.

**D10 — Read the question the way it is written.** Ethiopic is not a prefix
language: "የክፍያ መጠበቂያ" is one word per part, with the genitive particle
"የ" ("of") attached to "fee". A keyword list that holds "ክፍያ" therefore
matched nothing, and the Amharic fee question reached **no article at all** —
the assistant answered "the policy articles do not say" about a platform that
states its fees in its own policy. The tokeniser now reads that particle off
the front of the word, and an Ethiopic term is also found inside a longer
Ethiopic word. The corpus stays in English — it is the quotable policy text
— while the answer, the steps and the follow-up questions are written in the
member's language, and the citation titles are localised in the client. (The
no-provider path still quotes the English policy text verbatim: that is the
honest answer when no model is configured, and the panel labels it.)

**D11 — A promised action is discarded, not repaired.** An answer that says it
released, transferred, refunded or approved something is thrown away and the
grounded fallback answers instead. A member who reads "I have released your
payment" will act on it, so the repair is not a nicer sentence — it is no
answer at all. A request for the assistant to *act* routes to the article that
says what it cannot do, ahead of the article that explains the rule.

---

## 11. Next three changes, in order

1. **Turn the captured feedback into a golden set** — the rows are being written
   now; the script that mines them for "not helpful" questions and the review
   queue that turns each one into a corpus or prompt fix are not built. This is
   what closes the loop the capture opened.
2. **pgvector + document ingestion** — turns 86 articles into the whole FAQ and
   the resolved-ticket corpus, behind the same interface.
3. **Read-only ops copilot** — the first console-specific staff agent, L0, over
   3–4 console pages, with the same eval gate. The assistant panel already
   answers in the console; a copilot would answer about *this console's state*
   (which disputes breach the SLA, why reconciliation failed).
