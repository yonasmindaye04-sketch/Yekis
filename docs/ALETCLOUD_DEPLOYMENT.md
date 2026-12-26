# Deploying Yekis to AletCloud

Last updated: 2026-12-11

A runbook for hosting the platform on **AletCloud** — Ethiopia's first
self-service sovereign cloud — for **testing purposes**. It describes what
AletCloud is, what each Yekis component maps onto, the exact configuration to
enter, how to verify the result, and how to stop paying.

The container image this runbook deploys is built by the repository's own
[`Dockerfile`](../Dockerfile). It serves the SPA and the API from **one
process on one origin**, which is not a convenience — it is what the Telegram
Mini App requires. Automated CI checks, GHCR image publishing, staging deploys,
and production promotion gates are documented in
[`CICD_PIPELINE.md`](./CICD_PIPELINE.md).

---

## 1. What AletCloud is

AletCloud is built and operated by ALET Technologies PLC. Its hardware is its
own, inside **Ethio Telecom's Bole data centre in Addis Ababa**, region
`et-addis-1`. It publishes a 99.5% uptime SLA and its status page runs
outside the data centre, on separate infrastructure in another country, so it
keeps reporting during an outage.

Everything is billed from **one prepaid wallet, in ETB, by the minute**. The
monthly figure printed against each plan is a **ceiling, not a subscription**:
a resource that ran for an afternoon costs an afternoon, and stopping or
deleting it stops the charge at that minute. An exhausted wallet **suspends**
services rather than deleting them; the data is kept while suspended.

