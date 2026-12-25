# Yekis AI Agent — Implementation Plan

**Status:** living implementation plan. PR-1 through PR-9 and the marketplace
read-tool follow-up have landed on `main` (latest at 2026-12-25); see §8 for
the verified current state and §9 for the remaining work. The decisions in §6
still require sign-off.

**Companion:** `YEKIS_AI_AGENT_TECHNICAL_ASSESSMENT.md`. This plan reconciles that assessment
with the current working tree and with the 2026-12-23 review of the new **AI Support Center**
control plane. Where the two disagree, this document records the correction.

**Goal:** turn the existing grounded, read-only YekisBot into a bounded, tool-using Yekis AI
Agent — first on the website, then on Telegram — without sending customer records or
conversation text to a hosted model before that transfer is approved.

---

## 1. Decisions to freeze before coding

### D1 — Orchestration lives in the existing backend

Add **`apps/backend/src/modules/agent/`** as a library inside the modular monolith. It imports
the existing provider, retrieval, schemas, grounding, auth and marketplace services.

- `modules/ai` stays the model/retrieval/safety layer. It does not gain orchestration.
- `modules/agent` owns the turn lifecycle, deterministic router, bounded planner, tool
  registry, executor, evidence bundle, sessions and confirmations.
- `modules/ai-support` stays the **staff control plane**. It must read the agent's code
  registry for display; it must not be the source of runtime permissions.
- No new service, queue, model SDK or agent framework. No new datastore.

The first release is a deterministic router plus tools plus one final model call. **The model
does not choose tools at first.** A model-proposed plan is added only after the tool-plan eval
set exists and passes. This keeps prompt injection from becoming tool access.

### D2 — One execution boundary for every tool

Tools are declared in backend code with:

- a stable name and description;
- a Zod input schema and output schema (unknown keys rejected);
- `read` or `confirmed_write`;
- allowed surfaces and required role permission;
- ownership rule, timeout, result-size cap and audit event;
- a **model-visible projection** with personal identifiers removed.

The executor injects the authenticated actor. **No tool schema accepts `userId`, role or raw
SQL from the model.** Every tool calls an existing service, and that service re-checks
ownership against the database. Unknown tools, forbidden tools, malformed arguments and
cross-account ids fail closed. A turn is capped at three tool steps, tool result caps and one
final composition call.

### D3 — Privacy is a default-deny gate, not a prompt instruction

The binding rule: **no customer-specific free text, conversation content, private contract
data or identifiers go to NVIDIA — or any hosted model — until a written data-processing and
residency decision approves that surface.**

Until that approval:

- public policy Q&A may use the hosted model, after redacting obvious identifiers from the
  member's question;
- thread smart replies, digests and deal extraction use their deterministic paths only;
- hybrid/vector retrieval is off; lexical retrieval uses no external call;
- member facts are fetched server-side and rendered by deterministic backend templates;
  they are not sent to the model.

After approval, only a small allow-listed fact projection may be sent: statuses, amounts as
strings, dates, entity **type** and evidence references (`E1`, `E2`), never names, emails,
phones, account numbers, addresses, notes or document content. The backend resolves evidence
references back to real records for the UI.

Introduce one server-side data-classification gate in front of every provider call site. A
surface is disabled unless it is in the allow-list. Do not expose this as a casual admin
toggle.

### D4 — `support.ticket.create` is the only write

The agent may prepare a ticket preview. It may create a SUPPORT conversation only after an
explicit confirmation that:

- is bound to actor, channel, session, tool name and a hash of the exact preview;
- expires (suggest 5–10 minutes) and is consumed atomically;
- is idempotent, so a retry cannot create two tickets;
- calls the existing conversation/support service, preserving assignment, notifications and
  audit;
- stops the agent's involvement once the ticket exists. Staff own the thread and the SLA
  clocks.

No agent tool may withdraw, release, refund, top up, approve KYC, resolve a dispute, change a
role or modify a financial record. Those tools simply do not exist.

