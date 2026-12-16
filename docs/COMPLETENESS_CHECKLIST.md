# Yekis_jobs Completeness Checklist

Last reviewed: 2026-12-15

> **2026-12-01 Phase B Operations Console Hardening:** `Overview`, `Reports`, `Reconciliation`, and Action Center now share `getReconciliationSummary()` + `classifyPaymentTransaction()` and live GL `4000` / `4010` / `2050` `LedgerEntry` totals; legacy `CHAPA` rolls into `"CHAPA (legacy)"` while `demoActivity.ts` uses active rails only; `WithholdingReports` binds `res.items` & `withholdingEnabled` (`Account 2050`); `ledgerIntegrity` is scoped to `ledger.view || monitoring.view` without changing `ROLE_PERMISSIONS`; `Users` KYC/suspension detail hydration and `Payouts` terminal button locks are fixed; `/telegram/health` & `/telegram/info` return non-500 5-state diagnostics; and `notifyStaffOfEvent()` routes alerts strictly by queue permission.

> **2026-11-27 Operations Console Real-Data & Workspace Parity:** Replaced mock fallbacks and synthetic fee/tax/evidence placeholders across `OpsConsole`, `Overview`, `Reports`, `Ledger`, `Contracts`, `Escrow`, `Payments`, `Payouts`, `Reconciliation`, `DisputeQueue`, `ReportsQueue`, `WithholdingReports`, and `EvidenceViewer` with real API/DB aggregates (`feeConfiguration`, real GL `entries`, trailing-6-month DB report series, server-side `recStatus` filtering, and real KYC/reporter/exposure metadata); aligned `tms`, `topups`, `finance`, `featured`, `bot`, and `staff/reports` onto `requirePermission(...)`; and unified `OpsConsole` / `Overview` / chart styling and tokens with the Client & Freelancer workspace UI.

`[x]` means implemented and verified locally. `[ ]` means production work, broader test coverage, or external validation is still required. This is the authoritative project checklist; `EXTENDED_COMPLETENESS_CHECKLIST.md` points here to prevent status drift.

## Publish Pipeline — New Job Briefs (2026-12-17)

- [x] **A newly posted job brief announces itself in the configured Telegram channels** — `createJob()` enqueues one `publishing` job (`publish-job-<id>`) after the row commits. The worker reloads the brief, skips one that is no longer `OPEN`, renders through the pure formatter (`modules/bot/publishing.announcement.ts`) and posts once per target: `PUBLISHING_ALLOWED_CHANNELS` plus the optional `PUBLISHING_JOB_CHAT_ID` group; a target listed twice is posted once.
- [x] **Scope is job briefs only** — gig moderation does not announce anything. `gigs/gig.service.ts` has no dependency on the module, and `publishing-service.unit.test.ts` asserts that at the source so a future coupling has to be deliberate.
- [x] **Off by default and safe to fail** — posting requires `PUBLISH_CHANNEL_ANNOUNCEMENTS=true` **and** `PUBLISHING_ENABLED=true` **and** at least one target, checked before enqueueing and again inside the worker. Nothing is queued while the pipeline is off. Enqueueing is best-effort with a deterministic job id, so a Redis outage is logged rather than failing the post the client just made. A Telegram 429 is retried once per target; a stopped bot is counted as skipped; a brief cancelled before the worker runs is never announced.
- [x] **The post is safe for Telegram and readable on a phone** — every interpolated value is HTML-escaped for `parse_mode: "HTML"`; the message is a bold `New brief:` line, category, budget range or floor, deadline in Africa/Addis_Ababa, and a 320-character word-boundary preview; the inline button points at the workspace jobs list (`#/app/jobs`) and is dropped when `FRONTEND_URL` is unusable, because Telegram rejects the whole message over one bad button URL.
- [x] **Covered by unit tests** — `apps/backend/tests/publishing-announcement.unit.test.ts` (21 cases) and `apps/backend/tests/publishing-service.unit.test.ts` (14 cases), with a mocked Bot API and no database or Redis.
- [ ] **Live channel delivery remains deployment work** — no bot token or channel exists in this workspace, so no real post was made or claimed. The bot must be an administrator with posting rights in each configured channel, and outbound access to `api.telegram.org` must be reachable from the deployment.

## Broadcast SMS & Forced-KYC Notice (2026-12-15)

- [x] **SMS is an independent broadcast destination with durable evidence** — migration `20261214120000_broadcast_sms_delivery` adds `User.smsBroadcastOptOutAt`, `TelegramBroadcast.sendToSms` and the `smsRecipientCount` / `smsDeliveredCount` / `smsFailedCount` / `smsError` / `smsSentAt` fields, plus `BroadcastSmsDelivery` (phone snapshot, nullable provider/error/sentAt, unique `(broadcastId, userId)`, indexed on `(broadcastId, status)`, cascading foreign keys). The selected role/KYC audience is restricted to active, non-guest accounts with a verified phone and no SMS opt-out; email and SMS opt-outs are independent. SMS is offered only when a supported provider has its complete credential set, an explicit `SMS_PROVIDER` fails closed when incomplete, and the API refuses to queue SMS without a provider; visible SMS copy is limited to 1,600 characters. `POST /:id/send` writes the recipient/phone snapshot as `PENDING` rows in the same transaction that claims the draft, so `smsRecipientCount` is durable; the worker claims snapshot rows before each provider call, re-checks verification, suspension, opt-out, audience eligibility and the unchanged phone, records one `BroadcastSmsDelivery` row per recipient, reconciles the counters from those rows, records provider-unavailable outcomes, and turns unresolved `PENDING`/`SENDING` rows into explicit unconfirmed failures on recovery. A redelivered job closes stale `SENDING` claims and never resends a claimed or recorded recipient; if Redis rejects the queue job, one transaction restores the draft and deletes the snapshot. Cancellation atomically moves the run to `CANCELLED`, closes `PENDING` rows as cancelled and `SENDING` rows as unconfirmed, updates counters and writes both cancellation audits. SMS combines with every other selected destination into `SENT` / `PARTIAL` / `FAILED`; a selected destination that matched nobody is not counted as a success. A `SENT` row requires the provider's specific acknowledgement and means **provider acceptance**, not guaranteed handset delivery.
- [x] **SMS test sends are bounded and distinguishable from real sends** - `POST /api/v1/broadcasts/:id/test` may send only to the administrator's verified, non-opted-out phone, requires a configured provider, prefixes its first visible line with `[Test]` (whether that line is a heading or the body) and deliberately omits the opt-out token. `smsSent: true` is provider acceptance only.
- [x] **A forced KYC re-review is durable before its transactional member notice** - `POST /api/v1/admin/users/:userId/force-kyc-rereview` commits `periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit in one transaction; if that audit fails, the marker rolls back and no email is attempted. It then attempts a transactional account notice only when `emailVerifiedAt` is non-null and the address is non-empty and non-erased. Broadcast opt-out does not suppress that notice. The response reports `{ attempted, delivered, error, reasonCode }`; the outcome is audited as `KYC_FORCED_REREVIEW_EMAIL_SENT`, `_FAILED` or `_NOT_ATTEMPTED` with a stable `reasonCode` (not-attempted rows carry `error: null` and an explanatory `reason`). Outcome audits are best-effort after the committed request transaction. Notice failure never rolls back the saved re-review. `email.delivered: true` is the mail service's success flag, not an inbox receipt: with SMTP/Brevo configured it means the transport accepted the request, while the development-only no-transport fallback is a mock success that explicitly did not send mail.
- [ ] **Live provider/transport validation remains external** — configuration and execution paths are implemented, but no live SMS-provider or forced-KYC email delivery is claimed in this workspace. Production credentials, templates, reachability monitoring and handset/inbox confirmation remain deployment work.

## Targeted Admin Messaging & Account Closure (2026-12-15)

- [x] **One-to-one platform message with durable attribution** — `POST /api/v1/admin/users/:userId/message` returns `202` after the normal notification queue accepts one `admin-message` job. The body is strict (optional subject ≤120, required trimmed message 1–4000), the route requires fresh strong auth and `users.message`, and the key is granted to `SUPER_ADMIN`, legacy `ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER` and `SUPPORT`. The worker persists the in-app notice and attempts configured email, Telegram and Web Push delivery independently (no SMS leg); a job that runs after the account was closed is dropped rather than recreating content. `ADMIN_MESSAGE_REQUESTED` is written before queueing and `ADMIN_MESSAGE_SENT` after acceptance; actor, target, subject, length and a keyed SHA-256 HMAC fingerprint are audited, but the message body is not.
- [x] **Compliant administrative account closure** — `DELETE /api/v1/admin/users/:userId` returns `200`, requires fresh strong auth, `users.delete` and a trimmed 20–1000-character reason. `users.delete` is held only by `SUPER_ADMIN`/`ADMIN`; staff targets are refused. This is closure/pseudonymisation, not physical `User` deletion: personal data and credentials are erased, sessions are revoked, the account is closed and its email is replaced, while identity/KYC, financial/ledger, consent, contract/dispute, **gig-order transactions, settlement status and deliverable hashes**, moderation and audit records remain. `ADMIN_USER_DELETION_REQUESTED`, `ADMIN_USER_DELETION_BLOCKED` (when applicable), `ADMIN_USER_DELETION_FAILED` (when an attempt does not complete), `PRIVACY_DATA_ERASED` and `ADMIN_USER_DELETED` attribute actor and target and carry the reason. The account transition and the mandatory `PRIVACY_DATA_ERASED` row commit together, so a successful closure always has completion evidence.
- [x] **Closure fails closed on storage and on a changed account** — every uploaded copy must be gone from both the object-store bucket and its local-disk fallback before anything is scrubbed. A copy that cannot be deleted, or a reference that cannot be resolved to a storage key, answers `409 ERASURE_STORAGE_FAILED`, writes `ADMIN_USER_DELETION_FAILED` and leaves the account and the personal rows untouched so the cleanup can be retried. A target promoted to staff, an account closed by another request, or an administrator who was demoted or suspended mid-operation answers `409 ERASURE_STATE_CHANGED`. The blocker check runs again inside the final transaction, so an obligation that appears during the cleanup is still caught.
- [x] **Structured closure blockers, including live gig orders** — `409 ERASURE_BLOCKED` returns `WALLET_BALANCE`, `PENDING_PAYOUT`, `PENDING_TOPUP`, `ACTIVE_CONTRACT`, `OPEN_DISPUTE` or `ACTIVE_GIG_ORDER`. A gig order in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` must be completed or cancelled so the counterparty is not left with an undeliverable obligation. During successful erasure, completed/cancelled order transaction, settlement-status and deliverable-hash evidence remains, while the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared; a gig with orders is scrubbed/archived.
- [x] **Operations Console evidence and accessible failures** — Message and closure controls use native `<dialog>` confirmation forms; validation/server/blocker errors remain inline with `role="alert"` inside the open dialog. **Audit Logs → Evidence** shows the target and deletion reason, while User Directory shows the reason only with `audit.view`. The canonical admin matrix has 32 keys. The seven platform-administration keys reserved to full-access roles are `users.delete`, `featured.manage`, `bot.manage`, `escrow.freeze`, `escrow.release`, `admins.manage` and `settings.manage`; `gigs.moderate` is also assigned only to those two roles, so the matrix has eight keys with no departmental-role grant.
- [ ] **Counsel sign-off on the exact retained-field list remains open** — the implementation deliberately retains rather more than less, but that boundary is not legal approval. External Ethiopian counsel must still approve the retained identity, financial, consent, contract/dispute and audit categories before launch.