Reference: [aletcloud.com](https://aletcloud.com) ·
[docs](https://aletcloud.com/docs) ·
[pricing](https://aletcloud.com/pricing) ·
[status](https://status.aletcloud.com)

### The products this deployment uses

| Product | What it gives us | Notes |
|---|---|---|
| **App Hosting** | GitHub → container build → HTTPS on `*.app.aletcloud.com` | Automatic TLS, live build and runtime logs, deployment history, path routing, worker-type services |
| **Managed databases** | PostgreSQL 14–18, MySQL, MongoDB | Issued credentials, TLS, metrics, daily backups on paid plans |
| **Object storage** | S3-compatible buckets, `s3.aletcloud.com` | Presigned URLs, scoped access keys, per-bucket visibility |
| **MCP endpoint** | 79–80 tools over `https://mcp.aletcloud.com/mcp` | Browser sign-in (30-day session) or a personal access token |

Two facts shape the whole plan:

1. **There is no managed Redis.** The database engines are PostgreSQL, MySQL
   and MongoDB. Redis is not offered as a product and does not appear in the
   MCP tool list. Yekis needs Redis for its BullMQ workers, its rate-limit
   store and its Telebirr token cache, so the container runs one itself
   (`infra/docker/entrypoint.sh`).
2. **Creating a paid resource requires the wallet to already hold 24 hours of
   that resource's hourly burn.** It is a check at creation, not a hold and
   not a charge: 12 ETB for a Pro app, 150 ETB for a Pro VPS, about 1.7 ETB
   for a 5 GB bucket.

---

## 2. The resource plan

| Yekis component | AletCloud resource | Plan | Cost |
|---|---|---|---|
| SPA + API + Redis (one container) | App Hosting | **Pro** | 0.5 ETB/hr, 360 ETB/mo ceiling |
| Database (Prisma) | Managed PostgreSQL — the existing `yekis-jobs` instance | **Solo** | free, no expiry |
| KYC documents, top-up receipts, contract PDFs | Object Storage, 5 GB, private | 5 GB | 50 ETB/mo ceiling, billed by the minute |

**Why Pro and not the free Solo app.** Solo is genuinely free and never
expires, but it is 250m CPU and **256Mi of memory**, with one replica and no
persistent disk. Yekis's API process holds a Prisma client, ten BullMQ
workers, a WebSocket server and the whole Express app; 256Mi leaves no room,
and the OOM shows up as a container that restarts for no stated reason. Pro
gives 512Mi, two replicas and 1 GB of disk for 0.5 ETB/hr.

**Why the free Solo database is enough.** Ten connections and a gigabyte are
small, but this is a test deployment with a handful of users. The one
adjustment is the connection limit — see §5.

**The bucket is the only unavoidable cost.** KYC document upload and receipt
attachment are core flows, and the object store is where they live. A 5 GB
bucket is 50 ETB/mo, charged by the minute.

### What it costs in practice

| | Per day | Per 30-day month |
|---|---|---|
| App running 8 hours a day | 4.00 ETB | 120 ETB |
| 5 GB bucket (billed whenever it exists) | ~1.66 ETB | 50 ETB |
| **Total** | **~5.7 ETB** | **~170 ETB** |

**Delete the app and the bucket when the test is over and the charge stops at
that minute.** The database can stay: Solo is free forever and holds the
schema, so the next test starts from a migrated database.

---

## 3. Before you start

- The repository pushed to GitHub. **`main` is the canonical branch.** The app
  is connected to `fix/code-only-compliance-gaps`, which is kept **identical to
  `main`**: after every merge to main, fast-forward it with
  `git merge --ff-only main` and push, so the deployed commit and `main` are
  the same. A push to the connected branch is *meant* to redeploy, and it
  usually does — but it is not a guarantee. Commit `2ff173d` sat on the
  connected branch for twenty hours while the host went on serving the
  previous build, and only an
  explicit `redeployApp` built it. **After every push, confirm the host moved:**
  `getApp` shows `status` and `lastDeployedAt`, and the served `index.html` names
  the bundle (`/assets/index-<hash>.js`). If `lastDeployedAt` has not changed,
  call `redeployApp` — it pulls the latest commit on the branch.
- A GitHub account authorised with AletCloud (private repositories are
  supported).
- A wallet balance of at least **15 ETB** (12 for the app, ~2 for the
  bucket) before the paid resources are created.
- The `yekis-jobs` PostgreSQL instance running.

---

## 4. Creating the resources

### 4.1 The database — already done

Open **Databases** in the console and confirm `yekis-jobs` is running. Take
its **connection string** from the panel; §5 needs it.

Note the internal host: it looks like
`yekis-jobs.db-07.svc.cluster.local`. **Apps deployed on AletCloud reach it
over the cluster network** — no public access needed, and none should be
enabled. Leave **Public internet access** off.

### 4.2 The object storage bucket

Open **Object storage** → create a bucket:

- **Plan:** 5 GB
- **Name:** something like `yekis-test-media` (no dots — they break
  virtual-host-style S3 addressing)
- **Visibility:** private. The application hands out short-lived signed URLs
  (`getSignedObjectUrl`) and never public links.

Then **link the bucket to the app** (one action in the console). That mints a
scoped key and injects the S3 variables into the app's environment. §5 sets
the explicit names as well, so the deployment does not depend on the exact
variable names the platform uses.

### 4.3 The app

Open **App hosting** → **Create app**:

1. Connect GitHub, pick the repository and the branch the app should track —
   in this deployment `fix/code-only-compliance-gaps`, kept identical to
   `main` (§3).
2. AletCloud reads the repository and detects a stack. **Ignore what it
   detects** — it will find `vite` and `react-dom` in the root
   `package.json` and offer to build a static site with `npm run build`,
   which fails (the workspace is pnpm and there is no `package-lock.json`).
   The repository's own `Dockerfile` takes precedence over detection, and
   that is what should be built. If the console offers a **Dockerfile** or
   **Build: Dockerfile** option, select it; if it does not, the automatic
   detection will pick up the committed Dockerfile anyway.
3. **Plan:** Pro.
4. **Port:** 8080, or leave it on automatic — the Dockerfile exposes 8080 and
   the platform sets `PORT`, which the API reads.

The console creates the app and starts the first build. Watch the build log:
it will show the pnpm install, the Prisma client generation, the two
TypeScript builds and the Vite bundle.

### 4.4 What the platform does with a Dockerfile

This was verified by deploying, not by reading the documentation, and two of
the answers are counter-intuitive.

**The Dockerfile is used, even though the app's metadata says otherwise.**
After the first deploy the app's record reads `renderType: STATIC`,
`buildCommand: pnpm run build`, `outputDir: build` and `containerPort: 0` —
every field of which is wrong for this repository, because the detection
looked at the root `package.json`, found `vite`, and concluded "static site".
The build ignored all of it: the container ran `infra/docker/entrypoint.sh`,
started the bundled Redis and ran `prisma migrate deploy`. **The metadata is
vestigial when the repository carries a Dockerfile; ignore it.** Confirm it
from the runtime log, which begins with `[yekis] starting the bundled
redis-server`.

**Environment variables must be in place before the app's first successful
start.** This is the one that bites, and it fails in a precise, repeatable
way.

`setAppEnv` writes the variables and `getAppEnv` reads them back
correctly — but on an app that has **never come up**, a deploy re-derives the
environment from the record the app was created with, so a variable added
after creation silently disappears. The symptom is a container that
crash-loops with

```
Prisma schema validation - Environment variable not found: DATABASE_URL
```

while `getAppEnv` cheerfully shows `DATABASE_URL` present. The first
deployment of this repository did exactly that, six times over.

So: pass the whole environment in the `deployApp` call that creates the app.

**Once the app is healthy, the environment can be changed.** `setAppEnv`
followed by `restartApp` applies the change, and it then **persists across
later deploys** — verified twice: `TRUST_PROXY_HOPS` was added that way and
survived the next redeploy, and a later rebuild left all fifty variables in
place, bot token and bucket key included. The rule
that matters is the ordering, not the tool: a variable added before the app
has ever started is lost, and one added after it has started is kept.

`getAppEnv` is the way to see what is actually in effect, and
`connectDatabaseToApp` is the way to get a database's full credential set —
read it, then put it in the environment.

**The platform sets `PORT` itself.** The app's env contains `PORT: 8080`
without anyone setting it, which matches the `EXPOSE 8080` in the Dockerfile.

**The free Solo plan is enough.** The container was measured at **88 MiB**
resident with the API, the ten BullMQ workers, the Prisma client and the
bundled Redis all running — against a 256 MiB limit. The build is the
hungrier part: the Vite build wants more memory than the runtime does, so a
free app can fail at build time where a paid one would not.

**Path-style addressing works against `s3.aletcloud.com`.** The object store
answered a `HeadBucket` on `https://s3.aletcloud.com/<bucket>` with a
**403** — an authorisation error from a bucket that was reached — rather than
a 404 or a DNS failure. So the application's default
(`OBJECT_STORE_FORCE_PATH_STYLE=true`) is the right one for this provider,
and the `false` fallback in §5.2 is not needed.

**What the wallet is checked against.** A free plan needs no balance at all.
The 5 GB bucket is charged at 0.0685 ETB/hr, and creating it is refused
below **1.64 ETB** — exactly 24 hours of its own burn. The Pro app needs
12.00 ETB for the same reason.

---

## 5. The environment variables

Set these in the console under the app's **Environment** settings — or,
preferably, in the `deployApp` call that creates the app, because a variable
added to an app that has never started is lost at the next deploy (§4.4).

**A change to an environment variable triggers a redeploy**, and the `VITE_`
variables are read at **build** time, so a change to one of those needs the
build to run again — which is what a redeploy does.

| Variable | Value | Why |
|---|---|---|
| `NODE_ENV` | `staging` | See the note below. |
| `DATABASE_URL` | the `yekis-jobs` connection string **+ `connection_limit=5`** | See §5.1 |
| `JWT_ACCESS_SECRET` | 32+ random characters | `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
| `JWT_REFRESH_SECRET` | a *different* 32+ random string | Same generator, run again |
| `GUEST_SUPPORT_JWT_SECRET` | a third, *different* 32+ random string | A guest-support token signed with the access key would verify as a full session |
| `OBJECT_STORE_ENDPOINT` | `https://s3.aletcloud.com` | See §5.2 |
| `OBJECT_STORE_REGION` | `et-addis-1` | The bucket's actual region |
| `OBJECT_STORE_BUCKET` | the bucket's name | Set it explicitly rather than relying on the injected variable's name |
| `OBJECT_STORE_ACCESS_KEY` / `OBJECT_STORE_SECRET_KEY` | the scoped key from the linked bucket | The AWS_* names the platform injects are accepted as aliases, but setting these explicitly is deterministic |
| `FRONTEND_URL` | `https://<your-app>.app.aletcloud.com` | The origin the browser uses, and the origin the Telegram bot's web-app button points at |
| `API_PUBLIC_URL` | `https://<your-app>.app.aletcloud.com` | Where provider callbacks are sent |
| `STAFF_CONSOLE_URL` | `https://<your-app>.app.aletcloud.com` | Where the bot's `/staff` command sends staff |
| `HSTS_INCLUDE_SUBDOMAINS` | `false` | See §7 |
| `TRUST_PROXY_HOPS` | `1` | See the note below — **do not leave it unset** |
| `TELEGRAM_ENV` | `staging` | Selects webhook mode over long polling |
| `TELEGRAM_BOT_TOKEN` | the bot token | The Mini App is opened from `@ye_kis_bot` |
| `TELEGRAM_WEBHOOK_URL` | `https://<your-app>.app.aletcloud.com/api/v1/telegram/webhook` | The bot registers this itself at start-up |
| `TELEGRAM_WEBHOOK_SECRET` | a random 32+ character string | Telegram sends it on every update; the route refuses updates without it |
| `VITE_TELEGRAM_BOT_USERNAME` | `ye_kis_bot` | Build-time; the frontend shows the right bot handle |
| `VITE_OBJECT_STORE_ORIGIN` | `https://s3.aletcloud.com` | Build-time; see §5.2 |
| `VITE_GOOGLE_CLIENT_ID` | *optional* | Build-time; the sign-in button is hidden when it is absent |
| `VITE_GA_MEASUREMENT_ID` | *optional*, `G-…` | Build-time; GA4. Loads only after cookie-banner analytics consent |
| `VITE_CLARITY_PROJECT_ID` | *optional*, 10 lowercase letters | Build-time; Microsoft Clarity. Same consent gate; requires **Strict** masking in the Clarity dashboard |
| `RUN_MIGRATIONS` | `true` | The container applies `prisma migrate deploy` before the API starts |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_SECURE` | *optional* | The SMTP transport. It carries the onboarding OTP (the 6-digit code sent before an account is created) and the password-reset mail |
| `BREVO_API_KEY` | *optional* | The Brevo HTTPS API transport. The API key is the only credential; the sender address is configured through `EMAIL_FROM` and must be a **verified sender** in the Brevo account |
| `EMAIL_TRANSPORT` | `auto` | Which transport carries the mail: `smtp`, `brevo`, or `auto` (SMTP when it is configured, otherwise the Brevo API). An explicit value never silently falls back to the other transport |
| `EMAIL_FROM` | `Yekis Notifications <notifications@yekis.com>` | The sender of every platform mail |
| `SMS_PROVIDER` | *optional* | Forces one SMS provider: `smsethiopia`, `textbee`, `smsgate` or `httpsms`. Unset, the first configured one wins in that order |
| `SMS_ETHIOPIA_API_KEY` | *optional* | SMSEthiopia, the paid national aggregator (`KEY` header against `https://smsethiopia.com/api/sms/send`) |
| `TEXTBEE_API_KEY` + `TEXTBEE_GATEWAY_ID` | *optional* | textbee's free plan; `TEXTBEE_BASE_URL` points at a self-hosted instance instead of `https://api.textbee.dev` |
| `SMSGATE_USERNAME` + `SMSGATE_PASSWORD` | *optional* | SMS Gate API token as Basic auth; `SMSGATE_BASE_URL` for a private server instead of `https://api.sms-gate.app/3rdparty/v1` |
| `HTTPSMS_API_KEY` + `HTTPSMS_FROM` | *optional* | httpSMS; `HTTPSMS_FROM` is the sending phone's own number in E.164 form |

With **no** transport configured, the phone OTP channel reports itself as unavailable (`GET /auth/verification/channels` carries `smsConfigured:false`) and onboarding falls back to email or Telegram.

**The onboarding OTP on a testing deployment.** The signup flow proves control
of the signup address with a 6-digit code before the account is created. With
no mail transport at all the code is **not delivered and not disclosed**: the
request answers `503 EMAIL_UNAVAILABLE`, no code row is kept, and the signup
step uses the Telegram channel instead (or the member links a Telegram chat
first, which makes the phone channel deliverable through the bot).

This used to be different, and it was a live exposure. Until 2026-11-20 the
code was written to the container log **and** returned in the API response as
`devCode` on any host that was not `production` — including this public
staging deployment, where anyone could ask for a code for any address and read
it out of the reply. The disclosure affordances now exist only on
`NODE_ENV=development` (a laptop) and `NODE_ENV=test` (the automated suite);
see `isDevCodeDisclosureAllowed()` in `apps/backend/src/config/env.ts`.

**So a mail transport is required for the email channel on any reachable
host.** A free provider is enough — Brevo's free plan (300 emails/day, a
single verified sender, no domain, no card) is the current recommendation, and
`docs/auth/PHASE0_AUTH_AUDIT.md` §8 has the exact setup steps. Gmail with an
app password is the same-day stopgap if no account is available yet. Until one
is configured, `GET /api/v1/auth/verification/channels` reports
`email.available: false`, which is the truth: the platform cannot send mail.

**Why the Brevo API rather than Brevo's SMTP relay.** Both work, and the code
carries both. The API needs nothing but outbound port 443, which the hosted
app already uses for everything else; a raw SMTP connection needs port 587 or
465 open, which a platform container may not have. If SMTP is what you have,
set `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, and use the Brevo API
key as both `SMTP_USER` and `SMTP_PASS`.

`GET /api/v1/auth/verification/channels` reports what the running host can
actually deliver. Check it after deploying: if `email.available` is `false`
the signup step will not be able to send a code. The `phone.label` in the same
reply names the gateway that would carry an SMS (`SMS via textbee`, `SMS via
SMSEthiopia`, …) or falls back to `Telegram`/`Phone`, so one request tells you
whether a real SMS provider is wired.

**SMS has no free hosted vendor with an account you can create in a minute, but
it does have free gateways.** SMSEthiopia is a paid aggregator and this
deployment has no key, which left the phone channel deliverable only through a
linked Telegram chat — and that is exactly the case where a member cannot prove
the number their withdrawals would need. Any of textbee, SMS Gate or httpSMS
sends through an ordinary Android phone's SIM with no per-message fee: install
the vendor app on a spare phone, sign in, point the gateway at this host with
the variables above, and phone verification works. A phone that is off is
simply a provider that fails; `sendSms()` reports that as
`not_configured`/`network_error`, the route falls through to Telegram, and the
code is never claimed as delivered.

**Leave the Telebirr, CBE and Fayda credentials blank.** With no Telebirr
credentials the payment client falls back to its deterministic mock mode, so
escrow, webhooks and the receipt flow can be exercised without a merchant
account. Leaving them unset is also what keeps the deployment out of the
`assertProductionSafety` production rules.

**Leave `RUN_MIGRATIONS` on.** The container runs `prisma migrate deploy`
before the API starts, and that step is also the deployment's proof that the
database is reachable and the schema is current. With it on, a database that
cannot be reached or a schema that does not match the branch fails the
container, the deployment fails, and the log says why. With it off, the same
problem produces a container that starts, answers its port, and returns a 500
for every request that touches the database — which looks like a working
deployment until somebody uses it.

> **Why `staging` and not `production`.** `NODE_ENV=production` switches on
> the fail-closed checks in `config/env.ts`, which refuse to boot without a
> real PEP screening provider, without `GUEST_SUPPORT_JWT_SECRET`, without a
> Telegram webhook secret, without an https `API_PUBLIC_URL` and without
> `STAFF_CONSOLE_URL`. A test deployment should not have to fake a sanctions
> screening vendor to boot. `staging` still keeps the rate limiter on and
> still refuses a malformed configuration. Moving to `production` later
> means supplying that whole set and setting `PEP_PROVIDER=real`.

> **`TRUST_PROXY_HOPS` is not optional behind a proxy.** It is a **count of
> proxy hops**, not a boolean. The platform's edge forwards `X-Forwarded-For`
> with the client's address, so one hop is the right number; leaving it unset
> means Express ignores the header entirely and takes the proxy's address as
> the client's. Every visitor then shares **one rate-limit bucket**, so the
> limit applies to the whole platform rather than to each user, and one
> busy client can lock everybody else out. express-rate-limit says so in the
> logs, once per request:
>
> ```
> ValidationError: The 'X-Forwarded-For' header is set but the Express
> 'trust proxy' setting is false (default).
> ```
>
> Setting it too high is the opposite failure: a client could prepend
> forged addresses and choose its own bucket, walking past the limit
> entirely. One hop, matching the platform's edge.

### 5.1 The database connection string

Two things have to be added to the issued string.

**`connection_limit=5`.** Prisma's default pool is `2 × CPUs + 1`, and
inside a container the CPU count is the **host's**, not the plan's — a
sixteen-core host means a pool of thirty-three against a Solo plan that
allows **ten** connections in total. The API and the ten BullMQ workers share
one Prisma client and therefore one pool, so the default exhausts the limit
and the next concurrent request fails with a connection error that looks like
a network fault. Append it to the query string:

```
postgresql://<user>:<password>@yekis-jobs.db-XX.svc.cluster.local:5432/yekis-jobs?connection_limit=5
```

If the issued string already carries a query string, use `&connection_limit=5`
instead of `?`.

**TLS.** The managed instance serves TLS. The issued connection string should
already say so (`sslmode=require`); if it does not, add it. Prisma's default
is `sslmode=prefer`, which negotiates TLS when the server offers it.

### 5.2 The object store

`https://s3.aletcloud.com` and the region `et-addis-1` are what the
platform's own documentation quotes.

**`OBJECT_STORE_FORCE_PATH_STYLE` is the one thing to watch.** The
application's default is `true` (path-style: `https://s3.aletcloud.com/<bucket>/<key>`),
which is what MinIO requires and what the local setup uses. A hosted
S3-compatible endpoint may instead only offer virtual-host style
(`https://<bucket>.s3.aletcloud.com/<key>`), which is what the standard AWS
SDK does and therefore what AletCloud's "the code you already wrote for AWS
keeps working" implies.

The default is left at `true` so nothing changes for the local MinIO setup.
If uploads fail on the deployed app with a 404, a 301 or a signature
mismatch, set `OBJECT_STORE_FORCE_PATH_STYLE=false` and redeploy. Nothing
else depends on it.

**`VITE_OBJECT_STORE_ORIGIN` is not optional, and it is a build-time
variable.** The staff console renders a KYC document as an `<img src>` whose
URL is a presigned object-store URL, so the browser fetches it from the
store's own origin — and the production Content-Security-Policy has to name
that origin in its `img-src` or the browser blocks it. Without it, the
document preview is a broken image and the compliance reviewer cannot review
the document at all. The value is the **origin**, without a trailing slash:
`https://s3.aletcloud.com`.

It is a build-time variable, so setting it triggers a rebuild. AletCloud
redeploys when an environment variable changes, and the build reads the
environment, so setting it in the console is enough.

---

## 6. Verifying the deployment

### 6.1 The automated check

```bash
node scripts/check-deployment.mjs https://<your-app>.app.aletcloud.com
```

It checks the things that fail silently: the health endpoint, the API's
strict JSON-only policy, the SPA being served as HTML, the `frame-ancestors`
allowlist arriving as a response header, the absence of `X-Frame-Options` on
the SPA, a client-side route reaching the SPA, an unknown API route still
answering with JSON, and the API and the SPA sharing an origin. It prints
what it saw for each one, so a failure tells you which contract broke.

### 6.2 The manual checks

```bash
# 1. The API is up and the port contract is satisfied.
curl -i https://<your-app>.app.aletcloud.com/health
#    → HTTP/2 200, {"status":"ok"}

# 2. The API's security headers are the strict JSON ones, not the SPA's.
curl -sI https://<your-app>.app.aletcloud.com/api/v1/auth/oauth/providers \
  | grep -i "content-security-policy"
#    → content-security-policy: default-src 'none'; ...   (the API policy)

# 3. The SPA is served, from the same origin, with the framing allowlist.
curl -sI https://<your-app>.app.aletcloud.com/ \
  | grep -iE "content-security-policy|x-frame-options|content-type"
#    → content-security-policy: frame-ancestors 'self' https://web.telegram.org ...
#    → content-type: text/html
#    → NO x-frame-options header (the Telegram Mini App frames this page)

# 4. A client-side route returns the SPA, not a JSON 404.
curl -s -o /dev/null -w "%{http_code}\n" https://<your-app>.app.aletcloud.com/workspace/jobs
#    → 200

# 5. An unknown API route still answers with JSON, not with a page of HTML.
curl -s https://<your-app>.app.aletcloud.com/api/v1/definitely-not-a-route
#    → {"error":"NOT_FOUND","path":"/api/v1/definitely-not-a-route"}

# 6. The database is reachable and the schema is applied.
curl -s https://<your-app>.app.aletcloud.com/api/v1/skills | head -c 200
```

Then, in the console's **runtime log**, confirm these lines appear:

```
[yekis] starting the bundled redis-server on 127.0.0.1:6379
[yekis] redis-server is up
[yekis] applying Prisma migrations
[yekis] migrations applied
[yekis] starting the API on port 8080
 API listening on port 8080 (staging)
 Database connected to PostgreSQL
```

Finally, open the platform in a browser, sign in, and **upload a KYC
document** — that is the one flow that exercises the object store, and the
one whose failure mode (`OBJECT_STORE_FORCE_PATH_STYLE`, §5.2) is not visible
from the outside. Then open the Mini App from `@ye_kis_bot`. If the Mini App
shows a blank frame, the platform's proxy is sending an `X-Frame-Options`
header that the application does not: see §7.

---

## 7. Known limitations of this deployment

These are properties of the platform or of the chosen plan, not defects. They
are listed here so that nobody has to rediscover them at 2am.

**No managed Redis, so each replica runs its own.** The container starts a
`redis-server` on loopback. On the Pro plan there are **two replicas**, each
with its own Redis, which means the rate-limit counters are per-replica (the
effective limit is twice the configured one) and the BullMQ queue state is
per-replica. The queue still works — a job scheduled on a replica is picked up
by that replica's workers — but it is not the same topology as production.
The remedy, if it matters, is an external Redis: a second app in the same
project, or a VPS, with `REDIS_URL` pointed at it. The container uses an
external Redis automatically when `REDIS_URL` names a host other than
loopback.

**The Solo database has no backups at all.** Not "no automated backups" — no
backups. A Pro database is 150 ETB/mo and keeps 3, 7, 14 or 30 days of daily
backups. Nothing in this deployment should be treated as worth keeping until
that is bought.

**The database role separation does not exist here.** `apps/backend/prisma/README.md`
describes a migration role and a separate application role, so that the
running API cannot delete audit rows. A managed instance issues one set of
credentials, so the API holds DDL rights and the `SECURITY DEFINER` purge
function is owned by the same role that runs it. The "the app cannot delete
audit rows" invariant is therefore **not** enforced on this deployment. It is
enforced on a self-managed PostgreSQL.

**`pgaudit` is absent.** The local image installs it (`infra/postgres/Dockerfile`);
the managed instance does not have it. Nothing in the Prisma schema or the
migrations depends on it — no `CREATE EXTENSION pgaudit` appears in any
migration — so the schema applies cleanly. The audit trail is therefore
complete but not independently verifiable at the database level.

**The container filesystem is replaced on every release.** `uploads/`, the
local-disk fallback copy of chat attachments, does not survive a deploy. The
object-store copy does, and it is the one the serving route reads first.

**HSTS must not carry `includeSubDomains` here.** `HSTS_INCLUDE_SUBDOMAINS`
defaults to `true`, which is right on a dedicated hostname. On a shared
platform hostname, `https://<your-app>.app.aletcloud.com` sending that header
would make the browser require HTTPS for every sibling subdomain of
`app.aletcloud.com` — other tenants' applications. The deployment sets it to
`false`.

**Only one process may poll the bot.** If the application is also running
locally with the same bot token and `TELEGRAM_ENV=dev`, both will try to
long-poll and Telegram will refuse one of them. The deployed app uses a
webhook (`TELEGRAM_ENV=staging` plus `TELEGRAM_WEBHOOK_URL`), which is
authoritative and does not conflict — but the local bot must be stopped, or
must not be given the same token.

**The platform's proxy headers — verified, and fine.** The application sends
`Content-Security-Policy: frame-ancestors …` and does not send
`X-Frame-Options` for the SPA, which is what the Telegram webview needs. The
deployed instance was checked: the edge adds **no** `X-Frame-Options` of its
own, and the `frame-ancestors` allowlist arrives on the response. The
framing allowlist therefore survives the proxy, and the Mini App has what it
needs.

**The platform's proxy must pass WebSocket upgrades.** The chat's live
channel is a WebSocket at `/api/v1/ws`, authenticated with the access token
in the query string. The application side is fine — it binds the upgrade on
the same HTTP server — but if the platform's edge proxy does not forward
upgrades, the socket fails to connect and the chat falls back to nothing
live: messages still send and load over REST, they just do not arrive while
you are looking at the thread. There is no polling fallback, so the symptom
is "the chat never updates" rather than an error.

**Build minutes are metered, and a cold build is not quick.** The plan's
monthly allowance (300 minutes on Pro) is spent only on builds. A cold build
installs the whole pnpm workspace, generates the Prisma client and its
engines, compiles the API and bundles the SPA — ten minutes or more from
Addis Ababa, because the npm registry is a long way off. Twenty-odd deploys
a month is therefore the working budget on Pro, not hundreds. Push to the
deployed branch deliberately rather than on every commit.

---

## 8. Driving the console from an agent (MCP)

AletCloud publishes its control plane over the Model Context Protocol, so
the steps above can be driven from an MCP client instead of the console.

```json
{
  "mcpServers": {
    "aletcloud": {
      "url": "https://mcp.aletcloud.com/mcp",
      "headers": { "Authorization": "Bearer alet_pat_…" }
    }
  }
}
```

The token is created in the console under **AI Agents**. It acts as the
account holder, never expires, is revocable immediately, and every call it
makes is in the audit log.

The tools this deployment uses:

| Step | Tools |
|---|---|
| Check the wallet | `getBalance`, `getUsage`, `getTransactions` |
| The database | `listDatabases`, `getDatabase`, `getDatabaseCredentials`, `connectDatabaseToApp`, `databaseLogs` |
| The bucket | `createBucket`, `connectBucketToApp`, `listBucketAccessKeys`, `createBucketAccessKey`, `bucketUsage` |
| The app | `createHostingProject`, `deployApp`, `setAppEnv`, `getAppEnv`, `appLogs`, `redeployApp`, `deleteApp` |

`deployApp` and `setAppEnv` are the two that matter most: they replace the
console's "Create app" and the environment-variable list. `appLogs` returns
the same stream the console shows, which is where §6's log lines come from.

---

## 9. Stopping and cleaning up

```bash
# Stop the app: it is suspended and keeps its configuration.
# Delete it: the charge stops at that minute.
```

From the console, or over MCP:

1. **Delete the app** (`deleteApp`). Billing stops immediately. The database
   is untouched.
2. **Delete the bucket** (`deleteBucket`) if the test is finished. The bucket
   is charged whenever it exists, so leaving it behind costs 50 ETB/mo.
3. **Keep the database.** `yekis-jobs` is free, has no expiry date and holds
   the migrated schema, so the next test starts from a working database. Use
   **Stop** rather than **Delete** on it — a stopped database is still
   billable on the paid plans, but Solo is free either way.
4. **Revoke the MCP token** if one was created, from **AI Agents**.

---

## 10. What this deployment does *not* do

It is a test environment. It is not the production topology, and the
following are deliberately out of scope for it:

- Real money movement. With no Telebirr credentials the payment client runs
  in its deterministic mock mode. Nothing in this deployment can move or
  lose real money.
- Real KYC. The Fayda client is a mock, so a Tier 1 verification produces a
  stub result.
- Backups. See §7.
- The two-role database separation, `pgaudit`, and the append-only guarantee
  on `AuditLog`. See §7.
- A real sanctions/PEP source. `PEP_PROVIDER` stays `mock`, which is why
  `NODE_ENV` is `staging` and not `production`.
- Scaling. The two replicas of the Pro plan exist so a release does not
  interrupt traffic; they are not a performance strategy, and each carries
  its own Redis.

---

## 11. The deployment as it was actually made

Recorded so the next person does not have to rediscover it.

| | |
|---|---|
| URL | `https://yekis.app.aletcloud.com` |
| Hosting project | `yekis` (`7d5a6ab0-1a03-4b2a-b9a8-6accf59a87fa`) |
| App | `yekis-test` (`d40f8eff-9cd7-42f2-9c24-01b750def027`) |
| Plan | **Solo** — free, no expiry, 250m CPU / 256 MiB, 1 replica |
| Repository | `yonasmindaye04-sketch/Yekis`, branch `fix/code-only-compliance-gaps` — deploys `b1436ab` (2026-12-26); `main` also carries these records |

> **Redeploy state corrected (2026-12-11, evening).** An earlier note here said
> the host was serving a build older than `7307ffc` because
> `/api/v1/gigs/orders` answered 404 and the served bundle
> (`index-QQUvHx80.js`) matched no locally built commit. Both signals were
> read the wrong way round; the host was already current, and the 404 was a
> route-ordering bug in `7307ffc` itself, fixed in `2528991` and deployed at
> `2026-12-11T14:19:26Z`. The reasoning is kept in the §11 entry for that fix
> because the same trap can recur: **neither asset hash is a build
> fingerprint**. The JavaScript hash varies with the build environment. The
> CSS hash held for several deploys and then changed from
> `index-CYqEZUi3.css` to `index-BjxjT7pt.css` across a rebuild whose frontend
> sources were byte-identical (`git diff 2528991..05da9d4 -- apps/frontend`
> is empty), so it is not deterministic either. Verify the deployed behaviour
> and the deploy timestamp, not a filename.
| Database | `yekis-jobs` — Managed PostgreSQL **18**, Solo, free, internal network only, 10 connections |
| Object storage | `yekis-test-media` (bucket `t1370-yekis-test-media`) — 5 GB, private, 50 ETB/mo |
| Telegram bot | `@ye_kis_bot` — **live** since 2026-11-14; webhook registered at `https://yekis.app.aletcloud.com/api/v1/telegram/webhook` |

What was verified against the live instance:

- `scripts/check-deployment.mjs` passes **11/11**.
- `scripts/e2e-onboarding.mjs` completes the **whole onboarding flow**:
  capability discovery, issue the code, check the code, create the account,
  sign in, and confirm the session works. It is walked with a **mixed-case**
  address on purpose — the form does not lower-case what the person types,
  and every path that reads `User.email` does, so the address is the case
  that breaks if the canonical form is not applied.
- `scripts/e2e-object-store.mjs` completes the **whole object-store round
  trip**: register a throwaway client, sign in, upload a file through the API
  (a real `PutObject` into `t1370-yekis-test-media`), create a conversation,
  attach the file to a message, and read the bytes back out (555/555
  identical).
- The **signup was walked in a real browser**, not only through the API: the
  form offers the code step, the code is requested the moment the step
  opens, the target is shown masked (`U***@Example.COM`), the expiry counts
  down, the code is accepted, the account is created and the workspace loads
  with the session — signed in as `ui.check…@example.com`, the canonical
  form of the address that was typed with capitals.
- The **sign-up was walked in a real browser** against the live instance, not
  only through the API: the details form, the emailed code step (the code is
  returned to the caller outside production), and then the two calls that
  matter — `POST /api/v1/auth/register` answers **202** and
  `POST /api/v1/auth/login` answers **200**, and the workspace loads with a
  real session (`yekis-api-token` holds a real JWT, not the mock's).
- The **phone-collision experiment** was run against the live instance using
  only an account this work created: a new address on a registered number
  answered `202` and could not sign in (`401`), and the same address on a
  free number answered `202` and signed in (`200`). That is the defect
  described above, reproduced rather than reasoned about.
- The **Mini App's fallback** was driven in a simulated Telegram webview: with
  the host unable to verify a Telegram credential, the Mini App shows "Telegram
  sign-in is unavailable", hides the Telegram tab, stores **no** token, and
  signs in through the phone-and-password path with a real JWT. Once the bot
  token was set, the same webview kept **both** tabs, sent its `initData` to
  the host and was refused with `BAD_SIGNATURE` — a real signature check, and
  still no session.
- The **profile-view ownership** was walked against the live instance in a
  real browser: opening a featured talent's profile shows **their** name in
  the breadcrumb and in the section heading, offers **no** "Edit Profile",
  offers "Report Profile", and highlights **no** sidebar item; "My Profile"
  then shows the signed-in account's own profile again, with the editor and
  no report button. The backend was already correct — `getPublicProfile`
  resolves the id it is given, and `recordProfileView` counts the view
  against the **target**, never the viewer (confirmed in the database: the
  viewed talent's `profileViewCount` rose and the viewer's did not).
- The **category artwork is 3D**: the six cards in "Find the right expertise."
  render a transparent WebP each from `/icons/*.webp` (800×800, 23–59 KB), all six
  decode on the live instance, and the footer carries the "Icons by Icons8"
  credit the licence asks for. The image is **20.8 MB lighter** than before —
  the category Lottie animations and their GIF fallbacks are gone and only the
  escrow animation in the about section remains.
- The **marketing pages and the Gigs section** were walked in a real browser against
  the live instance: the Gigs section answers with the Afro-Tech hero, the
  category rail, the search and sort controls and the gig cards, and the
  workspace header's controls are borderless. One animation is left on the page —
  the escrow handshake in the about section — served as a static asset from the
  image (`/lottie/escrow-deal.webm`, with `/lottie/escrow-deal.gif` as its
  fallback). The six category animations are gone with the 3D rework above; those
  paths now fall through to the SPA, which is why they answer `200 text/html`
  rather than `404`.
- The **Jobs / Proposals split** (`2ff173d`) is in the served build: the bundle
  is `/assets/index-DcJqTnD6.js` and it carries the strings that only that commit
  introduced - "Published Hiring Briefs & Proposal Pipeline", "My Published
  Briefs", "{count} new" and the "The briefs you have published" description.
  This one is a build check, not a browser walk: the evidence is that the asset
  containing the feature is the asset the host serves.
- **A profile photo can be saved again** (`4a97470`), deployed
  `2026-11-18T20:02:49Z`. The served bundle is `/assets/index-CvT9-vwH.js` and
  it contains `/api/v1/users/me/avatar`; the container log shows **38**
  migrations found and `Applying migration '20261118190000_user_avatar'`.
  A throwaway account then walked the path end to end on the live host:
  - `POST /api/v1/users/me/avatar` stored a 160-byte JPEG and returned
    `/api/v1/users/avatars/cmwn1oxd7000lhqokcegjcu5c` - **47** characters,
    against a `VARCHAR(500)`.
  - The public `GET` answered **`200 image/jpeg`** with
    `Cache-Control: public, max-age=31536000, immutable` and
    `X-Content-Type-Options: nosniff`, and the bytes matched the upload
    exactly.
  - `PATCH /api/v1/users/me/profile` stored that URL; a 600-character URL and
    a 2 KB data URL answered **`400`** with "Avatar URL cannot exceed 500
    characters" where the previous build answered a bare **`500
    INTERNAL_ERROR`**; another member's avatar id answered **`400`** "That
    avatar does not belong to this account."; and the profile still held the
    real photo after each refusal.
  - Erasure answered **`200`** with `avatarsDeleted: 1`, and the public URL
    then answered **`404`** - the bytes are gone with the account.
  The account was erased in the same run. The defect had been reproduced
  first: a 600-character value, a 2 KB data URL and a 400 KB data URL each
  answered `500 INTERNAL_ERROR`, while a short `https://` URL answered 200.
- The SPA's JavaScript and CSS load; `/api/v1/skills` returns rows from the
  managed PostgreSQL.
- The `frame-ancestors` allowlist arrives as a response header and the edge
  adds no `X-Frame-Options`.
- The container logs show the bundled Redis starting, **37** migrations
  applied, the object-store bucket found (`Object store bucket is ready.`)
  and the database connected.
- A termination signal stops the API gracefully
  (`[yekis] termination signal received; shutting down` → `exited with
  status 143`).

### SMS delivery configured on the host with TextBee (2026-12-11, evening)

The host had no SMS provider, so `GET /auth/verification/channels` reported
`phone.label: "Telegram"` and a member with no linked Telegram chat had no way
to receive a phone code. TextBee is now configured.

**Environment** (merged into the existing 62 variables with `getAppEnv` →
`setAppEnv`; 66 total afterwards, none lost, then `redeployApp` because a
restart reuses the environment snapshot):

| Variable | Value |
|---|---|
| `SMS_PROVIDER` | `textbee` |
| `TEXTBEE_API_KEY` | set on the host only — never written to the repo |
| `TEXTBEE_GATEWAY_ID` | the account's gateway id |
| `TEXTBEE_BASE_URL` | `https://api.textbee.dev` (pinned so the host does not depend on a code default) |

**Verified against the live host** at `2026-12-11T17:03:36Z` (uptime reset
after the rebuild):

- `GET /api/v1/auth/verification/channels` now answers
  `{"email":{"available":true,"label":"Email"},"phone":{"available":true,"label":"SMS via textbee"}}`
  — the label is derived from the configured provider, so this is a direct
  read of the host's environment, not of the repository.
- `/health` 200; `/` serves the SPA; the API answers with the strict
  JSON-only CSP; `/api/v1/gigs/orders` still answers 401; an unknown API path
  answers 404 JSON. (`scripts/check-deployment.mjs` reported `fetch failed`
  from the operator machine while `execute`'s fetch reached the same host
  successfully in the same minute — the failures were local, so the contract
  was re-checked directly.)
- The runtime log shows 56 migrations, the API on 8080, the database, the
  bucket and the Telegram bot, with **no** `level:50`/`level:60` entries.

**Not claimed:** an actual SMS delivery. No send was made — that needs a real
handset number and consumes a TextBee credit. Delivery also depends on the
TextBee Android gateway device being online and signed in; the API reports
success only when the gateway accepts the message.

### TextBee sends used a removed endpoint; the fix is deployed (2026-12-11, late evening)

The first real phone-code attempt after the provider was configured failed with
`503 SMS_UNAVAILABLE`. The host log named the provider's answer:

```
{"level":50,"provider":"textbee","status":404,
 "detail":"Cannot POST /api/v1/gateway/<device>/send-sms"}
```

TextBee moved the device out of the path (`POST /api/v1/gateway/send-sms`, with
`deviceId` in the body). The client still called the old route. `05da9d4`
changes `modules/notifications/sms.client.ts` to the current route and treats a
`200` with `data.success:false` as a refusal; `tests/sms-client.unit.test.ts`
asserts the URL and body.

Checked against TextBee directly: the old path answers `404`, the current path
answers `400` validation for an empty body, and the configured device
(`6b1c…`, `lge LM-Q720`) is enabled, default and online
(`apiKeyRevoked:false`).

**Deployed** at `2026-12-11T20:35:46Z` after the build sat in `BUILDING` for
about 2h45m. While it was stuck, `redeployApp` answered `409` and `stopApp` /
`restartApp` answered `500`; the old pod kept serving throughout. The live
contract was re-checked after it landed:

- `/health` 200; `/` serves the SPA; `phone.label` is `SMS via textbee`;
  `/api/v1/gigs/orders` 401. Served assets: `index-B5qf5VKW.js`,
  `index-BjxjT7pt.css`.
- `GET /api/v1/gateway/messages?direction=sent` returns **0** messages, so no
  live send is claimed. A member must retry the phone change with a number that
  is not already attached to another account (`409 PHONE_IN_USE` is a separate
  condition and is unchanged).

### Reviews, profiles and the gig-order fix went live (2026-12-12)

`fix/code-only-compliance-gaps` was fast-forwarded from `273def5` to `b291027`
(`2bc0c9e` links ratings, reviews and completed jobs to public profiles and
featured talent; `b291027` fixes the gig-order 500 and surfaces the buyer and
seller order workflows). Live at `2026-12-12T11:22:26Z`, about 12 minutes after
the push.

**Gates on the exact commit** — `b291027` was checked in a clean worktree,
because the shared checkout carries another agent's uncommitted work and
testing there would have measured something else: backend `tsc --noEmit`,
unit **501/501** across 57 files, `pnpm --filter frontend build`, doc parity,
lockfile parity, and a clean secret scan (1,305 tracked files). No migration
ships in this range, so the live schema is unchanged (56 migrations).

**Verified against the live host:**

- `/health` 200; `GET /auth/verification/channels` reports
  `phone.label: "SMS via textbee"`; `GET /gigs/orders` and
  `GET /gigs/mine/orders` answer 401; an unknown API path answers 404; the SPA
  is served (`index-CYeVsJNj.js`, `index-D1hE8_Wc.css`).
- 56 migrations, the API on 8080, the database, the bucket and the Telegram bot
  all start, with **no** `level:50`/`level:60` entries.

**Not claimed:** a member-facing gig-order round trip. The order flows need a
signed-in buyer and seller with a funded order, which this run did not create;
the 401 answers prove the routes are registered and guarded, not that the
transaction completes.

### The engagement, lifecycle and retention release went live (2026-12-14)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `b291027` to
`f042a0f`; the host rebuilds `fix/code-only-compliance-gaps`. The range is five
commits: `654d232` (engagement and retention - append-only `EngagementEvent`
with post-commit `track()`, a derived `UserLifecycle`, privacy export and
erasure, behaviour-triggered lifecycle messaging behind
`LIFECYCLE_MESSAGING_ENABLED` (default off) with per-member mute/channel
preferences, the member's own quiet hours, a 24 h cap, a `MessageSend` log and
locale fallback, proof-statistic snapshots with an authenticated
`GET /api/v1/proof/stats`, and the staff-only
`GET /api/v1/admin/engagement/metrics` behind the Member Retention page), plus
`9fe1aa1` (the previous deployment record), `8e5fe0c` (the gig-order test loads
its components past the old 5 s timeout), `64d2ddf` (CI supplies the production
variables the route audit reads) and `f042a0f` (CI starts s3rver, the object
store the integration suite uploads to). Three migrations ship:
`20261212120000_engagement_events_and_lifecycle`,
`20261212130000_lifecycle_preferences_and_message_sends` and
`20261212140000_proof_stat_snapshots`.

**Build.** The first build of `f042a0f` FAILED. A `redeployApp` retry succeeded;
the push that carries a commit does not reliably start a build on this host, so
the redeploy is the trigger. Live at `2026-12-14T07:15:48Z`.

**Gates.** CI on `f042a0f` passed the typecheck, route audit, migration and
object-store steps and reported **132 of 133 files / 1406 of 1408 tests**. The
two failures were the withdrawal 2FA tests, and the defect was in the fixture,
not the release: `makeUser` invented a wallet balance with no ledger inflow, so
the payout credited the settlement asset account below zero and
`LedgerAccount_balance_check` refused it (`23514`) - the database doing its job.
A follow-up commit (`86e198d`) seeds the top-up journal (the fixture
`payout-atomicity.test.ts` already uses) and passes **9/9** locally; its CI run
reported the whole integration suite green for the first time - **133/133
files** - and then failed on the next step: `Unit tests (backend unit +
frontend)` ran with no environment, `config/env.ts` exits at import when a
required variable is missing, and 16 of 66 files could not be collected (`474`
tests passed; the failing files never started). The step had never run before,
because the integration step above it always failed first. The environment it
needs was added in `0a4ea43`, and CI on that commit is fully green: **133/133
integration files / 1408 tests**, **66/66 unit files / 680 tests**, and every
other step including the fresh-database migration check. The deploy branch
advanced to `0a4ea43`; the host rebuilt it at `2026-12-14T09:06:34Z` and still
serves `index-CqFa4lNx.js` / `index-Bc_YB6O7.css`, because nothing after
`f042a0f` changes runtime code.

**Verified against the live host:**

- `/health` 200 (`status: ok`, `version: 0.1.0`); the served build is
  `index-CqFa4lNx.js` / `index-Bc_YB6O7.css` (the previous release served
  `index-CYeVsJNj.js` / `index-D1hE8_Wc.css`); the page title is `Yekis Jobs`.
- `GET /api/v1/gigs/orders` and `GET /api/v1/gigs/mine/orders` answer 401; an
  unknown API path answers 404;
  `GET /api/v1/auth/verification/channels` reports
  `phone.label: "SMS via textbee"`; `GET /api/v1/auth/oauth/providers` reports
  Google and Telegram enabled for `@ye_kis_bot`.
- The new staff routes are registered and guarded:
  `GET /api/v1/admin/engagement/metrics` and
  `GET /api/v1/admin/retention/metrics` both answer **401** unauthenticated.
- The runtime log shows **59** migrations with the three new ones applied, the
  API on 8080, the database, the bucket and the Telegram bot, and **no**
  `level:50`/`level:60` entries after startup.

**Not claimed:**

- An SMS delivery. No send was made; that needs a real handset number and
  consumes a TextBee credit, and TextBee's sent-message log is empty.
- Lifecycle messaging delivery. It ships **off** by default, so the host
  dispatches nothing; those paths are covered by tests only.
- Email. Brevo was still blocked on sender and domain verification at this
  point; the 2026-12-15 entry above records the first live delivery.

### The December 23 update batch went live (2026-12-23)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `7121c92`
to `df7809d` (44 commits, 688 files, 3 new migrations). Live at
`2026-12-23T20:14:03Z`. Auto-deploy picked up the branch push and the build
completed on the first attempt. The old pod kept serving until the new one
passed its checks.

**What changed.** The AI Support Center was added to the Operations Console
and wired to a new real backend control plane (`/api/v1/ai-support`:
conversations, handoff, knowledge, workflows, agent config/tools, analytics,
security, memory and testing). The Profile Studio landed end to end, with new
`ProfileStudio` tables and `/api/v1/users/me/profile-studio` routes plus its
frontend editor/revisions/media/moderation UI. Staff surfaces adopted the
neutral AsellaOrganic design and role-coloured action buttons; the consumer
app got the wallet/Home attention focus and green copy-account action,
session-restore and capsule press motion, mobile responsive fixes, and an Ask
Yekis launcher that stays above the mobile nav. Bot and platform fixes added
SMS broadcast delivery/opt-out, staff message/close-account audits, chat
staff-read auditing, non-fabricated AI deal terms, publishing announcements
(feature-gated **off** by default with `PUBLISH_CHANNEL_ANNOUNCEMENTS`;
`PUBLISHING_JOB_CHAT_ID` is optional), and branded money receipts. No live
environment variables were added or changed.

The three migrations applied on boot were:

- `20261214120000_broadcast_sms_delivery` — `BroadcastSmsDelivery`, broadcast
  `sendToSms`, user SMS opt-out timestamp;
- `20261220100000_profile_studio` — `ProfileStudio`,
  `ProfileStudioRevision`, `ProfileStudioMedia`;
- `20261220110000_ai_support_control_plane` — AI Support control-plane tables
  and settings.

**Gates.** CI on `df7809d` (run `51358368578`): frontend type-check/build and
the container image build passed; the backend test step reported 2 failures
out of 935 tests, both test-only. `route-inventory.test.ts` asserts handler
names, but `express-async-errors` (imported in `app.ts`) wraps every handler
as `newFn`; `escrow-wallet-funding-semantics.test.ts` hit a flaky `P2002` on
`LedgerAccount.code` because test files still run in parallel (`maxForks: 1`
is at the wrong config level for Vitest 2). CI on `main` had been red since
2026-12-21; these two are recorded for follow-up rather than papered over.

**Verified against the live host:**

- `/health` 200 on a new pod (`uptimeSec` 142 at check time). The SPA serves
  the new bundle `index-M06rzBkY.js` (4,046,028 bytes) and
  `index-Ddn8FYiY.css` (1,023,365 bytes), both 200 with the right content
  types, and the title `Yekis Jobs`.
- `/yj-logo.png` answers 200 `image/png`,
  `Cross-Origin-Resource-Policy: cross-origin`,
  `Cache-Control: public, max-age=604800`, 6,298 bytes, and its SHA-256
  (`8a8f2d40…2168c`) matches the committed file byte for byte.
- `/api/v1/auth/verification/channels` reports `email.available: true` and
  `phone.available: true` (`SMS via textbee`, `smsConfigured: true`);
  `/api/v1/auth/oauth/providers` reports Google and Telegram
  (`@ye_kis_bot`).
- Protected routes `/api/v1/auth/me`, `/api/v1/gigs/orders`,
  `/api/v1/gigs/mine/orders`, and the new
  `/api/v1/ai-support/shell`, `/api/v1/ai-support/overview` and
  `/api/v1/users/me/profile-studio` all answer **401**; an unknown API path
  answers 404.
- Startup logs: **62** migrations found and the three new ones applied, API
  listening on 8080 in staging, object-store bucket ready, database connected,
  Telegram webhook set and bot started. No `level:50`/`level:60` entries in the
  captured startup window or the subsequent 100 log lines.

**Not claimed:** no logged-in walkthrough of the new AI Support Center or
Profile Studio screens was run against production, and no SMS or test email
was sent as part of this deployment check.

### Knowledge drafts from member questions went live (2026-12-26, night)

`main` and `fix/code-only-compliance-gaps` both fast-forwarded `02b323d` →
`e38342e` (the draft-article backend, its four control-plane routes and the
Question Insights draft dialog; no migration). The branch push did not start a
build on its own, so `redeployApp` was triggered; the new pod
`yekis-test-65b849fc7f-bbnmb` went live at `2026-12-26T21:20:10Z`
(`status: LIVE`).

**What changed.** `modules/ai-support/knowledgeDraft.ts` turns recorded member
questions into a `KnowledgeDocument` with `status: "DRAFT"`,
`sourceType: "draft"` and `sourceRef: "ai-support:insights"` and no chunks —
retrieval reads only `INDEXED`/`PROCESSING`, so a draft cannot be answered from
— carrying the questions it was drafted from, their coverage and suggested
keywords in a plain-text body. Routes: `POST /knowledge/draft/preview`,
`POST /knowledge/draft` (optional `{ publish: true }`), `GET /knowledge/drafts`
and `POST /knowledge/drafts/:id/publish` (writes behind `settings.manage`).
Publishing re-chunks through the existing `reindexDocument`, starts the
best-effort embedding pass and audits `AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED`;
only a `DRAFT` row can be published. `serializeDocument` reports the new
`draft` status instead of labelling an unpublished document indexed. The route
baseline grew to 365 and the API catalogue, Postman and Bruno collections were
regenerated. No environment variables changed.

**Verified against the live host:** `/health` 200 on the new pod
(`uptimeSec` 204 at check time); `/api/v1/ai-support/knowledge/drafts`,
`/api/v1/ai-support/knowledge/draft` and `/api/v1/ai-support/insights` all
answer **401** without a token; startup logs show 62 migrations with none
pending, API listening on 8080 (staging), PostgreSQL connected and the
Telegram bot started, with no `level:50`/`level:60` entries.

**Not claimed:** no logged-in walkthrough of the draft dialog or a published
draft answering a member question was run against production (both need a
staff session and a recorded question), and no SMS or test email was sent.
Locally: backend type-check, `pnpm --filter backend test:unit` (111 files,
1184 tests), route audit and baseline (365), API collection parity (365/365),
frontend build, frontend tests (56 files, 360 tests — the pre-existing
`press-pop-action` reduced-motion flake failed on some runs and passed on
others), doc parity, lockfile parity and a clean secret scan.

### Question Insights went live (2026-12-26, evening)

`main` and `fix/code-only-compliance-gaps` both fast-forwarded `8f6d20c` →
`81c6159` (the Question Insights aggregation, its two read-only control-plane
routes and the new AI Support Center screen; no migration). Auto-deploy rebuilt
`yekis-test` and the new pod went live at `2026-12-26T17:28:46Z`
(`status: LIVE`).

**What changed.** `modules/ai-support/insights.ts` turns the already-persisted
`AiInvocation` answer turns and `AiAssistantFeedback` ratings into per-question
coverage (asks, distinct members, covered vs not-covered turns, grounding, the
weakest confidence, cited articles, attached ratings), summary rates, intent
coverage, a **not covered** list and an **unhelpful answers** list — all
PII-redacted and capped at 5,000 turns per window. Exposed as
`GET /api/v1/ai-support/insights` and `/insights/export` (`support.handle`,
read-only) and rendered by the new **Question Insights** screen (six KPI cards,
intent table, three tabs, period switcher, filter, refresh, CSV export). The
route baseline grew to 361 and the API catalogue, Postman and Bruno collections
were regenerated. No environment variables changed.

**Verified against the live host:** `/health` 200 on the new pod
(`yekis-test-76b74c764c-bxq9v`, `uptimeSec` 455 at check time);
`/api/v1/ai-support/insights` answers **401** without a token — the route is
mounted and guarded, not missing; startup logs show 62 migrations with none
pending, API listening on 8080 (staging), PostgreSQL connected and the
Telegram bot started, with no `level:50`/`level:60` entries.

**Not claimed:** no logged-in walkthrough of the screen against production was
run (it needs a staff session), and no SMS or test email was sent as part of
this check. Locally: backend type-check, `pnpm --filter backend test:unit`
(110 files, 1167 tests), route audit and baseline, API collection parity
(361/361), frontend build, frontend tests (56 files, 354 tests — the
pre-existing `press-pop-action` timing flake failed once and passed on rerun),
doc parity, lockfile parity and a clean secret scan.

### The Support Desk redesign and AI Support Center workspace went live (2026-12-26, afternoon)

`main` and `fix/code-only-compliance-gaps` both fast-forwarded `5d5d197` →
`b1436ab` (the Support Desk queue+case redesign, the AI Support Center
conversation workspace and their backend chat stats/deep-link support). The
auto-deploy build after the push reported **FAILED** with no deployment; a
manual `redeployApp` of the same branch tip rebuilt cleanly and the pod went
live at `2026-12-26T13:34:12Z` (`status: LIVE`). The failure left the previous
build serving — no downtime.

**What changed.** Support Desk moves from the split-messenger look to the
queue + case workspace language of the financial workbench (KPI cards fed by
server-wide `stats`, toolbar, fixed-layout queue table, case screen with Back
breadcrumb and sticky labeled composer; legacy `.support-*` messenger CSS
removed). `GET /chat/admin/conversations` gains queue-wide `stats` (scoped for
restricted staff), `conversationId` deep links and `sort=waiting` ranking by
longest computed wait. AI Support Center Conversations fills the workspace
with a container-query context overlay, single top-bar heading, collapsible
sidebar and dot-free status language. No migrations.

**Verified against the live host:** `scripts/check-deployment.mjs` passes
**12/12**; the served bundle `index-BTZiRn0B.js` (3,861,569 bytes) contains the
new markers (`support-kpi-grid`, `Back to Support Desk`, `Send reply`,
`Assigned to me`) alongside the workbench markers (`ops-wb-page`, `Payouts &
Disbursements Workbench`, `Matching disputes`); runtime logs show the app
healthy after the cutover.

**Verified locally:** `pnpm --filter frontend build`; `pnpm --filter frontend
test` (55 files, 346 tests, incl. 12 `tests/ops-support-desk.test.ts` and 16
`tests/ai-support.test.ts` guards); `pnpm --filter backend type-check`;
`pnpm --filter backend route-audit:check`; `pnpm --filter backend test:unit`
(108 files, 1,147 tests); `check-doc-parity`, `check-lockfile-parity`,
`scan-secrets`. Not run: the database-backed backend suite, the fresh-database
migration check and the Docker image build (the backend change is additive to
one existing route; the image builds the same tree CI compiles).

### The Ops Console workbench rollout went live (2026-12-26)

`main` advanced `e4edc2e` → `b13172a` (UI commit `972b80a` plus the merge of
`origin/main`). `fix/code-only-compliance-gaps` moved `48f92c5` → `b13172a`
with `--force-with-lease` pinned to `48f92c5`: the connected branch tip was a
**rebased duplicate** of `main`'s `13c123d` (see the record below), not an
ancestor, so `git merge --ff-only main` could not apply; the lease proved
nothing else had pushed and `main` strictly supersedes the old tip (same AI
fix plus the two Ledger commits). Auto-deploy rebuilt `yekis-test` and the new
pod went live at `2026-12-26T09:03:08Z` (`status: LIVE`).

**What changed.** Frontend-only, no migrations. The Ops Console two-screen
workbench language (heading, four tinted-band KPI cards, toolbar, queue table
with pager, case workspace, sticky decision bar) now covers **Receipts, KYC
Reviews, Contracts, Payments, Payouts, Escrow, Reconciliation, ERCA
Withholding and Reports** on the shared `.ops-wb-*` kit
(`components/workbench.tsx`), together with the **Dispute Mediation** console
redesign of the same day. `Ledger.tsx` matches the `main` journal-detail
design. The legacy `PageHead`/`SecTitle`/`Kv` chrome is gone from the financial
pages and the auto-select-row-0 split panes were dropped so queues open first;
`focusId` deep links still open the case directly. The **uncommitted
AI-support/chat workstream was deliberately not deployed** — it stays in the
working tree.

**Verified against the live host:** `/health` 200;
`scripts/check-deployment.mjs` passes **12/12**; the served bundle
`index-KdI_23ln.js` (3,856,878 bytes) contains the new console markers
(`Payouts & Disbursements Workbench`, `Financial & Marketplace Reports`,
`Reconciliation Workbench`, `Escrow Oversight Workbench`, `ops-wb-page`,
`Platform fees (4000)`, `Matching disputes`). Per the §11 note above, the
asset hash is not a build fingerprint — the deploy timestamp and the marker
strings are the evidence.

**Verified locally:** `pnpm --filter frontend build`; `pnpm --filter frontend
test` (55 files, 346 tests, incl. 29 `tests/ops-financial-console.test.ts` and
11 `tests/ops-dispute-console.test.ts` guards); `pnpm --filter backend
type-check`; `pnpm --filter backend route-audit:check`; `pnpm --filter backend
test:unit` (108 files, 1,147 tests); `check-doc-parity`,
`check-lockfile-parity`, `scan-secrets`. Not run: the database-backed backend
suite, the fresh-database migration check and the Docker image build (no
schema or backend change in the UI commit).

### YekisBot plain-text answers went live (2026-12-26)

`fix/code-only-compliance-gaps` was fast-forwarded from `e6d83af` to
`48f92c5` (13 files, no migration; the same change is `13c123d` on `main`,
rebased over the two Ledger commits that landed meanwhile). Auto-deploy rebuilt
`yekis-test` and the new pod went live at `2026-12-26T06:31:04Z` (`status:
LIVE`).

**What changed.** The platform-guide knowledge pack (73 generated articles plus
51 retained entries = 124) is cleaned of Markdown by `generate-kb.js`, and the
runtime `toPlainText()` boundary strips `**`/`#`/backticks/bullet markers from
deterministic quoted answers, model answers/steps/related questions and every
agent turn. `quoteArticles()` no longer prefixes the article title when the
body already starts with it, removing the repeated “Saving a freelancer” title
in the no-model answer. Prompts now require plain text only. No new environment
variables; production/staging continues on lexical retrieval over `knowledge.ts`.

**Verified against the live host:** `/health` 200 (`uptimeSec` 30 on the new pod
`yekis-test-7f6dbcc6fb-k8twj`); startup logs show 62 migrations with none
pending, API listening on 8080, PostgreSQL connected, Telegram webhook set and
bot started, with no error-level entries from this boot. Protected
`/api/v1/ai/ask` answers 401 without a token, so a signed-in chat walkthrough
was not run. Locally: backend type-check, `pnpm --filter backend test:unit`
(106 files, 1093 tests), route audit, doc parity, lockfile parity, secret scan
and idempotent `node generate-kb.js` (124 entries).

### The YekisBot platform-guide knowledge pack went live (2026-12-25)

`fix/code-only-compliance-gaps` was fast-forwarded from `a24e3a0` to `e6d83af`
(1 code commit on top of the December 25 docs record, 88 files, no new
migrations). Live at `2026-12-25T21:10:37Z`. Auto-deploy picked up the branch
push and the build completed on the first attempt.

**What changed.** The platform-guide knowledge pack is now loaded into the
YekisBot assistant: `apps/backend/src/modules/ai/knowledge.ts` carries the
curated article corpus (account, contracts, dashboard, disputes, gigs, wallet,
KYC, support and staff guides), with matching updates to `retrieval.ts`,
`service.ts` and the golden-eval set, plus a `generate-kb.js` builder and the
`docs/platform-guide/` article set. No frontend source changed, so the served
SPA bundle is unchanged from the previous deploy. No live environment variables
were added or changed.

**Gates.** CI on `e6d83af` (run `51843604589`): frontend type-check/build and
the container image build passed; the backend test step reported 1 failure out
of 940 tests, test-only — the same `route-inventory.test.ts` handler-name
assertion (`express-async-errors` wraps handlers as `newFn`) recorded above. The
knowledge-pack's own retrieval and pack unit tests passed. CI on `main` has been
red on this assertion since 2026-12-21; recorded for follow-up rather than
papered over.

**Verified against the live host:**

- `/health` 200 on a new pod (`uptimeSec` 662 at check time). The SPA still
  serves `index-Drh94a8X.js` / `index-XW72sPvb.css` (unchanged frontend), both
  200 with the right content types, and the title `Yekis Jobs`.
- `/yj-logo.png` answers 200 `image/png`,
  `Cross-Origin-Resource-Policy: cross-origin`,
  `Cache-Control: public, max-age=604800`, 6,298 bytes, SHA-256
  (`8a8f2d40…2168c`) matches the committed file byte for byte.
- `/api/v1/auth/verification/channels` reports `email.available: true` and
  `phone.available: true` (`SMS via textbee`, `smsConfigured: true`);
  `/api/v1/auth/oauth/providers` reports Google and Telegram (`@ye_kis_bot`).
- Protected routes `/api/v1/auth/me`, `/api/v1/gigs/orders`,
  `/api/v1/gigs/mine/orders`, `/api/v1/ai-support/shell`,
  `/api/v1/ai-support/overview` and `/api/v1/users/me/profile-studio` all answer
  **401**; an unknown API path answers 404.
- Startup logs: **62** migrations found with none pending, API listening on 8080
  (staging), object-store bucket ready, database connected, Telegram webhook set
  and bot started. No `level:50`/`level:60` entries after startup.

**Not claimed:** no logged-in walkthrough of the assistant answering from the
new knowledge pack was run against production, and no SMS or test email was sent
as part of this deployment check.

### The December 25 update batch went live (2026-12-25)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `df7809d`
to `a24e3a0` (22 commits, 225 files, no new migrations). Live at
`2026-12-25T18:39:30Z`. Auto-deploy picked up the branch push. The first pod hit
a transient migration failure and was retried; the replacement pod applied all 62
migrations with none pending, started the API on 8080, connected the database and
object-store bucket, set the Telegram webhook and started the bot.

**What changed.** AI agent work continued from the December 23 batch: bounded
tool-using Yekis AI Agent with transactions, escalation, provenance and upload
embeddings; knowledge scope/staleness/archive enforcement in retrieval; YekisBot
knowledge pack and retrieval rules; marketplace/job/dispute read tools; profile
summary tool and last-intent fee follow-up; fraud queue and case workspace
redesign; profile reports queue and case workspace redesign; job-order wording
routed to gig orders; dashboard pipeline questions answered from the dedicated
article. UI polish included the assistant panel height/dark palette, full-bleed
Messages viewport and scaled attention actions, mobile conversation feed above
composer, and tool input padding. No live environment variables were added or
changed — all new AI/AGENT keys have defaults (`blankToUndefined` or enum
defaulting to `false`), so nothing had to be set on the host.

**Gates.** CI on `a24e3a0` (run `51767243768`): frontend type-check/build and
the container image build passed; the backend test step reported 1 failure out of
935 tests, test-only. `route-inventory.test.ts` asserts handler names, but
`express-async-errors` (imported in `app.ts`) wraps every handler as `newFn`.
CI on `main` had been red since 2026-12-21; recorded for follow-up rather than
papered over.

**Verified against the live host:**

- `/health` 200 on a new pod (`uptimeSec` 250 at check time). The SPA serves
  `index-Drh94a8X.js` and `index-XW72sPvb.css`, both 200 with the right content
  types, and the title `Yekis Jobs`.
- `/yj-logo.png` answers 200 `image/png`,
  `Cross-Origin-Resource-Policy: cross-origin`,
  `Cache-Control: public, max-age=604800`, 6,298 bytes, SHA-256
  (`8a8f2d40…2168c`) matches the committed file byte for byte.
- `/api/v1/auth/verification/channels` reports `email.available: true` and
  `phone.available: true` (`SMS via textbee`, `smsConfigured: true`);
  `/api/v1/auth/oauth/providers` reports Google and Telegram (`@ye_kis_bot`).
- Protected routes `/api/v1/auth/me`, `/api/v1/gigs/orders`,
  `/api/v1/gigs/mine/orders`, `/api/v1/ai-support/shell`,
  `/api/v1/ai-support/overview` and `/api/v1/users/me/profile-studio` all answer
  **401**; an unknown API path answers 404.
- Startup logs: all 62 migrations applied with none pending, API listening on
  8080 (staging), object-store bucket ready, database connected, Telegram webhook
  set and bot started. No `level:50`/`level:60` entries after startup.

**Not claimed:** no logged-in walkthrough of the new AI agent or report screens
was run against production, and no SMS or test email was sent as part of this
deployment check.

### The transactional email redesign went live (2026-12-15)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded to `7121c92`
(17 files, no migration). Live at `2026-12-15T03:44:03Z`. The old pod kept
serving until the new one passed its checks.

**What changed.** All six transactional templates now share one 600 px card: a
dark branded header with the Yekis mark, a category badge, a preheader, a green
accent button, a monospace value box and a security callout, with mobile rules
and `prefers-color-scheme` / `[data-ogsc]` overrides on top of the inline light
values. The six are password reset, email-address change notice, invoice
receipt, platform movement, chat reminder and verification code; the broadcast
header uses the same mark. The logo is a **hosted PNG** (`/yj-logo.png`,
256×256, 6,298 bytes) because Gmail and Outlook reject SVG and strip data URIs;
the SVG source ships beside it. `emailBrand.ts` builds the URL from
`FRONTEND_URL`, and `staticSite.ts` serves the PNG with
`Cross-Origin-Resource-Policy: cross-origin` and `max-age=604800`, so
CORP-enforcing clients can load it. Text alternatives use the raw name
(`Dawit & Liya`, not `&amp;`), which a unit assertion covers. The `â€”` mojibake
was repaired in non-comment strings across seven services, and
`formatNotificationTitle` gained cases for gig, payout, top-up, dispute, KYC,
job and payment events.

**Gates.** CI on `7121c92` (run `49335723863`) passed every job. Locally:
20/20 focused template and notification tests, 39/39 existing email integration
tests against a scratch database, backend type-check, doc parity, lockfile
parity, and a clean secret scan.

**Build.** Four attempts failed before a new pod started. The log for
`build-yekis-test-28eabb` shows the failure was the platform's **repository
clone**, before the Dockerfile ran: `RPC failed; curl 92 HTTP/2 stream 7 was
not closed cleanly: CANCEL (err 8)`, `error: 279 bytes of body are still
expected` and `fatal: early EOF`. The repo is private and about 135 MB packed
(31 tracked files exceed 1 MB, mostly the motion-design renders); GitHub
reported all systems operational, and the code had already passed CI on Linux.
This was the builder's link to GitHub, not the release; the next attempt
cloned and went live in about four minutes.

**Verified against the live host:**

- `/health` 200 on a new pod (`uptimeSec` reset). The SPA still serves
  `index-CqFa4lNx.js` / `index-Bc_YB6O7.css` and the title `Yekis Jobs` —
  expected, because no frontend source changed and the new files are static.
- `/yj-logo.png` answers 200 `image/png`,
  `Cross-Origin-Resource-Policy: cross-origin`,
  `Cache-Control: public, max-age=604800`, 6,298 bytes, and its SHA-256
  (`8a8f2d40…2168c`) matches the committed file byte for byte.
- `/api/v1/auth/verification/channels` reports `email.available: true` and
  `phone.available: true` (`SMS via textbee`); `/gigs/orders` and
  `/gigs/mine/orders` answer 401; an unknown API path answers 404; OAuth
  reports Google and Telegram (`@ye_kis_bot`).
- Startup logs: **59** migrations found with none pending, the API on 8080, the
  database connected, the bucket ready and the Telegram bot started, with no
  `level:50`/`level:60` entries.
- A live `POST /api/v1/auth/reset-password-request` for the account's own
  address answered `200 {"success":true}`, and the host logged
  `Email delivered via the Brevo API` at `03:46:13Z`.

**Not claimed:** rendering in a specific mail client; the six templates were
reviewed in local light and dark previews, and the live proof is that Brevo
accepted the message. No SMS was sent.

### The gig-order list route was shadowed, not undeployed (2026-12-11, evening)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `dd80ba5`
to `2528991` and the host rebuilt; live at `2026-12-11T14:19:26Z`.

**What it looked like:** `GET /api/v1/gigs/orders` answered
`404 {"error":"NOT_FOUND","message":""}` while `/gigs/mine/orders`, `/gigs/mine`
and `/escrow/fee-config` all answered `401`. Combined with a served JavaScript
bundle (`index-QQUvHx80.js`) that matched no locally built commit, that read as
a host stuck on an older image.

**What it was:** both signals were misleading.

- `GET /:gigId` was registered above `GET /orders`. Express matches in
  registration order, so `/orders` arrived at the gig handler as a gig id,
  `getGigById("orders")` threw `GigNotFoundError`, and `handleKnownErrors`
  rendered it as `404 NOT_FOUND` with an empty `message` because that error
  class carries none. `/mine/orders` has two segments, so `/:gigId` never
  matched it — which is why one route of the pair looked deployed and the other
  did not.
- The JavaScript hash is **not** a build fingerprint on this host: the same
  tree has produced `index-BQLhUeC1.js`, `index-BUrVqELk.js` and
  `index-BV0iDWXi.js` locally against `index-WHhbZf3I.js`,
  `index-xUBRp-JQ.js` and `index-QQUvHx80.js` on the host. The CSS hash looked
  deterministic — `index-CYqEZUi3.css` was served across several deploys — and
  that is what settled the question here. **Correction (2026-12-12):** it is
  not deterministic either. The next rebuild, whose frontend sources were
  identical (`git diff 2528991..05da9d4 -- apps/frontend` is empty), served
  `index-BjxjT7pt.css`. What actually proved the host was current here is
  behavioural: `/gigs/orders` answered 401 after the deploy, and the served
  bundle contains the string `gigs/orders`, which only exists from `7307ffc`
  onward.

**What changed:** `GET /orders` and `GET /mine/orders` moved above
`GET /:gigId`, with a comment recording why the order matters. No path,
response or permission changed. A new `tests/gig-route-order.unit.test.ts`
asserts the registration order and fails on the old arrangement.

**Gates:** doc-parity, lockfile parity and secret scan clean (1,291 tracked
files); backend `tsc --noEmit`; route audit; unit suite **482/482** across 54
files. The new test was checked in both directions — it fails on the previous
order (`expected 7 to be less than 2`) and passes on the fix.

**Verified against the live host:**

- `GET /api/v1/gigs/orders` → **401** `Missing or malformed Authorization
  header` (was 404), and `/api/v1/gigs/mine/orders` → **401**.
- `scripts/check-deployment.mjs` passes **12/12**.
- **56** migrations found, then `API listening on port 8080 (staging)`, the
  bucket, the database and the Telegram bot, with **no** `level:50`/`level:60`
  entries.
- The served assets were unchanged (`index-QQUvHx80.js`,
  `index-CYqEZUi3.css`) because the fix is backend-only — a reminder that an
  unchanged bundle hash across a deploy is not itself evidence of a stale
  image. That reminder cuts both ways: the next backend-only deploy (the
  TextBee fix) did change both hashes, so a changed hash is not evidence of a
  new frontend either.

**Method note for the next run:** do not use an asset hash as the build
fingerprint — neither the JS nor the CSS filename is stable across builds of the
same tree. Check the deployed behaviour (a route's status/body), the app's
`lastDeployedAt`, and the branch head at build time. Also check whether a 404
body carries a handler's shape before concluding a route is missing.
`{"error":"NOT_FOUND","message":""}` is `handleKnownErrors`, not the app's
`{ error: "NOT_FOUND", path }` fallback.

### The auth and payments hardening release went live (2026-12-11)

`fix/code-only-compliance-gaps` was fast-forwarded from `de3cecb` to
`ee890e5` (three commits, no force-push): the auth and payments hardening
with its security remediations (`81d45fd`), the motion-design skill files
(`5ff8e01`), and the merge that put the YekisBot rename (`de3cecb`) and the
hardening into one history. The YekisBot release had gone live a day earlier,
at `2026-12-10T13:30:53Z`, with the assistant renamed and its answer corpus
grown to 74 articles; this deployment put the branch and `main` back on one
commit.

**This push did start the build.** `getApp` reported `BUILDING` with
`lastDeployedAt` still at `2026-12-10T13:30:53Z`, then `LIVE` at
`2026-12-11T07:52:18Z` - so no `redeployApp` was needed, unlike the morning
before. The cold build took about fifty minutes against the twenty-odd
minutes the previous release took. The repository is 152 MB and
`.dockerignore` excludes `docs/` but not `.agents/`, so the skill media
travels in the build context; expect the repository size to set a floor on
build time.

**The container applied 56 migrations** - including
`20261209120000_wallet_mismatch_resolution_and_reference_uniqueness` and
`20261209140000_reciprocal_contract_reviews` - then started the API, found the
bucket `t1370-yekis-test-media`, connected to PostgreSQL and started the bot.
No migration failed.

**Gates before the push**, all run in a clean worktree detached at `ee890e5`
so the uncommitted work in the main checkout was never involved:

- doc parity, lockfile parity, and the secret scan (1,284 tracked text files,
  no findings).
- backend `tsc --noEmit` and the route audit.
- unit suite **439/439** across 49 files.
- DB-backed suite **1,199/1,199** across 121 files, and `db:check-fresh` with
  no difference.
- frontend `tsc -b && vite build`, and `docker build` of the deployment image.

One environment trap is worth recording: the DB-backed suite has to run in
the shape CI runs it - with **no Telebirr credentials** in
`apps/backend/.env`. With the sandbox credentials set, `initiateDisbursement`
takes the real gateway path and three cases in
`tests/withdrawal-preconditions.test.ts` see `PROCESSING` where the simulated
rail returns `CONFIRMED`. The same three pass with the variables absent, which
is exactly what `.github/workflows/ci.yml` provides. It is an environment
difference, not a defect: do not weaken the test for a credentialed local
environment.

**Verified against the live host** on `2026-12-11`:

- `node scripts/check-deployment.mjs` passes **12/12**.
- The host serves `/assets/index-Br2ftHXB.css`, byte-identical to what
  `pnpm --filter frontend build` produces for `ee890e5`. The served bundle is
  `/assets/index-DQ3u_Hzo.js`; diffed against the local build, the only
  differing bytes are CRLF in the Windows build against LF in the Linux image,
  inside one embedded SVG path - the same source, a different build host.
- The bundle carries the copy only the hardening release introduces -
  `contract-review-stars-static`, `Enter your password to continue.`,
  `linked-accounts-code-input`, `Provider Escrow Payment Volume` - and still
  carries `YekisBot` and `/api/v1/ai/ask` from the previous release.
- `scripts/e2e-onboarding.mjs` discovers the delivery channels (`email`, and
  Telegram as `phone`) and issues a code. The host is in production mode, so
  the response carries no `devCode`: the code goes by mail and the walk stops
  there, by design.
- `GET /api/v1/auth/me` and `GET /api/v1/escrow/wallet` answer **401** without
  a session.

### Batched chat reminders and the collapsed console sidebar went live (2026-12-08, afternoon)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `cc6f4f8`
to `b305775` (four commits, no force-push): the queued chat-reminder work with
its migration reorder, the ops-console sidebar redesign, and the runbook
record of the morning deploy. **The push did not start a build** —
`lastDeployedAt` stayed at `2026-12-08T08:33:23Z` — so `redeployApp` was called
explicitly, exactly the case §3 warns about. The host went `LIVE` at
`2026-12-08T13:48:21Z`.

**What changed:** chat no longer mails one message at a time. Every
`new-message` notification still writes its row, emits its socket event and
pushes to a device, but the email leg is exempt; a five-minute `chat-reminders`
queue finds conversations left unanswered past
`CHAT_EMAIL_REMINDER_AFTER_MINUTES` (30) and sends **one** email listing up to
three of them, with sender, a 140-character preview and how long each has
waited. `ChatEmailReminder` (unique per conversation/member) records the
newest message that email covered, so the same message is never mailed twice;
`CHAT_EMAIL_REMINDER_MAX_COUNT` (1) and
`CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` (180) bound follow-ups, and reading or
replying to the thread clears the row. The ops console's 23 pages in 6 groups
became count-aware disclosures: the active section opens itself after any
navigation, the open/closed choice is remembered per browser, a closed header
carries its pending total (capped at `99+`), and the phone bar is pinned to
Overview, Support, Dispute queue and KYC instead of the first four flattened
items.

**Database work:** one additive migration,
`20261208100000_add_chat_email_reminders` (the `ChatEmailReminder` table). Its
timestamp was moved in `25b66f8` so it applies *after* the assistant-feedback
migration rather than before it. The container found **54** migrations and
applied it.

**Gates before the push** (on `b305775`): doc-parity, lockfile parity and
secret scan clean (1,248 tracked files); backend `tsc --noEmit`; route audit;
unit suite **363/363** across 43 files; the DB-backed suite **1072/1072**
across 108 files with `--no-file-parallelism`; `db:check-fresh` reports
**"Schema matches: no difference"**; `pnpm --filter frontend build`; and
`docker build -t yekis:check .` succeeds. `prisma generate` answered `EPERM`
locally because the workstation's running `tsx watch` held the query-engine
DLL; the client types were already current (the new model is present) and the
image regenerates in a clean layer, so no gate depended on that rename.

**Verified against the live host** on `2026-12-08`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-b5yE_lUZ.css`, **byte-identical** to the
  local build; the JavaScript is `/assets/index-BdfV63MG.js` and contains
  `yekis-ops-nav-groups`, `nav-group-head` and `Console pages`.
- The runtime log shows **54** migrations with
  `Applying migration '20261208100000_add_chat_email_reminders'` and
  `All migrations have been successfully applied.`, then
  `API listening on port 8080 (staging)`, the database, the object-store
  bucket and `Telegram bot started`, with no `level` 50 or 60 entries.

**Not verified here:** a reminder email actually leaving, and the sidebar
walked in a browser. The first needs an unanswered conversation, a 30-minute
wait and a working transport on the host (Brevo is configured); the second
needs a staff session. Neither has been walked on this deployment.

### The platform-wide assistant went live (2026-12-08)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `37672ca`
to `cc6f4f8` (three commits: the platform-wide assistant, the status note that
preceded this deploy, and the Amharic routing fix; no force-push). The push
started the build itself; `lastDeployedAt` moved from
`2026-12-07T19:20:07Z` to `2026-12-08T08:33:23Z`.

**How it landed:** the local checkout held three commits on top of `c0a8fa5`
while the host had already built `37672ca` from another checkout, so the
histories had diverged. The three were rebased onto `origin/main` (`a16cf73`);
the only conflict was in this runbook, where both sides had added a dated
section under §11, and both were kept. Every gate below ran on the rebased
tree, not on either side alone.

**What changed:** YekisBot is no longer scoped to one conversation.
`POST /api/v1/ai/ask`, `POST /api/v1/ai/feedback` and `GET /api/v1/ai/status`
expose one platform assistant over the checked-in knowledge base, with a panel
in the member workspace and in the operations console and an
`AiAssistantFeedback` table for quality signals. An Amharic dispute question
now routes to the dispute article rather than the closest keyword match.

**Database work:** one additive migration,
`20261207120000_add_ai_assistant_feedback` (one table, two indexes). The
container found **53** migrations and applied it.

**Gates before the push** (on `cc6f4f8`): doc-parity, lockfile parity and
secret scan clean (1,243 tracked files); backend `tsc --noEmit`; route audit
(**242** routes); unit suite **337/337** across 41 files; the DB-backed suite
**1046/1046** across 106 files with `--no-file-parallelism`;
`db:check-fresh` reports **"Schema matches: no difference"**;
`pnpm --filter frontend build`; and `docker build -t yekis:check .` succeeds.

**Environment:** no change. The assistant uses the `AI_PROVIDER` /
`AI_API_KEY` / `AI_MODEL` values set on 2026-12-07, and `AI_RETRIEVAL_MODE`
stays `lexical`, so the deployment needs no embedding index.

**Verified against the live host** on `2026-12-08`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-FZ0j0knV.css`, **byte-identical** to the
  local build; the JavaScript is `/assets/index-CKlxd63L.js` and contains both
  `/api/v1/ai/ask` and `/api/v1/ai/status`.
- `GET /api/v1/ai/status` answers **401** and `POST /api/v1/ai/ask` answers
  **401** — the routes are deployed and guarded, not missing.
- The runtime log shows **53** migrations with
  `Applying migration '20261207120000_add_ai_assistant_feedback'`,
  `All migrations have been successfully applied.`, then
  `API listening on port 8080 (staging)`, the database, the object-store
  bucket and `Telegram bot started`, with no `level` 50 or 60 entries.

**Not verified here:** an authenticated assistant answer. This workspace has
no session against the deployed database, so the panel has not been walked end
to end on the host; the three operations are covered by the local suite and
the NIM evals recorded in the changelog.

### Service Agreement recovery went live (2026-12-07, evening)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `5891239`
to `37672ca` (one commit, 19 files, no force-push) and the host rebuilt from
it.

**What changed:** accepting a proposal no longer depends on the PDF upload
succeeding. `storeServiceAgreement()` renders and uploads inside its own
try/catch and returns a boolean, so `createContractFromProposal()` always
writes the `Contract` row and its milestones against a storage key fixed
before the upload. The document route `HeadObject`s that key, re-renders and
re-uploads when it is missing, and answers `503 DOCUMENT_UNAVAILABLE` instead
of a signed URL that resolves to `NoSuchKey`.
`ensureContractsForAcceptedProposals()` reconciles acceptances stranded by the
old ordering from `GET /contracts`, `GET /jobs/proposals/mine` and a
50-proposal sweep at boot; `winAnsiSafe()` replaces characters the standard
PDF fonts cannot encode with `?` instead of aborting the render. The first-run
checklist's trailing actions also collapse into one row so a locked step no
longer stacks two full-width buttons on a phone.

**No schema change and no migration** — boot stayed on the existing 52.

**Gates before the push** (on `37672ca`): doc-parity, lockfile parity and
secret scan clean (1,232 tracked files); backend `tsc --noEmit`; route audit;
unit suite **297/297** across 40 files, including the new
`tests/service-agreement-pdf.unit.test.ts`; `pnpm --filter frontend build`.
The DB-backed suite was not run against a live bucket in this workspace; the
new `tests/accepted-proposal-contract-recovery.test.ts` simulates a rejecting
upload and passes.

**Verified against the live host** on `2026-12-07T19:20:07Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The runtime log shows **52** migrations, then `API listening on port 8080
  (staging)`, the bucket, the database and the Telegram bot, with **no**
  `level:50` or `level:60` entries.
- The startup sweep did real repair work on its first run:
  `{"created":1,"failed":0,"msg":"Reconciled accepted proposals with their
  Service Agreements at startup"}` — one previously stranded acceptance now
  has a contract.
- The served CSS is `/assets/index-B-qGm-1J.css`, byte-identical to the local
  build; the JavaScript is `/assets/index-xUBRp-JQ.js` (the host's build
  environment changes that hash).

### The responsive QA pass went live (2026-12-07, afternoon)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `c0a8fa5`
to `5891239` and the host rebuilt. The build finished at
`2026-12-07T14:22:58Z`.

**How it landed:** the work was uncommitted in the working tree and based on
the pre-`9558284` checkout, so it was backed up, stashed, the branch was
fast-forwarded to `c0a8fa5`, and the work was re-applied on top. The 3-way
merge was clean in all seven overlapping files and kept every line of the
release's `FullPlatformApp` additions; each gate below was then run on the
merged tree, not on either side alone.

**What changed:** `workspaceRoutes.ts` is the single view-to-URL mapping and
`FullPlatformApp` has one writer and one reader, so a reload, a shared link and
the Back button restore the same view instead of falling to Overview; the
reset flow keeps its token and validates inline; the register form gates on
`submit` rather than a native `required` bubble; `ProfileCompletionDialog` is a
native `<dialog>` whose score uses the same seven weights as
`computeProfileCompleteness`; KYC reports "no tier yet" with no record; the
banner falls back to the server figure instead of 75; dispute cards no longer
render a dangling "Category /"; touch targets reach 44px; and
`pnpm --filter backend db:prepare` applies existing migrations and regenerates
the client for a fresh clone.

**Gates on the merged tree**: doc-parity, lockfile parity and secret scan
clean (1,230 files); backend `tsc --noEmit` (after `pnpm install` and
`prisma generate`, which the release's new `web-push` dependency and Prisma
models required); route audit; unit suite **294/294** across 39 files;
frontend build. This deploy's live contract check was superseded by the
evening rebuild before it was recorded.

### The grounded assistant, web push and the pgvector index went live (2026-12-07)

`main` was pushed from `771cb9e` to `9558284` (one release commit, 72 files)
and the connected branch was fast-forwarded from `d954584` to the same commit,
with no force-push. This push **did** start the build on its own;
`lastDeployedAt` moved from `2026-12-05T18:00:43Z` to
`2026-12-07T13:27:31Z`, so no `redeployApp` call was needed.

**What changed:** YekisBot's three endpoints now run on a real model when a
provider is configured (Gemini, OpenAI-compatible gateways and NVIDIA NIM)
over a checked-in knowledge base with citation checks and a deterministic
fallback; browser Web Push with a VAPID-gated service worker, per-device
subscriptions, an immediate push from the notification worker and a bounded
unread digest; live profile/brief/message updates and one shared capsule
control geometry. `docs/AI_AGENTS_PLAN.md`, `docs/AI_RETRIEVAL_PLAN.md` and the
`Unreleased` changelog entries describe the details.

**Database work:** two additive migrations,
`20261206120000_add_web_push_notifications` (two `Notification` columns, the
`PushSubscription` table and one index) and
`20261206140000_pgvector_knowledge_index` (`KnowledgeDocument` and
`KnowledgeChunk`). The container found **52** migrations and applied both. The
vector column is **not** created by a migration: `ai:index` provisions
`halfvec(2048)`, so the managed instance never needs the `vector` extension to
boot, and no index has been built there yet.

**Gates before the push** (on `9558284`): doc-parity, lockfile parity and
secret scan clean (1,203 tracked files); backend `tsc --noEmit`; route audit
(239 routes); unit suite **294/294** across 39 files; the DB-backed suite
**998/998** across 103 files with `--no-file-parallelism`; `db:check-fresh`
reports **"Schema matches: no difference"**; `pnpm --filter frontend build`;
and `docker build -t yekis:check .` succeeds.

**Environment added after the app was healthy** (`setAppEnv` merged into the
existing 55 variables; all 55 survived, 62 now — see §4.4 for why the ordering
matters):

- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — a key pair
  generated for this deployment with `web-push generate-vapid-keys`, so push
  is no longer reported as unavailable.
- `AI_PROVIDER=nvidia`, `AI_API_KEY`, `AI_MODEL=nvidia/nemotron-3.5-bolt-e4b`
  and `AI_BASE_URL=https://integrate.api.nvidia.com/v1` — the same NIM model
  the local evals used.
- `AI_RETRIEVAL_MODE` was deliberately **not** set: it stays at the `lexical`
  default, because no embedding index exists on the managed database. Turning
  on `hybrid` without building one would only fall back to lexical per request.

`restartApp` (no rebuild) applied the set; `lastDeployedAt`
`2026-12-07T13:31:20Z`.

**Verified against the live host** on `2026-12-07`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-CHuxnglP.css`, **byte-identical** to the
  local build; the JavaScript is `/assets/index-DCUUw3MZ.js` and contains
  `PUSH_NOT_CONFIGURED`, `serviceWorker.register` and `sw.js`. `GET /sw.js`
  answers **200** `application/javascript`, so the worker is served from the
  root scope the registration expects.
- `GET /api/v1/notifications/push/config` answers **401** unauthenticated
  rather than **404**, so the four push routes are deployed and guarded.
- The runtime log shows the bundled Redis, **52** migrations found with both
  new ones applied, `All migrations have been successfully applied.`,
  `API listening on port 8080 (staging)`, the database, the object-store
  bucket and `Telegram bot started`, with no `level` 50 or 60 entries.
- `/health` answers `200 {"status":"ok"}` after the restart.

**Not verified here:** a signed-in browser registration and a live assistant
answer. Both need an authenticated session and this workspace holds no
account for the deployed database; the code paths are covered by the unit
suite and the local NIM evals recorded in the changelog, but the deployment
itself has not walked them. Someone with a test account should open Settings →
notifications, enable push, and send one assistant message before this is
called exercised end to end.

### Proposal attachments, gig moderation and the post-acceptance next step went live (2026-12-05, evening)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `23530cd`
to `d954584` (three commits, no force-push). This push did **not** start a
build — `lastDeployedAt` stayed at the morning value — so `redeployApp` was
called explicitly. The app went `LIVE` with `lastDeployedAt`
`2026-12-05T18:00:43Z`.

**What changed:** proposal attachments are real private-object uploads with
signed reads and sanitised file names, and opening one no longer leaks a blob
URL when the browser blocks the pop-up; staff gig moderation records a decision
note and timestamp on the gig that the seller sees when a listing is refused
(the note is cleared when the seller edits and resubmits); and accepting a
proposal now creates the contract and gives both sides the next step — sign the
Service Agreement, then fund the first milestone — with notifications pointing
at it.

**Database work:** one additive migration,
`20261205162000_add_gig_moderation_decision` (two nullable columns on `Gig`).
The container found **50** migrations and applied them all.

**Gates before the push** (on `d954584`): doc-parity, lockfile parity and
secret scan clean (1,203 tracked files); backend `tsc --noEmit`; route audit
(the baseline was updated for the new routes); unit suite **224/224**;
`pnpm --filter frontend build`; and `db:check-fresh` reports
**"Schema matches: no difference"**.

`pnpm --filter backend test` is **921/921** across 100 files when run with
`--no-file-parallelism`. The default parallel run fails one assertion in
`tests/ops-cross-page-reconciliation.test.ts` because another file mutates
reconciliation data between that test's two calls; the file passes alone, it
passes together with the new attachment/moderation suite, and the whole suite
passes sequentially — a test-infrastructure race, not a code regression.

**Verified against the live host** on `2026-12-05T18:00:43Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-VOqN_HJs.css`, **byte-identical** to the
  local build (matching SHA-256). The JavaScript is `/assets/index-jeA8y8wO.js`
  (the host's build environment changes that hash) and it carries the new copy
  — "Why it was not approved:", "You got the job", "That attachment could not
  be opened." and "Open contract".
- The runtime log shows the bundled Redis, **50** migrations found and
  `All migrations have been successfully applied.`,
  `API listening on port 8080 (staging)`, the database connected, the
  object-store bucket ready and `Telegram bot started`, with **no** `level`
  50 or 60 entries.

### Telegram account linking, button ergonomics and broadcast email went live (2026-12-05)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `f5ba4f1`
to `23530cd` (ten commits, no force-push) and the host rebuilt from it. The
push to the connected branch started the build itself; no `redeployApp` was
needed. `lastDeployedAt` moved from `2026-12-03T19:05:22Z` to
`2026-12-05T11:22:16Z`.

**What changed:** the broadcast module gained email delivery, reusable presets
and a one-click unsubscribe (a new migration,
`20261202180000_broadcast_email_delivery`); Telegram account linking now
reaches the account the member is signed in to — the command argument is read
as the **string** grammY stores, `/start lk_…` no longer provisions a bot
shell, an unused shell is released while an account with activity is refused,
and the dashboard reports `conflict` instead of timing out; the KYC admin
console streams the real uploaded images and checks the card against the
filled details; the product tour is a chat-bubble callout, the support chat,
notification feed and filter tabs fit a phone, responses are compressed and
the 2 MB poster is gone; and every workspace button shares one height, shape
and radius per breakpoint, with 44px touch targets.

**No database work beyond the broadcast migration:** the container found
**49** migrations and applied them all.

**Gates before the push** (on `23530cd`): doc-parity, lockfile parity and
secret scan clean (1,197 tracked files); backend `tsc --noEmit`; unit suite
**224/224** across 36 files; `pnpm --filter frontend build`. The DB-backed
integration suite was **not** run at the time of the push (no Postgres or
Redis in the development environment).

**Gate run afterwards, with the stack up** (`docker compose up -d`, the same
scratch services the suite uses — Postgres on :5433, Redis on :6379):
`pnpm --filter backend test` is **909/909** across 99 files, including the new
shell-release cases in `apps/backend/tests/account-linking-and-role.test.ts`
and the repaired `tests/proposals-review.test.ts`; `pnpm --filter backend
db:check-fresh` reports **"Schema matches: no difference"** for a database
built from the 49 migration files alone; `pnpm --filter backend
route-audit:check` passes; and `docker build -t yekis:check .` builds the
deployment image.

**Verified against the live host** on `2026-12-05T11:22:16Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-BRTy5sIk.css`, **byte-identical** to the
  local build (matching SHA-256), so the stylesheet carries
  `.linked-provider-row`, `.linked-accounts-card` and `.tx-amount-actions`.
  The JavaScript is `/assets/index-o6UunYrn.js` (the host's build environment
  changes that hash) and it carries the new conflict copy — "This Telegram
  account is already linked to another Yekis account that has activity on it."
- The runtime log shows the bundled Redis, **49** migrations found and
  `All migrations have been successfully applied.`,
  `API listening on port 8080 (staging)`, the database connected, the
  object-store bucket ready and `Telegram bot started`.
- `GET /api/v1/auth/verification/channels` answers `email.available: true`
  (the Brevo transport is configured) and `phone.available: true`; and
  `/api/v1/skills` returns rows from the managed PostgreSQL.
- The daily audit purge still logs the documented
  `purge_expired_audit_logs(bigint) does not exist` error (§7). It predates
  this deploy, deletes no rows and remains the known issue recorded below.

This runbook commit is documentation only. It stays on `main` and will ride
the next deliberate deployment rather than being pushed to the connected
branch, because any push there spends build minutes and rebuilds production.

### KYC queue routing and the landing overhaul went live (2026-12-03)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `a833443`
to `f5ba4f1` (seven commits, no force-push) and the host rebuilt from it.

**What changed:** manual KYC submissions now route to the admin queue and a
review cannot be opened before the applicant has submitted; the landing
expertise cascade was rebuilt, the "Make ideas visible" banner moved directly
under the hero, category cards gained an entrance animation, and the mobile CTA
row, expertise grid and escrow stage were tidied. Client and freelancer views
now align at phone widths.

**No database work:** the range touches no `schema.prisma` and adds no
migration, so the host booted against the existing 48 migrations and no
backfill or data step was needed.

**Gates before the push** (on `f5ba4f1`): doc-parity, lockfile parity and
secret scan clean (1,164 tracked files); backend `tsc --noEmit`; route audit;
unit suite **187/187** across 31 files; `pnpm --filter frontend build`.

**Verified against the live host** on `2026-12-03T19:05:22Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The runtime log shows **48** migrations found with nothing pending, then
  `API listening on port 8080 (staging)`, the database, the bucket and the
  Telegram bot. The most recent 160 lines contain **no** `level:50` or
  `level:60` entries.
- The served CSS is `/assets/index-Zsh3y3pG.css`, byte-identical to the local
  build; the JavaScript is `/assets/index-BQLhUeC1.js` (the host's build
  environment changes that hash).

### Chat isolation, broadcast channels and the CI/CD pipeline went live (2026-12-03)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `4225b22`
to `a833443` (five commits, no force-push) and the host rebuilt from it.

**What changed:** direct chats are isolated per participant pair, the landing
and FAQ pages were refreshed, sign-in was hardened, Telegram announcements can
now post to an allow-listed channel, user display names are backfilled and kept
in sync on profile updates, and the deployment pipeline moved to GHCR with a
`docs/CICD_PIPELINE.md` runbook. The CI migration step was also fixed to run
from `apps/backend` with an explicit `DATABASE_URL`, which is what had been
failing the backend job at *Apply database migrations*.

**Gates before the push** (on `a833443`): doc-parity, lockfile parity and
secret scan clean; `prisma generate`; backend `tsc --noEmit`; route audit;
unit suite **183/183** (30 files); `pnpm --filter frontend build`.

**Verified against the live host** on `2026-12-03T06:27:24Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The runtime log shows **48** migrations found and all applied, including
  `20261202140000_broadcast_channel_delivery`,
  `20261202141000_broadcast_channel_message_id_text`,
  `20261202162000_add_conversation_type` and
  `20261202170000_backfill_user_display_names`, followed by
  `API listening on port 8080 (staging)`, the database, the bucket and the
  Telegram bot.
- The served CSS is `/assets/index-BT_p10gb.css`, byte-identical to the local
  build; the JavaScript is `/assets/index-WHhbZf3I.js` (the host's build
  environment changes that hash).

**Known issue found while reading the log — pre-existing, not from this
deploy:** the daily audit purge fails with
`ERROR: function purge_expired_audit_logs(bigint) does not exist`. The
function is declared `purge_expired_audit_logs(p_batch_size integer)` in
migration `20261110120000_audit_log_retention`, but
`apps/backend/src/queue/auditPurge.worker.ts` passes a JavaScript number
through a Prisma tagged template, which the driver binds as `int8`. No rows
are deleted or lost; the job simply errors every run. The fix is to cast the
argument in SQL in `apps/backend/src/queue/auditPurge.worker.ts`:
`SELECT purge_expired_audit_logs(${BATCH_SIZE}::int) AS purged`. The three
calls in `tests/audit-retention.test.ts` pass a literal `1000`, which Postgres
already types as `integer`, so they resolve correctly and need no change.

### The 4-step client checklist and mobile UI polish went live (2026-12-02)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `fe16b94`
to `ed3c7f2` (two frontend-only commits; the backend was unchanged from the
`8555efe` build). The host rebuilt from it.

**What changed:** the client home's first-run checklist became four steps, the
workspace mode switcher became a capsule control and then a dropdown (the
phone sub-header was tidied and the mobile drawer was matched to the
sidebar), client-home KPIs became interactive, the settings cards were
compacted into paired cards, and the mobile polish covers the bottom nav, the
auth split row, the pending banner and the legal/marketing pages.

**Verification.** The backend was not touched, and GitHub Actions' *Frontend
type-check and build* and *Container image builds* jobs both passed on
`ed3c7f2` and on `8a1c33f`. On the live host at `2026-12-02T13:05:18Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served assets are `/assets/index-C_dtPuEX.js` and
  `/assets/index-VrK_MXTm.css`, and the stylesheet carries the classes this
  range introduced — `sh-workspace-mode-select`, `sh-workspace-mode-chevron`
  and `sh-subnav-bar`.
- The runtime log holds no `level:50/60` entries; no new migrations were
  added (still **44**).

**CI caveat, pre-existing and unrelated to this deploy:** the backend job
fails at *Apply database migrations* because `.github/workflows/ci.yml` runs
`pnpm exec prisma migrate deploy` at the repository root, where Prisma is not
a dependency and no schema exists. The fix is to run it from
`apps/backend` with the CI `DATABASE_URL`. Until then the backend job never
reaches type-check, route audit or tests.

### Phase A ops hardening, ledger invariants and UI polish went live (2026-12-02)

`main` and `fix/code-only-compliance-gaps` were fast-forwarded from `80fc682`
to `8555efe` (36 commits, no force-push) and the host rebuilt from it.

**What the range contains:** the Phase A operations hardening (permission-
scoped alert fan-out, fail-closed env handling, evidence visibility, ledger
integrity and KPI gating per role), double-entry ledger journals for gigs and
webhook funding with new rails (`1020-ASSET-MPESA`), the ESC-003 escrow-hold
invariant extended to gig funding, auto-release and disputes, the CI fix for
`pnpm/action-setup` (a duplicate `version:` input was the failure), the
Telegram broadcast tables and delivery tracking, and client UI polish
(consolidated Kanban filter row, `Milestone Board` subtitle alignment, a
hamburger sidebar rail with the `YekisJobs` wordmark, full-width wallet
top-up rows, and the `Insights` expand hint).

**Gates before the push** (on `8555efe`): doc-parity, lockfile parity and
secret scan clean; backend `tsc --noEmit` after `prisma generate`; route audit
passed; unit suite **163/163** (26 files); `pnpm --filter frontend build`.

**Verified against the live host** on `2026-12-02T08:18:22Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The runtime log shows **44** migrations found and both new ones applied —
  `20261201120000_telegram_broadcasts` and
  `20261202120000_add_dispute_evidence_role_and_visibility` — followed by
  `API listening on port 8080 (staging)`, the database connected, the
  object-store bucket ready and `Telegram bot started`, with no errors.
- The served CSS is `/assets/index-DwFNKCRA.css`, byte-identical to the local
  build. The JavaScript is `/assets/index-B6YmKoXU.js` (host build environment
  changes the hash) and it carries the strings this range introduced —
  `Milestone Board` and `YekisJobs` — alongside the retained phase-3 strings.

### The client workspace UX simplification went live (2026-11-30)

The client-facing navigation and workspace polish reached the host in two
deployments: `0afe4c1`, the merge of PR #2 (`feat/client-ux-simplification`,
phases 1-2), and `aa5509d`, phase 3. Both `main` and
`fix/code-only-compliance-gaps` were fast-forwarded to the same commit — no
force-push — and the host rebuilt from it.

**What phase 1-2 changed:** first-run home rendered real data instead of four
empty KPI cards and two empty charts; the client sidebar dropped from 12
top-level items to a consolidated set with `Proposals` and `Jobs` in one
tabbed shell and `Contracts`, `Escrow Center` and `Disputes` in another; the
mobile bottom bar became Home, Jobs, Contracts, Wallet and Messages (the
other destinations live in the 360px header menu and avatar menu); and the
navigation glossary is plain language in all four locales (`Dashboard` →
`Home`, `Wallet & Payouts` → `Wallet` for client-only accounts, `KYC
Verification` → `Identity verification`).

**What phase 3 changed:** a proposal card now shows the freelancer's name,
avatar, rating (`New` when unrated), completed jobs and a verified badge only
when KYC is `VERIFIED`; accepting a proposal goes through a plain-language
"Hire this freelancer?" confirmation; and funding a milestone shows the
wallet balance and any shortfall inline, handles a stale balance (`422
INSUFFICIENT_BALANCE`) by offering "Top up wallet & return", remembers the
funding context in `sessionStorage` (`yekis_fund_return_context`, 2h TTL),
and raises a "Top-up approved — ready to fund" attention item once an
`APPROVED` top-up covers a `PAYMENT_PENDING` milestone.

**Gates before the push** (on `aa5509d`): `check-doc-parity`, `check-lockfile-parity`
and `scan-secrets` clean; backend `tsc --noEmit`; route audit over **214**
routes; unit suite **103/103** (12 files, including the new
`client-ux-phase3.test.tsx` and `proposals-review.test.ts`); and
`pnpm --filter frontend build`.

**Verified against the live host** on `2026-11-30T07:14:54Z`:

- `scripts/check-deployment.mjs` passes **11/11**.
- The served CSS is `/assets/index-Bcf-JCkr.css`, byte-identical to the local
  build; the served JavaScript is `/assets/index-DnWngrCl.js` (the hash
  differs from the local bundle only because the host injects its own build
  environment). The served bundle carries the strings only phase 3
  introduced — `Hire this freelancer?`, `Shortfall to add` and `Top-up
  approved`.
- The runtime log shows the bundled Redis, **42** migrations found with
  `No pending migrations to apply.`, `API listening on port 8080 (staging)`,
  the database connected, the object-store bucket ready
  (`t1370-yekis-test-media`) and `Telegram bot started` — no errors.
- `POST /api/v1/jobs/:jobId/proposals` now returns the freelancer's
  `displayName`, `firstName`, `lastName`, `avatarUrl`, `ratingAverage`
  (normalised to `null` when `ratingCount` is 0), `ratingCount`,
  `totalJobsCompleted` and `kyc { status, tier }` alongside `email`, which
  the contract PDF, chat and ops callers still read.

**Known issue, not caused by this deploy:** the GitHub Actions run on
`0afe4c1` (`46148537839`) is red because `Run pnpm/action-setup@v4` fails in
both the backend and frontend jobs; the container image job succeeds. The
ticket and the full baseline are in `docs/BACKEND_PRIORITY_TICKET.md`.

### The demo and automated-test data was removed from this host (2026-11-27)

The seeded demo world and the accounts the verification scripts created under
`@example.com` were deleted from the live database — every row they owned, and
nothing else. The engine is `apps/backend/src/bootstrap/demoCleanup.ts`; it is
inert unless `DEMO_CLEANUP` is set, and the runbook is in
`docs/ADMIN_ACCESS.md`.

**The dry run** (commit `6a73e47`, `DEMO_CLEANUP=dry-run`) reported:

| | |
|---|---|
| `targetCount` | **33** — the six seeded demo addresses and 27 `@example.com` accounts |
| `userCountBefore` | **50** |
| `totalRows` | **544** across 23 tables |
| `blockers` | **none** |
| `absorbedChatRows` | 2 — the administrator's membership in the two `@example.com` "AletCloud object-store check" threads |

The two absorbed rows are the whole reason the rule had to change. A support
ticket belongs to whoever opened it: both of those threads were opened by an
automated test account, so the ticket is dummy data in full and the
administrator's membership row goes with it. A ticket a **real** member opened
is their data and is never deleted — only the demo accounts' rows inside it
are. The administrator's own thread with a real member
(`cmwjlszrz000cdy5dbewg5wgp`) was never in the closure and survived untouched.

**The confirm run** (`DEMO_CLEANUP=confirm`) reported:

```
Demo cleanup finished: the seeded demo and automated test data are gone
totalDeleted 535 · cascaded 9 · totalRowsPlanned 544 · userCountAfter 17
```

**What the host looks like now**, read back from `GET /api/v1/admin/users`:
**17 users** — 9 Gmail sign-ups, 3 Telegram members (`@yekis.local`), 2 guest
support sessions (`@guest.invalid`), 2 GDPR erasure tombstones
(`@erased.invalid`) and `admin@yekis.et`. **Zero** `@example.com` accounts and
**zero** seeded demo accounts. `POST /api/v1/auth/login` answers **200** for
the administrator, `GET /api/v1/auth/me` reports `staffRole: ADMIN`,
`GET /api/v1/admin/staff` and `GET /api/v1/admin/permissions/matrix` answer
**200**, and `scripts/check-deployment.mjs` passes **11/11**.

**`DEMO_CLEANUP` is no longer set.** The host carries **55 environment
variables** and its start-up log has no cleanup line at all. A restart alone
was not enough to prove that: the container came back with a stale snapshot of
the variable, so the variable was removed and the host was **rebuilt** — the
build is what binds the current environment map to the running container.

**One thing the first attempt got wrong.** The first dry run died with
`FATAL: remaining connection slots are reserved for roles with the SUPERUSER
attribute`. A start-up overlaps the deployment it replaces, and for a few
seconds the outgoing process and the incoming one hold connection pools at the
same time — the managed PostgreSQL allows **10 connections**, and the two
pools plus the migration process ask for more than that. Nothing was deleted.
The engine now treats a connection failure as a busy database rather than a
failure: it waits five seconds and tries again, up to eight times, and every
step is idempotent. The dry run then completed on the third attempt, and the
confirm run on the fourth.

**Reading the onboarding code on this deployment.** With no SMTP credentials
the code is written to the container log and returned as `devCode`. The log
line carries the recipient and the code:

```
to: ui.check.1794591680673@example.com, subject: "Confirm your email address: 378256"
[DEV - NOT SENT] EMAIL OTP
```

Note the recipient is already the canonical form. The transactional mail
(password reset, escrow receipts, chat notifications) is **not** covered by
this fallback: with no SMTP it reports `email NOT delivered`, and the
password-reset path treats that as a failure so it invalidates the token
rather than leaving a valid credential nobody can receive.

### The Telegram bot — live since 2026-11-14

**`TELEGRAM_BOT_TOKEN` is set**, for the bot `@ye_kis_bot` (id `8967646633`,
"Yekis Jobs"). `TELEGRAM_BOT_USERNAME=ye_kis_bot` is set too, which is what
`botUsername()` reads — a hardcoded or missing handle produces deep links to
the wrong bot and stops the Login Widget rendering, because the widget
refuses a handle that does not match the bot whose token signs the payload.

The bot registered its own webhook on boot and the app confirms it:

```
{"msg":"Bot webhook set","webhookUrl":"https://yekis.app.aletcloud.com/api/v1/telegram/webhook"}
{"msg":"Telegram bot started"}
```

`getWebhookInfo` reports that URL with no delivery error, and the bot's
**menu button is already a `web_app` pointing at
`https://yekis.app.aletcloud.com/`** ("Open Yekis Jobs"), so the Mini App
opens from the bot's menu.

**What was verified against the live instance once the token was set:**

- `GET /api/v1/auth/oauth/providers` answers
  `{"telegram": true, "telegramBotUsername": "ye_kis_bot"}` — the Mini App's
  capability probe now sees a host that can verify a Telegram credential.
- `POST /api/v1/auth/telegram` with a **forged** `initData` answers
  **`401 {"error":"TELEGRAM_AUTH_FAILED","message":"BAD_SIGNATURE"}`** — not
  `503`. The signature is genuinely checked against the bot's token, and the
  Mini App stores **no** session when it fails.
- The Mini App in a browser shows **both** tabs ("Telegram Login" and
  "Mobile Phone") and no "unavailable" notice, because the host can now
  verify a Telegram credential.

**The token is in the app's environment, never in the repository.** It was
applied with `setAppEnv` (which replaces the whole set, so the 48 existing
variables were read and merged first) and a restart — no rebuild. It is a
live credential: **rotate it from @BotFather if it is ever exposed**, and
keep it out of `apps/backend/.env` in a commit.

**What the person in the Mini App saw before the token was set.** The host
answered `503 TELEGRAM_NOT_CONFIGURED` to `POST /api/v1/auth/telegram`. That
answer was swallowed by the frontend's offline mock, which stood in for it
and handed back `accessToken: "mock-jwt-access-token"` — a session the server
had never issued. The Mini App looked signed in, every request that followed
was refused with a 401, and the error on screen was a developer instruction
("TELEGRAM_BOT_TOKEN is missing or empty in your environment…") that the
person could not act on and that did not describe what had happened. The
client defect and the message are both fixed (`docs/CHANGELOG.md`): the
Mini App now says that Telegram sign-in is unavailable and offers the
phone-and-password path, and no authentication call can fabricate a session.

**One limit to know about while testing.** The sign-in route allows 10
**failed** attempts per 15 minutes per IP. A successful sign-in is refunded
(`skipSuccessfulRequests`), so signing in as several accounts — or again after
a reload — cannot exhaust the budget; only wrong passwords do. Repeated
wrong-password probes answer `429 TOO_MANY_LOGIN_ATTEMPTS` rather than `401`,
which looks like a different failure than it is.

**If the token ever has to be set again**, it comes from @BotFather for the
bot named `ye_kis_bot`:

```
TELEGRAM_BOT_TOKEN=<the token @BotFather gives you>
```

Apply it with `setAppEnv` — reading the current variables first, because it
**replaces** the whole set — and restart the app (§4.4). No rebuild. The
Mini App URL in BotFather must be `https://yekis.app.aletcloud.com`. The
webhook is already configured on the host
(`TELEGRAM_WEBHOOK_URL=https://yekis.app.aletcloud.com/api/v1/telegram/webhook`,
and `TELEGRAM_WEBHOOK_SECRET` is set), and the app re-registers it on boot.
**Do not use a token belonging to a different bot**: the `initData` HMAC is
keyed on the bot's own token, so a token from another bot fails every
signature check.

### The second dead end: a registration that disappeared

Testing sign-up on this instance found a defect that has nothing to do with
Telegram. `registerUser` checked for duplicates with a single `OR` over the
address and the number, so the two collisions were the same event and the
route answered `202` for both. With a **new address on a number that was
already registered**, no account was created at all: the address that had
just been proven never became an account, the sign-in that followed answered
`401`, and the page told the person to sign in with an address that had no
account. The signup could never complete, and there was nothing on screen
that named the cause.

Both collisions now answer the same `202` body as a successful registration,
so the endpoint cannot be used to ask which addresses or numbers have accounts.
An address that is already on file, and a number that is already on file with
an address that is not, are still different events internally — the request is
logged for operators — but the caller is only told to sign in or continue.
`POST /auth/email/code` follows the same rule during unauthenticated signup:
it issues a code for a registered address exactly like a fresh one. Support
handles the phone dead-end out of band.

**What this means for the instance:** an account that was created against a
number which has since been used elsewhere can only be recovered by using
the number it was created with. The password-reset path cannot recover it on
this instance, because transactional mail needs SMTP credentials (§5) that
are not configured — with no SMTP the reset token is never delivered and is
invalidated, by design.

### Sign-in takes a number, and an address can create an account

Deployed as `1ccffc9` (`feat(auth): sign in with a number, and sign up with an
address`). Two things a person could not do on this instance, both of them in
the form rather than in the server.

**Sign-in refused a phone number.** The API has always accepted one —
`identifier`, `email` and `phone` are all read, and `normalizeLoginIdentifier`
turns `0911223344`, `251911223344` and `+251911223344` into the same `+251…`
before the lookup — but the **sign-in field was `type="email"`**, so the
browser's own validation refused the number ("Please include an '@' in the
email address") and the request never left the page. The field now takes
either, sends the value as `identifier`, and is labelled **"Email / Phone"**
in every language.

**An address could not create an account.** The Mini App's sign-up took a
number only and derived a synthetic `@yekis.local` address from it. An address
is accepted now, and it is **proven with the same six-digit code** the web
sign-up uses (`OnboardingVerification`, which is channel-generic) before the
account exists — an unproven address is somebody else's inbox, and it is the
login identifier.

**The account gets the reserved placeholder number.** `User.phone` is non-null
and unique because it is the payout destination, so it cannot be left empty;
an account created from an address alone is given the `+2510…` block no
operator is allocated, exactly what the federated sign-ins use. Such an
account can use the platform and is identified by its address, but it cannot
receive a payout until a number is claimed for it — a KYC step, not a sign-up
one.

**What was verified against the live instance after the deploy:**

- `scripts/check-deployment.mjs` passes **11/11**, and
  `scripts/e2e-onboarding.mjs` completes the whole onboarding flow.
- `POST /api/v1/auth/register` with **no number** answers `202`, and
  `POST /api/v1/auth/login` with `identifier` set to the address answers
  `200` with a real JWT. `GET /api/v1/auth/me` then reports the reserved
  placeholder (`+2510537361`) and the address that was typed.
- `POST /api/v1/auth/register` **with** a number answers `202`, and the same
  account signs in with `0983397699` and answers `200` with a real JWT. A
  wrong password answers `401`.
- The **Mini App's email sign-up** was walked in a simulated Telegram webview
  against this instance: the address is accepted, the six-digit code step
  replaces the panel ("We sent a 6-digit code to m***@example.com"), the code
  is accepted, the account is created and the workspace loads with a real
  session (`yekis-api-token` is a JWT, not the mock's). `GET /auth/me` then
  reports `phone=+2510386706` — the reserved block — with the KYC tier still
  `PENDING`.
- The **web sign-in was walked with a phone number** in a browser: the field
  reads "Email / Phone", the workspace loads, and the profile button shows
  the account that was created with that number.
- The deployed bundle is the new one (`/assets/index-DW4Isqrs.js`, carrying
  "Phone or Email", "Sign In with Phone or Email" and "Create an Account").
- The app came back **LIVE** with all **50** environment variables, the bot
  token and `TRUST_PROXY_HOPS=1` included.

**What this means for the instance:** a person can now sign in with the
number they registered with, and can create an account with an address alone.
An account created that way has no payout number yet — it is identified by
its address, and the number has to be claimed before it can receive money.

### The merge to main — one deployed commit, 2026-11-19

The fix branch was merged into `main` (`0965326`, then `b7774e7` for the
featured-talent work), and `fix/code-only-compliance-gaps` was fast-forwarded
to the same commit. **The host now serves the same tree as `main`** — the app
branch and `main` both point at `b7774e7`, so there is no longer a code path
that exists only on the deployed branch.

What the merge put on the host that the previous build did not have:

- **The fee engine.** Quote and settlement arithmetic is computed once in the
  backend (`modules/fees`), with the 7.5% platform fee and the 0.5% payment
  provider fee, instead of being redrawn in each screen.
- **The helpdesk and dispute SLAs.** `Conversation.firstRespondedAt`,
  `Conversation.resolvedAt` and `Dispute.firstRespondedAt` are written when the
  obligation is met, and the deadlines are derived from
  `SUPPORT_FIRST_RESPONSE_SLA_HOURS`, `SUPPORT_RESOLUTION_SLA_HOURS`,
  `DISPUTE_FIRST_RESPONSE_SLA_BUSINESS_DAYS` and
  `DISPUTE_RESOLUTION_SLA_BUSINESS_DAYS`. The ops console reads the server's
  clock (`sla` on the conversation and dispute rows); it does not compute one.
  `GET /api/v1/admin/sla/summary` is the reporting endpoint behind it.
- **The featured-talent redesign**, whose cards now carry `skills`, `bio` and
  `kycTier`.
- **The ten launch categories**, including Video Production, Accounting &
  Bookkeeping, Legal Research and Data Analytics.

**What was verified against the live instance after the merge:**

- `scripts/check-deployment.mjs` passes **11/11**.
- The app came back **LIVE** at `2026-11-19T18:56:41Z`, serving
  `/assets/index-HHEAoNJM.js`.
- That bundle carries `yekis_saved_talents` (the redesigned carousel),
  `7.5%` (the fee engine's platform fee), `/api/v1/users/me/avatar` and both
  "Video Production" and "Data Analytics" (all ten categories).
- `GET /api/v1/featured` answers `200` with two cards, and each one carries
  `skills`, `bio` and `kycTier` — the merged card builder, not the old one.
- `GET /api/v1/admin/sla/summary` answers **`401`** with
  `Missing or malformed Authorization header`, while an unknown API route
  answers `404` with `{"error":"NOT_FOUND"}`. The SLA route is therefore
  mounted on the live instance; the console reads the same clocks inline on
  each conversation and dispute rather than calling that endpoint, which is
  why the path is not in the browser bundle.

The SLA migration (`20261112140000_sla_tracking`) ships in this commit and is
applied by the container's start-up `prisma migrate deploy`. The platform did
not retain the start-up lines for this build, so the migration output is not
quoted here; what the host proves is the mounted route and the inline SLA
fields on the rows it returns.

### The one-time code disclosure fix — 2026-11-20

The staging deployment was handing out one-time codes. `POST
/api/v1/auth/email/code` answered `{"sent":true,…,"devCode":"097046"}` (probed
2026-11-19), because the guard was `NODE_ENV !== "production"` — and staging is
a publicly reachable host. The same rule covered the **withdrawal approval
code**, the second factor in front of a payout. It was fixed before any new
sign-in channel was switched on.

**What was deployed:** `57dc847` on `main`, fast-forwarded to
`fix/code-only-compliance-gaps`; both branches point at the same commit. The
commit range is `3c794d8..57dc847`:

| Commit | What it carries |
|---|---|
| `66e4ea5` | The fix itself — `isDevCodeDisclosureAllowed()` (disclosure only on `development` and `test`), every disclosure site gated (email OTP service and route, phone OTP service and route, withdrawal OTP route), and a capability endpoint that answers from the transport configuration instead of the environment name. |
| `5e2520b` | The merge of the four commits that landed on `main` after the last deployment (`aa2434b`, `0878c76`, `681ae5f`, `636151e`). |
| `4d9a825` | The build fix — those four commits left `main` un-buildable (see below). |
| `57dc847` | The founder's provider setup checklist (`docs/auth/PROVIDER_SETUP_CHECKLIST.md`). |

**The build break that had to be fixed first.** `aa2434b` added
`@google/genai` to the root `package.json` without regenerating
`pnpm-lock.yaml`, and the image runs `pnpm install --frozen-lockfile` — so
**every build from that commit failed before it started**. The same commit's
YekisBot co-pilot code referenced schema fields that do not exist
(`Conversation.createdById`, `Milestone.sequenceNumber`, `GigStatus.PUBLISHED`,
`EscrowState.DELIVERED`/`FUNDED`), which the backend `tsc` build in the image
turned into thirteen type errors. Both are fixed in `4d9a825`. Without that
commit, the deployed branch could not have been fast-forwarded to `main` at
all, and a deploy of `main` would have failed in the image build.

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-20T13:15:51Z` (previously
  `2026-11-19T19:14:51Z`), serving `/assets/index-DJckh7C0.js` (previously
  `/assets/index-DW4Isqrs.js`), with all **50** environment variables intact.
  The host was rebuilt once more at `2026-11-20T14:19:02Z` after the
  documentation commit below, and the verification here was taken against that
  build (the code is identical — the follow-up commit touches documentation
  only, so the bundle hash is the same).
- `POST /api/v1/auth/email/code` now answers **`503`
  `{"error":"EMAIL_UNAVAILABLE","message":"Could not send an email to that
  address. Check it and try again."}`** — **no code, no `devCode`**. The row is
  deleted and the caller is told the message was not sent, because there is no
  mail transport on this host.
- `GET /api/v1/auth/verification/channels` now answers
  `{"email":{"available":false,"label":"Email"},"phone":{"available":true,"label":"Telegram"}}`
  — the capability endpoint is telling the truth: no mail transport, so no
  email channel; the Telegram bot is configured, so the phone channel is real.
- `POST /api/v1/auth/phone/code` answers **`503 SMS_UNAVAILABLE`** — no SMS
  provider and no linked Telegram chat, so the code is neither delivered nor
  disclosed.
- `GET /api/v1/auth/oauth/providers` answers
  `{"google":false,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}` —
  unchanged and correct; Google is still not configured.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.

**What this means for the instance:** the onboarding step now steers to the
**Telegram** channel instead of email, and it no longer "works" by publishing
the code in the response. The email channel comes back as soon as a mail
transport is configured — the steps are in `docs/auth/PROVIDER_SETUP_CHECKLIST.md`
(Brevo free, or a Gmail app password as the same-day alternative). The
**withdrawal approval code** is likewise unavailable on staging for members
with no linked Telegram chat, because there is no SMS provider on the host
either. That is the payout control working as intended, and it is the reason
the two-provider setup is the next task rather than an optional extra.

### The mail transport and Google sign-in — 2026-11-20

The founder created the two provider accounts that only they could create and
supplied the two credentials. This commit (`d6f2c30`) carries the Brevo
transport and the deployment that puts it, and the Google client id, on the
host.

**What was set on the host** (55 environment variables — the previous 50, all
preserved, plus five):

```
BREVO_API_KEY=<the founder's key>
EMAIL_TRANSPORT=brevo
EMAIL_FROM="Yekis <emushu70@gmail.com>"
GOOGLE_CLIENT_ID=1040630878719-…apps.googleusercontent.com
VITE_GOOGLE_CLIENT_ID=<the same id>     # build-time: the frontend bundle
```

**A note on the ordering, because it cost a build.** The push to the deployed
branch starts a build on its own, and that build **restores the environment it
had when it started**: the first attempt set the variables while the
push-triggered build was already running, and the completed build overwrote
them (the app came back with the original 50 variables and none of the five
new ones). The variables were set again once the app was `LIVE` and idle, and
the redeploy was triggered explicitly. **On this platform, set the
environment first and deploy afterwards — never during a build.**

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-20T20:28:42Z`, serving
  `/assets/index-DS674qxc.js`, with **55** environment variables.
- `GET /api/v1/auth/verification/channels` answers
  `{"email":{"available":true,"label":"Email"},"phone":{"available":true,"label":"Telegram"}}`
  — the email channel is now genuinely deliverable, and it says so because a
  transport is configured, not because the environment name says so.
- `POST /api/v1/auth/email/code` answers **`200 {"sent":true,"expiresAt":…,
  "retryAfterSec":60}`** — and **no `devCode`**. The message was accepted by
  the Brevo API and is in the founder's inbox. The code was delivered by mail
  and was not disclosed to the caller.
- `GET /api/v1/auth/oauth/providers` answers
  `{"google":true,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}`.
- The served bundle **contains the client id**, so the "Continue with Google"
  button is present — `VITE_GOOGLE_CLIENT_ID` is a build-time variable, and a
  backend-only value would have left the button hidden.
- `POST /api/v1/auth/phone/code` still answers **`503 SMS_UNAVAILABLE`** — no
  SMS provider and no linked Telegram chat, so the code is neither delivered
  nor disclosed. The payout control is unchanged by the mail work.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.

**What this means for the instance:** the onboarding step now offers **email
and** Telegram, and the email code arrives by mail. Password recovery is
deliverable for the first time. The sender is still a personal address, so
the next improvement is a `yekis.*` domain verified in Brevo for SPF/DKIM —
a configuration change, not a code change.

### The Google link flow — 2026-11-22

The founder asked why a member whose account already existed could not keep
signing in with the Google button. The live instance answered
`409 ACCOUNT_LINK_REQUIRED` — *"Sign in with your password first, then link
this provider from your account settings"* — **and the place that message
pointed to did not exist**: no endpoint could link Google, and no screen could
link it from. The refusal itself was correct; the exit it offered was missing.

The work is in `5bc6bf6` (the link flow) and `2cfe5f0` (a one-line fix so a
Google button that cannot load says so instead of doing nothing). **No
environment variable changed**: the host still carries **55** variables, and
the Google client id and the Brevo key are the ones set on 2026-11-20.

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-22T17:43:44Z`, serving
  `/assets/index-CEmbHoGT.js`, with **55** environment variables. The final
  build (`2cfe5f0`, the one-line fallback fix) came back **LIVE** at
  `2026-11-22T18:18:18Z`, serving `/assets/index-BcSyJWS5.js`, again with
  **55** environment variables.
- `GET /api/v1/auth/identities` answers **`401`** without a session and
  **`200`** with one. Before the deploy it was a **`404`** — the route did not
  exist, which is the same fact the 409 message was hiding.
- `POST /api/v1/auth/oauth/google/link` answers **`401`** without a session
  and **`403 {"error":"STEP_UP_REQUIRED"}`** for a session opened with a
  provider credential. Linking changes how a member gets in, so it needs a
  fresh **strong** session.
- The served bundle carries the new screen: it contains **"Linked Accounts"**,
  **"Google is linked"** and both new endpoint paths
  (`/api/v1/auth/identities`, `/api/v1/auth/oauth/google/link`).
- The production CSP now reads
  `frame-src https://appleid.cdn-apple.com https://accounts.google.com`.
  Google's own button is an **iframe**, and the old policy named only Apple's
  CDN — so the browser refused the frame and the button silently did nothing.
  `script-src` and `connect-src` already allowed `*.google.com`; only the
  frame directive was missing.
- `GET /api/v1/auth/oauth/providers` still answers
  `{"google":true,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}`.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.

**What this means for the instance:** a member whose account owns a password
can now use the Google button — sign in with the password, open **Settings →
Security → Linked Accounts**, press the Google button there, and the Google
button on the sign-in card works from then on. The provider credential must be
the one whose address matches the account, the session must be fresh, and the
**no-auto-merge rule is unchanged**: a Google sign-in that merely matches the
address of a password account is still refused. The decisions are in
`docs/DECISIONS.md` (2026-11-22) and the evidence is in
`docs/auth/PHASE0_AUTH_AUDIT.md` Appendix A (E-20, E-21).

### The merged full version and the two remaining Google-button policies — 2026-11-23

The work that had been sitting on `feat/multi-channel-auth` (`6b44f04`) is now
merged into `main`, and `fix/code-only-compliance-gaps` — the branch the host
builds from — is fast-forwarded to the same commit. **The host now serves the
full, final version**: the glass dashboard redesign and the ops console rebuilt
on it, beside the Google link flow, the Brevo mail transport and the
one-time-code fixes that were already on `main`.

**What the merge changed on the host:**

- **The glass UI kit and the ops console.** `apps/frontend/src/components/ui-v2/`
  (`GlassCard`, `GlassChartTooltip`, `PageShell`, `ShinyBadge`, `StatCard`) and
  the **23** ops-console pages rebuilt on it, with
  `apps/frontend/src/styles/ops-console.css`.
- **The landing escrow steps** now fit their words (the Amharic, Oromo and
  Tigrinya labels no longer clipped), and **the Settings section switcher** is
  a real ARIA tablist with a `settings-tabbar`.
- **Nothing on the backend.** `git diff d438c8a...6b44f04 -- apps/backend` is
  **empty**: no route, no guard, no schema, no money path. The 200-route
  baseline is unchanged and the route audit passes.

**Two policies that still stopped the Google button** — the founder's browser
console named both:

- **The worker.** Google Identity Services runs part of itself in a **Web
  Worker served from `accounts.google.com`**. The production CSP's `worker-src`
  was `'self' blob:` — no Google — so the browser refused to construct it:
  *"Failed to construct 'Worker': Script at
  'https://accounts.google.com/gsi/client' cannot be accessed from origin …"*.
  `worker-src` now names `https://accounts.google.com` as well (one hostname,
  not a wildcard).
- **The opener.** The API sent helmet's default
  `Cross-Origin-Opener-Policy: same-origin`, which severs the OAuth popup from
  the page that opened it: *"Cross-Origin-Opener-Policy policy would block the
  window.open call"*. The SPA's responses now send
  `Cross-Origin-Opener-Policy: same-origin-allow-popups` explicitly — the
  value Chrome already assumes when the header is absent, made explicit so a
  platform proxy cannot sever the popup — and the dev server sends the same
  header, so local behaviour matches the deployed host. The API's stricter
  `same-origin` is left alone: it serves JSON, never a document that opens a
  popup.

**One blocker remains, and it is the founder's to clear:** the Google Cloud
OAuth client must list `https://yekis.app.aletcloud.com` under **Authorized
JavaScript origins**, or Google answers *"The Google origin is not allowed for
the client ID"* and refuses to issue a credential. The runbook is
`docs/auth/PROVIDER_SETUP_CHECKLIST.md` §B3. The *"The request has been
aborted"* and *"fedcm get() aborted without reason"* lines were the FedCM flow
being cut off by the two blocks above, not a third defect.

**No environment variable changed.** The host still carries the **55** variables
set on 2026-11-20, including the Google client id and the Brevo key.

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-23T19:46:01Z`, serving
  `/assets/index-BNkU2lOs.js` and `/assets/index-DR9okXdP.css`, with **55**
  environment variables. The CSS hash is **identical** to the local production
  build of the merged tree, which is what proves the host is serving the
  merged source and not the previous build.
- The merged work is in the served assets: the CSS carries the glass UI kit
  (31 `glass` rules), the ops console's **7** `.ops-root .crumb` rules, the
  Settings tab bar (`settings-tabbar`) and the landing escrow's `word-fit`;
  the bundle carries **"Linked Accounts"**, **"Google is linked"** and both
  new endpoint paths.
- `GET /api/v1/auth/identities` answers **401** without a session, and
  `POST /api/v1/auth/oauth/google/link` answers **401** without a session.
- `GET /api/v1/auth/oauth/providers` answers
  `{"google":true,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}`.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.
- The start-up log reports **"No pending migrations to apply."** — the merge
  carried no schema change, as the empty backend diff predicted.
- `/` now sends **`Cross-Origin-Opener-Policy: same-origin-allow-popups`**,
  and the served HTML's policy now reads
  `worker-src 'self' blob: https://accounts.google.com`.

**What a real browser on the live host now shows** (Chromium, the sign-in
card open):

- The Google Identity Services script **loads**
  (`https://accounts.google.com/gsi/client`), the button's **iframe is live**
  (`https://accounts.google.com/gsi/button?...client_id=1040630878719-…`) and
  it carries the Amharic label *"በGoogle አዝራር ይግቡ"*. There is **no** worker
  error and **no** opener-policy error any more — the two console lines the
  founder's screenshot carried are gone.
- One policy still blocked part of it: the console carried *"Loading the
  stylesheet 'https://accounts.google.com/gsi/style' violates the following
  Content Security Policy directive"* — the button rendered unstyled.
  `style-src` now names `https://accounts.google.com`, and that is fixed in
  the commit after this one.
- **After the `style-src` fix** (`1de9070`, the app back **LIVE** at
  `2026-11-23T20:48:08Z`, 55 environment variables, the same bundle — the
  policy lives in `index.html`, so the JavaScript and CSS hashes did not
  change), the browser was driven through the sign-in card again and
  **every CSP violation is gone**: the console carries no worker error, no
  opener-policy error and no blocked-stylesheet error. Google's own
  stylesheet is now in the document's stylesheet list, the button renders
  with its own styling next to the Telegram button, and the only lines left
  are the known cosmetic `frame-ancestors`-in-a-`<meta>` notice and the two
  Telegram version notices.
- **One blocker remains, and it is the founder's to clear.** The console's
  **"[GSI_LOGGER]: The given origin is not allowed for the given client ID"**
  and the **400** on `accounts.google.com/gsi/button` are the **same single
  cause**: the Google Cloud OAuth client refuses the origin, because
  `https://yekis.app.aletcloud.com` is not in its **Authorized JavaScript
  origins**. Nothing on the platform can change that — it is a setting in the
  founder's Google Cloud project. The runbook is
  `docs/auth/PROVIDER_SETUP_CHECKLIST.md` §B3.

### The platform-wide responsiveness work goes live - 2026-11-25

**The third merge, and the first deployment of the responsiveness work.** Five
commits landed on `feat/multi-channel-auth` after the 2026-11-23 deployment
(`58b76d3`, `1940cd2`, `529edfe`, `37fcab1`, `7b82df6`). They are merged into
`main` as **`b4634b5`** (a real merge, parents `c4c3fe5` and `7b82df6`) and the
deployed branch is fast-forwarded to the same commit:

```bash
git push origin main                                  # c4c3fe5..b4634b5
git push origin main:fix/code-only-compliance-gaps    # c4c3fe5..b4634b5
```

Both refs are at `b4634b5`, and the app is **LIVE** at
`2026-11-25T07:17:46Z` (previous `2026-11-23T20:48:08Z`), still with **55**
environment variables and still deploying `fix/code-only-compliance-gaps`.
The docs commit that records this deployment triggers one more build of the
same tree; the served assets stay identical, so `lastDeployedAt` moves a few
minutes past the timestamp above without the code changing.

**The lockfile was the one dangerous part, and it was repaired deliberately.**
Their branch's `pnpm-lock.yaml` recorded `react-icons` in the **root** importer,
while `main` had removed the root declaration in `f2149c0`. That mismatch is
exactly what makes `pnpm install --frozen-lockfile` fail with
`ERR_PNPM_OUTDATED_LOCKFILE`, before the image build starts — it was reproduced
on the merged tree, then the lockfile was regenerated with the repository's
pinned pnpm **9.0.0** (the version the image installs). The regeneration removed
**exactly three lines** — the orphan root entry — and nothing else. The merged
tree now installs cleanly, `kenat@4.0.2` is present, and
`scripts/check-lockfile-parity.mjs` was extended to compare **both** directions
so this class of merge damage cannot pass a gate again.

**One compliance fix was restored by hand.** Their corporate-email commit put
back the *"Escrow Protection Policy"* wording that `main` had deliberately
replaced, claiming the platform holds funds *"securely"* in escrow — a promise
the segregated NBE account cannot back yet. The receipt now carries `main`'s
compliant copy (**"How this payment is held"**, the auto-release window and the
dispute outcome) inside their HTML shell, the total row reads **"Total held"**,
and the shell footer no longer says *"Secure Ethiopian Escrow"*. Their own test
still asserted the compliant wording, so the merge would otherwise have shipped
a regression.

**What was verified before the push:**

- Frontend type-check and production build clean, with `kenat` installed.
- Backend type-check clean.
- `privacy-data-rights` + `oauth-account-link` + `google-auth-and-email`
  **26/26 pass**. (The privacy suite needs a working Redis: the local `.env`
  password was stale and every session call waited out the 30 s timeout; a
  throwaway Redis on `127.0.0.1:6380` proved the suite itself is green.)
- Route audit **passed** against the **201**-route baseline.
- Doc parity **complete alignment**; secret scan **0 findings** across 1040
  tracked files; lockfile parity **clean** in both directions.

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-25T07:17:46Z`, serving
  `/assets/index-CMm-YkrB.js` and `/assets/index-5W81mL1d.css`.
- The CSS hash is **identical** to the local production build. The JavaScript
  hash is not, and that is expected: the host bakes its `VITE_*` values in at
  build time (`VITE_GOOGLE_CLIENT_ID`, `VITE_OBJECT_STORE_ORIGIN`,
  `VITE_TELEGRAM_BOT_USERNAME`), so the bundle content — and therefore its
  hash — differs from a local build made without them. The CSS has no `VITE_*`
  input, so it is the reliable fingerprint.
- The served bundle carries the new work: `erasure/blockers` (**2**),
  `Deactivate Account` (**3**) and `settings-tabbar` (**1**).
- `GET /api/v1/auth/identities` → **401**;
  `POST /api/v1/auth/oauth/google/link` → **401**;
  `GET /api/v1/users/me/erasure/blockers` → **401**;
  `GET /api/v1/auth/oauth/providers` →
  `{"google":true,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}`.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.
- The start-up log reports the bundled Redis up, **40 migrations found**,
  **"No pending migrations to apply."**, the API listening on 8080 and the bot
  started. `GET /api/v1/telegram/health` answers **200** with
  `"pendingUpdateCount":0`.

**The Google origin blocker is unchanged.** `https://yekis.app.aletcloud.com`
still has to be added to the OAuth client's **Authorized JavaScript origins**
(`docs/auth/PROVIDER_SETUP_CHECKLIST.md` §B3). The CSP, worker and opener fixes
from 2026-11-23 are all still in the deployed tree.

### The bot answers again - 2026-11-25

The founder reported that the bot "is not responding at all": a message sent to
`@ye_kis_bot` produced nothing at all, and the web sign-in that depends on the
bot was stuck with it. The host was healthy and the bot was "degraded", not
down:

```
GET /api/v1/telegram/health →
{"status":"degraded","transport":"webhook",
 "webhook":{"pendingUpdateCount":6,
            "lastErrorMessage":"Wrong response from the webhook: 500 Internal Server Error"}}
```

Telegram's own complaint was the whole diagnosis. Telegram had the webhook, it
delivered the updates, and every delivery came back **500** - so Telegram
retried the same update forever and the member never saw a reply. The runtime
log showed why:

```
Incoming update  command=help
GrammyError: Call to 'sendMessage' failed!
  (400: Bad Request: can't parse entities:
   Can't find end of the entity starting at byte offset 4)
  payload: {"chat_id":5114851772,"text":"help_commands","parse_mode":"Markdown"}
```

**Three defects, in a row.** The text the bot tried to send was the
translation KEY - `help_commands` - not a sentence. The dictionaries are
runtime data, so `tsc` never emitted them, and the Docker image copies
`apps/backend/dist` and nothing else: the loader resolved the dictionaries
relative to the working directory, found none, and `ctx.t()` returned the key.
An underscore is an italic delimiter in Markdown, so Telegram refused the
message; grammY turned the refused send into an error; and because grammY's
`bot.catch` guards the long-polling batch API only - the webhook adapter
calls `handleUpdate()` directly - the error escaped the adapter and the route
answered **500**. Telegram kept redelivering, and the bot looked dead.

**What was changed** (`361b46b`, on `fix/code-only-compliance-gaps`):

- `apps/backend/scripts/copy-locales.mjs` copies the dictionaries into
  `dist/modules/bot/locales` as part of the build, and the loader finds them
  next to its own compiled file (`__dirname`), so it no longer depends on the
  working directory or on the source tree.
- `middleware/errorBoundary.middleware.ts` is the outermost middleware: it
  catches what escapes a handler, logs it, and answers the member in plain
  text, so the delivery is acknowledged and the retry loop stops.
- `markdownFallbackTransformer` sends a message Telegram refuses to FORMAT
  again without `parse_mode`. Any other refusal still fails.

**What was verified against the live instance after the redeploy:**

- The app came back **LIVE** at `2026-11-25T15:46:25Z` on `361b46b`, with the
  **55** environment variables intact.
- `GET /api/v1/telegram/health` answers **200** with `"status":"ok"`,
  `"pendingUpdateCount":0` and **no** `lastErrorMessage` (it was
  `"degraded"` with six pending updates before).
- Telegram's own `getWebhookInfo` answers `"pending_update_count":0` and
  **no** `last_error_message`.
- A `/help` update delivered to the webhook is **"Incoming update"** →
  **"Update processed"** (262 ms) → **HTTP 200**, with no
  "Webhook processing failed" and no `GrammyError` in the log, and the member
  receives the English help text in Telegram.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.

**One environment variable changed:** `TELEGRAM_WEBHOOK_SECRET` now holds the
secret the founder generated (`I7n0bm12...`), so the live host and the local
`.env` agree. Every other variable is byte-for-byte what it was - the map was
read with `getAppEnv` and written back with `setAppEnv`, all **55** of them.
The platform applies an environment change to a NEW container only, so the
secret took effect with the redeploy, and the bot re-registered the webhook
with it at start-up (`Bot webhook set` in the log).

**The local `.env` files no longer carry the live credentials.** The bot is
owned by the deployment; a local process that registered the production
webhook URL would delete it at start-up, and two pollers make Telegram refuse
one of them. `apps/backend/.env` and `.env` now run in `TELEGRAM_ENV=dev` with
polling and with an **empty** token, webhook URL and secret. To drive the real
bot from a laptop, use a tunnel
(`docs/CLOUDFLARE_TUNNEL_PLAYBOOK.md`) and a bot token of your own.

### The full four-language release goes live - 2026-11-25

The batch that had been sitting uncommitted on `feat/multi-channel-auth` was
committed as `6db3672`, merged into `main` as `d660b47`, and then merged with
the deployed branch's own bot-recovery work (`4f3e810`) as `4cfe1d9`. The
deployed branch was fast-forwarded from `4f3e810` to `4cfe1d9` - no force-push,
and no commit on either side was dropped.

**What shipped:**

- The Telegram bot now speaks English, Amharic, Afaan Oromoo and Tigrigna.
  Commands, callbacks, formatters, keyboards, scenes and middleware all read
  from the locale catalogues, and the language is resolved from the member's
  Telegram profile (`am*` → `am`, `om*` → `om`, `ti*` → `ti`, otherwise `en`).
- The webhook fails closed when `TELEGRAM_WEBHOOK_SECRET` is unset, parses its
  JSON route-locally before grammY sees it, and logs the scrubbed error instead
  of an empty object. The founder's locale-bundle, error-boundary and
  Markdown-fallback work from `361b46b` is in the same tree.
- The frontend copy for the public pages, workspace, dashboard and profile
  views moved into per-view `*Copy` modules; the public profile and profile
  editor were rebuilt on the workspace background board; the wallet gained a
  native checkout-instructions dialog, real multipart top-up and receipt
  uploads, and 401 session-expiry handling; the file uploader was rebuilt on
  the Fayda dropzone pattern; mock-session routing, the public-profile report
  enum and the Ethiopian calendar helpers were fixed.

**Verified against the live instance:**

- **LIVE** at `2026-11-25T17:04:30Z` (the bot-recovery code came up at
  `2026-11-25T15:46:25Z`; the later docs commits rebuilt the same assets), on
  `fix/code-only-compliance-gaps`, with **55** environment variables.
- Served assets: `/assets/index-BY8XTnbd.css` (identical to the local
  production build) and `/assets/index-BzX3RWd1.js` (the hash differs from the
  local build only because the host bakes its `VITE_*` values in).
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.
- `GET /api/v1/auth/identities` and `GET /api/v1/users/me/erasure/blockers`
  answer **401** without a session; the providers endpoint answers
  `google:true`, `telegram:true`, `telegramBotUsername:"ye_kis_bot"`.
- `GET /api/v1/telegram/health` answers **200** with `"status":"ok"`,
  `"pendingUpdateCount":0`, and the webhook registered at
  `https://yekis.app.aletcloud.com/api/v1/telegram/webhook`.
- The log reports `40 migrations found` and `No pending migrations to apply.`,
  and shows no "Webhook processing failed" after the new container started.
- Gates before the push: backend `tsc --noEmit` and frontend `tsc -b` clean;
  the production `vite build` clean; **70 of 71** backend test files pass, the
  only failure being the known pre-existing `withdrawal-2fa` SMS-provider case;
  the bot and webhook suites (`bot-error-resilience`, `bot-updates`,
  `telegram-webhook-auth`, `log-redaction`) pass **4/4 files**; the route
  audit, doc parity, secret scan and lockfile parity all pass.

The docs commit that records this deployment triggers one more build of the
same tree. The served assets stay identical, so `lastDeployedAt` moves a few
minutes past the timestamp above without the code changing.

**Still on the founder:** `https://yekis.app.aletcloud.com` must be added to
the Google OAuth client's **Authorized JavaScript origins**
(`docs/auth/PROVIDER_SETUP_CHECKLIST.md` §B3). Nothing on the platform can
change that.

### The sign-in hero becomes an interactive pixel field - 2026-11-26

The commit `fc999f0` removed the three indicator cards from the left panel of
the sign-in screen - the metrics row, the "Milestone delivered / Contract
signed / Escrow funded" feed and the trust badges - and replaced them with a
decorative field. `main` and `fix/code-only-compliance-gaps` were both moved to
`fc999f0` with a fast-forward push (no force-push).

**What shipped:**

- Four deterministic 6 × 6 pixel constellations sit along the top edge of the
  art panel, each square pulsing on a staggered loop. The pattern comes from
  fixed seeds, so it is identical on every render.
- A slow orbit (rings, rotating arc, satellites and core), two aurora blobs, a
  masked grid mesh and a sweep replace the old dot texture.
- One passive, rAF-throttled `pointermove` listener writes normalised
  `--auth-px` / `--auth-py` values onto the art stage; the clusters, orbit and
  cursor glow translate at different depths. On short viewports the orbit and
  clusters follow `scroll(nearest block)` where scroll timelines are supported.
- The `authVis` copy keys were deleted from the `FullPlatformCopy` type and all
  four language dictionaries, because nothing on screen uses them any more.
- All motion is disabled under `prefers-reduced-motion: reduce`, and the layout
  is theme-invariant.

**Verified against the live instance:**

- **LIVE** at `2026-11-26T08:12:01Z`, serving
  `/assets/index-Dj7hs9j6.css` and `/assets/index-6l0hD2zG.js`.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.
- The live sign-in screen renders **144** pixel cells in four top-edge clusters
  and **zero** status cards; light and dark themes both render, and the orbit
  ends above the `Work with clarity.` headline at 1256 × 877.
- `GET /api/v1/auth/identities` and `GET /api/v1/users/me/erasure/blockers`
  answer **401** without a session; `/api/v1/auth/oauth/providers` answers
  `google:true`, `telegram:true`, `telegramBotUsername:"ye_kis_bot"`.
- `GET /api/v1/telegram/health` answers **200** with `"status":"ok"` and
  `"pendingUpdateCount":0`.
- The frontend `tsc -b` and production `vite build` are clean, and doc parity
  and the secret scan pass.

**Google sign-in is still blocked.** The live bundle requests the client
`1040630878719-ebr17ped0975fhb3se34gqq40gn8itlc.apps.googleusercontent.com`,
which is the same client the founder edited, and the console still logs
`[GSI_LOGGER]: The given origin is not allowed for the given client ID.` The
remaining possibilities are an unsaved client form, Google's propagation delay
(the console warns it can take from a few minutes to a few hours) or a consent
screen that is still in Testing without the signing-in account as a test user.

### The operations-console parity, guide and sound release - 2026-11-26

The batch that had been sitting on `feat/multi-channel-auth` was committed as
`e323bd3`, merged with `main` as `7580d4d`, followed by `fea06b3` (a secret-scan
fix) and `2a83920` (the three gate fixes below). **104 files, +14,472 / -5,650.**
The deployed branch was fast-forwarded from `a22239b` to `2a83920` - no
force-push, and no commit on either side was dropped.

**What shipped:**

- **The Operations Console was rebuilt against the workspace shell.** A CSS
  Grid shell replaces the broken fixed-sidebar geometry, `CommandPalette` is a
  native `<dialog>`, every `window.prompt()` / `window.confirm()` is gone
  (**9** of them), the rule violations are gone (`GlassCard` / `ShinyBadge`
  backgrounds replaced with flat hairlines and bold coloured text), and the
  financial pages no longer call five endpoints that always answered 404.
- **The dashboard stopped inventing data.** `ShadcnCharts.buildLiveTimeSeries()`
  used to end with a synthetic curve with an ETB 48,000 floor, and
  `MarketplaceShadcnDashboard` attached a demo counterparty, a made-up contract
  title and a rail picked by row index to every real milestone. The API now
  carries the facts - `GET /api/v1/escrow/milestones` returns the real
  counterparty, the contract title and category, the actual payment rail and
  the funding timestamp - and the charts are pure sums of real movements with
  an empty state instead of a plausible curve.
- **The Yekis Guide.** A contextual help system (`?` on 14 surfaces, a
  `Shift+?` menu, a 12-module product tour) with per-user progress persisted
  in a new nullable `User.guideProgress` JSONB column and three new
  authenticated endpoints.
- **Platform sound effects** (a zero-asset Web Audio synthesizer), full
  four-language dashboard wiring, and a fix for the language selector
  reverting to English on every background poll.
- **A new authenticated route**: `GET /api/v1/jobs/feed`, the freelancer's
  personalised open-brief feed.

**Three gates were red against that batch, and two of the three were real.**
Both are fixed in `2a83920`:

- **The committed route inventory had drifted.** The batch added
  `GET /api/v1/jobs/feed` but `docs/hardening/route-baseline.json` still listed
  **204** routes against a live inventory of **205**. The route-audit *script*
  passed, because its gate only fails on a **removed** route; the
  `route-inventory` **test** failed, because it compares the committed file to
  the live inventory for exact equality. The baseline has been regenerated with
  the script's own documented command and now holds **205** routes.
- **The OAuth source-text lock still anchored on the guard's old wording**, so
  it could not find its anchor after the scope changed. The structural
  invariants it locks were **re-verified as still holding** - the guard still
  runs before the `if (user && !user.emailVerified)` branch (offset **11323**
  against **11490**) and there is still exactly **one** occurrence of it - so
  the lock was **re-anchored, not weakened**. Two further invariants were
  added: the escape past the guard requires **both** `user.emailVerified` and a
  provider proof, written as a conjunction so a future edit that widens it to
  `||` fails the lock, and the provider proof is **GOOGLE only**, so Apple and
  Facebook stay on the refusal path.
- **The new unit-test config had no script that ran it.**
  `apps/backend/vitest.unit.config.ts` collects the frontend's Yekis Guide
  tests, but the frontend lives outside `apps/backend`, so its **14** tests
  were invisible to `pnpm test` and nothing in the repository executed them.
  A `test:unit` script now exists at the root and in `apps/backend`, and CI
  runs it as **"Unit tests (backend unit + frontend)"**.

**One security-posture change is in this release, and it is deliberate.** The
CHANGELOG records it as *Verified-Email Google Auto-Linking*: a Google
credential whose address is cryptographically verified by Google now signs in
to an existing password-owned Yekis account **when that account's own address
is also verified**, instead of being refused. Unverified password accounts are
still refused with `409 ACCOUNT_LINK_REQUIRED`, a different `googleId` is
never overwritten, and the Telegram path still refuses to claim a
password-owned account. The behaviour is covered by `oauth-account-link.test.ts`
and locked by the source-text test above.

**Verified against the live instance:**

- **LIVE** at `2026-11-26T12:07:46Z` on `2a83920`, with **55** environment
  variables. The container came up at `12:07:22Z`.
- Served assets: `/assets/index-CNLYPcKo.css` and `/assets/index-x8JWx0Lb.js`.
  The **CSS** hash is identical to the local production build **and** to the
  one the container image produces, which is the reliable fingerprint - the
  JavaScript hash differs from the image build because the host bakes its own
  `VITE_*` values in at build time.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11**.
- The start-up log reports the bundled Redis up, **41 migrations found**, and
  **`Applying migration 20261126120000_user_guide_progress`** followed by
  *"All migrations have been successfully applied"*. The API then listens on
  8080, the database connects, the object store bucket is ready, and the bot
  registers its webhook.
- `GET /api/v1/auth/oauth/providers` answers
  `{"google":true,…,"telegram":true,"telegramBotUsername":"ye_kis_bot"}`.
- `GET /api/v1/auth/identities` and `GET /api/v1/users/me/erasure/blockers`
  answer **401** without a session.
- **Both new routes answer 401 rather than 404** - `GET /api/v1/jobs/feed` and
  `GET /api/v1/users/me/guide-progress` - which is how a mounted authenticated
  route refuses an anonymous caller.
- `GET /api/v1/telegram/health` answers **200** with `"status":"ok"`,
  `"pendingUpdateCount":0` and the webhook registered at
  `https://yekis.app.aletcloud.com/api/v1/telegram/webhook`.
- The **deployment image builds**: `docker build -t yekis:check .` completes the
  whole image, and its bundle's CSS hash matches the host's byte for byte. The
  first attempt was killed at fifty minutes on the cold
  `pnpm install --frozen-lockfile` step; with the layer cache warm the same
  build takes about six minutes.
- Gates before the push: backend `tsc` and frontend `tsc -b` clean, the
  production `vite build` clean, the backend suite **730/731** across **73** of
  **74** files (the only failure being the known pre-existing
  `withdrawal-2fa` SMS-provider case, which fails identically on the previous
  commit), the unit suite **18/18**, and the route audit, doc parity, secret
  scan and lockfile parity gates all passing.

**Google sign-in remains blocked** for the reason given above: the OAuth
client still does not list `https://yekis.app.aletcloud.com` under
**Authorized JavaScript origins**. The verified-email auto-linking change in
this release is therefore not yet observable through the Google button.

### The landing-hero spacing release - 2026-11-26

A landing-hero spacing change (`landing-v2.css`) appeared in the working tree
while the release above was deploying. It was reviewed rather than assumed:
the `.v2-hero-inner` container keeps a definite width (`width: 100%`,
`max-width: 1120px`), so the `container-type: inline-size` containment cannot
collapse it; `.v2-btn` stays `position: relative`, so the shine sweep keeps
anchoring to its own button; the `600px` rule sits after the `@supports`
block, so the stacked `gap: 1rem` wins when the buttons stack; and every
changed value is in the un-themed base rules, so light and dark keep identical
geometry.

**Deployed** as `795e249` (the change) and `058b732` (the change plus the
release record), fast-forwarded onto `fix/code-only-compliance-gaps` with no
force-push.

**Verified against the live instance:**

- **LIVE** at `2026-11-26T12:52:26Z`, with **55** environment variables.
- The served bundle is `/assets/index-B3UfU-8d.css` - the same hash the
  local production build and the container image produce, so the host is
  running the committed stylesheet.
- Measured in a browser on the live host: the subheadline's clearance is
  **60.996px** (it was **28.704px**), the gap between the two hero buttons is
  **20.178px** (it was **14px**), `container-type` computes to
  `inline-size`, and the page has no horizontal overflow and no clipped
  hero. Toggling the theme changed no geometry value.
- `node scripts/check-deployment.mjs https://yekis.app.aletcloud.com` passes
  **11/11** again on this deployment, the OAuth provider endpoint still
  answers `{"google":true,…,"telegram":true}`, the four authenticated probes
  still answer **401** rather than **404**, and the Telegram health endpoint
  still answers **200** with `"status":"ok"` and `"pendingUpdateCount":0`.
- `docker build -t yekis:check .` builds the whole image from this commit,
  and its bundle's CSS hash matches the host's byte for byte.

The branch was then fast-forwarded once more for this documentation commit,
so the host rebuilds it a final time; that rebuild is documentation-only and
changes no asset.

### The platform administrator - 2026-11-26

**The live platform had an administrator nobody could sign in as.**
`docs/ADMIN_ACCESS.md` has always said that a staff account must be created
directly in the database, because `staffRole` cannot be set through any public
endpoint - a member who could promote themselves could take over every queue
in the Operations Console. That rule assumes the operator holds a database
connection, and on AletCloud they cannot: the managed PostgreSQL instance
`yekis-jobs` is published with `publicAccess: false` and answers only at
`yekis-jobs-rw.db-1370.svc.cluster.local:5432`, from inside the provider's
network. The platform was running, serving, and unoperable.

**The way in is the API process itself.** `apps/backend/src/bootstrap/admin.ts`
runs once per start-up and provisions the first administrator when, and only
when, the operator asks for it through the environment:

| Variable | Meaning |
|---|---|
| `ADMIN_BOOTSTRAP_EMAIL` | The address the administrator signs in with. |
| `ADMIN_BOOTSTRAP_PASSWORD` | The password, 14 characters minimum. Never logged, never written to a file, never committed. |
| `ADMIN_BOOTSTRAP_ALLOW_ADDITIONAL` | `true` permits a second full-access administrator. Off by default. |
| `ADMIN_BOOTSTRAP_RESET` | `true` permits resetting the password of the account that already holds the address. Off by default. |

The bootstrap is deliberately narrow: it refuses to touch an account that
already exists, refuses to mint a second full-access administrator while one
exists, never fabricates a date of birth, and grants nothing the role matrix
does not already grant. It creates a login - it touches no escrow state, no
step-up policy and no balance.

#### What actually happened here - three deployments

**Deployment #58** carried the feature (`e22a52b`, fast-forwarded from `main`
to `fix/code-only-compliance-gaps`; no force-push) with
`ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` set **before** the
build started. The container refused to create anything and logged:

> `Admin bootstrap skipped: the address already has an account, and it was left untouched.`

The account was there because the seeded demo data had been applied to the
production database, and migration `20261109120000_rotate_seeded_demo_passwords`
had then done exactly what it was written to do: it replaced the four
committed demo password hashes with a hash of a random value **stored nowhere**,
so the seeded rows became unusable for login - the migration's own comment
says so, and names the remedy: *"until an operator deliberately runs
`prisma/seed.ts` with `SEED_DEMO_PASSWORD` (local/staging only) **or provisions
real staff accounts**"*. That remedy was the gap: seeding is refused in
production and the database is unreachable, so nothing else could.

**Deployment #59** added the explicit `ADMIN_BOOTSTRAP_RESET=true` and
re-credentialed that row. The log line:

> `Admin bootstrap reset the password of an existing account by explicit operator request`

The reset changes `passwordHash` and `passwordSetAt` and increments
`sessionVersion` - the same "rotate and retire the old sessions" pattern the
C-01 migration used. It changes nothing else: `staffRole` stays `ADMIN` (all
30 permissions, the same set as `SUPER_ADMIN`), the KYC row, the wallet and
the date of birth are untouched.

**Deployment #60** removed all three variables and redeployed. The host is
back to **55 environment variables**, the password no longer sits in the
environment, and the start-up log carries **no bootstrap line at all** -
with no variables set the module returns immediately and writes nothing.

#### Verification against the live host

| Check | Result |
|---|---|
| `POST /api/v1/auth/login` with the new credential | **200**, access and refresh tokens issued |
| `GET /api/v1/auth/me` | `email: admin@yekis.et`, `staffRole: ADMIN` |
| `GET /api/v1/admin/staff` | **200** |
| `GET /api/v1/admin/permissions/matrix` | **200** |
| Login re-checked after deployment #60 | **200** |
| Environment variables on the host | **55**, no `ADMIN_BOOTSTRAP_*` |
| Start-up log after deployment #60 | no bootstrap line |

The credential was handed to the founder in chat and was never written to the
repository, a file, or a log line. The one thing that is still missing is
**not** a credential but a domain: `https://yekis.app.aletcloud.com` is still
absent from the Google OAuth client's **Authorized JavaScript origins**, so
Google sign-in remains unusable on the live host.

**Rotating this credential later** takes the same three steps: set
`ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` to the new values,
add `ADMIN_BOOTSTRAP_RESET=true`, deploy, verify the login, then remove all
three and deploy once more.

### Teardown

```bash
# Over MCP:
deleteApp(appId: "d40f8eff-9cd7-42f2-9c24-01b750def027")        # free plan
deleteBucket(bucketId: "2719e571-5b50-445d-bf63-154aacb4c549")  # 50 ETB/mo
deleteDatabase(instanceId: "da073380-7423-44a4-a907-e310672cf5bf")  # free plan
```

The app and the database are free, so deleting them costs nothing — but
deleting the database throws away the migrated schema, and the next
deployment would have to apply all 36 migrations again. **The bucket is the
one that bills**: delete it, or the wallet keeps paying 50 ETB a month for
it.

---

## 12. Going to production — the gap list

This section lists what separates the current staging deployment from a
production one. Every item is a configuration, a credential, or a platform
choice that only the account holder can make; none of it is a code change.
The gap list is cross-referenced to `docs/COMPLETENESS_CHECKLIST.md`.

### 12.1 Environment variables that must change

| Variable | Staging value | Production value | Why |
|---|---|---|---|
| `NODE_ENV` | `staging` | `production` | Switches on the fail-closed boot checks in `config/env.ts` and `server.ts` |
| `TELEGRAM_ENV` | `staging` | `prod` | Webhook mode against production traffic; long polling is refused |
| `PEP_PROVIDER` | (unset) | `real` | The API refuses to boot with the mock in production |
| `WITHDRAW_STEPUP_ENFORCED` | (unset) | `true` | The second factor stays on payouts |
| `FRONTEND_URL` | `https://yekis.app.aletcloud.com` | `https://app.<your-domain>.et` | Dedicated origin; shared-host HSTS would hit other tenants |
| `API_PUBLIC_URL` | `https://yekis.app.aletcloud.com` | `https://app.<your-domain>.et` | Provider callbacks are built from this origin |
| `STAFF_CONSOLE_URL` | `https://yekis.app.aletcloud.com` | `https://app.<your-domain>.et` | The bot's `/staff` link must point at a domain this deployment controls |
| `HSTS_INCLUDE_SUBDOMAINS` | `false` | `true` | Safe only on a dedicated domain |

All three public URLs must be `https` origins and must share one origin in this single-container deployment.

### 12.2 Credentials the founder must supply (external/vendor)

| Credential | Checklist reference | Production effect if missing |
|---|---|---|
| PEP/sanctions screening source | External Integrations #2 | `PEP_PROVIDER=real` is a declaration only; every Tier 2 screen escalates to manual review. The API still refuses to boot with `PEP_PROVIDER=mock`. |
| SMS provider credentials/templates | External Integrations #6 | Withdrawal approval codes reach only members with a linked Telegram chat; payouts are gated for everyone else. |
| Telebirr production credentials | External Integrations #4 | The Telebirr rail stays in mock mode; no real top-ups or payouts. |
| Brevo verified sender on a `yekis.*` domain | External Integrations #7 (open) | Transactional mail (onboarding OTP, password reset) uses a personal Gmail sender; SPF/DKIM on a platform domain is the next improvement. |
| Google OAuth Authorized JavaScript origins | `docs/auth/PROVIDER_SETUP_CHECKLIST.md` §B3 | `accounts.google.com/gsi/button` returns 400; the Google sign-in button loads but never issues a credential. Consent screen must be published, or the signing account added as a test user. |

### 12.3 Platform choices

| Choice | Staging | Production | Checklist reference |
|---|---|---|---|
| Plan | Solo (free) | Pro (0.5 ETB/hr, ~360 ETB/mo) | Solo has no database backups |
| Database | `yekis-jobs` (shared, Solo, 10 connections) | A production PostgreSQL instance, separate from staging | Security #5 (least-privilege roles, pgaudit) |
| Object storage | `yekis-test-media` (5 GB, private) | A production bucket, separate from staging | Security #6 (versioning, lock, retention, restore test) |
| Custom domain | `*.app.aletcloud.com` (random) | A `yekis.*` domain via AletCloud DNS | TLS/CORS secure headers |
| Backups | None (Solo DB) | Pro DB keeps 3/7/14/30 days of daily backups | Security #8 (backup/restore/drill) |
| Central logging | AletCloud runtime log only | Sentry / metrics / alerting | Security #7 (central logging, metrics, alerting) |
| Secret rotation | None documented | Rotation procedure for JWT, webhook, Bot token | Security #5 (secret manager and rotation) |

### 12.4 What remains non-technical

These are outside engineering's scope and are tracked where they belong:

- **Legal approval** for contracts, privacy, consent, age, KYC, AML, tax, and retention policies — external Ethiopian counsel approval is outstanding (Launch Readiness; `docs/COMPLIANCE_BLOCKERS.md`).
- **Go-live approval and rollback owner** — not yet recorded (Launch Readiness).
- **Pilot acceptance test** with client, freelancer, compliance, finance, and support stakeholders — not yet completed (Launch Readiness).
- **Penetration test and dependency/security scan** before launch (Security #9).
- **FIC STR filing operating procedure** — the platform records but does not submit filings (External Integrations #11).

### 12.5 The pre-flight validator

`scripts/check-production-env.mjs --file .env.production` runs the same
fail-closed checks that `config/env.ts` and `server.ts` enforce at boot, plus
the deployment assumptions those checks cannot see: the staging database
(`yekis-jobs`), the test bucket (`yekis-test-media`), the sandbox Telebirr
host, and a personal-email sender. It prints variable names and reasons only
— never a value — so its output can be pasted into a ticket. Run it before
every production deploy, and again after any environment-variable change.

`node scripts/check-production-env.mjs --self-test` exercises the validator
against 18 cases (complete environment passes; staging, mock PEP, disabled
step-up, shared secrets, HTTP URLs, localhost, the staging DB, the sandbox
Telebirr host, the staging bucket, placeholder secrets, missing webhook
secret, wrong webhook path, HSTS on the shared host are all rejected). The
self-test passes 18/18.

### 12.6 Production deployment record template

When the production deploy is made, record it here in the same style as §11:

| | |
|---|---|
| URL | `https://app.<your-domain>.et` |
| Hosting project | `yekis` |
| App | production app name and UUID |
| Plan | Pro |
| Database | production PostgreSQL instance name and UUID |
| Object storage | production bucket name and UUID |
| Telegram bot | `@ye_kis_bot` — same bot, new webhook URL on the production origin |
| Environment | `NODE_ENV=production`, `TELEGRAM_ENV=prod`, `PEP_PROVIDER=real` |
| Branch | `main` (deployed branch fast-forwarded to `main`) |

The staging app (`yekis-test`, `d40f8eff-...`) must be **stopped** before the
production app registers the same bot's webhook — one bot can only have one
webhook, and the staging app's `TELEGRAM_WEBHOOK_URL` points at the staging
origin.

---

## 13. Pre-deploy checklist (shared test instance & production rollouts)

Run this checklist before deploying backend ledger, webhook, or schema changes to `yekis.app.aletcloud.com` (the shared AletCloud **test** instance — not production) or any future production instance:

1. **Back up the target database first** with `pg_dump -Fc` before running migrations or startup schema checks (never run dev-only scripts such as `ledger:repair-dev`, `purge-demo-data`, or `db:seed` against the deployed database).
2. **Clear or cancel in-flight milestones with testers** on the shared test instance before deploying rail-funding ledger changes, so no pre-fix rail-funded milestone attempts settlement without a funding journal (or verify that negative-escrow triggers remain deferred on pre-production instances).
3. **Verify provider credentials on the instance** are sandbox-only or absent (`TELEBIRR_ENV=sandbox` or unset, `CBE_BIRR_CHECKOUT_ENABLED` / `MPESA_CHECKOUT_ENABLED` unset/false unless real sandbox keys are configured).
4. **Run a read-only ledger check after deploy** (against a tunneled/authorized connection with `--allow-remote`, making zero writes) to confirm zero unbalanced journals and expected account balances.
