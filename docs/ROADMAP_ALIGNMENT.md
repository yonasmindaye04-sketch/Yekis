# Roadmap ↔ Codebase Alignment

**Generated:** 2026-11-09
**Codebase HEAD:** `a15177e` (rows re-verified against `7babd4b` + the 2026-11-10 code pass)
**Baseline document:** *Master Engineering & Product Roadmap (Revised)* — Revision 2, July 2026
**Companion:** `docs/DOCUMENT_UNIFICATION_2026-11-09.md` (decision-by-decision map across all three documents)

**Rule:** the Roadmap is the **intent baseline**; the **codebase is the truth** for implementation status. Every row below was verified against `apps/backend/src`, `apps/backend/prisma/schema.prisma`, `apps/frontend/src`, and `.github/workflows`. Where the code diverges from a Roadmap decision, the divergence is **stated** rather than silently reconciled.

> **2026-11-10 code pass.** The rows marked **Implemented** below moved there in this pass and are the
> code-only items from the not-started / partial list: 2FA on withdrawals, the 10-year audit
> retention, the PDPP data-subject tooling, the armed cooling-off right, and the
> breach-notification response chain. The stale fee copy across the marketing and fiscal
> surfaces was corrected at the same time.

> **2026-12-15 targeted staff-action reconciliation.** The admin router now has **35 registrations**
> (**21 GET**, **13 POST**, **1 DELETE**), **13** of them behind the five-minute fresh-auth gate, and the
> canonical permission matrix has **32** keys. `POST /api/v1/admin/users/:userId/message` sends one
> queued, auditable notice to one member and reaches the in-app inbox plus configured email,
> Telegram and Web Push channels; `users.message` is available to `SUPER_ADMIN`, legacy `ADMIN`,
> `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER` and `SUPPORT`.
> `DELETE /api/v1/admin/users/:userId` is the full-access-only compliant closure/pseudonymisation
> path (`users.delete`); it requires a mandatory reason, refuses staff targets, and returns
> structured blockers before any erasure mutation when live obligations are detected. It fails
> closed on storage and on a changed account: an uploaded copy that cannot be deleted leaves the
> account open for a retry, and the account transition commits together with the mandatory
> `PRIVACY_DATA_ERASED` row, so a successful closure always has completion evidence. These are
> implementation states, not legal approval: counsel sign-off on the exact retained-field list
> remains open (`docs/COMPLIANCE_BLOCKERS.md` #8).

**Status labels**

| Label | Meaning |
|---|---|
| **Implemented** | Verified present and functional in the codebase |
| **Partial** | Present but incomplete, narrowed, or gated off by default |
| **Stub / Mock** | Typed interface exists; the implementation throws or returns mock data |
| **Blocked — External** | Requires a human, a vendor, a regulator, or a credential |
| **Not Started** | No code exists |
| **Divergence** | Roadmap and code disagree; both positions are stated |

---

## Phase 0 — Pre-Conditions & Foundations (Weeks 1–6)

### Legal & Compliance [BLOCKING]

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Engage an Ethiopian law firm — formal brief (ToS, Service Agreement, KYC/AML framework, PDPP, payment-facilitator classification) | Blocked — External | No engineering deliverable. `docs/COMPLIANCE_BLOCKERS.md` #10 tracks it |
| Confirm AML Proclamation number (provisional No. 1387/2025) | Blocked — External | Same |
| Determine platform classification under NBE Directives | Blocked — External | Same |
| Fayda ID API access — begin formal application | Blocked — External | Code side complete: `src/modules/kyc/fayda.client.ts` implements the interface with a deterministic mock; the staff review queue ships in the ops console (`pages/KycQueue.tsx`) |
| ECA registration as Data Controller (PDPP No. 1321/2024) | Blocked — External | — |
| Appoint a DPO (PDPP Art. 37) | **Blocked — External** — **Deferred — appointed in a later phase** | The DPO is **not** appointed for the MVP. The launch proceeds without one, and the appointment is scheduled for a later phase, before the volume at which PDPP Art. 37's triggers (large-scale monitoring / large-scale special-category processing) are actually met. Until then the founder holds the data-protection responsibility informally |
| **Decide the KYC tier model** (3-tier vs. deliberately simplified single-tier) | **Implemented** | The explicit decision now exists: `TIN_FEATURE_ENABLED=false` + `requireKycVerified(env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1")` (`escrow.routes.ts:351`). Tier 2/TIN deferred to Phase 4. Recorded in `docs/DECISIONS.md` → *Holding TIN Requirement for MVP* |
| Confirm certified-translation requirement for the Service Agreement | Blocked — External | — |
| Register the ROPA (PDPP Art. 33) | Blocked — External | Roadmap marks it COMPLETE (drafted); execution timestamp still outstanding |
| Scope the DPIA requirement | Blocked — External | — |
| Draft subprocessor DPAs (Fayda, cloud, Telebirr, CBE) | Blocked — External | **Scope corrected 2026-11-12:** the list is **Fayda ID, the cloud provider, Telebirr, CBE Birr and M-Pesa** — Chapa is removed (PAY-002) and M-Pesa joins the gateway list because it is an approved rail (PAY-003 reversed). The DPAs themselves are still not executed |
| Confirm minimum contractual age | **Implemented (pending counsel)** | `MINIMUM_CONTRACTING_AGE = 18` (`env.ts:256`), enforced at registration (`auth.service.ts:76`) |
| Scope insurance (cyber liability + fidelity bond) | Blocked — External | — |
| Escrow bank custodian structure [DEFERRED] | Blocked — External | `docs/COMPLIANCE_BLOCKERS.md` #1. The internal ledger already governs escrow state, so this does not block MVP |

### Product & Design Decisions [BLOCKING]

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Lock escrow architecture — Telebirr + CBE approved, **no Chapa**, bank-custodian deferred | **Implemented** — **Decided 2026-11-12** | **Approved collection rails: Telebirr, CBE Birr and M-Pesa.** Chapa is removed from the architecture, the application layer and the database enum (the `CHAPA` enum value is inert residue only). The bank-custodian structure stays deferred as FIN-001. **Code status:** the app layer exposes exactly these three (`schemas.ts`, `escrow.routes.ts`, `topup.routes.ts`), but **only Telebirr has a working adapter** — CBE and M-Pesa are throwing stubs. **Both are handled MANUALLY in the meantime:** choosing CBE Birr or M-Pesa in the wallet goes straight to the manual transfer flow with that rail's instructions, instead of attempting a checkout the backend would refuse with `PROVIDER_NOT_AVAILABLE` |
| **Lock launch categories (4–6 subcategories)** | **Implemented** — **Decided 2026-11-12 — ten at launch, NOT a ceiling** | `LaunchCategory` now carries **ten** subcategories: the original six (Web & Mobile App Development, Graphic Design & Branding, Digital Marketing, Content & Copywriting, Translation & Localization, Data Processing) plus **Video Production, Accounting & Bookkeeping, Legal Research and Data Analytics**. The three additions are the Roadmap's own Phase-4 second-sector candidates; Data Analytics extends the existing data taxonomy. Implemented in `schema.prisma` (migration `20261112120000_launch_categories_ten`), `src/schemas.ts`, `packages/schemas/src/index.ts`, the frontend category maps, and the `categories` dictionary in all four languages. **Ten is the launch list, not a limit.** The enum grows by additive migration (`ALTER TYPE ... ADD VALUE`), so more subcategories can be added at any time without rewriting a single existing row |
| **Lock take-rate & fee split — "10% platform fee (recommended: 5% from freelancer / 5% from client)"** | **Implemented** — **Decided 2026-11-12 — 7%** | **7% general platform fee, no client surcharge**, plus a **0.5% payment/disbursement provider fee**: the platform's overall take on a transaction is **7.5%**, the freelancer keeps **92.5%**. `PLATFORM_FEE_RATE_FREELANCER = 0.07`, `PLATFORM_FEE_RATE_CLIENT = 0`, `PAYMENT_PROVIDER_FEE_RATE = 0.005`. The Roadmap's "10%, split 5%/5%" wording is superseded |
| **Hire a bilingual (Amharic + English) content writer** | **Implemented** — **Decided 2026-11-12 — founder + Gemini** | Content is authored by the founder (bilingual Amharic/English) with Gemini as the second-language assistant. No external hire. **Review rule:** Gemini output is reviewed by the founder before it reaches users — the assistant drafts, the founder signs off. The Amharic strings already in `i18n.ts` carry signs of unreviewed machine translation, which is exactly what this rule exists to prevent |
| Decide native app vs. web-first launch | **Implemented** | Web-first. Browser SPA + Telegram Mini App + Telegram Bot. No native app |

### Engineering Setup [PARALLEL]

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Version control & branching strategy | **Implemented** | Git monorepo; `main` + `design/landing-v2`, `design/ops-console`, `hardening/phase0` branches |
| Create developer accounts — sandbox credentials (Telebirr, Safaricom, CBE, EthSwitch) | Blocked — External | No live sandbox credential is configured in the repo |
| Select & provision infrastructure (Ethio Telecom Cloud / Safaricom Ethiopia; dev/staging/prod) | Partial | Local Docker Compose stack exists (postgres, redis, minio, opensearch). No staging or production environment; Ethiopian residency is a launch blocker |
| Confirm CBE integration path (Star Pay vs. classic CBE Birr merchant flow) | Blocked — External | PAY-004, unchanged since 2026-08-26 |
| Execute the cloud vendor DPA | Blocked — External | — |
| **Define tech stack — React + Next.js, Node/Go, PostgreSQL + pgaudit, Redis, Ethiopian S3-compatible storage** | **Implemented** — **Decided 2026-11-12 — the stack in the codebase** | **React 19 + Vite** (not Next.js — no SSR/router framework), **Node + Express + TypeScript** (not Go), **PostgreSQL + pgaudit** (`infra/postgres`), **Redis + BullMQ**, **MinIO / S3-compatible object storage** (`src/lib/objectStore.ts`). **Still outstanding:** the storage is not Ethiopian-hosted (PDPP Art. 22 residency is a launch blocker) |
| **Set up CI/CD — auto-run tests on every PR, block merge on failure** | **Partial** | `.github/workflows/ci.yml` runs the doc-parity check, secret scan, backend type-check, route-audit baseline gate, backend `pnpm test`, fresh-database check, and the frontend production build on every PR. **Gaps:** the frontend job runs *build only* (no frontend tests exist — zero test files, no runner), there is no frontend lint check, no migration-validation gate, no dependency scan, and `.github/workflows/deploy.yml` is a **placeholder** with no deploy steps |
| Configure monitoring & alerting (Sentry, uptime) | Partial | `SENTRY_DSN` exists in `env.ts`; no uptime monitor, no alerting on the financial reconciliation paths |
| Design backup & DR from day one; test in Phase 1 | **Not Started** | No backup schedule, no restore procedure, no RTO/RPO. `docker-compose.yml` has local volumes only |

**Phase 0 DoD** ("law firm engaged and all open legal questions answered in a written memo") — **Blocked — External**: not met. The **engineering** sub-DoD ("all engineers can clone the repo, run the app locally, push a feature branch") is **Implemented** (met).

### Phase 0 decision log — resolved 2026-11-12

Twelve open Phase 0 / Phase 1 questions were answered by the founder on 2026-11-12 and are now recorded here. Each row states the decision and then the **code status**, which is not always the same thing.

| # | Decision | Decided | Code status after the change |
|---|---|---|---|
| 1 | Bilingual content writer | Founder (Amharic + English) + Gemini as the second-language assistant | No code. Quality control is manual — flagged below |
| 2 | Escrow architecture | **Telebirr, CBE Birr and M-Pesa** are the approved collection rails; Chapa removed; bank-custodian deferred as FIN-001 | App layer exposes exactly those three. Only Telebirr has a working adapter |
| 3 | DPO (PDPP Art. 37) | The founder appoints themselves | No code. Independence question flagged below |
| 4 | Subprocessor DPAs | Scope: Fayda ID, cloud provider, Telebirr, CBE Birr, M-Pesa (Chapa removed) | No code. DPAs still not executed |
| 5 | Launch categories | **Ten** subcategories | Implemented — schema + migration + validation + 4-language i18n |
| 6 | Take-rate and fee split | **7% platform commission, 0% client surcharge**, + 0.5% provider fee = **7.5% total take** | Implemented |
| 7 | Tech stack | The stack already in the codebase: React + Vite, Node + Express + TypeScript, PostgreSQL + pgaudit, Redis + BullMQ, MinIO/S3 | Already true. Ethiopian hosting still outstanding |
| 8 | M-Pesa | **Added** as an approved rail — supersedes Master Design `PAY-003` | Approved, but the adapter is still a throwing stub |
| 9 | Fee engine | Three components; overall take **7.5%**, freelancer nets **92.5%** | Implemented |
| 10 | Withholding tax | **Deferred.** The statutory deduction is commented out; withholding is 0 | Implemented — the block is commented out, rates and flag preserved |
| 11 | Auto-release cron | **7 days**, with the 24-hour warning | Implemented; the local `.env` was corrected from 5 to 7 |
| 12 | Helpdesk | The **native in-app support desk** is the helpdesk — no third-party vendor | **Implemented** — True. SLAs are not enforced in code |

#### Caveats on the decisions above

These are the points where a decision was made but something about it still deserves a second look. None of them blocks the launch; all of them are recorded rather than quietly closed.

| # | Caveat |
|---|---|
| 1 | **Content quality.** Gemini output needs the founder's review before it reaches users, and the existing Amharic strings in `i18n.ts` show machine-translation artefacts. A content-review pass on the four languages is worth doing before launch |
| 2 / 8 | **Two of the three approved rails have no working adapter.** CBE and M-Pesa both throw `PaymentProviderUnavailableError`. The decision makes them *approved*; it does not make them *working*. Safaricom merchant credentials and the CBE integration path (PAY-004) are still the blockers |
| 3 | **DPO independence.** PDPP Art. 37 contemplates a DPO appointed for a public authority, for large-scale monitoring, or for large-scale special-category processing. A founder acting as DPO is the cheapest way to satisfy the appointment requirement, but it is the opposite of independence. Worth a line in the counsel memo |
| 4 | M-Pesa joining the gateway list means a fifth subprocessor DPA that did not exist before |
| 9 | The provider fee is now collected at release rather than at cash-out, so the freelancer's wallet already reflects it. The platform therefore carries Telebirr's own B2C cash-out charge out of its 7.5% take rather than passing it on. That is the intended reading of "the overall payment will be 7.5%", but it moves a real cost from the freelancer to the platform |
| 12 | **No SLA enforcement.** The Roadmap asks for "disputes within 3 business days, general support within 24 hours". There is no SLA timer, no escalation and no auto-close in the code. The desk exists; the SLA does not |

---

## Phase 1 — Build The MVP (Weeks 7–22)

The Phase 1 rule is "build only what is necessary for the trust loop": Register → KYC → Post Job → Bid → Contract → Escrow → Deliver → Accept/Dispute → Payout.

### Engineering — Core Backend

| Roadmap item | Status | Evidence / note |
|---|---|---|
| User registration & login — email + phone OTP, language preference on the record | **Implemented** | `User.languagePreference`; email/password + email OTP (the onboarding channel) + phone OTP + Google/Apple/Facebook/Telegram OAuth + Telegram Mini App. The signup proof is sent over **email** (`POST /api/v1/auth/email/code` → `POST /api/v1/auth/email/verify`, then `registerUser` adopts the proof onto `User.emailVerified` / `User.emailVerifiedAt`), because the SMS provider has no key on a hosted test deployment; `GET /api/v1/auth/verification/channels` tells the client which channels the host can actually deliver. **Sign-in takes an address or a number** (`identifier` / `email` / `phone`, normalised to `+251…` before the lookup), and **the number is optional at registration**: an account created from an address alone is given the reserved `+2510…` placeholder number the federated sign-ins use, and can use the platform immediately but cannot receive a payout until a number is claimed for it |
| Role system — CLIENT / FREELANCER / BOTH | **Implemented** | `User.role` |
| Session management — JWT + refresh tokens, secure cookie storage | **Implemented** | `JWT_ACCESS_TTL = "1h"`, `JWT_REFRESH_TTL = "30d"` (`env.ts:43-44`). The Playbook's "24h access / 7d refresh" is stale. Staff sessions are additionally capped at 12 h (`auth.service.ts:342`) |
| 2FA (SMS OTP) optional at MVP, **mandatory for withdrawals** | **Implemented** | A withdrawal requires an SMS approval code for **that** payout (`POST /api/v1/escrow/wallet/withdraw/otp` → `otpCode` on `POST /wallet/withdraw`). The code is consumed when the payout completes, so one code cannot authorise two payouts. `PhoneVerificationCode.purpose` scopes it, so a phone-verification code cannot approve a payment. `requireFreshAuth(300)` remains as well |
| **Hard Block System — unverified users blocked from withdrawing, changing profile, bidding, receiving payments** | **Partial / Divergence** | 7 routes gated by `requireKycVerified` (`src/middleware/hardBlock.ts`): job create (`jobs.routes.ts:77`), proposal create (`jobs.routes.ts:219`), gig create/update/order/order-fund (`gig.routes.ts:128,154,255,285`), withdrawal (`escrow.routes.ts:351`). **Profile editing is deliberately NOT gated** (`profile.routes.ts:59`) — it was removed because gating it blocked onboarding. The duplicate `src/middleware/requireKycVerified.ts` (0 importers) has been **deleted**; the live guard is `hardBlock.ts` |
| Age / contractual-capacity gate | **Implemented** | `MINIMUM_CONTRACTING_AGE = 18` |
| KYC document upload (National ID / Passport / Driver's Licence) to encrypted object storage | **Implemented** | 15 MB chat cap; KYC documents stored outside PostgreSQL. Object versioning / object lock / retention are production config tasks (`docs/COMPLIANCE_BLOCKERS.md` #7) |
| Fayda ID integration + manual review fallback | **Stub / Mock** | `fayda.client.ts` mock; dedup policy explicit (`kyc.service.ts:46-54`); staff review queue ships |
| Tiered KYC model — Tier 1 / Tier 2 / Tier 3 | **Implemented** | `KycTier` enum + transitions. MVP runs **simplified single-tier** (see Phase 0) |
| **Unique Customer ID (UCID)** assigned at KYC completion; all transactions linked to the UCID | Partial | `User.ucid` exists (`schema.prisma:182`). **Transactions link to `User.id`, not the UCID**; the direct-chat lookup by UCID was removed on 2026-12-09 because it disclosed account existence |
| Fayda-based biometric deduplication | **Stub / Mock** | Dedup logic is implemented against the mock's deterministic biometric ID |
| KYC state machine + notifications on each change | Partial | `PENDING → UNDER_REVIEW → VERIFIED / REJECTED` implemented. `docs/hardening/UX-AUDIT.md` F-11 notes no user notification fires on VERIFIED/REJECTED |
| PEP screening on KYC submission | **Stub / Mock** | `pep.client.ts` + mock watchlist; server refuses production boot with a mock provider |
| Periodic KYC refresh job | **Implemented** | `kyc-refresh` queue, daily; sets `periodicReviewPending` without revoking `VERIFIED` |
| Job posting (title, category, description, budget range, milestones, deadline) | **Implemented** | The publish form builds any number of suggested milestones (title, amount, due date). `PATCH /api/v1/jobs/:jobId` edits an `OPEN` brief; the plan must fit the budget range and the brief locks at `IN_PROGRESS` |
| Proposal submission (cover letter, timeline, price, milestone breakdown) | **Implemented** | Serializable acceptance prevents multiple winners |
| Proposal review — shortlist, message, accept | **Implemented** | — |
| Category & search — filter by category, budget, delivery time; pagination | **Implemented** | OpenSearch with a PostgreSQL fallback (`searchIndex.service.ts`) |
| Mask contact information in pre-contract messaging | **Implemented** | Multi-script anti-circumvention engine (Fidel numerals, spelled words, obfuscation, leetspeak) |
| Off-platform solicitation policy in the ToS with real enforcement | Partial | ToS text ships; the enforcement consequence (warning → suspension) is not a code path |
| Monitor circumvention patterns → moderation queue | **Implemented** | Flags surface in the ops console risk queue |
| Auto-generated Service Agreement PDF on proposal acceptance | **Implemented** | `generateServiceAgreementPdf`, template version pinned |
| Language / authoritative-version handling for the contract | Partial | Bilingual copy exists; the certified-translation requirement is still a counsel question (Phase 0) |
| Digital acceptance — both parties accept, timestamped, immutable | **Implemented** | `clientAcceptedAt` / `freelancerAcceptedAt` |
| Contract storage — immutable, associated with both parties and the job | Partial | `documentStoragePath` + `templateVersion`; immutable WORM storage is a production config task |
| Escrow state machine | **Implemented — ESC-003 resolved 2026-11-09** | Both funding paths land in `ESCROW_HELD`: external payment (`POST /escrow/fund`, Telebirr) via the signed webhook, and wallet funding (`POST /escrow/fund-from-wallet`) via the shared `placeEscrowHold()` helper. The freelancer is credited only by `releaseMilestoneFunds()` — on client acceptance, the 7-day auto-release, or a staff dispute resolution. Delivery, the 24 h warning, the auto-release timer, and dispute all work identically on both paths. The same bypass on the gig path was fixed the same way |
| Payment Integration (Telebirr) — initiate, callback, verify HMAC signature, sandbox test | **Implemented** | C2B Web Checkout with native Node RSA-PSS signing, Redis fabric-token cache, body-embedded signature verification, mock fallback |
| Payment Integration (M-Pesa) — secondary/fallback gateway | **Implemented** — **Approved rail (2026-11-12) — implementation still a stub** | **M-Pesa is an approved payment rail**; Master Design `PAY-003` ("M-Pesa is not part of the approved payment architecture") is **superseded**. The app layer already exposes it (`schemas.ts`, `escrow.routes.ts`, `topup.routes.ts`, `env.MPESA_CHECKOUT_ENABLED`), but `mpesa.client.ts` **always throws `PaymentProviderUnavailableError`** and `verifyWebhookSignature` returns `false` until Safaricom supplies the merchant API, callback contract and credentials. The stub must not be deleted — it is the integration point the decision keeps alive. **In the meantime the rail is manual:** choosing M-Pesa in the wallet switches straight to the manual transfer flow with the account details and a receipt upload for staff verification |
| Payment Integration (CBE Birr) — tertiary option | **Stub / Mock** | `cbe.client.ts` always throws. PAY-004 path unconfirmed. CBE is an **approved** rail, so this is the larger of the two remaining build gaps |
| **Fee engine — freelancer net, platform fee, provider fee** | **Implemented 2026-11-12** | Three components, all routed by `calculateFees()` on the transaction gross: **platform commission 7%** (`PLATFORM_FEE_RATE_FREELANCER`), **provider/disbursement fee 0.5%** (`PAYMENT_PROVIDER_FEE_RATE`), **withholding 0** (deferred — see below). The freelancer nets **92.5%** and the platform's overall take is **7.5%**. The provider fee used to be a hardcoded `0.005` literal charged at cash-out (`AUDIT_FINANCE_WORKERS.md` L-3); it is now computed once at release and routed to `REVENUE-DISBURSEMENT-FEES`, so the take is one visible number instead of a surprise at withdrawal |
| Three-pool financial ledger (LED-001) | **Implemented** | `PlatformOperatingAccount`, `PlatformFeeCredit`, `LedgerAccount` / `LedgerJournal` / `LedgerEntry` with a zero-sum invariant |
| Atomic milestone release + revenue recognition (LED-002) | **Implemented** | `releaseMilestoneFunds` (`escrow.service.ts:797-890`) runs one `prisma.$transaction` crediting the wallet, the operating account, `PlatformFeeCredit`, and the double-entry journal |
| **Withholding tax logic — 3% with TIN / 30% without, on payouts ≥ ETB 10,000** | **Implemented** — **Decided 2026-11-12 — deferred, code commented out** | The statutory deduction is **commented out** in `calculateFees()` and withholding is held at **0**. The rates (`WITHHOLDING_RATE_WITH_TIN = 0.03`, `WITHHOLDING_RATE_WITHOUT_TIN = 0.3`) and the threshold (`WITHHOLDING_THRESHOLD_MINOR = 1_000_000` = ETB 10,000) stay in `env.ts`, and the `TIN_FEATURE_ENABLED` flag stays as the switch. Reason: the ERA remittance channel, form numbers, filing frequency and responsible party are unconfirmed (TAX-002), and deducting an unverified statutory amount from freelancer payouts before the accountant confirms would take money from workers on the strength of a guess |
| **Auto-release cron — 5 days after submission, notify 24 h before** | **Implemented** — **Decided 2026-11-12 — 7 days** | `AUTO_RELEASE_WINDOW_DAYS` defaults to **7** (`env.ts`), matching Master Design Service Agreement Clause 2.2(b). The 24-hour warning is scheduled 24 h before it, and the two delays are exactly one day apart (asserted in `tests/escrow-wallet-funding-semantics.test.ts`). The Roadmap's "5 days" is superseded. **Also fixed:** the local `apps/backend/.env` had `AUTO_RELEASE_WINDOW_DAYS=5`, which contradicted the code default and the clause — it is now `7` |
| Wallet system — internal balance, withdraw to Telebirr/CBE, minimum floor TBD | **Implemented** | Telebirr B2C disbursement is live with automatic wallet rollback. No minimum/maximum/cap/cooldown exists (`docs/hardening/UX-AUDIT.md` row 11) |
| TMS AML rule engine — structuring, velocity, pass-through, wallet mismatch | **Implemented** | `TMS_STRUCTURING_TOTAL_THRESHOLD_MINOR = 50_000_000` (500k ETB) / 168 h / min 2; velocity >3× the 90-day baseline with an absolute floor of 6 releases; round amounts ≥3 × 10k ETB; pass-through window 24 h |
| Compliance review queue + file an STR with the FIC within 24 h | Partial | The queue and the 24 h SLA clock (`strDeadlineAt`, `STR_SLA_BREACH`) are implemented. **The platform records a human filing; it does not submit to the FIC** |
| Dispute Stage 0 prevention (job wizard + on-platform reminder) | **Not Started** | No template-based job-creation wizard |
| Dispute Stage 1 — direct negotiation, 7-day countdown | **Implemented** | `STAGE_1_NEGOTIATION` |
| Dispute Stage 2 — auto-compiled evidence package, categorised dispute types | **Implemented** | Evidence bundle with SHA-256 hashed JSON |
| Dispute Stage 3 — mediator queue with a 3–5 day recommendation | **Implemented** | `DISPUTE_MEDIATOR` role, atomic queue claiming, arbitration award application. The **people** (2 trained mediators) are a Phase 0/1 hiring item |
| Dispute Stage 4 — AACCSA escalation mechanics | **Not Started** | The arbitration *stage* exists in the state machine; the operational AACCSA procedure is not written down |
| Immutable audit log, 10-year retention | **Implemented** | `AuditLog.retentionUntil` is NOT NULL and stamped at write time as `createdAt + AUDIT_RETENTION_YEARS` (default 10 years). A daily `audit-purge` worker calls the `SECURITY DEFINER` function `purge_expired_audit_logs()`, which deletes a row only when **both** its stamp has expired **and** it is at least ten years old — so a misconfigured retention period cannot shorten a statutory obligation. The application role keeps no `DELETE` privilege on the table; it is granted `EXECUTE` on the function only. `docs/COMPLIANCE_BLOCKERS.md` #7 (WORM storage and the least-privilege grant verification remain open) |
| WORM storage — pgaudit + append-only partitioned tables | Partial | pgaudit image exists in `infra/postgres`; grants/`AuditLog` revokes unverified after deployment; no partition enforcement |
| Consent management — granular unbundled checkboxes, stored timestamps | **Implemented** | 5 fields (`src/schemas.ts:134-141`): `kycDataProcessing` + `financialDataProcessing` required, `platformNotifications` / `marketingCommunications` / `analytics` optional. `ConsentRecord` rows are written |
| **Data Erasure Tooling** — wipe marketing data, photos, chat; preserve AML data | **Implemented** | `POST /api/v1/users/me/erasure` (fresh auth) and the full-access-only `DELETE /api/v1/admin/users/:userId` (fresh strong auth, `users.delete`, mandatory 20–1000-character reason; staff targets forbidden) share the same erasure service. It destroys eligible personal content, including chat-attachment bytes in the object store and its local-disk fallback, closes the account (suspended, sessions revoked), and pseudonymises rather than physically deleting the `User` row. It retains identity/KYC evidence, wallet/payment and ledger records, the audit and transaction-monitoring trail, consent history, contracts/milestones/disputes/evidence, moderation records, reviews written about the user, and **gig-order transactions, settlement status and deliverable hashes**; consent is revoked by a new `granted: false` row, never deleted. `409 ERASURE_BLOCKED` refuses the whole operation while money or an obligation is live. The structured blockers are `WALLET_BALANCE`, `PENDING_PAYOUT`, `PENDING_TOPUP`, `ACTIVE_CONTRACT`, `OPEN_DISPUTE` and `ACTIVE_GIG_ORDER`; a gig order in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` must be completed or cancelled. After successful erasure, the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared while the retained gig-order evidence remains, and a gig with orders is scrubbed/archived. The admin path records actor, target, reason and blocker evidence (`ADMIN_USER_DELETION_REQUESTED`, `ADMIN_USER_DELETION_BLOCKED`, `ADMIN_USER_DELETION_FAILED`, `PRIVACY_DATA_ERASED`, `ADMIN_USER_DELETED`). The blocker check is a preflight refusal before erasure begins and runs again inside the final transaction; an uploaded copy that cannot be deleted leaves the account open for a retry, and the account transition commits together with the mandatory `PRIVACY_DATA_ERASED` row, so a successful closure always has completion evidence. `GET /api/v1/users/me/export` returns the complete archive. The retained-field list still needs counsel sign-off (`docs/COMPLIANCE_BLOCKERS.md` #8) |
| Breach notification workflow — 72 h, detect → contain → notify ECA → notify users → file | **Partial — response chain implemented** | `src/lib/breachAlert.ts` now runs the whole chain: it **contains** (revokes every affected user's sessions by bumping `sessionVersion`), **notifies staff** in-app/SMS/Telegram, **notifies affected users** one message each, **records** the incident in the audit log, starts the **72-hour clock**, and **prepares the ECA filing** as a template with the PDPP-required fields filled in. `POST /api/v1/admin/incidents/breach` opens one and `GET /api/v1/admin/incidents/breaches` lists them with the deadline. Still human: the ECA has no API, so the filing is submitted by a person; and detection is staff-confirmed rather than automated |
| Backup & DR test against a restored environment; confirm RTO/RPO | **Not Started** | — |

### Engineering — Frontend

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Bilingual (Amharic/English) toggle on first screen | **Implemented** | 4 languages (`en`/`am`/`om`/`ti`), **598 leaf keys** each, 41 nested objects, exact parity |
| KYC upload & status screen with tier guidance | **Implemented** | `BrowserVerification.tsx` |
| Client job posting wizard — category selector, milestone builder | Partial | The inline publish form has a category selector and a multi-row milestone builder, and an `OPEN` brief can be edited in place. The **step-by-step wizard** does not exist |
| Freelancer browse & bid — job board with filters, proposal form | **Implemented** | — |
| Contract view with digital signature confirmation | **Implemented** | — |
| Escrow dashboard — per-milestone status indicator, countdown, Accept/Release + Raise Dispute | **Implemented** | — |
| Milestone submission — files, links, text | **Implemented** | 15 MB attachment cap (`chat.routes.ts:69`); the Playbook's 50 MB is stale |
| Dispute flow — structured form, evidence thread, mediator recommendation | **Implemented** | — |
| User profile — verified badge, rating, portfolio, on-time rate, double-blind reviews | **Implemented** | Bayesian rating averages; blind reviews reveal after 14 days via the `review-reveal` queue. Profile Studio (curated template/accent/section builder, draft/publish and revision history, same-origin media, moderation and PDPP coverage) is implemented on top of the published profile snapshot; see `docs/SYSTEM_DESIGN.md` §9.12 |
| Wallet & withdrawal — balance, destination, transparent withholding before confirm | **Implemented** | The ops console fee breakdown shows the 7% commission and the 0.5% provider fee separately, totalling the **92.5%** net; `FeesPage.tsx` shows the same, and the stale "2% WITHHOLDING" copy is gone (withholding is deferred, 0%) |
| Notifications centre — in-app list, SMS for critical events | Partial | In-app notifications ship; the SMS worker client exists but no production credentials |
| Mobile-first, bandwidth-first — Lighthouse ≥80 on simulated 3G; no image >200 KB | **Not Started** | No Lighthouse gate in CI and no measured score |
| **Amharic/English i18n — all strings in i18n files, no hardcoded copy** | Partial | 598 keys in `i18n.ts` and 243 in the bot's locale JSONs, but hardcoded copy still exists in components |
| Ethiopic font support — Noto Sans Ethiopic | **Implemented** | `index.css:1` imports Noto Sans Ethiopic; `--font-sans` / `--font-heading` fall back to it |
| Accessible — unique IDs, labels on all inputs, keyboard navigable | Partial | Many `id`/`aria` attributes ship; **no formal accessibility audit** has been performed |
| Design system, UX research, wireframes, mockups, usability testing, design QA | Blocked — External | Design artifacts, not code. No automated accessibility audit exists |

### Legal & Compliance (Phase 1) / Operations / Finance

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Finalize ToS & Privacy Policy (law firm) with 7-day cooling-off + arbitration clause | Blocked — External | The public pages now ship complete version 1.1 documents (16 Privacy Policy sections, 22 Terms sections) through a shared accessible legal-document layout, with matching `docs/privacy-policy.md` and `docs/terms-of-service.md`. The seven-day cooling-off mechanism is armed in code (`Contract.cancellableUntil = createdAt + COOLING_OFF_DAYS`) and the seven-day auto-release is implemented. **External Ethiopian counsel approval of the legal text remains outstanding** |
| Finalize Service Agreement template (law firm) | Blocked — External | The template exists in code (`serviceAgreement.template.ts`) but is not counsel-approved |
| Integrate legal text as screen-rendered text in the user's language | Partial | Legal pages render in the app; the translated legal copy is not complete |
| KYC/AML procedures manual | Blocked — External | — |
| Finalize subprocessor DPAs | Blocked — External | — |
| Hire/train 2 mediators | Blocked — External | The `DISPUTE_MEDIATOR` role and mediation queue exist; the people do not |
| Set up a helpdesk (Freshdesk / Zendesk) with SLAs | **Implemented** — **Decided 2026-11-12 — the native in-app support desk is the helpdesk** | No third-party helpdesk. The platform's own support desk is the helpdesk: guest-scoped JWT chat, load-balanced staff assignment, OPEN/CLOSED workflow, attachments, unread counts, WebSocket delivery, and a two-pane staff queue in the ops console (`pages/ops/pages/SupportDesk.tsx`). **The SLAs are now enforced server-side** (2026-11-12): `Conversation.firstRespondedAt` / `resolvedAt` and `Dispute.firstRespondedAt` record when each obligation was met, the deadlines are derived from creation time plus the configured targets, and both staff queues carry the computed state. Two clocks each — first response and resolution. Business days are Monday to Saturday. A breach is reportable through `GET /api/v1/admin/sla/summary`. There is still **no escalation**: a breach is visible and countable, but nothing is automatically reassigned or escalated |
| Write internal playbooks (suspension, KYC review, STR filing, breach notification, AACCSA) | Blocked — External | — |
| Set up a moderation queue for prohibited listings, user reports, circumvention flags | **Implemented** | Profile reports, gig moderation, TMS flags, and circumvention counters all feed staff queues in the ops console |
| Accounting integration — escrow + operating account to accounting software, real-time reconciliation | **Not Started** | The internal ledger and reconciliation read models exist, but there is no connection to an external accounting package |
| Tax remittance process (TAX-002) | Blocked — External | The platform records withholding in a tax-payable ledger entry and generates a monthly `WithholdingRemittanceReport`; a human files it and records the ERA reference. No hard-coded batch is built, exactly as the Roadmap's `TAX-002: OPEN ACTION` requires |
| VAT monitoring threshold alert | **Implemented** | `VAT_THRESHOLD_MINOR = 45_000_000` (450,000 ETB), `VAT_RATE = 0.15`, `VAT_REGISTERED = false`; alerts fire to Finance on release. The Playbook's "ETB 1,000,000" is stale |

---

## Phase 2 — Beta & Trust Verification (Weeks 23–30)

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Resolve P1/P2 bugs from internal testing | Not Started | No tracking system in the repo |
| **Production payment credentials (PAY-006)** + the 8-operation verification matrix | **Blocked — External** | Client payment, escrow funding, milestone release, freelancer payout, refunds, failed transaction handling, transaction-status confirmation, financial reconciliation — all require live credentials |
| Load testing — 200 concurrent users on the payment webhook endpoint | **Not Started** | No load-test harness in the repo |
| Security audit — penetration test, secrets manager, HTTPS, rate limits, SQLi/XSS | Blocked — External | Application-layer controls ship (Helmet, CORS, rate limiting, Zod validation, parameterised Prisma queries). The pentest itself is an external engagement. `docs/security/zap/` holds an OWASP ZAP scan from 2026-10-20 |
| Payment gateway go-live — switch sandbox keys to production | Blocked — External | — |
| AML rule tuning from the first real flag set | Not Started | Needs real volume |
| Performance optimisation — Lighthouse ≥80 on core screens | Not Started | — |
| Uptime monitoring + on-call rotation | Not Started | `SENTRY_DSN` exists; no PagerDuty or equivalent |
| Validate anti-circumvention detection against real usage | Partial | The engine and the moderation queue exist; validation needs real traffic |
| Beta onboarding, feedback collection, first real dispute rehearsal, iteration sprint | Blocked — External | Operations work |
| Beta User Agreements | Blocked — External | — |
| Compliance mock audit | Blocked — External | — |
| Beta waitlist landing page, beta stories | Partial | The marketing site ships (landing, about, FAQ, fees, case studies, privacy, terms). A waitlist-capture flow and consented customer stories are not evidenced |

---

## Phase 3 — Pilot Launch (Weeks 31–40)

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Production hardening + data-residency confirmation | Blocked — External | — |
| **Telegram Mini-App or Bot** | **Implemented (code is ahead)** | Grammy bot with 4-language parity (243 keys) + Mini App with initData HMAC verification, wallet/jobs/KYC flows, staff commands, and localized push notifications. Production hosting + webhook monitoring remain |
| USSD support (stretch) | Not Started | — |
| Monitoring dashboard — DAU, jobs posted, escrow funded, dispute rate, time to payout, p99 payment latency | Partial | The ops console Overview page renders real metrics from the API, but the exact KPI set (DAU, p99 latency) is not the listed set |
| App store submission | **Not Started** — N/A | Web-first launch decision (Phase 0) |
| University partnership rollout, SME outreach, escrow webinar | Blocked — External | Marketing work. The referral / university recruitment mechanics are not code |
| Publish dispute statistics (monthly public transparency report) | Not Started | — |
| Publish platform uptime (status page) | Not Started | — |
| Fraud monitoring escalation path | Partial | `fileStr(suspendAccount)` suspends login and all authenticated actions; the Compliance Officer → Legal → FIC escalation *procedure* is not written down |
| First tax remittance | Blocked — External | Same dependency as Phase 1 Finance |
| VAT review / registration | Blocked — External | `VAT_REGISTERED = false` |

---

## Phase 4 — Growth & Scale (Weeks 41–65)

| Roadmap item | Status | Evidence / note |
|---|---|---|
| Premium / verified profiles subscription | Not Started | No subscription or billing integration |
| **Featured Job Listings** (clients pay to boost) | **Implemented (code is ahead)** | `featured-refresh` queue + carousel UI + `FeaturedLog` model — **but with no payment attached**, so it is free placement rather than a monetised boost |
| Skill verification & badges | Not Started | A skills taxonomy exists; no verification or badges |
| Expand payment methods — EthSwitch interoperability (HelloCash, Amole, M-Pesa) | Not Started | — |
| Agency / team accounts ("studio" sub-profiles) | Not Started | — |
| AI-assisted matching | Not Started | — |
| Diaspora / cross-border support | ⪔ Deferred | Requires ECA-approved Standard Contractual Clauses; geographic-risk TMS screening is deferred until a cross-border rail exists |
| **Revisit the KYC tier simplification** (build out Tier 2/3) | **Partial** — **Planned / gated** | Tier 2/3 exist in the schema and the KYC module, and flipping `TIN_FEATURE_ENABLED=true` activates 3%/30% withholding and the Tier-2 withdrawal gate. Deferred to Phase 4 by decision |
| Second city / second sector expansion | Blocked — External | — |
| Content marketing engine, B2B sales motion | Blocked — External | — |
| AI-assisted dispute pre-screening | Not Started | — |
| Mediator expansion, community forum | Blocked — External | — |

---

## Compliance Implementation Status (Roadmap living table) — reconciled

| Roadmap row | Roadmap status | Code reality |
|---|---|---|
| Fayda API application | PLANNED | Stub (mock client + review queue complete);  credentials |
| PEP / sanctions screening | DECIDED | **Stub / Mock** — Mock only;  vendor |
| ECA Data Controller registration | IN PROGRESS | **Blocked — External** — External |
| Register of Processing Activities (ROPA) | COMPLETE | **Blocked — External** — External (drafted) |
| DPIA | IN PROGRESS | **Blocked — External** — External |
| Subprocessor DPAs | IN PROGRESS | **Blocked — External** — External |
| Contract translation standard | DECIDED APPROACH | **Blocked — External** — External (certified translations required; English governs) |
| Production hosting selection | PENDING | **Blocked — External** — External — Ethiopian hosting is a launch blocker |
| Audit-log enforcement | DECIDED (2026-11-10) | **Implemented** — **Retention column + purge job implemented** — `AuditLog.retentionUntil` (NOT NULL, 10 years) and a daily purge through a `SECURITY DEFINER` function with a hard ten-year floor.  WORM storage and the least-privilege grant verification are still open |
| Helpdesk infrastructure | DECIDED (2026-11-12) | **Implemented** — The native in-app support desk is the helpdesk. No external vendor. SLAs are not enforced in code |
| Escrow bank custodian framework | PENDING / DEFERRED | **Blocked — External** — External (FIN-001) |
| VAT registration threshold | TBD | **Partial** — Code uses 450,000 ETB at 15%; accountant confirmation outstanding |
| ERA remittance process | OPEN ACTION | **Blocked — External** — External — the platform records deductions and produces a monthly report; a human files |
| Cooling-off period architecture | PENDING LEGAL VALIDATION | **Implemented** — **The mechanism is armed.** `Contract.cancellableUntil` is written by `createContractFromProposal()` as `createdAt + COOLING_OFF_DAYS`, so the client can now actually exercise the right the ToS promises.  The certified-translation requirement and counsel's sign-off on the Service Agreement wording are still open |
| CBE integration architecture (PAY-004) | PENDING | **Blocked — External** — External |

---

## Key Performance Indicators — no instrumentation

Every Roadmap KPI (registered/KYC-verified users, completed escrow transactions, dispute rate, median time to payout, average Lighthouse score, platform uptime, median KYC verification time, STR filing timeliness, off-platform circumvention flags) is a **business/ops metric with no measurement code behind it**. The ops console Overview page surfaces live platform counters, but there is no KPI time-series store, no Lighthouse gate, and no uptime monitor. These remain **Not Started** as measurement work.

---

## Known Code/Doc Divergences Found During This Pass

| # | Divergence | Where | Action |
|---|---|---|---|
| 1 | ~~`FeesPage.tsx` still shows **"2% WITHHOLDING"** / "2% Withholding Tax (> 10K ETB)" while the backend uses **3% / 30%** above 10,000 ETB — and 0% at launch~~ | `apps/frontend/src/FeesPage.tsx`, `FAQPage.tsx`, `AboutPage.tsx` | **Implemented** — **RESOLVED 2026-11-10.** The copy now reads "3% / 30% > 10K" everywhere, and the FAQ states the rates and the threshold. The same pass found two more fee-copy defects and fixed them: the FAQ still advertised a **2.5% client / 2.5% freelancer** split (the platform charges 0% / 7%), and `FiscalDocumentModal` defaulted to **2.5% / 2.5%**, so every fiscal receipt the platform generated showed fees it does not collect — it now defaults to 0% / 7%, matching `fees.ts` |
| 2 | ~~`schema.prisma:442` says `cancellableUntil` is "set to createdAt + 7 days by `createContractFromProposal()`", but it is never set~~ | `apps/backend/src/modules/contracts/contracts.service.ts` | **Implemented** — **RESOLVED 2026-11-10 (ESC-002).** `createContractFromProposal()` now writes `cancellableUntil = createdAt + COOLING_OFF_DAYS` (env, default 7). The 7-day cooling-off right the ToS promises the client is now actually available, and the auto-release guard in `autoRelease.handler.ts` can finally fire |
| 3 | ~~`autoRelease.worker.ts:51` comment says "AUTO_RELEASE_WINDOW_DAYS default (5)" while the default is **7**~~ | `apps/backend/src/queue/autoRelease.worker.ts` | **Implemented** — **RESOLVED** — the worker was rewritten to delegate to `autoRelease.handler.ts` and the stale comment is gone |
| 4 | ~~`apps/backend/src/middleware/requireKycVerified.ts` is dead code (0 importers) next to the live `hardBlock.ts` guard~~ | backend | **Implemented** — **RESOLVED 2026-11-10** — deleted. The live guard is `hardBlock.ts`, which additionally returns a machine-readable `nextAction` so the frontend can offer the step instead of rendering a dead end |
| 5 | `docs/FLOW.md`, `docs/SYSTEM_DESIGN.md`, `docs/WALKTHROUGH.md` described a 5% client fee / 5% freelancer fee | docs | **Fixed in this pass** to 0% client surcharge / 7% freelancer commission; since 2026-11-12 the take is **7% platform commission + 0.5% provider fee = 7.5% all-in** (freelancer nets 92.5%). **2026-12-25:** stale 7%/93% wording in these docs and legal/FAQ copy reconciled to the 7.5% split. |
| 6 | **~~Wallet funding releases immediately instead of holding in escrow~~** (`ESC-003`) | `apps/backend/src/modules/escrow/escrow.service.ts` (commit `a03259a`) | **Implemented** — **RESOLVED 2026-11-09.** Escrow semantics restored on the wallet path; the gig path too; `releaseMilestoneFunds()` narrowed back to `SUBMITTED_FOR_REVIEW \ | DISPUTED`. **Legal text unchanged.** See `docs/DOCUMENT_UNIFICATION_2026-11-09.md` |
| 7 | ~~**8 backend tests fail at HEAD**~~ | backend | **Implemented** — **RESOLVED.** `escrow-lifecycle-http`, `simulated-negotiations-and-disputes`, `dispute-single-resolution`, `topup-provider-rails` and `critical-fixes` all pass. Full suite: **595 passed / 61 files, 0 failed** at `a15177e` (baseline: 567 passed, 8 failed) — now **617 passed / 65 files, 0 failed** after the 2026-11-10 code pass |
| 8 | ~~**`fundGigOrderFromWallet` claims the gig order with an unconditional update** — `tx.gigOrder.update({ where: { id } })` rather than a conditional `updateMany` on `escrowState: "PAYMENT_PENDING"`~~ | `apps/backend/src/modules/gigs/gig.service.ts` | **Implemented** — **RESOLVED 2026-11-10.** The claim is now a conditional `updateMany` and the wallet debit carries its own `gte` guard, so the database arbitrates and exactly one concurrent funding can win — the same treatment the milestone path already had |
| 9 | **The fee-engine change shipped without its tests.** `7babd4b` moved the provider fee into the fee engine and started collecting it at release, but the dispute and payout tests still asserted the old amounts | `apps/backend/tests/dispute-single-resolution.test.ts`, `dispute-partial-split-ledger.test.ts`, `payout-atomicity.test.ts` | **Implemented** — **RESOLVED 2026-11-10.** The behaviour is intentional — the platform's take is a single 7.5% instead of 7% at release plus a surprise 0.5% at cash-out — so the **tests** were updated to the new arithmetic rather than the code reverted. The suite is now **617 passed / 65 files, 0 failed** |

---

## Summary Counts

| Phase | Implemented | Partial | Stub / Mock | Blocked — External | Not Started | Divergence |
|---|---|---|---|---|---|---|
| Phase 0 | 9 | 3 | 0 | 15 | 1 | 0 |
| Phase 1 (backend) | 32 | 8 | 4 | 0 | 3 | 1 |
| Phase 1 (frontend) | 10 | 4 | 0 | 1 | 1 | 0 |
| Phase 1 (legal / ops / finance) | 3 | 1 | 0 | 7 | 1 | 0 |
| Phase 2 | 0 | 2 | 0 | 6 | 5 | 0 |
| Phase 3 | 1 | 2 | 0 | 4 | 4 | 0 |
| Phase 4 | 1 | 1 | 0 | 3 | 6 | 0 |

> **These numbers are counted from the tables above, not estimated.** Run
> `node scripts/roadmap-alignment-counts.mjs` to regenerate them.
>
> **The previous summary table did not reconcile with its own tables** — it
> claimed, for example, 8 not-started items in Phase 2 where the table has 5,
> 3 blocked items in Phase 1 (backend) where the table has **none**, and 2
> stub items in Phase 0 where the table has none. It is corrected here rather
> than patched, because a summary that does not match its source cannot be
> updated reliably.

**Reading the numbers:** the *code* for the trust loop is largely built (Phase 1 backend is the strongest column). The *external* column dominates Phases 0, 2, 3, and 4 — which is the expected shape: what is missing is credentials, counsel, vendors, accountants, and humans, not engineering.

**2026-11-10 code pass.** Three Phase 1 backend rows moved out of "Not Started" and into "Implemented":
the **10-year audit retention** (retention column + purge job with a hard ten-year floor),
the **PDPP data-subject tooling** (complete export, and an erasure that destroys the personal
content while retaining the AML and financial records), and the **armed cooling-off right**
(`ESC-002` — `cancellableUntil` was never written, so the right the ToS promises was unreachable).
The **2FA on withdrawals** row also moved to "Implemented" (it was one of the Phase 1 backend
not-started rows), and the **breach-notification response chain** moved from "log-only" to a
working contain → notify staff → notify users → audit record → 72-hour clock → prepared ECA
filing template. What is still missing from the engineering column is the *frontend automated
tests*, the *deploy pipeline*, the *Lighthouse gate*, the *load-test harness* and the *KPI
instrumentation* — all of which are Phase 2 tooling rather than product gaps.

---

**Related documents:** `docs/ARCHITECTURE.md` · `docs/COMPLIANCE_BLOCKERS.md` · `docs/COMPLETENESS_CHECKLIST.md` · `docs/DECISIONS.md` · `docs/DOCUMENT_UNIFICATION_2026-11-09.md`
