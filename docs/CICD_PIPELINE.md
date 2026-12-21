# Yekis CI/CD Pipeline Design & Operations Guide

Last updated: 2026-12-02

This document specifies the automated **Continuous Integration (CI)** and **Continuous Delivery (CD)** pipeline implemented in [ci.yml](../../.github/workflows/ci.yml) and [deploy.yml](../../.github/workflows/deploy.yml) for Yekis (`apps/backend`, `apps/frontend`, `packages/schemas`, and the single-container `Dockerfile`).

---

## 1. Pipeline Overview

```mermaid
flowchart LR
  PR["PR / Push to main"] --> Gates["Parity, Secret & Env Self-Tests"]
  Gates --> BackendCI["Backend Type-Check, Route Audit, Integration Tests, Unit Tests, Ledger Check & Fresh DB Diff"]
  PR --> FrontendCI["Frontend tsc -b + Vite Build"]
  PR --> ContainerCI["Cached Docker Build + Boot / Locale / Redis Probes"]
  BackendCI --> CIGreen{"CI workflow passed on main?"}
  FrontendCI --> CIGreen
  ContainerCI --> CIGreen
  CIGreen -->|Yes| GHCR["Push Immutable Image (ghcr.io/<repo>:sha-<commit>, :staging)"]
  GHCR --> Staging["Deploy Staging (environment: staging) + check-deployment.mjs"]
  GHCR -->|Manual workflow_dispatch + approval| Prod["Validate Env + Deploy Production (environment: production) + check-deployment.mjs"]
```

---

## 2. Continuous Integration ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml))

Runs on every `pull_request` targeting `main`, every `push` to `main`, and on manual `workflow_dispatch`. Uses `concurrency` cancellation per branch/ref so superseded pushes do not waste runner minutes.

### 2.1 Job 1 — `verify` (Backend, Docs, Schemas, Database & Unit Tests)

Provisioned with real **PostgreSQL 16** (port `5433`, DB `marketplace`) and **Redis 7** (port `6379`) service containers to match local Docker Compose (`docker-compose.yml`).

| Step | Command | Failure mode caught |
|---|---|---|
| Dependency install | `pnpm install --frozen-lockfile` | Unresolved workspace packages or stale lockfile |
| Doc parity | `node scripts/check-doc-parity.mjs` | Drift across 51 Prisma models, 23 modules/routes, SYSTEM_DESIGN TOC/view map, 4 UI locales, CSP origins |
| Lockfile parity | `node scripts/check-lockfile-parity.mjs` | Package manifest edits omitted from `pnpm-lock.yaml` (breaks Docker builds) |
| Secret scan | `node scripts/scan-secrets.js --self-test` & `scan-secrets.js` | Accidental credentials, tokens, or broken scanner regexes |
| Production env self-test | `node scripts/check-production-env.mjs --self-test` | Regressions across the 18 fail-closed startup & config rules |
| Prisma client + migrations | `pnpm exec prisma generate` -> `CREATE DATABASE marketplace_test` -> `prisma migrate deploy` | Missing `DATABASE_URL` in CI, unapplied/invalid migrations |
| Fail-closed type-check | `NODE_ENV=production TELEGRAM_ENV=prod ... pnpm run type-check` | Type errors and unwired production env checks |
| Route audit | `pnpm run route-audit:check` | Unregistered auth/permission guards relative to `docs/hardening/route-baseline.json` |
| Backend integration suite | `pnpm test` (`DATABASE_URL_TEST=...marketplace_test`; one fork; `*.unit.test.ts(x)` excluded) | Real SQL, ledger, auth, RBAC, escrow, webhook, and WebSocket regressions without Prisma mocks |
| Ledger zero-sum gate | `pnpm run ledger:check` | Unbalanced `LedgerJournal` entries left by integration paths |
| Unit tests | `pnpm run test:unit` | Prisma-mocked/pure backend unit suites, integration-discovery guards, and React/DOM frontend test suites (`apps/frontend/tests`) |
| Fresh-DB schema parity | `pnpm run db:check-fresh` | Drift between `prisma migrate deploy` on an empty Postgres database and `schema.prisma` |

### 2.2 Job 2 — `frontend`

Runs `tsc -b && vite build` (`pnpm run build` inside `apps/frontend`) to validate strict TypeScript project references and production asset bundling independently of the backend service containers.

### 2.3 Job 3 — `container`

Builds the production single-container [`Dockerfile`](../../Dockerfile) with Docker Buildx + GitHub Actions cache (`scope=container-ci`), then runs four runtime contract assertions against `yekis:test`:

1. `docker image inspect` confirms entrypoint, command, and exposed port contract.
2. Bot locale bundle verification reads compiled `/app/apps/backend/dist/modules/bot/middleware/i18n.middleware.js` and `../locales/en.json` so Telegram runtime translations cannot silently disappear.
3. Entrypoint check confirms `/usr/local/bin/yekis-entrypoint` is executable and passes `sh -n`.
4. Embedded Redis & URL-parsing shell tests run `infra/docker/entrypoint-test.sh` and `infra/docker/redis-host-test.sh`.

