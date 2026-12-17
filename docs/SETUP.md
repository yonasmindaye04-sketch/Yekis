# Local Setup

Last updated: 2026-11-10

## 1. Overview

This guide describes the local environment setup for the Yekis repository.

Use PowerShell examples on Windows. Equivalent shell commands are fine on macOS/Linux.

## 2. Prerequisites

- Node.js 20 or newer
- pnpm 9 or newer
- Docker Desktop/Engine with Compose
- Git

## 3. Install pnpm

If `pnpm` is not installed, run one of these commands:

```powershell
npm install -g pnpm
```

or with Corepack:

```powershell
corepack enable
corepack prepare pnpm@9 --activate
```

Verify installation:

```powershell
pnpm --version
```

## 4. Install Dependencies

From the repository root:

```powershell
pnpm install
```

If install skips package build scripts or Prisma binaries are missing, run:

```powershell
pnpm install --ignore-scripts=false
```

Then verify backend Prisma support:

```powershell
pnpm --filter backend prisma:generate
```

> **Note:** For a full list of database commands (migrations, resetting, and viewing data), see the [`docs/PRISMA_RUNBOOK.md`](docs/PRISMA_RUNBOOK.md).

## 5. Configure Environment Files

Copy the example backend env file:

```powershell
Copy-Item apps/backend/.env.example apps/backend/.env
```

Confirm the following groups are configured in `apps/backend/.env`:

- Runtime: `NODE_ENV`, `PORT`
- Database: `DATABASE_URL`, `REDIS_URL`
- JWT: access and refresh secrets
- Object storage: endpoint, bucket, access key, secret key
- Provider credentials: Telebirr/CBE (CBE_WEBHOOK_SECRET) and webhook secret
- Transactional mail: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `EMAIL_FROM`
- SMS: `SMS_ETHIOPIA_API_KEY` (paid aggregator), or a free Android-phone gateway — `TEXTBEE_API_KEY` + `TEXTBEE_GATEWAY_ID`, `SMSGATE_USERNAME` + `SMSGATE_PASSWORD`, or `HTTPSMS_API_KEY` + `HTTPSMS_FROM`. The first configured one wins; `SMS_PROVIDER` forces one. Without any of them the phone code goes out over Telegram, or nowhere on a host with no bot.
- Policy values: minimum age, withholding threshold/rates, auto-release days
- Observability: `SENTRY_DSN`

### Transactional mail and the onboarding OTP

The signup flow sends a 6-digit code over **email** before the account is
created. The mail transport is nodemailer over SMTP; the variables above are
what it reads.

- With all of `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` set, the code is sent by
  mail to the address being registered.
- Without them, and **outside production**, the code is written to the server
  log instead and the API response carries it as `devCode`. A hosted testing
  deployment therefore completes the flow without a mail provider — read the
  code from the container log. Set `SMTP_SECURE=true` (or `SMTP_PORT=465`) for
  implicit TLS; port 587 uses STARTTLS.
- In **production** there is no fallback: a missing SMTP configuration is a
  misconfiguration, and `POST /api/v1/auth/email/code` answers `503
  EMAIL_UNAVAILABLE` rather than pretending the message was sent.

`GET /api/v1/auth/verification/channels` reports which channels the running
host can actually use (`email.available`, `phone.available`). The onboarding
UI asks before it offers a channel, so a host without an SMS key never shows a
"text me a code" button that can never arrive.

> Blank provider credentials use development stub behavior only.

For the frontend, copy its example env file:

```powershell
Copy-Item apps/frontend/.env.example apps/frontend/.env
```

Configurable groups in `apps/frontend/.env`:

- Google OAuth: `VITE_GOOGLE_CLIENT_ID` (must match the backend `GOOGLE_CLIENT_ID`)
- Analytics: `VITE_GA_MEASUREMENT_ID` (GA4 `G-…` ID; leave empty to disable — analytics only loads in production builds and only after cookie consent, so keeping it empty locally is the norm). See the "Analytics (GA4)" section of the frontend README.
- Object store: `VITE_OBJECT_STORE_ORIGIN` (the store's origin, added to the production Content-Security-Policy's `img-src` so the staff console can render a KYC document from its presigned URL; unset locally, because the local MinIO is same-origin)

### Browser push (optional)

