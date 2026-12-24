# Database Guide

Last updated: 2026-12-15

PostgreSQL is the transactional source of truth. Prisma defines the application model in `apps/backend/prisma/schema.prisma`; SQL migrations in `apps/backend/prisma/migrations` define the deployed history.

## Core Model Map

```mermaid
erDiagram
  User ||--|| KycRecord : has
  KycRecord ||--o{ KycDocument : contains
  KycRecord ||--o{ KycReviewEvent : has
  User ||--o{ ConsentRecord : grants
  User ||--o{ Job : posts
  Job ||--o{ Proposal : receives
  User ||--o{ Proposal : submits
  Job ||--o| Contract : becomes
  Contract ||--o{ Milestone : contains
  Milestone ||--o{ PaymentTransaction : funded_by
  Milestone ||--o| EscrowHold : held_by
  Milestone ||--o| Dispute : may_have
  Dispute ||--o{ DisputeEvidence : contains
  User ||--o| Wallet : owns
  User ||--o{ WalletTopUp : requests
  User ||--o{ PayoutTransaction : initiates
  User ||--o{ Notification : receives
  TelegramBroadcast ||--o{ TelegramBroadcastDelivery : records
  TelegramBroadcast ||--o{ BroadcastEmailDelivery : records
  TelegramBroadcast ||--o{ BroadcastSmsDelivery : records
  User ||--o{ TransactionFlag : reviewed_for
  User ||--o{ AuditLog : acts_in
  Conversation ||--o{ ConversationParticipant : includes
  Conversation ||--o{ ChatMessage : contains
  User ||--o{ DirectThread : client_in
  User ||--o{ DirectThread : freelancer_in
  DirectThread ||--o{ DirectMessage : contains
  User ||--o{ UserSkill : has
  Skill ||--o{ UserSkill : assigned_to
  User ||--o{ Review : writes
  User ||--o{ Review : receives
  Contract ||--o{ Review : contains
  User ||--o{ PortfolioItem : showcases
  User ||--o{ UserAvatar : uploads
  User ||--o| ProfileStudio : designs
  User ||--o{ ProfileStudioRevision : publishes
  User ||--o{ ProfileStudioMedia : uploads
  User ||--o{ FeaturedLog : featured_in
  User ||--o{ ProfileReport : reported_in
  User ||--o{ ProfileView : viewed_in
  Gig ||--o{ GigPackage : has
  Gig ||--o{ GigOrder : receives
  GigOrder ||--o| GigReview : rated_by
  GigOrder ||--o| Dispute : may_have
  LedgerJournal ||--o{ LedgerEntry : contains
  LedgerAccount ||--o{ LedgerEntry : records
```

## Entity Responsibilities