## Customer Document Surfaces (2026-12-13)

- [x] **Operations Console action buttons: one colour vocabulary on every tab** — success (green) commits money/identity/access, warning (amber) stops, pauses or escalates, danger (red) refuses or destroys, info (blue) navigates or inspects and never writes, accent (violet) claims a case or arbitrates; Refresh / Export / Cancel stay neutral. Each tone has a solid skin for the decisive action and a `btn-subtle` skin (tone label + tone border, solid on hover) for secondary actions of the same tone, and `ConfirmActionModal` / `OpsActionModal` inherit the opening button's tone. Tokens (`--tone-*-{fill,hover,edge,ink}`) live on `.ops-root`, the dark theme only re-points `-ink`, and both themes clear WCAG AA. Documented in `apps/frontend/src/pages/ops/README.md` § Action button tones (2026-12-15).
- [x] **Every money movement has one numbered receipt, on screen and in the inbox** — a member asking "where do I get my invoice?" had no answer in the app: the wallet called the document *Statement*, only the client's escrow-funding email carried a number, and that number was composed inline from the clock (`INV-<timestamp>-<tail>`) so nothing else could reproduce it. Now one derived number identifies a movement everywhere: `finance/receiptNumber.ts` renders `YK-<TU|EF|MR|PY|RF|TX>-<YYYYMMDD>-<8 chars of the ledger reference>` dated by the **Addis Ababa** business day (a payment at 00:30 local time must not print yesterday's date). It is computed, not stored, so no column and no migration, and a re-render, a re-sent email and a printed page agree. `finance/moneyMovements.ts` reads the movement behind an event (top-up, payout, milestone, gig order, dispute refund) into amount / fee / net / rail / status and the exact wallet id — `ledger-<entryId>` when the journal posted, `topup-<id>` / `payout-<id>` when it has not — by looking the journal up rather than guessing. `notifications/moneyNotices.ts` gives each producer one named notice; `processNotification` emails the receipt for `topup-success`, `topup-approved`, `topup-rejected`, `topup-failed`, `escrow-funded`, `payment-debited`, `escrow-released`, `gig-order-funded`, `gig-order-completed`, `payout-completed`, `payout-failed`. In the app the wallet's `Statement` action is a **Receipt** action and the sheet prints the number. `GET /api/v1/escrow/wallet/receipt` serves the same document, owner-scoped on the row so the counterparty of the same milestone gets `404`. A receipt link (`#/wallet?walletMovementId=…`) opens that movement's receipt directly — `FullPlatformApp` reads the parameter off the hash route and passes it to `BrowserWallet` as `focusMovementId`. The assistant gained a `RECEIPTS` intent and rewrote the `receipts-and-statements` article, so "where do I get my invoice?" is answered with where to get it instead of how to top up. Verified by `tests/money-receipts.unit.test.ts` (12) and `apps/frontend/tests/wallet-documents.test.tsx` (6).
- [x] **Gig-order receipt is a branded, printable document** — `OrderReceipt` in `GigOrders.tsx` renders brand header, receipt meta, billed-to/provider parties, an order summary (package line, additional charges only when the charged total exceeds the package price, prominent total), a six-step progress rail with `aria-current="step"`, an order-details ledger, and a non-invoice footer. Buyer wording switches from **Amount due** (`PENDING_PAYMENT`) to **Charged from wallet**; lifecycle actions live outside the paper. Styles and print rules are in `GigOrders.css`.
- [x] **Print / Save PDF produces exactly the document** — both the order receipt and the wallet statement render a body-level copy with `createPortal` + `flushSync` only for printing, so the app shell cannot add blank pages; `@page` margins, print colour overrides and a white paper background produce a one-page A4 PDF. Ctrl+P is covered by `beforeprint`/`afterprint`. Verified in Chrome: 1 page for each surface.
- [x] **Wallet statement and fee estimate stay separate from tax documents** — `FiscalDocumentModal.tsx` keeps `WALLET_STATEMENT` (movement ledger) distinct from `FEE_ESTIMATE` (checkout estimate) and both state their limits. Status is bold bordered text, not a low-opacity pill; the net amount uses a solid primary background.
- [x] **Uploaded-receipt viewer is explained and consistent** — `BrowserWallet.tsx` gives the evidence dialog a titled header, a description of the time-limited preview, a secure iframe and a footer link, with the dialog title/description wired through `aria-labelledby` / `aria-describedby`.
- [ ] **Contract PDF typography and legal review** — still a separate scope; the customer receipt/statement surfaces above do not change the contract template or its legal wording.

## Job Editing & Milestone Plans (2026-12-10)

- [x] **Published briefs are editable while `OPEN`**: `PATCH /api/v1/jobs/:jobId` (`jobs.routes.ts`, `jobs.service.ts`) accepts any subset of the create body, checks the merged budget range, milestone plan and deadline, records `JOB_UPDATED`, reindexes the brief, broadcasts `jobs:updated`, and notifies freelancers with a `SUBMITTED`/`SHORTLISTED` proposal. Owner-only; `409 CONFLICT` once the job is `IN_PROGRESS` or `CANCELLED`.
- [x] **Multi-row milestone builders**: the client publish form and the freelancer proposal form add/remove rows with title, amount and due date. Job plans must add up inside `[budgetMin, budgetMax]` and be due on or before the deadline; proposal breakdowns must add up to the quote exactly. Both rules are enforced client-side for feedback and again by Zod/the service.
- [x] **The agreed breakdown is visible before signing**: the client sees the proposal's milestones on the proposal row and in the Accept confirmation dialog. `createContractFromProposal()` copies the accepted proposal breakdown, not the job's suggestion.
- [x] Copy and validation strings in English, Amharic, Afaan Oromoo and Tigrinya; locale key parity checked by `check-doc-parity`.

## Documentation Alignment (2026-11-09)

Re-verified every documented count, constant, queue, port, and enum against the codebase and against the three governing source documents (*Master Engineering & Product Roadmap (Revised)*, *(NEW) Development & Engineering Playbook*, *Master Design, Legal & Compliance Document (Draft 1)*). The documents are the **intent baseline**; the **codebase is the truth** for implementation status. Divergences are recorded, not silently reconciled.