Device notifications use the standards-based Web Push stack: a VAPID key pair,
a root-scoped `/sw.js`, and a `PushSubscription` row per browser. Without keys
the settings card says alerts are unavailable and the in-app bell still works.

Generate one pair for the deployment and keep the **private** key server-side:

```powershell
npx web-push generate-vapid-keys
```

Set them in `apps/backend/.env`:

```powershell
VAPID_PUBLIC_KEY=<public key>
VAPID_PRIVATE_KEY=<private key>
VAPID_SUBJECT=mailto:support@yekis.com
PUSH_REMINDER_COOLDOWN_MINUTES=60
PUSH_REMINDER_MAX_COUNT=2
CHAT_EMAIL_REMINDER_AFTER_MINUTES=30
CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES=180
CHAT_EMAIL_REMINDER_MAX_COUNT=1
```

Browsers only allow service workers and push on **HTTPS** (or `localhost`
while developing); `http://` LAN addresses cannot subscribe. `VAPID_SUBJECT`
must be a `mailto:` or `https:` URL. Reminder scans run every ten minutes and
send at most one digest per user per cooldown, up to `PUSH_REMINDER_MAX_COUNT`
(`0` disables reminders without disabling immediate push).

### Chat email (`CHAT_EMAIL_REMINDER_*`)

Chat does **not** email once per message. The only chat email is a batched
reminder for conversations a member left unanswered, and it is controlled by
three server settings (defaults shown):

| Variable | Default | Meaning |
|---|---|---|
| `CHAT_EMAIL_REMINDER_AFTER_MINUTES` | `30` | How long a message may wait unanswered before the reminder goes out. Set `60` for the one-hour nudge. Range 5–1440 |
| `CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` | `180` | Minimum gap before a follow-up reminder for the same conversation |
| `CHAT_EMAIL_REMINDER_MAX_COUNT` | `1` | Reminders per unanswered conversation. `0` disables chat email entirely; the in-app bell and Web Push are unaffected |

The scan (`chat-reminders` queue) runs every five minutes, so a reminder lands
within five minutes of the configured wait. It sends one email per member per
scan, listing up to three conversations, and never emails the same unanswered
message twice. Reading or replying in the thread starts a fresh streak. Email
still reaches the mail host through `SMTP_*` or `BREVO_API_KEY`; with neither,
the reminder is logged and skipped.

### Engagement events and lifecycle (`LIFECYCLE_*`, `ENGAGEMENT_*`)

Phase A records post-commit member events and recomputes lifecycle state daily.
Phase B adds the behaviour-triggered reminder sender and the member's
preferences for it. The master switch is **off by default** and gates **only**
lifecycle traffic — transactional notifications are never controlled by it.
Defaults:

| Variable | Default | Meaning |
|---|---|---|
| `LIFECYCLE_MESSAGING_ENABLED` | `false` | Lifecycle-delivery default-off fallback. With it off, the platform still knows who is lapsing but sends nothing. Transactional notifications are never controlled by it. **Leave it off until counsel confirms the SERVICE/PROMOTIONAL split under the PDPP, the Amharic copy has been reviewed by a native speaker and the remaining gates in `docs/LAUNCH_CHECKLIST_LIFECYCLE.md` are signed off** |
| `LIFECYCLE_DRY_RUN` | `false` | Dry-run mode. The dispatch tick runs the whole pipeline - allowlist, gates, quiet hours, rendering, dedupe - but delivers nothing: each message that would have been sent is written as `SKIPPED` with `skipReason = "dry_run"` under a separate `dryrun:` dedupe namespace, so a dry run never blocks a real send and spends no lapse/24-hour allowance. Still requires `LIFECYCLE_MESSAGING_ENABLED=true` |
| `LIFECYCLE_ALLOWLIST_USER_IDS` | empty (everyone) | Comma-separated member ids lifecycle dispatch may consider; empty means everyone. Checked before the gates, so an unlisted member gets no `MessageSend` row and spends no allowance. Rollout: dry run, then a staff allowlist for 7 days, then everyone |
| `LIFECYCLE_SCAN_CRON` | `15 1 * * *` | Daily lifecycle recomputation schedule (01:15 UTC) |
| `LIFECYCLE_DISPATCH_CRON` | `*/15 * * * *` | How often the lifecycle dispatch tick runs. It is the only thing that can send a lifecycle message; running it often means a message deferred by quiet hours goes out shortly after the quiet window closes |
| `ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES` | `15` | Minimum interval between `User.lastActiveAt` mirror writes per user |
| `ENGAGEMENT_EVENT_RETENTION_MONTHS` | `13` | Age at which the daily 04:30 UTC sweep deletes raw engagement events |
| `LIFECYCLE_DORMANT_AFTER_DAYS` | `30` | Idle days before `DORMANT` |
| `LIFECYCLE_DORMANT_FOLLOWUP_AFTER_DAYS` | `45` | Idle days before the second dormant note. The win-back sequence is: first dormant note, its follow-up, then the lapsed note — three messages, then the journey is sunset |
| `LIFECYCLE_LAPSED_AFTER_DAYS` | `60` | Idle days before `LAPSED` |
| `LIFECYCLE_SUNSET_AFTER_DAYS` | `180` | Hard idle-age ceiling before `SUNSET` |
| `LIFECYCLE_MAX_MESSAGES_PER_LAPSE` | `3` | Lapse budget. Only PROMOTIONAL messages spend it; a service nudge never retires a member |
| `LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES` | `24` | Minimum spacing between two lifecycle messages to the same member, across both of their journeys |
| `LIFECYCLE_QUIET_START_HOUR` / `LIFECYCLE_QUIET_END_HOUR` | `21` / `7` | Quiet-hours window, evaluated in the member's own `User.timezone`. A message inside the window is deferred, not sent: it consumes no allowance |
| `LIFECYCLE_TIMEZONE` | `Africa/Addis_Ababa` | Fallback zone used when a member's stored timezone is not a valid IANA zone |

The **live** lifecycle switches are not environment variables: a global pause
and per-template disables are rows in the `LifecycleControl` table, written
through the audited admin API (`GET`/`PUT /api/v1/admin/lifecycle/controls...`)
with who/when/why and an `AuditLog` row. The dispatch tick reads them on every
run through a 5-second cache and **fails closed** - if the table cannot be
read, nothing is sent. `SENDING` rows abandoned for more than 30 minutes are
marked `FAILED` with reason `stale` and alerted to staff. None of these
switches touches transactional mail.

### Proof statistics (`PROOF_STATS_*`)

Phase C adds the platform's own publishable figures — money currently held in
escrow, money refunded to clients, milestones completed. One backend service
computes them from the double-entry ledger, and these are the knobs that
decide whether a figure may be published at all. Defaults:

| Variable | Default | Meaning |
|---|---|---|
| `PROOF_STATS_ESCROW_HELD_MIN_ETB` | `100000` | Minimum escrow balance before "currently held in escrow" is published. Below it the figure is not returned and the surface hides it |
| `PROOF_STATS_REFUNDS_MIN_ETB` | `10000` | Minimum refunded amount before the refund figure is published |
| `PROOF_STATS_COMPLETED_MIN` | `5` | Minimum completed milestones before the completion count is published |
| `PROOF_STATS_ETB_BUCKET_ETB` | `50000` | The coarse bucket an ETB amount is rounded **down** to before it is published, so a single large payment cannot be reconstructed from the figure |
| `PROOF_STATS_SNAPSHOT_CRON` | `45 2 * * *` | When the daily snapshot runs (UTC). It writes at most one row per statistic per day |

Raising a threshold makes the platform publish **less**, never more. There is
no switch that turns a figure on while it is still below its threshold: the
threshold is the gate.

### Staff funnel & retention metrics (`RETENTION_METRICS_*`)

Phase E adds the staff-only funnel and cohort-retention metrics. One backend
service computes them, and these are the knobs that decide whether a figure
may be shown at all. Defaults:

| Variable | Default | Meaning |
|---|---|---|
| `RETENTION_METRICS_MIN_BASE` | `20` | Minimum eligible members in a journey before its funnel ladder is published. Below it the console explains the gap instead of showing a figure |
| `RETENTION_METRICS_MIN_COHORT` | `20` | Minimum members registered in a month before that cohort's retention is published. Smaller months are withheld entirely |
| `RETENTION_METRICS_COHORT_MONTHS` | `6` | How many registration months the cohort table covers |
| `RETENTION_METRICS_RETENTION_MONTHS` | `3` | How many months after registration the cohort table reports (month 0 to month N) |