---

## 3. Continuous Delivery ([`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml))

`Deploy` decouples **verification**, **artifact creation**, and **environment rollout**:

- **Automatic staging path (`workflow_run`):** Fires only after `CI` completes with `conclusion == 'success'` on `main`.
- **Manual promotion / smoke check path (`workflow_dispatch`):** Supports choosing `environment` (`staging` or `production`), promoting an already-built `image_tag`, or running `verify_only=true` to execute [`scripts/check-deployment.mjs`](../../scripts/check-deployment.mjs) on demand.
- **Deployment serialization:** `concurrency` per target environment has `cancel-in-progress: false` so active migrations/cutovers are never interrupted mid-flight.

### 3.1 Immutable Artifacts in GHCR

`build-and-push` logs into `ghcr.io` with `GITHUB_TOKEN` (`packages: write`) and pushes:

- `ghcr.io/<owner>/<repo>:sha-<commit>` — immutable release artifact pinned to a verified Git commit SHA.
- `ghcr.io/<owner>/<repo>:staging` — moving tag updated for staging deploys.

### 3.2 Staging Environment (`environment: staging`)

Target: shared test deployment (`vars.STAGING_BASE_URL`, defaulting to `https://yekis.app.aletcloud.com`).

1. If `secrets.ALETCLOUD_DEPLOY_WEBHOOK_URL` is configured, `deploy-staging` sends an authenticated `POST` trigger payload (`{ environment, sha, imageTag, digest }`), polls `/health` until `{"status":"ok"}` (up to 300s), and runs `node scripts/check-deployment.mjs "$TARGET_URL"`.
2. If the webhook secret is not yet provisioned (e.g., when AletCloud redeploys are driven via AletCloud GitHub integration or MCP `redeployApp`), the job still publishes the verified GHCR image cleanly and prints a concise GitHub Job Summary with the digest and manual smoke-check command.

### 3.3 Production Environment (`environment: production`)

Production deploys **never auto-trigger on push**. They require:

1. Manual `workflow_dispatch` with `environment=production`.
2. Required reviewer approval configured on the GitHub **`production`** environment.
3. Passing `node scripts/check-production-env.mjs --self-test` (and `--file` validation against `secrets.PRODUCTION_ENV_FILE` when provided).
4. Configured `secrets.PRODUCTION_DEPLOY_WEBHOOK_URL` and `vars.PRODUCTION_BASE_URL`, followed by `/health` stabilization polling and `node scripts/check-deployment.mjs "$PRODUCTION_BASE_URL"`.

---

## 4. Required GitHub Configuration

Configure under **Repository Settings → Environments**:

| Environment | Protection / Reviewer Rule | Secrets | Variables |
|---|---|---|---|
| `staging` | `main` branch deployment policy | Optional: `ALETCLOUD_DEPLOY_WEBHOOK_URL`, `ALETCLOUD_DEPLOY_WEBHOOK_TOKEN` | Optional: `STAGING_BASE_URL` (default `https://yekis.app.aletcloud.com`) |
| `production` | Required reviewers + `main` branch only | `PRODUCTION_DEPLOY_WEBHOOK_URL`, optional `PRODUCTION_DEPLOY_WEBHOOK_TOKEN`, recommended `PRODUCTION_ENV_FILE` | `PRODUCTION_BASE_URL` (HTTPS origin, no trailing slash) |

---

## 5. Pre-Deploy Database Safety, Bot Cutover & Rollback

1. **Before schema/migration rollouts:** Back up the target PostgreSQL database (`pg_dump -Fc`) and review additive migration SQL (`apps/backend/prisma/migrations`). Never run dev-only scripts (`ledger:repair-dev`, `purge-demo-data`, `db:seed`) against remote databases; all destructive scripts enforce `_dbGuard.ts`.
2. **Single Telegram bot webhook constraint:** Because `@ye_kis_bot` only registers one webhook URL at a time ([`ALETCLOUD_DEPLOYMENT.md`](./ALETCLOUD_DEPLOYMENT.md) §12.6), pause or stop `staging` before cutting over `production` with the same bot token.
3. **Post-deploy behavioral checks:** After container health stabilizes and `check-deployment.mjs` passes **11/11**, run `node scripts/e2e-onboarding.mjs <url>` and `node scripts/e2e-object-store.mjs <url>` when verifying auth or S3 changes.
4. **Rollback:** Re-deploy the previous known-good immutable tag `ghcr.io/<owner>/<repo>:sha-<prev>` via `workflow_dispatch` (`image_tag=sha-<prev>`) or AletCloud deployment history; only forward-fix schema migrations with reversible SQL (never edit applied migrations).