| Model | Responsibility and important invariants |
|---|---|
| `User` | Unique email, phone, UCID, optional Fayda/Telegram/Google/Apple/Facebook IDs; marketplace and staff roles; cached KYC fields and lifetime earn/spend totals; `isGuestContact` flag for support widget identities; independent `emailBroadcastOptOutAt` and `smsBroadcastOptOutAt` channel preferences, so opting out of one broadcast channel never changes the other (both are exported under PDPP Art. 13 and cleared on Art. 15 erasure, as is `phoneVerifiedAt` while the AML-required `phone` is retained); nullable `guideProgress` JSONB storing per-user Yekis Guide tour completion, skipped tours, dismissed prompts, and last step state (exported under PDPP Art. 13 and cleared on Art. 15 erasure). **`email` is stored lower-cased and trimmed** — the canonical form the login lookup, the OAuth path and the email-OTP proof all use — so an account is never unreachable by the sign-in that follows it, and one mailbox cannot hold two accounts spelled differently |
| `AiAssistantFeedback` | One row per YekisBot answer a member rated. `kind` (`answer` / `suggest-replies` / `digest` / `deal`), `helpful`, an optional `comment`, the `prompt` and the `answerExcerpt` (both capped at 600 characters), the cited `sources` and the `conversationId` it came from. It is the raw material for the assistant's next eval set - a "not helpful" is a question the corpus or the prompt failed to answer - and it never stores the conversation itself |
| `AiAgentConfig` | Singleton (`id = "default"`) runtime configuration managed by the AI Support Center Agent Configuration screen: enabled flag, name/description, instructions, behavior instructions, policy constraints, tone, provider/model, temperature/topP/maxTokens/timeoutMs, retrievalTopK, confidenceThreshold, maxSteps/retries, memory toggle/retention, escalation thresholds/keywords/notify, approval refund limit/role/timeout, locale and optimistic `version`. Read on every assistant call by `modules/ai-support/runtime.ts` so saved changes apply immediately; lazily seeded by `ensureAiSupportDefaults()` |
| `AiAgentConfigVersion` | Immutable snapshot of `AiAgentConfig` per saved version (`version` unique, `config` JSON, `changeNote`, `createdById`, `createdByName`, `createdAt`). Written by `updateAgentConfig`; restoring a version copies its snapshot back into `AiAgentConfig` as a new version. Serves the versions history/restore UI and Testing versions comparison |
| `AiSetting` | Key/value JSONB store for control-plane settings keyed by `key` with `category` (`agent.behavior`, `agent.model`, `agent.tools.policy`, `agent.escalation`, `knowledge.settings`, `memory.settings`, `testing.settings`, `security.approvalPolicy`, `security.auth`, `settings.workspace`). Rows are lazily seeded with defaults by `ensureAiSupportDefaults()` and updated by the matching PATCH/PUT routes |
| `AiToolSetting` | A legacy tool-permission row (`name` unique, `displayName`, `category`, `description`, `scope`, `enabled`, `requireApproval`, timestamps). **Not a capability:** `modules/agent/registry.ts` is authoritative; only its five read-only tools are executed/listed and a row grants nothing. The retired generic seed no longer writes these rows; the arbitrary `/agent-tools` create/update/delete routes were removed |
| `AiToolExecution` | One row per agent tool invocation (`toolName`, `conversationId?`, `workflowRunId?`, `userId?`, `status`, `latencyMs`, `input`/`output` JSON, `error`, `createdAt`). The PR-3 executor writes only `{ argumentHash, fields }` as input and `{ ok, evidenceCount }` as output — no raw member values — plus an error code. Feeds Overview/Analytics tool metrics, Logs tool entries and Settings usage counts |
| `AiWorkflow` | Automation workflow definition (`name`, `description`, `category`, `status` DRAFT/PUBLISHED/ARCHIVED, `trigger`, `version`, `definition` JSONB holding validated `{ nodes, edges }`, `createdById`, `publishedAt`, `lastRunAt`, timestamps). Create/update validates the definition shape; publish/archive/duplicate mutate status and version |
| `AiWorkflowRun` | One persisted execution of a workflow (`workflowId`, `workflowVersion`, `status`, `trigger`, `input`/`output` JSON, `steps` JSON array, `error`, `startedAt`, `finishedAt`, `durationMs`, `triggeredById`). Builder/control-plane runs are recorded with `output.mode = "dry_run"` and never claim external side effects; runs feed the Workflows runs tab, Logs and Analytics |
| `AiMemoryRecord` | Long-term customer context entry (`userId?`, `conversationId?`, `scope`, `key`, `content`, `source`, `isActive`, `expiresAt`, timestamps). Surfaced by the Memory screen; erasure deactivates/deletes rows and appends a request entry to `memory.settings.erasureRequests` |
| `AiEvalScenario` | Evaluation test case (`name`, `suite`, `kind`, `question`, `expectedOutcome`, `expectedKeywords`, `expectedArticleIds`, `severity`, `isEnabled`, `isBuiltIn`, timestamps). Built-in scenarios seed lazily from `RETRIEVAL_CASES` under the `Golden Retrieval` suite; staff can add/edit/delete custom scenarios through `/testing/scenarios` |
| `AiEvalRun` | One execution result of an evaluation scenario (`scenarioId` FK cascade, `suite`, `status`, `passed`, `score`, `model`, `provider`, `answeredBy`, `latencyMs`, `question`, `actualAnswer`, `expectedOutcome`, `failureReason`, `sources` JSON, `grounding`, `configVersion`, `triggeredById`, `createdAt`). Produced by real assistant calls in `runScenario`/`runSuites` and aggregated into suite pass rates, run history and model/version comparisons |
| `AiConversationMeta` | Control-plane metadata keyed by `conversationId` unique: derived status (`OPEN` / `PENDING` / `ESCALATED` / `RESOLVED`), priority, topic, channel, `aiEnabled`, resolution source, escalation reason/timestamps, resolved-at, summary, tags, `lastAiReplyAt`, timestamps. Keeps Support Inbox assignment/status metadata without changing the chat module's `Conversation` invariants. Confirmed agent-created tickets are tagged `ai-prepared` and carry the approved preview summary |
| `AiApprovalRequest` | Human approval gate for sensitive agent actions (`action`, `summary`, `amountMinor?`, `conversationId?`, `workflowRunId?`, `status` PENDING/APPROVED/DENIED, `requestedById`, `decidedById`, `decisionNote`, `expiresAt`, `decidedAt`, timestamps). Created/decided in Security, merged into notifications and activity logs |
| `AiInvocation` | Telemetry row per assistant answer (`kind`, `question`, `answer` stored as a 500-char excerpt, `conversationId?`, `userId?`, `provider`, `model`, `intent`, `answeredBy`, `outcome`, `grounded`, `confidence`, `actionRequest`, `latencyMs`, `sources` JSON, `error`, `configVersion`, `createdAt`). Written best-effort by `recordInvocation` after runtime generation; feeds Analytics, Testing, Logs, Settings usage and agent configuration insights. Deleted after `AI_TELEMETRY_RETENTION_DAYS` (default 30) by the daily `ai-telemetry-retention` worker, and removed by a completed memory erasure for the user/conversation. Never contains credentials |
| `ConsentRecord` | Purpose-specific consent history captured at registration |
| `KycRecord` | One per user; tier/status, Fayda eSignet fields, PEP screening metadata, review metadata, `periodicReviewPending` and `nextReviewDueAt`. A forced re-review commits `periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit in one transaction before the transactional member notice is attempted; a failed request audit rolls the marker back, while a later notice failure cannot |
| `KycReviewEvent` | Immutable log of each staff KYC decision (VERIFIED/REJECTED) with tier at decision time |
| `KycDocument` | Metadata/path for object-stored identity evidence; never stores raw file bytes |
| `Job` | Client-owned scope, category, budget, deadline, proposed milestone JSON, `screeningQuestions` |
| `Proposal` | Freelancer offer; unique on `(jobId, freelancerId)`; supports `COUNTER_OFFERED` status |
| `Contract` | One per job; client/freelancer parties, immutable PDF path, independent signatures, `ContractStatus` (ACTIVE/COMPLETED/TERMINATED/CANCELLED), `cancellableUntil` for 7-day cooling-off right |
| `Milestone` | Contract amount/due date and escrow state; can have one dispute |
| `EscrowHold` | Supplementary escrow hold record linked to a milestone |
| `PaymentTransaction` | Provider attempt/status/payload; unique provider transaction ID. Telebirr transactions store the merchant order ID formatted as `YKS-<timestamp>-<6char>` |
| `Wallet` | One balance per user in integer minor units |
| `WalletTopUp` | Receipt-backed manual credit request and staff decision (also covers automated checkout flows) |
| `PayoutTransaction` | Freelancer withdrawal record tracking Telebirr B2C disbursement lifecycle (PENDING → PROCESSING → CONFIRMED/FAILED/REVERSED); wallet balance is rolled back automatically on FAILED |
| `Dispute` | Polymorphic dispute: linked to either one `milestoneId` (contract milestone) or one `gigOrderId` (gig order) — a DB CHECK enforces exactly one subject per row. Unique per subject. Staged deadlines, resolution outcome, and optional split. Carries the SLA fact `firstRespondedAt` (the mediator claimed the case or recorded a recommendation) |
| `DisputeEvidence` | Statement or staff mediation note tied to a dispute; tracks `submittedByRole` (`CLIENT`, `FREELANCER`, or staff role) and `isInternal` (staff-only notes excluded from party views and evidence bundles) |
| `TransactionFlag` | AML/TMS rule result and staff review/STR metadata (includes `strDeadlineAt` — 24h STR SLA clock set at detection) |
| `Notification` | User notification ledger and delivery metadata. `pushSentAt` records the first OS-level push and `pushReminderCount` caps the unread-digest reminders (default 2) |
| `Conversation` | Support or direct chat thread (`type`: `ConversationType` = `SUPPORT` \| `DIRECT`, default `SUPPORT`) with participant relations, `creatorId`, and `assignedStaffId` for scoped staff access; private `DIRECT` member threads are excluded from staff support queues, SLA clocks, and staff sockets. Carries `firstRespondedAt` (staff's first reply) and `resolvedAt` (ticket closed) |
| `ConversationParticipant` | Junction table for `Conversation` ↔ `User` |
| `ChatMessage` | Messages in a support `Conversation`; `origin` and `externalId` are generic provenance/idempotency markers. Confirmed agent-created tickets post the member-approved summary with `origin = "AI_PREPARED_CONFIRMED"` (other rows stay `INTERNAL` / `STAFF_INTERNAL` / future channel values) |
| `ChatEmailReminder` | One row per `(conversationId, userId)` that has already been emailed the batched chat reminder. `lastNotifiedMessageId` is the newest unanswered message the email covered (so it is never emailed twice), `reminderCount` caps follow-ups and `lastSentAt` spaces them. Deleted when the member reads or replies, which starts a fresh streak |
| `DirectThread` | 1-on-1 negotiation thread between a client and freelancer (optionally scoped to a job) |
| `DirectMessage` | Messages within a `DirectThread` |
| `AuditLog` | Append-only event record for important state transitions; hardened with `actorRole`, `action`, `previousState`, `newState`, `amountMinor`, `requestId`, `ipAddress`. Every row carries `retentionUntil` — the instant after which it may be purged (createdAt + `AUDIT_RETENTION_YEARS`, default 10 years) |
| `Skill` | Standardized skills available for profiles |
| `UserSkill` | Junction table for user skills and proficiency |
| `Review` | Double-blind contract feedback (author, target, contract, rating, comment, optional `response`). **One row per party per contract** — `@@unique([contractId, authorId])`, not a unique `contractId` — because the client reviews the freelancer and the freelancer reviews the client. Visible once both parties submit or the 14-day window expires |
| `PortfolioItem` | Freelancer work samples (title, description, URL, attachments) |
| `UserAvatar` | Uploaded profile photo bytes (`BYTEA`, JPEG/PNG/WebP, ≤2 MB) with `contentType` and `sizeBytes`. `User.avatarUrl` stores the short public URL `/api/v1/users/avatars/<id>`, never the image itself — that column is `VARCHAR(500)` and is selected by chat, contract, gig and featured queries. Each upload creates a new id (so the URL is immutable and can be cached forever); the previous row for that user is deleted in the same transaction. PDPP erasure deletes the rows explicitly because erasure retains the `User` row |
| `ProfileStudio` | One editable profile design per member: the bounded `draft` JSON, an optimistic-concurrency `revision` token, the nullable `publishedRevision` pointer, `publishedAt`, and moderation fields (`hiddenAt`, `hiddenByStaffId`, `hiddenReason`). Public profile reads resolve only the published revision snapshot; drafts and moderation metadata stay owner/staff-only. Cascades on user delete and is explicitly erased/exported under PDPP |
| `ProfileStudioRevision` | Immutable published snapshots of a member's profile design (`revision`, `draft`, optional `note`, `publishedAt`, `createdByUserId`). Unique on `(studioId, revision)` and indexed by `userId`; bounded to the newest 20 snapshots per studio. Restoring a revision moves the public pointer and working draft together inside a transaction. Never edited in place |
| `ProfileStudioMedia` | Same-origin uploaded studio image bytes (`BYTEA`, JPEG/PNG/WebP, ≤10 MB, quota 40 images / 60 MB per user) with `contentType`, `sizeBytes`, optional `width`/`height` and `originalName`. Served at `/api/v1/users/studio/media/<id>` with immutable cache and `nosniff`; ownership is verified before a draft can reference it, referenced media cannot be deleted, and PDPP erasure removes the bytes explicitly |
| `FeaturedLog` | History of users featured in the talent carousel |
| `ProfileReport` | Moderation flags against inappropriate profile content |
| `ProfileView` | Analytical tracking of profile views |
| `CounterOffer` | Counter-offer record from proposal negotiation |
| `Gig` | Freelancer service package (Fiverr-style); owns `GigPackage` tiers, `GigOrder`s, and `GigReview`s; must pass staff moderation before status can reach `ACTIVE`. The staff decision is kept on the row: `moderationNote` (why a listing was not approved) and `moderatedAt` (when the decision was made), both nullable, so the seller can see the reason on their own gig card instead of having to chase staff for it |
| `GigPackage` | Pricing tier under a gig (BASIC/STANDARD/PREMIUM); unique `(gigId, tier)` |
| `GigOrder` | Client purchase of a package; reuses `EscrowState` + `totalChargeMinor`; revision loop counters; supports `DISPUTED` status |
| `GigReview` | Client review of a completed order, with `categoryRatings` JSON (communication/quality/deadline/value) |
| `PlatformOperatingAccount` | Singleton platform financial account; tracks `accumulatedWithholdingMinor`, `accumulatedVatMinor` |
| `PlatformFeeCredit` | Ledger of platform fee credits from each escrow release (supports both `milestoneId` and `gigOrderId`) |
| `WithholdingRemittanceReport` | Monthly withholding tax remittance reports generated by the monthly BullMQ worker; tracks ERA filing status |
| `LedgerAccount` | General ledger account in chart of accounts (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE); includes `1000-ASSET-TELEBIRR`, `1010-ASSET-CBE`, `1020-ASSET-MPESA` *(accountant to confirm code and name)*, `2000-LIABILITY-ESCROW`, `2050-LIABILITY-WITHHOLDING-ERA`, `2060-LIABILITY-VAT-PAYABLE`, `4000-REVENUE-PLATFORM-FEES`, `4010-REVENUE-DISBURSEMENT-FEES`, and per-user `2100-USER-*`; tracks running `balanceMinor` |
| `LedgerJournal` | Atomic accounting transaction container with unique `idempotencyKey` and references |
| `LedgerEntry` | Individual debit or credit line item; enforces zero-sum invariant per journal |
| `PasswordResetToken` | Time-limited token for the password reset flow |
| `TelegramLoginCode` | Short-lived code issued during Telegram QR/web-login start, redeemed to mint a session |
| `PhoneVerificationCode` | SMS OTP for phone number verification. `purpose` scopes the code to the proof it gives — `PHONE_VERIFICATION` (control of the number) or `WITHDRAWAL` (approval of one payout) — so there is one outstanding code per (phone, purpose) and a login code can never approve a payment |
| `EmailVerificationCode` | Email OTP for email address verification — the **onboarding** channel, used while the SMS provider is unconfigured. `User.email` is the login identifier and the destination of every transactional mail, so an unproven address is somebody else's inbox. Only the salted SHA-256 of the code is stored; verified rows are kept as the audit trail of which address was ever proven |
| `WorkspaceReminder` | User-scoped personal calendar reminder (`title`, UTC `dueAt`, optional `note`, optional `contractId` / `milestoneId`, `completedAt`); rendered exclusively in the Schedule Calendar (never in Kanban or KPIs), cascades on user deletion |
| `SavedTalent` | Server-persisted freelancer bookmark shortlist with unique `(userId, talentId)` constraint and cascade delete on both owner and target user |
| `TelegramBroadcast` | Admin-authored multi-channel announcement: internal `name`, optional bold `heading`, escaped `body`, optional `imageUrl` and one `linkUrl`/`linkLabel` button, a `BroadcastAudience`, and a lifecycle (`DRAFT` → `SENDING` → `SENT`/`PARTIAL`/`FAILED`, with `SENDING` → `CANCELLED`). `sendToUsers` (default true) selects direct messages; optional `channelTarget` adds one allow-listed channel post tracked by `channelStatus`, `channelMessageId`, `channelError` and `channelSentAt`; `sendToEmail` adds the verified, non-opted-out email audience tracked by `emailSubject`, `emailRecipientCount`, `emailDeliveredCount`, `emailFailedCount`, `emailError` and `emailSentAt`; `sendToSms` adds the verified, non-opted-out phone audience tracked by `smsRecipientCount`, `smsDeliveredCount`, `smsFailedCount`, `smsError` and `smsSentAt`. Carries the Telegram `recipientCount` plus `deliveredCount`/`failedCount` counters, the author (`BroadcastAuthor`) and the sender (`BroadcastSender`) |
| `TelegramBroadcastDelivery` | One row per Telegram recipient of a broadcast run: `chatId`, `SENT`/`FAILED`, the Telegram error text, and `sentAt`. Unique on `(broadcastId, userId)` so a retried batch cannot deliver the same message twice |
| `BroadcastEmailDelivery` | One row per email recipient: the address snapshotted at send time, `SENT`/`FAILED`, provider message id/error, and `sentAt`. Unique on `(broadcastId, userId)`; indexed on `(broadcastId, status)` |
| `BroadcastSmsDelivery` | One row per SMS recipient in the queue-time snapshot: `broadcastId`, `userId`, the phone targeted at queue time (`VARCHAR(32)`), status `PENDING` -> `SENDING` -> `SENT`/`FAILED`, nullable configured-provider id, nullable refusal/error text, nullable `sentAt` and `createdAt`. Unique on `(broadcastId, userId)`; indexed on `(broadcastId, status)`; both foreign keys cascade. A worker claims a `PENDING` row as `SENDING` before the provider call; recovery closes unresolved rows as unconfirmed `FAILED`, never by re-resolving the live audience. `SENT` means the provider accepted the request, not that a later handset delivery receipt was received |
| `PushSubscription` | One browser/web-push subscription per endpoint: `userId`, `endpoint` (unique, ≤1024 chars), `p256dh`/`auth` keys, optional `userAgent`, `failureCount` and `lastSuccessAt`. Push is a delivery channel only — the `Notification` row remains the source of truth. Rows are removed when the push service answers 404/410, or after eight consecutive non-terminal failures |
| `KnowledgeDocument` | One reviewed source in the assistant's retrieval index: stable citation `articleId`, `sourceType` (`kb`, and future `faq`/`policy`/`ticket`), `sourceRef` for provenance, `title`, `locale`, and a `contentHash` so an unchanged document is never re-embedded. Unique on `(articleId, sourceRef, locale)`. Read by the AI module only; it contains no member data today |
| `KnowledgeChunk` | One embeddable slice of a `KnowledgeDocument`: `chunkIndex`, the text that is embedded and shown to the model, an estimated `tokenCount`, and `contentHash` for the skip-unchanged cache. Unique on `(documentId, chunkIndex)`, cascades on document delete. The vector itself lives in `KnowledgeChunkEmbedding`, a raw-SQL table the indexer creates with a `halfvec(2048)` column and an HNSW cosine index (Prisma cannot model the `vector`/`halfvec` type), and is queried with `$queryRaw` only — see `docs/AI_RETRIEVAL_PLAN.md` |
| `EngagementEvent` | Append-only behavioural event log written by `track()` after the business transaction commits. `eventName` is a closed application-level union (a `VARCHAR(80)`, deliberately not a DB enum, so adding an event is a code change rather than a migration), `role` is the side the action happened under, and `metadata` is a sanitised `JSONB` bag that **cannot** carry email, phone, name or token values. Indexed on `(userId, occurredAt)`, `(eventName, occurredAt)` and `occurredAt`; the retention sweep deletes rows older than `ENGAGEMENT_EVENT_RETENTION_MONTHS` (default 13). Deleted on PDPP erasure and included in the data export |
| `UserLifecycle` | One derived row per `(userId, role)` — two rows for a `BOTH` account — holding the current `LifecycleStage`, when it last changed, the last-seen timestamp, the lapse message budget (`lapseMessageCount`) and `sunsetAt`. Written only by the daily lifecycle scan, never by a request path; it is a small derived record rather than a behavioural history, so the event retention sweep does not delete it. Unique on `(userId, role)`, indexed on `(stage, lastActiveAt)` and `lastMessageAt`, cascades on user delete |
| `NotificationPreference` | One row per member holding the lifecycle choices: `lifecycleMutedAt` (the single mute, honoured by every channel), `lifecycleChannel` (the member's chosen channel, `NULL` = platform default order) and `lifecycleUpdatedAt`. Created on first write, so the table only holds accounts that expressed a choice. **Locale and timezone are deliberately not duplicated here** — they live on `User.languagePreference` and `User.timezone`. Unique on `userId`, cascades on user delete, included in the PDPP export and erased with the account |
| `MessageSend` | One row per lifecycle delivery attempt, written **before** the channel is called so the unique `dedupeKey` is the idempotency record: the same logical message can only ever be attempted once. Holds the journey `role`, the template key, the `LifecycleStage`, the `LifecycleMessageCategory` (`SERVICE` or `PROMOTIONAL`), the channel, the status (`SENDING` → `SENT`/`FAILED`), the requested locale and the locale actually used plus the `localeFallback` flag (true when Oromo/Tigrinya copy fell back to English), the provider reference or the failure reason, and `sentAt`. No message body is stored — the copy lives in the locale files. Unique on `dedupeKey`, indexed on `(userId, status, sentAt)`, `(userId, role, createdAt)` and `(status, createdAt)`, cascades on user delete, included in the PDPP export and erased with the account |
| `ProofStatSnapshot` | One dated, aggregate-only snapshot of a publishable platform statistic. Written by the single shared proof-stat service from the double-entry ledger. Holds the statistic key, the unit (`ETB` in minor units or `COUNT`), the **publishable** value (money already rounded DOWN to a coarse bucket), the exact `rawValue` kept for audit but never published, the `asOf` moment the ledger was true and the `snapshotDate` (the UTC day). No member id, no name and no transaction reference — a row identifies nobody. Unique on `(statKey, snapshotDate)`, so there is at most one snapshot per statistic per day, indexed on `(statKey, asOf)` |

## Monetary Representation

All monetary values are integers in minor units. For ETB, `100` represents ETB 1.00. This applies to budgets, proposal amounts, milestones, payments, wallets, withholding, top-ups, and dispute splits. Floating-point values are accepted only at selected UI/form boundaries and converted before persistence. (Telebirr API communication converts minor units to decimal strings e.g. `500.00` externally without affecting DB storage).

## Enforced Invariants

- `Job.jobId -> Contract` is one-to-one through unique `Contract.jobId`.
- A freelancer has at most one proposal per job.
- Each provider transaction identifier is unique (e.g. Telebirr order ID format: `YKS-<timestamp>-<6char>`).
- Telebirr C2B Web Checkout integration requires no schema changes (`TELEBIRR` already exists in the `PaymentProvider` enum).
- One provider reference backs at most one live `WalletTopUp`, **across the whole platform** (any account), for the statuses `PENDING`, `CHECKOUT_PENDING`, `APPROVED` and `FLAGGED`. This is enforced in `topup.service.ts` (`findActiveTopUpByReference` + `pg_advisory_xact_lock`) rather than by a unique index, because the comparison is `lower(btrim("referenceNumber"))` and is scoped to a subset of statuses — neither of which a plain unique constraint can express, and because rows written before the guard existed would make the index fail to build. `REJECTED` rows are deliberately reusable: a rejection can be about the photograph, not the transfer.
- Historical duplicates are **not** repaired automatically. The read-only query below lists references that are still held by more than one live row, so the finance team can decide per reference instead of a script moving money on judgement it does not have:

  ```sql
  SELECT lower(btrim("referenceNumber")) AS reference,
         count(*) AS live_rows,
         array_agg(id ORDER BY "createdAt") AS topup_ids,
         array_agg("userId" ORDER BY "createdAt") AS user_ids
  FROM "WalletTopUp"
  WHERE "referenceNumber" IS NOT NULL
    AND status::text IN ('PENDING', 'CHECKOUT_PENDING', 'APPROVED', 'FLAGGED')
  GROUP BY 1
  HAVING count(*) > 1
  ORDER BY live_rows DESC, reference;
  ```

  Zero rows is the healthy answer. Any row means two staff approvals could still credit one deposit twice, and the second row must be rejected (with the reason recorded) before the first is approved.
- A partial unique SQL index permits at most one `PENDING` payment transaction per milestone.
- A milestone has at most one dispute through unique `Dispute.milestoneId`.
- A gig order has at most one dispute through unique `Dispute.gigOrderId`.
- A `Dispute` row must have exactly one subject — either `milestoneId` OR `gigOrderId` — enforced by a DB CHECK constraint (`Dispute_subject_check`).
- A dispute also retains `contractId` for efficient party and queue queries.
- A wallet and KYC record are each one-to-one with a user.
- Release/refund/split services combine guarded updates with Prisma transactions; constraints support, but do not replace, service state checks.
- `AuditLog` is insert-only by application convention and database privileges. Historical rows appended prior to Phase A hardening (where KYC reviews, STR/compliance lifts, background SLA alerts, and webhook top-up/escrow callbacks recorded the subject/target `userId` in `AuditLog.userId` instead of `staffUserId` or `actorRole: "SYSTEM"` + `metadata.targetUserId`) are **never modified or deleted** per ten-year AML immutability; query paths (`GET /api/v1/admin/audit-logs?userId=` and `getUserSummary`) match both actor `userId` and `entityId`/`metadata.targetUserId`.
- `AuditLog.retentionUntil` is NOT NULL: an audit row without a defined expiry is the ambiguity the ten-year retention requirement exists to remove. The purge runs through the `SECURITY DEFINER` function `purge_expired_audit_logs()`, which the application role may call but through which it holds no `DELETE` privilege on the table. The function deletes a row only when **both** its stamp has expired **and** it is at least ten years old, so a misconfigured retention period cannot shorten a statutory obligation.
- A contract has at most two reviews, one from each party, enforcing the double-blind system. The key that guarantees it is the composite `Review(contractId, authorId)` unique index (`20261209140000_reciprocal_contract_reviews` replaced the single-column `contractId` index): a unique `contractId` let the first party review and made the second submission fail on a constraint, while every reveal path assumed both directions existed.
- Reviews are only visible once both parties have submitted them, or the 14-day window expires. `GET /api/v1/contracts` projects that rule per viewer (`myReview`, `counterpartyReview`, `counterpartyReviewPending`, `reviewEligible`) and never returns a still-blind comment, so the rule is enforced for every client rather than in the UI.
- Profile completeness percentage is dynamically calculated based on skills, bio, portfolio, and verified status.
- `LedgerJournal` entries must sum to zero (zero-sum invariant enforced by application `postJournalEntry` before insert, PostgreSQL statement triggers in `20261013120000_ledger_journal_balance_guard`, and checked via `pnpm --filter backend ledger:check`). `ledger:check` additionally reconciles every cached `LedgerAccount.balanceMinor` with its entries, and `PlatformOperatingAccount` with `PlatformFeeCredit` and GL `4000-REVENUE-PLATFORM-FEES` / `2050-LIABILITY-WITHHOLDING-ERA`; drift fails on a dev database and warns on `*_test`. The GL `2000-LIABILITY-ESCROW` balance is compared against active (non-`seed-`) escrow holds for reporting only. Local/test drift is repaired by `pnpm --filter backend ledger:repair-dev` (dry run by default, `--confirm` to apply, local `marketplace`/`marketplace_test` only); production drift is corrected with adjusting journals, never by deleting or editing entries. A `DEFERRABLE INITIALLY DEFERRED` commit-time guard rejecting zero-entry/empty `LedgerJournal` headers is deferred until before production and must be proven inside interactive `prisma.$transaction(async (tx) => ...)` transactions before shipping.
- A broadcast has at most one delivery row per recipient (unique `(broadcastId, userId)`), so a worker retry cannot message the same member twice for the same run. This applies independently to `TelegramBroadcastDelivery`, `BroadcastEmailDelivery` and `BroadcastSmsDelivery`.
- SMS delivery rows move `PENDING` -> `SENDING` -> `SENT`/`FAILED`: queueing writes the recipient/phone snapshot as `PENDING`, the worker claims a row as `SENDING` before the provider call, and the outcome replaces the claim only while it is still `SENDING`. A post-queue opt-out, suspension, audience mismatch, unverified phone or changed number is therefore a `FAILED` row with a compliance-skip prefix; cancellation closes `PENDING` rows as cancelled and `SENDING` rows as unconfirmed; an unresolved row after a worker stop is an explicit unconfirmed `FAILED` row. `smsRecipientCount` remains the durable snapshot size, and `SENT` records provider acceptance only, never guaranteed handset receipt.
- A forced KYC re-review is durable before notification: `KycRecord.periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit commit in one transaction, so an audit failure rolls the marker back and no email is attempted. The notice outcome is then written as `KYC_FORCED_REREVIEW_EMAIL_SENT`, `KYC_FORCED_REREVIEW_EMAIL_FAILED` or `KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED` with a stable `reasonCode`; the not-attempted row stores `error: null` and an explanatory `reason`. No email-delivery table is created for this action, an email failure never rolls back the review marker, and an outcome-audit failure only logs.
- **Admin user actions reuse existing tables; they add no new model.** A targeted message creates an ordinary `Notification` (type `admin-message`) through the notifications queue and writes `AuditLog` rows; an administrative closure keeps the `User` row as the legal join key but pseudonymises it to `erased-<UCID>@erased.invalid`, clears credentials and personal identifiers, revokes sessions, and retains the documented identity, financial, consent, contract/dispute, gig-order-evidence, moderation and audit categories. The erased email is the durable tombstone marker: `isErased` is derived from it, the admin directory offers no further message/deletion action, and the notification worker drops any queued message for that account.
- **Admin action audit semantics.** `ADMIN_MESSAGE_REQUESTED` precedes queueing and `ADMIN_MESSAGE_SENT` follows queue acceptance (it is best-effort, so it may be absent if that insert fails). `ADMIN_USER_DELETION_REQUESTED` precedes the first mutation; `ADMIN_USER_DELETION_BLOCKED` records a refusal; `ADMIN_USER_DELETION_FAILED` records an attempt that did not complete; `PRIVACY_DATA_ERASED` is written in the **same serializable transaction** as the account transition, so a successful closure always has completion evidence; `ADMIN_USER_DELETED` is a best-effort convenience row with the retained categories. Admin action metadata carries actor, target and the mandatory deletion reason, and the audit row retains the normal ten-year retention stamp. The targeted message stores subject, trimmed length and a keyed SHA-256 HMAC fingerprint — never the body.
- **Erasure-notice persistence.** `account-erased` is queued after the account is closed. Email is exempt, Telegram identifiers and push subscriptions have already been erased, and practical delivery is the in-app notice plus SMS to the retained phone when a provider is configured. A notification-queue failure does not reverse the completed erasure.
- A broadcast posts at most once to its selected channel; the channel outcome is stored on the broadcast itself, not as a `TelegramBroadcastDelivery` row (which requires a `userId`).
- A delivered broadcast is evidence: `SENT` and `PARTIAL` rows are refused by the delete route, and `SENDING` rows are refused so a run cannot lose its log mid-delivery.