### D5 — The AI Support Center must tell the truth

The control plane currently stores far more than the runtime enforces. Before adding agent
capability, either wire a setting to real behaviour or remove/hide its control. See §6 for
the exact disposition.

---

## 2. Current-tree corrections

These supersede older notes before implementation starts:

1. **Deal-terms fabrication is already fixed.** The current deterministic fallback returns
   `null` for an unstated budget or timeline, the prompt asks for `null`, the schema accepts
   it, and `tests/deal-terms-no-fabrication.unit.test.ts` guards it. Keep that test; do not
   spend a phase re-fixing it. The assessment's G13 is stale.
2. **The AI Support Center now exists** as a real, persisted staff control plane with
   conversations, handoff, analytics, config versions, knowledge, workflows, memory, evals,
   security and settings. It is not mock data. But its tools, memory records, escalation rules,
   approvals and service accounts are **not connected to generation**: they are storage and
   CRUD only. Do not describe them as agent capabilities yet.
3. **The embedding issue is configuration asymmetry, not a resolver crash.** The resolver
   correctly requires an explicit `AI_EMBEDDING_MODEL`; the local environment sets an NVIDIA
   generation model and `AI_EMBEDDING_PROVIDER` but no embedding model, so the resolver returns
   `null` and retrieval silently uses lexical while the requested mode says hybrid. Do not
   alias the generation model to embeddings: widths differ. Make the effective mode and the
   reason for degradation visible, and keep the no-safe-default rule.
4. **Support Desk integration is partly real now.** Staff can see and reply to real SUPPORT
   conversations; handoff records exist. There is still no automatic AI answer in a support
   ticket and no agent-driven ticket creation. Telegram is still a separate transport.
5. **Additional defects found in the current tree** that the earlier assessment does not list:
   - the default tool registry seeds generic SaaS tools (SSO config, CRM, billing invoices)
     that Yekis does not implement, several shown enabled; admins can create arbitrary
     "tools" with no executor;
   - most config fields (`topP`, `maxSteps`, `retries`, memory, escalation, approval,
     behaviour, knowledge scope) are saved but never read at runtime;
   - uploaded knowledge is lexical-only (no embeddings); hybrid/vector retrieval skips it;
     collection scope/weights/staleness settings affect the UI only; vector SQL does not
     exclude archived documents;
   - `enabled=false` removes the model but still returns deterministic answers, and
     `/api/v1/ai/status` ignores the admin setting;
   - every `/ai/ask` question and answer is written to `AiInvocation` with no retention
     job; memory erasure does not touch it; provider error detail can contain response text;
   - the reply-suggestion context loads contracts for any thread participant, not only
     contracts connected to that conversation;
   - thread-assistant endpoints have no AI-specific budget;
   - a human staff reply sets `lastAiReplyAt` on conversation metadata.

---

## 3. Order of work

Do not start with Telegram, documents or more dashboards. The order is:

1. contain external transmission and make the control plane honest;
2. build the privacy/runtime foundation;
3. build the orchestrator and read-only tool boundary;
4. add multi-turn, then the one confirmed write, then knowledge quality and Telegram.

Each work package ends with tests and a demo that can be reviewed before the next begins.

### WP0 — Contain the current risk and correct claims

**Purpose:** stop the current system from over-promising or leaking while the agent is built.

- Add the server-side surface allow-list and set member-content generation surfaces to
  deterministic-only by default. Keep the existing provider for public policy Q&A.
- Turn off hybrid/vector retrieval until the embedding model and query transmission are
  approved. Default lexical. Expose the **effective** retrieval mode, not just the requested
  mode.
- In the AI Support Center, remove or clearly disable the misleading parts:
  - stop seeding generic SaaS tools as enabled; show only tools the runtime actually
    registers; remove the arbitrary "create tool" path;
  - mark workflow runs `dry_run` in the UI and do not present them as executed automations;
  - hide or label as "not enforced" the tools, memory, escalation, approval, service-account
    and auth-setting controls until wired;
  - correct docs that say every saved config applies immediately.