These figures are **internal**. They are served only by
`GET /api/v1/admin/engagement/metrics` (staff, `engagement.view`) and read only by
the Operations Console's **Member Retention** page. No public page, landing
page or member-facing surface displays them, and there is no switch that
publishes them outside the console.

See `docs/ENGAGEMENT_RETENTION.md` for implemented scope, privacy rules and the
claims that deliberately remain unsourced.

### Demo accounts (`SEED_DEMO_PASSWORD`)

Seeding creates the local demo staff and seller accounts (`admin@yekis.et`,
`compliance@yekis.et`, `support@yekis.et`, `seller@yekis.et`). Their password is **not**
committed to the repository — it is read from `SEED_DEMO_PASSWORD` at seed time:

```powershell
# In apps/backend/.env (gitignored). Minimum 12 characters.
SEED_DEMO_PASSWORD=<a random local-only value>
```

Generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Rules enforced by `prisma/seed.ts`:

- The variable is required (12+ characters) — the seed fails fast without it.
- The seed refuses to run when `NODE_ENV=production`.
- The value is never printed to the console or written to a log.
- The seed bumps `sessionVersion` on the demo accounts it updates, which revokes
  access and refresh tokens issued before the rotation.

Set it in `apps/backend/.env` (gitignored) rather than the repo-root `.env`; the
backend reads `apps/backend/.env` first.

### Role accounts (`dev:accounts`)

To click through the app as each kind of member, create or repair the four fixed
role accounts:

```powershell
pnpm --filter backend dev:accounts
```

| Address | Role | Lands in |
|---|---|---|
| `freelancer@yekis.et` | `FREELANCER` | freelancer workspace; can publish gigs |
| `client@yekis.et` | `CLIENT` | client workspace; can post jobs |
| `admin@yekis.et` | `CLIENT` + staff `ADMIN` | staff console with full permissions |
| `both@yekis.et` | `BOTH` | both workspaces; can hire and be hired |

Their password is the `SEED_DEMO_PASSWORD` value — the same rule as the seed, so
it is never printed or committed. The command is idempotent and scoped to those
four rows: it resets the password, re-verifies Tier 1 KYC, marks the email
verified, and bumps `sessionVersion` so tokens issued with the previous password
stop working. Existing wallet balances are left untouched, because a balance
written outside the ledger would fail `ledger:check`. It refuses a non-local
`DATABASE_URL` and `NODE_ENV=production`/`staging`, so it can never touch a
hosted database.

**These accounts exist only in the local database.** A deployed host has its own
database — `yekis.app.aletcloud.com`, for example, is published with
`publicAccess: false` — so the same addresses answer `401` there even though
they work at `http://localhost:3000`. To get a working administrator on a host,
use the start-up bootstrap in [ADMIN_ACCESS.md](./ADMIN_ACCESS.md) (Option C),
not this command.

## 6. Start Local Infrastructure

From the repo root:

```powershell
docker compose up -d
pnpm --filter backend s3:dev   # local object store, in a second terminal
```

The object store is no longer a container. `s3:dev` runs `s3rver` — an
S3-compatible server that is a dev dependency — on the same port and bucket the
backend expects, storing objects under `.s3-dev/` (git-ignored). Nothing to
pull, no second set of credentials to keep in sync. It accepts exactly one
access key, `S3RVER` (it does not verify the secret, and it must not be exposed
off `127.0.0.1`), which is what `apps/backend/.env` must set as
`OBJECT_STORE_ACCESS_KEY`. The stack prints a warning at start-up when that
value disagrees, because the failure mode is a bare `InvalidAccessKeyId` on the
first upload.

MinIO is still available behind a profile if you want its console:
`docker compose --profile legacy-minio up -d minio` (then set
`OBJECT_STORE_ACCESS_KEY`/`SECRET_KEY` back to the MinIO ones).

> Note: the `predev` hook of `pnpm dev:backend` runs
> `docker compose up -d` before the API starts. If a service image cannot be
> pulled, the pull fails and **takes the API start with it**, even when Postgres
> and Redis are already running. Start the API directly in that case:
> `pnpm --filter backend exec tsx src/server.ts`.

### Local services