- [x] `docs/ARCHITECTURE.md` updated: ops console 19 → 23 page components, frontend i18n 314 → 625 keys (43 nested objects), background processing 6 → 9 queues, `PaymentProvider` enum-vs-live-rails table, financial-constants table, CI section, verified-compliance-gap table, OpenSearch + `server.fs.deny` in local topology, and the unarmed-cooling-off gap recorded
- [x] `docs/COMPLIANCE_BLOCKERS.md` rewritten: withholding corrected 2% → **3% / 30%** (and recorded as **0% at launch** behind `TIN_FEATURE_ENABLED=false`), Chapa references replaced with "Telebirr is the only live rail", the stale "withdrawFromWallet is stubbed" claim removed (Telebirr B2C is live), and three missing blockers added (10-year retention/WORM, PDPP data-subject rights, real breach dispatch)
- [x] `docs/DECISIONS.md` updated: eight new 2026-11-09 entries covering the baseline-vs-truth rule, payment-rail truth, the unarmed cooling-off right, the withholding gate, auto-release/VAT/JWT constants, and CI-vs-deploy; four historical entries annotated as superseded
- [x] `docs/DOCUMENT_PROJECT_ALIGNMENT_REPORT.md` regenerated against the 2026-11-09 scan — **removed 2026-11-12**; its durable content (the effort-graded engineering backlog and the *Partial Implementations* table) moved here, and its code-ahead findings into `docs/DOCUMENT_UNIFICATION_2026-11-09.md` → Part 8
- [x] **Gig orders: confirmation before the debit, an order list for both parties, and a deep link that lands on the order** — the marketplace button now opens `BuyConfirmDialog` (amount read from `GET /escrow/fee-config`, so it equals what `fund` charges; explicit acknowledgement required; wallet shortfall named and confirm disabled) instead of chaining `createGigOrder` + `fund` behind one click. New `GET /gigs/orders` (as client) and `GET /gigs/mine/orders` (as seller) return `{ items, total }` with `status`/`limit` filters, both scoped server-side; `GigOrdersPage` (`#/app/gigs/orders`, `?orderId=`) renders the list and a receipt (charged total, escrow state, auto-release date, review form on a completed order), and the seller dashboard gained an **Orders** tab. `pushUrlFor()` and `notificationTargets.ts` route all four gig order events to the order. An unrated gig no longer displays a fabricated `5.0` / `12` reviews. Covered by `apps/frontend/tests/gig-orders.test.tsx` (6 tests) and a `pushUrlFor` unit case; `apps/backend/tests/gig-order-lists.test.ts` covers the lists but **was not run** (needs Postgres)
- [ ] **Gig order workspace is read-only for the client** — `submitGigDelivery`, `requestGigRevision` and `acceptGigOrder` exist in `api/client.ts` and nothing calls them, so deliver / accept / request-revision / dispute still require curl. The gig review reveal worker is also still open (it queries `prisma.review`, never `prisma.gigReview`). Tracked in `docs/GIG_FUNCTIONALITY_PLAN.md` Phase 1, item 4
- [x] `docs/DOCUMENT_UNIFICATION_2026-11-09.md` created — decision-by-decision map of all three documents against the code
- [x] `docs/DOCUMENT_UNIFICATION_2026-08-26.md` **removed and consolidated** into `docs/DOCUMENT_UNIFICATION_2026-11-09.md` (2026-11-12). Its decision rows moved to Parts 1–4, its *code-ahead-of-the-documents* findings to **Part 8**, its corrections table to **Part 5**, and a statement-by-statement disposition map to **Part 9** — so no content was lost and the merge stays auditable
- [x] `docs/ROADMAP_ALIGNMENT.md` created — phase-by-phase map of the Roadmap (Phase 0 → Phase 4) against the code, with a status label per task
- [x] `docs/CHANGELOG.md`, `docs/PROJECT_CONTEXT.md`, `docs/WALKTHROUGH.md` updated per `.agents/AGENTS.md`

### Verified Gaps Recorded (not silently fixed)