- Fix the small correctness issues that can leak or mislead now:
  - scope contract context in reply suggestions to the conversation's own contract (or omit
    it until a real relation exists);
  - stop setting `lastAiReplyAt` for human replies;
  - apply a retention job to `AiInvocation` (and remove full answer text where it is not
    needed), and include invocation/eval artefacts in the erasure policy;
  - add a cost budget to every thread-generation endpoint.

**Exit criteria:** deterministic behaviour still passes; with no approved member-data
surface, no thread message, member fact or member query reaches a hosted provider; the
console has no enabled-looking control that does nothing; the assessment's stale G13 is
corrected.

### WP1 — Privacy and runtime foundation

Deliver:

- `dataPolicy.ts` (or equivalent): surface × data-class allow-list, checked at every provider
  call; no provider client calls bypass it.
- Redaction utilities for model input (email, phone, account/reference-like digit strings,
  names where feasible) and an output PII scan; placeholders resolved in the backend.
- Per-user, per-conversation and per-tool budgets; one generation retry on 429 with
  `Retry-After`; small circuit breaker; structured "busy/unavailable" result.
- Embedding preflight: explicit `AI_EMBEDDING_MODEL`; non-production warning when the
  requested mode cannot run; `/api/v1/ai/status` reports effective mode, configured model
  and degradation reason; production refusal remains.
- Structured logs with ids/outcomes only; scrub provider error bodies; retention for AI
  telemetry.
- AI turn/tool audit event types per the assessment §12.4.

**Exit criteria:** tests prove a denied surface never invokes `fetch`; redaction tests cover
the common Ethiopian phone/email/account formats; status matches what actually ran; a
provider outage returns a deterministic answer inside the timeout budget.

### WP2 — Agent orchestrator and read-only tools (the core)

Deliver the smallest real agent:

```text
modules/agent/
  agent.routes.ts      new authenticated turn endpoint; leave /api/v1/ai/ask working
  service.ts           turn lifecycle, bounded orchestration, fallback
  router.ts            deterministic intent/entity routing + clarification
  registry.ts          code-declared tools
  executor.ts          actor injection, validation, timeout, caps, audit, projection
  evidence.ts          typed provenance + numeric grounding
  tools/               knowledge, finance, marketplace, support
```

Turn flow:

1. Resolve actor from session/channel link.
2. Load only authorised context.
3. Classify deterministically; clarify if an entity/window is missing.
4. Retrieve public policy evidence.
5. Execute at most three allow-listed read tools with the actor context.
6. Build a typed evidence bundle and deterministic facts/calculations.
7. Compose the explanation (model only after the privacy gate approves; otherwise template).
8. Validate schema, citations, numbers against evidence, forbidden claims, PII and limits.
9. Return answer/clarification/refusal with limitations and typed evidence.
10. Persist minimal state: intent, tool names, evidence ids, outcome — not raw records.

First tool set (one or two per work package is fine):

- `knowledge.search` — public corpus;
- `finance.fees.calculate` — pure deterministic calculator, no records;
- `finance.wallet_summary` and `finance.transactions` — self only, after extracting the
  inline wallet route query into a service;
- `marketplace.contracts` and `marketplace.milestones` — party only;
- `account.verification_status` — self only (never documents).

Do not register a write. Do not register a generic query tool.

New response contract adds clarification, limitation, typed evidence and calculation
provenance to the existing answer. Extend numeric grounding to accept evidence, not just
knowledge text. Add a deterministic evidence-only answer for every tool, so the agent is
useful with the model disabled.

**Exit criteria:** a wallet/fee/contract status question returns tool-derived facts with
policy citations; a cross-account id returns the same shape as a missing record; a tool
timeout returns a limitation, not an invented answer; with `AI_PROVIDER=none` the same
tool-backed deterministic answer is returned.

### WP3 — Multi-turn on the website