## Important Enums

| Enum | Values |
|---|---|
| `ContractStatus` | `ACTIVE`, `COMPLETED`, `TERMINATED`, `CANCELLED` *(client 7-day cooling-off per ECA Proclamation 1205/2020)* |
| `UserRole` | `CLIENT`, `FREELANCER`, `BOTH` |
| `StaffRole` | `COMPLIANCE_OFFICER`, `ADMIN`, `SUPPORT`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `FINANCE_ADMIN`, `DISPUTE_MEDIATOR`, `COMPLIANCE_ADMIN` |
| `KycTier` | `TIER_1`, `TIER_2`, `TIER_3` |
| `KycStatus` | `PENDING`, `UNDER_REVIEW`, `VERIFIED`, `REJECTED` |
| `JobStatus` | `OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` |
| `ProposalStatus` | `SUBMITTED`, `SHORTLISTED`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`, `COUNTER_OFFERED` |
| `EscrowState` | `PAYMENT_PENDING`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW`, `ACCEPTED`, `RELEASED`, `DISPUTED`, `REFUNDED`, `PARTIAL_REFUND` |
| `LaunchCategory` | `WEB_APP_DEVELOPMENT`, `GRAPHIC_DESIGN`, `DIGITAL_MARKETING`, `CONTENT_WRITING`, `TRANSLATION`, `DATA_ENTRY`, `VIDEO_PRODUCTION`, `ACCOUNTING_BOOKKEEPING`, `LEGAL_RESEARCH`, `DATA_ANALYTICS` — **ten** launch subcategories, widened from six on 2026-11-12 by the Phase 0 launch-category lock. The migration is additive (`ALTER TYPE ... ADD VALUE`), so existing `Job.category` and `Gig.category` rows keep their values |
| `DisputeStage` | `NONE`, `STAGE_1_NEGOTIATION`, `STAGE_2_EVIDENCE`, `STAGE_3_MEDIATION`, `STAGE_4_ARBITRATION`, `RESOLVED` |
| `PaymentProvider` | `TELEBIRR`, `CBE_BIRR`, `M_PESA` — Safaricom M-Pesa added alongside Telebirr and CBE; `CHAPA` removed 2026-08-26 (app layer); inert enum value remains in PG16 until a PG17+ migration can drop it |
| `TransactionFlagType` | `STRUCTURING`, `VELOCITY`, `ROUND_AMOUNTS`, `PASS_THROUGH`, `WALLET_MISMATCH`, `STAFF_FLAGGED`, `VAT_THRESHOLD_REACHED` |
| `LedgerAccountType` | `ASSET`, `LIABILITY`, `EQUITY`, `REVENUE`, `EXPENSE` |
| `PayoutStatus` | `PENDING`, `PROCESSING`, `CONFIRMED`, `FAILED`, `REVERSED` |
| `GigStatus` | `DRAFT`, `ACTIVE`, `PAUSED`, `REJECTED`, `ARCHIVED` |
| `GigPackageTier` | `BASIC`, `STANDARD`, `PREMIUM` |
| `GigOrderStatus` | `PENDING_PAYMENT`, `ACCEPTED`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW`, `COMPLETED`, `CANCELLED`, `DISPUTED` |
| `Visibility` | `PUBLIC`, `PROPOSERS`, `PRIVATE` |
| `BroadcastAudience` | `ALL`, `CLIENTS`, `FREELANCERS`, `STAFF`, `KYC_VERIFIED` — each resolves through one shared role filter; the Telegram filter also requires a `telegramChatId`, the email filter requires `emailVerified` and no `emailBroadcastOptOutAt`, and the SMS filter requires `phoneVerifiedAt` and no `smsBroadcastOptOutAt`. Every destination excludes suspended and guest-contact accounts; email and SMS opt-outs are independent |
| `BroadcastStatus` | `DRAFT`, `SENDING`, `SENT`, `PARTIAL`, `FAILED`, `CANCELLED` |
| `BroadcastDeliveryStatus` | `SENT`, `FAILED` |
| `LifecycleStage` | `SIGNED_UP`, `ONBOARDING`, `ACTIVE`, `DORMANT`, `LAPSED`, `SUNSET` — derived, never set by hand |
| `LifecycleChannel` | `IN_APP`, `TELEGRAM`, `EMAIL`, `SMS`. The lifecycle UI and API offer `TELEGRAM`, `EMAIL` and `IN_APP` only; `SMS` is never selected automatically and is not an offered choice, because scheduled SMS is both expensive and exactly the kind of dark pattern this system avoids. Transactional SMS is unchanged |
| `LifecycleSendStatus` | `SENDING`, `SENT`, `FAILED` — the row is created as `SENDING` before the channel is called and ends as one of the other two |
| `LifecycleMessageCategory` | `SERVICE`, `PROMOTIONAL`. `SERVICE` covers completion nudges for something the member already started (no marketing consent needed); `PROMOTIONAL` covers win-back traffic and additionally requires marketing consent and honours `emailBroadcastOptOutAt`. The split is a product/legal decision and must be confirmed under the PDPP before the lifecycle master switch is enabled |

## Migration History

| Migration | Purpose |
|---|---|
| `20260805091433_init` | Core identity, KYC, marketplace, contract, escrow, dispute, top-up, wallet, and audit schema |
| `20260806081351_notification` | Notification persistence |
| `20260806095807_add_tms_module` | Chat/support and transaction-monitoring structures |
| `20260807120000_disputes_per_milestone` | Replace contract-wide dispute uniqueness with unique milestone disputes and contract index |
| `20260807123000_periodic_review_access` | Add/index `periodicReviewPending` so periodic review does not revoke verified access |
| `20260807130000_one_pending_funding` | Add partial unique index for one pending funding attempt per milestone |
| `20260809150000_add_chat_with_staff_assignment` | Staff support assignment and scoped chat management |
| `20260821215600_add_profile_reviews_chat_platform_models` | Profile items, reviews, user skills, counter offers, direct messaging, platform metrics, and password reset tokens |
| `20260826090000_tms_rules_and_chapa_removal` | TMS alignment (Master Design §11.4): added ROUND_AMOUNTS, strDeadlineAt (24h SLA), and removed Chapa |
| `20260829120000_gig_marketplace` | Gig/Package/Order/Review models + enums; `PlatformFeeCredit.milestoneId` nullable + `gigOrderId` column (append-only ledger supports both contract and gig releases) |
| `20260829130000_add_support_staff_role` | `SUPPORT` staff role for chat-only customer support accounts |
| `20260829220000_admin_phase1_rbac_audit` | Phase 1 RBAC: new `StaffRole` values (SUPER_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN, DISPUTE_MEDIATOR, COMPLIANCE_ADMIN) + `AuditLog` hardening columns (`actorRole`, `action`, `previousState`, `newState`, `amountMinor`, `requestId`, `ipAddress`) with indexes |
| `20260829233000_gig_disputes_polymorphic` | Polymorphic dispute subject: `Dispute.contractId`/`milestoneId` nullable (unique dropped), `Dispute.gigOrderId` (`@unique` + FK), DB CHECK enforcing exactly one subject per dispute, `GigOrderStatus.DISPUTED`. Re-runnable (see note below). |
| `20261003120000_chatwoot_support_bridge` | Added `Conversation.channel`/`chatwoot*` columns plus `ChatMessage.origin`/`externalId` for a third-party agent inbox that was evaluated and then dropped |
| `20261003140000_drop_chatwoot_bridge_columns` | Removes the four unused `Conversation` Chatwoot columns. `ChatMessage.origin` and `ChatMessage.externalId` are KEPT as generic provenance and idempotency markers |
| `20261112140000_sla_tracking` | SLA facts: `Conversation.firstRespondedAt`, `Conversation.resolvedAt` and `Dispute.firstRespondedAt`. The **deadlines are derived** from `createdAt` plus the configured targets, so changing a target applies immediately to every open item and there is no stored deadline to go stale. Indexed on `(status, firstRespondedAt)` and `(stage, firstRespondedAt)` for the breach queries |
| `20261003150000_auth_federated_identity_guard` | Federated (OAuth) sign-in can no longer claim an existing password account |
| `20261003160000_chat_message_attachment_url_index` | Index on the chat attachment URL column for the evidence/attachment lookups |
| `20261003180000_telegram_login_codes` | Telegram web-login code table for the browser login handoff |
| `20261006120000_escrow_admin_holds` | `EscrowHold` — staff-placed administrative holds on a milestone's escrow |
| `20261006123000_session_version_revocation` | `User.sessionVersion` + `TokenSession`, so every session can be revoked at once |
| `20261007120000_guest_support_identity_isolation` | Guest support tokens pinned to one conversation; identity isolation for guest chat |
| `20261008120000_reconcile_ledger_and_payout_drift` | Reconciles the ledger and payout tables that had drifted; adds `M_PESA` and `CHECKOUT_PENDING` to their enums (re-runnable `DO $$` guards) |
| `20261009120000_ledger_and_payout_invariants` | Ledger and payout invariants (zero-sum journals, unique payout references) |
| `20261013120000_ledger_journal_balance_guard` | Statement-level trigger that rejects an unbalanced `LedgerJournal` |
| `20261013130000_phone_verification_otp` | Phone verification OTP table |
| `20261016120000_phone_verified_at` | `User.phoneVerifiedAt` — a payout destination is only accepted once the number is proven |
| `20261022120000_seed_demo_data` | Local demo seed data (development only) |
| `20261022150000_seed_demo_activity` | Local demo activity seed (development only) |
| `20261109120000_rotate_seeded_demo_passwords` | Pentest remediation (C-01): replaces the four committed Argon2id demo hashes with a hash of a value stored nowhere, and bumps `sessionVersion` so tokens issued before the rotation no longer validate |
| `20261112120000_launch_categories_ten` | Phase 0 launch-category lock: `LaunchCategory` widened from six to **ten** subcategories at launch. **Ten is not a ceiling** — the enum grows by `ALTER TYPE ... ADD VALUE IF NOT EXISTS` (with `duplicate_object` guards), so existing `Job.category` and `Gig.category` rows keep their values and more categories can be added at any time |
| `20261110120000_audit_log_retention` | Adds `AuditLog.retentionUntil` (NOT NULL, backfilled from `createdAt` + 10 years) with an index, and the `SECURITY DEFINER` function `purge_expired_audit_logs(batch_size)` that the retention worker calls. The application role gets EXECUTE only — it still holds no `DELETE` privilege on `AuditLog` |
| `20261110130000_phone_code_purpose` | Adds `PhoneVerificationCode.purpose` (default `PHONE_VERIFICATION`) so a withdrawal-approval code and a phone-verification code cannot cancel or substitute for each other |
| `20261113120000_email_verification_otp` | Adds the `EmailVerificationCode` table (the onboarding OTP channel: lower-cased address, purpose, salted SHA-256 of the code, attempts, expiry) and `User.emailVerifiedAt`. `User.emailVerified` already existed and is also set by the OAuth path, where the provider — not the platform — proved the address |
| `20261127112200_add_workspace_reminders_and_saved_talents` | Adds `WorkspaceReminder` (indexed on `(userId, dueAt)`) and `SavedTalent` (`@@unique([userId, talentId])`) with cascade deletes on `User` |
| `20261201120000_telegram_broadcasts` | Adds the admin broadcast center: `BroadcastAudience`/`BroadcastStatus`/`BroadcastDeliveryStatus` enums, `TelegramBroadcast` (indexed on `(status, createdAt)` and `createdById`) and `TelegramBroadcastDelivery` (unique `(broadcastId, userId)`, indexed on `(broadcastId, status)`) with cascade deletes from the broadcast and the user |
| `20261202120000_add_dispute_evidence_role_and_visibility` | Adds `DisputeEvidence.submittedByRole` (default `'PARTY'`) and `DisputeEvidence.isInternal` (default `false`) so staff mediation notes track author role and stay hidden from dispute parties when internal |
| `20261202140000_broadcast_channel_delivery` | Adds broadcast destinations: `sendToUsers` (default true), `channelTarget` (≤100), and the separate channel outcome (`channelStatus`, `channelMessageId`, `channelError`, `channelSentAt`) |
| `20261202141000_broadcast_channel_message_id_text` | Stores `channelMessageId` as `VARCHAR(32)` rather than `BIGINT`; Telegram ids need no arithmetic and JSON serialisation must not meet a `BigInt` |
| `20261202180000_broadcast_email_delivery` | Adds email as a broadcast destination: `sendToEmail`, `emailSubject`, the email counters/error/timestamp on `TelegramBroadcast`, `User.emailBroadcastOptOutAt`, and `BroadcastEmailDelivery` with its unique and status indexes |
| `20261205162000_add_gig_moderation_decision` | Adds `Gig.moderationNote` (TEXT, nullable) and `Gig.moderatedAt` (TIMESTAMP(3), nullable) — the staff moderation decision, so the seller is told what was decided and why. Both columns are nullable: a gig that has not been moderated yet has no decision to show |
| `20261202162000_add_conversation_type` | Adds `ConversationType` (`SUPPORT` \| `DIRECT`), `Conversation.type` (default `SUPPORT`), composite `(type, status)` / `(type, assignedStaffId)` indexes, and backfills existing 1-on-1 member chats (`assignedStaffId IS NULL`, `contactEmail IS NULL`, non-guest creator, `DIRECT_CONVERSATION_CREATED` audit or 2+ non-staff participants) to `'DIRECT'` |
| `20261202170000_backfill_user_display_names` | Idempotently backfills `User."displayName"` from filled `firstName` / `lastName` on existing accounts where `displayName` is `NULL`, whitespace-only, or still holds `"Telegram Member"` |
| `20261206120000_add_web_push_notifications` | Adds `PushSubscription` (unique `endpoint`, indexed on `userId`, cascade from the user) for browser push delivery, and adds `Notification.pushSentAt` / `Notification.pushReminderCount` plus the `(userId, isRead, createdAt)` index that the unread-digest reminder scan uses |
| `20261208100000_add_chat_email_reminders` | Adds `ChatEmailReminder` (unique `(conversationId, userId)`, indexed on each, cascade from both), the bookkeeping that replaced per-message chat email with one batched reminder |
| `20261206140000_pgvector_knowledge_index` | Adds `KnowledgeDocument` and `KnowledgeChunk`, the human-readable half of the assistant's retrieval index. Deliberately does **not** create the `vector` extension or `KnowledgeChunkEmbedding`: Prisma cannot model `vector`/`halfvec`, so those would be permanent drift for `db:check-fresh`. The indexer CLI provisions them where an operator builds an index (a `halfvec(2048)` column with an HNSW cosine index); every environment without pgvector keeps running lexical retrieval |
| `20261209140000_reciprocal_contract_reviews` | Replaces the single-column unique index `Review_contractId_key` with the composite unique index `Review(contractId, authorId)`, so a contract can carry both directions of a double-blind review. No backfill: existing rows already satisfy the narrower key |
| `20261207120000_add_ai_assistant_feedback` | Adds `AiAssistantFeedback`, the assistant's own quality signal. One row per thumbs-up / thumbs-down on a YekisBot answer, with the question and the answer the member saw (both capped), the knowledge-base ids the answer cited, and the conversation it came from as a reference only. Indexed on `(userId, createdAt)` and `(kind, createdAt)` so the feedback can be turned into the next eval set without a full scan. It stores no conversation text and no money |
| `20261212120000_engagement_events_and_lifecycle` | Adds `User.lastActiveAt` (indexed), the `EngagementEvent` append-only behavioural log, the `LifecycleStage` enum and `UserLifecycle` (unique `(userId, role)`, indexed on `(stage, lastActiveAt)` and `lastMessageAt`). Both new tables cascade from `User`. Phase A of the engagement system: it records and derives, it sends nothing |
| `20261212130000_lifecycle_preferences_and_message_sends` | Adds the `LifecycleChannel`, `LifecycleSendStatus` and `LifecycleMessageCategory` enums, the `NotificationPreference` table (one row per member: the lifecycle mute, the chosen channel, no locale or timezone columns) and the `MessageSend` table (one row per delivery attempt, unique `dedupeKey`, indexed on `(userId, status, sentAt)`, `(userId, role, createdAt)` and `(status, createdAt)`). Both cascade from `User`. Phase B of the engagement system: it delivers, and it changes nothing about transactional notifications |
| `20261212140000_proof_stat_snapshots` | Adds the `ProofStatSnapshot` table (one dated, aggregate-only row per publishable statistic, unique `(statKey, snapshotDate)` so there is at most one snapshot per statistic per day, indexed on `(statKey, asOf)`). It has no foreign key to `User`: a published platform figure must never be able to identify anybody. Phase C of the engagement system: it records what the ledger was true |
| `20261214120000_broadcast_sms_delivery` | Adds SMS as an independent broadcast destination: `User.smsBroadcastOptOutAt`; `TelegramBroadcast.sendToSms`, `smsRecipientCount`, `smsDeliveredCount`, `smsFailedCount`, `smsError` and `smsSentAt`; and `BroadcastSmsDelivery` (phone snapshot, `SENT`/`FAILED`, nullable provider id/error/sentAt, and `createdAt`), unique on `(broadcastId, userId)` and indexed on `(broadcastId, status)`, with cascade deletes from the broadcast and user |
| `20261220100000_profile_studio` | Adds `ProfileStudio` (unique `userId`, draft JSON, optimistic `revision`, nullable `publishedRevision` pointer, `publishedAt`, and moderation fields `hiddenAt`/`hiddenByStaffId`/`hiddenReason`), immutable `ProfileStudioRevision` snapshots (unique `(studioId, revision)`, indexed on `userId`) and `ProfileStudioMedia` byte storage (indexed on `userId`/`studioId`). Enables curated profile customization, revision history, same-origin media and moderation hold without widening CSP or exposing drafts publicly |

### Re-runnable migrations

`20260829233000_gig_disputes_polymorphic` is written to be safely re-runnable (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `DO $$ ... IF NOT EXISTS (pg_constraint) ... $$` guards around the FK and CHECK, since Postgres has no `ADD CONSTRAINT IF NOT EXISTS`). This matters because the migration previously assumed a virgin `Dispute` table and aborted on any database synchronised with `prisma db push` rather than `migrate`:

```
ERROR: column "gigOrderId" of relation "Dispute" already exists  (42701)
```

Re-running the fixed migration converges a drifted database to the intended schema instead of failing.

It also closes a genuine integrity gap: **`schema.prisma` declares `Dispute.gigOrderId` as `@unique`, but no migration ever created that index.** Only `db push` had been providing it. The migration now creates `Dispute_gigOrderId_key` explicitly.

`Dispute_subject_check` is deliberately *not* wrapped in a skip-if-violated guard: if existing rows violate "exactly one subject", the deploy must fail loudly rather than silently leave the money path unconstrained. Resolve offending rows first, then re-run.

**Do not use `prisma db push` on a shared environment.** It desynchronises `_prisma_migrations` from the real schema. Use `prisma migrate`.

Do not edit an applied migration. Change `schema.prisma`, create a new migration, review its SQL, then regenerate the Prisma client.

```bash
pnpm --filter backend prisma:migrate -- --name describe_change
pnpm --filter backend prisma:generate
pnpm --filter backend build
pnpm --filter backend test
```

## Local Connection

Docker maps host port `5433` to PostgreSQL container port `5432`:

```env
DATABASE_URL=postgresql://marketplace:marketplace_dev_only@localhost:5433/marketplace
DATABASE_URL_TEST=postgresql://marketplace:marketplace_dev_only@localhost:5433/marketplace_test
```

`DATABASE_URL_TEST` is mandatory for `pnpm --filter backend test`; its global
setup applies migrations to that dedicated real-Postgres database and refuses
to run against `marketplace`. Integration factories and their cleanup contract
are documented in `SETUP.md` §8 under **Backend integration tests use real
Postgres**.

## Production Controls

- Use a dedicated least-privilege application role.
- Revoke `UPDATE` and `DELETE` on `AuditLog` from the application role after migrations.
- Enable pgaudit and test its configuration in the target environment.
- Encrypt connections and backups, test restore procedures, and establish Ethiopian data residency.
- Monitor migration duration and lock behavior before production rollout.
- Reconcile wallet and payment transaction totals to provider settlement records.

## Before-Production List (Action Required Before Launch)

- **Deferred commit-time journal trigger**: implement and prove a commit-time non-empty `LedgerJournal` guard inside interactive Prisma transactions (`prisma.$transaction(async tx => ...)`).
- **Negative-escrow guard on `2000-LIABILITY-ESCROW`**: add trigger/posting guard rejecting debits that drive `2000-LIABILITY-ESCROW` negative once all seeded/legacy fixtures use `seedFundedMilestone()` (requires funded ledger credits first; blocked on existing unbacked test fixtures and `seed-*` demo milestones today).
- **Fee-snapshot columns & backfill review (`C.3`)**: additive migration on `Milestone` (`appliedFreelancerFeeRate`, `appliedClientFeeRate`, `appliedProviderFeeRate`, `platformFeeFromFreelancerMinor`, `platformFeeFromClientMinor`, `paymentProviderFeeMinor`, `freelancerNetMinor`) and `GigOrder` (`grossAmountMinor`, fee rates & minor snapshot columns) is pending schema/SQL approval; once applied, review `fee-snapshot:backfill` dry-run output against historical `ESCROW_FUND` journals and `PlatformFeeCredit` rows.
- **Clean launch database (no demo-seed migrations)**: initialize production from schema-only migrations (or a clean baseline) and move demo data strictly to a seed script that refuses `NODE_ENV=production` (`20261022120000_seed_demo_data`, `20261022150000_seed_demo_activity`, and `20261109120000_rotate_seeded_demo_passwords` currently run on any fresh `prisma migrate deploy`).
- **Rotate all secrets**: JWT signing keys (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GUEST_SUPPORT_JWT_SECRET`), object-store credentials, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and payment provider keys.
- **Withholding tax sign-off (`TAX-002`)**: existing WHT rates/thresholds (`3%`, `30%`, `1,000,000` minor) are config placeholders, not verified Ethiopian tax rules; obtain accountant and ERA remittance sign-off before enabling `TIN_FEATURE_ENABLED`.
- **Legal sign-off for partial split**: obtain formal legal approval before `PARTIAL_SPLIT_ENABLED` can ever be turned on in production.
- **Accountant chart-of-accounts review**: accountant to confirm all chart-of-accounts codes and names (including `1020-ASSET-MPESA`).