| Service | Address | Local credentials |
|---|---|---|
| PostgreSQL | `localhost:5433` | `marketplace` / `marketplace_dev_only` |
| Redis | `localhost:6379` | None |
| Object store (`pnpm --filter backend s3:dev`) | `http://127.0.0.1:9000` | `OBJECT_STORE_ACCESS_KEY=S3RVER` (secret unchecked) |
| MinIO, optional (`--profile legacy-minio`) | `http://localhost:9000`, console `:9001` | `marketplace` / `marketplace_dev_only` |

PostgreSQL uses `5433` to avoid collisions with native installations on `5432`.

## 7. Run the Application

Use separate terminals:

```powershell
pnpm dev:backend
```

```powershell
pnpm --filter frontend dev
```

### Open in browser

- Frontend: `http://127.0.0.1:3000`
- API health: `http://127.0.0.1:4000/health`

The Vite dev server stays on port **3000** on purpose. The API allows CORS for
exactly one origin, `FRONTEND_URL` (default `http://localhost:3000`). If you
serve the SPA from anywhere else (`pnpm exec vite --port 5173`), the page loads
but every `fetch` fails with `TypeError: Failed to fetch` and the browser just
shows the sign-in screen. Keep the SPA on the origin `FRONTEND_URL` names, or
point `FRONTEND_URL` at the origin you actually use. The session lives in `localStorage` **per origin**, so a sign-in
made on `127.0.0.1:3000` is not seen at `localhost:3000` — sign in again after
switching.

Both dev servers bind to **loopback only** (`127.0.0.1`). The Vite dev server also
enforces a `Host` header allowlist, so opening it through a LAN IP or a tunnel
hostname requires adding that host to `ALLOWED_HOSTS` in
`apps/frontend/vite.config.ts`.

> Note: the root package currently has no generic `dev` script, and `dev:web` does not target the `frontend` package.

### Exposing the app publicly (tunnels)

The dev server must never be published to the internet: it serves the application
source over `/@fs/` and proxies `/api` to the backend. The tunnel helpers therefore
refuse to start unless you opt in explicitly:

```powershell
$env:ALLOW_DEV_TUNNEL = "1"
pnpm dev:tunnel
```

`ALLOW_DEV_TUNNEL=1` is required by both `pnpm dev:tunnel`
(`scripts/dev-with-tunnel.mjs`) and `pnpm tunnel:cloudflare`
(`scripts/start-cloudflare-tunnel.ps1`). The tunnel target is always
`http://127.0.0.1:<port>`. Stop the tunnel as soon as the demo ends — a quick
tunnel URL is public and unauthenticated for its whole lifetime.

For anything longer-lived, serve a production build (`pnpm --filter frontend build`)
from a static host instead of the dev server.

## 8. Verify Setup

Run these commands:

```powershell
docker compose ps
pnpm --filter backend test
pnpm --filter backend build
pnpm --filter frontend build
```

### Backend integration tests use real Postgres

The integration command requires the Docker Postgres and Redis services and a
**dedicated** `marketplace_test` database. Create that database once (skip this
command when it already exists):

```powershell
docker compose exec postgres psql -U marketplace -d postgres -c "CREATE DATABASE marketplace_test;"
```

Set these values in `apps/backend/.env` (the local Compose credentials shown
here are development-only):

```dotenv
DATABASE_URL_TEST=postgresql://marketplace:marketplace_dev_only@127.0.0.1:5433/marketplace_test?schema=public
REDIS_URL_TEST=redis://127.0.0.1:6379/1
```

Then run:

```powershell
pnpm --filter backend test       # real Postgres + Redis integration suites
pnpm --filter backend test:unit  # DB-free backend unit + frontend suites
```

`tests/global-setup.ts` runs `prisma migrate deploy` on `marketplace_test`
before any test file starts. Both global and worker setup overwrite
`DATABASE_URL` with `DATABASE_URL_TEST`, and refuse a missing URL or any
database name without `_test`: integration cleanup must never reach development
data. The integration run excludes every `*.unit.test.ts(x)` file, so Prisma
mocks belong only to `test:unit`. `tests/integration-harness.unit.test.ts`
asserts both that discovery rule and the absence of Prisma module mocks in
integration files. Integration files run one at a time to bound Postgres
connections and native worker memory.

