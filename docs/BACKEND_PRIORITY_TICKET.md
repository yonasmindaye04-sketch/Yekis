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