- Short-lived Redis session keyed by user + channel; 30-minute sliding TTL; clear action.
- Carry only recent user/assistant turns, active intent, verified entity references,
  evidence references and pending clarification/confirmation id.
- Add the clarification contract and a focused one-question UI; never guess an entity.
- Thread turns keep using existing `Conversation` history only after `getConversationAccess`.
- New UI renders policy citations separately from "from your records" evidence.

**Exit criteria:** follow-up pronouns work; ambiguous input clarifies; sessions expire and
cannot leak across users; no raw records are stored in Redis.

### WP4 — Ticket preparation, confirmation and human handoff

- Implement the preview object and editable card from the assessment §10.3.
- Issue one-time confirmation records with preview hash, actor, channel, expiry and
  idempotency; test replay, concurrent confirm and expiry.
- Call existing `createConversation()` and `sendMessage()`; clearly attribute the
  AI-prepared, member-confirmed summary in the staff desk.
- Add deterministic escalation triggers (money missing, failed payout, suspended/locked
  account, active dispute, forbidden action requested, repeated failed troubleshooting,
  self-harm/fraud reports). The model may not invent a policy deadline.
- Wire the Support Desk's existing handoff views to these tickets. Replace the current unused
  generic approval records with the confirmation workflow, or remove them from the AI
  surface.

**Exit criteria:** no ticket without confirmation; double-click/retry cannot duplicate;
created ticket is visible to staff with the confirmed text; agent stops afterwards and SLA
clocks remain human-driven.

### WP5 — Make knowledge and RAG controls real

- Make retrieval honour collection scope, staleness, archived state and uploaded documents in
  every retrieval mode.
- Uploaded documents: either index embeddings through the existing indexer, or explicitly
  label them lexical-only; do not leave two inconsistent corpora.
- Filter archived documents in vector SQL; ensure archiving a built-in article actually
  removes it from answers.
- Add source/version/effective-date to evidence; reject stale or superseded citations.
- Decide hybrid vs lexical by measurement after the embedding model is chosen. Do not turn
  hybrid on merely because config exists.
- Expand golden/output cases for agent intents and the four languages. Wire eval runs to
  the new agent contracts.

**Exit criteria:** an admin's archive/scope change has an observable effect on the next
retrieval; a document is found consistently in the active mode; every policy claim cites a
retrieved reviewed source.

### WP6 — Telegram: repair first, then attach the same agent

Before adding the adapter, write failing tests and fix the Telegram integrity items:
no-op callbacks, incomplete scenes, success reported without backend confirmation,
ineffective privileged-action authorization, and link authentication. Then:

- verified linked account only; never infer identity from username/phone;
- Telegram adapter calls the same agent service and tool catalogue;
- render answer/clarification/confirmation with Telegram-safe text and one-time callback
  ids; no personal data or tool arguments in callback data;
- tickets from Telegram are the same `Conversation` rows, with channel origin recorded;
- a per-Telegram-user budget in addition to the platform-user budget.

**Exit criteria:** unlinked users get a link prompt; linked users get the same facts and tools
as on the website; confirmation callbacks are one-time and actor-bound; Support Desk sees
one ticket, not a copy.

### WP7 — Deferred capabilities

- Document intelligence (PDF/CSV/Excel): local extraction with type/size/malware checks,
  explicit consent, no KYC/dispute/financial documents to the model. Only after the privacy
  sign-off; OCR is a separate decision.
- Analytical/anomaly features: deterministic rules with stated windows and rule ids, built
  on the read tools; not model arithmetic.
- Long-term memory, staff-only copilots, streaming: later, each with its own approval.

---

## 4. Control-plane disposition

