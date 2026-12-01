# Backend Priority Ticket: `pnpm --filter backend test` Pre-Existing Failures (2026-11-28)

**Priority:** High (`Release Gate Blocker` — `main` CI is currently **red**)
**Latest `main` CI Run:** [Run `46148537839`](https://github.com/yonasmindaye04-sketch/Yekis/actions/runs/46148537839) on `0afe4c1` (`2026-11-28T13:13:25Z`) — **`failure`** (`Container image builds` succeeded; `"Type-check, test, route audit"` and `"Frontend type-check and build"` failed at `Run pnpm/action-setup@v4`).
**Scope:** Backend integration test suite (`apps/backend/tests/`) — baseline on clean `main` (`47eee3d`) was `71 passed | 6 failed` of 77 files (`758 passed | 16 failed` of 774 tests). Re-run on `feat/client-ux-simplification` after commit `23c5396` passed `74 passed | 3 failed` of 77 files (`761 passed | 13 failed` of 774 tests; zero regressions, see diff below).
**Origin:** Pre-existing on `main` (zero backend production code edits on `feat/client-ux-simplification`).

### Baseline Diff (`feat/client-ux-simplification` vs `main` `47eee3d`)

- **Fixed (1 file, 1 test):**
  - `tests/auto-credit-audit.test.ts` (1 test): Replaced the `requireStaffRole(` source-text grep with an explicit `topups.review` permission + route enforcement test in commit `c211e98` (`12/12` passed).
- **Still failing deterministically (identical to `main` — 3 files, 13 tests):**
  - `tests/bot-error-resilience.test.ts` (2 tests): `TELEGRAM_BOT_TOKEN is not configured`.
  - `tests/bot-updates.test.ts` (10 tests): `TELEGRAM_BOT_TOKEN is not configured`.
  - `tests/withdrawal-2fa.test.ts` (1 test): `answers 503, not 500, when the SMS provider cannot deliver the code` (receives `200` via dev-code fallback because `NODE_ENV` is `"test"`/`"development"`, so `isDevCodeDisclosureAllowed()` returns `true`).
- **Still open — flaky or environment-dependent (2 files, 2 tests; passed in the `74/77` branch snapshot):**
  - `tests/payout-atomicity.test.ts` (1 test, **flaky / open**): Passed in the `74/77` branch run; fails intermittently (`fulfilled = []` with Prisma `P2028`) under higher connection-pool contention (observed on `main`, an earlier branch run, and standalone `Promise.allSettled([CONFIRMED, FAILED])` reproduction).
  - `tests/federated-kyc-not-verified.test.ts` (1 test, **environment-dependent / open**): Passed only when local `S3_BUCKET` matched a pre-created bucket in `yekis-s3mock`; fails with `NoSuchBucket` otherwise.

---

## Track A — Priority Code & Guard Verification (3 files)

### 1. `tests/payout-atomicity.test.ts` (Still Open — Flaky Race Condition / Settlement Atomicity)
- **Failure:** `settlePayout cannot settle the same payout twice > concurrent CONFIRMED and FAILED settle exactly one` (`apps/backend/tests/payout-atomicity.test.ts:498`) — `Promise.allSettled([CONFIRMED, FAILED])` intermittently returns `fulfilled = []` under connection-pool load (`P2028`) rather than one branch succeeding and the loser throwing `InvalidPayoutStateError`.
- **Implementation file:** `apps/backend/src/modules/admin/payoutAdmin.service.ts:26-160`.
- **Action needed:** Resolve `P2028` serialization / lock contention (see Ticket #5) so the settlement race deterministically passes under both standalone and full-suite load.

### 2. `tests/auto-credit-audit.test.ts` (**Fixed** — Top-up approval RBAC check)
- **Status:** **Fixed in commit `c211e98`.** Replaced the legacy `requireStaffRole(` source-text grep with runtime/matrix verification of `requirePermission("topups.review")`:
  - `ROLE_PERMISSIONS` grants `"topups.review"` strictly to `SUPER_ADMIN`, `ADMIN`, `COMPLIANCE_ADMIN`, and `COMPLIANCE_OFFICER` (denying `OPERATIONS_ADMIN`, `FINANCE_ADMIN`, `DISPUTE_MEDIATOR`, `SUPPORT`, and `CLIENT`).
  - HTTP `POST /api/v1/wallet/topups/:topUpId/approve` rejects non-permitted roles with `403 PERMISSION_DENIED` (`12/12` passed).

### 3. `tests/withdrawal-2fa.test.ts` (Still Open — `SMS_UNAVAILABLE` status under `NODE_ENV` dev disclosure)
- **Failure:** `a withdrawal needs an SMS approval code > answers 503, not 500, when the SMS provider cannot deliver the code` (`apps/backend/tests/withdrawal-2fa.test.ts:155`) received HTTP `200` instead of `503`.
- **Root cause:** In `apps/backend/src/modules/auth/phone-verification.service.ts:207-236`, when `sendSms` returns `{ sent: false, reason: "not_configured" }` and `isDevCodeDisclosureAllowed()` (`apps/backend/src/config/env.ts:951-953`) returns `true` — which is controlled solely by `NODE_ENV` (`env.NODE_ENV === "development" || env.NODE_ENV === "test"`) — the handler falls back to console dev-code delivery (`deliveredChannel = "dev"`) and returns `200`. A `503 PhoneCodeDeliveryFailedError` is only thrown when SMS fails while configured or when `NODE_ENV` disables dev-code disclosure (`"staging"` / `"production"`).
- **Action needed:** Update withdrawal 2FA handling so `WITHDRAWAL` OTP fails closed with `503 SMS_UNAVAILABLE` whenever SMS delivery fails or is unconfigured in **every** environment (including `development` and `test`).

---

## Track B — Separate Test Environment Setup (2 integrations, 3 files — Still Open)

Fix test harness / `.env.test` fixtures separately from Track A:

1. **Telegram Bot Tests (`tests/bot-error-resilience.test.ts` — 2 tests; `tests/bot-updates.test.ts` — 10 tests — Still Open):**
   - Fail with `Error: TELEGRAM_BOT_TOKEN is not configured` when local `.env` leaves `TELEGRAM_BOT_TOKEN` empty. Provide a deterministic test fallback token in test setup or stub `env.TELEGRAM_BOT_TOKEN` in the bot test helper.
2. **Object Store Bucket (`tests/federated-kyc-not-verified.test.ts` — 1 test — Environment-Dependent / Still Open):**
   - Fails with `NoSuchBucket: The specified bucket does not exist.` when local `S3_BUCKET` in `.env` does not match the pre-created buckets in `yekis-s3mock` (`ci-test`, `marketplace`, `yekis-ci-test`, `yekis-dev`), or ensure the test helper creates the configured bucket if missing.

---

## Track C — Configuration, Concurrency & Runtime Image Hardening (3 Tickets)

### 4. `NODE_ENV` default fails open (`apps/backend/src/config/env.ts`)
- **Finding:** `EnvSchema.NODE_ENV` (`apps/backend/src/config/env.ts:30-39`) uses `.default("development")`, and `isDevCodeDisclosureAllowed()` (`env.ts:951-953`) returns `env.NODE_ENV === "development" || env.NODE_ENV === "test"`.
- **Risk:** Omitting `NODE_ENV` causes the server to fail open into `"development"` mode, enabling console/dev OTP code fallback (`200` on unconfigured SMS/email) instead of failing startup.
- **Action needed:**
  1. Require an explicit `NODE_ENV` in `EnvSchema` (remove `.default("development")` so startup fails if `NODE_ENV` is unset).
  2. Decouple OTP dev-code disclosure into a separate explicit opt-in flag (e.g., `ALLOW_DEV_CODE_DISCLOSURE`), and fail startup (`assertProductionSafety`) whenever that opt-in flag is enabled on non-local origins (`PUBLIC_ORIGIN` / `FRONTEND_URL`).
  3. Enforce that **withdrawal OTP must fail closed in every environment** (never fall back to dev-code disclosure for `WITHDRAWAL` OTP, even in `development` or `test`).

### 5. Prisma `P2028` handling and connection pool sizing (`apps/backend/src/lib/prisma.ts`, `apps/backend/src/modules/admin/payoutAdmin.service.ts`)
- **Finding:** `apps/backend/src/lib/prisma.ts:11` instantiates `new PrismaClient()` with Prisma's default connection pool and interactive `$transaction` `maxWait` (`2000ms`). Running `Promise.allSettled([CONFIRMED, FAILED])` in `tests/payout-atomicity.test.ts:498` causes the concurrent caller (and under heavy suite/pool contention, both callers) to reject with `PrismaClientKnownRequestError` code **`P2028`** (`"Transaction API error: Unable to start a transaction in the given time."`) rather than `InvalidPayoutStateError`.
- **Action needed:** Configure explicit Postgres connection pool limits / timeouts (`connection_limit`, `pool_timeout`) and appropriate interactive `$transaction({ maxWait, timeout })` settings, use explicit row locking / bounded retry on transient lock contention in `settlePayout()`, and handle `P2028` deterministically so racing settlement callers return a clean domain conflict (`InvalidPayoutStateError`) instead of an unhandled `P2028`.

### 6. Runtime Docker image ships full `devDependencies` (`Dockerfile`)
- **Finding:** `docker history yekis:check` shows a `769MB` runtime layer from `COPY --chown=node:node /app/node_modules ./node_modules` (`Dockerfile:144-150`), yielding `289MB` compressed (`1.36GB` unpacked). The full workspace `node_modules` (including `typescript`, `vitest`, ESLint, Playwright/build tooling) is carried into the runtime image so `prisma migrate deploy` can run at container startup (`.dockerignore` was verified clean).
- **Action needed:** Prune runtime dependencies (`pnpm deploy --prod` or isolated runtime package installation) and copy only the minimal Prisma CLI / engine runtime needed for migrations into the final stage to reduce image footprint and runtime dependency surface area.

---

## Track D — Telebirr Webhook Audit Findings & Owner Policy Decisions (2026-12-01)

### 7. Telebirr Webhook Signature, Transaction Atomicity & `P2028`/Transient Error Handling (`apps/backend/src/modules/escrow/webhooks.routes.ts`, `telebirr.client.ts`, `telebirr.signing.ts`, `topup.service.ts`)
- **Signature comparison (`rawBody` vs. canonical string & constant-time check):**
  - `webhooksRouter` mounts `express.raw({ type: "*/*", limit: "1mb" })` on `POST /api/v1/webhooks/telebirr` BEFORE global `express.json()` (`apps/backend/src/app.ts:115,124`), so `handleTelebirrWebhook` receives the exact `rawBody` `Buffer` and verifies signatures BEFORE any DB read or mutation (`webhooks.routes.ts:96-108`).
  - **Not over raw unparsed bytes directly:** Because Telebirr embeds `sign` inside the JSON payload rather than an HTTP header, `telebirrClient.verifyWebhookSignature({ rawBody })` (`telebirr.client.ts:326-362`) runs `JSON.parse(rawBody.toString("utf8"))`, strips excluded keys (`sign`, `sign_type`, `header`, `refund_info`, `openType`, `raw_request`, `biz_content`), and rebuilds the ASCII-sorted `key=value&...` canonical signing string (`buildSigningString()` in `telebirr.signing.ts:59-92`).
  - **Verification primitive:** `verifyWithRsaPss()` (`telebirr.signing.ts:127-149`) delegates to Node's native OpenSSL `crypto.createVerify("RSA-SHA256").verify(...)` with `RSA_PKCS1_PSS_PADDING` (`RSA_PSS_SALTLEN_DIGEST`), executing RSA-PSS verification in native OpenSSL C code (`EVP_PKEY_verify`) rather than a JavaScript `===` string compare or `timingSafeEqual` (RSA-PSS uses a randomized salt, so byte-for-byte `timingSafeEqual` over a static digest is not applicable).
- **Single database transaction for status change & wallet credit:**
  - **Verified atomic:** In `handleTopUpWebhook` (`apps/backend/src/modules/topups/topup.service.ts:678-701`), the conditional status transition (`walletTopUp.updateMany` from `CHECKOUT_PENDING` to `APPROVED`), wallet balance credit (`wallet.update` incrementing `balanceMinor`), and double-entry ledger journal (`recordWalletTopUpLedger`) all execute inside ONE `prisma.$transaction`. On the milestone escrow branch (`handlePaymentWebhook` in `escrow.service.ts:452-536`), `paymentTransaction.updateMany` (`PENDING` -> `SUCCESS`) and `placeEscrowHold` (setting `ESCROW_HELD` + `totalSpentGrossMinor` or creating an orphaned `TransactionFlag`) also run inside ONE `prisma.$transaction`.
  - **Post-transaction side effects:** `recordAuditEvent` and `notificationQueue.add` execute AFTER `$transaction` commits (`topup.service.ts:704-718`), though still inside the route's `try/catch`.
- **HTTP status returned on `P2028` or any transient error:**
  - **Returns HTTP `500` in all paths:** Neither `handleTelebirrWebhook` (`webhooks.routes.ts:163-193`) nor `buildWebhookHandler` (`webhooks.routes.ts:64-77`) inspects Prisma `P2028` or transient DB/Redis error codes. Errors inside `try { ... } catch` return HTTP `500 { code: -1, msg: "INTERNAL_ERROR" }`; errors thrown during the amount cross-check DB queries (`webhooks.routes.ts:136-143`, which sit outside `try/catch`) fall through to Express's global error handler (`app.ts:209-234`) and return HTTP `500 { error: "INTERNAL_ERROR", message: "An unexpected error occurred." }`. Any transient Redis failure in `notificationQueue.add` after wallet credit would also return `500` (a Telebirr retry is still idempotent because `topUp.status` is already `APPROVED`).
- **Action needed:** Catch/classify transient DB/connection errors (`P2028`, pool timeouts) consistently across both the amount cross-check and settlement branch, isolate post-commit audit/notification failures from returning `500` once money has moved, and align pool/transaction settings with Ticket #5.

### 8. Top-Ups Have No Amount Floor/Cap or KYC Gate (**Owner Decision Required**)
- **Finding:** `POST /api/v1/wallet/topups` and `POST /api/v1/wallet/topups/checkout` (`apps/backend/src/modules/topups/topup.routes.ts:74-175`) require only `requireAuth` and `AmountMinor.positive()` (`1` minor unit = `0.01 ETB` up to `MAX_MONEY_MINOR` = `2,147,483,647` minor units = `21,474,836.47 ETB`). There is **no** `requireKycVerified(...)` middleware, **no** ETB minimum deposit floor, and **no** per-transaction, daily, or KYC-tier deposit ceiling (`apps/backend/src/modules/topups/topup.service.ts`). Combined with Ticket #9 below, a verified account can deposit without limit and withdraw without funding a milestone (pass-through risk — `runPassThroughCheck` in `tms.service.ts:217-255` only checks recent `RELEASED` milestones, not top-ups).
- **Status:** **Owner Decision Required.** See unified analysis and option trade-offs in [OWNER_DECISION_DEPOSIT_WITHDRAWAL.md](./OWNER_DECISION_DEPOSIT_WITHDRAWAL.md).

### 9. Client-Only Accounts Have No Withdrawal Path in UI, Yet API Permits It (**Owner Decision Required**)
- **Finding:**
  - On the frontend (`apps/frontend/src/BrowserWallet.tsx:878`), the withdrawal UI panel is gated behind `{role !== "CLIENT" && ...}`, leaving client-only (`CLIENT`) accounts with no UI flow to withdraw unused wallet balance (such as excess deposits or cooling-off/dispute refunds).
  - **Verified backend answer — YES, a `CLIENT`-only account can call `/api/v1/escrow/wallet/withdraw`:** Neither `POST /api/v1/escrow/wallet/withdraw` (`apps/backend/src/modules/escrow/escrow.routes.ts:360-404`) nor `POST /api/v1/escrow/wallet/withdraw/otp` (`lines 414-455`) checks `req.user.role` (they enforce `requireAuth`, `requireFreshAuth(300)`, and `requireKycVerified(env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1")`). Inside `withdrawFromWallet()` (`escrow.service.ts:967-1155`), comments at lines 993–1008 explicitly reject role-string gating and block only when the user holds funded milestones (`ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW`) as `contract.clientId`, has a non-`RESOLVED` dispute as client, lacks `user.phoneVerifiedAt`, fails `checkWalletMismatch`, or lacks SMS OTP approval — there is **no** settled-milestone requirement or top-up pass-through check.
- **Status:** **Owner Decision Required.** See unified analysis and neutral options (settled-milestone rule, holding period, refund-to-source, tier limits) in [OWNER_DECISION_DEPOSIT_WITHDRAWAL.md](./OWNER_DECISION_DEPOSIT_WITHDRAWAL.md).

### 10. Post-Commit Audit Event and Notification Are Lost on Webhook Retry (`topup.service.ts`, `escrow.service.ts`)
- **Finding:** In `handleTopUpWebhook()` (`apps/backend/src/modules/topups/topup.service.ts:678-718`), `prisma.$transaction` commits the `WalletTopUp` status change (`CHECKOUT_PENDING` -> `APPROVED`), wallet credit, and ledger journal first; `recordAuditEvent(...)` and `notificationQueue.add("topup-success", ...)` execute *after* `$transaction` returns. If either post-commit call throws (e.g., transient DB or Redis outage), `handleTelebirrWebhook` (`webhooks.routes.ts:187-193`) catches the error and returns HTTP `500`, prompting a retry — but on retry `topUp.status !== "CHECKOUT_PENDING"` (`line 633`) causes an early no-op return `200`, so the missing audit log and notification are permanently lost. The same pattern exists in `handlePaymentWebhook()` (`escrow.service.ts:452-588`: `ESCROW_HELD` audit + `escrow-funded` notification happen outside `$transaction`).
- **Action needed:** Either record audit logs inside the settlement transaction (`tx`) and persist an outbox/best-effort queue write that does not return `500` once settlement has committed, or recover un-emitted events cleanly.

### 11. Telebirr Webhook Error-Body Shape & Ack/Retry Semantics vs. Telebirr Specification (`webhooks.routes.ts`)
- **Finding:** `handleTelebirrWebhook` (`apps/backend/src/modules/escrow/webhooks.routes.ts:107-193`) returns `{ code: 0, msg: "success" }` (`200`) on ack and `{ code: -1, msg: "..." }` for handler errors (`401 INVALID_SIGNATURE`, `400 INVALID_JSON` / `MISSING_ORDER_ID` / `PAYMENT_DETAILS_MISMATCH`, `500 INTERNAL_ERROR`), whereas unhandled errors thrown during the amount cross-check DB queries (`lines 136-143`, outside `try/catch`) fall through to Express's central error handler (`app.ts:209-234`) and return `{ error: "INTERNAL_ERROR", message: "..." }` (`500`) instead of Telebirr's `{ code, msg }` JSON shape. Additionally, deterministic `400 PAYMENT_DETAILS_MISMATCH` vs. transient DB errors (`500`) vs. signature/parse errors need explicit alignment against Telebirr's C2B merchant `notify_url` retry policy (which HTTP codes and `{ code }` values halt vs. trigger exponential retries).
- **Action needed:** Wrap lines 135–155 inside the webhook handler's error boundary so every response uses the verified Telebirr JSON schema, and confirm status-code / `{ code, msg }` semantics against official Telebirr merchant documentation during sandbox/live certification.

### 12. No Notification Sent to Applicants Auto-Rejected on Proposal Acceptance (`proposals.service.ts`)
- **Priority:** **High (Live Behavior)** — live on `yekis.app.aletcloud.com` (`aa5509d`); the Phase 3 Accept confirmation dialog now explicitly informs clients that other applicants are rejected without notification.
- **Finding:** When a client calls `decideProposal(..., decision: "ACCEPTED")` (`apps/backend/src/modules/jobs/proposals.service.ts:220-246`), every sibling `SUBMITTED` or `SHORTLISTED` proposal on the job is updated to `status: "REJECTED"` inside the `Serializable` transaction, but `notificationQueue.add("proposal-accepted", ...)` is queued only for the winning freelancer. Rejected applicants receive no in-app, email, SMS, or Telegram notification (`"proposal-rejected"` in `notification.service.ts:60` is only queued on an explicit single-proposal rejection at `proposals.service.ts:182-189`).
- **Proposed design (no code until approved):**
  1. Inside the existing `Serializable` `$transaction` in `decideProposal()`, query the sibling proposals matching `{ jobId: proposal.jobId, id: { not: proposal.id }, status: { in: ["SUBMITTED", "SHORTLISTED"] } }` (`select: { id: true, freelancerId: true }`) before calling `updateMany` to set `status: "REJECTED"`. Return `{ acceptedProposal, rejectedProposals }` from `$transaction`.
  2. After `$transaction` commits (so aborted races never notify anyone), enqueue `notificationQueue.add("proposal-rejected", { userId: p.freelancerId, type: "proposal-rejected", message: "The job \"${proposal.job.title}\" has moved forward with another candidate.", metadata: { jobId: proposal.jobId, proposalId: p.id, reason: "JOB_AWARDED" } })` for each element in `rejectedProposals` alongside `recordAuditEvent` (`PROPOSAL_AUTO_REJECTED` or metadata on `PROPOSAL_ACCEPTED`). No schema change required (`notification.service.ts` already handles `"proposal-rejected"`).

### 13. Cooling-Off Cancellation Leaves Job `IN_PROGRESS` With Other Proposals `REJECTED`, Forcing a Repost (`contracts.service.ts`, `schema.prisma`)
- **Priority:** **High (Live Behavior)**
- **Finding:** When a client exercises their statutory 7-day cooling-off right via `cancelDuringCoolingOff()` (`apps/backend/src/modules/contracts/contracts.service.ts:260-316`), it only flips `Contract.status` from `ACTIVE` to `CANCELLED` (when `cancellableUntil` is in the future and every milestone is `PAYMENT_PENDING`). It leaves `Job.status` as `IN_PROGRESS`, the accepted proposal as `ACCEPTED`, and every other proposal on that job permanently `REJECTED`, and notifies neither the accepted freelancer nor the other applicants. Furthermore, `Contract.jobId` has a `@unique` constraint in `apps/backend/prisma/schema.prisma:464`, preventing a second `Contract` from ever being created for the same `Job`, so the client has no path to re-open the job or select another proposal without reposting from scratch.
- **Proposed design (no code until approved — choose between Option 1 or Option 2):**
  - **Option 1 (Explicit Repost / Clone + Clean Closure — smallest schema/risk footprint):**
    1. Wrap `cancelDuringCoolingOff()` in `prisma.$transaction`: cancel the `Contract` (`ACTIVE -> CANCELLED`) and transition the `Job` to `CANCELLED` (so it does not linger in `IN_PROGRESS`), notifying both parties (`contract-cancelled`).
    2. Expose a `POST /api/v1/jobs/:jobId/repost` endpoint (or optional `repost: boolean` flag) that clones the cancelled `Job`'s `title`, `category`, `description`, `budgetMinMinor`, `budgetMaxMinor`, `deadline`, `proposedMilestones`, and `screeningQuestions` into a fresh `OPEN` `Job` (preserving clean `1:1` audit history between each `Job` and `Contract` without loosening `Contract.jobId @unique`), and optionally notifies previously rejected bidders with a link to the newly opened brief.
  - **Option 2 (Re-open Same Job & Multi-Contract History):**
    1. Remove `@unique` from `Contract.jobId` in `schema.prisma` (requiring a Prisma migration and updating `Job.contract` queries across backend services to scope to the active contract).
    2. Inside `cancelDuringCoolingOff()`, flip `Contract.status` to `CANCELLED`, set `Job.status` back to `OPEN` (or allow client choice), update auto-rejected sibling proposals back to `SUBMITTED` (excluding explicitly rejected / `WITHDRAWN` ones — requires distinguishing `AUTO_REJECTED` vs manual `REJECTED` via a column or metadata), and notify applicants.
  - **Recommendation:** Prefer **Option 1** if preserving immutable 1-contract-per-job legal audit records matters; choose **Option 2** if keeping the exact same `jobId` URL and existing proposals alive is required.
