# Yekis API & Route Test Suite

This directory provides both **interactive/CLI API collections** (Bruno and Postman v2.1) and an **automated live HTTP verification suite** covering all **232 routes** in `docs/hardening/route-baseline.json`.

## Contents

| Path | Purpose |
|---|---|
| `route-catalog.mjs` | Single source of truth for all 232 routes, auth rules, sample payloads, and status contracts. |
| `generate-collections.mjs` | Regenerates `bruno/` and `postman/` from `route-catalog.mjs` so they never drift. |
| `verify-routes.mjs` | Automated live HTTP runner: security headers, 232-route fail-closed matrix, granular staff RBAC, step-up auth, and end-to-end workflows. |
| `bruno/` | Bruno collection (`.bru` files + `Local` / `Staging` environments). |
| `postman/` | Postman Collection v2.1 (`Yekis.postman_collection.json`) + `Local` / `Staging` environments (works in Postman and Newman). |
| `reports/` | Generated JSON and Markdown test reports (gitignored). |

## 1. Automated Live Verification (`verify-routes.mjs`)

### Self-contained local mode (recommended)
Starts an ephemeral `buildApp()` instance on `127.0.0.1:0` against the dedicated `_test` database (`DATABASE_URL_TEST`), creates isolated temporary role accounts, tests all 232 routes + granular staff RBAC + step-up auth + full end-to-end marketplace workflows, and cleans up all test rows afterwards:

```powershell
pnpm api:verify:ephemeral
```

To also run Newman against the ephemeral server:

```powershell
cd apps/backend; npx tsx ../../api-tests/verify-routes.mjs --ephemeral --newman
```

### Against an already-running local or staging server
Passive + auth matrix only (safe against any non-prod or prod host):

```powershell
node api-tests/verify-routes.mjs --target http://127.0.0.1:4000
```

Full matrix + authenticated write workflows (refused automatically on production hostnames):

```powershell
$env:API_TEST_PASSWORD = $env:SEED_DEMO_PASSWORD
node api-tests/verify-routes.mjs --target http://127.0.0.1:4000 --allow-writes
```

Reports are written to `api-tests/reports/latest-api-verification.json` and `api-tests/reports/latest-api-verification.md`.

## 2. Running in Bruno

1. Open **Bruno** -> **Open Collection** -> select `api-tests/bruno`.
2. Choose the **Local** (`http://127.0.0.1:4000`) or **Staging** environment.
3. Fill `demoPassword` in your local environment (matching `SEED_DEMO_PASSWORD` after running `pnpm --filter backend dev:accounts` — never commit real passwords).
4. Run `01 - Auth & Verification/Login (Client)`, `Login (Freelancer)`, and `Login (Admin)` to populate `clientToken`, `freelancerToken`, and `adminToken` automatically.

Or via Bruno CLI (`@usebruno/cli`):

```powershell
cd api-tests/bruno
bru run 00-Health-and-Public --env Local
```

## 3. Running in Postman / Newman

1. Import `api-tests/postman/Yekis.postman_collection.json` and `api-tests/postman/Yekis.Local.postman_environment.json` into Postman.
2. Set `demoPassword` in the environment (matching `SEED_DEMO_PASSWORD`).
3. Or run the public/auth smoke checks via Newman:

```powershell
newman run api-tests/postman/Yekis.postman_collection.json `
  -e api-tests/postman/Yekis.Local.postman_environment.json `
  --folder "00 - Health & Public"
```

## 4. Parity Gate

Whenever backend routes change and `docs/hardening/route-baseline.json` is updated, update `api-tests/route-catalog.mjs`, regenerate the collections, and verify parity:

```powershell
node api-tests/generate-collections.mjs
node scripts/check-api-collection-parity.mjs
```