| Current control-plane item | Plan |
|---|---|
| Tools list, enabled flags, approval flags, "create tool" | Runtime registry in code is authoritative. Control plane may display real tools and toggle only code-registered ids. Delete arbitrary create; approval is enforced by the executor. |
| Default generic tools (SSO/CRM/billing/webhooks) | Remove from seed and UI. They describe a different product and have no implementation. |
| Workflows builder / runs | Keep only as an explicitly labelled dry-run definition tool until an executor exists. Do not show counts as automations performed. |
| Memory records/settings/erasure | Hide until WP3 session strategy is implemented. Then map to session state and real retention, not unused `AiMemoryRecord` rows. |
| Escalation rules/settings | Replace free-text conditions with typed deterministic triggers wired in WP4. Hide the rest. |
| Approval policy, approval requests | Use the WP4 one-time confirmation mechanism for the only write (ticket). Do not reuse a standalone approval screen as if it gates tools. |
| Service accounts and auth settings | Not AI-agent prerequisites. Remove from this surface or mark as platform-admin configuration; nothing consumes their tokens today. |
| `topP`, `maxSteps`, `retries`, behaviour/model/knowledge-scope settings | Either pass to the orchestrator (and test) or remove the control. `maxSteps`/`retries` become real only when the bounded loop exists. |
| Agent config (instructions, provider/model, temperature, max tokens, timeout, top-k, confidence, enabled) | Already read by runtime; keep. Fix `enabled` semantics and status. |
| Evals, logs, analytics, conversations, handoff, knowledge CRUD | Real; keep, and back with agent-specific tests/fields. |

---

## 5. Acceptance gates (must be true before "agent is equipped")

1. Every provider call goes through the data-policy gate; member-content surfaces are off
   until a written privacy decision exists.
2. A tool exists in the runtime registry only if it has a schema, executor, ownership check,
   tests, timeout/caps and audit. A UI row alone grants nothing.
3. Every tool call is governed by the authenticated actor; no model-supplied identity.
4. No tool can move money, approve KYC/disputes or modify financial records.
5. Ticket creation requires a consumed, unexpired, preview-bound, idempotent confirmation.
6. Policy answers cite retrieved, reviewed sources; tool answers cite typed evidence;
   numbers are grounded in evidence or deterministic calculation.
7. The same turn works deterministically with the model disabled.
8. No runtime setting is shown as active in the control plane unless a test proves it is
   read by the runtime.
9. Per-user and per-tool budgets, provider failure fallback, effective retrieval mode and
   redacted logs are verified.
10. CI passes: backend unit tests (with the new agent cases), type-check, route audit,
    frontend build/test, doc parity, secret scan. Live evals only on approved non-sensitive
    fixtures.

---

## 6. Decisions still needing sign-off

1. **May NVIDIA process member-specific facts at all?** Default in this plan: no, until a
   written decision says otherwise. Public policy text with redacted questions only.
2. **Which embedding model, and is embedding a member query approved?** Until chosen and
   approved, lexical only; never default the generation model into the embedding slot.
3. **Session durability:** Redis 30-minute session vs Postgres persistence.
4. **Ticket attribution:** member-authored approved text vs "prepared by YekisBot for X".
5. **Website first vs Telegram parity at launch.** This plan assumes website first.
6. **Retention periods** for AI invocations, sessions, feedback and audit artefacts.

These are decisions, not blockers to WP0/WP1/WP2 public-policy and tool-boundary work. Do not
start WP4 ticket creation, WP6 Telegram or WP7 documents until the relevant decision is
recorded.

---

## 7. First three implementation PRs

1. **PR-1 (WP0):** data-policy gate + disable unapproved external member surfaces + remove
   misleading default tools + correct stale docs. No new agent capability.
2. **PR-2 (WP1):** redaction, budgets, provider failure policy, embedding/status preflight,
   AI telemetry retention, audit events.
3. **PR-3 (WP2):** agent registry/executor/evidence + deterministic router + first three read
   tools + new authenticated turn endpoint; `/api/v1/ai/ask` keeps working.

Only after these are merged and reviewed should WP3 (multi-turn), WP4 (ticket), WP5
(knowledge) and WP6 (Telegram) proceed.

---

## 8. Current implementation status (2026-12-24)

This section is the authoritative status. The dated entries in `docs/CHANGELOG.md`
remain the audit log for each change.