- [x] **ESC-003 — escrow semantics restored on the wallet-funding path**: `fundMilestoneFromWallet` now places the milestone in `ESCROW_HELD` instead of paying the freelancer at funding time. The freelancer is credited only on client acceptance, the 7-day auto-release, or a staff dispute resolution. The gig path (`fundGigOrderFromWallet`) had the same bypass and was fixed the same way. `releaseMilestoneFunds()` is restricted to `SUBMITTED_FOR_REVIEW | DISPUTED`. Both funding paths now share one `placeEscrowHold()` helper. **Legal text unchanged.** Covered by `apps/backend/tests/escrow-wallet-funding-semantics.test.ts` (20 tests)
- [x] **Cooling-off right is armed** — `createContractFromProposal()` writes `Contract.cancellableUntil` as `createdAt + COOLING_OFF_DAYS` (env, default 7), so `cancelDuringCoolingOff()` works and the 7-day statutory right is actually available (`ESC-002`, resolved 2026-11-10). Covered by `apps/backend/tests/cooling-off.test.ts`
- [x] **10-year record retention enforced in code** — `AuditLog.retentionUntil` is NOT NULL and stamped at write time; a daily `audit-purge` worker calls the `SECURITY DEFINER` function `purge_expired_audit_logs()`, which deletes a row only when both its stamp has expired and it is at least ten years old. The application role keeps no `DELETE` privilege on the table. **WORM object storage is still a production configuration task** — see `docs/COMPLIANCE_BLOCKERS.md` #7
- [x] **PDPP data-subject rights tooling** — `GET /api/v1/users/me/export` returns the complete archive; `POST /api/v1/users/me/erasure` and the full-access-only `DELETE /api/v1/admin/users/:userId` destroy eligible personal content (including chat-attachment bytes), revoke marketing and analytics consent without deleting the consent history, close the account, and retain the identity, financial and AML records the law requires. The admin path records actor, target, mandatory reason and structured blockers. Covered by `apps/backend/tests/privacy-data-rights.test.ts` and `apps/backend/tests/admin-user-actions.test.ts`
- [x] **Breach response chain implemented** — opening an incident contains it (revoking every affected user's sessions), notifies staff in-app/SMS/Telegram, notifies each affected user, records the incident in the audit log, starts the 72-hour clock and prepares an ECA filing template. **The ECA filing itself remains a human step** and detection is staff-confirmed — see `docs/COMPLIANCE_BLOCKERS.md` #6
- [x] **Two-factor approval on withdrawals** — a withdrawal requires an SMS code that approves that one payout; the approval is consumed on completion, and a phone-verification code cannot substitute for it. Covered by `apps/backend/tests/withdrawal-2fa.test.ts`
- [ ] **M-Pesa divergence** — Master Design `PAY-003` marks it removed; the code still ships the stub, enum value, schema union member, and top-up route support
- [ ] **Frontend automated tests are still thin** — a runner now exists and is wired into CI (`apps/backend/vitest.unit.config.ts`, run by `pnpm --filter backend test:unit` and the "Unit tests (backend unit + frontend)" CI step), and the Yekis Guide suites are covered by `apps/frontend/tests/yekis-guide.test.tsx` (**14** tests) plus `apps/backend/tests/guide-progress.unit.test.ts` (**4** tests). Everything else in the frontend is still uncovered: there is no component-level test for the workspace, the wallet, the ops console, or any auth flow, and the CI frontend job still runs the build only.
- [ ] **Deploy pipeline is a placeholder** — `.github/workflows/deploy.yml` exists but contains no deploy steps
- [ ] **UCID is not the transactional join key** — `User.ucid` is assigned at KYC completion, but the transaction tables link to `User.id`, not to the UCID that the Roadmap requires. (Direct chat used to resolve a recipient by UCID; that lookup was removed in the 2026-12-09 security test because it was an account-existence oracle.)
- [ ] **No KYC state-change notifications** — the in-app ledger records the transition, but no user notification fires on `VERIFIED` / `REJECTED` (`docs/hardening/UX-AUDIT.md` F-11)
- [ ] **No performance gate and no measured score** — there is no Lighthouse gate in CI and no measured score against the Roadmap's ≥80 target on simulated 3G
- [ ] **No KPI instrumentation** — every Roadmap KPI (registered users, dispute rate, median time to payout, STR filing timeliness, …) is a business metric with no measurement code behind it: no time-series store, no uptime monitor, no KPI measurement code
- [x] **Escrow auto-release timing assertion is flaky under parallel load** — **fixed.** `tests/escrow-wallet-funding-semantics.test.ts` asserted `releaseDelay - warnDelay === DAY` exactly, but `submitMilestone` computed the two queue delays from **two separate `Date.now()` calls**, so the milliseconds spent on the first `queue.add()` Redis round-trip leaked into the gap (observed `86399999` vs `86400000`). `submitMilestone` now reads the clock **once** and derives both delays from that instant, which makes the gap exactly `DAY` by construction; `warnDate` now subtracts 24 h in absolute time rather than via local wall-clock `setHours`, so the warning stays exactly 24 h ahead on DST-observing hosts. The gig path (`submitGigDelivery`) got the same single-clock-read treatment. The test's release-window bound was widened by one hour so a DST transition cannot break it.

## MVP Scope Adjustments (2026-11-09)

- [x] **Multi-Language Fiscal Receipt & Payout Voucher Architecture (English Default, Amharic, Afaan Oromoo, Tigrigna)**: Fully localized official receipt/voucher sheet (`FiscalDocumentModal.tsx`) eliminating all mixed Amharic + English strings. Default language set to English (`isDefault: true`), with an accessible in-sheet multi-language selector (`.excel-receipt-lang-bar`) supporting instant switching across English, አማርኛ (Amharic), Afaan Oromoo (Oromifa), and ትግርኛ (Tigrigna). Implemented `formatReceiptDate` with Gregorian (EN/OM) and Ge'ez Ethiopian calendar (AM/TI) dates, unified status resolution without mixed bullet indicators, and clean wallet button copy in `BrowserWallet.tsx`.
- [x] **Comprehensive Engineering, UI/UX, Theming, Responsiveness & Operational Ruleset**: Formalized in docs/rule.md, RULE.md, and .agents/AGENTS.md with mandatory reading prerequisite, zero-emoji policy, bold-text-only status styling without low-opacity pills or border badges, strict theme-conditional CSS parity, header-only theme toggle, 44x44px touch ergonomics, mobile-dense KPI/action compaction, universal reachability, HTTPS/fallback hardware rules, async Express error safety, MAX-based sequence numbering, and HMAC-SHA256 Telegram Mini App security.
- [x] **Receipt & Transaction Details Sections Excel Spreadsheet Overhaul & Unified Layout**: Redesigned both the official receipt/voucher sheet (`FiscalDocumentModal.tsx`) and transaction movement detail view (`BrowserWallet.tsx`) to match the Excel invoice design template. Implemented clean spreadsheet styling (`.excel-sheet-*`), prominent `INVOICE` header with `Yekis Technologies PLC` lockup, unified single wide metadata box (`.excel-meta-wide-box` combining To, Role, TIN, Date, Invoice#, Customer ID, and Fiscal Status), removal of detached floating toolbar and integration of utility actions (`Copy Ref / ID`, `Print / Save PDF`, `Close [X]`) directly into the sheet card top bar, suppression of simulation tabs for settled wallet receipts (`interactiveControls={false}`), classic 7-column metadata band (`Party | Job/Contract | Payment Rail | Terms | Delivery Date | Payment Terms | Status`), line-items table with `Qty | Item # | Description | Custom column | Unit price | Discount | Line total`, stacked totals box (`Total Discount | Subtotal | Sales tax | Total`), "Thank you for your business!" footer, bold status indicators with bold colors (no low-opacity pills), removal of physical shipping address/checks payable block, and strict theme parity.
- [x] **Contracts & Escrow Responsive & Accessibility Overhaul**: Added tablet (960px) and mobile (640px/480px) responsive rules in `shadcn-dashboard.css` and `WorkflowWorkspace.tsx`. Enhanced touch targets (42px-44px), smooth momentum tab scrolling, 2x2 tablet KPI grids, fluid action button wrapping, and verified across iPhone (375px), iPad (768px/820px), and desktop (1280px).
- [x] **Proposal Attachments, Gig Moderation Feedback & the Next Step After an Acceptance**: A dropped CV is now really attached and really openable — the original file name is kept in the storage key, so both the client's proposal pipeline and the freelancer's proposal list show it as a named chip, and `GET /api/v1/jobs/proposals/:id/attachments/:index` streams the file to the two parties only (403 for anyone else), with the content type derived from the extension and a failed upload failing the submission instead of storing a fabricated path. A published gig now carries the staff decision: `Gig.moderationNote` / `Gig.moderatedAt` record why it was not approved and when, the seller is notified (`gig-approved` / `gig-rejected`) as the dashboard promised, the reason is shown on the seller's own gig card, and editing a rejected gig puts it back into the review queue. Accepting a proposal is idempotent (the retry returns the contract instead of a conflict), the freelancer's notification carries the `contractId`, and both sides get a "next step" callout with an **Open contract** button — while a request the server rejects is now reported as a failure instead of a success message. Covered by `apps/backend/tests/proposal-attachments-and-next-step.test.ts`.
- [x] **Button Alignment, Responsiveness, Size & Shape Pass**: Measured every button on every client and freelancer view and fixed the seven defects it found. The sub-header action row now shares one height, type size and radius per breakpoint (31px on a desktop, a 30px pill on a phone) instead of mixing 29px / 31px / 36px / 44px controls; the generic 44px touch-target rules are no longer overwritten by later base rules (wallet tabs 40px -> 44px, account-menu items 36px -> 44px, contracts status tabs 38px -> 44px); the wallet's top-up toggle, whose `.btn-icon` class had no rule anywhere in the app and rendered as a bare 18px glyph with an 18x18 hit area, is now a 44px square icon button; the chat "New" button (31px), the chat filter tabs (28px), the search-clear button and the gig card "View Packages" call-to-action (19px) all carry 44px targets on touch; the drawer account chip is 44px so it aligns with the sign-out button beside it; and the Google fallback button in the Linked Accounts card is 44x44, the size of the Google button it stands in for. The compact sub-header row keeps its 44px fingertip target through a transparent coarse-pointer overlay that now covers the whole row at every width.
- [x] **Contracts & Escrow Filter Toolbar Layout Restoration**: Fixed the large blank gap bug in `WorkflowWorkspace.tsx` across both Contracts and Escrow Center tabs by introducing `.sh-card.sh-filter-card` and `.sh-filter-card-actions` CSS rules, resetting flex-direction to row, removing buggy `flex: "1 1 280px"` vertical height expansion in flex columns, and ensuring clean responsive mobile stacking.
- [x] **"Make ideas visible." Editorial Section Design Overhaul & Hero Placement**: Moved `HandWrittenTitle` (`FeesSection`) directly beneath the Hero section (`LandingPageV2.tsx`), updated kicker pill layout above the stage, compact 380px stage height, and 2.4s loop with instant click-to-replay.
- [x] **Milestone Acceptance & Error UX Parity**: Client milestone acceptance (`POST /api/v1/escrow/milestones/:milestoneId/accept`) requires `requireFreshAuth(300)` because accepting releases escrow, and the same gate now covers funding, delivery submission and mutual dispute withdrawal; the dedicated `errorMessage` state and red `.workflow-message-error` banner across all workflow workspaces keep a step-up/error response from displaying as a green success message. (A previous pass had removed the acceptance gate for a smoother demo; the security test restored it.)
- [x] **Contract Direct Chat & User-ID Lookup**: Added "Chat with Client" / "Chat with Freelancer" button directly on executed contract cards; direct messaging accepts only a recipient `userId`, because resolving email, phone or UCID let a signed-in member enumerate which addresses and numbers have accounts.
- [x] **Hero Section Clean Layout Restoration**: Reverted the temporary edge-to-edge expansion back to the clean centered format (`max-width: 1120px`, `clamp(2.6rem, 7.6vw, 7.1rem)` headline, `680px` subheadline) while maintaining the interactive purple proximity pop animation.
- [x] **Hero Slogan Interactive Proximity Pop Animation**: Real-time cursor-proximity pop effect with smoothstep falloff, lerping, untransformed coordinate caching, purple `#a78bfa` hover glow, theme rest colors, and reduced motion safety in `LandingPageV2.tsx` and `LandingPage.tsx`.
- [x] **TIN Requirement Held for MVP**: TIN collection and 30% withholding penalty held for launch (`TIN_FEATURE_ENABLED=false`); Tier 1 verified freelancers can withdraw directly.
- [x] **Simplified Single-Tier Launch**: Tier 1 (National ID / Fayda) unlocks all core actions; Tier 2/TIN deferred to Phase 4.
- [x] **Clean MVP Verification Presentation**: Eliminated "MVP Launch Notice" banners and hidden deferred Tier 2/TIN cards from standard user view. Progression cleanly displays Account Created -> Verified Identity (bidding, contracts, wallet withdrawals).
- [x] **Platform-Wide 7% Only General Fee**: Unified the platform fee model to a flat 7% general platform fee (0% client surcharge, 7% deducted upon milestone release), eliminating withholding tax rows and secondary deductions from proposal breakdowns, fee calculators, and ledger allocations. **Updated 2026-11-12:** a 0.5% payment/disbursement provider fee was added, so the overall take is **7.5%** and freelancers keep **92.5%**. The 7.5% is **all-in** — it covers the commission and every cost the platform carries to move the money, including the cash-out charge absorbed at payout

- [x] `docs/ARCHITECTURE.md` updated: 12 missing modules added, 3 missing workers added, system diagram updated, External Boundaries corrected (B2C live), multilingual section added
- [x] `docs/DATABASE.md` updated: 14 missing models added, full StaffRole enum (7 values), GigStatus/GigOrderStatus enums, ContractStatus.CANCELLED and ProposalStatus.COUNTER_OFFERED added, erDiagram extended
- [x] `docs/API.md` updated: full auth route list (40 routes), finance module section, bot management section, gig moderation path corrected, TMS full routes, PATCH chat/status added, OpenSearch integration documented
- [x] `docs/DOCUMENT_PROJECT_ALIGNMENT_REPORT.md` regenerated against November 2026 codebase scan — **removed 2026-11-12**; its durable content moved into this file and into `docs/DOCUMENT_UNIFICATION_2026-11-09.md` → Part 8

## Product Journey

- [x] Registration, login, age gate, consent capture, and JWT sessions
- [x] **Authentication hardening, 2026-12-10**: constant-cost login (no timing oracle), conflict-safe concurrent OAuth/Telegram provisioning, provider-verified email claims (`OAuthProfile.emailVerified`) gating every merge, a first-password path for federated accounts (`POST /auth/password/set`), authenticated address replacement (`POST /auth/email/address/start` + `/check`, `409 EMAIL_IN_USE` instead of a merge), a service-level Telegram last-credential guard, a recent-session requirement on the deep-link handshake, one 10-character password rule, and the configured Mini App `initData` freshness window. Evidence: `docs/auth/AUTH_HARDENING_2026-12-10.md` and `tests/auth-login-signup-hardening.test.ts` (15). **Known limitation:** refresh tokens rotate but are not registered, so reuse of a leaked old token cannot be detected; `sessionVersion` covers revocation.
- [x] Google & Telegram social authentication and registration with role selection (Client vs Freelancer), session persistence, and cryptographic verification
- [x] Transactional email system (branded HTML templates for password resets, escrow order invoices/receipts with ETB amounts, platform movement alerts)
- [x] Telegram Mini App dual authentication (1-tap Telegram WebApp HMAC verification + secure Mobile Phone & PIN login)
- [x] Public user profiles with skills taxonomy, bio, and dynamic completeness score
- [x] Privacy-gated profile visibility (PUBLIC, PROPOSERS, PRIVATE)
- [x] Featured talent carousel with staff-pinned, top-rated, and recently verified algorithm
- [x] Contract double-blind review system with Bayesian rating averages and public responses
- [x] Freelancer portfolio items
- [x] Profile reporting and staff resolution queue
- [x] Tier 1 document submission, status, staff review, and access gate
- [x] Client job posting and own-job view
- [x] Freelancer job discovery, proposal submission, own-proposal view, and withdrawal
- [x] Client proposal review, shortlist/reject, and atomic acceptance
- [x] Generated contract PDF, party-only access, and both-party signatures
- [x] Milestone funding request with contract/milestone validation (wallet-first flow) — the wallet path places the milestone in `ESCROW_HELD`; it does not pay the freelancer at funding time
- [x] Contract execution auto-funds escrow from wallet if balance is sufficient
- [x] Telebirr C2B Web Checkout flow (preOrder initiation, web checkout redirect, return page handling) - deprecated path
- [x] Signed webhook processing and escrow-held transition - deprecated path
- [x] Client block: cannot withdraw with active contracts or open disputes
- [x] Delivery submission and BullMQ auto-release scheduling — reachable on both funding paths: a wallet-funded milestone reaches `ESCROW_HELD` like any other, so the freelancer can submit and the client gets the 24 h warning plus the 7-day auto-release timer
- [x] Client acceptance and atomic wallet release
- [x] Per-milestone dispute negotiation, evidence, mediation, arbitration, and resolution
- [x] Mutual dispute withdrawal via matched outcomes
- [x] Evidence bundle auto-compilation in object store
- [x] Mediator atomic queue claiming and arbitration award application
- [x] Tier 2 request/review and withdrawal gate
- [x] Wallet-mismatch compliance hold with no debit
- [x] Manual top-up submission, staff review, and wallet credit
- [x] Multi-rail payment choices across Instant Checkout, Manual Transfer, and Freelancer Withdrawals — **Telebirr is the only live rail** (C2B checkout + B2C payout); CBE Birr and M-Pesa clients exist but always throw `PaymentProviderUnavailableError`; the manual-transfer + receipt-attachment fallback is live on every rail
- [x] Manual verification fallback: actionable transfer fallback on API failure and receipt attachment to unconfirmed checkout requests (`POST /api/v1/wallet/topups/:topUpId/attach-receipt`)
- [x] In-app notifications and support chat surfaces
- [x] Telegram bot full 4-language support (English, Amharic, Afaan Oromoo, Tigrigna) with native authentic phrasing, 100% dictionary key parity (243 keys), dynamic user language preference sync, and localized push notifications
- [x] **Browser Web Push and unread reminders** — VAPID-backed `web-push` delivery to every registered device, a root-scoped push-only `/sw.js` (no fetch caching), endpoint upsert/delete, 404/410 cleanup and an eight-failure retirement threshold. New notifications push immediately; unread rows are revisited as one digest per user after `PUSH_REMINDER_COOLDOWN_MINUTES` and at most `PUSH_REMINDER_MAX_COUNT` times (`0` disables). The bell and Settings surface a compact toggle that reports unsupported/unconfigured/blocked/available/subscribed and offers a test push. Activating requires VAPID keys and HTTPS/localhost; when unconfigured the API reports `enabled: false` and no OS permission prompt is shown
- [x] **Chat email is one batched reminder, not one letter per message** — `new-message` is exempt from the per-event email (`EMAIL_EXEMPT_NOTIFICATION_TYPES`); the in-app row, the `notify:*` frame and Web Push are unchanged. The `chat-reminders` scan (every five minutes) emails one digest per member for the conversations they left unanswered past `CHAT_EMAIL_REMINDER_AFTER_MINUTES` (default 30), listing up to three with sender, preview and wait time. `ChatEmailReminder` makes it idempotent (`CHAT_EMAIL_REMINDER_MAX_COUNT`, default 1, `0` disables chat email), `CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` (default 180) spaces follow-ups, and reading or replying clears the streak. Staff-internal notes never trigger an email and never reach a client inbox. Covered by `apps/backend/tests/chat-email-reminders.unit.test.ts`
- [x] **Admin broadcast center** — Operations Console → Telegram Bot → Broadcasts: reachable-audience counts (suspended, guest-contact, chat-unlinked and unsubscribed accounts always excluded), escaped HTML rendering with a platform-controlled bold heading, 4,096/1,024 visible-character limits, eight selectable announcement presets, save-draft library with search and paging, test send to the caller, send/cancel behind `requireFreshAuth(600)`, a batched `telegram-broadcasts` worker with one 429 retry, per-recipient delivery rows (`SENT`/`FAILED`) and a delivery log; the broadcast's final status is `SENT`/`PARTIAL`/`FAILED` across all requested destinations. A broadcast can target bot users, one allow-listed channel from `PUBLISHING_ALLOWED_CHANNELS`, verified email recipients, verified non-opted-out phone recipients, or any combination; the channel post is tracked with `channelStatus`/`channelMessageId`/`channelError` and an Open-post link, email and SMS delivery have their own rows and counters, and `resolveBroadcastStatus()` reports `PARTIAL` when at least one requested destination succeeds and another fails. Email is offered only when SMTP or the Brevo API is configured; SMS is offered only when a supported provider has its complete credential set. Every real email/SMS carries a channel-scoped signed unsubscribe link, and SMS `SENT` means provider acceptance rather than guaranteed handset delivery. Covered by `apps/backend/tests/broadcast-message.unit.test.ts`, `broadcast-email.unit.test.ts` and `broadcast-presets.unit.test.ts`
- [x] Support runs entirely on the platform's own engine (no third-party agent inbox): ticket creation, agent auto-assignment/claim/reassign, OPEN/CLOSED workflow, live messaging, attachments, unread counts and audit trail
- [x] Native customer support chat end to end: public widget creates a ticket, the visitor receives a conversation-scoped token so replies and follow-ups work without an account, staff work the queue in the admin dashboard, and updates arrive live over the WebSocket
- [x] **Staff can start the support conversation from a case, not only from the inbox** — `GET /api/v1/chat/admin/users/:userId/thread` returns the member's newest `SUPPORT` thread and messages (closed included) and `POST /api/v1/chat/admin/conversations/message-user` reopens or creates it, assigns it to the officer, and sends the first message through `sendMessage`, so participants, read cursors, the socket frame, the notification job and the first-response SLA are stamped by one code path (an existing assignee is preserved, the officer joins as a participant, and only an unassigned ticket is handed to them). Risk & Fraud renders the thread beside the flag evidence with a rule-aware draft; a later message reuses the thread id. Both routes use the `/chat/admin` `requireStaffRole` set, refuse guest-contact identities, never reach a `DIRECT` thread, and audit `STAFF_SUPPORT_MESSAGE_SENT` / `STAFF_SUPPORT_CONVERSATION_STARTED`. Surface guard: `apps/backend/tests/chat-routes.test.ts`
- [x] WebSocket channel authorization: client-requested subscriptions and typing/read broadcasts verified against conversation membership
- [x] Staff KYC, top-up, dispute, TMS, and Finance queues
- [x] Finance reconciliation read models and fee credit ledger
- [x] Monthly withholding tax remittance reporting job
- [x] 7-day contract cooling-off **mechanism** (`cancelDuringCoolingOff`) —  **not armed in production**: `createContractFromProposal()` never sets `Contract.cancellableUntil`, so the endpoint always rejects with `CoolingOffExpiredError`. See *Verified Gaps Recorded* above

## Backend And Data Integrity

- [x] Mounted routers: auth, KYC, jobs, contracts, escrow, top-ups, disputes, chat, notifications, TMS, webhooks
- [x] Secured dispute router replaces the legacy unauthenticated router at mount time
- [x] Zod validation for shared and route-local payloads
- [x] Role, staff, party, ownership, KYC-tier, and state-transition checks
- [x] `PATCH /chat/admin/conversations/:id/status` Ã¢â‚¬â€ staff can close and reopen support conversations
- [x] `/chat` Ã¢â‚¬â€ Guest support with automated load-balanced staff assignment and staff-scoped access control
- [x] Self-bid prevention and one proposal per freelancer/job
- [x] Serializable proposal acceptance prevents multiple winners
- [x] One contract per job
- [x] One pending funding transaction per milestone enforced by database index
- [x] Telebirr C2B Web Checkout adapter with native Node.js RSA-PSS signing (`telebirr.signing.ts`), Redis fabric token caching (`telebirr.token.ts`), and body-embedded webhook signature verification
- [x] Provider transaction idempotency and signed raw-body webhooks
- [x] Guarded/transactional release, refund, and partial split prevent double credit
- [x] Partial split is capped at milestone amount
- [x] One dispute per milestone with multi-milestone contracts supported
- [x] Periodic KYC review marker preserves verified access
- [x] Object-store bucket initializes in local development
- [x] Integer minor units used for persisted monetary values
- [x] Append-only audit intent and database permission guidance
- [x] Cached KYC status correctly falls back to prior verified tier on upgrade rejection
- [x] Escrow release and refund track lifetime net earnings and gross spend
- [x] Contract completion checked synchronously when milestones reach terminal escrow states (handles partial splits)
- [x] Escrow release automatically credits PlatformOperatingAccount and logs PlatformFeeCredit
- [x] Escrow release monitors VAT threshold and alerts Finance
- [x] Auto-release worker respects the 7-day cooling-off window
- [x] KYC refresh worker sends re-review notifications to users
- [x] Server refuses to boot in production with a mocked PEP provider
- [x] Double-entry general ledger with zero-sum invariant enforcement (`LedgerAccount`, `LedgerJournal`, `LedgerEntry`)
- [x] Multi-script anti-circumvention engine (Amharic Fidel numerals, spelled words, obfuscation stripping, and leetspeak)
- [x] WebSocket real-time foundation mounted at `/api/v1/ws` with JWT authentication and channel subscriptions
- [x] Telebirr B2C disbursement rail with automatic wallet rollback on provider refusal and double-entry ledger posting

## Frontend

- [x] Responsive React/Vite shell and role-aware navigation
- [x] Browser registration/login and verification screens
- [x] Profile completion flow — a new account is taken to the profile section with the checklist open (`ProfileCompletionDialog`: photo, name and bio, and the skills for a freelancer), the "Finish your profile" banner waits until the session has warmed up (45 seconds in the workspace, or three or more views opened) so it never greets someone who has just arrived, and a dismissal is remembered per account until the profile is complete. The Mini App lands a new account on its Profile tab (account details and the Fayda identity check)
- [x] Jobs workspace (brief board) and Proposals workspace (the pipeline) as two separate sidebar tabs — browse and publish briefs in one, review and decide bids in the other
- [x] Sidebar activity dots — a tab lights a dot when something in it has not been looked at yet (unread notifications routed to that view, plus a per-user watermark for new briefs on the Jobs tab); the bell and the dots read one shared notification feed, and opening a view marks its notifications read
- [x] Contracts/milestones workspace with signing, PDF access, funding (Telebirr redirect), delivery, and acceptance
- [x] **Ethiopian Fiscal Calendar in the schedule calendar** — `CalendarScheduleView.tsx` (client Dashboard 2 → Calendar tab and Ops Console Overview) toggles between Gregorian and Ethiopian Fiscal (E.C./EFY) modes using `kenat` (`toEC`/`toGC`, 13-month grid with Pagume). Fiscal year runs Hamle 1 → Sene 30, labelled by the ending E.C. year (EFY 2019 = 2026/27), with Q1–Q4 quarter chips showing item counts and ETB totals. Dual Gregorian/E.C. + Ge'ez date display on cells and the selected-day agenda; mode switching keeps the selected date. `apps/frontend/src/lib/ethiopianCalendar.ts` is the single conversion point; all date-only arithmetic is timezone-free (`Intl.DateTimeFormat` pinned to UTC).
- [x] Payment return page (`PaymentReturn.tsx`) for processing post-checkout browser redirects
- [x] **Workspace dashboard shows only the account's own records** — the client/freelancer dashboard had two sources of fiction: `ShadcnCharts.buildLiveTimeSeries()` ended with a synthetic curve (ETB 48,000 floor, hand-tuned per-range profile, fixed rail split) and the KPI cards printed literal trends (`+18.4%`, `+24.2%`, `98.2% on-time`, `+5 this week`); `MarketplaceShadcnDashboard`'s `CONTRACT_META_MAP` attached a demo counterparty, a made-up contract title and a row-index-chosen payment rail to every real milestone. `GET /api/v1/escrow/milestones` now returns the contract title, the counterparty (resolved against the caller), the real payment rail and the funding timestamp, the charts are pure sums of real movements with an empty state instead of a curve, `dashboardAnalytics.ts` derives the KPI trends and prints "No prior 30d baseline" when there is no baseline, and a client sees their own posted briefs instead of other clients' briefs. Covered by `apps/backend/tests/escrow-milestone-ledger.test.ts`; documented in `docs/SYSTEM_DESIGN.md` §8.12 and `docs/API.md`
- [x] Disputes workspace with party actions
- [x] Wallet, manual top-up, top-up history, and withdrawal UI
- [x] Notification center and support chat
- [x] Staff compliance panel for dispute outcomes and TMS decisions
- [x] Staff live chat inbox: auto-poll (8 s), unread badges, OPEN/ALL filter, close/reopen conversation, auto-scroll, relative timestamps
- [x] Guest chat widget: displays assigned staff member, supports file attachments, and allows continuous follow-up conversations
- [x] Staff sidebar accessibility: independent scrolling containment for expandable operational menus with pinned sign-out action
- [x] Admin dashboard authentication: router-level `requireAuth` enforcement with granular `requirePermission` RBAC matrix
- [x] Polling-resilient API rate limiting (2,000 req/15m prod, 10,000 dev) with JSON error responses and client graceful 429 handling
- [x] Full support desk dispatch: real-time staff alerting on guest tickets, auto-assignment to all active staff roles, and shared queue visibility
- [x] Loading, empty, action-busy, and user-visible error/confirmation states in primary workflows
- [x] Complete Light/Dark mode design token system with WCAG AAA contrast, consistent brand colors, clean SVG icons without background box artifacts, and human-first copy
- [x] **Operations Console v2** (`apps/frontend/src/pages/ops/`) - single staff console replacing `StaffDashboard.tsx` + eight `Admin*Page.tsx` files (19 components retired); the console now renders **23 page components** under 23 page IDs plus 6 shared primitives
- [x] Command Center: Action Center ranking SLA breaches, risk, health, recon and queue work, with per-directive deep links
- [x] Dependency-free SVG charts (area, grouped bar, donut, sparkline, h-bars) with empty-data guards
- [x] Ctrl/Cmd+K command palette over pages and records, filtered by the signed-in role's permissions
- [x] Collapsible operations sidebar (3-bar toggle, persisted in localStorage) with the mobile drawer preserved below 860px
- [x] Working staff notifications popover (`GET /notifications`, mark-read) styled with the console's own tokens
- [x] Real evidence viewer over signed document URLs (`GET /kyc/documents/:id/url`) and stored milestone deliverables - no mock scans
- [x] Server-side search, filtering and pagination on every table page (debounced `q`, real totals)
- [x] CSV export of on-screen rows for Contracts and Reports (RFC 4180, UTF-8 BOM)
- [x] User moderation actions: suspend, reinstate, force KYC re-review; a forced re-review commits its marker and request audit before it attempts a transactional notice to the member's verified, non-erased account address, and `KYC_FORCED_REREVIEW_EMAIL_SENT` / `_FAILED` / `_NOT_ATTEMPTED` records the outcome with a stable `reasonCode` without undoing the saved action when mail fails. Targeted messages and full-access-only compliant account closure are also available from User Directory with native-dialog confirmation, inline accessible errors and audit evidence
- [x] TMS compliance actions: inspect rule payload, file STR with optional account suspension, dismiss flag, lift hold
- [x] Dispute workflow: claim, add evidence, escalate stage, send to arbitration, resolve
- [x] KYC decision history from `GET /kyc/:userId/history`
- [x] Nav visibility driven by `GET /admin/permissions/matrix`, with a render-time fallback for forbidden deep links
- [x] Carried-over staff surfaces rebuilt on the console's own patterns (two-pane queues, inline expand-row decisions, shared `Kv` stat strip)
- [x] WCAG AA contrast for tertiary text (`--ops-text-3`) in both light and dark themes
- [x] On-demand contract and user detail (removes a per-row N+1 request fan-out)
- [x] **Platform Fee Tracking** (`PlatformFeeCredit`)
- [x] **Withholding Tax Pool** (`PlatformOperatingAccount.accumulatedWithholdingMinor`)
- [x] **VAT Tracking** (`PlatformOperatingAccount.accumulatedVatMinor` / `VAT_THRESHOLD_MINOR` alerts)

### E. Risk & Compliance (TMS)
- [x] **KYC Tiers** (Tier 1 Fayda eSignet OIDC/PAR, Tier 2 Document, Tier 3 Enhanced)
- [x] **KYC Expiry & Renewal**
- [x] **Automated TMS Rules** (Structuring limits, Velocity caps, Round amounts)
- [x] **Compliance Holds** (Account freeze on high-risk flags)
- [x] **AML Flags & STR Filing Workflow**
- [x] **Risk workspace messaging** — an officer can ask the member to confirm a flagged detail (e.g. the phone and payout account behind a `WALLET_MISMATCH`) in the same thread Support uses, then file the STR, dismiss the flag, credit a late top-up or lift the hold. See `apps/frontend/src/pages/ops/components/CaseMessagePanel.tsx` and `apps/frontend/src/pages/ops/pages/Risk.tsx`
- [x] **Circumvention Counters & Auto-Suspension** (e.g. sharing contact info in chat)
- [x] **Circumvention Counters & Auto-Suspension** (e.g. sharing contact info in chat)

### F. Dispute Resolution
- [x] **Arbitration Protocol** (5-stage formal process)
- [x] **Staff Mediation Console**
- [x] **Evidence Bundle Assembly & Storage** (SHA-256 hashed JSON)
- [x] **Mandatory Cooling-Off / Deadlines** (7-day resolution SLAs)
- [x] Real-time `ws` layer: JWT-authenticated channels, chat typing/read receipts, staff alerts, and live `notify:*` event fan-out from the BullMQ notification worker
- [x] Admin operations platform (Phases 1Ã¢â‚¬â€œ8): RBAC permission matrix, hardened audit log, Users/Contracts/Payments/Escrow/Payouts/Ledger/Reconciliation/Reports/Risk/Monitoring, real-metrics Overview, manual payout settlement workflow
- [x] Gig order disputes via the polymorphic Dispute machine (raise / evidence / staff resolution with fee-aware ledger)
- [ ] Automated browser tests across client, freelancer, and staff roles
- [ ] Formal accessibility audit and assistive-technology testing
- [x] Multilingual translation integration for Amharic (አማርኛ), Oromiffa (Afaan Oromoo), and Tigrigna (ትግርኛ) alongside English with typed i18n system (**598 leaf keys, 41 nested objects, exact parity across all four languages**), persistent language selection (localStorage + `<html lang>`), theme-invariant header/footer language switchers, dynamic registration language preference sync, and full coverage across Landing V2, workspace navigation, auth header, subpages, `Yekis_translations.csv`, and Telegram bot ecosystem (243 bot keys).

## Marketing Site (Public)

- [x] Escrow explainer and 4-step trust process â€” rebuilt 2026-10-05 as a single-slogan stepper with one product screen per step (autoplaying tabs, keyboard-navigable, `inert` on inactive screens); the old pinned scroll board is gone
- [x] Dual CTA hero section
- [x] Transparent pricing and fees page
- [x] FAQ accordion with deep-linking
- [x] Privacy Policy and Terms of Service — complete version 1.1 public documents effective 2026-11-13, with 16 Privacy Policy sections, 22 Terms of Service sections, a shared accessible legal-document layout, and matching `docs/privacy-policy.md` / `docs/terms-of-service.md` copies. **External Ethiopian counsel approval is still outstanding.**
- [x] AFRO-TECH public-header pattern — fixed opaque bar, Space Grotesk wordmark, underline navigation with active-page state, circular theme control, and a 1024px right-drawer breakpoint; Yekis authentication, language, and theme controls remain available
- [x] Custom 404 and parameterized Thank You pages
- [x] Responsive layout with Mobile CTA and Cookie Banner
- [x] Landing V2 escrow stage mobile fix — the topic copy sits in a `.stage-copy` column beside the 3D icon and the pinned panel no longer uses `overscroll-behavior: contain`, so phones can scroll the page through all four steps (2026-12-03)
- [x] Landing V2 mobile CTA cleanup and two-up expertise grid — the hero action pair is hidden below 767px, the six expertise cards render as compact two-column tiles at 640px and below, and the Let's Build buttons share one row (2026-12-03)
- [x] Technical SEO (robots.txt, sitemap.xml, dynamic titles, meta descriptions, FAQPage schema)
- [x] Consent-aware GA4 analytics infrastructure
- [ ] Real case studies, reviews, and live proof counters (currently stubbed)
- [x] Multilingual translation integration — 4 languages supported: English (`en`), Amharic (`am` / አማርኛ), Oromiffa (`om` / Afaan Oromoo), and Tigrigna (`ti` / ትግርኛ) with real-time reactive switching, theme-invariant switcher components, and complete parity across all marketing surfaces and `Yekis_translations.csv` (**598 leaf keys per language, 41 nested objects, verified 2026-11-17**).

## Automated And Manual Verification

- [x] Backend TypeScript build passes
- [x] Frontend TypeScript/Vite production build passes
- [x] Backend Vitest suite passes
- [x] Linkage tests cover proposal payload shape and job-scoped route
- [x] Linkage tests cover contract/milestone funding identifiers
- [x] Linkage tests cover contract signature, dispute, Tier 2, and withdrawal paths
- [x] Live local happy path: register -> KYC -> job -> proposal -> contract -> fund -> webhook -> submit -> release
- [x] Live local Tier 2 review and withdrawal scenario
- [x] Live local dispute through partial split
- [x] Live local wallet mismatch hold and TMS dismissal
- [x] **Support and dispute SLAs enforced server-side** — first-response and resolution clocks per queue, business-day arithmetic (Monday to Saturday), the facts stored (`Conversation.firstRespondedAt` / `resolvedAt`, `Dispute.firstRespondedAt`), the state attached to both staff queues, a filter for breached cases, and `GET /api/v1/admin/sla/summary` for reporting. Covered by `tests/sla-enforcement.test.ts`. **Not** escalated: nothing is auto-reassigned or auto-closed
- [x] **CBE Birr and M-Pesa handled manually** — choosing either rail in the wallet switches straight to the manual transfer flow with that rail's instructions and a receipt upload, instead of attempting a checkout the backend refuses
- [x] Backend unit/integration suite — **61 test files, 595 tests, all passing** (`apps/backend/tests/`). Baseline at `a15177e` was 567 passing / 8 failing across 4 files; all 8 failures are fixed
- [x] **ESC-003 escrow-semantics suite** (`tests/escrow-wallet-funding-semantics.test.ts`, 20 tests): wallet funding ends in `ESCROW_HELD` with the freelancer unpaid; submit → accept → `RELEASED` credits the freelancer only then; the 24 h warning and the auto-release timer are scheduled and the auto-release job pays out; a wallet-funded milestone is disputable by either party; release is refused from `ESCROW_HELD` / `WORK_IN_PROGRESS` / `PAYMENT_PENDING`; insufficient balance, concurrent double-funding and idempotent retries all behave
- [ ] Concurrency stress test for acceptance, webhooks, release, and dispute resolution
- [x] Auto-release worker test using controlled time — the auto-release job body moved to `src/queue/autoRelease.handler.ts` so it can be called without a live BullMQ consumer, and `tests/escrow-wallet-funding-semantics.test.ts` drives it end to end
- [ ] Provider contract tests using real sandbox payloads/signatures
- [ ] CI required checks for build, test, lint, migration validation, and dependency scanning — **partially done**: `.github/workflows/ci.yml` runs the doc-parity check, secret scan, backend type-check, route-audit baseline gate, backend `pnpm test`, fresh-database check, and the frontend production build. **Still missing:** frontend lint as a required check, a migration-validation gate, and a dependency scan (e.g. `pnpm audit` / Dependabot) as a blocking check. `.github/workflows/deploy.yml` is a placeholder with no deploy steps

## External Integrations

- [ ] Production Fayda API integration and approved credentials
- [ ] Production PEP/sanctions screening source
- [x] Telebirr C2B Web Checkout integration (fabric token caching, RSA-PSS signing, preOrder creation, web checkout redirect, body-embedded webhook verification, mock fallback)
- [ ] Live Telebirr production credentials verification and settlement reconciliation
- [ ] CBE Birr collection sandbox verification and reconciliation —  the CBE client is a **stub** that throws `PaymentProviderUnavailableError`; the integration path (Star Pay vs. classic CBE Birr merchant flow) is still pending CBE confirmation (PAY-004)
- [ ] M-Pesa collection sandbox verification and reconciliation —  the M-Pesa client is a **stub** that throws `PaymentProviderUnavailableError`; Master Design `PAY-003` marks M-Pesa **REMOVED**, so this needs a product decision before any work
- [x] Real payout/disbursement API with pending, success, failure, reversal, and reconciliation states (Telebirr B2C disbursement with `PayoutTransaction` lifecycle)
- [ ] Production SMS credentials/templates/delivery monitoring
- [x] **Onboarding OTP over email** — the signup flow proves control of the signup address with a 6-digit code before the account is created. `POST /api/v1/auth/email/code` and `POST /api/v1/auth/email/verify` are unauthenticated (the code is proven before the account exists), the code is stored only as a salted SHA-256, and registration adopts the proof onto `User.emailVerified` / `User.emailVerifiedAt`. `GET /api/v1/auth/verification/channels` tells the client which channels the host can actually deliver. Covered by `apps/backend/tests/email-verification.test.ts`. **Still open:** production SMTP credentials and delivery monitoring — without them the code goes to the server log, which is a testing affordance, not a production one
- [x] **Sign-in takes a number or an address; an address can create an account** — `POST /api/v1/auth/login` reads `identifier`, `email` and `phone`, and `normalizeLoginIdentifier` turns `0911223344`, `251911223344` and `+251911223344` into the same `+251…` before the lookup, so the four forms reach the same account. The browser sign-in field is `type="text"` and sends the value as `identifier` (it was `type="email"`, so the browser's own validation refused a number and the request never left the page). `RegisterInput.phone` is **optional**: an account created from an address alone is given the reserved `+2510…` placeholder number the federated sign-ins use — no real subscriber's number is written into the PII store — and it can use the platform immediately, but it cannot receive a payout until a number is claimed for it (a KYC step, not a sign-up one). The Mini App proves the address with the same six-digit code the web sign-up uses before the account is created. Covered by `apps/backend/tests/auth-identity.test.ts`
- [x] **Telegram account linking from the web** — a signed-in member connects their chat from **Settings → Linked Accounts**: the dashboard calls `POST /api/v1/auth/telegram/link/start`, which mints a one-time session id in Redis and returns the bot deep link `https://t.me/<bot>?start=lk_<sid>`; the bot's `/start` handler consumes the session (the command argument is read as the **string** grammY stores it as), releases an **unused** bot shell that still holds the Telegram id, refuses a Telegram id that belongs to another account **with activity on it** (two accounts are never merged — the session is marked `conflict` and the dashboard says so) and binds the chat; the dashboard polls `GET /api/v1/auth/telegram/link/:sid/status` until it flips to `linked`, then re-reads `GET /api/v1/auth/identities`. `DELETE /api/v1/auth/telegram/link` disconnects it. Covered by `apps/backend/tests/account-linking-and-role.test.ts`, `apps/backend/tests/bot-updates.test.ts` and `apps/backend/tests/bot-command-payload.unit.test.ts`
- [x] **Verifying the address already on a signed-in account** — the onboarding pair (`POST /api/v1/auth/email/code`, `POST /api/v1/auth/email/verify`) is unauthenticated because the proof is raised before the account exists, so it refuses an address that is already registered. `POST /api/v1/auth/email/verification/start` and `POST /api/v1/auth/email/verification/check` are the authenticated mirror: the address is read from the signed-in account and never from the request body, a code issued for one account cannot redeem against another, and a successful check stamps `User.emailVerified` / `User.emailVerifiedAt` with an `ACCOUNT_EMAIL_VERIFIED` audit row. Covered by `apps/backend/tests/account-linking-and-role.test.ts`
- [x] **The account type is changeable** — `POST /api/v1/auth/role` moves the signed-in member between `CLIENT`, `FREELANCER` and `BOTH` on the same row. It requires a fresh, strong credential (`requireFreshAuth(180)`), moves **no** historic record (contracts, proposals and jobs keep the type the member held when they were created), and re-mints the token pair with `auth_time`/`amr` carried over so a role change never creates a fresh credential window. Covered by `apps/backend/tests/account-linking-and-role.test.ts`
- [ ] Production push verification (Telegram push delivery and monitoring on the live host)
- [ ] Confirm FIC STR filing operating procedure; the platform records but does not submit filings

## Security, Compliance, And Operations

- [x] Local Docker services for PostgreSQL/pgaudit, Redis, MinIO, and OpenSearch
- [x] PostgreSQL host port documented consistently as `5433`
- [x] Environment example and secret separation
- [x] Helmet, CORS, rate limiting, body limits, and upload limits
- [x] KYC and contract documents stored outside PostgreSQL
- [x] 10-year record retention enforced in code (`AuditLog.retentionUntil` + a purge job with a hard ten-year floor in SQL). **WORM object storage configuration is still open**
- [x] PDPP data-subject access / portability / erasure tooling (complete export, member erasure, and a full-access-only audited admin closure path that retains the AML and financial records)
- [ ] Ethiopian production hosting/data residency verified
- [ ] Production object versioning, object lock, retention, and restore test
- [ ] Production secret manager and rotation procedure
- [ ] TLS, restricted CORS origins, secure headers, and rate limits tuned for production
- [ ] Database least-privilege roles, AuditLog revokes, and pgaudit verified after deployment
- [ ] Central logging, metrics, alerting, Sentry, and financial reconciliation dashboards
- [ ] Backup, restore, disaster recovery, incident response, and rollback drills
- [ ] Legal approval for contracts, privacy, consent, age, KYC, AML, tax, and retention policies
- [ ] Penetration test and dependency/security scan before launch

## Remaining Engineering Work (Not External)

*Items whose blockers are credentials, counsel, vendors, accountants or people are **not** listed here — they are tracked under External Integrations, Launch Readiness and `docs/COMPLIANCE_BLOCKERS.md`. This table is the engineering-only backlog, graded for effort: **XS** ≈ under an hour, **S** ≈ a day, **M** ≈ a week, **L** ≈ multi-week. It was carried over from `docs/DOCUMENT_PROJECT_ALIGNMENT_REPORT.md` (removed 2026-11-12) so the effort grading survives the consolidation.*

| # | Item | Effort |
|---|---|---|
| 1 | **Arm the 7-day cooling-off right** — set `Contract.cancellableUntil` in `createContractFromProposal()` and add a regression test | S |
| 2 | **10-year retention + purge job + WORM** — add retention columns to `AuditLog` / `TransactionFlag` / `Dispute`, an archival worker, object lock, and a restore test | M |
| 3 | **PDPP erasure confirmation delay** — the member flow and the implemented admin closure path execute immediately; add the documented 30-day confirmation/scheduling window if counsel requires one (the retained-field legal review is tracked separately as external) | M |
| 4 | **Wire the breach-notification dispatch** — uncomment the `notificationQueue` call and add a user-notification path | S |
| 5 | **Frontend automated tests** — the runner and the first suites now exist (the Yekis Guide), but the workspace, wallet, ops console and auth flows are still uncovered | M |
| 6 | **Deploy pipeline** — replace the `deploy.yml` placeholder with a real image build/push/deploy | M |
| 7 | **CI hardening** — add frontend lint, migration validation, and a dependency scan as required checks | S |
| 8 | **Extend `check-doc-parity.mjs`** to cover frontend counts (i18n keys, ops pages), queue names, and financial constants — the CI gate that would have caught most of the drift this checklist had to record by hand | M |
| 9 | **Delete or consolidate `src/middleware/requireKycVerified.ts`** — dead code; every live import is `src/middleware/hardBlock.ts` | XS |
| 10 | **Decide PAY-003** — delete the M-Pesa stub or finish the integration and amend the Master Design | S |
| 11 | **Model the payment-provider fee per provider** — the 0.5% provider fee is now configurable and routed through the fee engine, but it is still one flat rate applied to every provider | S |
| 12 | **UCID as the transactional join key** — `User.ucid` exists and resolves, but transactions link to `User.id` | M |
| 13 | **KYC state-change notifications** — fire a user notification on `VERIFIED` / `REJECTED` (UX-AUDIT F-11) | S |
| 14 | **Lighthouse gate + measured score** — no gate in CI, no measured score against the ≥80 target | M |
| 15 | **KPI instrumentation** — no time-series store, no uptime monitor, no KPI measurement code | M |

**Completed since the alignment report was generated (2026-11-09):**

-  **Fee copy cleanup** — `FeesPage.tsx` no longer says "2% WITHHOLDING"; the row reads "WITHHOLDING TAX / DEFERRED" (`docs/COMPLETENESS_CHECKLIST.md` → *MVP Scope Adjustments* → *Platform-Wide 7% Only General Fee*).
-  **Stale "default (5)" comment** — `autoRelease.worker.ts` was split; the job body moved to `autoRelease.handler.ts` and the comment went with it.
-  **Payment-provider fee moved out of `withdrawFromWallet`** — the hardcoded `0.005` literal at cash-out is now a configurable, fee-engine-routed component collected at release. The platform's overall take is **7.5%** (7% commission + 0.5% provider fee) and the freelancer nets **92.5%** (`docs/DECISIONS.md` → *Unified 7.5% Fee Engine*).
-  **Escrow auto-release timing flake** — see *Verified Gaps Recorded*.

## Launch Readiness

- [x] Full intended journey is visible and operable with local development adapters
- [x] Architecture, API, database, setup, walkthrough, and change documentation are current
- [ ] All external identity/payment providers are verified in sandbox
- [ ] Real payout moves money and reconciles correctly
- [ ] Production infrastructure and compliance controls are validated
- [ ] Pilot acceptance test completed with client, freelancer, compliance, finance, and support stakeholders
- [ ] Go-live approval and rollback owner recorded

## Verification Commands

```bash
docker compose ps
pnpm --filter backend test
pnpm --filter backend build
pnpm --filter frontend build
```