Use `apps/backend/tests/helpers/factories.ts` for new scenarios instead of
repeating entity setup. It exports `createTestUser`, `createTestContract`,
`createTestMilestone` and `createTestLedgerJournal`; the contract factory can
create missing participants and their job, and the journal factory posts a real
balanced double entry through `postJournalEntry`. Pass the transaction client
so the whole scenario is atomic:

```ts
const fixture = await prisma.$transaction(async (tx) => {
  const graph = await createTestContract(tx, { amountMinor: 250_000 });
  const milestone = await createTestMilestone(tx, {
    contractId: graph.contract.id,
    amountMinor: 250_000,
  });
  const ledger = await createTestLedgerJournal(tx, {
    referenceType: "ESCROW_FUND",
    referenceId: milestone.id,
    amountMinor: 250_000,
  });
  return { graph, milestone, ledger };
});
```

Committed fixtures are **not** rolled back automatically. Each suite must clean
up only the IDs it created, as `tests/integration-factories.test.ts` does. For a
rolled-back scenario, keep the assertions inside the transaction and throw a
sentinel to roll it back deliberately; do not point the suite at another
database to avoid cleanup.

The settlement asset accounts (`1000-ASSET-TELEBIRR`, `1010-ASSET-CBE`,
`1020-ASSET-MPESA`) and the platform accounts of the chart of accounts are
**shared** by every suite in the database. A suite that deletes a journal which
posted to one of them must re-derive that account's cached balance from the
entries that remain - `recomputeCachedBalances` in
`apps/backend/tests/helpers/ledgerInvariants.ts` does exactly that. Subtracting
the suite's own movement from the cached balance instead is order-dependent:
another suite may have posted or removed entries on the same account in
between, and the resulting write can drive the account below zero, which the
`LedgerAccount_balance_check` constraint rejects with `23514`.