| Area | Status | Evidence / what landed |
|---|---|---|
| WP0 containment + honest control plane | **Done (PR-1)** | Default-deny `modules/ai/data-policy.ts`; member thread content and query embeddings off by default; generic seeded tools and arbitrary tool CRUD removed. |
| WP1 privacy/runtime foundation | **Done (PR-2)** | Redaction/PII output scan; per-user/conversation Redis budgets; 429 retry + circuit breaker; provider error body scrubbing; `AiInvocation` retention worker and erasure; content-free turn/tool audit events; effective retrieval status. |
| WP2 orchestrator + read tools | **Partially done (PR-3/4/8/9 + marketplace reads, 2026-12-25)** | `modules/agent` router, code registry, Zod executor, typed evidence and `/api/v1/agent/turn`; **13 read-only tools**: `account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`. Deterministic wallet/fee/transaction/contract/verification/profile/gig/gig-order/job/proposal/dispute answers. **Remaining:** thread context; model-proposed plans; model-composed answers over member facts (blocked on privacy sign-off). |
| WP3 multi-turn website | **Partially done (PR-5/9)** | Redis session keyed by authenticated user + UUID (30-min sliding TTL, 6 turns only); no raw records in Redis; New chat/reset; pending fee clarification; last-intent fee follow-up (`what about 20,000?`). **Remaining:** general pronoun/entity resolution, context compaction, thread history in agent turns, separate policy vs records evidence UI, agent eval cases. |
| WP4 ticket confirmation + handoff | **Core done (PR-6/8)** | Editable preview; one-time Redis confirmation bound to user/session/tool/preview hash; atomic consume; replay idempotency; `createConversation()` + `sendMessage()` with `AI_PREPARED_CONFIRMED` origin and `ai-prepared` meta tag; audit events; deterministic escalation offers for high-risk reports. **Remaining:** richer Support Desk handoff-view wiring/cleanup of unused generic approvals; automatic escalation routing if desired. No other write tool exists. |
| WP5 knowledge/RAG controls | **Partially done (PR-7/8 + knowledge pack 2026-12-25)** | Collection scope/staleness/weights enforced; archived ids filtered from lexical and vector candidates; vector SQL archive/status filter; uploaded docs embedded best-effort after upload/reindex when configured (lexical fallback otherwise); citation/evidence `sourceType`/`sourceRef`/`version`/`updatedAt`; `retrieval-test` diagnostics. The reviewed 14-article pack is merged plus the Pipeline brief's `dashboard-pipeline` article (86 articles; 12 added, fees/disputes/reviews updated against live code); reviewed `questions` match as phrases, low-signal tokens cannot decide, broad overview routes to `how-yekis-works`, relevance floor + three-article prompt cap + one-article no-model fallback + tested HIGH-confidence threshold are enforced, and `tests/knowledge-pack.unit.test.ts` covers the pack questions and the Pipeline question. **Remaining:** measured hybrid-vs-lexical promotion, expanded multilingual/agent evals, feedback-to-golden-set review queue, `requireTwoSourceConfirmation` enforcement or removal. |
| WP6 Telegram | **Not started** | Repair integrity items first, then add an adapter that calls the same agent/session/tool/confirmation services; no separate intelligence. |
| WP7 deferred | **Not started** | Document intelligence (PDF/CSV/XLSX extraction/consent), deterministic analytical/anomaly tools, streaming, long-term/Postgres memory, staff-only copilots. |
| Verification | **Partial** | Unit/type/build/route/API-parity/doc/lockfile/secret gates pass locally (latest: `pnpm --filter backend test:unit` 105 files / 1064 tests, including 37 agent unit tests and 13 knowledge-pack tests; retrieval eval 89 cases at recall@4 1.00 / MRR 0.84; `ai-support-control-plane.test.ts` 10 tests on real Postgres/Redis). `tests/agent.integration.test.ts` (4 tests, 2026-12-25) passes against real Postgres + Redis for the five new read tools: ownership, free-text/attachment exclusion, telemetry/audit rows, deterministic turns and cross-account isolation. Full `pnpm --filter backend test` last ran 109 files / 940 tests with 4 failures outside this change in `route-inventory` (1) and `withdrawal-preconditions` (3); in a review rerun, `route-inventory` reproduced 1 failure while `withdrawal-preconditions` passed. **Not yet run:** Docker image build; the rest of the agent integration matrix in §9.2 (ticket confirmation → conversation, replay/expiry/concurrency, pgvector retrieval) is still open. |
| Console honesty | **Largely done (PR-1/9)** | Registry tool view is read-only; Agent Configuration shows explicit “stored only — not enforced” notices for Behaviour, Memory, Escalation and stored-only model fields (`topP`, `maxSteps`, `retries`). Knowledge scope/staleness/weight controls are live. Remaining stored/unenforced surfaces (memory records, generic approvals/service accounts, `requireTwoSourceConfirmation`) should be wired or hidden/removed. |

---

## 9. Remaining-work execution plan

### 9.1 Privacy/residency and embedding-model sign-off — decision gate, not a code task

Owners: data-protection/legal owner + platform owner; engineering prepares the technical evidence.

1. Maintain one data-flow register for every hosted-AI surface (`policy_answer`, thread content, query embeddings): provider/model/region, fields sent, redaction, retention.
2. Complete a DPIA/cross-border transfer review for NVIDIA; record the decision and conditions in `docs/COMPLIANCE_BLOCKERS.md`.
3. Choose the embedding model explicitly (`AI_EMBEDDING_MODEL`, 2048 dimensions), confirm cost/availability/residency, and decide whether member query text may be sent.
4. Only after written approval, set `AI_ALLOW_THREAD_CONTENT=true` / `AI_ALLOW_QUERY_EMBEDDINGS=true` in the approved environment and run a synthetic-input smoke test + documented rollback (`AI_PROVIDER=none`/lexical).

Useful engineering prep that can proceed now: an admin-visible AI data-policy status (effective flags, retrieval mode, blocking reason) and a sign-off template. **Flags stay off until then; member-data flows stay deterministic server-side.**

### 9.2 Database-backed integration tests + Docker CI

1. **Started 2026-12-25:** `tests/agent.integration.test.ts` now covers the real-Postgres read-tool ownership predicates for `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals` and `support.dispute_status`, exclusion of free text/attachments/evidence/counterparties, `AiToolExecution`/audit rows, the deterministic turn via the real Redis session and cross-account isolation. **Still to add:** agent turn → Redis session → ticket preview → confirm → `Conversation`/`ChatMessage` with `AI_PREPARED_CONFIRMED` origin; replay/expired/changed-preview/busy-concurrency cases; archived/collection-scoped retrieval on a real pgvector DB where available.
2. Add a CI job with `postgres:16` + `redis:7` services (or testcontainers equivalent); run migrations only against the `_test` database.
3. Add `docker build -t yekis:ci .` to CI and optionally run the image against test services and check `/health` + agent smoke endpoints.

### 9.3 Remaining read tools and broader follow-up context

Follow the existing pattern: service read → code-registered Zod tool with actor injection → minimal evidence projection → deterministic answer → router/service/test/docs.

1. **Gigs/orders and jobs/proposals — done 2026-12-25:** `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals` — caller-scoped; exclude counterparties, contract text/attachments; status/amounts/dates/counts only. Backed by `modules/gigs/gigRead.service.ts` and `modules/jobs/jobRead.service.ts`; router flows `gigs`, `gig_orders`, `jobs`, `proposals`; deterministic answers and `gig`/`gig_order`/`job`/`proposal` evidence; unit coverage in `tests/agent.unit.test.ts`.
2. **Disputes — done 2026-12-25:** `support.dispute_status` — own disputes only; stage/status/next step, never evidence files or free text. Backed by `modules/disputes/disputeRead.service.ts`; deterministic `DISPUTE_STATUS` answer and `dispute` evidence.
3. **Thread context:** short deterministic summary for a conversation only after `getConversationAccess()`; keep member thread text server-side until the privacy sign-off approves its use.
4. **Pronoun/follow-up context:** extend `AgentSessionState.pending` from fee-only to typed slots (`lastIntent`, `lastEntityType`, verified entity references, pending clarification/confirmation id). Never trust a client-supplied entity id; re-check ownership in the service. Add clarification for ambiguous entities.