To populate a fresh database with the local demo accounts (requires
`SEED_DEMO_PASSWORD`, see [Demo accounts](#demo-accounts-seed_demo_password)):

```powershell
pnpm --filter backend db:seed
```

`db:seed` and every other destructive development script (`purge-demo-data`,
`reset_proposal`, `ledger:repair-dev`, `scripts/migrate-to.js`,
`scripts/check-fresh-database.js`, the `scripts/*.sql` rewrites) refuse to run
against a non-local `DATABASE_URL` host unless `--allow-remote` is passed, and
`db:seed` refuses `NODE_ENV=production` or `staging` outright. That is
deliberate: a hosted `DATABASE_URL` in the shell should stop the command, not
seed or purge a real database.

Check the ledger invariants (zero-sum journals, cached account balances,
`PlatformOperatingAccount` / `PlatformFeeCredit` / GL `4000` + `2050`
reconciliation):

```powershell
pnpm --filter backend ledger:check
```

On a local `marketplace` / `marketplace_test` database, `pnpm --filter backend
ledger:repair-dev` reports the drift and repairs it in one transaction when
`--confirm` is passed.

### AI assistant and the retrieval index

The assistant is off by default (`AI_PROVIDER=none`) and the deterministic
implementation answers. To use a provider, set the AI variables in
`apps/backend/.env` (`AI_PROVIDER`, `AI_API_KEY`, and `AI_MODEL` in production);
see `docs/AI_AGENTS_PLAN.md` §8.

The pgvector index that backs hybrid retrieval is optional and is built by hand:

```powershell
pnpm --filter backend ai:index -- --dry-run   # plan only: no DB, no key
pnpm --filter backend ai:index                # embed the 13 KB articles
pnpm --filter backend ai:index -- --force     # re-embed everything
```

It needs `AI_EMBEDDING_PROVIDER`, `AI_EMBEDDING_MODEL` and a key, plus a Postgres
with the `pgvector` extension (the compose image installs it). The index uses a
`halfvec(2048)` column and an HNSW cosine index, which needs pgvector ≥ 0.7. After
indexing, set `AI_RETRIEVAL_MODE=hybrid` to use it; `lexical` (the default) ignores
the index entirely and needs none of this. `pnpm --filter backend eval:assistant --
--retrieval-only` reports recall@4 and MRR for whichever mode is active. See
`docs/AI_RETRIEVAL_PLAN.md`.

Check health:

```powershell
Invoke-RestMethod http://127.0.0.1:4000/health
```

Expected response:

```json
{ "status": "ok" }
```

## 9. Migrations and Schema Changes

**Apply the migrations that already exist** — this is what a fresh clone or a
CI runner needs, and it is safe to repeat because `migrate deploy` only runs
migrations the database has not recorded yet:

```powershell
pnpm --filter backend db:prepare
```

`db:prepare` runs `prisma migrate deploy` and then `prisma generate`, so the
typed client always matches the schema you just applied. It never drops data
and never prompts.

**Create a new migration** while you are developing (this one *is* interactive
and can reset a scratch database):

```powershell
pnpm --filter backend prisma:migrate -- --name describe_change
pnpm --filter backend db:prepare
```

Do not manually edit applied SQL.

## 10. Common Issues

- `pnpm` not found: install with `npm install -g pnpm` or enable Corepack.
- `prisma` binary missing: rerun `pnpm install --ignore-scripts=false` and then `pnpm --filter backend prisma:generate`.
- Wrong database port: confirm `DATABASE_URL` uses `localhost:5433`.
- Object-store upload failure: check that `pnpm --filter backend s3:dev` is running on `9000`, and that `OBJECT_STORE_ACCESS_KEY` is `S3RVER` (s3rver knows no other key). An `InvalidAccessKeyId` in the API log is that mismatch, not a missing bucket.
- Receipt rejected with `RECEIPT_CONTENT_MISMATCH`: the file's first bytes are not the type it claims (the check is intentional — see `docs/API.md`, wallet top-ups).
- Queue worker issues: ensure Redis is running and backend starts successfully.
- Provider webhook failure: send raw JSON with the expected HMAC.

See `TROUBLESHOOTING.md` for further diagnostics and `WALKTHROUGH.md` for verification scenarios.

## 11. Running the whole platform in a container

The repository's root `Dockerfile` builds one image that runs the API, serves the built SPA and starts a `redis-server` on loopback. It is the shape a deployment takes, because the Telegram Mini App needs the SPA and the API on one origin.

```powershell
# Build the image.
docker build -t yekis:local .

# Run it against the local infrastructure in docker-compose.yml.
docker run --rm --name yekis-app -p 8080:8080 `
  -e DATABASE_URL="postgresql://marketplace:marketplace_dev_only@host.docker.internal:5433/marketplace" `
  -e REDIS_URL="redis://host.docker.internal:6379" `
  -e JWT_ACCESS_SECRET="a-development-secret-at-least-32-characters-long" `
  -e JWT_REFRESH_SECRET="another-development-secret-at-least-32-chars" `
  -e OBJECT_STORE_ENDPOINT="http://host.docker.internal:9000" `
  -e OBJECT_STORE_BUCKET="marketplace" `
  -e OBJECT_STORE_ACCESS_KEY="marketplace" `
  -e OBJECT_STORE_SECRET_KEY="marketplace_dev_only" `
  -e FRONTEND_URL="http://127.0.0.1:8080" `
  yekis:local
```

Then open `http://127.0.0.1:8080`. The API health check is `http://127.0.0.1:8080/health`, which answers `{"status":"ok"}`.

What the container does at start-up, in order:

1. **Redis.** Unless `REDIS_URL` names a host other than loopback, it starts the bundled `redis-server` with a generated password and rewrites `REDIS_URL` to match. Point `REDIS_URL` at the compose Redis to use that one instead.
2. **Migrations.** `prisma migrate deploy` runs before the API starts, so the schema is never behind the code. Set `RUN_MIGRATIONS=false` to skip it.
3. **The API.** `node apps/backend/dist/server.js`, on `$PORT` (8080 by default), binding every interface so a platform health check can reach it.

Notes:

- `SERVE_FRONTEND` is on in the image, so the same process serves the SPA at `/` and the API at `/api/v1`. Set `SERVE_FRONTEND=false` to serve JSON only.
- The container runs as the unprivileged `node` user. `uploads/` (the local-disk fallback for chat attachments) is writable but **ephemeral** — it is replaced on every release, which is why the object store is the durable copy.
- The container's `NODE_ENV` is `staging`. `production` switches on the fail-closed checks in `apps/backend/src/config/env.ts`, which require a real sanctions-screening provider and a full set of credentials.

`docs/ALETCLOUD_DEPLOYMENT.md` is the runbook for deploying this image to AletCloud: the resources to create, the environment variables to set, the verification checklist, and the limitations of that platform.