**Acceptance:** cross-account ids return the same not-found response; no tool accepts userId from the model; deterministic fallback for each flow; audit/telemetry rows recorded.

### 9.4 Hybrid-vs-lexical measurement, evals and feedback-to-golden loop

1. Expand `modules/ai/evals/golden.ts`: English/Amharic/Oromo/Tigrinya retrieval cases, agent-intent cases (all read tools + escalation + ticket), and adversarial cases (prompt injection, cross-user ids, stale/archived docs, missing amount).
2. Run `pnpm --filter backend eval:assistant -- --retrieval-only` in lexical and hybrid on the same fixed golden set **once the embedding model is approved**; record recall@k, MRR, latency and cost in `docs/AI_RETRIEVAL_PLAN.md`; promote hybrid only if it clearly beats lexical within targets.
3. Add a staff-only review queue in AI Support Center for `AiAssistantFeedback` rows marked not helpful; a reviewer can accept a sanitized question into `AiEvalScenario`/golden fixture or dismiss. Never auto-promote raw member text/PII.
4. Wire eval scenarios/runs to the new `AgentTurnResponse` contract, not only the legacy assistant.

### 9.5 Telegram repair and shared adapter (two PRs)

1. **Repair integrity first:** failing tests then fixes for no-op callbacks, incomplete scenes, false success reporting, ineffective privileged-action authorization, and account-linking authentication.
2. **Then adapter:** Telegram calls the same `runAgentTurn()`/tools/sessions/confirmations; verified linked account only (never infer identity from username/phone); Telegram-safe text; callback data only one-time opaque ids; no PII/tool args in callback data; channel-scoped budgets; one-time confirm callbacks; the same SUPPORT conversation/ticket flow; parity tests vs web.

### 9.6 Document and analytical intelligence, streaming, long-term memory

- **Documents (after privacy sign-off for the data class):** explicit consent; type/size/malware checks; local extraction for PDF/CSV/XLSX → chunk → embed → index; no KYC/dispute/financial records; per-document source/version/retention; deletion via archive path. Start with CSV/Markdown/JSON text uploads (already supported), then add PDF/XLSX extraction with dependency/security checks.
- **Analytical tools:** deterministic ledger/escrow/transaction aggregates, period comparisons, fee breakdown and anomaly rules with explicit windows/rule IDs. Return calculations/evidence; the model never does arithmetic.
- **Streaming:** SSE/WebSocket after the turn contract is stable; keep the synchronous JSON endpoint as fallback.
- **Long-term/Postgres memory:** separate design after retention/erasure/consent are defined; current Redis sessions are short-lived and hold no record values. Do not enable `AiMemoryRecord` before that policy exists.

### 9.7 Recommended order

1. Privacy decision pack + embedding-model approval (parallel with engineering; blocks flag flips/hybrid promotion).
2. Integration-test harness + CI services/Docker.
3. Thread context and broader follow-up context (the gigs/orders, jobs/proposals and dispute read tools landed 2026-12-25).
4. Eval expansion + hybrid measurement + feedback review queue.
5. Telegram integrity repair, then shared adapter.
6. Document/analytical tools, then streaming/long-term memory after retention design.

The gigs/jobs/proposals and dispute read tools landed on 2026-12-25. The next coding PR is the real-Postgres agent integration test in §9.2 (local Postgres/Redis are available), then **thread context and broader follow-up context**; the privacy/embedding decision is a document/sign-off task, not a code change.
