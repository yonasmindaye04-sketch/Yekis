# Yekis Jobs Functional Walkthrough

Last validated: 2026-12-26

> **Draft knowledge articles from member questions (`modules/ai-support/{knowledgeDraft,agent,ai-support.routes}.ts`, `features/ai-support/{screens/QuestionInsights.tsx,api/controlPlane.ts,components/layout/Primitives.tsx,screens/Knowledge.tsx}`, `tests/ai-support-knowledge-draft.unit.test.ts`) (2026-12-26)**:
> - **Why**: Question Insights showed which questions the corpus does not answer, but writing the article was a copy-paste into the upload form — and an upload is indexed immediately, so there was no review step between "a question was asked" and "the assistant answers members from it".
> - **What changed**: `knowledgeDraft.ts` builds a plain-text draft from the recorded questions (title, the questions with asks/members/coverage, the articles that already answered part of it, suggested keywords, review notes), saves it as a `KnowledgeDocument` with `status: "DRAFT"`, `sourceType: "draft"`, `sourceRef: "ai-support:insights"` and no chunks — retrieval reads only `INDEXED`/`PROCESSING`, so a draft cannot be answered from — and publishes only via `POST /knowledge/drafts/:id/publish` (re-chunk through `reindexDocument`, best-effort embedding, `AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED`). `serializeDocument` reports the new `draft` status with a `draft` HealthPill and `stats.draft`; `docs/API.md` no longer claims a `PATCH /knowledge/docs/:id` content route that does not exist. Routes: `POST /knowledge/draft/preview`, `POST /knowledge/draft` (optional `{ publish: true }`), `GET /knowledge/drafts`, `POST /knowledge/drafts/:id/publish` (writes behind `settings.manage`). The Question Insights screen gained **Draft article** on every row and a review dialog with editable title/collection/body, the source questions and suggested keywords, and **Save as draft** / **Save & publish**. Route baseline 361 → 365; collections regenerated.
> - **What it means**: an uncovered question becomes an answerable article in one reviewed step, and nothing reaches a member without an explicit staff publish. Retrieval ranking and assistant behaviour are unchanged until someone publishes.
> - **Verified**: `pnpm --filter backend type-check`; `pnpm --filter backend test:unit` (111 files, 1184 tests, including 11 new draft tests with Prisma/indexer/audit mocked); `pnpm --filter backend route-audit:check` + `route-audit:baseline` (365 routes); `node scripts/check-api-collection-parity.mjs` (365/365); `pnpm --filter frontend build`; `pnpm --filter frontend test` (56 files, 360 tests, including 14 screen source contracts; the pre-existing `press-pop-action` reduced-motion flake failed on some runs and passed on others); `node scripts/check-doc-parity.mjs`; `node scripts/scan-secrets.js`. Not run: the database-backed AI Support control-plane suite and the Docker build.

> **Financial, Receipts & KYC workbench rollout: the shared two-screen language applied to every remaining Ops Console case page (`pages/ops/pages/{Receipts,KycQueue,Contracts,Payments,Payouts,Escrow,Reconciliation,WithholdingReports,Reports}.tsx`, `pages/ops/components/workbench.tsx`, `styles/ops-console.css`, `tests/ops-financial-console.test.ts`) (2026-12-26)**:
> - **Why**: after Risk & Fraud, Profile Reports, Support Desk and Dispute Mediation moved to the two-screen workbench language, Receipts, KYC Reviews and every Financial-section page (Contracts, Payments, Payouts, Escrow, Reconciliation, ERCA Withholding, Reports) still used the legacy chrome: `PageHead`/`SecTitle`/`Kv` strips, `Kv` stat rows computed over the visible page, and — for Contracts/Payments/Payouts — a split pane that auto-selected row 0 instead of opening the queue first.
> - **What changed**: frontend-only; no route, service or payload changed. The language is packaged once in `components/workbench.tsx` (`WbKpi`, `WbCheck`, `WbDoc`, `WbNotice`, `WbFact`) plus a shared `.ops-wb-*` CSS section at the end of `ops-console.css`; every page is its own inline-size container (`container-name: ops-wb-page`, breakpoints 920/900/720/520/360/300px), uses `--tone-*` colour mixes only, keeps geometry theme-invariant, and the desktop decision bar reserves 148px right padding for the floating Ask Yekis launcher. Each queue page now opens with the heading, four tinted-band KPI cards, an icon search + filter toolbar and a fixed-layout table with pager and per-row **Review**; opening a case shows the breadcrumb, case title with bold status labels, left-column fact/check/document cards and a right column with the decision guide, above a sticky **Decision** bar. Receipts keeps the `OpsActionModal` approve/reject flow; KYC keeps the split document preview/compare (`.ops-wb-kyc-*`) and the `Correct to match card` correction; Contracts keeps the milestone/funding tables and the live `feeConfiguration` combined-fee line; Payments keeps the receipt/webhook viewer and the linked-workbench decision bar; Payouts keeps the gross → fee → WHT → net facts, the `payouts.settle` gate and the `CONFIRMED | FAILED | REVERSED` terminal lock; Escrow keeps the `escrow.release`/`escrow.freeze` gates and the honest funding-rail labels; Reconciliation keeps the provider-vs-ledger variance facts and exception CSV export; WithholdingReports keeps the ERA filing-reference flow and `Account 2050` references. Reports becomes a workbench dashboard: four headline KPI cards, the **Financial Totals (All-Time Verified)** fact grid (including `Platform fees (4000)` / `Disbursement fees (4010)`), chart cards on `.ops-wb-panel-grid`, and the live operational-queue table + `.ops-wb-queue-detail` routing panel. The auto-select-row-0 behaviour was dropped so queues open first (a selected case only falls back to the first row when it leaves the filtered set); `focusId` deep links still open the case directly. `Ledger.tsx` was aligned with the `origin/main` ledger workbench (`.ledger-*` design) and build-verified with this rollout. `tests/ops-financial-console.test.ts` (29 tests) guards the shared shell, queue/case/decision markers, the KPI grid, container queries, launcher clearance, theme-token discipline and the per-page permission gates.
> - **What it means**: every Ops Console case page now reads the same way — scan the queue, filter from a headline card, decide from the case with the action always in reach — while every existing behaviour (server-side search/filters/paging, permission gates, hotkeys, confirmation modals, deep links, CSV exports) is preserved.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend test` (55 files, 346 tests; 29 in `tests/ops-financial-console.test.ts`); `pnpm --filter backend type-check`; `pnpm --filter backend route-audit:check`; `pnpm --filter backend test:unit` (107 files, 1108 tests; the first run hit the pre-existing timing flake in `press-pop-action.test.tsx`, untouched by this change, and the rerun passed clean); `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js`. No backend code changed; the database-backed backend suite, the fresh-database migration check and the Docker image build were not run.

> **Dispute Mediation console: queue KPI cards and a two-screen case workspace (`pages/ops/pages/DisputeQueue.tsx`, `styles/ops-console.css`, `tests/ops-dispute-console.test.ts`) (2026-12-26)**:
> - **Why**: Dispute Mediation was the last case console outside the Risk & Fraud / Profile Reports / Support Desk design language — a `Kv` stat strip computed over the visible page, and a split-pane `q-card` / `queue-detail` workspace that stacked scope, evidence, outcome selection, settlement math, the recommendation box and the workflow buttons into one scrolling column with no case header or decision bar.
> - **What changed**: frontend-only; no route, service or payload changed. The queue screen now renders the **Dispute Mediation** heading, four tinted-band KPI cards (**Matching disputes**, **On this page**, **Escrow in view**, **SLA breached**) that keep the old filter presets with an active outline, an icon search box, an **All stages** filter and a ghost refresh above a fixed-layout table (**Dispute**, **Stage**, **SLA**, **Opened**, **Escrow**, per-row **Review**) with the server pager. Because the staff queue endpoint returns no weekly-stats block, each card's foot line explains the figure and a chip carries the filter state instead of a week-over-week delta. Opening a case shows the **Dispute Mediation / <category>** breadcrumb, job title with bold stage + SLA labels and the held escrow; the left column renders **Case** facts, the pale-blue **Original Scope & Terms** card (scope, disputed milestone, **View deliverable file** or an explicit no-deliverable note) and **Stage 2 — Evidence Statements** with side-coloured bubbles (client blue, freelancer violet, mediator emerald, internal notes now an amber visual class); the right column renders **Mediation Resolution** (outcome buttons tinted by the side they pay, the feature-flagged split slider, the server-authoritative settlement preview, the recommendation textarea) and **Case workflow** (claim, add evidence note, escalate stage, send to arbitration — same stage/permission gates). A sticky **Decision** bar holds **Confirm Final Resolution** / **Record Arbitration Award** with the permission/stage hint, reserves 148px right padding for the Ask Yekis launcher and becomes static below 720px. A deep-linked case not on the current page widens the stage filter once (there is no staff fetch-by-id route) and a case still missing shows an explicit not-found state. All `.dispute-*` rules live in the inline-size `dispute-page` container at the end of `ops-console.css` with 920/900/720/520/360/300px breakpoints and theme-safe `--tone-*` mixes; the legacy dispute-only rules (`.scope-box`, `.milestone-box`, `.ev-*`, `.outcome-*`, `.calc*`, `.split-lbl`) were removed with the markup that used them, while the shared workbench kit stays for the pages that still use it. `tests/ops-dispute-console.test.ts` guards class coverage, the KPI grid, container queries, launcher clearance, theme tokens, the queue/case markers, the wired workflow actions and the legacy-class removal.
> - **What it means**: mediators scan real queue totals, filter from a headline card, and decide a case while seeing the scope, both parties' evidence and the settlement math together. At narrower widths the cards step 4 → 2 → 1, the case becomes one column and the decision bar scrolls with the case instead of covering it. Every existing behaviour — server-side search/stage/paging, the breached-only view, the split preview behind its feature flag, the permission gates and the three confirmation modals — is preserved.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend test` (54 files, 317 tests; 11 in `tests/ops-dispute-console.test.ts`, plus the pre-existing `tests/ops-dispute-workflow.test.ts` gating guards); `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js`. No backend code changed; backend checks and the Docker image build were not re-run.

> **Question Insights: the AI Support Center reads what members ask (`modules/ai-support/{insights,ai-support.routes}.ts`, `features/ai-support/{screens/QuestionInsights.tsx,api/controlPlane.ts,components/layout/nav.ts,SupportCenter.tsx}`, `tests/ai-support-insights.unit.test.ts`) (2026-12-26)**:
> - **Why**: assistant turns and member ratings were already persisted but invisible to the people who curate the corpus. Nobody could see the most asked questions, the questions no article answers, or the answers rated unhelpful — so the knowledge base grew by guesswork.
> - **What changed**: `insights.ts` groups `AiInvocation` answer turns by normalised question (case/whitespace/trailing-punctuation insensitive) and reports asks, distinct members, covered vs not-covered turns, grounding, the weakest confidence, cited articles and attached `AiAssistantFeedback` ratings; it also returns summary rates, intent coverage, the not-covered list and the unhelpful-feedback list, all PII-redacted and capped at 5,000 turns per window. New read-only routes `GET /api/v1/ai-support/insights` and `/insights/export` (`support.handle`), a new **Question Insights** screen (six KPI cards, intent-coverage table, three tabs, period switcher, text filter, refresh, CSV export, honest empty/error states) and a one-click path from an uncovered question into the Knowledge Base. Route baseline is now 361; catalogue, Postman and Bruno collections regenerated.
> - **What it means**: staff can see what people ask and where the corpus falls short, then write the article — the assistant answers from it on the next turn. The screen is read-only: ratings never re-rank retrieval and nothing changes the assistant autonomously.
> - **Verified**: `pnpm --filter backend type-check`; `pnpm --filter backend test:unit` (110 files, 1167 tests, including 12 new insights tests with Prisma mocked); `pnpm --filter backend route-audit:check` + `route-audit:baseline` (361 routes); `node scripts/check-api-collection-parity.mjs` (361/361); `pnpm --filter frontend build`; `pnpm --filter frontend test` (56 files, 354 tests, including 8 new screen source contracts; the pre-existing `press-pop-action.test.tsx` timing flake failed on the first run and passed on rerun, untouched by this change); `node scripts/check-doc-parity.mjs`; `node scripts/scan-secrets.js`. Not run: the database-backed AI Support control-plane suite and the Docker build.

> **Platform Ledger journal-detail redesign (`apps/frontend/src/pages/ops/pages/Ledger.tsx`, `apps/frontend/src/styles/ops-console.css`, `apps/frontend/tests/ops-audit-fixes.test.tsx`, `docs/ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md`) (2026-12-26)**:
> - **Why**: the Ledger page showed a grid of up to 12 generic account cards and a split-pane journal workbench that did not match the supplied journal-detail reference, hid accounts beyond the card cap and made the debit/credit legs, references and current balances harder to read as one audit surface.
> - **What changed**: `Ledger.tsx` now composes the reference detail view — a white top strip with the `Ledger / <type> · <date>` breadcrumb and right-aligned `ETB` total, the journal description with bold text-only `Balanced`/`Unbalanced` status, a two-column body (`Journal entries` semantic debit/credit table with bold `Total` footer and `References` card on the left; `Current account balances` table on the right) and a sticky white action bar (`Open reconciliation queue` gated by `ui.can("reconciliation")`, `Export CSV`, `View signed voucher`). Every account is shown: core GL accounts use friendly labels, all `2100-USER-*` wallets roll into an `N user wallets (net)` row, and negative wallets render as individual bold red rows. The journal select, debounced server search, `JOURNAL_TYPES` filter, refresh, pager, `focusId` deep-link effects, CSV exports and `EvidenceViewer` voucher preview are preserved in a compact switcher toolbar; `sel.dr === sel.cr` remains the exact `BALANCED`/`UNBALANCED` source guard. All `.ledger-*` CSS sits at the end of `ops-console.css` inside an inline-size `ledger-page` container: fixed-layout tables truncate long labels visually, stack to labelled rows below 560px, the grid collapses at 920px, and the action bar becomes static with Ask Yekis launcher clearance below 720px; colours come from existing tokens and theme-safe tone inks with no new dark-theme rules or low-opacity status pills.
> - **What it means**: auditors see one journal's legs, references and chart-of-accounts position on one screen, with all wallet liabilities and negative balances visible instead of capped cards, while deep links, search, pagination and exports behave as before.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend exec vitest run tests/ops-audit-fixes.test.tsx` (9 tests); `node scripts/check-doc-parity.mjs`; `node scripts/check-lockfile-parity.mjs`; `node scripts/scan-secrets.js`. Not run: physical touch device or browser visual pass.
> **YekisBot plain-text answers: no Markdown symbols, no repeated titles (`modules/ai/{plainText,answer,service,prompts,knowledge}.ts`, `modules/agent/service.ts`, `generate-kb.js`, `tests/{plain-text,agent}.unit.test.ts`, `docs/{SYSTEM_DESIGN,CHANGELOG,PROJECT_CONTEXT}.md`) (2026-12-26)**:
> - **Why**: answers rendered in the plain-text chat panel showed literal `**bold**`, `#` headings, backticks and `- ` bullet dashes; the no-model answer repeated an article's title because generated bodies kept their H1 while `quoteArticles()` also prefixed `title` (“Saving a freelancer” three times).
> - **What changed**: added `toPlainText()` and applied it to deterministic quoted answers, model answers/steps/related questions and every agent turn; prompts forbid Markdown. `quoteArticles()` skips the duplicate title prefix when the body already starts with the title. `generate-kb.js` strips Markdown and the duplicate H1 from article bodies and retained entries, and `knowledge.ts` was regenerated with the same 124 articles (73 from `docs/platform-guide/articles/` + `staff/`, 51 retained; blocked ids absent). The platform-guide pack (73 articles) was deployed to `yekis-test` on AletCloud, which runs lexical retrieval over `knowledge.ts`.
> - **What it means**: member answers read as clean prose with no raw Markdown symbols and no repeated heading. The one-article-under-60-lines rule, blocked-article exclusion and staff-article filtering are unchanged.
> - **Verified**: `pnpm --filter backend type-check`; `pnpm --filter backend test:unit` (106 files, 1093 tests, including new plain-text and knowledge-body assertions); `pnpm --filter backend route-audit:check`; `node scripts/check-doc-parity.mjs`; `node scripts/scan-secrets.js`; `node generate-kb.js` idempotent at 124 entries. Not run: database-backed integration suite, frontend build and Docker image build.

> **YekisBot knowledge-pack integration: 11 reviewed articles, merged instructions and retrieval rules (`modules/ai/{knowledge,prompts,answer,retrieval,service,intent,evals/golden}.ts`, `modules/ai-support/defaults.ts`, `modules/agent/{escalation,router,service}.ts`, `tests/knowledge-pack.unit.test.ts`) (2026-12-25)**:
> - **Why**: the assistant had no reviewed articles for the platform overview, client/freelancer steps, identity verification, milestone protection, profile visibility, account/data rights, contacting support, safety reporting, wallet guidance or workspace navigation. Retrieval had no relevance floor, no three-article cap, no question-phrase matching and marked any hit as HIGH confidence. The pack's fees/reviews files also disagreed with live code (missing 0.5% provider fee; review submission described as unavailable).
> - **What changed**: merged all 14 pack articles (11 added, `fees`/`disputes`/`reviews` updated; `auto-release` gains the warning/hold nuance) and added the supplied `dashboard-pipeline` article (86 articles total), following live code — 7% + 0.5% = 7.5% all-in fees, live double-blind contract reviews, no hourly-rate field, no Featured Talent demo fallback. The reported “what does the pipeline option do in the dashboard” question now returns `dashboard-pipeline` (78) instead of `dashboard-kpis` (11); its previous home `workspace-navigation` no longer asks “What is the Pipeline view?”. `KnowledgeArticle.questions` is now indexed as phrases; work/platform cannot select an article alone; broad platform questions route to `how-yekis-works`; requests for another member's contact data return no article; `MIN_RELEVANCE_SCORE` drops weak matches; model prompts receive at most three articles; the no-model path shows and cites one best article; HIGH confidence requires the top match to clear `HIGH_CONFIDENCE_NORMALIZED` (0.60). The system prompt now merges the pack's answer/never rules, and escalation adds account takeover, stuck verification, threats/harassment, legal threats, data-rights (privacy@yekis.com), duplicate charges and repeated failed help. Existing stock `AiAgentConfig.instructions` upgrades once by old-prompt SHA-256; custom instructions are preserved.
> - **What it means**: members get grounded answers for the new review topics, unrelated questions get an honest "not covered — contact Support", the model sees no more than three articles, and the provider-free answer is one article rather than a multi-article dump. Review/fees/featured answers now agree with deployed behaviour.
> - **Verified**: `pnpm --filter backend type-check`; `pnpm --filter backend test:unit` (105 files, 1064 tests, 13 new knowledge-pack tests); `eval:assistant --retrieval-only` 89 cases recall@4 1.00 / MRR 0.84; `pnpm --filter backend test tests/ai-support-control-plane.test.ts` (10 tests, real Postgres/Redis, including the stock-instruction upgrade). The full integration suite's 4 unrelated `route-inventory`/`withdrawal-preconditions` failures were not re-run; Docker build not run.

> **Docs, legal pages and support-copy reconciliation (`apps/frontend/src/{TermsPage,PrivacyPage,FAQPage}.tsx`, `docs/{terms-of-service,privacy-policy,USER_FAQ,DASHBOARD_CONTENTS_REFERENCE,DECISIONS,SYSTEM_DESIGN,FLOW,PROJECT_CONTEXT,COMPLIANCE_BLOCKERS}.md`) (2026-12-25)**:
> - **Why**: public copy and reference docs still described the pre-7.5% fee (7% / 93%), a removed `DEMO_TALENTS` fallback, unpersisted Featured Talent fields as synthetic placeholders, the obsolete `Review.contractId @unique` limitation and missing review UI, and omitted the Privacy Policy's hosted-AI disclosure for YekisBot.
> - **What changed**: Terms §10 (en/am/om/ti plus `docs/terms-of-service.md`) and FAQ fee copy now state 7% platform commission + 0.5% payment/disbursement provider fee = 7.5% all-in, freelancer nets 92.5%, 0% client surcharge. `USER_FAQ.md` and `DASHBOARD_CONTENTS_REFERENCE.md` now match code: no demo fallback (error + Retry / empty state), no hourly-rate field, API-conditional optional fields with modal `—` fallbacks, contract reviews `@@unique([contractId, authorId])` with live `ContractReviewPanel` and `GigOrders` review submission, live profile/modal review viewing, respond/dispute API-only, and backend-returned combined reviews. Privacy Policy sharing (en/am/om/ti plus `docs/privacy-policy.md` §6) discloses that YekisBot sends redacted policy questions to the configured hosted AI provider (Gemini/OpenAI/NVIDIA NIM) and withholds thread content/query embeddings unless explicitly enabled. `DECISIONS.md`, `SYSTEM_DESIGN.md`, `FLOW.md` and `PROJECT_CONTEXT.md` stale fee/gig-review/AI-disclosure references were reconciled.
> - **What it means**: members and support read the actual fee split, see honest empty/loading states with no synthetic talent data, and are told when YekisBot uses a hosted AI provider. Version 1.1, the 13 November 2026 effective date and the outstanding external Ethiopian counsel-approval status are unchanged.
> - **Verified**: `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js`, `pnpm --filter frontend build`, `pnpm --filter frontend test` (53 files, 298 tests). No backend code changed; backend type-check, route audit and database-backed suites were not re-run.

> **Profile Reports console: queue KPI cards, server filters and a case workspace with decision bar (`pages/ops/pages/ReportsQueue.tsx`, `styles/ops-console.css`, `opsApi.ts`, `opsBackend.ts`, `opsTypes.ts`, `api/client.ts`, `api/mockData.ts`, `modules/profiles/staff-profile.routes.ts`, `tests/ops-profile-reports-console.test.ts`) (2026-12-25)**:
> - **Why**: the Profile Reports queue had no visible queue-wide counts, no way to narrow by severity, repeat offender or active escrow, and a deep-linked report outside the current page had no fetch-by-id path. A report opened as an inline expansion instead of the designed case workspace, so the report reason, account facts, evidence, reporter, moderation history and decision controls were not laid out as one review surface.
> - **What changed**: `GET /api/v1/staff/reports` now accepts `status` (`OPEN` for `PENDING` + `UNDER_REVIEW`, `ALL`, or an exact status), `reason`, comma-separated `severity`, `search` (minimum 2 characters over display name, email, UCID or report details), `repeat=true`, `escrow=true` and `reportId`, and returns a queue-wide `stats` block (`awaitingModeration`, `criticalHigh`, `repeatOffenders` `{ count, change }`; `escrowAtRisk` `{ amountMinor, changeMinor }`; `computedAt`) computed over open reports independently of the active filters, with each change comparing the current 7 days against the prior 7 days and each account's active escrow exposure counted once. Rows now include the derived `severity` from the real `ReportReason` enum, prior report/warning counts, active contract count, escrow exposure, checks and resolved moderation `history`. The queue renders the **Profile Reports** heading, four clickable tinted-band KPI cards with `Since last week` change badges, search plus **All violation types** / **All statuses** filters and a table (`Reported user`, `Violation`, `Severity`, `Reported`, `Escrow`, **Review**), plus the permission-gated featured-carousel refresh. A case shows the `Profile Reports / <violation>` breadcrumb, name with severity/status labels, escrow total and active-escrow state, **Why this was reported** (tinted quote/reason card), **Reported account** (email, role, KYC, history, Inspect), **Submitted evidence**, the blue-tinted **Reporter** card, **Moderation history**, and a sticky **Decision** bar with note-template select and **Dismiss**, **Hide profile**, **Ban & suspend** confirmations. Existing hotkeys (`↑↓`, `W`/`H`, `B`, `D`, `R`), evidence viewer, action modal and `ui.navigate("users", sel.reportedUserId)` are preserved; `opsApi.profileReport(id)` loads deep-linked cases and the offline mock mirrors the filters and stats. All `.report-*` styles live in the inline-size `report-page` container at the end of `ops-console.css` with 920/900/720/520/360/300px breakpoints, `--tone-*` colour mixes, text-only statuses and theme-safe colour-only overrides; the queue reserves pager/launcher clearance and the desktop decision bar reserves right padding for the Ask Yekis launcher, becoming static below 720px.
> - **What it means**: moderators see the four headline counts for the whole open queue before filtering, can click a card or use the toolbar to narrow the list, and can open a deep-linked report the same way as a table row. The case brings the reason, reported account, evidence, reporter and prior decisions together on one screen, with the decision controls kept in reach while reviewing and collapsing cleanly on narrower screens.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend test` (53 files, 298 tests; 7 in `tests/ops-profile-reports-console.test.ts`); `pnpm --filter backend type-check`; `pnpm --filter backend route-audit:check` (359 routes); `pnpm --filter backend test:unit` (103 files passed, 1027 tests passed; 1 unrelated timing-sensitive failure in `press-pop-action.test.tsx`); `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js` and `git diff --check`. Not run: database-backed integration suite and Docker image build.

> **Risk & Fraud console: evidence-first case workspace and server-counted queue (`pages/ops/pages/Risk.tsx`, `components/CaseMessagePanel.tsx`, `ops-console.css`, `modules/tms/{tms.routes,tms.service}.ts`) (2026-12-24)**:
> - **Why**: the redesigned queue and case markup had no `.risk-*` styles, so KPI captions and figures ran together and the toolbar, queue and case layout were unstyled. The queue also only asked for pending flags, could not filter overdue STRs, had no queue-wide counts or trend, and could not fetch a deep-linked case by id.
> - **What changed**: `GET /api/v1/tms/queue` now accepts `status=ALL`, `overdue=true` and `flagId`, and returns queue-wide `stats` for **Awaiting review**, **Critical alerts**, **STR overdue** and **STR filed** with this-week-minus-last-week change. The four KPI cards filter the queue on click; search, rule type, status and refresh sit above the table, and each row has **Review**. Opening a flag gives a case workspace: masked evidence, user context, an activity timeline with review notes, and the member's Messages thread (dates, waiting/replied status, reply draft, Send message, Open in Support Desk) side by side. A grouped Decision bar holds Lift hold, Dismiss flag, File STR and the late-top-up Credit client action. `.risk-*` rules use a named inline-size container with 920/900/720/520/360/300px breakpoints, `--tone-*` colour mixes, text-only statuses, a desktop decision bar that reserves room for the Ask Yekis launcher, and a static bar below 720px. `tests/ops-risk-console.test.ts` guards class coverage and the layout/token contracts.
> - **What it means**: staff can scan real queue totals, filter from a headline card, and decide a case while seeing the evidence and the member's conversation together. At narrower widths the cards step from four to two to one column, the queue uses its card layout, the case becomes one column, and the decision bar scrolls with the case instead of covering it.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend test` (52 files, 291 tests; 6 in `tests/ops-risk-console.test.ts`); backend type-check, route audit (359 routes) and `pnpm --filter backend test:unit` (102 files, 1007 tests); Chrome checks at 1521×720 light/dark, 1280/1024/900/768/600 widths and 390×844 / 360×800; doc parity, lockfile parity, secret scan and `git diff --check`. Not run: database-backed integration suite and Docker image build.

> **Marketplace, proposal and dispute read tools for the Yekis AI Agent (`modules/agent/{registry,router,service,schemas,types,tools/{marketplace,support}}.ts`, `modules/gigs/gigRead.service.ts`, `modules/jobs/jobRead.service.ts`, `modules/disputes/disputeRead.service.ts`, `tests/agent.unit.test.ts`) (2026-12-25)**:
> - **Why**: the agent could explain wallet, fee, transaction, contract, verification and profile facts, but `my gigs`, `my gig orders`, `my jobs`, `my proposals` and `my dispute` all fell through to the generic policy answer. The plan's next read-tool step called for caller-scoped gig/order, job/proposal and dispute reads with a minimal projection.
> - **What changed**: added five code-registered read-only tools: `marketplace.gigs` (own gigs: status, category, package prices, rating, order count), `marketplace.job_orders` (buyer and seller orders: status, escrow state, total, dates, revision state, dispute/review presence), `marketplace.jobs` (own postings: status, category, budget range, deadline, proposal count, contract presence), `marketplace.proposals` (own submitted proposals: status, quoted amount, estimated days, job status, contract presence) and `support.dispute_status` (own disputes: stage, category, deadlines, outcome, mediator presence). New `gigRead.service.ts`, `jobRead.service.ts` and `disputeRead.service.ts` re-apply the member ownership predicates and never select descriptions, cover letters, requirement answers, milestone breakdowns, attachments, counterparties, evidence files, statements or free text. The router gained `gigs`, `gig_orders`, `jobs`, `proposals` and `dispute_status` routes (gig-order and proposal checks run before the broader gig/job checks; `what is a dispute?` stays policy); the service composes deterministic answers with new `gig`/`gig_order`/`job`/`proposal`/`dispute` evidence types and explicit limitations. No write capability was added.
> - **What it means**: a signed-in member can now ask about their own gigs and orders, job postings, submitted proposals and dispute stage, and receive an answer built from their own records only, without exposing counterparties or free text and without sending member facts to a hosted model. Every new flow works with the model disabled and degrades to a `limited` response when a tool fails.
> - **Verified**: backend type-check, `pnpm --filter backend test:unit` (103 files, 1015 tests, including 37 agent tests), frontend build, route audit, doc/lockfile parity and secret scan; new `tests/agent.integration.test.ts` (4 tests on real Postgres + Redis: ownership, free-text/attachment exclusion, telemetry/audit rows, deterministic turns, cross-account isolation). Full `pnpm --filter backend test` reported 4 failures outside this change in `route-inventory` (1) and `withdrawal-preconditions` (3) at the time of the change; in a review rerun, `route-inventory` reproduced 1 failure while `withdrawal-preconditions` passed. Docker build not run.

> **Support Desk queue and case workspace fixes (`pages/ops/{pages/SupportDesk.tsx,opsApi.ts}`, `styles/ops-console.css`, `modules/chat/{chat.routes.ts,chat.service.ts}`, `tests/ops-support-desk.test.ts`) (2026-12-25)**:
> - **Why**: the redesigned Support Desk dropped deep-linked tickets (stuck on `"Loading…"`), coerced `"All statuses"` back to `"OPEN"`, sorted `sort=waiting` by `createdAt`, left the search icon outside the input, omitted card borders/padding on Conversation and Requester, skipped the `support-page` container class on the case view, used bordered status pills (against `rule.md` §2), lacked violet/green KPI bands, showed `Unassigned` tickets as assigned to `Support`, kept the internal-note toggle checked across tickets, and lacked a labeled **Send reply** button and launcher clearance.
> - **What changed**: stored `focusedConversation` with live refresh on send/claim/socket events, fixed `status=ALL` filtering across `SupportDesk.tsx` and `opsApi.ts`, ranked `sort=waiting` by computed waiting minutes on the server and scoped KPI stats for restricted staff, reset `internal` on ticket change/close, added `support-page` + `support-card` classes, fixed `.support-search` icon positioning, made `.support-status` bold text only, added violet/green KPI bands, widened the Conversation column (`1.85fr / 1fr`), added sender+timestamp bubble headers, formatted queue wait hours concisely with full-date tooltips, showed `"Unassigned"` when unclaimed, and rendered an outlined **Close ticket** button plus an explicit **Send reply** / **Save note** submit button with desktop launcher clearance.
> - **What it means**: Support Desk deep links, filtering, waiting sort, theme parity, mobile breakpoints, and visual hierarchy now work consistently.
> - **Verified**: updated `tests/ops-support-desk.test.ts` and ran CI checks (see below).
> **Support Desk follow-up — back option, fit-to-viewport queue and legacy CSS cleanup (`pages/ops/pages/SupportDesk.tsx`, `styles/ops-console.css`, `tests/ops-support-desk.test.ts`) (2026-12-25)**:
> - **Why**: the redesigned queue kept a two-line Subject cell (bold subject plus the full last-message snippet) and a second Requester line (display name plus email). With the shared `.tbl td { white-space: nowrap }` those strings widened the table, pushed the subject column out of view and produced horizontal and vertical scrollbars on a five-ticket queue; the case view only had a low-contrast breadcrumb with no back wording; and the legacy split-messenger CSS still matched the new `.support-bubble*`/`.support-composer-*` classes, hiding the staff-bubble sender on the green bubble and clipping the **Send reply** label to 34px.
> - **What changed**: queue rows now follow the design: one-line subject with ellipsis (`title` carries the full text), requester email, date-only `25 Dec 2026`, waiting time or `—`, and **Review**. `.support-queue .tbl` is `table-layout: fixed` with 24/9/14/11% columns plus a 124px action column, all cells ellipsize, and header labels are title-case 12.5px. Five tickets now fit a 1582×956 viewport with no scrollbars; at ≤768px the shared table switches to cards and subject/email wrap. The case loading, error and active headers now show an `ArrowLeft` **Back to Support Desk** breadcrumb link that calls `closeCase()`. The old `.support-workspace`/`.support-thread-*`/`.support-window*`/`.support-mobile-back`/`.support-bubble*`/`.support-composer-*` rules (487 lines) were removed so only the current `.support-*` block styles the page. Tests guard the back link, fixed/ellipsized columns, and a single bubble/composer rule set.
> - **What it means**: staff have an obvious way back to the queue, can see all five tickets and every column without scrolling, and the conversation bubble and composer render as designed in both themes.
> - **Verified**: `pnpm --filter frontend build`; `pnpm --filter frontend exec vitest run tests/ops-support-desk.test.ts` (12 tests); doc/lockfile parity and secret scan; headless-Chrome static-render checks at 1582×956 (light/dark), 1280×800, 768×900 and 500×844. Backend untouched.


> **PR-9: profile summary read tool + last-intent fee follow-up (`modules/agent/tools/account.ts`, `router.ts`, `service.ts`) (2026-12-24)**:
> - **Why**: profile completeness/availability had no read tool, and fee follow-ups after a calculation needed context instead of falling back to policy.
> - **What changed**: added `account.profile_summary` (8th read-only tool; self-only, no contact/identity data) with `PROFILE_SUMMARY` deterministic answer; router now uses stored `lastIntent` so `what about 20,000?` after a fee calculation reuses the fee calculator. Tests and docs updated.
> - **What it means**: members can ask about their profile completeness/availability and keep a fee conversation going with just a new amount.
> - **Verified**: backend type-check, `pnpm --filter backend test:unit` (102 files, 1003 tests), route audit, doc/lockfile parity and secret scan. Not run: DB-backed integration suite and Docker build.
> **PR-8 engineering completion: transactions tool, escalation offers, citation provenance, upload embeddings (`modules/agent/{escalation,tools/finance,tools/knowledge}.ts`, `modules/ai/{indexer,knowledge,retrieval,answer}.ts`) (2026-12-24)**:
> - **Why**: members could not ask about wallet transactions; high-risk reports had no path to a human ticket; uploaded documents were never embedded and citations lacked source/version/update metadata.
> - **What changed**: added `finance.transactions` as the 7th read-only tool (self-only, minimal projection); deterministic escalation triggers attach a confirm-required support-ticket preview to high-risk policy answers (missing money/payout, locked account, active dispute, fraud, self-harm, repeated failure, privileged-action request; how-to excluded). Citations/evidence now carry `sourceType`, `sourceRef`, `version` and `updatedAt` for managed documents. Upload/reindex start `indexKnowledgeDocumentById()` best-effort embedding when embeddings are configured; `retrieval-test.uploadedLexicalOnly` is computed from actual embedding state. Tests added for transactions, escalation, citation metadata and upload embedding.
> - **What it means**: a member can view recent wallet transactions; a high-risk answer offers an editable ticket before anything is created; knowledge uploads become vector-searchable when configured and citations are traceable to a version.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (102 files, 1001 tests), `pnpm --filter frontend test` (51 files, 279 tests), route audit, API collection parity (359/359), doc/lockfile parity and secret scan. Not run: DB-backed integration suite and Docker build.

> **AI Support Center Conversations cleanup: collapsible navigation, one page header and a wider thread (`features/ai-support/components/{layout/AppShell,Shared}.tsx`, `screens/{Conversations,Overview,Analytics,Handoff,Settings}.tsx`, `support.css`, `tests/ai-support.test.ts`) (2026-12-24)**:
> - **Why**: Conversations duplicated its title as a large in-page hero below the top-bar heading and squeezed a wide inbox plus a static context column into a 1440px column. On tablet widths the thread metadata collapsed to one token per line, the compact selects clipped their labels, and dot-based status indicators were still used in the shell and shared primitives.
> - **What changed**: the top bar is the only page heading. The sidebar brand row now has a labelled hamburger that collapses the sidebar; the top-bar hamburger reopens it or opens the mobile drawer. The Conversations screen fills the workspace beneath the 56px top bar; inbox is a 300px rail at `xl`, while below that inbox, thread and context are single panes. The board is an inline-size container: at 1280px or wider its 320px context column is static, otherwise **Context** opens a right-side overlay with a dismissible backdrop. The thread feed and composer share a 780px reading width, the header keeps metadata on one line and wraps actions below the title when space is short, and opening a single-pane conversation scrolls to the latest message. `Badge` no longer renders dots and the support-team avatar presence dot is now a text status line; unread counts use an “N unread” label instead of an avatar bubble; and compact single-line controls reset inherited block padding so select labels are not clipped.
> - **What it means**: staff see a taller conversation thread, a single clear page header, consistent left alignment across inbox, thread and composer, and text-only statuses. Tablet and phone layouts show a full-width inbox or thread instead of squeezed columns; the context pane stays one button away.
> - **Verified**: `pnpm --filter frontend test` (51 files, 285 tests; 16 in `tests/ai-support.test.ts`), `pnpm --filter frontend build`, headless Chrome checks at 1534×900, 1920×1080, 1280×800, 768×900 and 390×844 covering sidebar collapse/reopen, mobile drawer, context overlay/backdrop and feed height.

> **Ask Yekis wide-screen panel height cap (`components/assistant/yekisBotAssistant.css`, `tests/responsive-platform.test.ts`) (2026-12-24)**:
> - **Why**: on desktop the panel's `calc(100dvh - 90px)` cap with a `68px` bottom offset let its top reach 22px, so the sticky 60px topbar covered the panel header and close button on wide or short windows.
> - **What changed**: the base `.yekis-bot-panel` is capped at `max-height: min(62dvh, calc(100dvh - 150px))`, matching the compact 62dvh phone sheet and leaving at least 82px above the panel, while the `≤1024px` rule stays at `min(62dvh, calc(100dvh - 220px))`. `tests/responsive-platform.test.ts` guards both caps.
> - **What it means**: the panel header and close button remain visible below the topbar on desktop and long answers scroll inside the panel body; mobile sizing is unchanged.
> - **Verified**: `pnpm --filter frontend test -- tests/responsive-platform.test.ts` (7 tests), `pnpm --filter frontend build`, headless Chrome at 1907×1012, 1366×768, 1025×720, 1025×400 and 390×844, doc/lockfile parity and secret scan.
> **PR-7 / WP5 part 1: knowledge retrieval policy enforcement (`modules/ai/{retrieval,knowledgePolicy}.ts`, `modules/ai-support/agent.ts`) (2026-12-24)**:
> - **Why**: the Knowledge screen’s scope, staleness and weight settings were not read by retrieval; uploaded docs were invisible in hybrid/vector mode; archived docs could still be returned (vector SQL had no `archivedAt` filter; built-in code corpus ignored archive state).
> - **What changed**: `knowledgePolicy.ts` defines the 180-day stale-collection default, explicit `collectionScopes` overrides and bounded positive `collectionWeights`. `searchKnowledgeForAssistant` loads `knowledge.settings` + document metadata once per request, applies them to uploaded documents, filters archived article ids from lexical/uploaded/vector candidates, and vector SQL now requires `archivedAt IS NULL AND status IN ('INDEXED','PROCESSING')`. Uploaded documents (still lexical-only) are included in lexical and hybrid results and reserve a slot in vector mode. `updateKnowledgeSettings` validates scopes/weights; `retrieval-test` reports `uploadedHits` / `uploadedLexicalOnly`.
> - **What it means**: staff knowledge scope, staleness, weight and archive changes now affect the next assistant retrieval; uploaded documents remain searchable in every mode; archived indexed documents stop being cited.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (101 files, 994 tests), `pnpm --filter frontend test` (51 files, 278 tests), route audit, API collection parity (359/359), doc/lockfile parity and secret scan. Not run: database-backed integration suite and Docker build.

> **Home attention buttons scale proportionally on phones (`styles/shadcn-dashboard.css`, `tests/responsive-platform.test.ts`) (2026-12-24)**:
> - **Why**: the **Needs your attention** action pills kept a fixed 44px minimum height at `≤1024px` while the rest of the row already wrapped below the title; on a 320–480px phone they looked oversized and left the amount/action group pinned to the left.
> - **What changed**: `.sh-attention-strip` now establishes an inline-size container; below its 680px content width the row action and compact primary action size their height (`clamp(28px, 9.5cqi, 40px)`), padding, gap, font and arrow from `cqi`, and the right-hand group aligns to the trailing edge. A coarse-pointer `::after` restores a 44px touch target without inflating the visible button.
> - **What it means**: phone buttons shrink smoothly with the card instead of jumping to a fixed 44px, remain on-screen at 320px, and keep a fingertip-sized hit area; tablet/desktop sizes are unchanged.
> - **Verified**: `pnpm --filter frontend exec vitest run tests/responsive-platform.test.ts` (7 tests), `pnpm --filter frontend build`, headless Chrome checks at 320–1440px, and docs/parity checks.

> **Ask Yekis dark-theme softening and grid removal (`components/assistant/yekisBotAssistant.css`) (2026-12-24)**:
> - **Why**: the dark theme used the saturated neon accent (`#5ee08a`) and full-strength semantic colours for glows, suggestion icons, related chips and feedback controls, which looked harsh against the dark panel; a decorative grid pseudo-element also added lines behind the content.
> - **What changed**: the dark theme now uses a muted sage palette (`#171c19` base, `#e7ede8` text, `#a9b5ad` muted, `#8ec3a2` accent) plus scoped soft tones (`warning #c7a574`, `success #7db694`, `info #86a1c2`, `teal #7bb0aa`, `error #c78f93`, logo `#7db694`) resolved through `--yekis-bot-tone-*` variables for every glow, card, chip, feedback button, shadow and border; the light palette is unchanged. Removed the `.yekis-bot-panel::before` grid overlay so the panel is a plain solid base with only faint glows.
> - **What it means**: dark mode is softer and calmer while keeping readable contrast, and the panel no longer shows gridlines.
> - **Verified**: `pnpm --filter frontend build`, frontend tests, headless Chrome light/dark checks, doc/lockfile parity and secret scan.

> **PR-6: confirmed support-ticket creation from the agent (`modules/agent/{ticketPreview,tickets,tools/support}.ts`, `agent.routes.ts`, `YekisBotAssistant.tsx`) (2026-12-24)**:
> - **Why**: the agent could not hand a member to the Support Desk, and there was no explicit preview/confirm gate for a write.
> - **What changed**: added the pure `support.ticket.prepare` tool and `confirmation_required` turn response with an editable ticket preview. New `/api/v1/agent/tickets/preview` issues a one-time Redis confirmation bound to the user/session/tool/preview hash (10-minute TTL); `/tickets/confirm` consumes it only on exact preview match, calls existing `createConversation()`/`sendMessage()` with `AI_PREPARED_CONFIRMED` origin and `ai-prepared` meta tag, audits issue/consume/create, and remembers success for 24h so replay returns the same ticket. Changed preview → `409 PREVIEW_CHANGED` (original still usable); expired/missing → `409 EXPIRED`. Panel renders editable subject/details/category with Confirm and Cancel buttons.
> - **What it means**: members can turn a support issue into a real Support Desk ticket only by confirming the exact preview. No money/KYC/dispute/other write tool exists.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (100 files, 986 tests), `pnpm --filter frontend test` (51 files, 277 tests), route audit, API collection parity (359/359), doc/lockfile parity and secret scan. Not run: database-backed integration suite and Docker build.
> **PR-5: short-lived multi-turn agent sessions and New chat (`modules/agent/session.ts`, `agent.routes.ts`, `YekisBotAssistant.tsx`, `api/client.ts`) (2026-12-24)**:
> - **Why**: turns were stateless, so the fee clarification could not accept an amount on the next message, and the panel had no way to start a fresh conversation.
> - **What changed**: Redis sessions keyed by authenticated user id + session UUID with a 30-minute sliding TTL store only six text turns, last intent and a pending fee marker. `/api/v1/agent/turn` accepts/returns `sessionId`; a pending clarification is completed by a follow-up amount (`10,000`). Added `POST /api/v1/agent/session/reset`. The panel stores the session id per tab, sends it on follow-ups, and adds a four-language **New chat** button that clears state and the stored session.
> - **What it means**: members can answer the fee clarification with just the amount; the session holds no record values and is scoped to the signed-in user. New chat starts clean.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (100 files, 981 tests), `pnpm --filter frontend test` (51 files, 277 tests), route audit, API collection parity (357/357), doc/lockfile parity and secret scan. Not run: database-backed integration suite and Docker build.
> **PR-4: contract and verification read tools; website assistant wired to `/api/v1/agent/turn` (`modules/agent/`, `contracts/contractRead.service.ts`, `kyc/kycStatus.service.ts`, `components/assistant/YekisBotAssistant.tsx`, `api/client.ts`) (2026-12-24)**:
> - **Why**: the agent could only read wallet/fees/policy and the website panel still used `/api/v1/ai/ask`, so members could not use the new agent from the product.
> - **What changed**: registered `marketplace.contracts` (party-scoped, minimal projection) and `account.verification_status` (`getKycStatus`, status/tier/document types only); deterministic router/answers handle contract and KYC-status questions with typed evidence and limitations. The AI Support Center tools list renders all five registry tools read-only. The website panel calls `POST /api/v1/agent/turn` first, falls back to `/api/v1/ai/ask` if unavailable, surfaces 429s, renders evidence titles/limitations, and labels deterministic answers with new four-language `recordsMode` copy.
> - **What it means**: members can ask about their own wallet, a fee calculation, contract/milestone status or verification status in the existing assistant panel; these answers are deterministic and never send member facts to a hosted model.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (100 files, 978 tests), `pnpm --filter frontend test` (51 files, 277 tests), route audit, API collection parity (356/356), doc/lockfile parity and secret scan. Not run: database-backed integration suite and Docker build.
> **Ask Yekis readability refresh and smooth open animation (`components/assistant/YekisBotAssistant.tsx`, `yekisBotAssistant.css`, `yekisBotCopy.ts`) (2026-12-24)**:
> - **Why**: the assistant used the older flat card layout and rendered `<dialog open>` while setting `popover="auto"` imperatively — an open dialog attribute is not a shown popover, so native top-layer promotion and light dismiss did not work reliably. The green glass gradient also made secondary text hard to read, glows were too strong, the open animation used an animated blur/scale pop, and most buttons were transparent outlines.
> - **What changed**: rebuilt the panel with a scoped light/dark readability palette (`#f7fcf8`/`#0d1b12`/`#3d4f43`/`#0f6b32` light; `#0e1712`/`#f1f7f3`/`#bccdc2`/`#5ee08a` dark) for every text role with no text opacity, a solid panel base with glows at `.35`/`.25`, and opaque tinted button backgrounds in distinct tones with smooth colour transitions. The panel stays mounted and toggles `.is-open` for an opacity/transform/visibility transition (no blur/filter or size/offset animation), with reduced motion disabling panel transitions/animations; the native `popover="auto"` + `closedby="any"` light-dismiss behaviour and ≤1024px bottom-nav offsets are preserved.
> - **What it means**: Ask Yekis is readable in light and dark themes, opens and closes smoothly without a blur pop, has solid distinct buttons, and keeps answers, tickets, new chat, citations, steps, related questions, action navigation and feedback working.
> - **Verified**: `pnpm --filter frontend build`, `pnpm --filter frontend test`, `tests/responsive-platform.test.ts`, headless Chrome open/close transition checks, light/dark visual snapshots, doc parity, lockfile parity and secret scan.

> **First read-only Yekis AI Agent layer (PR-3) (`modules/agent/`, `modules/escrow/wallet.service.ts`, `POST /api/v1/agent/turn`) (2026-12-24)**:
> - **Why**: the assistant had no orchestrator, executable tool registry, typed evidence or member-scoped read tools; the wallet read was inline in a route and the AI Support Center had no real tools to show.
> - **What changed**: new `modules/agent/` (deterministic router, code registry, Zod executor with actor injection/timeout/hashed telemetry, typed evidence bundle, deterministic service) and routes `POST /api/v1/agent/turn` + `GET /api/v1/agent/tools`. Tools: `knowledge.search`, `finance.fees.calculate` (live `calculateFees()` engine), `finance.wallet_summary` (new self-only `getWalletSummary()` shared with the existing wallet route). Wallet/fee answers are deterministic server-side templates; policy questions delegate to the existing grounded assistant. `/turn` uses the AI budget and audits turn/tool events. AI Support Center lists the three read-only tools with metrics; no write tool exists.
> - **What it means**: members can get their own wallet balance and a deterministic fee breakdown with typed evidence (`account`, `calculation`, `policy`) and explicit limitations; no member facts are sent to a hosted model in these flows.
> - **Verified**: backend/frontend type-checks, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (100 files, 975 tests), `pnpm --filter frontend test` (51 files, 277 tests), route audit, API collection parity (356/356), doc/lockfile parity and secret scan. Not run: database-backed integration suite and Docker build.

> **AI runtime privacy and resilience foundation (PR-2) (`modules/ai/{redaction,budget,circuit,provider,service,ai.routes,retrieval}.ts`, `modules/ai-support/{runtime,memory,telemetryRetention}.ts`, `queue/aiTelemetryRetention.worker.ts`) (2026-12-24)**:
> - **Why**: member questions and thread context could reach the hosted model without PII redaction or output scanning; AI calls had no per-user budget; provider outages were paid on every request; error responses could reach logs; invocation telemetry (including full answers) had no retention; and a hybrid request with no usable embeddings still reported hybrid.
> - **What changed**: emails, Ethiopian phone numbers and long references are redacted from model-bound text and sender names are dropped from thread prompts; generated output containing PII is discarded for the deterministic answer. `/api/v1/ai/ask` enforces per-user minute/day and per-conversation hourly Redis budgets (429 `AI_BUDGET_EXCEEDED`, `Retry-After`); approved thread help uses the same budget and falls back deterministically when exhausted. `generateJson` retries a 429 once honoring `Retry-After`, skips calls while a small circuit is open after repeated transient failures, and never stores provider response bodies; Gemini now sends the key in a header. `/ai/status` reports provider circuit state and the truly effective retrieval mode (embeddings-configured check); startup warns `ai.retrieval.degraded`. `/ai/ask` audit events are content-free; `AiInvocation.answer` is a 500-char excerpt; a daily `ai-telemetry-retention` worker deletes rows older than `AI_TELEMETRY_RETENTION_DAYS` (default 30); memory erasure removes a user's/conversation's invocations.
> - **What it means**: hosted inference is bounded in cost, failure and data exposure while the deterministic answer guarantee is unchanged. The privacy flags remain off pending the written data-processing decision.
> - **Verified**: `pnpm --filter backend type-check`, `pnpm --filter backend test:unit` (99 files, 961 tests), `route-audit:check`, doc/lockfile parity and secret scan. Not run: DB-backed integration suite and image build.

> **Hosted AI is default-deny for member content; fabricated tool registry removed (`modules/ai/data-policy.ts`, `modules/ai/provider.ts`, `modules/ai/service.ts`, `modules/ai/retrieval.ts`, `modules/ai-support/`, `features/ai-support/`) (2026-12-23)**:
> - **Why**: a provider key alone allowed thread messages, deal context and member-text retrieval queries to reach a hosted model before any privacy approval, and the new AI Support Center listed ten generic tools that no executor could run.
> - **What changed**: `generateJson()` requires a surface; only public policy answers are allowed by default. Thread replies/digest/deal extraction stay on the deterministic path until `AI_ALLOW_THREAD_CONTENT=true`; hybrid/vector retrieval stays lexical until `AI_ALLOW_QUERY_EMBEDDINGS=true`; `/api/v1/ai/status` reports the allowed surfaces and effective retrieval mode. The seeded generic tools were removed, only code-registered tools can be listed (none exist yet), and the arbitrary `/agent-tools` create/update/delete routes and UI were removed. The Agent Configuration tool tab now says tool execution is not implemented.
> - **What it means**: operators can still use free hosted inference for public policy Q&A, but member content no longer leaves the backend without an explicit, recorded decision. The console no longer implies the agent has tools or memory it cannot use.
> - **Verified**: `pnpm --filter backend type-check`, `pnpm --filter frontend build`, `pnpm --filter backend test:unit` (99 files, 955 tests), `pnpm --filter frontend test` (51 files, 277 tests), route audit, API collection parity (354/354), doc/lockfile parity and secret scan. Not run: DB-backed integration suite and image build.

> **Floating Ask Yekis launcher visible above the mobile bottom nav (`components/assistant/yekisBotAssistant.css`, `tests/responsive-platform.test.ts`) (2026-12-23)**:
> - **Why**: at ≤1024px the fixed bottom navigation (`z-index: 95`) painted over the Ask Yekis launcher (`bottom: 12px`/`20px`, `z-index: 60`), hiding it and capturing taps on mobile.
> - **What changed**: a shared `@media (max-width: 1024px)` rule puts `.yekis-bot-launcher` and `.yekis-bot-panel` at `z-index: 100`, lifts the launcher to `bottom: calc(80px + env(safe-area-inset-bottom, 0px))`, and places the panel at `bottom: calc(140px + safe-area)` with a viewport-capped width and height. The conflicting ≤480px bottom rule was removed.
> - **What it means**: Ask Yekis is visible and tappable on phones and tablets without overlapping the bottom nav; the open panel stays on-screen.
> - **Verified**: `tests/responsive-platform.test.ts`, `pnpm --filter frontend build`, headless Chrome at 390×844 and 320×720, doc parity, lockfile parity and secret scan.

> **Narrow-phone responsive polish across workspace, wallet, chat and Ops (`styles/shadcn-dashboard.css`, `index.css`, `ChatWorkspace.css`, `styles/ops-console.css`, `tests/responsive-platform.test.ts`) (2026-12-23)**:
> - **Why**: a 320–360px audit found the profile-setup banner's dismiss button pushed past the card edge, bottom-nav labels wrapping mid-word, thread titles clipped between their role badge and timestamp, wallet movements fields and KPI amounts squeezed by desktop padding/columns, and chat/Ops lacking small-height and narrow-width guard rails.
> - **What changed**: the profile nudge actions wrap to the card width and stack below 360px with dismiss pinned top-right; mobile bottom-nav labels use a clamped size with nowrap/ellipsis and tighter 360px padding; wallet movements get compact mobile padding, full-width search/filter rows, wrapping KPI values and a single-column KPI grid below 360px; inputs/selects get `min-width: 0` and body text breaks long words; chat thread titles wrap below 380px, the composer reserves the bottom safe-area inset and short landscape viewports shrink the workspace; Ops bottom-nav labels step down to 10px below 360px.
> - **What it means**: the core consumer and staff surfaces remain readable and inside the viewport down to 320px while existing 390/768/1024/1440 layouts are preserved.
> - **Verified**: `apps/frontend/tests/responsive-platform.test.ts`, targeted frontend tests, `pnpm --filter frontend build`, doc parity, lockfile parity, secret scan, and headless Chrome width audits at 320/390/768/1440.

> **Session restore plays a brief Yekis logo reveal (`components/SessionLoader.tsx`, `SessionLoader.css`, `FullPlatformApp.tsx`, `tests/session-loader.test.tsx`) (2026-12-23)**:
> - **Why**: while a stored session was checked, the loading window showed only a static logo image and “Restoring your session…”.
> - **What changed**: the loading window now uses an inline four-part Yekis mark. Blueprint guides appear, the J hook and Y arms draw in sequence, the dot closes the mark, the shapes fill (with the mint accent), and a short sheen settles — a one-shot CSS reveal of about 1.25 seconds. It owns no timers and never delays the real `/api/v1/auth/me` check; the loader unmounts as soon as auth is ready. A native indeterminate `<progress>` announces the busy state, and reduced-motion users see the completed mark and a static progress segment immediately.
> - **What it means**: the loading window feels finished without making anyone wait for the animation; motion preferences are respected and the loading state remains accessible.
> - **Verified**: `apps/frontend/tests/session-loader.test.tsx` (3 tests), `pnpm --filter frontend test` (265 tests), `pnpm --filter backend test:unit` (939 tests), `pnpm --filter frontend build`, doc parity, lockfile parity and secret scan; headless Chrome at 390×844 and 1440×900 in light/dark and with reduced motion (draw/fill sequence, final state, zero loader animations under reduced motion, no narrow-viewport overflow, and unmount after the mocked `/api/v1/auth/me` settles without waiting on the animation).

> **Browser wallet "Copy account" follows the current green copy treatment (`BrowserWallet.tsx`, `index.css`, `tests/wallet-add-funds-layout.test.tsx`) (2026-12-23)**:
> - **Why**: the restored Manual Transfer `Selected: …` strip used a neutral `.btn-secondary` **Copy account** button with inline sizing, which no longer matched the green copy action used in the Telegram Mini App and the earlier wallet design.
> - **What changed**: `BrowserWallet` now gives the button `.bw-copy-account`; `index.css` defines the full button shape in the un-themed base rule with `--color-primary-light` background, `--color-primary` text/icon, primary hover border and 2px primary focus outline. Inline sizing/colour styles were removed, and there are no new hardcoded colours or theme-conditional shape rules. `wallet-add-funds-layout.test.tsx` asserts the class and token-backed rule.
> - **What it means**: the browser wallet's copy-account action matches the current green primary tint in both light and dark themes.
> - **Verified**: `apps/frontend/tests/wallet-add-funds-layout.test.tsx`, `pnpm --filter frontend build`, doc parity, lockfile parity and secret scan. Not verified: a live browser screenshot.

> **Home "Needs your attention" actions scroll to and highlight the exact destination item (`utils/focusTargetScroll.ts`, `FullPlatformApp.tsx`, `MarketplaceShadcnDashboard.tsx`, `WorkflowWorkspace.tsx`, `ChatWorkspace.tsx`, `styles/shadcn-dashboard.css`, `tests/home-attention-focus.test.tsx`) (2026-12-23)**:
> - **Why**: the action buttons on Home's **Needs your attention** strip (Review proposals, Sign contract, Review delivery, View payments, Submit delivery, Open Messages) navigated to the right page but left the member at the top of a list, hunting for the record that triggered the alert.
> - **What changed**: each action passes its exact record id into the destination (`focusJobId`, `focusContractId`, `focusMilestoneId`, or the first unread conversation's `initialConversationId`). The matching hiring-pipeline brief card, Contracts card, Escrow milestone row, or Chat thread receives `.sh-focus-target` + `data-focus-target` and is scrolled into view by the shared `useFocusTargetScroll()` hook once its async list has rendered that id. `scrollFocusTargetIntoView()` awaits `scrollIntoView({ behavior: "smooth" | "auto", block: "center", inline: "nearest" })` directly (instant `"auto"` under `prefers-reduced-motion: reduce`; no polling/timers). `shadcn-dashboard.css` adds dedicated lemon focus tokens (`--sh-focus-lemon: #d8f36b`; `color-mix` at ~20% background light / ~14% dark, plus border/ring/glow) with a colour-only dark override and `opacity`/`transform` settle motion only inside `@media (prefers-reduced-motion: no-preference)`; the existing reduce block and `.sh-attention-strip` remain, and no `status-pill` exists. The old inline green contract focus style was removed; Chat clears its highlight on manual thread selection and tab switches clear stale job/milestone focus.
> - **What it means**: a member lands on the exact contract, milestone, proposal brief or unread thread that needed attention, with a low-opacity lemon highlight and subtle motion that respects reduced-motion preferences. `Fund milestone` still opens its inline Home funding modal.
> - **Verified**: `apps/frontend/tests/home-attention-focus.test.tsx` (9 tests), `pnpm --filter frontend build`, `pnpm --filter backend test:unit`, `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js`. Not verified: a live browser run of the scroll/highlight animation against a deployed host.

> **Whole Operations Console adopts the AsellaOrganic dashboard design (`styles/ops-console.css`, `pages/ops/README.md`, `docs/SYSTEM_DESIGN.md`, `tests/ops-sidebar-rail.test.ts`) (2026-12-22)**:
> - **Why**: after the sidebar adopted the AsellaOrganic charcoal look, the page content still used the older emerald legacy tokens and geometry, leaving the console with two visual languages.
> - **What changed**: the appended AsellaOrganic design layer re-points console tokens to zinc/slate (`#f8fafc` canvas, `#ffffff` cards, `#e4e4e7` borders, `#09090b` ink), emerald `#059669`, 12px card radius and subtle hover elevation, with a colour-only dark token block. Cards, the 2:1 chart split, KPI cards with colored 36px icon tiles and ruled footers (Overview emerald/teal/sky/amber; `.kv` tone tiles), compact uppercase table headers, bordered inputs/selects with emerald focus rings, buttons/tabs, dialogs/popovers, Retention/Support Desk/Empty states and responsive card sizes all follow the AsellaOrganic dashboard approach. The existing dark sidebar, 60px rail, 3-line toggle and removed back arrow stay.
> - **Verified**: live 1440px light screenshots of Command Center (Executive/Ledger/Workboard), Support Desk, Member Retention, Risk, Users, KYC, Escrow, Telegram Bot and Profile; `pnpm --filter frontend build`, `pnpm --filter frontend test`, doc parity, lockfile parity and secret scan. Not verified: a physical touch device.

> **Operations Console sidebar now uses the AsellaOrganic dark grouped sidebar, 3-line hamburger and 60px icon rail; topbar back arrow removed (`pages/ops/OpsConsole.tsx`, `styles/ops-console.css`, `tests/ops-sidebar-rail.test.ts`) (2026-12-22)**:
> - **What changed**: sidebar copied from the AsellaOrganic CSS — deep-charcoal `#1a1a1a` surface in both themes, 260px expanded / 60px desktop rail, 3-line `Menu` hamburger at the top-left of the brand row, dim uppercase section headings with dividers, neutral `rgba(255,255,255,0.13)` active pill, circular amber badges with white text, bottom profile row with avatar/name/role/sign-out, and all sections open by default (folds persist). Collapsed rail keeps all section icons in 44×42 tiles with corner badges, active tile highlighted, and avatar-only foot. The topbar back arrow and local history/goBack state were removed; the header menu button is mobile-only. ≤1024px keeps the charcoal off-canvas drawer with 44px targets; rail buttons keep `title` + count-bearing `aria-label`s.
> - **Verified**: live 1440px expanded/rail screenshots in light/dark and 390px mobile drawer check (44px touch targets, no horizontal overflow); `pnpm --filter frontend build`, `pnpm --filter frontend test`, doc parity, lockfile parity and secret scan.

> **Operations Console restored to its emerald visual language while keeping newer staff workflows (`styles/ops-console.css`, `styles/ops-rebrand.css` removed, `pages/ops/OpsConsole.tsx`, `tests/ops-support-desk.test.ts`, `tests/ops-audit-fixes.test.tsx`) (2026-12-22)**:
> - **Why**: the neutral `ops-rebrand.css` layer had replaced the console's emerald look (emerald primary/nav, green `Workspace` tag, amber nav counts, bordered panels and legacy console type). Restoring the older design had to preserve the accessibility, touch and workflow work added since, and the pending browser-wallet Manual Transfer restoration.
> - **What changed**: `ops-console.css` is the single stylesheet again. The legacy emerald base is retained, the neutral Sections 1–10 overrides are dropped, and `ops-rebrand.css` plus its import are removed. Newer components moved onto the legacy tokens: shared `Empty` primitive, expandable KPI trigger, wrapping table cells, icon-only buttons, notification popover wrapper, Account profile helpers, retention progress cards and the 44px/mobile touch rules. The AI Support Center keeps its own `--ai-*` palette under `.yekis-ai` in `features/ai-support/support.css`. Text-only statuses (`.notif-count`, no blink/dot), Action Center ARIA, sidebar disclosure groups, first-load notification state, separated case-message errors and all touch/responsive fixes remain.
> - **What it means**: staff see the earlier emerald design on every console page — Command Center, Support Desk, Retention, AI Support Center, Users, KYC, Risk, Escrow, Telegram Bot, Profile and the queues — while the newer admin features keep working in light and dark themes.
> - **Verified**: `pnpm --filter frontend build`, `pnpm --filter frontend test`, `node scripts/check-doc-parity.mjs`, `node scripts/check-lockfile-parity.mjs`, `node scripts/scan-secrets.js`; live 1440px light/dark screenshots of the main console pages, plus the retained new components and the uncommitted browser-wallet Manual Transfer layout. Not verified: a physical touch device.

> **Profile Studio lets a member design, autosave, publish and restore their own profile (`modules/profiles/{studio.service,studio.routes,studio-moderation.service}.ts`, `ProfilePage.tsx`, `profile/*`, Prisma migration `20261220100000_profile_studio`) (2026-12-20)**:
> - **Why**: the profile was one fixed layout and portfolio images were URL-only (often blocked by CSP), with no draft/publish split, same-origin media store, or revision history. Members could edit content but not present themselves or lead with selected work.
> - **What changed**: from **My Profile → Customize profile** (or `/app/profile/studio`), a member chooses one of five curated templates, an accent, density/typography/avatar/media shapes, cover preset or uploaded cover, section order/visibility (reviews always visible), and builds up to 20 portfolio projects (max 3 featured, gallery up to 10) with uploaded images. Draft edits autosave after ~0.9s through `PUT /api/v1/users/me/profile-studio/draft` with an optimistic revision token and a visible retry/conflict banner; **Publish** freezes an immutable `ProfileStudioRevision` snapshot; **History** lists and restores up to 20 published snapshots (restore moves both the public snapshot pointer and working draft in one transaction). Uploads go to `POST /api/v1/users/me/profile-studio/media`, are signature-checked (JPEG/PNG/WebP, ≤10 MB, quota 40 images / 60 MB per user) and served same-origin at `/api/v1/users/studio/media/<id>` with immutable caching and `nosniff`. Public profile reads return only the published snapshot (`isDefault` until first publish); `PROPOSERS`-restricted viewers receive no Studio data. Staff with `profiles.moderate` can inspect the published-only snapshot at `GET /api/v1/staff/reports/:reportId/studio`; `RESOLVED_PROFILE_HIDDEN` hides the public design (falling back to the default frame) and `RESOLVED_NO_ACTION` restores it, both audited; the next member publish clears the hold. Studio UI copy is translated in English, Amharic, Afaan Oromoo and Tigrinya; dialogs are native `<dialog>` modals; theme rules change colours/shadows only.
> - **What it means**: the profile can become the member's own portfolio while identity, verification, platform reputation, reviews and report/message actions stay outside member control. `ProfilePage` renders the published Studio design through the same `ProfileRenderer` as the editor preview; members who never publish keep the previous fixed profile layout. The old localStorage portfolio shadow path is no longer read by the public profile.
> - **Verified**: `tests/profile-studio.test.ts` (11 tests covering schema/sanitization, privacy, optimistic concurrency, publish/restore, media auth/serving/ownership, staff moderation, PDPP export/erasure), `../frontend/tests/profile-studio.test.tsx` (4 tests covering the published renderer, workspace API adapter save/publish, moderation-hold notice and debounced draft autosave), plus existing privacy and report-ban suites; backend type-check, route audit, frontend build, parity and secret gates. `test:unit` has one pre-existing unrelated failure in `ops-audit-fixes.test.tsx`. **Not verified**: a live browser walkthrough against a deployment, screenshot/geometry matrix across every template and breakpoint, or a screen-reader pass.

> **A newly posted job brief now announces itself in the Telegram channels (`modules/publishing/`, `modules/bot/publishing.announcement.ts`, `queue/publishing.worker.ts`, `modules/jobs/jobs.service.ts`) (2026-12-17)**:
> - **Why**: a client's brief became public the instant it was posted, but the marketplace channels only heard about it if an administrator re-typed it into the broadcast center. The channel therefore lagged the marketplace and the two copies could disagree.
> - **What changed**: `createJob()` enqueues one `publishing` job (`publish-job-<id>`, so a retried request is one post) after the row commits. The worker re-reads the brief, refuses to post anything no longer `OPEN`, renders once and posts once per target: the `PUBLISHING_ALLOWED_CHANNELS` allow-list plus the optional `PUBLISHING_JOB_CHAT_ID` group. The post is a bold `New brief:` line, category, budget (range or `1,200 ETB+`), deadline in Addis Ababa time, a 320-character preview, and a button to `#/app/jobs`.
> - **Scope**: **job briefs only.** Gig moderation does not announce anything, and `gigs/gig.service.ts` takes no dependency on the pipeline.
> - **What it means**: the marketplace channels track the marketplace. It is **off unless** `PUBLISH_CHANNEL_ANNOUNCEMENTS=true` and `PUBLISHING_ENABLED=true`, and the bot must be an administrator with posting rights in each channel. A brief cancelled before the worker runs is not announced; a Redis outage is logged and never fails the post the client just made.
> - **Verified**: `tests/publishing-announcement.unit.test.ts` and `tests/publishing-service.unit.test.ts` (35 cases, mocked Bot API), `node scripts/check-doc-parity.mjs`. **No live channel post was made** — this workspace has no bot token or channel.

> **Operations Console rebrand: one neutral design layer, text-only statuses, and a phone pass that removes the collisions (`styles/ops-rebrand.css`, `styles/ops-console.css`, `pages/ops/**`, `lib/engagement/retentionMetrics.ts`) (2026-12-16)**:
> - **Why**: each staff section had grown its own accent treatment and its own status chrome (tinted pills, blinking severity chips, an unread dot), and on a phone the YekisBot launcher sat under the bottom nav, range segments and document tiles were under 44 px, bottom-nav labels truncated, and the notification sheet opened over the wrapped header. A withheld retention funnel was also a blank card with no sense of how far publication was.
> - **What changed**: `ops-rebrand.css` is imported last by `OpsConsole.tsx` and owns the console look (neutral tokens, Inter, 256 px sidebar / 60 px header, shared `Empty` primitive), with geometry in un-themed rules and dark blocks limited to colour, background, border-color, shadow and opacity. Statuses are bold coloured text only; the bell shows a `.notif-count` numeral, the severity blink chip is removed, the Action Center progress is a real `progressbar`, and Done is `aria-pressed`. Touch rules give 44 px targets (including a transparent hit area on the 24 px switch), lift the bot launcher/panel and toasts above the bottom nav, wrap bottom-nav labels to two lines and drop the notification sheet below the mobile header. `RetentionJourney.eligible` now always returns the eligible population, so a withheld journey shows a progress meter toward `RETENTION_METRICS_MIN_BASE` while `members` and `steps` stay withheld. The case-message panel separates a load failure (with Retry) from a send failure, and the notification popover has a first-load state instead of flashing "Nothing here yet".
> - **Verified in the running app**: all 24 sections screenshotted at desktop in light and dark; 390 × 844 and 768 px passes with zero horizontal overflow and two-across KPI tiles; notification popover, command palette, evidence viewer, payout confirm dialog, mobile drawer and YekisBot panel opened in both themes. `pnpm --filter frontend build`, backend `type-check`, backend `test:unit` (688/688), frontend `test` (159/159), `route-audit:check`, `check-doc-parity`, `check-lockfile-parity`, `scan-secrets`. Not verified: a deployed host, and a physical touch device (touch sizes were measured, not tapped).

> **An administrator can now message one member or close one account with durable request-and-completion evidence (`modules/admin/{admin.routes,userActions.service,permissions}.ts`, `modules/privacy/privacy.service.ts`, `modules/notifications/notification.service.ts`, `pages/ops/pages/{Users,AuditLogs}.tsx`) (2026-12-15)**:
> - **Why**: staff could inspect, suspend and force-review an account, but had no safe way to send a one-off platform notice and no compliant administrative erasure path. Broadcasting to every member was the wrong tool for a single account, and a physical `User` delete would have broken the financial, KYC and audit records Ethiopian law requires the platform to retain.
> - **What changed**: **Administration → User Directory → open a member → Message user** opens a native dialog, accepts an optional subject (≤120) and a required message (1–4000), and calls `POST /api/v1/admin/users/:userId/message`. The action needs a password-verified credential less than five minutes old plus `users.message`; it answers `202` once the normal notification queue accepts one job. The worker persists the in-app notice and then attempts configured email, Telegram and Web Push delivery independently (no SMS leg); a job that runs after the account was closed is dropped rather than recreating content. `ADMIN_MESSAGE_REQUESTED` is written before queueing and `ADMIN_MESSAGE_SENT` after acceptance; actor, target, subject, length and a keyed SHA-256 HMAC fingerprint are audited, but the message body is not.
> - **Account closure**: **Close account & erase** is visible only to `SUPER_ADMIN`/`ADMIN` with `users.delete`. It opens a native, irreversible-action dialog and requires a trimmed reason of 20–1000 characters. Staff targets are forbidden. The operation is compliant closure/pseudonymisation, not physical deletion: personal data and credentials are erased, sessions are revoked, the account is suspended/private and its email becomes a non-routable `@erased.invalid` address, while identity/KYC, financial/ledger, consent, contract/dispute, **gig-order transactions, settlement status and deliverable hashes**, moderation and audit records remain. The retained-field list still needs counsel sign-off; this is an implementation boundary, not legal approval.
> - **Blockers and gig orders**: a live obligation returns `409 ERASURE_BLOCKED` with structured `WALLET_BALANCE`, `PENDING_PAYOUT`, `PENDING_TOPUP`, `ACTIVE_CONTRACT`, `OPEN_DISPUTE` or `ACTIVE_GIG_ORDER` blockers. A gig order in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` must be completed or cancelled so the counterparty is not left with an undeliverable obligation. During successful erasure, completed/cancelled order transaction, settlement-status and deliverable-hash evidence remains, while the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared; a gig with orders is scrubbed/archived.
> - **Failing closed**: if an uploaded copy cannot be deleted from both the bucket and its local-disk fallback, the answer is `409 ERASURE_STORAGE_FAILED`, `ADMIN_USER_DELETION_FAILED` is written, and the account is left open so the cleanup can be retried. If the target became staff, the account was closed elsewhere, or the administrator was demoted or suspended mid-operation, the answer is `409 ERASURE_STATE_CHANGED`. The account transition and the mandatory `PRIVACY_DATA_ERASED` row commit together, so a successful closure always has completion evidence.
> - **Evidence**: the deletion sequence is `ADMIN_USER_DELETION_REQUESTED` → optional `ADMIN_USER_DELETION_BLOCKED` → optional `ADMIN_USER_DELETION_FAILED` → `PRIVACY_DATA_ERASED` → `ADMIN_USER_DELETED`, with administrator/target attribution and the reason. The **Audit Logs → Evidence** column shows the raw target identifier and the deletion reason (it does not resolve the identifier to a name). In User Directory, the reason in recent account activity is shown only to a caller with `audit.view`. Validation and blocker errors remain inside the open dialog as inline `role="alert"` text, not a toast behind inert page content.


> **Order receipts and wallet statements print as documents (`GigOrders.{tsx,css}`, `components/FiscalDocumentModal.tsx`, `BrowserWallet.tsx`, `index.css`) (2026-12-13)**:
> - **Why**: the receipt was a flat list of facts, the wallet statement used low-opacity pills for its status, and printing was broken twice over. The global print stylesheet hid `body *` and re-showed only `.yk-fiscal-sheet`, which no longer exists, so **Print / Save PDF** produced a blank page; hiding the page with `visibility` instead also left a trailing blank sheet because the hidden app shell still occupied height.
> - **What changed**: the order receipt is a document with a brand header, receipt meta, billed-to/provider parties, an order summary (package price, an additional-charges line only when the charged total exceeds it, and a prominent total), a six-step progress rail with `aria-current="step"`, an order-details ledger, and a footer that says it is not a tax invoice. A buyer sees **Amount due** before paying and **Charged from wallet** afterwards; fund/accept/revision/delivery/review controls live below the paper, never inside the print copy. **Print / Save PDF** renders a body-level copy of the document with `createPortal` + `flushSync`, hides the rest of the page in print, and sets `@page` margins and print colours; Ctrl+P uses the same copy through `beforeprint`/`afterprint`. The wallet statement card gets a brand rule, bold bordered status text, a print copy of its own, and the uploaded-receipt viewer now names the file, explains the time-limited preview, and offers the new-tab link in a footer.
> - **What it means**: a member can save or hand over an order receipt or wallet statement as a clean one-page A4 PDF, in light or dark theme, and the printed document states its own limits rather than implying it is a tax invoice.
> - **Verified**: `pnpm --filter frontend exec vitest run tests/gig-orders.test.tsx tests/wallet-documents.test.tsx` (14 tests), `tsc -b`, `pnpm --filter frontend build`, plus a Chrome print-to-PDF check at A4 (1 page for each surface; the previous receipt path produced 2). Not verified against a live deployed session; the preview exercised the built stylesheet with representative markup.

> **A gig order now asks before it spends, and can be found again afterwards (`modules/gigs/{gig.service,gig.routes}.ts`, `apps/backend/src/schemas.ts`, `packages/schemas/src/index.ts`, `modules/notifications/push.service.ts`, `GigMarketplace.tsx`, `GigOrders.tsx`, `SellerGigOrders.tsx`, `GigSellerDashboard.tsx`, `FullPlatformApp.tsx`, `NotificationCenter.tsx`, `api/{client,notificationTargets}.ts`, `navigation/{workspaceRoutes,workspaceNavigation}.ts`, `gigMarketplaceCopy.ts`, `gigSellerDashboardCopy.ts`) (2026-12-10)**:
> - **Why**: the marketplace's order button was two wallet calls behind one click. It created the order, funded it, and only then told the member the total — and if the balance did not cover it, the order row was already written and the member learned about the shortfall from a failed funding call. Worse, the order then vanished: there was no list endpoint on either side, so a client could not see what they had bought and a seller could not see what they still owed. A `gig-order-funded` push opened the browse page, where an order is not shown at all. Two smaller lies sat on the same card: an unrated gig displayed a `5.0` rating and `12` reviews (`ratingCount || 12`).
> - **What changed**: `GET /api/v1/gigs/orders` (the caller's orders as client) and `GET /api/v1/gigs/mine/orders` (as seller, joined through `gig.freelancerId`) return `{ items, total }` with the same relations as the single-order route, filtered by `status` and capped by `limit` (1–100, default 50). The order button now only opens `BuyConfirmDialog` — a native `<dialog>` that names the amount, package, seller, delivery window and escrow behaviour, requires an acknowledgement checkbox, and reads `GET /escrow/fee-config` so the amount it shows is the amount `fund` charges; if the wallet cannot cover it, the shortfall is named and confirm is disabled. A new **My orders** page (`GigOrdersPage`, `#/app/gigs/orders`, deep-linkable as `?orderId=`) lists orders and renders the receipt — the charged total, escrow state, auto-release date — plus the review form on a completed, unreviewed order. The seller dashboard gained a **Gigs / Orders** tab. `pushUrlFor()` and `notificationTargets.ts` both route the four gig order events to `#/app/gigs/orders?orderId=<gigOrderId>`. An unreviewed gig now says "No reviews yet".
> - **What it means**: money leaves a wallet only after the member has been told what it is for and has agreed, and either party can find the order again without keeping the id from the response that created it. A notification about an order opens that order.
> - **Not built**: the deliver, accept, request-revision and dispute buttons. The SDK methods for the first three already exist and nothing calls them, so the order workspace is still client-read-only. The gig review reveal worker is also still open (it reads `prisma.review`, never `prisma.gigReview`).
> - **Verified**: `pnpm --filter backend type-check`, `route-audit:check` (2 routes added, baseline regenerated), `test:unit` (481 tests, including `apps/frontend/tests/gig-orders.test.tsx` and a `pushUrlFor` case for the orders route), `pnpm --filter frontend build`, `node scripts/check-doc-parity.mjs`. `apps/backend/tests/gig-order-lists.test.ts` type-checks but was **not run** — it needs Postgres on 5433, which is not up in this workspace. No live order was placed against a deployed host.

> **Editable briefs and real milestone plans (`packages/schemas/src/index.ts`, `apps/backend/src/schemas.ts`, `modules/jobs/{jobs.service,jobs.routes}.ts`, `modules/notifications/push.service.ts`, `FullPlatformApp.tsx`, `WorkflowWorkspace.tsx`, `api/client.ts`, `api/notificationTargets.ts`, `fullPlatformCopy.ts`, `workflowWorkspaceCopy.ts`, `index.css`) (2026-12-10)**:
> - **Why**: a client could publish a brief but never correct a typo, raise the budget after the market answered, or split the work into more than one payment. The form silently sent one milestone titled "Initial delivery" for the whole maximum budget, and the proposal form sent one milestone for the whole quote, so the "milestone" feature existed in the schema and never on screen. The server also accepted a milestone plan that did not add up to the budget or the quote, and had no job update route at all.
> - **What changed**: the publish form now has an add/remove milestone builder (title, amount, due date) with a live planned-vs-maximum total; a new `PATCH /api/v1/jobs/:jobId` edits any subset of the brief while it is `OPEN`, re-validates the **merged** budget, deadline and plan, records `JOB_UPDATED`, reindexes it and broadcasts `jobs:updated`; "My Published Briefs" gained an **Edit brief** button on `OPEN` rows that loads the brief back into the form; an edit is merged into every open board from the `jobs:updated` socket event, and the bell routes the new `job-updated` type to the Jobs board. The freelancer's proposal form starts from the client's suggested plan but can add, remove and re-price every row, and refuses to submit unless the rows add up to the quote exactly. The client sees the accepted breakdown on the proposal row and again in the Accept confirmation before any contract is created.
> - **What it means**: a client can fix or re-scope an open brief without cancelling and re-posting, and both sides can see the payment schedule before accepting. Once a proposal is accepted the brief is `IN_PROGRESS` and the endpoint returns `409 CONFLICT`, because the agreed scope is now a signed contract; changes after that point belong in a change order. Freelancers who already bid are notified that the brief changed.
> - **Verified**: `pnpm --filter backend type-check`, `route-audit:check` (route added), `test:unit` (450 tests, including new `job-schemas` and `job-update` suites), `node scripts/check-doc-parity.mjs`, and `pnpm --filter frontend build`. The build had been blocked by a missing `phone` field on the `AuthIdentities` view type in `components/settings/LinkedAccountsCard.tsx`; that unrelated omission was filled in while verifying this change. The four locale key sets pass the parity check.

> **Money lifecycle QA, client → freelancer → admin, and the four defects it found (`SettingsWorkspace.tsx`, `lib/receiptFile.ts`, `app.ts`, `scripts/s3-dev-server.mjs`) (2026-12-10)**
> - **Why**: a full browser pass as three real accounts — a client funding a milestone from a manually approved top-up, a freelancer delivering and getting paid, an admin working the Ops Console — is the only check that covers the seams between features. It also settles, with rows rather than reasoning, whether the reconciliation exceptions on the console are real money problems.
> - **What the lifecycle proved**: client signed up, verified phone in Settings, submitted a 5,000,000-minor Telebirr receipt, staff approved it and the wallet was credited with a `WALLET_TOPUP` journal; the client funded a 2,500,000-minor milestone from that wallet (`ESCROW_FUNDED_FROM_WALLET`), the freelancer submitted, the client accepted, the release journal posted (`MILESTONE_RELEASE`), the freelancer earned 2,312,500 after the 7.5% fee, and withdrew 500,000 to a verified Telebirr number. Withdrawing to a number that is not the identity on file was held for review (`202 HELD_FOR_REVIEW`) and the retry to the verified number settled (`CONFIRMED`, payout `cmxhdo53o0018h7k5fsbrut6b`).
> - **What it found**: (1) Settings showed a hard-coded "Verified" chip for a phone that was never verified and offered no way to verify it, while withdrawal requires exactly that — fixed with real state plus an inline OTP flow. (2) A receipt could be any bytes the client declared as an image; the reviewer's signed URL would have served it from the bucket origin — fixed by sniffing the file signature. (3) A receipt over 8 MB answered a generic 500 instead of 413. (4) `/health` could not name the build, so a stale deploy was indistinguishable from a live bug.
> - **What it means**: the money story now closes end to end in a browser, not only in tests, and the two screens that lied about state (payout phone, build identity) tell the truth. The `DEMO-PAY-0009` exception on the console is a seed fixture, not a defect: `prisma/demoActivity.ts` deliberately gives the milestone 900,000 minor and the payment 3,500,000 minor so the `AMOUNT_VARIANCE` and `PENDING_OVERDUE` detectors always have a case to show.
> - **Verified**: the browser run above, plus `tests/topup-receipt-upload.test.ts`, `tests/object-store-s3rver.test.ts`, `tests/withdrawal-preconditions.test.ts`, `tests/ledger-cached-balance-invariant.test.ts`, `tests/reports-wallet-topup-visibility.test.ts` and `check-deployment.mjs`. Not verified in a browser: an automatic Telebirr checkout (no merchant credentials on a local host) and a disputed milestone (the only milestone on the QA contract was already `RELEASED`).
> **Authentication: the multi-provider journey now ends somewhere (`auth.service.ts`, `oauth.service.ts`, `telegram.service.ts`, `identity.ts`, `middleware/auth.ts`, `email-verification.service.ts`, `email-verification.routes.ts`, `auth.routes.ts`, `SettingsWorkspace.tsx`, `LinkedAccountsCard.tsx`, `settingsWorkspaceCopy.ts`, `api/client.ts`) (2026-12-10)**:
> - **Why**: the sign-in story a real member lives — tap Google with no account, leave, come back through Telegram, try to set a password, try to connect Google — had two dead ends and a silent takeover. A federated row has no password and (for Telegram) only an internal `telegram+<id>@yekis.local` address, so `change-password` and `reset-password` both refused it and every step-up gate was closed permanently. Meanwhile a missing account answered faster than a wrong password, and a provider-asserted but unverified Apple address could be used as a merge key.
> - **What changed**: `POST /auth/password/set` (recent session, no current password, `409 PASSWORD_ALREADY_SET` if one exists) gives the account a strong factor and a `["pwd"]` session; `POST /auth/email/address/start` + `/check` proves and stores a real address, refusing `409 EMAIL_IN_USE` instead of merging and notifying the old address; `OAuthProfile.emailVerified` gates both the merge and the `emailVerified` write; the provider id is written in the same insert and a unique-race loser re-reads the winner; `loginUser` does constant password-hashing work; the Telegram last-credential guard is in the service; `/telegram/link/start` needs a session no older than five minutes; password length is 10 on every path; and the Mini App login reads its configured freshness window.
> - **What it means for the journey**: Google first creates one account; Telegram creates a second, explicitly; the Telegram account can now set a password and add a real address; linking Google to it answers `EMAIL_MISMATCH` (add the address) or `EMAIL_IN_USE` (that address belongs to the Google account) — never a silent merge. Settings shows "Add email" for a placeholder address and "Set a Password" without a current-password field.
> - **Not built**: a refresh-token reuse registry (`AuthSession` in `docs/auth/PHASE0_AUTH_AUDIT.md` §7.7); `sessionVersion` still revokes on password change, reset and staff action. Details: `docs/auth/AUTH_HARDENING_2026-12-10.md`.

> **Grounded YekisBot Answers from a pgvector Index (`modules/ai/{chunking,embeddings,retrieval,indexer,service}.ts`, `prisma/schema.prisma`, migration `20261206140000_pgvector_knowledge_index`, `infra/postgres/Dockerfile`, `config/env.ts`, `scripts/index-knowledge.ts`, `scripts/eval-assistant.ts`, `.env.example`) (2026-12-06)**:
> - **Why**: the assistant's three endpoints answered from hand-written templates and regexes, and its "retrieval" was a keyword scorer over 13 in-memory articles. It could not handle paraphrase or an Amharic/Oromo/Tigrinya question that shares no tokens with the article, and there was no way to measure whether retrieval was improving.
> - **What changed**: `ai:index` chunks the reviewed articles (title-prefixed, 64-token overlap, SHA-256 content hash), embeds them through the configured provider (Gemini, OpenAI or NVIDIA NIM) and upserts them into `KnowledgeDocument` / `KnowledgeChunk` plus a `KnowledgeChunkEmbedding` table with a `halfvec(2048)` column and an HNSW cosine index. The table is created by the indexer, not the migration, so a plain `postgres:16` still builds the whole schema and runs lexical retrieval. `searchKnowledgeForAssistant()` reads `AI_RETRIEVAL_MODE` (`lexical` default, `hybrid`, `vector`), keeps the keyword ranking as the spine and backfills it with vector-only hits (`mergeRankings`; equal-weight reciprocal rank fusion was measured at MRR 0.65 and rejected), dedupes to one hit per article, and falls back to lexical on any error. The `halfvec` width is deliberate: pgvector's HNSW index rejects a full-precision `vector` above 2000 dimensions and the NVIDIA embedder returns 2048.
> - **What it means**: with `AI_RETRIEVAL_MODE=lexical` nothing changes and no extension, key or index is needed. An operator who builds an index and sets `hybrid` gets paraphrased and cross-language matches, while an empty index, a down embedder or a missing extension degrades to the keyword path instead of failing the chat. A chunk can be traced to its article id, and the citation validator still strips any id that was not retrieved.
> - **Verified**: `ai:index` holds 74 documents / 74 chunks (51 embedded, 23 unchanged), and a run after an article was renamed removed 1 retired document; `eval:assistant --retrieval-only` scored recall@4 **1.00** / MRR **0.81** over 67 cases in both lexical and hybrid mode; the full `eval:assistant` passed all three operations against NVIDIA NIM with hybrid retrieval enabled. `pnpm --filter backend type-check`, `test:unit` (411 tests), `tests/config-fail-closed.test.ts` (21), `db:check-fresh`, `route-audit:check`, frontend build, doc-parity, lockfile-parity and the secret scan pass. It still needs a run on the deployment's managed Postgres before production enablement.

> **Proposal Attachments, Gigs That Reach the Marketplace, and the Next Step After an Acceptance (`lib/attachmentFileNames.ts`, `lib/objectStore.ts`, `modules/jobs/proposals.service.ts`, `modules/jobs/jobs.routes.ts`, `modules/gigs/gig.service.ts`, `prisma/schema.prisma`, `WorkflowWorkspace.tsx`, `FullPlatformApp.tsx`, `GigSellerDashboard.tsx`, `api/client.ts`, `queue/notification.worker.ts`) (2026-12-05)**:
> - **Why**: three defects a member would describe as one. (1) A freelancer could drop a CV onto the proposal form, see "Proposal submitted.", and the file would still be nowhere: the original name was never stored (the key ended in a uuid), no route served the bytes (the bucket is private), and when the object store was down the frontend answered the upload with a **fabricated path**, so the proposal was submitted against a file that did not exist. (2) A published gig stayed `DRAFT` until staff moderated it, and the dashboard's promise — "You'll be notified once a decision is made" — was backed by **no notification at all**; a gig that was not approved gave the seller no reason, and editing it left it `REJECTED` forever. (3) Accepting a proposal created the contract and left both sides looking at a green "Accepted" badge with no next step and no link to the contract — and the workspace helper reported a **rejected request as a success**.
> - **What changed**: the original file name is sanitised into the last segment of the storage key, so the listing shows `dawit-cv.pdf` on both sides and a new `GET /api/v1/jobs/proposals/:id/attachments/:index` streams the file to the proposal's freelancer and the job's client only; the upload's content type is derived from the extension (PDF, DOC, DOCX, JPG, PNG, WEBP) and a failed upload fails the submission instead of inventing a path; the moderation decision is stored on the gig (`moderationNote`, `moderatedAt`), the seller is notified (`gig-approved` / `gig-rejected`) and sees the reason on the gig card, and editing a rejected gig puts it back in the review queue; accepting is idempotent, the freelancer's notification carries the `contractId`, and both sides now get a "next step" callout with an **Open contract** button.
> - **Verified**: `apps/backend/tests/proposal-attachments-and-next-step.test.ts` (new, 12 tests), `pnpm --filter backend type-check`, `pnpm --filter frontend build`; live runs against MinIO: the CV is stored, listed to both sides and opens as `application/pdf`; a rejected gig shows its reason on the seller's card and after approval appears in `GET /gigs/search`; the client's pipeline and the freelancer's proposal list both show the next step, "Open contract" opens the focused contract, and the callout is a row at 545px and stacks at 320px with no horizontal overflow.

> **Button Alignment, Responsiveness, Size and Shape across the Workspace (`styles/shadcn-dashboard.css`, `index.css`, `ChatWorkspace.css`, `GigMarketplace.css`, `LinkedAccountsCard.tsx`, `LinkedAccountsCard.css`) (2026-12-05)**:
> - **Why**: the earlier phone-width passes fixed where controls sat; this pass asked the other three questions — how big they are, what shape they are, and whether they line up with the controls beside them. Measuring every button on every client and freelancer view found seven real defects: the sub-header action row mixed three shapes and three heights (on a phone "Browse services" was a 44px rectangle between three 30px pills; on a desktop the refresh control was 29px beside 31px buttons and a 36px text action); the generic 44px touch-target rules were being overwritten by later base rules, so the wallet tabs were 40px, the account-menu items 36px and the contracts status tabs 38px; the wallet's top-up toggle had the class `.btn-icon`, which had **no rule anywhere**, and rendered as a bare 18px glyph with an 18x18 hit area; the message column's "New" button was 31px and its filter tabs 28px; "View Packages" was a 19px line of text; the drawer account chip was 34px beside a 44px sign-out button; and the Google fallback button was a 40x40 circle where Google's own button is 44px.
> - **What changed**: the sub-header row now wears one metric per breakpoint — 31px on a desktop, a 30px pill on a phone — for its buttons, its icon-only control and its text action alike, and the deliberately compact row keeps its 44px fingertip target through a transparent overlay that now covers the whole row at every width; the touch-target rules that were being overwritten now sit after the base rules they protect, and the contracts-tab rule states its own 44px minimum; `.btn-icon` is a proper 44px square icon button in the app's own surface, radius and colour; the chat button, the chat filter tabs, the search-clear button and the gig card call-to-action carry 44px minima on touch; the drawer account chip is 44px so it aligns with the sign-out button; and the Google fallback button is 44x44, the size Google's own "large circle" button uses.
> - **Verified**: `pnpm --filter frontend build` and `node scripts/check-doc-parity.mjs`; browser probes at 390px over Home, Jobs, Services, Contracts, Wallet and Messages report no button under 44px that lacks a deliberate coarse-pointer hit-area overlay, `documentElement.scrollWidth === clientWidth` on every page, the sub-header row at 31px × 4 with one radius at 1280px and 30px × 4 at 390px, and every icon-and-label pair within 2px of centre.

> **Telegram Account Linking That Actually Links, and a Phone-Width Pass over the Linked Accounts Card (`bot/utils/commandPayload.ts`, `bot/handlers/commands.ts`, `bot/middleware/auth.middleware.ts`, `auth/telegram-code.service.ts`, `LinkedAccountsCard.tsx`, `LinkedAccountsCard.css`, `settingsWorkspaceCopy.ts`, `api/client.ts`) (2026-12-04):**
> - **Why**: pressing **Connect Telegram** opened the bot, the bot answered with its generic welcome, and the dashboard sat on "Waiting for Telegram…" until it timed out — the account was never linked. Three separate faults were stacked: (1) the `/start` handler read grammY's command argument as an array (`ctx.match?.[0]`), but grammY stores it as a **string**, so `lk_<sid>` was seen as the single character `"l"` and the link branch could never run; (2) the bot's auth middleware provisions an account the first time somebody opens it, and that shell owns the Telegram id, which collided with the unique index on `User.telegramUserId` — so even a correct payload would have failed for the people who needed it most; (3) on a phone the Linked Accounts rows were one non-wrapping flex line, so the action button pushed the card past the right edge of the screen and the description was squeezed into a one-word column.
> - **What changed**: `readCommandPayload()` normalises the command argument (string or regex match array) and `/start lk_<sid>` now reaches the link handler; a `/start lk_…` command no longer provisions a bot shell, because the account is named by the Redis session; a Telegram identity held by an **unused** shell (no password, the synthetic `telegram+<id>@yekis.local` address, no KYC tier, no jobs, proposals, contracts, messages, gigs or wallet balance) is released and the shell's synthetic address is renamed so it cannot claim the identity again, while an account with activity is still refused — with the session marked `conflict` so the dashboard says why instead of timing out. The provider rows are now a grid with their own inline-size container: on a narrow card the status and the action drop onto their own line under the description, the description wraps instead of being ellipsised, and the actions are 44px touch targets.
> - **Verified**: `apps/backend/tests/bot-command-payload.unit.test.ts` (new), `apps/backend/tests/bot-updates.test.ts` (a `/start lk_…` update now answers with the link handler, not the welcome), `apps/backend/tests/account-linking-and-role.test.ts` (shell released; busy account refused; `conflict` reported), `pnpm --filter backend type-check`, `pnpm --filter frontend build`; browser probes at 375px and 1280px show the Linked Accounts card with the action on its own line and no horizontal overflow.

> **Phone-Width Defects in the Wallet Rows, the Guide Overlays and the Studio Marketing Pages (`BrowserWallet.tsx`, `index.css`, `guide.css`, `GlobalHelpMenu.tsx`, `ContextualHelpTrigger.tsx`, `ProductTourOverlay.tsx`, `landing-v2.css`) (2026-12-04):**
> - **Why**: walking every page as a client on a phone found more than the Linked Accounts card. The wallet transaction row put the amount and its "Details" / "Receipt" buttons in a wrapper that was not a direct grid child, so the phone rule could not make it span the row and the buttons hung ~9px past the card. The guide menu, the contextual help popover and the product-tour tooltip were clamped against `window.innerWidth`, which counts the scrollbar gutter, so they hung a few pixels off the right edge. On the public studio pages the hero art frame combined `aspect-ratio: 16 / 10.2` with `min-height: 290px` — a min-content **width** of 455px — and the "Sample Workflows" band used a `1fr` track, which is floored at its items' min-content width; both were cut off by a 390px viewport.
> - **What changed**: the wallet row's wrapper is a real class (`.tx-amount-actions`) that spans the row and stacks on a phone; the three guide overlays are positioned against `document.documentElement.clientWidth` and sized from their real CSS width; the studio art frame may shrink (`min-width: 0`) and drops the fixed ratio on a phone (`aspect-ratio: auto; min-height: 260px`), the studio services grid uses `minmax(0, 1fr)` with `min-width: 0` on its columns, and the fluted card's badge row wraps instead of pushing the badge past the card.
> - **Verified**: `pnpm --filter frontend build`; browser probes at 375px and 390px over Home, Jobs, Services, Contracts (Overview / Payments / Disputes), Wallet, Messages, Settings (all five tabs), My Profile, Identity verification, the notification feed and the public pages (Landing, About, Case Studies, FAQ, Fees, Privacy, Terms, 404) report no element past the viewport edge and `documentElement.scrollWidth === clientWidth`; the only remaining overflows are the deliberate horizontal scrollers and the decorative ambient art.

> **Phone-width Chat Sheet, Notification Feed & Status Tabs (`index.css`, `marketing.css`, `website-icons.css`, `styles/shadcn-dashboard.css`) (2026-12-04):**
> - **Why**: on phones the support chat was pushed off the left edge and left a dead strip under its composer, the notification feed was clipped in half off the right edge, the contracts status tabs wrapped into two ragged rows, and the dashboard's secondary "View full list" / "View All" actions stretched into full-width white slabs.
> - **What changed**: the support chat is now a full-width bottom sheet (`left/right: 12px`, `bottom: calc(84px + env(safe-area-inset-bottom))`, `height: min(560px, calc(100dvh - 160px))`) with compact header / transcript / composer and the launcher hidden while open; the transcript lost its 320px cap so it fills the sheet. The notification override now targets `.notification-center > .notification-popover` so it out-specifies the base absolute rule, and `.sh-card.sh-filter-card` is `min-width: 0` with a one-row, proximity-snapped, horizontally scrolling `.sh-segmented`. Card-header buttons become 36px primary pills that hug their label.
> - **Verified**: frontend build; browser probes at 320x844, 360x844, 390x844, 451x866, 545x900, 600x900 and 747x900 (light + dark) show no horizontal page overflow, the chat sheet at 12px insets and 560px height, the feed 12px inside both edges, the tab strip scrolling 462px of tabs in a 338px shell, and 121x36 / 96x36 green pills.

> **Landing V2 Mobile CTA Cleanup & Two-Up Expertise Grid (`landing-v2.css`) (2026-12-03):**
> - **Why**: mobile visitors saw the hero's Post a Job / Milestone escrow pair and then the fixed Post a Job / Find Work bar, while the six expertise cards and the Let's Build buttons each consumed a full row.
> - **What changed**: `.v2-hero-actions` is hidden at 767px and below, leaving the fixed bar as the single action surface. At 640px and below `.stk-grid` is two equal columns of compact tiles (skew/stagger/lift and divider removed, tighter kicker/title/specialty type), and `.stk-cta-row` keeps Get started / Sign in on one row with `flex: 1 1 0` halves.
> - **Verified**: frontend build; browser probes at 320x568 and 390x844 confirm the hero pair is gone, the grid renders 2x3 (139x122 / 164x107 tiles), the page has no horizontal overflow, and both outro buttons are 44px tall on one row; 1280x800 keeps the 3x2 cascade.

> **Landing V2 Escrow Stage — Icon/Copy Pairing & Mobile Scroll Fix (`LandingPageV2.tsx`, `landing-v2.css`) (2026-12-03):**
> - **Why**: the mobile pinned stage stacked the copy under the 3D icon, and `.stage-pin` overflowed internally on short phones while `overscroll-behavior: contain` stopped the gesture from chaining to the document. Visitors could tap Post a Job / Find Work but could not scroll the landing page.
> - **What changed**: the EXAMPLE label and row list now live in `.stage-copy`, a dedicated second grid column beside the art. The mobile media query keeps `auto minmax(0, 1fr)`, shrinks the icon to 64–104px, compacts the details height, changes the pin to `overscroll-behavior: auto` with touch momentum, and leaves room for the fixed CTA bar via `env(safe-area-inset-bottom)`.
> - **Verified**: frontend build; browser probes at 320x568, 360x640, 390x844, 430x932, and 1280x800 confirm the copy sits beside the icon, portrait pins no longer overflow, and the page scrolls through all four escrow steps.

> **Operations Console Phase B Integrity, GL Revenue Truth & Staff Queue Alert Scoping (2026-12-01):**
> - **Reconciliation & GL Revenue Parity**: `Overview`, `Reports`, `Reconciliation`, and the Action Center now share `classifyPaymentTransaction()` and `getReconciliationSummary()` (counting each failing transaction once across `PENDING_OVERDUE`, `AMOUNT_VARIANCE`, `PAID_NOT_HELD`, and `FAILED_PAYMENT`), derive platform fees (`4000-REVENUE-PLATFORM-FEES`), disbursement fees (`4010-REVENUE-DISBURSEMENT-FEES`), and withholding (`2050-LIABILITY-WITHHOLDING-ERA`) live from `LedgerEntry`, roll legacy `CHAPA` records into `"CHAPA (legacy)"`, and read `res.items` + `withholdingEnabled` on `WithholdingReports` (`Account 2050`).
> - **Role Visibility, User/Payout Fixes, Bot Diagnostics & Queue Alerts**: `ledgerIntegrity` is gated on `ledger.view || monitoring.view` (`"Restricted"` otherwise), `Users.tsx` hydrates live KYC/suspension state without stale `[rows]` closures, `Payouts.tsx` disables settlement actions on terminal statuses (`CONFIRMED | FAILED | REVERSED`), `/telegram/health` and `/telegram/info` return HTTP `200` 5-state diagnostics (`not_configured | invalid_token | unreachable | degraded | ok`, never `500`), `Contracts` displays live `"combined fee · Withholding deferred (0%)"`, and `notifyStaffOfEvent()` scopes notifications to roles holding the target queue permission.

> **Linked Accounts, Account-Email Verification & a Changeable Account Type (`LinkedAccountsCard.tsx`, `AccountTypeCard.tsx`, `auth.routes.ts`, `email-verification.routes.ts`, `telegram-code.service.ts`, `bot/handlers/commands.ts`, `settingsWorkspaceCopy.ts`) (2026-11-27)**:
> - **Why**: the Linked Accounts card could connect Google and nothing else. The email row said "Verified" or "Unverified" and offered nothing — the onboarding OTP pair is unauthenticated and refuses an address that is already registered, so a member who never proved the address on their own account had no way to prove it. Telegram could only be connected from the Mini App. And the account type was whatever registration asked for: a client who wanted to take freelance work had to open a second account, splitting their identity, their ratings and their money.
> - **What changed**: the provider rows are now produced from one registry, each provider declaring the flow it connects with, so a new provider is one entry rather than a new hand-written block. **Verify email** sends a six-digit code to the address already on the account (read server-side from the signed-in member, never from the browser) and stamps `emailVerified` on a successful check. **Connect Telegram** opens the bot deep link, and the bot confirms the chat before the dashboard updates — the Telegram id is refused if it already belongs to another account, so connecting a provider never merges two accounts. **Account Type** (Preferences & Localization) moves the same account between Client, Freelancer and Both on the same row, behind a fresh strong sign-in, moving no historic record.
> - **Verified**: 12 backend tests over the real assembled app and 8 frontend render tests; the three flows were also driven in a browser against the local stack — the email verified end to end, the role switch moved the sidebar chip, and the Telegram link was confirmed by the bot and the card updated without a reload.

> **Operations Console Real-Data Wiring, RBAC Route Parity & Workspace Visual Alignment (`OpsConsole.tsx`, `Overview.tsx`, `Reports.tsx`, `Ledger.tsx`, `Contracts.tsx`, `Escrow.tsx`, `Payments.tsx`, `Payouts.tsx`, `Reconciliation.tsx`, `ReportsQueue.tsx`, `DisputeQueue.tsx`, `WithholdingReports.tsx`, `EvidenceViewer.tsx`, `ops-console.css`, `opsApi.ts`, backend staff routers) (2026-11-27):**
> - **Why**: Several staff modules (`tms`, `topups`, `finance`, `featured`, `bot`, `staff/reports`) still used coarse `requireStaffRole(...)` lists (403ing `COMPLIANCE_ADMIN` and `FINANCE_ADMIN` on pages their RBAC matrix permitted), live staff `ApiClient` calls could silently fall back to `mockStore`, `reconciliation` filtered `recStatus` after pagination, `Reports` / `Overview` truncated history to 100 list rows and scaled money into fixed `"M"` units (plus dividing count Donuts by 100), and financial workbenches displayed hardcoded percentages (`10%`, `3% WHT`, `15% VAT`, `0.87`), placeholder fallback strings (`4500000`, `TB26101899201`, `SHA256-OK-*`, fake deliverable file rows), and minor styling/token differences from the Client & Freelancer workspaces.
> - **Backend Real-Data & RBAC Parity**: Aligned `tms`, `topups`, `finance`, `featured`, `bot`, and `staff/reports` onto `requirePermission(...)` and added `profiles.moderate` to `COMPLIANCE_SET`; filtered `listReconciliation` before pagination slicing; added `feeConfiguration` & `collectedFeesMinor` to `getDashboardSummary()` / `getContractDetail()`, real KYC fields to `listPayouts()` & `getContractDetail()`, joined subject/reporter/exposure/checks metadata + filters to `GET /staff/reports`, `cbeConfigured`/`mpesaConfigured` checks to `getSystemHealth()`, and real DB trailing-6-month `months`/`rails`/`categories` series + `feeConfiguration` to `getReportsSummary()`.
> - **Frontend Real-Data, Workspace Parity & Modern Web Guidance**: Enabled `strictErrors` for live staff paths, narrowed `soft()` in `opsApi.ts` to suppress only 403 role denials, upgraded SVG charts (`charts.tsx`) to smooth cubic Bezier curves with minor-unit adaptive `ETB`/`K`/`M` formatting and `unit="count"` support, unified `Overview` cards/palette/headers and `ops-console.css` tokens (`--color-*`, dark-mode `.ev-bubble.internal`, `scrollbar-gutter: stable`), migrated queue items to semantic `<button>` elements, removed all hardcoded mock math/fallbacks across financial & moderation pages + `EvidenceViewer.tsx`, aligned `ReportsQueue` to Prisma `ReportStatus`, fixed Mini App top-up `PENDING` filtering in `App.tsx`, and added `color-scheme` meta in `index.html`.

> **Admin & Employee Operations Console Reference Guides (`docs/ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md`, `docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md`) (2026-11-27):** Added exhaustive per-role sidebar (23 views) and dashboard (`Overview.tsx` `dashboard-1`/`dashboard-2`, Action Center, Command Palette, Notification Bell) reference documents distinguishing full-permission administrators (`SUPER_ADMIN`, `ADMIN`) from departmental staff (`OPERATIONS_ADMIN`, `FINANCE_ADMIN`, `DISPUTE_MEDIATOR`, `COMPLIANCE_ADMIN`, `COMPLIANCE_OFFICER`, `SUPPORT`), aligned `docs/ADMIN_ACCESS.md` role summaries with `permissions.ts`, and cross-linked from `docs/SYSTEM_DESIGN.md`, `docs/SIDEBAR_FEATURES_REFERENCE.md`, and `docs/DASHBOARD_CONTENTS_REFERENCE.md`.

> **Landing Hero Subheadline Clearance & CTA Spacing (`landing-v2.css`) (2026-11-26):**
> - **Why**: The display slogan ("FIND THE RIGHT EXPERTISE.") is set up to `6.5rem`, and the promise under it was only `clamp(20px, 4svh, 52px)` away — so "Hire top Ethiopian talent safely…" read as a continuation of the headline instead of a sentence in its own right. The two hero buttons sat a fixed `14px` apart, a gap that did not scale with the hero they sit in.
> - **The three groups are separated now** (`apps/frontend/src/landing-v2.css`): `.v2-hero-sub` gets `clamp(2.5rem, 8.5dvh, 5.75rem)` of clearance (`clamp(2rem, 6dvh, 3.25rem)` once the buttons stack below `600px`), `.v2-hero-actions` gets `clamp(1.5rem, 4dvh, 2.75rem)` of its own, and the hero grows from `100svh` to `100dvh` so the extra room does not push the fold.
> - **The button gap scales with the hero, not with the viewport**: `.v2-hero-inner` establishes `container-type: inline-size` and the gap is `clamp(1.25rem, 2.5cqi, 2rem)`, with a `vw` fallback behind `@supports (gap: 1cqi)` and `1rem` when the buttons stack. The container keeps a definite width (`width: 100%`, `max-width: 1120px`), so the inline-size containment cannot collapse it, and `.v2-btn` stays `position: relative`, so the shine sweep still anchors to its own button.
> - **Theme-invariant**: every changed value sits in the un-themed base rules, so light and dark keep identical geometry and only colour changes.
> - **Verified** in a browser against the live host: the served bundle is `/assets/index-B3UfU-8d.css`; the subheadline's clearance measures `60.996px` (was `28.704px`), the button gap `20.178px` (was `14px`), `container-type` computes to `inline-size`, and the page has no horizontal overflow and no clipped hero. Toggling the theme changes no geometry.

> **Operations Console Visual Parity, Native Dialogs & Honest Workbenches (`OpsConsole.tsx`, `Overview.tsx`, `CommandPalette.tsx`, `ui.tsx`, `ops-console.css`, `shadcn-dashboard.css`, Ops Pages) (2026-11-26):**
> - **Why**: The staff & admin console (`OpsConsole`) lagged behind the Client & Freelancer workspace shell (`MarketplaceShadcnDashboard.tsx`) in layout framing (fixed sidebar math conflicting with `.sh-variant-inset`/`.sh-variant-floating`), `ShadcnLayoutContext` sync, KPI interactivity, dialog accessibility (`9` `window.prompt()`/`window.confirm()` calls), design rule compliance (`ShinyBadge`, `GlassCard`, `StatCard` icon tiles, translucent `.pill` badges), and data honesty (hardcoded `14.2%`/`21.8%` KPI deltas, synthetic chart multipliers/fallback arrays in `Overview.tsx`/`Reports.tsx`, hardcoded contractor WHT schedules in `WithholdingReports.tsx`, and 404/400-guaranteed unimplemented admin action controls).
> - **Workspace Shell & Command Center Parity (`ops-console.css`, `shadcn-dashboard.css`, `OpsConsole.tsx`, `Overview.tsx`, `CommandPalette.tsx`)**:
>   - Moved to a unified CSS Grid shell (`256px minmax(0, 1fr)`) with clean `inset`, `floating`, and `sh-collapsed` variants synced directly to `ShadcnLayoutContext` (`sidebarVariant`, `sidebarCollapsed`, `dashboardVariant`, `opsSubTab`, `commandPaletteOpen`).
>   - Added `YekisAvatar` in sidebar/topbar, topbar history back navigation, `.ops-cmd-trigger` button replacing the fake blurred `<input>`, and rebuilt `CommandPalette` on native `<dialog>` indexing Dashboard Views and Appearance & Layout quick actions.
>   - Extended `OverviewBundle` (`opsTypes.ts`, `opsApi.ts`) with real `payments` records and rebuilt `Overview.tsx` with interactive expandable `.sh-kpi-card` drawers, `.sh-subnav-bar` / `.sh-segmented` mode switches, and real date-bucketed `7d`/`30d`/`90d`/`12m` cashflow & payout series showing `.sh-chart-empty` when idle.
> - **Rule Compliance, Native Dialogs & Verified APIs (`ui.tsx`, `EvidenceViewer.tsx`, Ops Subpages)**:
>   - Replaced `GlassCard`, `ShinyBadge`, and translucent status pills across all 23 console pages and `EvidenceViewer.tsx` with flat hairline `<Card>` and bold colored text `<Pill>`.
>   - Replaced all 9 `window.prompt()`/`window.confirm()` calls (`Risk`, `Receipts`, `DisputeQueue`, `Staff`, `BotOperations`) with native `<dialog>` `OpsActionModal` (`showModal()`, `closedby="any"` + pointer-bounds fallback, `overscroll-behavior: contain`).
>   - Removed the five unimplemented generic `/admin/*` endpoint callers (`Contracts`, `Payments`, `Escrow`, `Reconciliation`, `Ledger`), removed unsupported payout settlement outcomes (`SWITCH_RAIL`, `RETRY`, `HOLD` in `Payouts`), removed synthetic multipliers/mock cohorts/mock WHT splits (`Reports`, `WithholdingReports`), and linked inspection tabs directly to authoritative execution workbenches (`Escrow`, `Dispute Mediation`, `Ledger`).

> **Public Marketplace Profile Board-Native Redesign, Masthead Action Alignment & Mock Session Auth Fix (`ProfilePage.tsx`, `ProfilePage.css`, `FullPlatformApp.tsx`, `shadcn-dashboard.css`, `api/client.ts`, `api/socket.ts`, `api/mockData.ts`) (2026-11-25):**
> - **Why**: `ProfilePage.tsx` previously rendered inside centered `1080px` boxed `.panel` cards below an empty `.hero-banner` spacer slab, used a bordered pill+dot `.availability-badge` (`RULE.md` §2 violation), showed a redundant `"ETB Earned"` label next to `"ETB 450,000+"`, rendered full portfolio/review sections blindly without handling `canViewFullProfile === false`, and submitted human-readable report labels instead of the backend `reportProfileSchema` enum values. On tablet/medium viewports (`<= 1024px`), `Edit Profile` and `Back to Profile` stretched full width inside `.sh-card-header` above the profile instead of aligning with the identity row, and clicking `Edit Profile` under a mock session (`"mock-jwt-access-token"`) sent `Bearer mock-jwt-access-token` to `/api/v1/auth/me`, failing with `"Missing or malformed Authorization header"`.
> - **Board-Native Architecture (`ProfilePage.tsx`, `ProfilePage.css`, `FullPlatformApp.tsx`, `shadcn-dashboard.css`)**:
>   - Replaced the boxed panels and hero slab with a full-width two-row CSS Grid `.pv-masthead` directly on `--color-bg` pairing `YekisAvatar`, single-line `<h1>` display name, bold KYC verification and `Available for Work` text indicators (`"identity"`), right-aligned action buttons (`"actions"`: `Edit Profile` when `onEditProfile` & `isOwnProfile`, or `Message` / `Report Profile` for visitors), above a 4-cell `.pv-kpi-strip` ledger (`"kpi"`, collapsing to a 2x2 grid at `<= 640px`). Scoped `.sh-card-header` column-stacking to `<= 640px` so tablet/DevTools widths keep header actions compact.
>   - Aligned the content grid with `ProfileEditPage.tsx` using a `324px` left `.pv-rail` (**Skills & Expertise** + **Overview** rows) and fluid right `.pv-canvas` (**About Me**, 2-column borderless **Portfolio Projects** gallery with `<PortfolioThumbnail>` fallback, **Reviews** with optional response, and a restricted access notice when `canViewFullProfile` is `false`), with zero light/dark layout geometry drift (`RULE.md` §3).
>   - Upgraded the report modal to a native modal `<dialog>` (`showModal()`, `closedby="any"` + pointer-bounds light-dismiss fallback, `overscroll-behavior: contain`) submitting valid `reportProfileSchema` enum values (`FAKE_IDENTITY`, `MISLEADING_SKILLS`, `OFF_PLATFORM_CONTACT`, `OFFENSIVE_CONTENT`, `SPAM`, `OTHER`).
> - **Mock Session Auth Routing (`api/client.ts`, `api/socket.ts`, `api/mockData.ts`)**:
>   - Added `isMockSessionToken()` in `ApiClient` so active mock sessions (`"mock-jwt-access-token"` or `"demo-..."`) route non-strict workspace API requests directly to `mockStore` instead of sending malformed bearer tokens to live backend routes, skipped `/api/v1/ws` connections for `"mock-jwt-access-token"` in `RealtimeSocketManager`, and added round-trip persistence for `PATCH /portfolio` and profile availability/visibility/skills in `mockData.ts`.

> **Browser Wallet Checkout Instructions Dialog, Full-Width Layout & 401 Session Cleanup (`BrowserWallet.tsx`, `FullPlatformApp.tsx`, `App.tsx`, `api/client.ts`, `api/mockData.ts`, `index.css`) (2026-11-25):**
> - **Why**: Submitting an Instant Checkout top-up when no live Telebirr `redirectUrl` was returned left `BrowserWallet.tsx` displaying `"Checkout session created. Follow the instructions to complete."` with zero instructions, no status polling, no sandbox simulation option in development, and no way to finish or unstick `CHECKOUT_PENDING` entries from Recent top-ups. Additionally, `maxWidth: 540` compressed the Instant Checkout tab and its red fallback alert to half the panel width, `401` token expiries cleared `localStorage` without signing out `FullPlatformApp` (leaving subsequent requests failing with `Missing or malformed Authorization header` and misclassified as `"Automated Gateway Issue"`), and `api/client.ts` bypassed the backend for `createTopUpRequest` and `attachTopUpReceipt`.
> - **Browser & Mini App Checkout Flow**: Replaced the dead-end message with a native `<dialog>` checkout instructions modal (`showModal()`, `closedby="any"` + pointer-bounds light-dismiss fallback, `overscroll-behavior: contain`, `<ol>` steps, and polite `role="status"` live updates) that polls `GET /api/v1/wallet/topups/:topUpId`, renders `Simulate Instant Payment (Sandbox)` in `import.meta.env.DEV`, links straight to `Attach Transfer Receipt` on the pending row, adds a `Complete checkout` button to `CHECKOUT_PENDING` entries in Recent top-ups, separates top-up and withdrawal feedback banners, and gates `Telegram.WebApp.openLink` behind `isTelegramMiniApp()`.
> - **Instant Checkout Space & Alert Readability**: Expanded Instant Checkout to full panel width using `.payment-grid.payment-grid-3` and `.browser-topup-fields` to match Manual Transfer, and changed the `Automated Gateway Issue` destructive alert to a full-width stacked layout with `text-sm` readable body text above its action row.
> - **401 Session Handling & Multipart Receipt Upload Wiring**: Added `api.onUnauthorized` to immediately clear auth state and return to login in `FullPlatformApp.tsx` on unrecoverable `401`s, enabled silent token refresh on `/auth/me` and other protected `/auth/*` endpoints, excluded `401`/validation errors from showing `"Automated Gateway Issue"`, and restored real authenticated `FormData` requests (with 401 refresh and offline-only fallback) via `requestFormData` for `POST /api/v1/wallet/topups` and `POST /api/v1/wallet/topups/:topUpId/attach-receipt`.

> **Profile Editor Board-Native Two-Column Redesign & Data Sync (`ProfileEditPage.tsx`, `ProfilePage.css`, `FullPlatformApp.tsx`) (2026-11-25):**
> - **Why**: The marketplace profile editor previously sat inside an 820px centered `.panel` card box with nested card boxes (completeness banner, avatar container, dashed portfolio box, preference card), leaving large unused left/right margins, overlapping `.form-section-desc` negative margins on `Profile photo` and `Portfolio Projects`, a duplicate `+ Add Portfolio Project` button, pill badges next to headings (`RULE.md` §2 violation), and a topbar breadcrumb that fell back to `"Settings"`.
> - **Board-Native Layout (`ProfileEditPage.tsx`, `ProfilePage.css`)**:
>   - Removed outer card shells (`.panel`, `.completeness-card`) and nested boxes so the entire editor sits directly on `--color-bg` with `1px` structural hairline dividers spanning the full workspace width aligned with the `Edit Marketplace Profile` header.
>   - **Left Sticky Rail (`.pe-rail`, 324px on desktop `>= 1024px`)**: Houses the live `YekisAvatar` and photo upload/shuffle/remove controls, live name/primary-skill/availability preview (bold text only, zero pills), backend-matched 7-checkpoint Profile Completeness meter (`<progress>` with `accent-color` + fallback and clickable jump-to-section checklist items), and section quick-jump links.
>   - **Right Editorial Canvas (`.pe-canvas`)**: Full-width hairline-separated sections for **Personal Details** (accessible `<label htmlFor>` links, `autoComplete`, bio character counter, blur/submit validation), **Skills & Expertise** (inline `<search>` skill filter, `Primary Skill` auto-sync into `skillIds`, `<fieldset>`/`<legend>` skill toggles with `aria-pressed` and `flex-wrap: balance`), **Portfolio Projects** (responsive 2-column grid, single CTA when empty, real `/api/v1/portfolio/me*` persistence), and **Availability & Visibility** (native `<input type="checkbox" switch>` with accessible `role="switch"` fallback, and 3-column radio `<fieldset>` with `:has(:checked)` styling).
> - **Bug Fixes & Shell Alignment (`ProfileEditPage.tsx`, `FullPlatformApp.tsx`)**:
>   - Fixed topbar breadcrumb in `FullPlatformApp.tsx` so `view === "profile-edit"` displays `"Edit Marketplace Profile"` instead of falling back to `"Settings"`, and passed `role={platformRole}` to `<ProfileEditPage />`.
>   - Fixed `profileVisibility` load initialization (reading `p.profileVisibility` instead of hardcoding `"PUBLIC"`), fixed `primarySkillId` inclusion in `skillIds` to avoid 400 validation errors, aligned live completeness percentages with `profile.service.ts`, and eliminated overlapping negative margins (`-8px`) on section descriptions.

> **FileUploader Dropzone Aligned with Fayda KYC Upload Design (2026-11-25):**
> - **Why**: Unlayered `button` and `*` resets in `index.css` overrode Tailwind utility border, background, and padding classes on `FileUploader` (`file-upload-1.tsx`), causing the manual transfer receipt uploader in `BrowserWallet.tsx` and other forms to render without a dashed dropzone frame or green `browse file` callout.
> - **Component & Styles (`apps/frontend/src/components/ui/file-upload-1.tsx`, `file-upload-1.css`)**:
>   - Introduced scoped `.yk-upload` / `.yk-drop` styles mirroring `BrowserVerification.css`'s `.idv-drop` layout: top `.yk-label-row` (left label, right format/size hint), 1.5px dashed rounded box with tinted surface, 42px circular cloud-upload emblem, `"Drag & drop or browse file"` with underlined green `browse file`, and contextual `dropSubtitle`.
>   - Added live image thumbnail previews (with `URL.createObjectURL` cleanup), PDF/document SVG icons, `"Ready to submit"` status without background pills, `Replace` / `Remove` actions, MIME/size validation with `role="alert"` inline feedback, per-instance `React.useId()` ARIA associations, `forced-colors` focus indicators, 44px coarse-pointer touch targets, and light/dark theme-invariant geometry.
> - **Updated Callers (`BrowserWallet.tsx`, `WorkflowWorkspace.tsx`, `App.tsx`)**: Added `label`, `dropSubtitle`, and controlled `value` bindings on manual wallet top-ups, receipt attachment drawers, proposal attachments, and Mini App KYC/top-up uploaders.

> **Minimalist & Shiny Dashboard Redesign — Zero-Box & Glass Surface Architecture (2026-11-20):**
> - **The Goal**: Address the cluttered visual layout characterised by nested boxes, heavy solid borders, and dated card dividers across the platform's command centers and workspaces. Inspired by `ui.watermelon.sh/dashboards`, transition the visual language into a sleek, minimalist, elevation-first aesthetic with specular top-edge highlights and subtle ambient gradients.
> - **Shared Component Layer (`apps/frontend/src/components/ui-v2/`)**:
>   - **`GlassCard`**: Floating elevated surface container with specular top-bevel inset highlight (`var(--shadow-inset-shine)`), faint boundary edge (`var(--border-glass)`), and accent color top-edge strips. Replaced heavy solid borders with soft optical elevation shadows.
>   - **`StatCard`**: High-impact KPI tile component with accent indicator, categorical icon badge, large tabular metrics, and inline delta direction indicators (`TrendingUp` / `TrendingDown`).
>   - **`ShinyBadge`**: Semantic, high-contrast status badge with solid 1.5px border and legible typography replacing old low-opacity pill backgrounds, fully respecting repository zero-pill guidelines.
>   - **`PageShell`**: Top-level page container with dual subtle mesh radial gradients (`--mesh-green`, `--mesh-teal`) that eliminates redundant outer border framing.
>   - **`GlassChartTooltip`**: Translucent floating chart tooltip with backdrop blur and high-contrast metric rows.
> - **Ops Console Shell & Overview (`OpsConsole.tsx`, `Overview.tsx`, `ops-console.css`)**:
>   - 220px translucent glass sidebar with `backdrop-filter: blur(20px)` and accent-bar active nav state.
>   - 56px glass header bar with micro-shadow edge.
>   - Upgraded Executive Command Center with 4-column `StatCard` KPI row, segmented control tab switchers (`.ops-seg`), and `GlassCard` chart wrappers with minimal dashed horizontal gridlines.
>   - Upgraded all 22 operations console inner pages (`AuditLogs`, `Contracts`, `DisputeQueue`, `Escrow`, `GigModeration`, `KycQueue`, `Ledger`, `Payments`, `Payouts`, `ReportsQueue`, `SupportDesk`, etc.) with `GlassCard` and `ShinyBadge`.
> - **Gig Seller Dashboard & Client Workspaces (`GigSellerDashboard.tsx`, `ChatWorkspace.css`, `SettingsWorkspace.tsx`)**:
>   - Added shiny gradient welcome banner with dynamic seller greeting and specular highlight sweep.
>   - Integrated 4-metric seller KPI row (`StatCard`) and `GlassCard` gig inventory items.
>   - Applied translucent glass styling to `ChatWorkspace` sidebars and headers, and converted `SettingsWorkspace` section cards to `GlassCard`.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with 0 errors (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with 0 errors.
>   - `node scripts/scan-secrets.js` clean (812 files checked, 0 findings).
>   - `pnpm --filter backend type-check` and `route-audit:check` clean.


> **Landing escrow steps fit the column and use Ethiopian demo data (2026-11-22):**
> - "Approve" and "Protected" overflowed the 5/12 left column in the "Pay for results, not promises" section and were clipped by `.mask` (607px and 707px of text in a 529px column). `LandingPageV2.tsx` now measures each localized step word after layout, on resize and on language change, and sets a per-word `--word-fit` scale in `landing-v2.css`, so all four words — English, Amharic, Oromo and Tigrinya — stay fully visible.
> - The demo rows now reflect the Ethiopian market: Telebirr deposit/payout, ETB 96,000, payee Selam T., and an Addis café deliverable set, replacing the Visa/$2,400/@dana placeholders.
> - **Verified:** `pnpm --filter frontend build` passes; `node scripts/check-doc-parity.mjs` and `node scripts/scan-secrets.js` are clean. Checked at 1536px and 420px, and in Amharic, with no clipping.


> **Production-Ready Account Deactivation & Statutory PDPP Erasure (2026-11-23):**
> - **The capability**: The Account Deactivation card under `Settings → Data & Account` was previously a static informational notice without an actionable deactivation workflow. It is now fully functional, production-ready, and backed by Ethiopian Personal Data Protection Proclamation No. 1321/2024 (Art. 15) and National Bank of Ethiopia (NBE) 10-year statutory retention mandates.
> - **Pre-flight obligation audit (`GET /api/v1/users/me/erasure/blockers`)**:
>   - Automatically inspects the account for active blockers: remaining non-zero wallet balances, processing top-ups, pending payout transactions, active contracts, and open dispute mediations.
>   - Renders structured blocker alerts with actionable resolution guidance (e.g. withdraw remaining funds, settle milestones).
> - **Step-up verification & permanent execution (`POST /api/v1/users/me/erasure`)**:
>   - Enforces step-up authentication (`requireFreshAuth(300)` via password re-authentication), confirmation phrase validation (`DEACTIVATE`), and explicit statutory retention acknowledgment.
>   - Destroys personal profile data, direct messages, support chat history, uploaded chat attachments (including object store bytes), portfolio items, and skills; pseudonymises email to `erased-<ucid>@erased.invalid`; invalidates credentials and terminates all active sessions.
>   - Retains immutable financial ledger logs, tax records, and KYC AML identity join keys (UCID, phone, Fayda hash) for 10 years per NBE directives.
> - **Accessible UI Dialog (`SettingsWorkspace.tsx` & `SettingsWorkspace.css`)**:
>   - Native `<dialog>` modal element implementing `overscroll-behavior: contain` to prevent backdrop scroll chaining, `aria-labelledby`, safe-action `autofocus` on Cancel, light dismiss, and zero emojis.
>   - Shows an itemized post-erasure summary and automated session cleanup.
> - **Verification**:
>   - `pnpm --filter backend vitest run tests/privacy-data-rights.test.ts` (6 tests pass).
>   - `pnpm --filter backend route-audit:check` (201 routes clean).
>   - `pnpm --filter backend type-check` (tsc clean).
>   - `pnpm --filter frontend build` (tsc -b && vite build clean).
>   - `node scripts/check-doc-parity.mjs` (complete alignment).
>   - `node scripts/scan-secrets.js` (clean).

> **Settings section navigation aligned with the landing-page indicator style (2026-11-22):**
> - The five settings choices were unstyled buttons inside `.sh-segmented` (no `.sh-seg-btn`), so their labels collided. `SettingsWorkspace.tsx` now uses a dedicated `.settings-tabbar` with the marketing-header underline indicator on hover, focus and the active section, plus a `Settings / <section>` breadcrumb.
> - The bar is a responsive 5/3/2/1-column grid, and the tabs are a full ARIA tablist (`role="tab"`/`tabpanel`, `aria-selected`, Left/Right/Home/End keys). Styling lives in the new `apps/frontend/src/SettingsWorkspace.css`.
> - **Verified:** `pnpm --filter frontend build` passes with 0 errors (`tsc -b && vite build`).
>
> **Tab bar styling unified across views to match the Settings underline design (2026-11-24):**
> - The disparate tab treatments across core views (`GigMarketplace` outline buttons, `WorkflowWorkspace` segmented control pill containers, and `BrowserWallet` filled green pill buttons) were updated to match the `SettingsWorkspace` tab bar pattern (`settings-tabbar` / `settings-tab`).
> - Replaced container pill backgrounds, green outline borders, and filled pills with a clean transparent surface and a centered 2px bottom accent underline (`::after`) that scales in on hover, focus-visible, and active states.
> - Active tabs feature bold text and primary-colored SVG glyphs (`var(--color-primary)`), while inactive tabs use quiet secondary text (`var(--color-text-secondary)`).
> - Validated full responsive horizontal scrolling (`overflow-x: auto`), touch gesture handling, ARIA `role="tablist"`/`role="tab"`/`aria-selected` compliance, and theme-invariant geometry.
> - **Verified:** `pnpm --filter frontend build` clean, `node scripts/check-doc-parity.mjs` clean, `node scripts/scan-secrets.js` clean.
>
> **Ethiopian Fiscal Calendar (E.C. / EFY) support in workspace schedule (2026-11-24):**
> - Enhanced `CalendarScheduleView.tsx` with a dual-mode calendar toggle (Gregorian and Ethiopian Fiscal Calendar) using `kenat` for precision date conversions.
> - Integrated Ethiopian Fiscal Year logic (EFY, Hamle 1 → Sene 30) with quarterly tabs (Q1–Q4) and dual bilingual labels (Amharic & English).
> - Included contextual calculation hints inside the milestone creation dialog showing corresponding EFY dates and quarters.
> - **Verified:** `pnpm --filter frontend build` clean, `node scripts/check-doc-parity.mjs` clean, `node scripts/scan-secrets.js` clean.
>
> **Platform-wide professional responsiveness overhaul (`RULE.md` §4 & Modern Web Guidance) (2026-11-24):**
> - Unified drawer collapse threshold to `< 1024px` across user workspace (`FullPlatformApp.tsx`) and Ops Console (`OpsConsole.tsx`), giving tablets comfortable touch drawer overlays.
> - Enforced 2-across KPI cards (`repeat(2, minmax(0, 1fr))`) down to 320px small phones, eliminating single-column card stretching.
> - Allowed mobile action buttons to share rows (`flex: 1 1 calc(50% - 4px)`) rather than stacking full-height blocks.
> - Enhanced horizontal scroll wrappers (`.sh-table-scroll`, `.tbl-wrap`, `.excel-table-wrap`) with `tabIndex={0}`, `role="region"`, and accessible labels for keyboard scrollability per modern web guidance.
> - Enforced 44px touch targets on mobile interactive controls and 16px input font sizes to avoid iOS auto-zoom.
> - **Verified:** `pnpm --filter frontend build` clean, `node scripts/check-doc-parity.mjs` clean, `node scripts/scan-secrets.js` clean.


> **A profile photo saves, and Settings stops returning 500 (2026-11-18):**
> - **The bug.** Choosing a photo compressed it into a JPEG data URL and sent it as `avatarUrl`. Zod allowed 1.5 MB; the column is `VARCHAR(500)`; Postgres refused the write and the API answered `500 INTERNAL_ERROR`. The photo was never the problem — the **save** was, and it failed for every member who had picked one.
> - **What happens now.** The editor compresses the photo to a 320px JPEG and uploads it to `POST /api/v1/users/me/avatar`. The server stores the bytes in `UserAvatar` and returns `/api/v1/users/avatars/<id>`; that short URL is what the form keeps and what `PATCH /users/me/profile` stores. The photo appears immediately; the rest of the form still waits for **Save Changes**.
> - **Why not just widen the column.** `avatarUrl` is copied into chat, contract, gig and featured responses. A base64 image there would be sent on every one of them. The column stays 500 characters and keeps holding a URL.
> - **Public but not enumerable.** `GET /avatars/:id` needs no session because signed-out visitors see public profiles and an `<img>` cannot send a token. The id is random, and replacing a photo creates a new id, so the response is cached as immutable; the old id stops working. Unknown ids are `404`.
> - **Old local photos are dropped.** A data URL left in `localStorage` by an older build is cleared on load instead of being sent back and rejected.
> - **Verified:** `tests/avatar-profile.test.ts` (11 tests: storage, replacement, ownership, over-long/data-URL rejection, public serving) and the PDPP erasure suite pass; `pnpm --filter frontend build`, `pnpm --filter backend type-check`, `route-audit:check` and `node scripts/check-doc-parity.mjs` pass. The deployed instance applied migration `20261118190000_user_avatar` (38 in total) and a throwaway account uploaded, served and cleared a real JPEG there: the public URL answered `200 image/jpeg` with an immutable cache, the 600-character URL and the data URL answered `400` instead of the old `500`, another member's id was refused, and erasure reported `avatarsDeleted: 1` and left the URL `404`. See `docs/ALETCLOUD_DEPLOYMENT.md` §11.

> **Fayda Identity Review Responsive Guidance Layout (2026-11-24):**
> - **`BrowserVerification.tsx` & `BrowserVerification.css`**:
>   - **Responsive Two-Column Layout (`.idv-layout`)**: Refactored the KYC screen to resolve awkward desktop whitespace on wide viewports (`min-width: 1024px`) by pairing the primary Fayda verification card (`.idv-card`) with a dedicated three-section guidance sidebar (`.idv-sidebar`, 360px width) in a clean grid (`minmax(0, 1fr) 360px`, `gap: 22px`). Stacks seamlessly into a single column on tablet/mobile screens (`max-width: 1023px`).
>   - **Tier 1 Privileges Card (`.idv-sidebar-card`)**: Outlines key unlocked platform capabilities upon completing Tier 1 verification: bidding on marketplace jobs, signing bilateral digital contracts, unlocking instant escrow payouts (Telebirr/CBE/Bank), and earning the official verified profile badge.
>   - **Photo Guidelines & Document Checklist**: Actionable tips for fast automated verification (accepted document formats including physical smart cards, printed eID slips, digital eSignet credentials; framing all 4 corners; avoiding flash glare over the 12-digit FIN).
>   - **Compliance, Privacy & NID Integration**: Reassures users with details on direct National ID Program (eSignet) biometric verification, 256-bit TLS encryption, NBE escrow compliance, and PDPP privacy guarantees, plus a direct link to `fayda.et` for un-enrolled users.
>   - **Theme Parity & Multi-Locale Sync**: Layout geometry is 100% theme-invariant between light and dark modes with bare colored glyphs (zero icon background tiles) and zero emojis. Full translation parity across `en`, `am`, `om`, and `ti` in `i18n.ts`.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.
>   - `node scripts/scan-secrets.js` passes with exit code 0.
>   - `pnpm --filter backend route-audit:check` passes with exit code 0.
>   - `pnpm --filter backend type-check` passes with exit code 0.

> **Fayda Identity Review Redesign — Calm Enterprise & Trust Direction (2026-11-18):**
> - **`BrowserVerification.tsx` & `BrowserVerification.css`**:
>   - **Card Shell Architecture (`.idv-card`)**: Redesigned the Fayda / Tier 1 KYC verification component into a high-trust, calm enterprise card shell featuring a custom biometric fingerprint emblem, overline (`Fayda Identity Review`), primary heading, descriptive subtext, live tier status indicator (`Tier 1 · Awaiting documents` / `Tier 1 · In review` / `Tier 1 · Verified`), and a verified trust badge (`Secured by Fayda eSignet`).
>   - **Interactive File Dropzone (`.idv-drop`)**: Built an accessible, responsive dropzone with drag-and-drop file upload, file validation for JPG, PNG, WebP, and PDF up to 10 MB, image thumbnail / PDF icon preview, file size formatting, "Ready to submit" indicator, and quick "Replace" / "Remove" controls.
>   - **Integrated Form Validation**: Configured validation rules with inline error messages for full name (min 2 characters), date of birth (bounded to today max to prevent future birthdays), Fayda ID number, and document upload. Errors clear instantly upon user input.
>   - **Submission State & "What Happens Next"**: Integrated submitting spinner state (`Submitting…` -> `Submitted`), success confirmation banner with "Edit details" reset capability, and a three-step footer progression strip (`1. Submit ID` -> `2. Biometric selfie in secure popup` -> `3. Tier 1 decision`).
>   - **Theme Parity & Zero-Emoji Enforcement**: Strict compliance with Yekis zero-emoji standards (pure inline SVGs) and 100% theme-invariant layout geometry between dark and light modes.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.
>   - `pnpm --filter backend type-check` passes with exit code 0.
>   - `pnpm --filter backend route-audit:check` passes with exit code 0.


> **Jobs and Proposals are two tabs now, and a tab lights a dot when something is waiting (2026-11-17):**
> - **Two tabs.** The Jobs tab used to carry the brief board *and* the proposal pipeline behind a segmented control that only a freelancer ever saw — so a client's incoming bids sat underneath a row of open briefs, and a freelancer's own bids were one click away from a page they were not on. **Jobs** is now the brief board (browse, publish, and the briefs you have published, each with its proposal count); **Proposals** is the pipeline (the bids you sent, and the bids you received, where shortlisting, accepting and rejecting happen). `JobsWorkspace` takes a `section` prop and renders the half it was asked for. No backend change was needed.
> - **The dot.** A sidebar tab lights a small dot when something in it has not been looked at yet. It is anchored to the tab's **icon**, so it sits in the same place whether the sidebar is expanded or collapsed into an icon rail. The count lives in the tab's `aria-label`/`title`; the dot stays a dot.
> - **One mapping decides both.** `apps/frontend/src/api/notificationTargets.ts` is the single source of truth for where a notification goes, so `proposal-received`, `proposal-accepted` and `proposal-rejected` point at **Proposals** now. The dot uses the same mapping the bell uses to deep-link, so the two can never disagree: if clicking a notification takes you to Proposals, then an unread proposal notification is what lights Proposals up.
> - **One feed, not two.** `apps/frontend/src/api/notificationFeed.ts` owns the polling of `GET /api/v1/notifications`, the socket subscription and the records, and publishes one immutable snapshot through `useSyncExternalStore`. The bell and the dots read that one snapshot. The snapshot keeps its identity when a poll returns the same records, so nothing re-renders every fifteen seconds for nothing.
> - **Opening a view is looking at it.** The notifications routed to the view you open are marked read, and the bell badge and the tab dot clear together. The dot always means "not looked at yet", never "something happened at some point".
> - **New briefs on the Jobs tab.** The backend has no "a brief was published" notification type, so the Jobs tab tracks it on the client with a per-user watermark of the newest brief already seen (`yekis:jobs-seen-at:<userId>`). Only accounts that work get this, and their own briefs do not count.

> **The category artwork is 3D (2026-11-16):**
> - The six category cards in "Find the right expertise." now carry a **3D render** each instead of a flat line-art scene — the flat scenes all looked like the same picture (a person at a desk), so a card did not tell you what it was about until you read it.
> - **The set** — Icons8's **3D Fluency** style (the Microsoft Fluent 3D look), bundled locally in `apps/frontend/public/icons/`: `web-development` (a browser window with `</>`), `graphic-design` (paint swatches), `digital-marketing` (a megaphone), `content-copywriting` (a document page), `translation` (a globe) and `data-processing` (a pie chart). Each is a transparent WebP at 800px, 23–59 KB.
> - **They float on the card.** `LandingPageV2.tsx` renders `<img className="stk-3d-icon">` where the Lottie `<video>` was, and `landing-v2.css` gives it a soft drop shadow and the same hover scale the video had. The card's own colour shows through behind it, so the card is unchanged in both themes.
> - **Bundled, not hotlinked** — the site's Content-Security-Policy allows images only from `'self'`, so a remote icon would not load at all. The set is served from our own origin like every other asset.
> - **The credit is in the footer** — "Icons by Icons8" (the new `marketing.footer.iconCredit` key, in all four locales), because Icons8's free licence asks for one wherever their work appears.
> - **20.8 MB lighter** — the six category animations and their GIF fallbacks are gone; the artwork they carried is now 271 KB of transparent WebP. The escrow handshake animation in "Great work deserves guaranteed payment." is unchanged.

> **Lottie Business Animation for Escrow (2026-11-15):**
> - The escrow agreement visual in "Great work deserves guaranteed payment." was upgraded from a static stock photo to an animated Google / IconScout business handshake Lottie file (`escrow-deal`), reinforcing milestone escrow safety and mutual agreement.
> - **Zero-latency delivery**: Bundled under `apps/frontend/public/lottie/` with dual-format `<video>`/`<img>` fallback, zero layout shift, and full theme parity.

> **Dashboard Shell: Sidebar Toggle & Universal Back Button (2026-11-15):**
> - The sidebar collapse/expand toggle (desktop) and drawer close button (mobile) were unified into a single `sidebar-brand-toggle` button now living inside the `sidebar-brand-row` at the top of the sidebar, next to the Yekis logo. This keeps the toggle visually anchored to the sidebar and cleans up the topbar.
> - A universal back button (`ArrowLeft`) was added to the topbar (`sh-topbar-left`), immediately left of the breadcrumb ("Client Workspace / <view>"). Calls `window.history.back()` to navigate to the previous view.
> - On mobile, the topbar still shows a hamburger to open the drawer. On desktop, the topbar no longer has a sidebar toggle — it lives in the sidebar brand row exclusively.
> - New CSS classes `.sidebar-brand-toggle` and `.sh-topbar-back-btn` are theme-parity compliant: layout geometry in un-themed base rules; color/background/border-color only in theme-conditional overrides.

> **Afro-Tech Gigs Section Overhaul (2026-11-14):**
> - The Gigs section (`GigMarketplace.tsx` and `GigMarketplace.css`) was redesigned from the initial prototype into a high-end Afro-Tech digital services marketplace.
> - **Marketplace Browser**: Editorial command hero with escrow assurance ribbon, interactive horizontal category filter rail with category icons, live search with multi-criteria sorting (ratings, pricing, turnaround), and responsive Afro-Tech cards featuring `YekisAvatar`, verified freelancer badges, turnaround metrics, and starting ETB prices.
> - **Two-Column Detail Workspace**: Split view with breadcrumb navigation, full service overview, seller spotlight (response times, location, completeness), buyer requirements checklist, FAQ accordion, escrow protection guarantees, and interactive Basic/Standard/Premium package tabs with 1-click escrow checkout.
> - **Design Integrity**: Strict compliance with zero-emoji policy, bold-text-only status indicator rules (no low-opacity pills), bare icon glyphs, touch-friendly 44px hit targets, and full light/dark theme parity.

> **Sign-in takes a number, and an address can create an account (2026-11-14):**
> - **The sign-in field refused a phone number.** The API has always accepted one — `identifier`, `email` and `phone` are all read, and `normalizeLoginIdentifier` turns `0911223344`, `251911223344` and `+251911223344` into the same `+251…` before the lookup — but the field was `type="email"`, so the **browser's own validation** refused the number ("Please include an '@' in the email address") and the request never left the page. The field now takes either, sends the value as `identifier`, and says "Email / Phone" in every language.
> - **An address can create an account** (`apps/frontend/src/App.tsx`). The Mini App's sign-up took a number only and derived a synthetic `@yekis.local` address from it. An address is accepted now and is **proven with the same six-digit code** the web sign-up uses (`OnboardingVerification`, which is channel-generic) before the account exists — an unproven address is somebody else's inbox, and it is the login identifier. The code step takes over the panel, with the tab switcher hidden while it shows and the component's own "use a different email" link back to the form.
> - **The account gets the reserved placeholder number** (`apps/backend/src/modules/auth/auth.service.ts`, `schemas.ts`). `User.phone` is non-null and unique because it is the payout destination, so it cannot be left empty; an account created from an address alone is given the `+2510…` block no operator is allocated, exactly what the federated sign-ins use. The consequence is honest: such an account can use the platform and is identified by its address, but it cannot receive a payout until a number is claimed for it — a KYC step, not a sign-up one.
> - **The labels now say so** (`apps/frontend/src/App.tsx`): the Mini App's fallback tab was "Mobile Phone" (or "Phone & Password" when Telegram is unavailable), the headings were "Sign In with Mobile" and "Create Mobile Account", and the notice said "your phone number and password" — while the field took an address. They now read "Phone or Email", "Sign In with Phone or Email" and "Create an Account", and the notice says "your phone number or email address and your password".
> - **Verified** — against a local instance (Postgres + Redis from `docker compose`, the backend on `127.0.0.1:4000`, the Vite dev server on `127.0.0.1:3000`), and in a real browser: the four identifier forms all sign in with a real JWT and a wrong password answers `401`; an account created from an address alone is stored with a `+2510…` placeholder, `emailVerified` true and `phoneVerifiedAt` null; the **web sign-in was driven with a phone number** (the field reads "Email / Phone", the workspace loads, the session token is a real JWT); and the **Mini App's email sign-up was driven in a simulated Telegram webview** (the six-digit code step replaces the panel, the code is accepted, the account is created and the workspace loads with a real session). **Deployed** (`1ccffc9`) and re-verified on `https://yekis.app.aletcloud.com` — registration with and without a number, sign-in by both, and both browser walks.
>
> **The header's language control has no box, and the hero breathes (2026-11-16):**
> - **The "EN " control in the marketing header is no longer a boxed button** (`apps/frontend/src/marketing.css`). It sat inside a rounded rectangle while the sun switch, "Sign in" and "Get started" beside it were bare — a box around one control reads as a form field the others do not have. The rule was already there (`border-color: transparent; background: transparent`), but the dark-theme rules in `LanguageSelector.css` are more specific and were winning, so the box came back in **dark mode only** — which is where it was seen.
> - **The same box is gone from the sign-in screen's header and from the workspace topbar** (`apps/frontend/src/components/LanguageSelector.css`). The control keeps its box in the mobile drawer, where it stands on its own and the box belongs.
> - **The border keeps its width and only loses its colour**, so nothing moves and no border is removed in one theme.
> - **The hero's sentence and buttons were lowered** (`apps/frontend/src/landing-v2.css`). The title is set very large and its descenders came close enough to the line below it that "Hire top Ethiopian talent safely…" read as part of the headline. The gap under the title is now 44px (was 22px) and the gap under the sentence is 42px (was 30px).
> - **Verified** in a browser in both themes: the language control computes a transparent border and a transparent background in the marketing header, on the sign-in screen and in the workspace topbar; the theme switch and "Sign in" stay borderless; and the hero's sentence and buttons sit clear of the title.
>
> **Opening somebody else's profile no longer counts it as your own (2026-11-15):**
> - **"Edit Profile" is no longer offered over another person's page** (`apps/frontend/src/FullPlatformApp.tsx`). Clicking it opened the editor for **your** profile while the screen showed theirs — the clearest form of "this is my profile" the product could send. It is shown only on your own profile.
> - **The breadcrumb and the heading name the person.** The breadcrumb used to say "My Profile" over somebody else's page and the heading said "Public Marketplace Profile" - a heading with no name on it. Both now carry the person's name, which the profile itself reports once it has loaded (`ProfilePage` gained an `onProfileLoaded` callback). A profile with no name at all falls back to the generic "Member Profile" label rather than showing an empty heading.
> - **"My Profile" is the way back to your own profile — and now it is.** Every entry point that means "my profile" (the sidebar item, the topbar avatar, the chip at the foot of the sidebar, the command palette, the editor's "Back to Profile", the end of a registration) used to call `setView("profile")` directly, which kept whichever profile was last opened — so clicking "My Profile" after looking at somebody else showed that person again. They now all go through `openMyProfile()`, which clears the viewed profile first; opening somebody else goes through `openProfileOf(id)`, and signing out clears both.
> - **The sidebar no longer highlights "My Profile"** while somebody else's profile is on screen, and the "Finish your profile" banner stays off other people's pages.
> - **Verified** in a browser against a local instance: clicking a featured talent shows their name in the breadcrumb and the heading, offers no "Edit Profile", offers "Report Profile", and highlights no sidebar item; "My Profile" then shows your own profile again, with the editor and no report button.
>
> **The profile reminder waits, and a new account goes straight to its profile (2026-11-15):**
> - **A new account is taken to the profile section, with the checklist open** (`apps/frontend/src/FullPlatformApp.tsx`). Registration does not drop the person on the dashboard: `completeRegistration` navigates to `/profile` and puts `showProfileCompletion` in the router state, which opens `ProfileCompletionDialog` — the checklist that names what is missing (photo, name and bio, and for a freelancer the skills). The Mini App does the same thing its own way: a new account lands on its **Profile** tab (`App.tsx`), which carries the account details and the Fayda identity check.
> - **The banner waits** (`apps/frontend/src/FullPlatformApp.tsx`). The "Finish your profile" banner was on screen the moment the workspace loaded — the worst moment for it, because the person has just arrived and has not looked at anything yet. It is now armed only when the session has warmed up: **45 seconds** in the workspace, or **three or more distinct views** opened. It also stays out of the profile section, where a banner about the work is noise.
> - **A dismissal is remembered** — per account (`yekis_profile_nudge_dismissed_<userId>`), and cleared the moment the profile is complete. It used to last for a single page load, so the banner came back on the next visit as if it had never been answered.

> **The Mini App can no longer sign in with a session the server never issued, and a registration can no longer disappear (2026-11-13):**
> - **The Mini App's fabricated session** (`apps/frontend/src/api/client.ts`): `loginWithTelegram()` did not opt out of the offline mock's HTTP-status fallback, so a host with no bot token — which answers `503 TELEGRAM_NOT_CONFIGURED` — was stood in for by the mock, and the mock answered `accessToken: "mock-jwt-access-token"`. The Mini App looked signed in, every request that followed was refused with a 401, and the reason never reached the person. The hole was deeper than the status code: `strictHttpErrors` guarded only the status-code branch, so an error response whose body could not be read made `response.json()` throw and fall through to the mock — the same fabricated session, out of a rejected sign-in.
>   - Every authentication call is strict now: `loginWithTelegram`, `loginWithTelegramCode`, `linkTelegram`, `unlinkTelegram`, `login`, `loginWithMobile` and `register`. A strict call never fabricates a response — not on a status code, not on an unreadable body, not on a non-JSON content type, not on a parse failure.
>   - The mock still stands in for the **absence** of a server, which is the only thing it is for.
> - **The Mini App now says what is true** (`apps/frontend/src/App.tsx`): the shell reads `GET /api/v1/auth/oauth/providers` and, when the host cannot verify a Telegram credential, hides the "Telegram Login" tab, opens the phone-and-password path and says "Telegram sign-in is unavailable". The probe is advisory — a failed probe never removes the only way in. The developer-facing string ("Add your bot token to apps/backend/.env…") is gone. The fallback accepts a phone number **or** an email address, for signing in and for signing up.
> - **A registration can no longer disappear** (`apps/backend/src/modules/auth/auth.service.ts`, `auth.routes.ts`): the duplicate check used one `OR` over the address and the number, so a number collision and an address collision were the same event and the route answered `202` for both. With a new address on a number that was already registered, no account was created — the address that had just been proven never became an account, the sign-in that followed answered `401`, and the person was told to sign in with an address that had no account.
>   - An **address** that is on file answers the same `202` as a successful registration: the enumeration rule (L-02) is untouched.
>   - A **number** that is on file, with an address that is not, also answers the same `202`. It once answered `409 {"error":"PHONE_IN_USE"}` so the person had an action, but that made signup an anonymous oracle for which numbers are registered; the 2026-12-09 security test made both collisions indistinguishable.
>   - The frontend no longer relies on a distinct error code to explain a duplicate; the duplicate is logged for operators, and support handles the phone dead end.
> - **The password reset could not find a mixed-case address** (`auth.service.ts`): `requestPasswordReset` looked the account up with a case-sensitive `findUnique`, while the stored address is the canonical lower-cased form. The account was never found, no token was created, and the person was told a reset token was on its way. The lookup is canonical now.
> - **Verified against the live deployment**: `loginWithTelegram` throws `TELEGRAM_NOT_CONFIGURED`, `login`/`loginWithMobile` throw `INVALID_CREDENTIALS`, `loginWithTelegramCode` throws `HTTP 400` — none fabricates a session; in a simulated Telegram webview the Mini App stores no token at all and signs in through the fallback with a real JWT; a new address on a registered number answers `202` and cannot sign in, while the same address on a free number answers `202` and signs in with `200`.

> **Onboarding OTP Over Email (2026-11-13):**
> - **The problem this fixes**: the signup flow proved control of the phone number over SMS and nothing else. On the hosted testing deployment the SMS provider has no key, so `sendSms()` returns `sent: false` and the first onboarding step failed for every new user — the account could not be created at all. The frontend's offline mock made it worse: the `503` was swallowed by the mock fallback, which answered with a fabricated `devCode` (482910) that the server had never issued, so the code could never be verified.
> - **A two-step onboarding the user can follow** (`apps/frontend/src/OnboardingVerification.tsx`, replacing `PhoneVerification.tsx`):
>   - Step 1 — the details form. A line under the button says what happens next, so the code step is never a surprise.
>   - Step 2 — the code-entry step takes over the panel. The code is requested the moment the step opens (no "send me a code" button to hunt for), the target is shown masked (`a***@example.com`, `+251 *** 344`), the expiry counts down, and a resend is offered with its own cooldown.
>   - Wrong code, expired code, too many attempts and undeliverable mail are four different messages, and an expired code unlocks the resend immediately.
>   - "Use a different email" returns to step 1 with the address still filled in — a mistyped address is the most common reason the code never arrives.
>   - The escape hatch ("Continue without verifying") stays: a hard gate with no way through is a support queue, not a security control.
> - **Channel discovery** (`GET /api/v1/auth/verification/channels`): the client asks the server which channels can actually deliver before offering one. A host with no SMTP key cannot send an email and a host with no SMS key cannot send a text; offering either anyway is how a signup dead-ends with no explanation.
> - **Backend** (`apps/backend/src/modules/auth/email-verification.service.ts`, `email-verification.routes.ts`):
>   - `POST /api/v1/auth/email/code` and `POST /api/v1/auth/email/verify`, both unauthenticated because the code is proven before the account exists. They never reveal whether an address is registered.
>   - The code is stored only as a salted SHA-256, expires in 10 minutes, is capped at 5 attempts, and a resend invalidates the previous code.
>   - `registerUser` adopts a recent proof onto the new row (`User.emailVerified`, `User.emailVerifiedAt`), exactly as it already did for the phone number. `User.email` is the login identifier and the destination of every transactional mail, so an unproven address is somebody else's inbox.
>   - The SMS phone codes are deliberately left alone: `User.phone` is the Telebirr / M-Pesa payout destination and the withdrawal-approval code is money. That flow is not weakened to make signup work.
> - **The `503` is no longer masked** (`apps/frontend/src/api/client.ts`): the OTP endpoints opt out of the offline mock's HTTP-status fallback, so a server that cannot deliver a code says so instead of answering with a code it never issued.
> - **Outside production**, a host with no SMTP credentials writes the code to the server log instead of failing, so a testing deployment can complete the flow. In production a missing SMTP configuration is a misconfiguration and the caller is told the message was not delivered.
> - **Verification**: `pnpm --filter backend type-check`, `pnpm --filter backend test` (67 files, 651 tests), `pnpm --filter backend route-audit:check` and `pnpm --filter frontend build` all pass.
> - **The locale catalogue moved with it**: the new `workspace.onboarding` namespace adds 32 leaf keys and the deleted `workspace.phoneVerification` namespace removes 12, so the frontend now holds **598 leaf keys** in **41 nested objects** per language, still at exact 4-language parity. `node scripts/measure-frontend-i18n.mjs` prints the current figure.

> **Public Legal Documents and AFRO-TECH Header (2026-11-13):**
> - The public Privacy Policy and Terms of Service are complete version 1.1 documents, effective 13 November 2026. `LegalDocumentPage.tsx` and `LegalDocumentPage.css` provide the shared breadcrumb, document header, sticky table of contents, numbered sections, responsive layout, and contact treatment. The Privacy Policy contains 16 sections; the Terms of Service contains 22.
> - The legal text now matches the implementation: seven calendar days for automatic milestone release, the seven-day cooling-off window, a 7% freelancer platform fee and 0% client surcharge, consent-aware GA4 analytics, the export/erasure rights endpoints, and ten-year retention for the identity, financial, transaction, consent, dispute, and audit records that law requires. The matching published copies are `docs/privacy-policy.md` and `docs/terms-of-service.md`.
> - External Ethiopian counsel approval remains an external dependency. The pages and documents are complete implementation artifacts, not a claim of legal sign-off.
> - The public header now follows the AFRO-TECH design: a fixed opaque 20px/6% bar, flex layout, 36px logo, Space Grotesk wordmark, 2.5rem underline navigation, active-page state, circular theme control, and a 290px right drawer beginning at 1024px. The drawer carries the language selector, sign-in, and registration actions; desktop retains the same Yekis controls.

Last validated: 2026-11-12

> **Phase 0 Decision Lock — what the user actually sees (2026-11-12):**
> - **Support and dispute SLAs are real now.** A support ticket has two clocks: the first staff reply (24 h) and the ticket being closed (72 h). A dispute has two clocks: the mediator answering (3 business days, Monday to Saturday) and the dispute reaching a resolution (7 business days). The ops console shows the server's own answer, the Support Desk and Dispute Queue can filter to breached cases only, and `GET /api/v1/admin/sla/summary` counts them for reporting. A late reply does not erase a breach, and nothing is auto-escalated or auto-closed — a breach is visible and countable, and a human still decides.
> - **Fee breakdown**: the platform's overall take is **7.5%** — a 7% commission plus a 0.5% payment/disbursement provider fee. The freelancer nets **92.5%**. The fee breakdown component (`EscrowFeeBreakdown`) now shows the two components as separate rows, so the take is visible before the client accepts, rather than a further deduction appearing at cash-out.
> - **No withholding yet**: the statutory withholding toggle on the fees page is labelled *deferred* and the backend deduction is commented out. Withholding is 0 until the accountant confirms the ERA remittance procedure.
> - **Ten launch categories, and that is not a ceiling**: job posting, gig browsing and the search filters now offer Video Production, Accounting & Bookkeeping, Legal Research and Data Analytics alongside the original six, in all four languages. More can be added at any time — the list grows by an additive migration, so nothing already posted is rewritten.
> - **CBE Birr and M-Pesa are approved rails handled manually.** Selecting either one in the wallet goes straight to the manual transfer flow with that rail's account details, a reference to quote, and a receipt upload for staff verification — no failed checkout to interpret. Telebirr is the only rail with an automated checkout.
> - **Support**: the in-app support desk is the helpdesk. No external vendor; the 24-hour / 3-business-day SLAs are enforced server-side, shown on both staff queues, and counted by `GET /api/v1/admin/sla/summary`. A breach is visible and reportable, not auto-escalated.

> **Multi-Language Fiscal Receipt & Payout Voucher Architecture (English Default, Amharic, Afaan Oromoo, Tigrigna) (2026-11-09):**
> - **Clean Language Separation & Elimination of Mixed Strings**:
>   - Replaced previously mixed Amharic + English receipt strings (e.g. `INVOICE / ደረሰኝ`, `Commercial Invoice & Escrow Deposit Receipt · የንግድ ደረሰኝ እና የኢስክሮ ክፍያ ማረጋገጫ`, `Role / Party: Client (ከፋይ ደንበኛ)`, `ESCROW FUNDED · በኢስክሮ የተያዘ`, dual-language line items, and joint English/Amharic compliance text blocks) with pure, dedicated translations across 4 Ethiopian working languages: **English (`en`)**, **Amharic (`am`)**, **Afaan Oromoo (`om`)**, and **Tigrigna (`ti`)**.
> - **English as Default**:
>   - All receipts, invoices, and vouchers default to clean English (`en`) upon opening, satisfying enterprise and institutional accounting standards while allowing 1-click localization.
> - **In-Sheet Multi-Language Selector (`.excel-receipt-lang-bar`)**:
>   - Directly situated in the in-card top toolbar (`.excel-sheet-top-bar`) with interactive pills: `English [Default]`, `አማርኛ`, `Afaan Oromoo`, and `ትግርኛ`.
>   - State changes instantly re-render every heading, column, label, currency explanation, payment rail description, and legal covenant.
>   - Hides on print via `.no-print` so exported PDFs and paper receipts remain clean and unencumbered.
> - **Native Calendar & Date Formatting (`formatReceiptDate`)**:
>   - English: `Nov 09, 2026`
>   - Afaan Oromoo: `Sadaasa 09, 2026`
>   - Amharic: `ጥቅምት 30, 2019 ዓ.ም`
>   - Tigrigna: `ጥቅምቲ 30, 2019 ዓ.ም`
> - **Wallet & Status Resolution Cleanup**:
>   - Enhanced `BrowserWallet.tsx` to launch receipts with clean semantic status tags (`SETTLED`, `ESCROW FUNDED`) and unmixed button labels (`Payout & Tax Voucher`, `Invoice & Escrow Receipt`, `Receipt`).

> **Browser Wallet Withdraw Earnings Panel Redesign & Space Optimization (2026-11-09):**
> - **Unified 3-Column Responsive Payout Selector (`.withdraw-payment-grid`, `.withdraw-account`)**:
>   - Replaced the previous 2-column layout (`.payment-grid`) which left Safaricom M-Pesa awkwardly alone on row 2 with 50% wasted void space.
>   - Restructured all 3 payment methods (Telebirr, CBE Bank, and Safaricom M-Pesa) into an evenly balanced, single-row 3-column grid (`repeat(3, minmax(0, 1fr))`) on desktop and tablet viewports.
>   - Reduced provider logo size from `70px × 70px` to a compact, clean `40px × 40px` with `6px` border-radius.
>   - Scaled down card padding to `10px 12px` and refined typography (`strong` at `0.88rem`, subtitle `span` at `0.74rem`), cutting overall card height from ~100px to ~60px and overall provider section height by over 70%.
> - **Tighter Vertical Rhythm & Eliminated Gap Inflation (`.withdraw-panel`, `.withdraw-fields`)**:
>   - Streamlined panel grid gap from `18px` to `14px`, removed default paragraph margins on `.wallet-help` (`margin: 0`), and reset `.withdraw-payment-grid` margins to zero.
>   - Grouped amount and destination identifier inputs into `.withdraw-fields` with zeroed top label margins and compact `38px` input height.
>   - Positioned the "Request withdrawal" action button with `justify-self: start`, `38px` height, and `0 20px` padding for clean alignment.
> - **Mobile Compaction & Theme Parity**:
>   - Added `.withdraw-payment-grid` and `.withdraw-fields` to the `@media (max-width: 640px)` mobile ruleset (`grid-template-columns: 1fr !important`), guaranteeing seamless 1-column mobile stacking without horizontal overflow.
>   - 100% theme parity preserved: all dimensions, paddings, and layout rules remain theme-invariant in base CSS, while colors and borders dynamically adapt through theme variables in both light and dark modes.

> **Platform-Wide Alert & Warning Design System Overhaul (2026-11-09):**
> - **Unified Alert Architecture (`@/components/base-ui/alert`, `@/components/base-ui/avatar`, `@/components/ui/alert`, `@/components/ui/avatar`)**:
>   - Standardized all alert, notification, warning, and error callout components across the Yekis platform to adopt the high-contrast squared avatar icon badge pattern (`<Alert className="flex items-center gap-3"><Avatar className="rounded-md shrink-0"><AvatarFallback className="... rounded-md text-white"><Icon className="size-4" /></AvatarFallback></Avatar><AlertTitle>...</AlertTitle></Alert>`).
>   - Updated `apps/frontend/src/components/ui/avatar.tsx` to support `after:rounded-[inherit]` and `rounded-[inherit]` fallback, ensuring squared `rounded-md` avatars maintain crisp, theme-accurate border rings and background fills without clipping.
>   - Enhanced `apps/frontend/src/components/ui/alert.tsx` with clean flex alignment, subtle cards, border styling, semantic variants (`default`, `destructive`, `warning`, `success`, `info`), `<AlertContent>`, and `<UnifiedAlert>` helper component.
>   - Established `@/components/base-ui/alert` and `@/components/base-ui/avatar` aliases with full re-export parity, along with a reference implementation in `apps/frontend/src/components/base-ui/alert-example.tsx`.
> - **Platform-Wide Implementation Across Workspaces & Dashboards**:
>   - **Operations Console (`apps/frontend/src/pages/ops/components/ui.tsx`, `Profile.tsx`, `DisputeQueue.tsx`)**: Upgraded `Banner` and `ErrorBox` primitives to use the bold avatar icon badge with tone-based color coding (`b-red`, `b-amber`, `b-green`, `b-blue`). Upgraded missing deliverable warnings in `DisputeQueue.tsx` with `TbFileAlert` and operator audit log banners in `Profile.tsx`.
>   - **Browser Wallet (`apps/frontend/src/BrowserWallet.tsx`)**: Replaced raw inline error boxes with `Alert` using `TbFileAlert` on the automated checkout fallback banner, and updated withdrawal and top-up status messages with avatar badges.
>   - **Workflow & Contracts Workspace (`apps/frontend/src/WorkflowWorkspace.tsx`)**: Transformed all success messages and error alerts across Jobs, Proposals, Contracts, Escrow Milestones, and Disputes into the unified `Alert` component with `TbAlertTriangle` and `Check` avatar badges.
>   - **Chat Workspace (`apps/frontend/src/ChatWorkspace.tsx`)**: Upgraded the anti-circumvention platform safety notices with `ShieldAlert` avatar badge and error callouts with `TbFileAlert`.
>   - **Onboarding Verification (`apps/frontend/src/OnboardingVerification.tsx`)**: Replaced plain status paragraphs with the unified `Alert` component for SMS status updates (`Info`) and verification failures (`TbFileAlert`).
> - **Theme Parity & Design Rules Compliance**:
>   - 100% compliant with `.agents/AGENTS.md` and `docs/rule.md`: strictly avoids low-opacity background pills, guarantees theme-invariant layout geometry, and uses bold, solid, high-contrast avatar badge backgrounds (`bg-destructive`, `bg-amber-600`, `bg-emerald-600`, `bg-sky-600`) with white icons.
> - **Verification**:
>   - `pnpm --filter frontend build` (`tsc -b && vite build`) passed with zero errors.
>   - `node scripts/check-doc-parity.mjs` passed with 100% alignment.

> **Comprehensive Engineering, UI/UX, Theming, Responsiveness & Operational Ruleset (2026-11-09):**
> - Formalized strict system-wide development, design, and operational rules in `docs/rule.md`, `RULE.md`, and `.agents/AGENTS.md`.
> - Enforces mandatory prerequisite reading before modifying any code or view, zero-emoji policy, bold-text-only status styling without low-opacity pills or borders, theme-conditional CSS parity, header-only theme toggle, 44x44px touch targets, mobile compaction (2-per-row stats & tiles at <=640px), universal reachability, formal document layout specifications, async route error handling, MAX-based sequence numbering, and HMAC-SHA256 Telegram verification.

> **Receipt & Transaction Detail Sections Excel Spreadsheet Overhaul & Unified Layout (2026-11-09):**
> - **Unified Single Wide Metadata Box (`.excel-meta-wide-box`)**:
>   - Unified the previously split two-box metadata section into a single, seamless, wide bordered box spanning the full width of the Excel sheet.
>   - Left side (`.excel-meta-wide-left`): Recipient Party ("To:"), verified talent UCID/location, Role ("Client" / "Contractor"), and TIN.
>   - Right side (`.excel-meta-wide-right`): Date (Gregorian and Ethiopian calendar), Invoice/Serial #, Customer ID, and Fiscal Status (`.excel-status-bold`).
>   - Divided internally by a clean border line with responsive single-column stacking on mobile devices (`@media (max-width: 768px)`).
> - **Removed Detached Floating Toolbar & Integrated In-Card Actions**:
>   - Eliminated the awkward external floating toolbar card (`.excel-toolbar`) above the receipt that had caused visual detachment and large whitespace voids.
>   - Replaced it with an integrated in-sheet top bar (`.excel-sheet-top-bar`) inside `.excel-sheet-card` featuring document status/serial badges and neatly aligned action buttons (`Copy Ref / ID`, `Print / Save PDF`, and `Close [X]`) marked `.no-print`.
>   - Suppressed perspective switching tabs and tax simulation toggles (`interactiveControls={false}`) for settled wallet records in `BrowserWallet.tsx`, while preserving compact controls for fee simulation on `FeesPage.tsx`.
> - **Excel Spreadsheet Design System (`index.css`, `FiscalDocumentModal.tsx`, `BrowserWallet.tsx`)**:
>   - Re-architected both the printable Receipt view (`FiscalDocumentModal.tsx` / `FiscalDocumentSheet`) and the Transaction Movement Details modal (`BrowserWallet.tsx`) to match the user's Excel invoice template.
>   - **Spreadsheet Canvas & Layout (`.excel-sheet-*`)**: Crisp cell borders, high-contrast tabular typography (`font-variant-numeric: tabular-nums; font-family: var(--font-mono)`), dual-mode theme parity, and `@media print` white-paper styles.
>   - **Top Header**: High-visibility uppercase `INVOICE` / `PAYOUT RECEIPT` title with bilingual Amharic subtitle, paired with the `Yekis Technologies PLC` corporate lockup, tagline ("Custodial Escrow & Digital Work Marketplace · አዲስ አበባ፣ ኢትዮጵያ"), and ERCA Platform TIN/VAT metadata.
>   - **7-Column Metadata Band**: Exact spreadsheet header band displaying `Party / Agent | Job / Contract | Payment Rail | Terms | Delivery Date | Payment Terms | Status`.
>   - **Line Items Table**: Full spreadsheet grid with `Qty | Item # | Description | Custom column | Unit price | Discount | Line total` supporting principal milestone release/deposit, platform fees, statutory 15% VAT, and ERCA withholding.
>   - **Totals Box**: Right-aligned stacked calculations (`Total Discount`, `Subtotal`, `Sales tax`, `Total`) with classic Excel double-underline grand total border.
>   - **Sign-off Footer**: "Thank you for your business! · ስለመረጡን እናመሰግናለን!" with digital audit verification hash and verification link.
>   - **Strict Rule Compliance**: Enforced bold text with bold color for all status indicators (`.excel-status-bold`), eliminating all low-opacity pill designs. Guaranteed 100% theme-invariant layout geometry with colors and borders driven by root theme variables.
> - **Verification**:
>   - `npm --prefix apps/frontend run build` passed with zero errors (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passed with 100% alignment.

> **Contracts and Escrow Responsive & Accessibility Overhaul for Tablets & Mobile (2026-11-09):**
> - **Comprehensive Mobile & Tablet Ergonomics (`WorkflowWorkspace.tsx`, `shadcn-dashboard.css`)**:
>   - Optimized the Contracts and Escrow Center views for smooth touch accessibility across small mobile devices (320px–480px), large phones (640px), and tablets (iPad portrait 768px, iPad Air 820px, iPad Pro 834px).
>   - Replaced fixed flex-basis on `.sh-filter-card-actions` with dynamic fluid layout (`flex: 0 1 auto; min-width: 0; height: auto`), eliminating vertical height inflation when stacked.
>   - Enforced smooth momentum horizontal swipe on tab filters (`-webkit-overflow-scrolling: touch; scrollbar-width: none; overscroll-behavior-x: contain`) with non-squishing buttons (`flex-shrink: 0; white-space: nowrap`).
>   - Calibrated tablet breakpoint (`@media (max-width: 960px)`) to convert KPI stats to an even 2x2 grid, stack filter card controls neatly with 10px spacing, and provide comfortable touch-friendly search inputs (`height: 42px`) with enlarged tap targets on clear buttons.
>   - Configured responsive card headers and action buttons on mobile (`@media (max-width: 640px)` and `@media (max-width: 480px)`): action buttons stretch to 50% or 100% width with 44px min-height, signature tags wrap neatly, and milestone rows stack without horizontal viewport overflow.
> - **Verification**:
>   - Automated headless Chrome multi-device matrix validation across 375px (iPhone SE), 768px (iPad portrait), 820px (iPad Air), and 1280px (Desktop) confirmed zero unwanted blank gaps, natural wrapping, and 100% touch accessibility.
>   - Frontend build (`npm run build --prefix apps/frontend`) passed cleanly.

> **Contracts and Escrow Filter Toolbar Layout Restoration (2026-11-09):**
> - **Visual Defect Resolution (`WorkflowWorkspace.tsx`, `shadcn-dashboard.css`)**:
>   - Eliminated the excessive vertical blank gap (~280px tall) between the filter segmented control tabs and the search input in both the **Contracts** page and the **Escrow Center** page.
>   - Root cause: `.sh-card` defines `display: flex; flex-direction: column; gap: 14px;`. The filter container passed inline `display: "flex"` without specifying `flexDirection: "row"`, causing the search input wrapper with `flex: "1 1 280px"` to treat `280px` as vertical height along the flex-column main axis while `justify-content: space-between` pushed the controls to opposite vertical ends.
>   - Solution: Introduced the dedicated `.sh-card.sh-filter-card` and `.sh-filter-card-actions` CSS classes. Set `flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; flex-wrap: wrap; min-height: 0; height: auto;`.
>   - Implemented responsive mobile stacking under 768px (`flex-direction: column; align-items: stretch; gap: 10px; width: 100%`) ensuring natural wrapping and 100% theme-invariant layout geometry.
> - **Verification**:
>   - Headless Chrome layout validation confirmed natural compact height (~48px) with tabs left-aligned and search right-aligned.
>   - Frontend build (`npm run build --prefix apps/frontend`) passed with 0 errors.

> **Documentation ↔ Codebase Alignment Pass (2026-11-09):**
> - **What changed:** every documented count, constant, queue, port, route, and enum was re-verified against the running codebase and against the three governing source documents (*Master Engineering & Product Roadmap (Revised)*, *(NEW) Development & Engineering Playbook*, *Master Design, Legal & Compliance Document (Draft 1)*). The documents are the intent baseline; the code is the truth for implementation status. Divergences are recorded explicitly rather than silently reconciled.
> - **Corrected figures:**
>   - Frontend i18n **569 keys** per language (40 nested objects), exact 4-language parity - previously documented as 314, and as 625 before the onboarding-guide removal.
>   - Operations Console v2 **23 page components** (23 page IDs) plus 6 shared primitives — previously documented as 19 pages.
>   - **9** BullMQ queues: `auto-release`, `gig-auto-release`, `review-reveal`, `featured-refresh`, `payment-reconcile`, `kyc-refresh`, `notifications`, `tms-scan`, `withholding-remittance` — three were missing from the architecture table.
>   - Vite dev server on **port 3000** (`vite.config.ts`), `vite preview` on 4173.
>   - Platform fee **7% from the freelancer, 0% from the client**; withholding **0% at launch** (`TIN_FEATURE_ENABLED=false`), with 3% / 30% configured above 10,000 ETB. Auto-release **7 days**. VAT threshold **450,000 ETB**. JWT access **1h** / refresh **30d**. Chat attachment cap **15 MB**.
>   - **Telebirr is the only live payment rail.** CBE and M-Pesa clients are throwing stubs; Chapa is fully removed from the application layer (only an inert PostgreSQL enum value remains).
>   - **CI exists** and runs on every pull request (doc-parity, secret scan, type-check, route-audit gate, backend tests, fresh-db check, frontend build). `deploy.yml` is a **placeholder**. There are **zero frontend test files and no frontend test runner**.
> - **Walkthrough-level corrections:** dispute-resolution preview now shows the 7% general fee (was documented as 5%); the 7-day cooling-off step is marked as **not available in practice** because `createContractFromProposal()` never sets `Contract.cancellableUntil`; the fee sections now describe the unified 7%/0% rule.
> - ** Walkthrough correction — the escrow step is the same on both funding paths.** Funding a milestone from the platform wallet (`POST /api/v1/escrow/fund-from-wallet`) and funding it through Telebirr (`POST /api/v1/escrow/fund`) both end in `ESCROW_HELD`. The wallet is only the **source** of the money. The submit → review → accept/dispute sequence below applies identically to both: the freelancer submits the delivery, the client gets a 24-hour warning, the 7-day auto-release timer runs, and either party can raise a dispute. The freelancer is credited only on client acceptance, on auto-release, or on a staff dispute resolution — never at funding time. Tracked as `ESC-003`; see `docs/ARCHITECTURE.md` → *Escrow*.
> - **New references:** `docs/ROADMAP_ALIGNMENT.md`, `docs/DOCUMENT_UNIFICATION_2026-11-09.md`, rewritten `docs/COMPLIANCE_BLOCKERS.md`. `docs/DOCUMENT_PROJECT_ALIGNMENT_REPORT.md` was regenerated against the 2026-11-09 scan and then removed on 2026-11-12, its content consolidated into the two documents above.

> **Direct Chat Credential Lookup & Contract Page Direct Chat Action (2026-11-09):**
> - **Recipient lookup narrowed to a user id (correction, 2026-12-09)**:
>   - `createDirectConversation` in `apps/backend/src/modules/chat/chat.service.ts` originally resolved a recipient across user IDs (`id`), email addresses (`email`, case-insensitive), phone numbers (`phone`, normalized to `09...` / `251...` / `+251...`), and unique customer IDs (`ucid`). Those three extra forms let any signed-in member ask which addresses and numbers have accounts, so the 2026-12-09 security test narrowed the route to **`recipientId` only**; the chat UI labels the field "User ID".
>   - Self-chat attempts and synthetic guest contacts are still rejected, and the `ChatConversation` returned still carries the `otherParticipant` profile and pushes real-time socket events via `sendToUser`.
> - **Direct Chat Action on Contract Cards (`WorkflowWorkspace.tsx`, `FullPlatformApp.tsx`)**:
>   - Added a dedicated direct chat button ("Chat with Freelancer" / "Chat with Client") with `MessageSquare` icon to executed and active contract cards.
>   - Clicking the button automatically establishes or retrieves the direct conversation between the contract's client and freelancer with subject context (`Contract: <Job Title>`), sets `initialConversationId`, and navigates directly to the `chat` view.
>   - `ChatWorkspace.tsx` automatically selects and opens the target contract thread on mount and on view transitions.
>   - Contracts API (`GET /api/v1/contracts` and `GET /api/v1/contracts/:id`) updated to include bilateral client and freelancer user profiles (`id`, `email`, `firstName`, `lastName`, `displayName`, `avatarUrl`).
> - **Verification**:
>   - Backend type-check (`npm --prefix apps/backend run type-check`) passed with 0 errors.
>   - Frontend build (`pnpm --filter frontend build`) passed with 0 errors.
>   - Recipient lookup verified against a live database at the time (email, phone and UCID forms); that path has since been removed, see the correction above.
>   - `node scripts/check-doc-parity.mjs` passed with 100% parity.

> **Platform-Wide 7% Only General Fee Rule (2026-11-09):**
> - **Updated 2026-12-25:** superseded by the unified 7.5% all-in fee — 7% platform commission + 0.5% payment/disbursement provider fee; freelancer nets 92.5%. The 7% / 93% figures below are the original decision's wording.
> - **Unified Fee Policy & Breakdown**:
>   - Established a flat 7% general platform fee across the platform (`PLATFORM_FEE_RATE_CLIENT = 0`, `PLATFORM_FEE_RATE_FREELANCER = 0.07`).
>   - In `EscrowFeeBreakdown` (`ui.tsx`), updated default fee rate to 7% and removed the withholding tax line. Proposals display Gross Amount, Yekis Fee (7%), and Estimated Net Payout (93% take-home).
>   - In `FeesPage.tsx`, updated the live ETB calculator, comparisons, and manifesto to reflect the 7% platform fee / 93% freelancer take-home.
>   - In `i18n.ts`, synchronized copy across all 4 languages (`en`, `am`, `om`, `ti`) to reference the transparent 7% general fee with zero withholding deductions for launch.
> - **Verification**:
>   - `npm --prefix apps/backend run type-check`: 0 errors.
>   - `pnpm --filter frontend exec tsc -b`: 0 errors.
>   - `pnpm run check:doc-parity`: 100% parity across all models, modules, routes, and topics.

> **Hero Section Layout Restoration with Interactive Purple Proximity Pop (2026-11-09):**
> - **Layout & Typography Restoration**:
>   - Restored the hero section container (.v2-hero-inner) to its clean, centered layout (max-width: 1120px; padding: 3rem 6% 4.5rem; margin: 0 auto).
>   - Restored headline scale (.v2-hero-title) to its balanced proportions (font-size: clamp(2.6rem, 7.6vw, 7.1rem); line-height: 1.1; letter-spacing: 0.005em).
>   - Restored subheadline (.v2-hero-sub) to max-width: 680px; font-size: clamp(1.05rem, 1.45vw, 1.25rem); line-height: 1.65.
>   - Restored hero actions (.v2-hero-actions) to gap: 14px; margin-top: 30px.
> - **Proximity Pop Interactive Text Animation**:
>   - Kept the requested interactive proximity pop animation active in ProximityPopTitle.tsx, LandingPageV2.tsx (SpringTitle), and LandingPage.tsx.
>   - Tuned interaction radius back to default (radius = 110px) to match the restored typography scale.
>   - Preserved purple hover glow (--v2-pop: #a78bfa; --v2-pop-glow: rgba(167, 139, 250, 0.55)) and theme rest colors.
> - **Verification**:
>   - pnpm --filter frontend build passes cleanly (tsc -b && vite build in 3.17s).
>   - node scripts/check-doc-parity.mjs passes with 100% alignment.

> **Hero Section Interactive Slogan Proximity Pop Text Animation (2026-11-09):**
> - **`ProximityPopTitle.tsx` & `LandingPageV2.tsx` (`SpringTitle`) / `LandingPage.tsx`**:
>   - Implemented an interactive cursor-proximity pop animation for the hero section slogan/title replacing previous static hover effects.
>   - As the pointer moves across the hero section stage, letters within an interactive radius (`RADIUS = 110px`) smoothly lift (`LIFT = 0.22em`), scale up (`GROW = 0.35`), turn vibrant purple (`#a78bfa` / `rgb(167, 139, 250)`), and emit a glowing text shadow (`rgba(167, 139, 250, 0.55)`).
>   - Employs smoothstep falloff (`target = t * t * (3 - 2 * t)`) and smooth LERP interpolation (`LERP = 0.16`) for fluid, organic trailing motion that follows the cursor.
>   - Untransformed letter center caching with `getOffsetRelativeTo(letter, head)` guarantees popping transforms never feed back into position measurements.
>   - Theme-aware resting color detection (`rgb(244, 244, 245)` in dark theme, `rgb(15, 23, 42)` in light theme) smoothly interpolating to purple on hover, resetting inline styles when at rest to preserve pure CSS theme fidelity.
>   - Performance-optimized RAF loop: sleeps when idle and awakens immediately upon pointer motion, preventing background CPU overhead.
>   - Full accessibility & reduced-motion support (`aria-label` with `aria-hidden="true"` letter spans, and `prefers-reduced-motion: reduce` transform override).
> - **CSS & Theme Parity (`landing-v2.css`, `marketing.css`)**:
>   - Updated `--v2-pop` to `#a78bfa` and `--v2-pop-glow` to `rgba(167, 139, 250, 0.55)` (dark) and `rgba(167, 139, 250, 0.45)` (light).
>   - Configured `.v2-hero-title` with `position: relative` and removed all-letter CSS `:hover` triggers.
>   - Strictly adheres to theme parity rules: all layout/shape properties remain 100% theme-invariant in base un-themed rules.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **Holding TIN Requirement & Tax Withholding for MVP Launch (2026-11-09):**
> - **Configuration & Scope**:
>   - Introduced `TIN_FEATURE_ENABLED` in `apps/backend/src/config/env.ts` (default `false`).
>   - Bypassed withholding tax (`withholdingTax = 0`) in `apps/backend/src/modules/escrow/fees.ts` when flag is disabled, preventing 30% penalties on unverified TINs for launch.
>   - Gated `/api/v1/escrow/wallet/withdraw` behind `requireKycVerified(env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1")`, enabling Tier 1 (National ID / Fayda) verified freelancers to withdraw funds directly.
>   - Relaxed `UpgradeToTier2Input` in `packages/schemas/src/index.ts` and `apps/backend/src/schemas.ts` to make `tin` and `businessRegNumber` optional.
> - **Contracts & Frontend Notices**:
>   - Service agreement Clause 6 (`serviceAgreement.template.ts`) dynamically clarifies independent contractor tax responsibility.
>   - `BrowserVerification.tsx` and `BrowserWallet.tsx`: Completely eliminated meta-announcements ("MVP Launch Notice") and hidden the deferred Tier 2/TIN card entirely. Verified status (Fayda / National ID) cleanly unlocks withdrawals, bidding, and contracts directly.
>   - `i18n.ts`: Updated 4-language locales (`en`, `am`, `om`, `ti`) to reflect that Fayda verification unlocks bidding, contracts, and wallet withdrawals, without confusing onboarding references to TIN withholding taxes.
> - **Verification**:
>   - `npm --prefix apps/backend run type-check` passes with 0 errors.
>   - `pnpm run check:doc-parity` passes with 100% parity across all models, modules, routes, and topics.

> **"Make ideas visible." — Moved Under Hero (2026-12-03):**
> - **`LandingPageV2.tsx` & `HandWrittenTitle.tsx`**:
>   - **Section Reordering**: Moved `FeesSection` (`HandWrittenTitle`) immediately under `HeroSection` (above `EscrowSection`) with `0px 0px` viewport rootMargin (`threshold: 0.15`) so it sits directly below the opening Hero and activates only once scrolled into view, using an `aria-labelledby` container instead of a nested `<section>` landmark.

> **"Make ideas visible." — Design Overhaul & Minimized Replay Delay (2026-11-09):**
> - **`HandWrittenTitle.tsx` & `HandWrittenTitle.css`**:
>   - **Architectural Hierarchy Update (Pill Above Circle)**: Positioned the kicker pill (`.yk-hw-pill`) directly above the stage container (`.yk-hw-stage`), ensuring the hand-drawn circle SVG frames only the headline and subtitle. Enforced `.agents/AGENTS.md` rules with high-contrast, bold solid styling (`#22c55e` dark, `#16a34a` light, no low-opacity backgrounds).
>   - **Compact Editorial Stage Dimensions**: Scaled the stage to a compact height (`380px` on desktop, `340px` on tablet, `310px` on mobile; section padding `56px 24px 48px` desktop, `40px 16px 36px` mobile) with content width `min(640px, 82%)`. Added specificity scoping under `.yk-v2` so it never collides with the 440vh escrow scroll stage.
>   - **Typography & Font Integration**: Integrated Google Fonts `Plus Jakarta Sans` (weights 700/800) into `index.html` and `index.css`. Set headline `font-family: "Plus Jakarta Sans", "DM Sans", system-ui, sans-serif; font-weight: 800; font-size: clamp(2.6rem, 7vw, 4.9rem); line-height: 1; letter-spacing: -0.045em;`. Subtitle refined to `max-width: 520px; font-size: clamp(0.95rem, 1.7vw, 1.1rem); line-height: 1.65;`.
>   - **Minimized Replay Delay Loop**: Replaced the prolonged 6.5s loop (which previously spent 2.52s in idle hold and >3.4s before redrawing) with a crisp, fluid 2.4s cycle. The circle draws in ~1.5s via `cubic-bezier(0.43, 0.13, 0.23, 0.96)`, pauses for a brief ~0.53s hold so the completed ring registers, cleanly fades in ~0.24s, and immediately redraws. Reduced the replay delay by ~77%.
>   - **Interactive Click-to-Replay**: Added a click trigger to the section to instantly replay the animation sequence on demand.
>   - **Strict Theme Parity**: Base geometry is 100% theme-invariant across light and dark themes. Theme overrides strictly modify only colors, backgrounds, borders, and box shadows.
> - **Verification**:
>   - `npm run build --prefix apps/frontend` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **"Make ideas visible." — Full-Viewport Editorial Alignment, Bold Eyebrow & Continuous Auto-Play (2026-11-08):**
> - **`HandWrittenTitle.tsx` & `HandWrittenTitle.css`**:
>   - **Layout & Space Usage Alignment**: Upgraded `.yk-hw` to full-viewport dimensions (`min-height: 100vh; min-height: 100svh;`) with generous, balanced vertical spacing (`padding: clamp(64px, 10vh, 120px) 6%`) and max-width alignment (`1240px`), seamlessly matching the spatial rhythm and column boundaries of the full-screen escrow stage section above it.
>   - **Bold & Bigger "Yekis Jobs" Eyebrow**: Transformed the eyebrow kicker into a bold, high-contrast, prominent badge (`font-size: clamp(14px, 1.35vw, 17px); font-weight: 800; letter-spacing: 0.14em; padding: 11px 26px; border-radius: 999px;`) featuring a live emerald indicator dot (`.yk-hw-eyebrow-dot`). Strictly adheres to `.agents/AGENTS.md` by replacing low-opacity background pills with solid, vibrant color fills (`#16a34a` light with white text; `#22c55e` dark with dark-green text).
>   - **Typography Harmonization**: Switched the headline font from serif (`Georgia / Times New Roman`) to `var(--v2-font-head, "Hanken Grotesk", sans-serif)` with `font-weight: 800; letter-spacing: -0.04em; line-height: 1.04; font-size: clamp(3.4rem, 7.8vw, 6.8rem)`, harmonizing with the bold modern typography of the adjacent sections. Subtitle refined with `font-size: clamp(1.1rem, 1.45vw, 1.28rem)` and `max-width: 680px`.
>   - **Removed Replay Button & Instant Continuous Auto-Play**: Completely removed the manual "Replay animation" button and its unused state/styles. Configured the hand-drawn SVG loop (`<motion.path>`) to automatically and infinitely auto-play (`repeat: Infinity, repeatType: "loop", repeatDelay: 0.12s`), re-drawing seamlessly around "Make ideas visible." the moment each cycle finishes.
>   - **Accessibility & Strict Theme Parity**: Honored `prefers-reduced-motion` with static stroke presentation. Strict theme parity enforced: layout geometry and dimensions are 100% theme-invariant, with theme selectors modifying only colors, backgrounds, and box-shadows.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **Hero Section Streamlining — Pure Editorial Headline, Subtitle & Action Buttons (2026-11-08):**
> - **`LandingPageV2.tsx` (`HeroSection`) & `landing-v2.css`**:
>   - Refined the Hero section to maintain a clean, distraction-free aesthetic with generous breathing room.
>   - Removed the eyebrow pill badge (`"The Right Talent, Right Now" / "Fayda KYC"`), the milestone preview ticket card, and the bottom trust proof rail per user request.
>   - Retained the interactive spring letter headline (`SpringTitle`), the grounded value-proposition subtitle (`t.marketing.hero.subheadline`), and the high-visibility action buttons (`Post a Job` and `Milestone escrow`).
>   - Cleaned up obsolete CSS selectors and theme-conditional overrides in `landing-v2.css`.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **"Make ideas visible." — Open Canvas Editorial Redesign & Spacing Polish (2026-11-08):**
> - **`HandWrittenTitle.tsx` & `HandWrittenTitle.css`**:
>   - Completely removed the heavy card enclosure (`.yk-hw-card`), borders, background gradients, drop-shadows, and textured grain rectangle (`.yk-hw-grain`).
>   - Transformed the section into an open, seamless editorial canvas that sits organically between the 440vh Escrow stage and the Categories deck.
>   - **Spacious & Well-Placed Layout**: Generous vertical padding (`padding: clamp(96px, 14vh, 160px) 6%`), centered content container (`width: min(880px, 92%)`), and perfectly proportioned vertical rhythm across the kicker pill, title, subtitle, and replay trigger.
>   - **Hand-Drawn Circle Animation**: Positioned `.yk-hw-line` centrally over the title (`top: 50%; left: 50%; transform: translate(-50%, -50%)`) so the animated SVG loop draws organically around "Make ideas visible." without card clipping or border constraints.
>   - **Theme Parity Strictness**: Base layout dimensions and geometry are 100% theme-invariant. Dark and light themes seamlessly align backgrounds with surrounding sections (`#060907` dark / `#f8fafc` light) and only recolor text inks, ambient radial glows, and pill borders.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **Removal of Platform Metrics / Stat Cards Section (2026-11-08):**
> - **`LandingPageV2.tsx`**:
>   - Removed the skewed cascade metric stat cards section (`StatsSection` / `.v2-stats` / `Jobs Completed`, `Verified Freelancers`, `Secured in Escrow`, `Avg. Payout Time`) to create a direct, uncluttered narrative flow from the Hero section directly into the interactive "Pay for results, not promises" escrow stage.
>   - Cleaned up unused component code (`CountUp`, `useInView`, and icons `Users`, `Zap`).
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **"Pay for Results, Not Promises" — Scroll-Driven Sticky Stage Upgrade (2026-11-08):**
> - **`LandingPageV2.tsx` (`EscrowSection` & `EscrowSvgDefs`)**:
>   - Rebuilt the escrow mechanism section (`#how-it-works`) with the scroll-driven sticky full-screen stage design (`height: 440vh` with `position: sticky; top: 0; height: 100vh`).
>   - **4 Transparent Milestones**: Fund (01), Work (02), Approve (03), Protected (04) mapped dynamically from `t.marketing.escrow` with multi-language i18n support.
>   - **Left Column**: Features massive outline background number ghosts ("01"-"04") and vertical line-mask text unrolls with custom step accent dot glow (`--wc`). Left topic words update immediately on step threshold.
>   - **Right Column (Card-Free Design)**: Scoped cleanly with `.stage-panel` without artificial card containers, borders, or box-shadows. Features clay-style 3D vector icons (`#yk-i-wallet`, `#yk-i-folder`, `#yk-i-bolt`, `#yk-i-shield`) with hovering float animations (`@keyframes yk-stage-float`), radial color wash backings (`--i2`), and staged rows with progressive delays (`--d: .5s / .6s / .7s`). Details panel follows the topic with intentional micro-delay (`0.28s`).
>   - **Ambient Crossfades**: Background glow layers (`.glow.g1` through `g4`) crossfade smoothly (`transition: opacity 1.1s ease`) per active step.
>   - **Performance**: Zero per-frame React re-render overhead; rAF loop directly updates `data-pos` ("active" | "past" | "future") and class toggles on DOM nodes. Includes iframe auto-play mode (`?card`) and accessible `prefers-reduced-motion` flow.
> - **`landing-v2.css` (`.stage*`, `.col-*`, `.word`, `.ghost`, `.stage-panel`, `.panel`, `.hero*`, `.rows`)**:
>   - Clean replacement of legacy `.esc-*` classes with modern stage layout rules.
>   - Scoped `.stage-panel` and reset `.panel` rules (`background: transparent; border: none; box-shadow: none; padding: 0`) to prevent collisions with global `.panel` styles in `index.css`.
>   - Strict theme-parity compliance: dimensions, fonts, grid offsets, and transitions defined once; `:root[data-theme="dark"]` and `:root[data-theme="light"]` only change background tints, text inks, and ghost strokes.
>   - Responsive design for `<= 960px` collapsing cleanly into mobile flow.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **"Find the Right Expertise" — Editorial Stack & Kinetic Outro Upgrade (2026-11-08):**
> - **`LandingPageV2.tsx` (`CategoriesSection`)**:
>   - Rebuilt with the pinned editorial card stack architecture (`Y_OFFSET = 5%`, `SCALE_STEP = 0.075`, segment progress calculation `segment = 1 / total`).
>   - Cards deal upward sequentially as the front card lifts (`yPercent -50 → -200`, `rotateX 0 → 35deg`), while cards waiting behind rise and scale into focus. Cards already dealt sit parked above (`yPercent -250`, `rotateX 35deg`).
>   - Preserves all Yekis category domains (Engineering, Design, Marketing, Content, Language, Data) via `t.marketing.categories` with kicker, title, background tones, and background image panels (`/stack/img-*.jpg`).
>   - Supports iframe / gallery auto-play mode via `?card` URL parameter with 7000ms loop and reveal/hold curve.
>   - Integrated pinned `.stk-chrome` header displaying `Yekis®` and `Stack · Scroll`.
>   - **Automatic Smooth Bring-in Motion**: As cards finish dealing (`p >= 0.96`), the rAF loop automatically brings the viewport to the "Let's Build" outro section with smooth motion (`outro.scrollIntoView({ behavior: "smooth", block: "start" })`), resetting seamlessly when scrolling back up (`p < 0.82`).
>   - **Kinetic Word Loading Animation**: Splits `outroTitle` into word spans with index variables (`--wi`, `--total`) and triggers staged 3D reveal (`translateY(118%) rotateX(-24deg)` to `translateY(0) rotateX(0)`), emerald text shimmer (`@keyframes stk-word-shimmer`), an ambient glow wash (`.stk-outro-ambient`), and an animated loading progress bar (`.stk-load-bar-fill` sweep) upon viewport activation.
> - **`landing-v2.css` (`.stk-*`)**:
>   - Cleaned up and updated to the new editorial card design (`width: 65%`, `height: 60%`, `padding: 2.4rem`, `border-radius: 1rem`, `box-shadow: 0 40px 80px -40px rgba(20, 16, 11, 0.55)`).
>   - Responsive styles for `<= 1000px` (`width: calc(100% - 3rem)`, `height: 74%`, column orientation) and `<= 768px`.
>   - Strict theme-parity compliance: base layout and dimensions defined once; theme overrides only set colors and backgrounds for both dark and light modes.
>   - Accessibility: `prefers-reduced-motion` cleanly renders a static responsive grid with animations disabled.
> - **Public Assets**:
>   - Added `/stack/` image assets (`img-1.jpg` through `img-6.jpg`) in `apps/frontend/public/stack/` to back each category card.
> - **Verification**:
>   - `pnpm --filter frontend build` passes with exit code 0 (`tsc -b && vite build`).
>   - `node scripts/check-doc-parity.mjs` passes with exit code 0.

> **`pnpm dev:tunnel` infrastructure created (2026-10-20):**
> - **Problem**: `pnpm dev:tunnel` failed with `Command "dev:tunnel" not found` because the root
>   `package.json` was missing the script and the supporting files were never created.
> - **Root causes**:
>   1. `package.json` only had `dev`, `build`, `lint`, `preview` — no `dev:tunnel`, `dev:backend`,
>      `dev:frontend`, or `tunnel:cloudflare` scripts.
>   2. `scripts/dev-with-tunnel.mjs` (the launcher) and `scripts/start-cloudflare-tunnel.ps1`
>      (the helper) did not exist, despite being documented in `CLOUDFLARE_TUNNEL_PLAYBOOK.md`.
>   3. `pnpm-workspace.yaml` was missing — pnpm was using the npm-style `workspaces` field in
>      `package.json`, which pnpm doesn't support, causing the recurring `[WARN]` and triggering
>      a full `node_modules` recreation on every invocation.
>   4. The `workspaces` array only listed `apps/frontend`; `apps/backend` was excluded from the
>      pnpm workspace graph.
>   5. The playbook referenced Vite port `5173` but the actual Vite config uses port `3000`.
> - **Fixes applied**:
>   - Created `pnpm-workspace.yaml` declaring both `apps/frontend` and `apps/backend`.
>   - Created `scripts/dev-with-tunnel.mjs`: starts cloudflared → captures `*.trycloudflare.com`
>     URL → injects it as `FRONTEND_URL` → boots backend (`tsx watch`) and frontend (`vite`)
>     concurrently. Handles graceful shutdown on `SIGINT`/`SIGTERM`.
>   - Created `scripts/start-cloudflare-tunnel.ps1`: standalone tunnel helper with multi-path
>     binary lookup and a clear install prompt if `cloudflared` is not found.
>   - Updated root `package.json`: removed `workspaces` field; switched existing scripts to
>     `pnpm --filter`; added `dev:frontend`, `dev:backend`, `dev:tunnel`, `tunnel:cloudflare`.
>   - Corrected all `5173` → `3000` port references in `CLOUDFLARE_TUNNEL_PLAYBOOK.md`.


> **Landing V2 FAQ section rebuilt from the "Earth & Cream" reference (2026-10-17):**
> - **`LandingPageV2.tsx`** — `FAQSection` is a direct port of the supplied HTML reference: the centred bordered card, the lens + `/` kbd filter, the serif `FAQ` wordmark with its pulsing dot, the self-drawing arc with an orbiting dot, the rounded-square chips, the `grid-template-rows` answer morph, the drifting leaves, the ambient blobs and the pointer parallax are all kept as authored. Only two things differ, both forced by the content: the real questions are grouped by the three existing `marketing.faq.*Title` categories, and their text comes from the translations.
>   - **Was**: a centred single column — eyebrow/headline/sub-copy band, a free-floating filter pill, then the questions in a `720px` column. Almost every visual property was an inline `style` object.
>   - **Structure**: `<section class="v2-faq">` is a `place-items: center` stage holding three layers in z-order — the blurred blobs (`z-index 0`), the falling leaves (`1`) and the card (`2`). The card is `min(1120px, 100%)`, `30px` radius, `1.5px` border, padding `clamp(36px,5vw,64px) clamp(28px,5vw,68px)`, columns `.92fr / 1.08fr`, gap `clamp(32px,5vw,72px)`, with the breathing radial `::before` wash.
>   - **Left column**: lens glyph, the filter (which widens to `360px` and picks up a glow on focus), the `clamp(64px, 8.5vw, 116px)` Georgia `FAQ` with a per-letter rise and the pulsing dot, the tagline, and the arc wrapper pinned to the column's right edge.
>   - **Right column**: a single `<ul>`. Rows stagger in from `translateX(26px)` on a `--i * 65ms + 450ms` delay; the first question auto-opens at `1150ms`; opening one closes the others; the open row gets the lime gradient wash and its chip fills and rotates `180deg`.
>   - **Behaviour** (`1150ms` open, `/` shortcut, filter) follows the reference script. Re-staggering on filter is done by re-keying the `<ul>`, which is the React equivalent of the reference's `li.style.animation = "none"; void offsetWidth; li.style.animation = ""`.
>   - **Two additions**: the fees answer links to the fees page (`FAQSection` now takes `onNavigate`), and opening a question fires `events.faqExpanded(question)` — the same call `FAQPage.tsx` makes. The landing section previously recorded nothing.
>   - **One bug fixed in the reference**: its arc uses `pathLength="1"` with `stroke-dasharray: 1` / `stroke-dashoffset: 1`, which collapses the dash to a fraction of a pixel and leaves the stroke invisible. The draw is driven by framer-motion's `pathLength` instead, which writes real dash values — the arc now actually draws.
> - **`landing-v2.css`** — new `.yk-v2 .v2-faq-*` block, all inline styles removed. Ten `v2-faq-*` keyframes: `card-in`, `breathe`, `rise`, `letter-up`, `pulse`, `orbit`, `item-in`, `float1/2`, `drift`, `sway`.
>   - **Theme parity**: every colour resolves from the existing `--v2-*` tokens and there are **no** theme-conditional rules in the block, so parity holds by construction. Verified byte-identical card geometry between themes in every state at 1440px and 390px.
>   - Responsive at `900px` (single column, arc hidden, filter no longer capped); a reduced-motion block kills all animations and hides the leaves.
> - **Verified**: `vite build` exits 0; `eslint src/LandingPageV2.tsx` reports only the pre-existing `set-state-in-effect` error in `CountUp` (untouched here). Screenshots in headless Chrome against the production build at 1440×1000 and 390×844 in both themes, for the closed / open / filtered / empty states. Note: a full `tsc -b` currently fails on `App.tsx` / `FullPlatformApp.tsx` with `'om' is not assignable to '"en" | "am"'` — that is the separate in-flight 4-language work, not this change.


> **Comprehensive Telegram Bot & Frontend Multilingual Parity (2026-10-17):**
> - **Capability**: Extended native 4-language support (`en`, `am`, `om`, `ti`) across both the Web Application and the Telegram Bot ecosystem with 100% key parity and culturally authentic translations.
> - **Bot Locale Expansion & Fixes (`apps/backend/src/modules/bot/locales/`)**:
>   - Discovered and corrected 81 missing bot locale keys previously causing raw string keys (e.g. `jobs_budget_under_10k`, `milestone_fund`, `dispute_category_*`, `notify_*`) to be displayed to users.
>   - Fixed severe machine-translation anomalies in Amharic (`am.json`):
>     - Corrected `"ተቀብሯል"` ("buried") to `"ተቀባይነት አግኝቷል"` ("accepted").
>     - Corrected `"የስራ ንቸሮች"` (corrupted typo) to `"ክፍት የሥራ ዕድሎች"` ("job opportunities").
>     - Corrected `"የእኔ ምክሮች"` ("my advices") to `"የእኔ ፕሮፖዛሎች"` ("my proposals").
>     - Corrected `"አስተሳሰቦች በመጠበቅ"` ("waiting for thoughts") to `"ፊርማ በመጠባበቅ ላይ"` ("awaiting signatures").
>     - Corrected `"ወርደት"` ("humiliation/disgrace") to `"ወረፋ"` ("queue") across staff KYC, top-up, and dispute queues.
>     - Corrected `"ማሳቀፍ"` ("hugging") to `"እርቅ እና ሽምግልና"` / `"የቀጥታ ድርድር"` ("mediation" / "negotiation").
>     - Corrected `"ይዝቱ"` ("threaten") to `"ዝጋ"` ("close").
>     - Fixed session expiration message from corrupted characters to `"ምንም እንቅስቃሴ ባለመኖሩ የቆይታ ጊዜዎ አልፏል። እባክዎ እንደገና ይጀምሩ።"`
>   - Added full Afaan Oromoo (`om.json`) and Tigrigna (`ti.json`) locale files to the bot, matching all 243 keys.
> - **Bot Engine & Notification Wiring**:
>   - Extended `types.ts` bot locale union to `"en" | "am" | "om" | "ti"`.
>   - Updated `i18n.middleware.ts` to synchronously load all 4 locales and exported `getBotTranslation()`.
>   - Connected `notifications.ts` push notifications (previously using an identity stub `(k) => k`) to real localized strings via `getBotTranslation()`.
>   - Upgraded inline keyboards (`language.ts`, `mainMenu.ts`) and callback handlers (`callbacks.ts`) to handle 4-language selection and persist preference to `User.languagePreference`.
> - **Frontend Branding & Preference Sync**:
>   - Fixed legacy brand name residue in `apps/frontend/src/i18n.ts`: updated `appName: "ሙያሎጂ (Yekis)"` in Amharic and Tigrigna to `"ዬኪስ (Yekis)"`.
>   - Synchronized user registration language with active UI language in `App.tsx` and `FullPlatformApp.tsx`, and synced user preference on login (`getMe()`).
> - **Verification**:
>   - All 314 frontend keys across 4 languages verified at 100% key parity.
>   - All 243 backend bot keys across 4 languages verified at 100% key parity.
>   - Both `frontend` and `backend` TypeScript builds compile cleanly (`tsc --noEmit` exits 0).
>   - Bot test suites (`tests/bot-updates.test.ts` and `tests/bot-deeplinks.test.ts`) pass cleanly.
>
> **Multilingual 4-Language System — Amharic, Oromiffa, Tigrigna, English (2026-10-14):**
> - **Capability**: Native, high-quality, culturally authentic multilingual support across English (`en`), Amharic (`am` / አማርኛ), Oromiffa (`om` / Afaan Oromoo), and Tigrigna (`ti` / ትግርኛ).
> - **Architecture**: Full typed dictionary (`apps/frontend/src/i18n.ts`) supporting `LanguageProvider`, `useI18n()` hook, `localStorage` persistence (`yekis-language`), and automatic `<html lang="...">` attribute binding.
> - **Theme-Invariant Language Selectors (`apps/frontend/src/components/LanguageSelector.tsx` / `LanguageSelector.css`)**:
>   - Dropdown variant (`variant="dropdown"`) for marketing header and workspace topbar with native language names, English subtitles, check indicators, and click-away dismissal.
>   - Segmented pill variant (`variant="segmented"`) for footers and compact contexts.
>   - Theme parity enforced: colors/shadows change between themes while width, height, padding, gap, display, and typography remain strictly theme-invariant.
> - **Coverage**:
>   - Landing Page V2 (Hero, Stats, 4-step Escrow, Transparent Fees, Category Deck, Testimonials Marquee, About, FAQ, Final CTA, and Footer V2).
>   - Marketing Subpages (FAQPage, FeesPage, AboutPage, CaseStudiesPage, CookieBanner, MobileCTA, NotFoundPage, ThankYouPage).
>   - Platform Workspace (FullPlatformApp auth header, workspace topbar, and translated navigation items).
> - **Offline Tracking Parity (`Yekis_translations.csv`)**: 7-column format (`key,page,section,english_text,amharic_translation,oromiffa_translation,tigrigna_translation`) with all 219 keys populated.
> - **Verification**: Frontend build (`tsc -b && vite build`) compiles cleanly in ~10s.

> **Bot Markdown Parse Error Fix (2026-10-04):**
> - **Root Cause**: All bot reply messages used parse_mode: "Markdown" (legacy) but were written with **double-asterisk bold** and backtick-code syntax, which belongs to MarkdownV2. Telegram's legacy Markdown parser cannot handle these tokens � it responded with 400: Can't find end of the entity starting at byte offset 265 on every /login and /start command.
> - **Symptom**: The code was minted to the DB successfully but the sendMessage call threw, the global ot.catch caught it and replied "Something went wrong. Please try again." � every single time.
> - **Fix**: Switched all hand-authored bot messages in commands.ts from parse_mode: "Markdown" to parse_mode: "HTML" using <b>, <code>, and <i> tags, which are unambiguous and safe. The /help command (which uses an i18n translation string) retains its own parse_mode.
> - **Frontend Fix**: Removed a nested <form> inside the Telegram sign-in modal (which itself is inside the main auth <form>). Replaced with <div> + onKeyDown handler to fix the React hydration error <form> cannot appear as a descendant of <form>.

> **Aggressive Notifications (2026-10-04):**
> - Wired proposal-received, proposal-accepted, proposal-rejected, contract-executed, and 
ew-message to the central 
otificationQueue.
> - Added proposal-received, proposal-accepted, and contract-executed to CRITICAL_NOTIFICATION_TYPES so they trigger SMS delivery in addition to Telegram, Email, and in-app alerts.
> **Customer Support Chat — Native, Verified End to End (2026-10-03):**
> - **Status**: support runs entirely on the platform's own engine. The Chatwoot third-party inbox built earlier today has been fully reverted (see CHANGELOG "Removed").
> - **The bug that made it feel broken**: the public widget created a ticket, then every read and follow-up returned `401`, because `POST /api/v1/chat/guest` is unauthenticated while `GET/POST /api/v1/chat/conversations/:id/messages` required a session. Staff replies were stored but never shown to the visitor.
> - **Guest scope (`modules/chat/guestSupportToken.ts`)**: `POST /api/v1/chat/guest` returns `accessToken`, a signed JWT with `typ: "guest_support"` and one `conversationId`. No refresh token, no role/staff claims, 12h TTL.
> - **Enforcement (`middleware/auth.ts` → `requireGuestChatAccess`)**: accepted on the messages and read routes, pinned to that single conversation; any other id returns `403 TOKEN_SCOPE_MISMATCH`. Sessions still work unchanged on the same routes.
> - **Realtime (`lib/socket.ts`)**: the handshake accepts guest tokens and forces `isStaff` off whatever the payload claims, so `chat:new_message` reaches the visitor.
> - **Widget (`components/LandingSupportChat.tsx`)**: stores the token, opens a dedicated `RealtimeSocketManager` (the singleton belongs to the logged-in session), re-reads the server thread so senders render on the correct side, and falls back to a 5s poll. `components/supportChatEvents.ts` lets the footer open it without a second instance.
> - **Entry points**: Settings "Chat with Support" opens the chat workspace; the footer "Contact Support" link opens the widget and falls back to `mailto:` when it is not mounted.
> - **Duplicate icon**: resolved — the landing page previously rendered both the native bubble and the Chatwoot bubble; only the native one remains.
> - **Verified live**: guest raised a ticket → read its own thread (`200`, previously `401`) → sent a follow-up (`201`) → an admin replied from the dashboard → the guest thread showed the reply → and the reply also arrived as a real-time `chat:new_message` push over the WebSocket. Scope test: the same token against a different conversation returns `403`.
> - **Tests**: `tests/guest-support-token.test.ts` (6 cases). Suite is green at 101/101.

> **Chatwoot Support Bridge — Backend Integration Completed (2026-10-03):**
> - **What the 2026-10-02 pass actually delivered**: the widget embed only. No Chatwoot API client, no webhook receiver, no shared state with the internal chat store, and no configured tokens — so no message ever reached an agent inbox. This entry records the bridge that completes it.
> - **Division of Labour**: Chatwoot backs **support tickets**. Peer-to-peer marketplace chat (client ↔ freelancer) stays on the internal WebSocket engine, which is the only thing that can carry participant chat, typing indicators, read receipts and attachments.
> - **Chatwoot Application API Client (`apps/backend/src/modules/chat/chatwoot.client.ts`)**:
>   - `findContact` / `upsertContact` — resolve a contact by our user id used as the Chatwoot `identifier`, falling back to email.
>   - `createConversation` — seeds the mirrored conversation with its opening message (`source_id`, `inbox_id`, `contact_id`).
>   - `createMessage` — pushes an outbound reply.
>   - `toggleConversationStatus` — opens/resolves the remote conversation.
>   - Auth via the `api_access_token` header against `/api/v1/accounts/:id/...`, with a 10s timeout per request and typed errors. Network/timeout failures are wrapped so the bridge can degrade uniformly.
>   - `isOutgoingChatwootMessage` normalises `message_type`, which the API returns as an integer in JSON but documents as a string enum.
> - **Bridge Orchestration (`apps/backend/src/modules/chat/chatwoot.service.ts`)**:
>   - `linkConversationToChatwoot` — idempotently creates and records the remote IDs (`Conversation.chatwootConversationId`, `chatwootContactId`, `chatwootInboxId`), flipping `channel` to `CHATWOOT`. Audited as `SUPPORT_CONVERSATION_LINKED_CHATWOOT`.
>   - `pushOutboundMessage` / `pushOutboundStatus` — called from `chat.service.ts`, fire-and-forget. A Chatwoot outage is logged and can never fail or delay an internal chat write.
>   - `handleInboundMessage` / `handleInboundStatusChanged` / `handleInboundConversationCreated` — ingest agent replies, resolve/reopen state, and adopt Chatwoot-originated conversations whose contact carries a Yekis id.
>   - Only **agent-authored, non-private** messages are ingested; incoming messages are skipped because we already hold them, and private notes never surface to users. Inbound replies are broadcast over the WebSocket, so they appear live in an open chat window.
> - **Signature-Verified Webhook Receiver (`apps/backend/src/modules/chat/chatwoot.webhooks.ts`)**:
>   - `POST /api/v1/webhooks/chatwoot`, mounted ahead of `express.json()` because Chatwoot signs the exact received bytes — re-serializing parsed JSON would break verification.
>   - Verifies `X-Chatwoot-Signature` (`sha256=` + HMAC-SHA256 of `{timestamp}.{raw_body}`) using `crypto.timingSafeEqual`, rejects non-numeric or >5-minute-old timestamps as replays, and fails closed when no secret is configured. Separate 600 req/min limiter.
>   - Always 2xx for understood-but-ignored events (otherwise Chatwoot redelivers forever); 5xx on a processing failure so the message is retried.
> - **Persistence & Idempotency**: migration `20261003120000_chatwoot_support_bridge` adds `Conversation.channel`, `chatwootConversationId` (unique), `chatwootContactId`, `chatwootInboxId`; `ChatMessage.origin`, `ChatMessage.externalId` (unique). Additive only — existing conversations stay `INTERNAL` and are never mirrored. NULLs are distinct in Postgres, so unlimited internal conversations coexist while each Chatwoot id maps to exactly one thread. Inbound dedupes on `externalId` because Chatwoot retries until it gets a 2xx.
> - **New Endpoints**: `POST /api/v1/chat/support` (open a ticket, mirrored immediately so an agent sees it before the first message) and `GET /api/v1/chat/support/chatwoot-health` (staff-only status). `GET /api/v1/chat/support/chatwoot-identity` now also returns `configured` so a null hash is never mistaken for "verified".
> - **Configuration Is All-or-Nothing**: `CHATWOOT_BASE_URL` enables the bridge; the backend refuses to boot unless `CHATWOOT_API_ACCESS_TOKEN`, `CHATWOOT_ACCOUNT_ID`, `CHATWOOT_INBOX_ID`, `CHATWOOT_WEBHOOK_SECRET` and `CHATWOOT_INBOX_HMAC_KEY` are all set, because a half-configured bridge silently drops support replies. Unset entirely → fully inert. Blank env values are treated as absent so a `.env` copied from `.env.example` still boots.
> - **Security Fix — WebSocket IDOR**: `lib/socket.ts` granted client-requested subscriptions with no authorization check, so any authenticated user could subscribe to `conversation:<any-id>` and receive another user's messages, typing state and read receipts live. `subscribe`/`typing`/`read` are now authorized against conversation membership, only the `conversation:*` family is subscribable, private channels are never client-requestable, positive results are memoized per socket, and a DB error fails closed.
> - **Widget Fixes (`components/ChatwootWidget.tsx`)**: identity effect omitted `fetchedHash` from its deps (hash usually never sent → anti-impersonation silently off); it waited on a `chatwoot:ready` event nothing dispatches (replaced with a bounded poll for `window.$chatwoot`); global settings were spread after the computed values so a stale object could override the theme; the widget mounted on three shells and injected the SDK three times (now a module-level singleton). The fetched hash is keyed by user id. Non-component logic moved to `components/chatwoot/bridge.ts` so the module exports only a component (React Fast Refresh), with `vite-env.d.ts` typing the `VITE_CHATWOOT_*` vars.
> - **Dead Code Removed**: `SupportChat.tsx` / `SupportChat.css` — an orphaned 5-second-polling widget imported nowhere.
> - **Infrastructure**: `docker-compose.chatwoot.yml` no longer ships known default secrets (`SECRET_KEY_BASE=replace_with_hex_64_secret_key_base`, `chatwoot_secure_pass_123`); both are now `:?` required. Switched to `pgvector/pgvector:pg16` (Chatwoot v3.16 needs pgvector; the plain `postgres:14-alpine` image fails its migrations), dropped the obsolete `version` key, and added the `.env.chatwoot.example` its own header instructed you to copy. Confirmed `db:chatwoot_prepare` is the real, required migration step — the image entrypoint waits for Postgres but does **not** migrate.
> - **Tests**: `tests/chatwoot-bridge.test.ts` — 14 cases over signature verification and the identity HMAC, with expected signatures computed independently of the implementation. Migration DDL was executed against a scratch database to confirm it applies and that NULL `chatwootConversationId` rows coexist while a duplicate Chatwoot id is rejected.
>
> **Chatwoot Real-Time Customer Support Integration (2026-10-02 — widget only, superseded by the entry above):**
> - **Architecture & Selection**: Integrated Chatwoot as Yekis's official real-time customer support platform, preserving internal `ChatWorkspace` for freelancer-client contracts while giving clients/freelancers instant access to dedicated support agents.

> **Telegram & Google Social Authentication Overhaul (2026-10-02):**
> - **Facebook Removed & Replaced with Telegram**: Deprecated and purged Facebook SDK/auth from the sign-in/registration menu. Replaced with native Telegram social authentication featuring the official paper plane icon and signature `#24A1DE` styling.
> - **Dual Telegram Verification Support**: Updated `apps/backend/src/modules/auth/telegram.service.ts` to cryptographically verify both Telegram MiniApp `initData` (`HMAC("WebAppData", botToken)`) and Telegram Web Login Widget payloads (`SHA256(botToken)`).
> - **Google Icon Visibility Fix**: Eliminated the issue where Google Sign-In button was invisible due to empty placeholder divs and origin mismatch latency. Replaced with a permanent 36px circular button displaying the crisp 4-color Google "G" SVG icon, overlaid with Google GIS iframe and fallback prompt handler.
> - **Full Registration Support for Google & Telegram**: Enabled users to register with either Google or Telegram with role preservation (`CLIENT` vs `FREELANCER`) selected on the registration form.
> - **Interactive Telegram Login Modal**: Added a dedicated Telegram connection dialog with the official Login Widget and deep link to `@ye_kis_bot`.
>

> **Chatwoot Real-Time Customer Support Integration (2026-10-02):**
> - **Architecture & Selection**: Integrated Chatwoot as Yekis's official real-time customer support platform, preserving internal `ChatWorkspace` for freelancer-client contracts while giving clients/freelancers instant access to dedicated support agents.
> - **Frontend Widget Component (`components/ChatwootWidget.tsx`)**:
>   - Built a lightweight, non-blocking React component managing the Chatwoot JavaScript SDK lifecycle.
>   - Safe dynamic script injection with deduplication and clean teardown.
>   - Synchronizes authenticated user identity (`id`, `email`, `phone`, `role`, `kycStatus`, `walletBalance`, `platform`) with Chatwoot contacts.
>   - Auto-resets session on user logout to prevent cross-session chat bleed.
>   - Syncs color scheme dynamically (`setColorScheme('dark' | 'light')`) matching the user's active theme.
>   - Provides programmatic trigger utility `openChatwootSupport()` with fallback to email support if widget is unconfigured.
> - **Backend HMAC Identity Verification (`apps/backend/src/lib/chatwoot.ts`)**:
>   - Added `CHATWOOT_INBOX_HMAC_KEY` configuration to `apps/backend/src/config/env.ts` and `.env.example`.
>   - Generates HMAC-SHA256 signatures (`getChatwootIdentifierHash`) verifying user authenticity to prevent chat identity spoofing.
>   - Exposed `/api/v1/chat/support/chatwoot-identity` endpoint for secure client token retrieval.
> - **Touchpoints & Triggers**:
>   - Mounted `<ChatwootWidget />` in `FullPlatformApp.tsx` across landing, authentication, and platform workspace views.
>   - Enhanced "Contact Support" in `MarketingFooter.tsx` to launch Chatwoot seamlessly.
>   - Added "Chat with Support" button in user `Settings` panel.
> - **Deployment & Self-Hosting Stack**:
>   - Created `docker-compose.chatwoot.yml` with Chatwoot Web, Sidekiq worker, PostgreSQL, and Redis for self-hosting.
> - **Build Verification**:  This claim was inaccurate — the frontend did not compile at this point. `AdminOpsPages.tsx` contained `gap: 22px` (not valid JavaScript), was missing 12 `lucide-react` imports, and `StaffDashboard.tsx` called `<AdminOverviewPage />` without its three required props. All three were fixed and `pnpm --filter frontend run build` now genuinely passes; see the 2026-10-03 entry.
>

> **Blobatar Deterministic Profile Avatars Integration (2026-10-02):**
> - **Dependency Installation**: Added `blobatar` (`^2.7.0`) and `@blobatar/react` (`^2.7.0`) to `apps/frontend`.
> - **`<YekisAvatar>` Component (`components/YekisAvatar.tsx`)**: Built a centralized, reusable avatar component:
>   - Deterministic seed based on `userId` (with fallback to `email` / `displayName` / `YekisUser`).
>   - Renders animated geometric Blobatars with subtle hover physics (`animate="hover"`).
>   - Seamless fallback: if user has a custom `avatarUrl`, it renders the custom image; falls back to Blobatar on load error or absence.
>   - Respects user accessibility preferences (`prefers-reduced-motion: reduce`).
> - **System Touchpoints Updated**:
>   - **`App.tsx`**: Upgraded platform sidebar role badge and topbar user menu profile avatar to use `YekisAvatar`.
>   - **`ProfilePage.tsx`**: Upgraded 96px hero avatar from single-letter fallback box to high-res animated Blobatar.
>   - **`ProfileEditPage.tsx`**: Added an interactive "Profile Avatar (Blobatar)" section with a live preview and a "Shuffle Blobatar" button allowing users to re-roll their character's facial traits, colors, and eyes.
>   - **`FeaturedCarousel.tsx`**: Replaced generic fallback initial squares for featured marketplace talent with lively Blobatars.
>   - **`StaffDashboard.tsx`**: Upgraded Ops Console user chip avatar in the bottom navigation.
>   - **`ChatWorkspace.tsx`**: Replaced static letter placeholders with distinct Blobatars for conversations and chat headers.
> - **Styling & Motion**:
>   - Imported `blobatar/motion.css` into `apps/frontend/src/index.css`.
>   - Added theme-invariant container rules (`.yk-avatar-wrap`, `.yk-blobatar`) conforming to AGENTS.md theme parity rules.
> - **Build Verification**: `pnpm -r build` passed completely with exit code 0 across all workspace packages.
>

> **Frontend Dependency Modernization & Stable Upgrades (2026-10-02):**
> - **`apps/frontend/package.json`** — Upgraded dependencies to their latest stable releases:
>   - **`react` & `react-dom`**: bumped to `^19.3.0` (with matching `@types/react` and `@types/react-dom` at `^19.3.0`).
>   - **`framer-motion`**: upgraded to `^14.0.0`.
>   - **`lucide-react`**: updated to `^1.50.0`.
>   - **`vite`**: upgraded to `^8.3.2` with `@vitejs/plugin-react` `^6.1.1`.
>   - **Tooling**: `@babel/core` `^8.0.6`, `@rolldown/plugin-babel` `^0.2.4`, `eslint` `^10.11.0`, `globals` `^17.13.0`, `typescript-eslint` `^8.71.0`, `typescript` `~7.0.2`.
> - **Build Verification**: `pnpm --filter frontend build` (`tsc -b && vite build`) and `pnpm --filter backend build` (`tsc -p tsconfig.json`) both completed with exit code 0.


> **"Ready to start?" CTA + Footer Redesign — Landing Page V2 bottom outro (2026-10-03):**
> - **`LandingPageV2.tsx`** — `FinalCTASection` and `FooterV2` rebuilt from the supplied HTML reference as one continuous bottom outro:
>   - **CTA — pointer-tracked spotlight panel** (`.v2-outro-cta`): full-bleed `340px` panel, `0 0 35px 35px` bottom corners, five-stop radial gradient. A lime spotlight (`::before`, `blur(24px)`) follows the cursor through the `--mouse-x` / `--mouse-y` custom properties, written directly to the DOM in a `pointermove` listener (no React re-render) and recentred on `pointerleave`. Behind it: a breathing ambient orb, two drifting colour blobs, an SVG-noise film, and two floating outline glyphs (`Shield`, `WalletCards`).
>   - **CTA content**: mono kicker with a left accent bar (replaces `.v2-eyebrow`), `text-wrap: balance` headline + sub-copy, a flat lime primary button with a hover sheen sweep, and a glass ghost button. Buttons live on new `.v2-outro-btn*` classes so the shared `.v2-btn` system used by the hero is untouched. Hover/press motion (`translateY(-3px)`, `:active scale(.98)`, shine sweep) is pure CSS, exactly as in the reference.
>   - **Footer — frosted card + giant word** (`.v2-footer-area`): rounded "lip" divider (`.v2-footer-divider`), left/right blurred glows, then a `blur(25px)` glass card with a `2.25fr / 1.65fr` top grid (brand column + three nav columns), a hairline rule, and a bottom row with copyright, the escrow trust note and legal links. Behind the card a masked, fade-out **"Yekis"** wordmark pops in on scroll. Brand lockup is a white rounded symbol tile with a lime sweep on hover; the social links are an icon row (each keeps `title` + `aria-label`) for **TikTok, Telegram, Instagram and Facebook** as inline brand SVGs.
>   - **Giant wordmark — visibility + pop**:
>     - The reference colour `#151b17` on the `#070907` panel measured **1.14:1contrast**, i.e. invisible. Now `#4e6553` (dark, **3.15:1**) / `#7d9464` (light, **3.09:1**), and the mask ramp was reshaped to `1 → .62 → .16 → 0` so the top of the glyphs lands solid rather than pre-faded.
>     - `v2-out-word-pop` (`1250ms cubic-bezier(.16,1,.3,1) both`) animates `translateY(104px) scale(.84)` → overshoot `translateY(-14px) scale(1.045)` → settle, with `transform-origin: 50% 100%` so it grows out of the floor. Verified live over CDP: scale `.84 → .89 → .98 → 1.02 → 1.045 → 1`, offset `104 → 75 → 22 → 0 → -14 → 0`.
>     - It gets its **own** `IntersectionObserver` (`threshold: .3`). The card is much taller than the wordmark, so sharing the card's observer (`threshold: .12`) fired the pop while the wordmark was still below the fold and the user never saw it.
>     - `.v2-footer-area` gained `padding-bottom: clamp(72px, 14vh, 180px)`. The wordmark's box used to end exactly at the document bottom, so even at max scroll only its top ~80px was on screen.
>     - A scroll-*scrubbed* variant (`--word-p` written by a rAF scroll loop) was prototyped and **rejected**: the document ends directly below the wordmark, so a scrub can never reach `1` and the word would sit permanently part-faded. The observer-triggered pop has no such dependency.
>   - **Sized up**: the reference's `1000px` card at `12.5px` type read too small next to the rest of the page, so the card is now `min(1320px, 100% - 12%)` with `64px 68px 56px` padding / `34px` radius; nav links `15px`, headings `14px`, brand `20px`, description `15px`, social icons `22px`, bottom row `12.5px`, wordmark `clamp(150px, 22vw, 320px)`. The CTA panel grows to `380px` min-height with `52px` buttons and a `clamp(32px, 4vw, 52px)` headline.
>   - **Motion is the reference's, not a second system**: CTA content plays the CSS `v2-out-content` keyframe; the footer card and wordmark are revealed by `IntersectionObserver`s flipping `.is-visible` (with an immediate-reveal fallback for reduced-motion / no-`IntersectionObserver`), matching the supplied script. No framer-motion primitives are used in this section.
> - **`landing-v2.css`** — New scoped `.yk-v2 .v2-outro-*` / `.v2-footer-*` rules:
>   - **New token family `--v2-out-*`** declared once per theme block (dark default + `:root[data-theme="light"]`). Light mode gets a paper treatment (`#dcecc0 → #ffffff` panel stops, olive `#5e7f16` accents, white glass card, `#7d9464` wordmark) with identical geometry — AGENTS.md theme-parity rule satisfied by construction. A single `--v2-out-flip` (`0` / `1`) drives the alpha of the two drifting colour blobs.
>   - Added `--v2-font-mono` (`DM Mono` → `JetBrains Mono`) so the kicker stops hard-coding a family.
>   - Six new keyframes: `v2-out-content`, `v2-out-ambient`, `v2-out-drift-a`, `v2-out-drift-b`, `v2-out-float`, `v2-out-word-pop`.
>   - Responsive at `1024px` / `850px` (footer card narrows, top grid collapses, floating glyphs hidden) and `600px` (CTA panel grows, buttons go full-width, footer nav → 2 columns, base row stacks, wordmark → `32vw`).
>   - Reduced-motion block now lands the footer card and wordmark in their final state (`animation: none !important` on the pop, since the `is-visible` selector outranks the base rule).
>   - Dead `.v2-cta-card`, `.v2-cta-inner`, `.v2-footer-grid`, `.v2-footer-brand*`, `.v2-footer-col*`, `.v2-footer-copy`, `.v2-footer-bottom`, `.v2-footer-lang` rules and five orphaned breakpoint entries removed.
> - **`LandingPageV2.tsx`** — the now-unused `Magnetic` and `Stagger` motion helpers and the `Send` / `Bot` / `Mail` icon imports were deleted (`noUnusedLocals` would fail the build otherwise). `Reveal` is still used by every other section.
> - **`MobileCTA.tsx`** — the sticky mobile bar's hide-on-footer observer targeted `.landing-footer`, which the V2 home page does not use, so `querySelector` returned `null` and the bar never hid. Selector is now `.v2-footer-area, .landing-footer`.
> - **Scope**: `MarketingFooter.tsx` (the legacy footer on non-home marketing pages) is unchanged — this redesign covers the home page only.
> - **Open item**: TikTok / Instagram / Facebook social links are `href="#"` placeholders — real profile URLs still need filling in.
> - **Pre-existing, unrelated**: `tsc -b` reports `TS6133` for `ChatwootWidget` and `openChatwootSupport` in `FullPlatformApp.tsx` — dead imports left by the in-progress Chatwoot integration, not touched by this work. It will fail `pnpm --filter frontend build` until they are either rendered or removed.
> - **Build verified**: `vite build` exits 0; `tsc -b` clean for every file this change touches. Verified visually in headless Chrome via CDP at 1440×1000 in both themes (footer settled + mid-pop frame + CTA panel).

> **"Floating Paths" Hero — Landing Page V2 hero replacement (2026-10-02):**
> - **`LandingPageV2.tsx`** — `HeroSection` rebuilt on the Floating Paths hero prototype (pure CSS + a tiny rAF parallax loop; no WebGL):
>   - Old hero removed: `Lightfall` WebGL background, grid/veil/cursor layers, `WaveTitle` per-character animation, hero sub-copy, scroll cue, and the `HERO_TITLE`/`GRADIENT_WORDS`/`DARK_COLORS`/`LIGHT_COLORS` constants (`Lightfall` itself stays in `components/Lightfall.tsx` for the v1 `LandingPage`).
>   - New `FloatingPaths` component renders two mirrored SVG layers of 36 sweeping cubic curves each. Every path drifts on a single seamless linear `dash-offset` loop (dash period equals `pathLength=1`), desynced with negative delays — continuous, unidirectional, no flicker. Theme-aware via `--v2-path-a`/`--v2-path-b` tokens.
>   - New `SpringTitle` component splits the headline "Find the right expertise." into per-letter spans (35 ms stagger) playing a bouncy `rotateX` spring entrance; ~2.2 s later a `.settled` class drops the animation so the hover transition owns the transform (all letters "pop" and glow violet). Two ambient glow orbs drift behind the field. A vanilla rAF loop lerps pointer position into opposite-direction parallax for the path layer and hero content.
>   - CTAs: "Get started" → `onStart("register")`; "Browse categories" → smooth-scrolls to `#categories` (instant under `prefers-reduced-motion`). Buttons reuse the shared `.v2-btn`/`.v2-btn-secondary` system.
>   - `useTheme` is no longer consumed by the hero (theming is pure CSS via `:root[data-theme]` tokens); the local theme toggle from the prototype is unnecessary because `MarketingHeader` already provides one.
> - **`landing-v2.css`** — hero block (old `v2-hero-*` badge/grid/veil/cursor/sub/trust/scroll-cue/float-card rules and now-unused `v2-ping`/`v2-rail` keyframes removed) replaced with scoped `.yk-v2 .v2-fp-*` rules + `v2-fp-flow`/`v2-fp-drift`/`v2-fp-letter`/`v2-fp-up` keyframes:
>   - **Theme-invariant base rules**: all layout/shape properties defined once (AGENTS.md parity rule); light/dark blocks only set the colour tokens `--v2-path-a`/`--v2-path-b`/`--v2-pop`/`--v2-pop-glow`/`--v2-glow-1`/`--v2-glow-2`.
>   - **Reduced motion**: letters render static (no pop), path drift and glows disabled, CTA entrance skipped.
>   - Big Shoulders Display / DM Mono were already imported in `index.css` for the scroll-stack deck — no new font fetch.
> - **Build verified**: `pnpm --filter frontend build` (tsc + vite) exits 0.
>
> **"Find the Right Expertise" — Pinned Scroll-Stack Deck (2026-10-02):**
> - **`LandingPageV2.tsx`** — Replaced the flat 3-column `CategoriesSection` grid (`CatCard` × 6) with a full-height **pinned scroll-stack deck** inspired by the provided HTML prototype.
>   - `CATEGORIES` constant removed; replaced by `DECK_CARDS` array containing per-card CSS class, two-line title, roles count, media tag, and Lucide icon reference.
>   - `CategoriesSection` now renders an 800-svh `<div class="stk-wrap">` with a `position:sticky` pin host. Six `<div class="stk-card stk-card--N">` elements stack inside a `stk-stage` perspective host.
>   - A vanilla-JS `requestAnimationFrame` loop (inside `useEffect`) drives the entrance beat, scroll-progress deck-deal animation, pointer-tilt stage rotation, scroll-inertia kick, and inner-column parallax — identical physics to the prototype, no extra npm packages.
>   - `IntersectionObserver` reveals the always-dark "Let's build." outro panel once it enters the viewport.
>   - `prefersReducedMotion` check collapses the deck to a static 2-column grid and skips the rAF loop entirely.
>   - Arrow-chip (`stk-chip`) on each card fires `onStart("register")`. "Get started" outro button fires `onStart("register")`; "Sign in" fires `onStart("login")`.
>   - Three TypeScript null-assertion fixes applied (`cur!`, `cue!`) for refs captured inside closures after the null guard.
> - **`landing-v2.css`** — Added `~430 lines` of `.yk-v2 .stk-*` scoped rules at the end of the file:
>   - **Theme-invariant base rules**: all layout/shape properties (position, size, flex, gap, padding, border-radius, border-width/style, font-family, font-size, line-height, animation-delay etc.) defined once, never repeated in theme blocks — AGENTS.md theme-parity compliance.
>   - **Dark theme (default)**: `.yk-v2 .stk-card` + `:root[data-theme="dark"] .yk-v2 .stk-card` — dark card backgrounds (#123f36 … #423610), `--stk-ac` / `--stk-glow` custom properties for per-card accent colour & glow.
>   - **Light theme**: `:root[data-theme="light"] .yk-v2 .stk-card--N` — pastel card backgrounds (#d6f0ea … #fef3c4), dark text (#0d1418), muted accent colours. Only `color`, `background`, `border-color`, `box-shadow` change — no layout overrides.
>   - **Responsive** (`max-width: 1000px`): cards switch to `flex-direction: column`, font-sizes clamp down.
>   - **`prefers-reduced-motion`** fallback: `stk-wrap` height → `auto`, `stk-pin` → `position: static`, `stk-stage` → `display: grid; grid-template-columns: repeat(2, 1fr)`, all animations disabled.
>   - Outro panel (`.stk-flat.stk-outro`) always renders with `background: #060807` regardless of theme — intentional design choice.
>   - Four new keyframes: `stk-pulse`, `stk-float`, `stk-ring`, `stk-drip` (all `stk-`-prefixed to avoid collision).
> - **`index.css`** — Extended the Google Fonts `@import` to include **Big Shoulders Display** (wght 700;800;900) and **DM Mono** (wght 400;500) — required by the deck card typography.
> - **Build verified**: `npm run build` exits 0 — zero TypeScript errors, zero Vite errors. Bundle: 843.93 kB JS / 237.99 kB CSS (gzip: 234.74 kB / 41.43 kB).


> **Ops Console Sidebar Redesign (2026-09-30):**
> - **`StaffDashboard.tsx`** — Full sidebar restructure to match the Yekis Ops Console HTML reference design.
>   - **Brand bar**: replaced the old logo `<img>` + plain `<strong>` with a gradient indigo icon-logo (`brand-logo-icon`) + bold `Yekis` text + `OPS CONSOLE` small-caps tag.
>   - **Nav groups**: collapsed the previous 8 fragmented groups (CASES, VERIFICATION, FINANCE, OPERATIONS, MONITORING, USERS, ADMINISTRATION) into 4 canonical groups matching the ops console — **Overview**, **Financial**, **Review Queues**, **Operations**. Items reassigned: Contracts, Payments, Payouts, Escrow, Reconciliation, Ledger, Receipts → Financial; KYC Reviews, Dispute Mediation, Profile Reports, Support → Review Queues; Users, Staff & Roles, Reports, Risk Flags, Audit Logs, System Health → Operations.
>   - **Collapsibility removed**: nav groups are now static section labels (`sdb-nav-label`) — no chevron, no toggle state. Removed unused `expandedGroups` state and `toggleGroup` helper.
>   - **Nav item classes**: all nav buttons migrated from generic sidebar-nav button classes to scoped `sdb-nav-item` / `sdb-nav-icon` / `sdb-nav-text` classes. Active state changed from solid green fill to **indigo-tinted** background (`rgba(79,70,229,.08)` + `#4f46e5` text) matching the reference.
>   - **Badges**: replaced `nav-badge` pill (green bg) with `sdb-nav-badge` — bold amber text (`#b45309`) with no background, `margin-left: auto`, per AGENTS.md status design rules.
>   - **User footer chip**: moved user identity from a bordered card in the middle of the sidebar to a `sdb-footer` slot at the very bottom, containing a gradient indigo avatar (2-letter initials), name/email, and a `sdb-logout` button below it.
>   - **Icon size**: all nav icons downscaled from 18px to 16px with `opacity: 0.75` default (1.0 on hover/active).
>   - **Lucide imports updated**: added `BarChart2`, `Activity`, `BookOpen`, `AlertTriangle`, `CreditCard`, `Receipt`, `XCircle`; preserved `ChevronDown` (still used in topbar scope toggle).
> - **`AdminsPage.tsx`** — Replaced inline `background` style on the staff status cell with `className="status-pill success/error"` — bold text-first design, no background pill, compliant with AGENTS.md status indicator rule.
> - **`index.css`** — Replaced `.staff-shell` / `.staff-sidebar` / `.staff-identity` / `.sidebar-nav` block (lines 1064–1101) with new `sdb-*` rules:
>   - **Brand**: `.sdb-brand`, `.brand-logo-icon`, `.brand-name`, `.brand-ops-tag`
>   - **Nav**: `.sdb-nav`, `.sdb-nav-group`, `.sdb-nav-label`, `.sdb-nav-item`, `.sdb-nav-icon`, `.sdb-nav-text`, `.sdb-nav-badge`
>   - **Footer**: `.sdb-footer`, `.sdb-user-chip`, `.sdb-avatar`, `.sdb-user-info`, `.sdb-user-name`, `.sdb-user-email`, `.sdb-logout`
>   - **Theme rules**: dark mode overrides in `:root[data-theme="dark"]` blocks — only `color`, `background`, `border-color` changed; all layout/shape properties defined once in base rules (AGENTS.md theme-parity compliance).
>   - **Responsive**: 900px breakpoint collapses sidebar to 64px icon-only strip (labels/text hidden, items centered); 640px hides sidebar entirely — same breakpoints as before, class names updated.
>   - **Sidebar width**: changed from 260px to 252px to match reference.


> **Landing Page V2 — Pinned Escrow Board (2026-10-03):**
> - The "How your payment is protected" section is now a **pinned scroll board** instead of a four-column strip. The section is three bands: a static intro (eyebrow, headline, sub-copy, dispute link + the animated `EscrowVault`), a `480svh` pinned board, and a static footnote.
> - **Board contents:** four thumbtacked step cards pinned to a ruled sheet at four corners, three dashed connectors that draw between consecutive steps, and three pinned status notes in the free margins ("Balance locked", "Milestone 2 of 3 approved", "Auto‑release in 5 days" — the same three facts the vault illustration used to float around itself).
> - **Choreography:** `useScroll({ target, offset: ["start start", "end end"] })` → `useSpring` → `useMotionValueEvent`, all written to the DOM by one `paint(p, introT)` pass. Cards drop in with a back-out spring at `0 / .24 / .48 / .72`, connectors draw at `.16 / .40 / .64`, notes pop at `.30 / .56 / .80`, the ruled sheet parallaxes through `--esc-bgY`, and card 01 additionally drops on page load via a `0.95 s` `animate()` intro.
> - **Connector reveal:** each connector is revealed by sliding the dash window on its mask path. `pathLength` is intentionally avoided — Blink does not scale `stroke-dashoffset` by `pathLength`, and `vector-effect: non-scaling-stroke` resolves dash lengths in screen px, so the usual `pathLength="1"` recipe leaves the connectors permanently visible. Real lengths come from `getTotalLength()` and the mask band is sized in board units.
> - **Classes:** `esc-wrap` / `esc-pin` (sticky stage + ruled sheet + vignette) / `esc-card--1..4` / `esc-note--1..3` / `esc-wire*` / `esc-cue` / `esc-foot`; keyframes `esc-sway`, `esc-bob`, `esc-drip`.
> - **Theme parity:** all colours resolve from existing `--v2-*` tokens; the only theme-conditional rules are the per-step accents and thumbtack hues (`--esc-ac`, `--esc-pin-head`, `--esc-pin-dot`). Structure, positions, sizes and breakpoints are theme-invariant.
> - **Static fallbacks:** `≤900px` and `prefers-reduced-motion: reduce` both collapse the board to a stacked list (tilted via `--esc-rotm`, wires + cue removed) and JS paints the final state once — no scroll-jacking.
> - Removed the now-unused `.v2-steps-grid` / `.v2-step*` rules and their orphaned breakpoints from `landing-v2.css`.
>
> **Landing Page V2 — Animated Design Branch `design/landing-v2` (2026-09-29):**
> - **New branch `design/landing-v2`** created from `main` for a parallel landing page design. Zero changes to existing code on `main`.
> - **`LandingPageV2.tsx`** — Drop-in replacement (same props). All animations via Framer Motion. Scoped to `.yk-v2` CSS namespace. Sections: Hero, Marquee, Stats, Escrow + EscrowVault, Fees, Categories, Testimonials, Trust, FAQ, Final CTA.
> - **`landing-v2.css`** — Isolated design system. Theme-conditional blocks only change `color / background / border-color / box-shadow / opacity`. All layout/shape properties are un-themed (AGENTS.md theme-parity rule). All keyframes prefixed `v2-*`.
> - **Motion primitives:** `Reveal`, `Stagger`, `Magnetic`, `CountUp`, `WaveTitle`, `EscrowVault`, spring FAQ accordion, `AnimatePresence` testimonials, 3D tilt categories, animated fee bar, scroll progress bar, cursor gradient, scroll-parallax CTA, back-to-top.
> - **To preview:** `git checkout design/landing-v2` then `pnpm dev:frontend` → `http://localhost:5173`.
> - **To compare:** `git checkout main` then `pnpm dev:frontend`.
>

> **Multi-Rail Payments (CBE & Safaricom M-Pesa) + Manual Verification Fallback (2026-09-05):**
> - **CBE & Safaricom M-Pesa Integration**: Expanded payment options from Telebirr-only to a complete Ethiopian multi-rail infrastructure supporting **Telebirr**, **Commercial Bank of Ethiopia (CBE / CBE Birr)**, and **Safaricom M-Pesa (Ethiopia)** across Instant Checkout, Manual Bank Transfers, and Freelancer Withdrawals.
> - **Zero Dead-End Manual Verification Fallback**:
>   - When automated gateway APIs fail, time out, or experience downtime, clients are never stranded. The frontend renders an inline fallback card with a 1-click **"Switch to Manual Verification"** button that pre-fills the amount and payment rail for seamless direct transfer.
>   - For delayed or unconfirmed checkout requests (`CHECKOUT_PENDING`), clients can click **"Attach receipt for verification"** to submit their payment reference number and receipt image directly to the existing transaction via `POST /api/v1/wallet/topups/:topUpId/attach-receipt`. The server updates the top-up to `PENDING` manual review and notifies operations staff.
> - **Operations Staff Top-Up Queue (`TopUpQueue.tsx`)**: Upgraded the receipt review desk with color-coded provider badges (`Telebirr` in brand blue, `CBE Bank` in purple, `Safaricom M-Pesa` in emerald green) and destination account indicators (`0910 011 818`, `1000300802428`, `0716 356 515 / Till 882199`) so staff can verify receipts quickly.
> - **Telegram Mini App & Browser Wallet Parity**: Unified the 3-way payment rail selection, 1-click account copy, fallback handling, and receipt upload modals across both `BrowserWallet.tsx` (Desktop Web) and `App.tsx` (Mobile / Telegram Mini App).
>
> **Chat Attachment Upload, Persistent Storage & Support Desk Rendering (2026-09-05):**
> - **Persistent Object Store Integration (`POST /api/v1/chat/upload` & `GET /api/v1/chat/attachments/:key(*)`)**: Chat attachments are uploaded to S3/MinIO bucket `marketplace-dev` (with local disk fallback under `uploads/chat-attachments/`), generating permanent streaming URLs (`/api/v1/chat/attachments/...`). Replaced ephemeral browser-memory `blob:` URLs that previously broke visibility across users and sessions.
> - **Support Desk Attachment Visibility (`StaffDashboard.tsx`)**: Support staff can view all client-attached files within support threads. Image attachments are displayed as inline thumbnails with zoom hover, and documents/archives feature styled badges with file icons, decoded filenames, and one-click download/open links (`ExternalLink`).
> - **Support Desk Reply Attachments**: Support agents can upload and attach files in their replies with live removal badges and progress spinners (`Loader2`).
> - **Client Workspace Bubble Enhancements (`ChatWorkspace.tsx`)**: Replaced raw links with containerized image previews and responsive download chips, auto-defaulting body text to ` <filename>` when files are sent without draft text.
>
> **Real-Time WebSocket Messenger & "YekisBot" AI Negotiation Co-Pilot (2026-09-04):**
> - **Full Bidirectional WebSocket Engine (`/api/v1/ws`)**: Upgraded chat from 5-second polling to instant event-driven WebSockets. Handshakes authenticate JWT access tokens with ping/pong heartbeats and automatically route `chat:message`, typing states (`chat:typing`), read notifications (`chat:read`), and new-thread unread badges (`chat:new_message`).
> - **Direct Client ↔ Freelancer Messaging Channels**: Added `POST /api/v1/chat/direct` allowing direct 2-party contract negotiations with participant role badges, online presence indicators, and unread counters alongside support tickets.
> - **"YekisBot" AI Co-Pilot Suite**:
>   - **Smart Reply Suggestions**: Real-time contextual response suggestions displayed as 1-tap interactive pills directly above the composer (`/assistant/suggest-replies`).
>   - **Thread Digest & Summarizer**: Analyzes negotiation history into structured deliverables, timeline, agreed budget in ETB, and recommended next steps (`/assistant/summarize`).
>   - **1-Click Deal Terms Extractor**: Synthesizes unstructured conversational agreement into escrow-ready milestone proposal cards with confidence scoring and direct contract creation links (`/assistant/extract-deal`).
> - **Real-time Anti-Circumvention Protection**: Client-side scanner actively parses drafts for off-platform contact leaks (Ethiopian mobile numbers `09...`, Telegram `@...`, off-platform emails, wire transfer requests) with an inline warning informing users of escrow safety benefits before sending.
> - **2-Column Responsive Workspace (`ChatWorkspace.tsx`)**: Built complete responsive messaging interface with thread search, category filtering (All/Direct/Support), document attachments, and mobile-friendly view toggling.
>
> **Statutory Cooling-Off Routing Fix, Build Health & Workspace Integration (2026-09-03):**
> - **Resolved Nested Route Registration in `contracts.routes.ts`**: Un-nested `POST /api/v1/contracts/:contractId/cancel-cooling-off` from inside the `catch` block of `/:contractId/accept`, properly registering the statutory 7-day cooling-off cancellation endpoint (ECA Proclamation No. 1205/2020) directly on `contractsRouter`.
> - **Purged Stale Compiled JavaScript in Backend `src`**: Removed committed transpiled `.js` files from `apps/backend/src/` (`config/env.js`, `lib/logger.js`, `lib/redis.js`, `modules/escrow/providers/*`) that were shadowing TypeScript source files and causing missing environment variables (e.g. `TMS_ROUND_AMOUNT_WINDOW_DAYS`). Added ignore rules to `.gitignore` to protect against future shadowing.
> - **Strict TypeScript Type Safety in Audit and Telegram Bot**: Upgraded `recordAuditEvent` metadata to use `Prisma.InputJsonValue` with `Prisma.JsonNull` fallback, and aligned `BotSession.staffRole` to the full `StaffRole` enum from `@prisma/client` (`SUPPORT`, `COMPLIANCE_OFFICER`, `ADMIN`).
> - **Workflow Workspace Cooling-Off UI**: Added `cancelContractCoolingOff` API client method and client-facing cooling-off cancellation controls in `WorkflowWorkspace.tsx` (`ContractsWorkspace`), displaying statutory cancellation eligibility before milestone funding with confirmation dialogues and cancelled status badges.
> - **Automated Test Coverage**: Added dedicated `cooling-off.test.ts` test suite confirming client statutory cancellation, party authorization guards (403), post-funding rejection, and audit log persistence. All 7 test suites (34 tests) passing.

> **Operations Workspace Polish & Database Synchronization Fix (2026-09-03):**
> - **Resolved 500 `INTERNAL_ERROR` Bug in Operations Dashboard**: Synchronized PostgreSQL database schema with Prisma (`WalletTopUp.providerTransactionId`, `receiptImagePath`, and related ledger/checkout fields) via `prisma db push`, ensuring `/api/v1/wallet/topups` and `/api/v1/wallet/topups/queue` succeed with 200 OK.
> - **Cleaned Dispute Icon in Sidebar & Metric Cards**: Replaced raw textual `(!)` badge symbol with the standard `Scale` (from `lucide-react`) icon in both the Operations sidebar navigation and the Overview metric cards for a consistent, premium aesthetic.
> - **Operations Workspace Header & Sidebar Polish**:
>   - Realigned the topbar title and action bar, separating the `[ All Queues | My Queue ]` scope toggle into the right-hand action controls alongside the theme switcher and refresh button.
>   - Added real-time queue count badges to sidebar navigation items (Support, Receipts, Identity, Disputes).
>   - Upgraded the bottom "Sign out" button with a dedicated `LogOut` icon, clean padding, and subtle red hover state.
>   - Refined metric card layout with dedicated rounded icon wrappers (`.staff-metric-icon-wrap`) and clean typography.
>   - Confined the `StaffCompliancePanel` (AML Review Queue) to the Overview tab rather than sticking it beneath every sub-queue tab.
> - **Strict TypeScript Type Safety**: Fixed `StaffRole` type mismatch in `chat.service.ts` to ensure clean compilation across backend and frontend.

> **Telegram Bot Token Validation & Startup Resilience (2026-08-28):**
> - **Pre-Flight Bot Token Verification**: Added pre-flight check in `bot.service.ts` using `bot.api.getMe()` to test credentials against Telegram API before attempting to set commands or start polling.
> - **Graceful Failure Handling**: If `TELEGRAM_BOT_TOKEN` is invalid, expired, or rejected (401 Unauthorized), the backend logs an informative warning and skips bot initialization without throwing unhandled promise rejections or crashing the dev server.
> - **Polling Error Catching**: Added `.catch()` handler to `bot.start()` to catch background polling disconnections cleanly.

> **Backend Run & TypeScript Type Safety Update (2026-08-28):**
> - Resolved runtime missing dependency `axios` required for eSignet OIDC KYC verification.
> - Aligned Prisma schema with `ROUND_AMOUNTS` and `strDeadlineAt` and regenerated Prisma client.
> - Resolved all strict TypeScript errors across KYC, Escrow, TMS, and Bot Scene modules.

> **Telegram Mini App Startup, Clean Typography & Registration Workflow Update (2026-08-22):**
> - **Immediate Mini App Loading**: Added inline Telegram WebApp initialization script in `index.html` executing `Telegram.WebApp.ready()` and `Telegram.WebApp.expand()` immediately to bypass Telegram iframe loading stalls. Configured `allowedHosts: true` in `vite.config.ts` (Cloudflare Tunnel compatible).
> - **Emoji-Free Professional UI**: Removed all decorative emojis from Telegram Bot commands, keyboards, greetings, and Mini App UI buttons (clean professional text).
> - **Comprehensive Registration & Onboarding Guide**: Unified registration flow supporting 1-tap Telegram WebApp authentication, Ethiopian mobile phone + password/PIN sign-up, and 1-click Google sign-in with automatic workspace provisioning.
> **Universal Theme Toggle & Footer Alignment Update (2026-08-22):**
> - **Platform-Wide Theme Toggle**: Embedded the light/dark mode theme switcher into every platform page and surface (Marketing Header, Subpages, Sign-in/Register Auth screen, Logged-in Workspace Topbar, Staff Dashboard, and Mini App).
> - **Unified Footer & Escrow Badge Alignment**: Extracted reusable `MarketingFooter.tsx` across all marketing and legal subpages. Fixed flex conflicts in `index.css` and `marketing.css` so that `"Â© 2026 Yekis. All rights reserved."` and `"Payments secured by Yekis Escrow"` align on a clean full-width bottom bar.
> **Platform Auth, Transactional Email & Mini App Security Update (2026-08-22):**
> - **Google (Gmail) & Social Authentication**: Implemented 1-click Google Sign-In (`/api/v1/auth/google`) with automatic user provisioning and workspace resolution. Added persistent session caching on visit (`/api/v1/auth/me` auto-resume), eliminating repetitive account registration prompts.
> - **Transactional Email Notification System**: Built modular transactional email service (`email.service.ts`) with responsive HTML templates for password resets, order invoices/receipts with ETB breakdowns on milestone funding, and platform movement alerts (milestone delivery, escrow releases, dispute updates, KYC verifications).
> - **Telegram Mini App Dual Security**: Implemented dual-tab authentication supporting seamless 1-tap Telegram WebApp HMAC verification and secure Ethiopian mobile phone + PIN/password login with clear security indicators.
> **Telegram Mini App & Environment Architecture Update (2026-08-22):** Enhanced backend environment variable resolution (`env.ts`) to automatically detect `.env` from multiple locations (`apps/backend/.env`, root `.env`, and working directory). Added automated schema sanitization for `TELEGRAM_BOT_TOKEN` to handle quotes, whitespace, and empty strings. Added dedicated unit test suite (`telegram-auth.test.ts`) covering Telegram WebApp HMAC-SHA256 hash verification, freshness checks, and user upserts.
> **Theme, Brand & UX Update (2026-08-22):** Complete light and dark mode design system refactor. Resolved contrast issues across light mode surfaces (fees comparison tables, step indicators, card borders, headings, chat attachments). Standardized brand emerald primary color (`#16a34a` light / `#22c55e` dark) and slate text contrast (`#0f172a` light / `#f8fafc` dark). Removed destructive global SVG color overrides and low-opacity background boxes around icons. Eliminated AI-slop / developer jargon from landing copy in favor of clear, human-readable marketplace terms.
> **Architecture & Type Safety update (2026-08-21):** Full database schema migration synchronization (`20260821215600_add_profile_reviews_chat_platform_models`) completed with clean seeding and zero TypeScript compilation errors across `apps/backend` and `apps/frontend`. All backend test suites and frontend builds validated with passing status.
> **Design spacing update (2026-08-21):** Fully unified Yekis landing and marketing page space utilization to match AFRO-TECH's full-bleed layout. Implemented 6% horizontal gutters across the fixed horizontal navigation bar, left-aligned hero section, content containers (`.marketing-container`), and footer. Configured responsive fluid gutters (6% desktop -> 5% tablet -> 4% mobile) with clean component layouts.
> **Payment flow update (2026-08-15):** Escrow is now funded directly from the client's in-platform wallet. The old external-provider (Telebirr/CBE direct) Fund button has been replaced with a "Fund from wallet" button. When both parties sign a contract, the platform automatically debits the client wallet and locks funds in escrow. See [`docs/FLOW.md`](docs/FLOW.md) for the full canonical payment lifecycle.

This document is the fastest way to understand the product as a whole. It translates the supplied Ethiopian Freelance Marketplace linkage map and journey images into the workflow currently exposed by the frontend and API.

## Actors

| Actor | Main capabilities |
|---|---|
| Client | Verify identity, post jobs, review proposals, sign contracts, fund milestones, accept work, raise disputes |
| Freelancer | Verify identity, browse jobs, bid, sign contracts, submit milestones, raise disputes, withdraw earnings |
| Compliance Officer | Review KYC and top-ups, mediate disputes, review TMS flags, record STR filings |
| Admin | Same operational access as compliance staff, with room for broader administration |
| Workers | Send notifications, warn before auto-release, release eligible escrow, flag periodic KYC reviews |

## Journey Part 1: Registration to Funded Contract

```mermaid
flowchart LR
  A["Register and pass age gate"] --> B["Submit Tier 1 KYC"]
  B --> C{"KYC verified?"}
  C -- No --> D["Staff review or rejection"]
  D --> B
  C -- Yes --> E{"User role"}
  E -- Client --> F["Post job"]
  E -- Freelancer --> G["Browse and submit proposal"]
  F --> G
  G --> H["Client reviews proposals"]
  H --> I["Accept one proposal atomically"]
  I --> J["Generate immutable contract PDF"]
  J --> K["Client signs"]
  J --> L["Freelancer signs"]
  K --> M{"Both signed?"}
  L --> M
  M -- Yes --> N["Fund selected milestone"]
  N --> O["Verify signed provider webhook"]
  O --> P["Escrow held"]
```

Important controls:

- Registration captures age, role, language, and purpose-specific consent.
- Tier 1 must be `VERIFIED` before posting a job, bidding, or funding.
- Users cannot bid on their own jobs, and one freelancer can submit only one proposal per job.
- Proposal acceptance runs in a serializable transaction so only one proposal wins under concurrent requests.
- The generated PDF is stored in MinIO/S3-compatible object storage and exposed to contract parties through a temporary signed URL.
- Funding requires the `contractId` and a milestone that actually belongs to that contract.
- Only one pending funding transaction can exist for a milestone.
- Webhooks use the raw request body, provider-specific HMAC verification, and idempotent state transitions.
- A structuring TMS check runs when funds enter escrow.

## Journey Part 2: Delivery to Payout

```mermaid
flowchart LR
  A["Escrow held"] --> B["Freelancer submits milestone"]
  B --> C["Seven-day review window"]
  C --> D{"Client decision"}
  D -- Accept --> E["Release funds atomically"]
  D -- No response --> F["BullMQ auto-release"]
  F --> E
  D -- Dispute --> G["Negotiation"]
  G --> H["Evidence"]
  H --> I["Staff mediation"]
  I --> J{"Resolution"}
  J -- Release --> E
  J -- Refund --> K["Refund client"]
  J -- Split --> L["Partial freelancer credit and client refund"]
  I --> M["Arbitration"]
  M --> J
  E --> N["Freelancer wallet"]
  N --> O["Request Tier 2"]
  O --> P["Staff verifies Tier 2"]
  P --> Q["Request an SMS approval code"]
  Q --> Q2{"Code entered"}
  Q2 -- Wrong or missing --> S0["Refused: WITHDRAWAL_CODE_INVALID / REQUIRED"]
  Q2 -- Valid --> R{"Wallet mismatch?"}
  R -- Yes --> S["Hold with no debit and create TMS flag"]
  R -- No --> T["Debit wallet and record payout request"]
  T --> T2["Approval consumed — one code, one payout"]
```

Important controls:

- Submitting work schedules a 24-hour warning and final release job (unless the contract is still within its 7-day cooling-off window, which takes precedence).
- Explicit acceptance cancels delayed release jobs.
- Client can cancel the contract during the 7-day cooling-off window if no escrow is funded or work started yet. The window is **armed**: `createContractFromProposal()` writes `Contract.cancellableUntil` as `createdAt + COOLING_OFF_DAYS`, so the right the Terms of Service promise is actually available.
- Release and refund paths use guarded database updates to prevent duplicate wallet credits.
- Fees and withholding are calculated on the server. Platform fees are credited to the `PlatformOperatingAccount` and monitored against the VAT alert threshold.
- Disputes are attached to individual milestones, so a multi-milestone contract can have separate cases.
- Disputes can be mutually withdrawn if both parties propose the same outcome and split.
- Submitting dispute evidence automatically compiles a JSON bundle containing contract terms and the direct message log.
- Partial-split amounts cannot exceed the milestone value, and guarantee contract completion once applied.
- Tier 2 is required for withdrawal.
- **A withdrawal needs two-factor approval.** `POST /api/v1/escrow/wallet/withdraw/otp` sends a code to the phone number on the account; the withdrawal then requires it as `otpCode`. The approval is verified inside the service immediately before the wallet is debited, is consumed when the payout completes, and authorises exactly one payout. Business-rule refusals are reported before the code is needed, so a blocked withdrawal never sends an SMS for a payout that was never going to happen. A phone-verification code cannot approve a payout — `PhoneVerificationCode.purpose` keeps the two separate.
- A payout identifier that does not match the verified phone is held for review with HTTP `202`; no wallet debit occurs.
- Telebirr B2C automated disbursement initiates payout to the freelancer's mobile wallet. The provider's cash-out fee is collected once, on the transaction gross, at release time (so the platform's overall take is a single 7.5% rather than 7% at release plus a surprise 0.5% at cash-out). Successful transfers atomically post balanced double-entry general ledger entries (`LedgerJournal` / `LedgerEntry`), while immediate provider refusals automatically roll back the wallet debit.

## Frontend Surfaces

| Surface | What is wired |
|---|---|
| Overview dashboard | Role greeting + hero CTA, featured talent / recommended jobs, expandable stat cards (wallet breakdown from top-ups, open-jobs by category, active-milestones by escrow state with ETB-secured total and a due-month bar chart), recent-activity feed with type/due-date filters and sort controls, inline milestone drill-down, live refresh status (realtime `notify:*` socket events + 60s visibility-gated poll) |
| Authentication | Email registration/login and Telegram Mini App authentication |
| Public legal documents | Complete version 1.1 Privacy Policy and Terms of Service with a shared table of contents, numbered sections, responsive layout, and matching Markdown publications |
| Verification | Tier 1 document upload/status and Tier 2 request |
| Jobs workspace | Search, post, view own briefs, apply to a brief, withdraw a proposal |
| Proposals workspace | The bids you sent (status, quote, withdraw) and, for a client, the pipeline of proposals against your own briefs (shortlist / accept / reject) |
| Contracts workspace | List party contracts, open signed PDF URL, sign, fund, submit, accept |
| Disputes workspace | List, raise, inspect, escalate, add evidence, request arbitration |
| Wallet | Balance, manual top-up, top-up history, Tier 2 withdrawal |
| Notifications | List unread/all notifications and mark read; a dot on each sidebar tab that has something waiting in it |
| Support chat | Guest or authenticated conversations and messages |
| YekisBot (Ask YekisBot) | A panel in the corner of every member screen and every console screen: ask a question about Yekis in English, Amharic, Oromo or Tigrinya and get an answer that cites the policy articles it used, lists the next steps, offers the follow-up questions as one-click chips, names the screen to go to next, and records a thumbs-up / thumbs-down. It explains and drafts; it cannot move money, approve a verification or rule on a dispute |
| Phone layout (≤640px) | Every client and freelancer view is audited at 390×844: two-column 44px settings tabs, reserved KPI label lines, short bottom-nav wallet label, a full-bleed Messages screen filling the viewport between the topbar and bottom nav with one-row scrollable smart replies, icon-only co-pilot buttons and a visible conversation feed above the composer, a scrim over gig covers, full-width filter selects, and no hanging "·" separators or horizontal overflow. See `docs/CHANGELOG.md` (2026-12-03, 2026-12-24) and `docs/SYSTEM_DESIGN.md` "Phone Layout Rules". |
| Staff dashboard | KYC/top-up queues, dispute resolution, TMS filing and dismissal |

## Featured Talent and Moderation

Staff have additional controls over user presence:
- **Featured Talent Carousel**: Admins can pin exceptional, fully-verified freelancers to the homepage carousel for increased visibility. This history is tracked via a featured log.
- **Profile Reports**: Users can flag inappropriate profiles. Staff review these reports in a dedicated queue and can take moderation actions, such as clearing offensive content or suspending the user.

## Backend State Machines

Milestone escrow:

```text
PAYMENT_PENDING -> ESCROW_HELD -> SUBMITTED_FOR_REVIEW
SUBMITTED_FOR_REVIEW -> RELEASED
SUBMITTED_FOR_REVIEW -> DISPUTED
DISPUTED -> RELEASED | REFUNDED | PARTIAL_REFUND
```

Dispute:

```text
STAGE_1_NEGOTIATION -> STAGE_2_EVIDENCE -> STAGE_3_MEDIATION
STAGE_3_MEDIATION -> RESOLVED
STAGE_3_MEDIATION -> STAGE_4_ARBITRATION -> RESOLVED
```

KYC:

```text
PENDING -> UNDER_REVIEW -> VERIFIED | REJECTED
TIER_1 VERIFIED -> Tier 2 request -> UNDER_REVIEW -> TIER_2 VERIFIED | REJECTED
```

A periodic review sets `periodicReviewPending` without revoking a previously verified user's active access.

## Verified Local Scenarios

The following were run end to end against Docker-backed PostgreSQL, Redis, and MinIO:

- Register/login, Tier 1 verification, job creation, proposal submission, proposal acceptance, PDF generation, both signatures, funding initiation, signed webhook, delivery, acceptance, and wallet release.
- Tier 2 request and staff review followed by wallet withdrawal.
- Dispute negotiation, evidence, mediation, and partial-split resolution.
- Wallet mismatch returning a review hold without debiting funds, followed by staff TMS dismissal.
- Backend TypeScript build, frontend production build, and frontend-to-API linkage tests.

## Production Boundaries

| Boundary | Current implementation | Needed for production |
|---|---|---|
| Fayda | Deterministic development mock | Approved API access, credentials, payload mapping, error/retry policy |
| PEP/sanctions | Stubbed no-match behavior | Licensed/approved data source and review policy |
| Telebirr/CBE collection | Shared adapters and signed webhook flow | Real sandbox credentials, verified request/response mappings, reconciliation |
| Payout | Local wallet debit and audit only | Provider disbursement API, pending/failed/reversal states, reconciliation |
| SMS/Telegram | Worker and clients exist; credentials/account linking control delivery | Production credentials, templates, opt-out and delivery monitoring |
| STR filing | Staff records external filing reference | Human regulatory process; no FIC API is assumed |
| Data residency | Local deployment design | Ethiopian production hosting, backups, retention, access review |
| Object immutability | Object-store paths and WORM design | Production bucket versioning/object lock and retention policy |

## Source Of Truth

- Route behavior: `apps/backend/src/app.ts` and each module's `*.routes.ts`/service.
- Request and response shapes: `packages/schemas` plus route-local Zod schemas.
- Persistent state: `apps/backend/prisma/schema.prisma` and migrations.
- User-facing linkage: `apps/frontend/src/api/client.ts` and workspace components.
- Change history: `CHANGELOG.md`.
- Playbooks: `docs/NGROK_PLAYBOOK.md` (e.g. for testing webhooks and Telegram Mini App integration).

When implementation changes, update this walkthrough if the user journey, state machines, roles, or production boundaries change.

## Staff Live Chat Inbox Journey (added 2026-08-07)

1. A staff account (`staffRole = COMPLIANCE_OFFICER | ADMIN`) logs in via the normal login form.
2. `FullPlatformApp` detects `user.staffRole` and immediately renders `StaffDashboard`.
3. On load, all four queues are fetched in parallel: support conversations, KYC queue, top-up queue, dispute queue.
4. Auto-polling fires every 8 seconds Ã¢Â€Â” new user messages surface without a manual refresh.
5. Unread conversations show a lime dot in the conversation list and a red badge count on the metric card.
6. Staff select a conversation Ã¢Â†Â’ messages load, thread is marked read, auto-scroll puts staff at the latest message.
7. Staff type a reply and press Enter or Send Ã¢Â†Â’ message delivered, list refreshes silently.
8. Staff press **Close** Ã¢Â†Â’ `PATCH /api/v1/chat/admin/conversations/:id/status` sets status to `CLOSED`; reply box locks.
9. Closed conversations remain visible under the **All** filter and can be **Reopened** at any time.
10. See `ADMIN_ACCESS.md` for instructions on creating a staff account.

## Evidence Viewer (added 2026-08-08)

1. The backend implements full integration for the "Evidence Viewer".
2. Contains secure streaming of user KYC identity evidence and receipt image uploads from the internal Object Store to authenticated staff.
3. Added the `WalletTopUp` and `KycReviewEvent` models to accurately log and securely verify top-up requests and compliance audits.
4. Top-ups can now be reviewed manually, unlocking real funds into the wallet upon `APPROVED` status.

## KycQueue Redesign

1. The KYC identity review interface is now a two-pane layout, embedding the `EvidenceViewer` inline.
2. Compliance officers can now review resubmissions alongside full historical logs, automated Fayda/PEP checks, and visually cross-check the submitted Full Name and Document Number.
3. Automated SLA timers and granular rejection reasons (e.g., "Request clearer photo") improve staff efficiency.

## TopUpQueue Redesign (added 2026-08-09)

1. The receipt approval interface (`TopUpQueue`) is now a two-pane side-by-side layout, embedding the `EvidenceViewer` inline.
2. Staff can visually cross-check the user-submitted amount and reference number directly against the receipt image.
3. The expected destination platform account is explicitly shown to ensure funds are verified against the correct company account.
4. User top-up history (prior approvals and rejections) is shown inline to provide context on trusted vs. risky transactions.
5. Suspicious transactions (e.g. forged receipts) can now be explicitly "Flagged," routing them to the TransactionFlag/TMS compliance queue instead of just being silently rejected.
6. Approval actions include a strict confirmation modal before irrevocably crediting a user's wallet.

## Staff Dashboard Redesign (added 2026-08-09)

1. **Clickable Metric Cards & SLAs**: The top metric cards for Support, Receipts, Identity, and Disputes are now clickable, jumping directly to their respective queues. SLA aging timers (e.g., "< 1h", "24h") are displayed on each card, turning amber or red if queues become stagnant.
2. **Queue Scoping**: A "My Queue" vs "All Queues" filter has been added. As items are currently unassigned globally in the backend schema, the "My Queue" toggle behaves as a UI mock to showcase personal views pending future backend assignment logic.

## DisputeQueue Redesign (added 2026-08-09)

1. The DisputeQueue interface is now a two-pane layout, providing full inline context for mediators.
2. Mediators can view the original contract scope alongside the submitted deliverable (with inline viewer for URL-based deliveries).
3. Added \deliverableUrl\ to the \Milestone\ schema to track and present the submitted work during disputes.
4. Stage 2 Evidence statements from both client and freelancer are rendered inline as a chat flow.
5. Resolving a dispute provides a live, calculated preview of exact ETB amounts allocated to the freelancer and refunded to the client, factoring in the platform fee (7% platform commission + 0.5% payment/disbursement provider fee = 7.5% all-in, deducted from the freelancer's release) and estimated withholding tax (currently 0% while `TIN_FEATURE_ENABLED=false`).


## StaffCompliancePanel Redesign (added 2026-08-09)

1. Redesigned the TMS AML queue to feature dedicated visual blocks for STRUCTURING, VELOCITY, PASS_THROUGH, and WALLET_MISMATCH flags.
2. Compliance actions now strictly enforce a 10-character minimum for review notes, and demand a valid FIC reference number when filing an STR.
3. Replaced generic timestamp details with a critical 24-hour SLA countdown, aggressively flagging breached filing deadlines.
4. Integrated a new 'User Compliance History' sidebar, directly fetching past flags, current KYC Tier, and Wallet balance for holistic risk assessment during manual reviews.



## Updates
- 2026-08-10: Fixed Telegram bot webhook deletion issues in development mode, added a 'Open Yekis Jobs' persistent Web App Menu Button, and updated welcome translations to guide users to the app.

- 2026-08-10: Fixed malformed translation JSON causing 'errors_generic' bug in Telegram bot, and added Wallet tab to frontend Mini App navigation.

- 2026-08-10: Configured Telegram bot API properties (setMyCommands, setMyDescription, setMyShortDescription) and redesigned the /help command to provide an excellent 'BotFather-style' onboarding UX.

- 2026-08-10: Fixed root cause of 'errors_generic' bug Â— session initial function was incorrectly calling createRedisSessionStorage().read() asynchronously; replaced with synchronous createInitialSessionData(). Fixed ESLint errors: no-explicit-any in client.ts (added PaginatedResponse<T> generic type) and react-hooks/purity in StaffDashboard.tsx (pre-computed Date.now()). Added HTTPS guard on setChatMenuButton to skip Web App button in local dev.

- 2026-08-10: Fixed cascading TypeScript errors caused by the PaginatedResponse generic type change. Reverted component-specific endpoint return types back to 'any' to satisfy rigid prop expectations in KycQueue, TopUpQueue, and StaffCompliancePanel.

- 2026-08-10: Completely rewrote the Telegram Bot's i18n translation middleware. The @grammyjs/i18n plugin strictly required Fluent (.ftl) files and was crashing/ignoring the existing JSON locales. I built a custom middleware that synchronously loads the JSON locales, injects ctx.t correctly, and safely falls back without throwing TypeError: t is not a function.

- 2026-08-10: Stripped all emojis from bot language JSON files (en.json, am.json). Replaced the text 'Y' logo in the Mini App's welcome and crash screens with the official Yekis SVG logo.

- 2026-08-12: Merged Profile Feature Phase 1 fixes. Added cached KYC tier/status, lifetime net earnings, and gross spend to the `User` schema. Upgraded the contract lifecycle to rely on a synchronous `ContractStatus` determined by all milestones reaching a terminal state.
- 2026-08-21: Implemented end-to-end multi-user integration test suite (`simulated-negotiations-and-disputes.test.ts`) validating complete marketplace lifecycles: competitive proposals, contract generation, wallet-first escrow funding, milestone delivery, and all dispute resolution paths (mutual settlement, evidence & staff mediation queue claiming, and AACCSA arbitration awards).
- 2026-12-16: Every money movement now has a receipt the member can open, print and receive by email, all under one number. The wallet's **Statement** action is a **Receipt** action; the sheet prints a `YK-<TU|EF|MR|PY|RF|TX>-<YYYYMMDD>-<ref>` number derived from the ledger reference and the Addis Ababa business day (so it is identical on the screen, in the re-sent email and on the printed page, and no column or migration was needed). Receipts are emailed for top-ups (credited, rejected, failed), escrow funding, the client's debit, milestone release, gig order funded/completed, payouts settled/failed. `GET /api/v1/escrow/wallet/receipt?movementId=` serves the same document to the app and to any future client, owner-scoped so a counterparty cannot read the amount. The assistant gained a `RECEIPTS` intent and a rewritten `receipts-and-statements` article, so "where do I get my invoice?" is answered instead of being routed to top-up help.


## Fayda eSignet & Spec Alignment Update

- **eSignet Integration**: Fully replaced the generic Fayda KYC with a spec-compliant eSignet OIDC/PAR flow utilizing JWS signature validation.
- **Compliance Auto-Hold**: Integrated TMS with the wallet to freeze withdrawals when high-risk AML flags are created.
- **Circumvention Counters**: Automatically suspends users who attempt to share contact info 3 times.
- **VAT Tracking**: Enabled VAT computation (15%) on platform margins.
- **Deliverable & Evidence Hashing**: Implemented SHA-256 cryptographic hashing on uploaded job deliverables and dispute evidence bundles.
- **Marketing Footer Alignment**: Refactored the 5-column grid layout, standardized 38px column title baselines with the brand logo, eliminated asymmetric brand column padding, normalized button/link vertical heights with flex alignment, and restored the bottom border divider.
- **Telegram Mini App Stability & Top-Up**: Routed Telebirr checkout through `Telegram.WebApp.openLink` to eliminate `ERR_UNKNOWN_URL_SCHEME` crashes, auto-settled sandbox mock top-ups, and restored MinIO container and `marketplace-dev` bucket to resolve universal `INTERNAL_ERROR` 500s across uploads and reads.
- **Mini App Space Management & Telebirr Dialog**: Removed the 3 onboarding badges per user feedback, gave the Mini App home screen generous header (38px) and footer (52px) breathing space, placed contents freely with comfortable 20px touch-friendly role cards and 48px icons, standardized the Telebirr commodity title to `Yekis Escrow - Top-up ETB {amount}`, and added an in-app Telebirr modal with instant sandbox simulation to bypass Ethio Telecom sandbox MSISDN limitations.
- **Desktop Auth Screen 100vh Fit & Redesigned Consents**:
  - Replaced the 4 sprawling vertical checkboxes with a compact single-line agreement and an expandable `Options ▾` disclosure for optional telemetry/marketing preferences, reducing vertical height by >110px.
  - Made Terms of Service & Privacy Policy clickable and expandable via in-page overlay modals, preventing page reload or lost input fields.
  - Removed top-right logo badge in auth card header per user request, keeping a distraction-free clean typography header.
  - Fixed login screen alignment collision: moved "Forgot your password?" up into the Password label row, eliminated negative margins on submit, and centered social login buttons without overlap.
  - Placed Phone and Date of Birth into a side-by-side 2-column grid and locked the desktop layout to `height: 100vh; overflow: hidden;` so users never need to scroll down/up to log in or register.

- **Cross-Section UI & Alignment Polish (Client, Freelancer, Wallet & Verification)**:
  - **Freelancer Workspace & Opportunities**: Added live search filtering for open briefs by title or keyword; replaced raw JSON milestones with styled milestone breakdown cards showing title, due date, and ETB amounts; added direct "Apply" button on job cards; added clean status badge indicators on freelancer proposals with responsive "Withdraw" actions.
  - **Client Workspace & Job Postings**: Enhanced client's published job cards to show full budget range (ETB min – max), category, deadline, and proposal count pill; styled incoming proposal rows with flex distribution, badged proposal statuses (Accepted, Rejected, Submitted), and non-overlapping action buttons (Shortlist, Accept, Reject).
  - **Client Job Brief Form**: Expanded the "Title" field to span 2 columns in the 3-column `form-grid`, eliminating the awkward blank grid slot next to Category; aligned the "Publish job" button with proper top margin and auto-width.
  - **Wallet Layout & Top-Up**: Initialized `showTopUp` to open automatically for Clients; updated `.payment-account` to horizontal flex alignment (`display: flex; align-items: center; gap: 16px;`) so Telebirr and CBE logos sit beside account details instead of awkward vertical stacking; transitioned `.browser-topup-fields` to 2-column grid with mobile single-column fallback; refined Instant Checkout into a centered, balanced container.
  - **Verification & KYC**: Set verification form and Tier 2 forms to balanced 2-column grids with full-width file dropzones, eliminating empty grid gaps.
  - **Landing Page Marketplace Roles**: Balanced "For clients" and "For freelancers" cards with `flex-direction: column; justify-content: space-between;` and bottom-pinned CTA buttons.
  - **Settings**: Added proper spacing and auto-width to the Sign Out button.
  - **Profile Edit Page Alignment Redesign**:
    - Replaced the unstyled `PublicProposersPrivate` inline text block with a 3-card responsive grid selector showing title and clear descriptions for Public, Clients Only, and Private visibility.
    - Fixed the displaced "Available for Work" checkbox by replacing it with a styled card featuring a modern iOS-style toggle slider on the right.
    - Formatted Additional Skills tags into interactive toggle pills with hover effects, active emerald styling (`var(--color-primary)`), and clean wrapping.
    - Organized the form into clean sections (Personal Details, Skills & Expertise, Preferences) divided by subtle borders.
    - Set the First Name and Last Name inputs into a balanced 2-column grid (`form-row-2col`).
- **Operations Workspace (Staff Dashboard) Layout Fix**:
  - Eliminated the broken side-by-side flex container (`.staff-dashboard-top-section`) that previously crammed `StaffCompliancePanel` into a 25% column alongside the 4 metric cards, causing search and filter dropdowns to clip and creating a window-wide horizontal scrollbar.
  - Converted the Overview page to a vertical stack (`.staff-overview-layout`):
    - **Top Row**: 4 metric cards (`.staff-metrics`) now span the full available width in an executive 4-column grid (`repeat(4, 1fr)`).
    - **Bottom Section**: `StaffCompliancePanel` (Transaction Monitoring & AML Queue) now occupies full width, giving `QueueControls` (search, status, flag type, refresh, pagination) ample room to display without clipping.
  - Implemented responsive two-pane grid styling for `.dispute-queue-container` (`360px minmax(0, 1fr)` on desktop, single column on smaller viewports) and styled `.staff-queue-card` and `.staff-queue-list`.
  - Added `overflow-x: hidden;` to `.staff-shell` and `.staff-main` to permanently prevent horizontal overflow.
- **Auth Screen Interactive Pixel Field**: Replaced the indicator-card treatment on the left-panel auth visual with a continuous, irregularly distributed real-pixel composition:
  - **Status cards removed**: The three-number metrics row, the "Milestone delivered / Contract signed / Escrow funded" activity feed and the trust badges are removed, along with their `authVis` copy keys in all four language dictionaries. The headline, subtitle and the two `01` / `02` proof lines remain the foreground content.
  - **Continuous irregular real-pixel canopy**: A unified, crisp-edged SVG pixel matrix (`70 × 43` grid with `shapeRendering="crispEdges"`, zero border radius, no fractional scale distortion) spans continuously across the upper and upper-right zone — sloping diagonally below the "Back to Home" control, clearing the Yekis logo and headline, and curving beneath the orbital centerpiece. Two octaves of deterministic 2D value noise create organic clusters, stepped ridges, and scattered frontier pixels that never reshuffle between renders.
  - **Pointer parallax**: A single passive, rAF-throttled `pointermove` listener writes normalized `--auth-px` / `--auth-py` values onto the art stage. The pixel field, orbit, and cursor glow translate via compositor-friendly transforms at different depths.
  - **Orbit, reduced motion, and scroll enhancement**: A slow orbit (rings, rotating arc, satellites and core), two aurora blobs, a masked grid mesh, and a sweep replace the old dot texture. On short viewports where `.platform-auth` becomes the scroll container, `@supports (animation-timeline: scroll())` ties the orbit and pixel field to `scroll(nearest block)`. Continuous animations are opted into only under `@media (prefers-reduced-motion: no-preference)`, and layout geometry remains theme-invariant.
- **Proper Google Login Button**: Restored the Google, Apple, and Facebook social sign-in buttons to a compact, single-row layout of small circular icons (`type: "icon"`, `shape: "circle"`) to save vertical space and maintain a clean login form aesthetic.
- **Chat System Fix & Role-Based Redesign**:
  - **Layout & Horizontal Clipping Fix**:
    - Resolved the horizontal clipping bug where `scrollIntoView()` scrolled the parent workspace container horizontally by ~180px, cutting off the left half of the sidebar (hiding "Messages", avatars, search box, and filter tabs).
    - Switched to container-scoped vertical scrolling (`messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight`), ensuring only the messages feed scrolls vertically without displacing parent elements.
    - Added `min-width: 0`, `overflow-x: hidden`, and adjusted grid columns (`290px minmax(0, 1fr)`) across `.chat-workspace`, `.chat-sidebar`, and `.chat-window`.
    - Removed the redundant `"Workspace Messages"` top toolbar header to give the chat workspace full vertical viewport height.
  - **Role-Aware Chat Experience (Client vs Freelancer)**:
    - Wired `role={platformRole as "CLIENT" | "FREELANCER"}` into `<ChatWorkspace>`.
    - Added role-specific sidebar subtitles ("Your project discussions" for Clients vs "Client conversations & proposals" for Freelancers).
    - Added role-tailored empty states for threads and no-active-chat screen.
    - Updated New Chat Modal: Clients see "Freelancer Email or User ID" with project brief placeholders, while Freelancers see "Client Email or User ID" with proposal placeholders.
    - Applied distinct color-coded badges to conversation threads: Blue for `CLIENT`, Emerald for `FREELANCER`, Purple for `SUPPORT`.
  - **Context-Aware YekisBot AI Co-Pilot & Smart Replies**:
    - Overhauled backend `generateSmartReplies` in `chat.service.ts`:
      - For Support tickets: Suggests support-focused questions (wallet/payout help, contract queries, identity verification) for users, and staff greetings/escalation responses for staff. Completely eliminated out-of-place freelancer responses ("How can I help with your project?") when users contact Support.
      - For Direct conversations: Role-tailored replies for Clients (asking availability, requesting scope review, approving milestones) versus Freelancers (sharing availability, proposing timeline, confirming deliverables).
    - Contextualized composer placeholder: Shows "Describe your question or issue..." for Support vs milestone-specific prompts for direct negotiation.
    - Hid the "Extract Deal" button on official Support conversations (deal extraction is strictly scoped to client ↔ freelancer contract negotiation).
- **Admin Dashboard Accessibility, Authentication, and Support Chat Delivery**:
  - **Sidebar Scroll Accessibility**:
    - Fixed the inaccessible sidebar items when accordion groups (CASES, FINANCE, OPERATIONS, USERS, ADMINISTRATION) are expanded.
    - Updated `.staff-sidebar` with strict viewport containment (`overflow: hidden; max-height: 100vh; box-sizing: border-box`).
    - Configured `.staff-sidebar .sidebar-nav` with `flex: 1 1 0; min-height: 0; overflow-y: auto; overflow-x: hidden;` and slim custom scrollbars, allowing the navigation links to scroll independently while keeping the brand header and user profile fixed at top.
    - Added `flex-shrink: 0; margin-top: auto;` to `.sidebar-logout` so the "Sign out" button stays neatly accessible at the bottom of the sidebar.
  - **Admin Dashboard "Unauthenticated" & Login Rate Limit Lockouts**:
    - Identified that `adminRouter` in `admin.routes.ts` lacked `requireAuth` middleware, leaving `req.user` undefined and causing all admin endpoints (`/api/v1/admin/dashboard/summary`, `/api/v1/admin/audit-logs`, etc.) to reject with `401 {"error": "Unauthenticated"}`.
    - Mounted `adminRouter.use(requireAuth)` at the router level so `req.user` is reliably populated before permission checks execute.
    - Diagnosed the login `UNKNOWN_ERROR` as an HTTP 429 Too Many Requests response caused by background dashboard polling exceeding the legacy 300-request/15-minute limit.
    - Increased generic `/api` rate limiting in `app.ts` to 2,000 requests per 15-minute window in production (and 10,000 in development), configured structured JSON rate limit error payloads (`{ error: "TOO_MANY_REQUESTS", message: "..." }`), and added graceful 429 handling with non-JSON fallback in `client.ts`.
  - **Landing Page Floating Support Chat ("Need Help") Delivery**:
    - Resolved the issue where inquiries sent from the floating chat widget on the landing page failed to reach the support desk.
    - In `chat.service.ts`, expanded `pickAvailableStaff()` to select from all operational staff roles (`SUPPORT`, `ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_OFFICER`).
    - Added the assigned staff member directly to conversation participants upon guest ticket creation, and wired `notifyStaffOfEvent` so in-app notifications and alerts are dispatched to all staff in real time.
    - Updated `getConversationAccess()` and `chat.routes.ts` so all staff roles can view, claim, and reply to open support tickets without being blocked by 403 Forbidden errors.
    - In `LandingPage.tsx`, updated the floating chat widget to persist `guestConversationId` in component state, enabling continuous conversation and follow-up messaging even after initial email submission.

## Operations Console v2 (added 2026-10-03)

The staff dashboard was rebuilt as a single console at `apps/frontend/src/pages/ops/`, replacing `StaffDashboard.tsx` and the eight `Admin*Page.tsx` files (nineteen components retired in total). `FullPlatformApp.tsx` mounts it for any account with a `staffRole`. This supersedes the earlier "Staff Dashboard Redesign" and related sections above, which described the previous arrangement.

**Entry point.** `if (user?.staffRole) return <OpsConsole user={user} onExit={logout} />;`

### Navigation and gating
- **Unified CSS Grid shell & collapsible sidebar**: desktop sidebar (`256px minmax(0, 1fr)`), collapse toggle in the sidebar brand row (persisted via `ShadcnLayoutContext`), and overlay drawer below `1024px`, plus a mobile bottom nav carrying the first four permitted items.
- Sidebar groups: **Overview** (Command Center) - **Cases** (Support Desk, Dispute Mediation, Risk and Fraud) - **Review Queues** (KYC Reviews, Profile Reports, Gig Moderation, Receipts) - **Financial** (Contracts, Payments, Payouts, Escrow, Reconciliation, Tax Reports, Ledger, Reports) - **Administration** (Users, Staff and Roles, Featured Talent, Telegram Bot, Audit Logs, System Health) - **Account** (My Profile).
- Entries are filtered by `opsPerms.ts`, which fetches `GET /admin/permissions/matrix` and resolves the signed-in `staffRole` against it. Both `/admin/*` and staff module routers (`kyc`, `tms`, `topups`, `finance`, `featured`, `bot`, `staff/reports`) enforce granular `requirePermission(...)` on the backend (`chat/admin` uses `requireStaffRole` across support-capable roles) - the console only hides links a reviewer cannot open. A deep link into a forbidden page falls back to the first permitted page.
- Sidebar badges count open work per queue. The header also carries a working notifications popover (`GET /notifications`, mark-read via `POST /notifications/:id/read`) and the light/dark toggle.

### Finding things
Every table page searches and pages **on the server** (`page`, `limit`, `q`, plus endpoint filters including `recStatus` on `/admin/reconciliation` and status/reason/search on `/staff/reports`) with a 350ms debounce, and the pager shows real totals. `audit-logs` also searches on the server (`q` matches the event, entity, action, actor, user id or IP address); its API additionally supports `from`/`to` date bounds, although the console does not currently expose date controls.

### Command Center
1. **Stat cards** - expandable interactive `.sh-kpi-card` tiles (Escrow, Disputes, Payouts, Compliance Queues) matching Client/Freelancer styling and backed by live `dashboard/summary`, SLA, payout, and compliance data with drill-down links (no fabricated trend percentages).
2. **Action Center** - ranks live work by severity: breached dispute SLAs, then critical/high risk flags, failing health checks, recon mismatches, pending payouts, KYC queue, profile reports. Each directive opens the relevant page with the record focused.
3. **Charts** - inbound escrow funding, payout disbursements, escrow custody allocation, live queue workload, and trailing 6-month platform/rail volume from `admin/reports/summary` (smooth SVG Bezier curves & stacked bars scaled adaptively from minor units into `ETB`/`K`/`M`, plus explicit `.sh-chart-empty` states when idle).
4. **Recent activity** - newest audit events from `dashboard/summary.recentActivity`.

### Review queues (hotkeys enabled)
- **KYC Reviews** (`/kyc/review-queue`): up/down to move, `A` to approve, `R` to focus the rejection reason. Documents open through a 300-second signed URL from `GET /kyc/documents/:id/url`; decision history from `GET /kyc/:userId/history`.
- **Dispute Mediation** (`/disputes/staff/queue`): the four KPI cards (**Matching disputes**, **On this page**, **Escrow in view**, **SLA breached**) filter the queue when clicked; search, the **All stages** filter and refresh sit above a table (**Dispute**, **Stage**, **SLA**, **Opened**, **Escrow**, per-row **Review**). A case shows its breadcrumb, stage/SLA labels and held escrow, then the scope & terms card and the evidence statements on the left, and the mediation resolution (outcome, server-authoritative split preview, recommendation) plus the claim / add-evidence / escalate / send-to-arbitration workflow on the right; **Confirm Final Resolution** or **Record Arbitration Award** sits in a sticky decision bar, and `↑`/`↓` move between cases. Statuses are bold text only — no status pills.
- **Profile Reports** (`/staff/reports`): resolve as no-action / hide / ban, plus the featured-carousel refresh.
- **Receipts** (`/wallet/topups/queue`): approve, reject, or flag a manual transfer. Flagging raises a `STAFF_FLAGGED` transaction flag that then appears under Risk and Fraud.
- **Risk and Fraud** (`/tms/queue`): the four KPI cards (**Awaiting review**, **Critical alerts**, **STR overdue**, **STR filed**) show the whole queue's count and week-over-week change and filter the queue when clicked. Search by email/phone/UCID, rule type, status and refresh sit above the table; each row opens with **Review**. A flag opens a case workspace with its masked rule evidence, user context, activity timeline and review notes beside the member's support thread; the officer can send a first message (or continue an existing one) without leaving the case, then file an STR, dismiss, credit a late top-up, or lift the hold. The desktop decision bar sticks above the floating launcher; below 720px it scrolls with the case. Statuses are bold text only — no status pills.

### Carried over from the previous dashboard
Support inbox, receipt review, audit log browser, and Admins and Permissions - the last now rendering the **real** permission matrix from the backend instead of the invented one the old page displayed. Role changes accept "No console access" to demote an account. These surfaces use the console's own patterns: the two-pane `queue-wrap` / `q-card` / `queue-detail` layout (still used by KYC Reviews, Gig Moderation and the financial workbenches; Dispute Mediation, Support Desk, Risk & Fraud and Profile Reports have moved to the queue + case design), inline `expand-row` decisions (Receipts mirrors Payouts), and the `Kv` stat strip, `Empty`, `Banner` and `FilterSelect` primitives shared across every table page.

### Staff actions, and what each one hits
| Surface | Actions | Routes |
|---|---|---|
| Users | open profile, suspend, reinstate, force KYC re-review (the marker and request audit commit first, then a transactional notice is attempted only when `emailVerifiedAt` is non-null and the address is non-empty and non-erased; `KYC_FORCED_REREVIEW_EMAIL_SENT` / `_FAILED` / `_NOT_ATTEMPTED` records the outcome with a stable `reasonCode`, and failure does not undo the review), send one targeted message, and (full-access roles only) close/erase an account with a mandatory reason and structured blockers | `GET /admin/users/:id`, `POST /admin/users/:id/suspend`, `/unsuspend`, `/force-kyc-rereview`, `POST /admin/users/:userId/message`, `DELETE /admin/users/:userId` |
| KYC | view signed documents, decision history, verify / reject / request clearer | `GET /kyc/documents/:id/url`, `GET /kyc/:userId/history`, `POST /kyc/:userId/review` |
| Disputes | claim, add evidence, escalate stage, send to arbitration, resolve, record stage-4 arbitration award (split preview computed server-side) | `POST /disputes/:id/claim`, `/evidence`, `/escalate`, `/arbitration`, `/resolve`, `/arbitration-award`, `POST /admin/disputes/:id/split-preview` |
| Risk | inspect rule payload, message the member to confirm a detail, file STR (optionally suspending the account), dismiss, lift hold | `POST /tms/:flagId/file-str`, `/dismiss`, `POST /tms/users/:userId/lift-hold`, `GET /chat/admin/users/:userId/thread`, `POST /chat/admin/conversations/message-user` |
| Payouts | confirm / fail settlement with provider ref or failure reason | `POST /admin/payouts/:payoutId/settle` |
| Receipts | approve, reject, flag as suspicious | `POST /wallet/topups/:id/approve`, `/reject`, `/flag` |
| Staff | change role, remove console access | `POST /admin/staff/:userId/role` |
| Profile reports | no-action / hide / ban, refresh featured carousel | `PATCH /staff/reports/:id`, `POST /featured/staff/refresh` |
| Support | reply, attach files, close, reopen | `POST /chat/conversations/:id/messages`, `/chat/upload`, `PATCH /chat/admin/conversations/:id/status` |
| Telegram Bot | start polling, stop bot, delete webhook; compose, test, send and cancel broadcasts | `POST /telegram/start-polling`, `/telegram/stop`, `/telegram/delete-webhook`, `GET/POST /broadcasts`, `POST /broadcasts/:id/test`, `/send`, `/cancel` |

Evidence is genuinely real: the viewer exchanges a `KycDocument` id for a 300-second signed URL and renders what the object store returns, and a milestone deliverable opens from its stored `deliverableUrl`. There are no mock documents anywhere in the console.

### Data layer
`opsApi.ts` is an adapter over the shared `api` client (Bearer auth, `/api/v1`, automatic refresh, `strictErrors: true` for live staff paths) - not a second HTTP client. The console was authored against a planned `/admin/*` surface that does not exist; the mapping table is documented in `apps/frontend/src/pages/ops/README.md`. `soft()` in `opsApi.ts` suppresses only expected `403` role denials on aggregate sub-calls unless explicitly requested, so unexpected API failures surface visibly instead of rendering empty queues.

### Accessibility
`--ops-text-3` is tertiary text (timestamps, table sub-labels, hints) used by 27 rules. Both themes are tuned to clear WCAG AA (>=4.5:1) against the panel *and* the tinted `--ops-primary-soft` row background: `#646e7b` in light, `#8492a6` in dark. An earlier light-mode value measured only 2.65:1 - legible on the dark theme, invisible on the light one.

### Fixed along the way
- `getProfileReports`, `resolveProfileReport`, and `refreshFeaturedCarousel` all pointed at routes that do not exist (404). Profile moderation and carousel refresh were silently dead; all three now hit their real endpoints.
- Contract and user detail load on demand rather than per-row, removing an N+1 request fan-out from those pages.
- List pages searched and filtered a fixed 100 rows in the browser, so anything outside that window was invisible and the pager never moved. Search, filters and paging now run on the server.
- Filter option lists had drifted from the API: escrow offered "PENDING" (rejected by `/admin/escrows`) and `M_PESA` was missing from every rail filter.
- Contracts "Export CSV" and Reports "Download" had no handler. Both emit real CSV of the rows on screen.


---

### Wallet & Payouts: Transaction Movements & Activity Details
- **Overview & Reconciliation**:
  - The "Wallet & Payouts" workspace tab now includes a comprehensive **Transaction Movement Details** section powered by `GET /api/v1/escrow/wallet/transactions`.
  - Aggregates verified double-entry journal entries from `LedgerAccount` (`2100-USER-${userId}`) and reconciles them with in-flight or manual top-up requests (`WalletTopUp`) and pending withdrawal payouts (`PayoutTransaction`).
- **Key Features**:
  1. **Financial KPIs**: Real-time totals for Total Inflow (ገቢ), Total Outflow (ወጪ), Pending Settlements, and Total Ledger Movements.
  2. **Multi-Rail Categorization & Filters**: Quick-filtering by All Movements, Money In, Money Out, Top-Ups, Payouts, and Escrow Operations, plus status dropdowns (`COMPLETED`, `PENDING`, `PROCESSING`, `FAILED`) and instant search across references, contract titles, counterparty names, and notes.
  3. **Voucher & Movement Detail Modal**: Clicking any transaction movement launches an inspection modal detailing Gross Amount, Platform Fee (7%), Net Settlement, Provider Rails (`TELEBIRR`, `CBE_BIRR`, `M_PESA`), Reference IDs (with 1-click clipboard copy), and counterparties.
  4. **Fiscal Receipt Integration**: Directly connected to `FiscalDocumentSheet` to generate official, bilingual (Amharic/English) AACCSA-compliant electronic receipts (`YKS-TX-...` / ደረሰኝ) with TIN and VAT breakdown.


---

### Escrow Funding And Release (Client to Freelancer)
- **Escrow-First Architecture**:
  - When a project milestone or gig order is paid by the client (`fundMilestoneFromWallet` / `fundGigOrderFromWallet`), funds are debited from the client's wallet and placed in **escrow**: the milestone or gig order transitions to `ESCROW_HELD`, and `releasedAt` stays null.
  - The freelancer is **not** credited at funding time. The money is released — and the freelancer credited — only when the client accepts the delivery, when the 7-day auto-release window expires, or when a staff member resolves a dispute.
  - The delivery/submission step, the 24-hour warning before auto-release, and the dispute window all apply exactly as they do on the external-payment path. The funding **source** never changes the lifecycle.
  - Sibling milestones are evaluated via `checkAndUpdateContractCompletion` so contracts advance to `COMPLETED` seamlessly once every milestone reaches a terminal state.
- **Double-Entry General Ledger Integrity**:
  - Funding posts the `ESCROW_FUND` journal (client wallet -> escrow pool) in the atomic database transaction. The matching `MILESTONE_RELEASE` journal (escrow pool -> freelancer wallet, less platform fee and withholding) is posted by the release path, not by funding, so the chart of accounts and the user's `2100-USER-${userId}` ledger accounts remain in balanced equilibrium.
- **Release Paths**:
  - `acceptMilestone` releases a `SUBMITTED_FOR_REVIEW` milestone on the client's explicit acceptance.
  - The auto-release worker releases a `SUBMITTED_FOR_REVIEW` milestone when the 7-day window expires, unless a dispute was raised first.
  - A staff dispute resolution releases from `DISPUTED`.
  - `ESCROW_HELD` and `WORK_IN_PROGRESS` are **not** release entry states: paying out from them would skip the delivery and the client's acceptance.


---

### Settings & Account Governance Workspace
- **Overview**:
  - Replaced the placeholder settings view with a full-fledged, 5-tab user settings workspace (`apps/frontend/src/SettingsWorkspace.tsx`) mounted in `FullPlatformApp.tsx`.
- **Security & Password Tab**:
  - Password change with Argon2id hash verification on backend (`POST /api/v1/auth/change-password`).
  - Strict strength validation: 8+ characters, uppercase, lowercase, numbers, and symbols.
  - Multi-session rotation option: "Sign out of all other devices" invalidates prior JWT refresh tokens by incrementing `sessionVersion` while minting fresh session credentials for the current client tab.
  - Active session monitoring and one-click remote session revocation (`POST /api/v1/auth/revoke-sessions`).
- **Preferences & Localization Tab**:
  - 4 languages supported: English (`en`), Amharic (`am`), Oromo (`om`), and Tigrinya (`ti`).
  - Live frontend i18n context switching with persistent backend profile sync (`PATCH /api/v1/users/me/profile` with `languagePreference`).
  - Timezone selector with East Africa Time (`Africa/Addis_Ababa`, UTC+3) as default.
  - Theme toggle (Dark / Light mode) with strict theme geometry parity.
- **Notifications Tab**:
  - Granular notification channels: Escrow and milestone releases, proposal submissions, direct chat messages, and security audit events.
  - Configurable in-app and SMS alert toggles.
- **Privacy & Marketplace Visibility Tab**:
  - Available for Work toggle (controls marketplace presence).
  - Directory visibility mode selector (Public, Proposers Only, Private).
- **Data Management & Danger Zone Tab**:
  - Personal Data Archive export (`GET /api/v1/users/me/export`) providing machine-readable JSON archive of user account, KYC records, transactions, wallet summary, notifications, and audit log events in compliance with data privacy regulations.
  - Session sign-out and regulatory retention disclosure (statutory 10-year financial retention under Ethiopian law).


---

### Alert Card Size & Roundness Refinement
- **Compact Layout & Sizing**:
  - Reduced vertical and horizontal padding from bulky `p-3.5` (14px) to compact `px-3 py-1.5` (6px top/bottom, 12px left/right).
  - Scaled status icon avatar down from `size-8` (32px) to `size-6` (24px) with `size-3.5` (14px) inner vector icons.
  - Overall alert card height reduced from ~60px to ~36px, producing a sleek, unobtrusive notification bar across all workspace workflows.
- **Architectural Corner Roundness**:
  - Decreased border-radius from bulbous `rounded-xl` (18px) to crisp, subtle `rounded-[6px]` (matching standard card and container geometry).
  - Avatar badge corners aligned to matching `rounded-[5px]`.
- **System-Wide Application**:
  - Applied across `apps/frontend/src/components/ui/alert.tsx`, `WorkflowWorkspace.tsx`, `SettingsWorkspace.tsx`, `BrowserWallet.tsx`, `ChatWorkspace.tsx`, `PhoneVerification.tsx`, and ops monitoring pages.

---

### Yekis Guide: Contextual User Navigation & Product Tour System
- **Global Help Menu & Welcome Bar (`FullPlatformApp.tsx`, `GlobalHelpMenu.tsx`, `GuideContext.tsx`)**:
  - Added a Help (`?`) entry point in the topbar (`Shift+?` shortcut support) presenting **Take a Product Tour / Restart**, **Explain This Page**, **Browse Help Documentation**, **Keyboard Shortcuts**, and **Contact Support**, plus a non-intrusive dismissible first-visit welcome bar (`FirstVisitWelcomeBar`).
- **12-Module Interactive Product Tours & Contextual Help (`ProductTourOverlay.tsx`, `ContextualHelpTrigger.tsx`, `guideConfig.ts`)**:
  - Added viewport-clamped spotlight tours keyed by stable `data-tour` attributes across Overview, Jobs, Proposals, Gigs, Contracts, Escrow, Wallet, Messages, Profile, Disputes, KYC Verification, and Settings, with cross-view switching (`Analytics <-> Pipeline Table`) and graceful handling of role-gated or unmounted targets.
  - Added inline `?` contextual triggers on Dashboard KPIs, Escrow Inflow & Released Payouts, Payment Rail Settlement Mix, Pipeline stages, Kanban board, Operations Data Table, Calendar, Wallet financial actions, Escrow actions, Contract management, Job publishing, Proposal pipeline, Disputes, and Fayda KYC.
- Each popover is bound to the trigger instance that opened it (`activeContextualHelpTriggerId` from `useId()`), so a help item anchored by two headings — Wallet's "Withdraw earnings" and "Top up your wallet", or Proposals' hiring pipeline and my proposals list — renders one card at the clicked anchor instead of one card per anchor.
- **Per-User Backend Persistence & Tenant Isolation (`guideProgress.service.ts`, `profile.routes.ts`, `guideStorage.ts`, `SettingsWorkspace.tsx`)**:
  - Persisted guide progress per user (`User.guideProgress` JSONB) via authenticated `GET/PATCH/DELETE /api/v1/users/me/guide-progress` endpoints, included it in PDPP export/erasure (`privacy.service.ts`), scoped browser storage by `(tenantId, userId)`, and added per-module tour restarts and full reset controls in Settings -> Preferences.

---

### Milestone & Deliverable Kanban Pipeline Enhancements
- **Consistent Column Geometry, Collapsible Stages & Intentional Horizontal Scrolling (`KanbanBoardView.tsx`, `shadcn-dashboard.css`)**:
  - Fixed desktop expanded column width (`284px`) with `scroll-snap-type: x proximity`, scroll-driven edge fade masks (`animation-timeline: scroll(self inline)` with `IntersectionObserver` sentinel fallback), explicit horizontal scroll left/right controls, and per-column collapse/expand rails (`56px` wide vertical stage strip with task & overdue counts, plus **Collapse empty** / **Expand all** actions).
- **Multi-Dimensional Filtering, Meaningful Counts & Overdue Indicators (`KanbanBoardView.tsx`, `MarketplaceShadcnDashboard.tsx`, `escrow.service.ts`)**:
  - Extended `GET /api/v1/escrow/milestones` (`contract.clientName`, `contract.freelancerName`, server-computed fee fields, and contract signature flags) so the Kanban board projects live server escrow state with filters for **Client**, **Freelancer**, **Contract**, **Priority**, **Overdue only**, and free-text search.
  - Displays visible vs. total board counts, per-column task counts (including filtered `X of Y` counts), bold crimson overdue indicators (`Overdue Nd` / column overdue totals, `Due today`, `Due in Nd`) computed in `Africa/Addis_Ababa`, and actionable empty-stage guidance linking to **Open Contracts**, **Open Escrow Center**, or **Clear filters**.
- **Inline Task Details Dialog (`KanbanBoardView.tsx`)**:
  - Clicking any milestone card or its view button opens a native `<dialog>` (`showModal()`, `closedby="any"` with pointer fallback, `overscroll-behavior: contain`) to inspect contract/client/freelancer/rail metadata, role-appropriate server fee breakdowns, escrow timestamps, deliverable links, and real role-gated actions (**Fund Milestone**, **Review & Release**, **Submit Delivery**, **Dispute**, **Open in Escrow Center**, **Open Contracts Workspace**) without leaving the board.

---

### Client Dashboard Fix & Redesign (2026-11-27)
- **Server Fee Truth & Safe Confirmations**: Dashboard and Pipeline surfaces read server-computed fees (`calculateFees()`, `GET /api/v1/escrow/fee-config`) and wrap contract acceptance, milestone funding, and fund release in native `<dialog>` confirmations (`ConfirmActionModal`) stating exact amounts and effects (`Contracts` only records signatures; `Escrow Center` owns fund/release/dispute actions).
- **Onboarding, Wallet Method Discovery & Reminders**: First-run Client accounts see `FirstRunChecklist` (with a persisted Settings toggle), upfront KYC verification prompts before brief creation, `GET /api/v1/wallet/topups/methods` driving Telebirr Instant vs Manual Transfer default selection and status timelines, `Needs your attention` actionable milestones, Calendar-only `WorkspaceReminder` CRUD, server-persisted `SavedTalent` bookmarks, grouped sidebar navigation, and a 2-way `Client`/`Freelancer` switch for dual-role users.

---

## Broadcast Center (added 2026-12-01; channel publishing 2026-12-02; email 2026-12-02; SMS 2026-12-14)

Staff with `bot.manage` (SUPER_ADMIN or ADMIN) open **Administration → Telegram Bot**. The page has two tabs. **Status** keeps the telemetry cards and the Start polling / Stop bot / Delete webhook controls. **Broadcasts** is the composer.

Every broadcast chooses any combination of four **destinations**: **Bot users** (the audience below), a **Telegram channel**, **Email** and **SMS**. At least one is required. The channel list is the server’s `PUBLISHING_ALLOWED_CHANNELS` allow-list and only appears when `PUBLISHING_ENABLED=true`; the bot must be an administrator of the channel. **Email** is offered only when SMTP or the Brevo API is configured. **SMS** is offered only when one supported provider has its complete credential set; an explicit `SMS_PROVIDER` with incomplete credentials fails closed rather than falling back to another gateway, and the server refuses to queue SMS without a provider. These are configuration checks, not live reachability probes: they do not prove that a provider is online or that a handset/inbox received a message. An SMS is recorded `SENT` only when the selected provider gives its specific acknowledgement; an HTTP 2xx alone is not acceptance.

### Starting from a known message
The **Common messages** picker groups eight prepared announcements: a new release, updated terms, updated privacy policy, fee changes, a new feature, scheduled maintenance, a security notice and a welcome. Choosing one and pressing **Use template** fills the internal name, heading, body, email subject, optional link and button label, and the intended audience. The copy is ordinary editable text — update names, dates and links before sending. A template never changes which destinations are ticked and never sends anything by itself.

### Writing and checking a message
1. The composer starts empty. The internal **name** is only for the library; members never see it. Choose an **audience** — Everyone, Clients, Freelancers, Staff or KYC verified — and the reach card shows the Telegram, email and SMS counts that audience resolves to right now. Telegram counts require a linked chat; email counts require a verified address that has not opted out of broadcast email; SMS counts require a verified phone that has not opted out of broadcast SMS. The two opt-outs are independent. Suspended accounts and support-widget guest identities are never counted.
2. Write an optional **heading** (rendered bold by the platform) and the **body**. The character counter measures visible text: 4,096 characters normally and 1,024 once an image URL is set, because Telegram treats an image message as a caption. When SMS is selected, a separate visible-copy budget applies: heading, body and the optional public link must fit 1,600 characters. The signed opt-out line is added only to a real SMS and is not counted in that visible budget.
3. When **Email** is ticked, write an **email subject** (up to 160 characters). If it is left blank the heading, then the internal name, becomes the subject.
4. Optionally paste an **image URL** and one **button URL/label**. The Telegram preview bubble updates as you type and shows the heading, line breaks, image and button in the order Telegram will render them. The SMS preview is plain text: no markup is interpreted, and a real message shows the **Stop SMS announcements** link.
5. **Save draft** creates the row (`DRAFT`). **Send test to me** saves pending edits first, then sends the persisted content to the signed-in admin’s own linked Telegram chat, verified email address and/or verified, non-opted-out phone, whichever destinations are selected. An SMS test requires a configured provider, prefixes its first visible line with `[Test]` (whether that line is a heading or the body) and deliberately carries no opt-out token. `smsSent: true` means the provider accepted the request, not that the handset received it. If no selected test destination succeeds, the console explains exactly which destination was unreachable.

### Sending, watching, stopping
- **Send** saves, then opens a confirmation naming the Telegram, email and SMS counts and the channel, and stating that delivered messages cannot be recalled. Confirming claims the draft (`SENDING`), records the audience counts, writes the SMS recipient/phone snapshot and queues one job on the `telegram-broadcasts` worker; if Redis rejects the job, one transaction restores the draft and deletes the snapshot. A channel-only broadcast records zero member recipients and posts once; a broadcast with several destinations posts to all of them in the same run. The worker re-resolves the Telegram and email audiences and refreshes those counts when it starts, but it never re-resolves SMS: it claims the durable queue-time snapshot rows and `smsRecipientCount` stays that snapshot size. The route requires a sign-in within the last ten minutes; a stale session is explained as “sign in again”, not as a generic failure.
- The delivery log shows Telegram, email and SMS recipient/delivered/failed/remaining counters (dashes for a destination that was not selected), the channel outcome and an **Open post** link when Telegram returned a message id, plus failed-recipient lists and their reasons. The SMS counters come from the durable queue-time `BroadcastSmsDelivery` snapshot (`smsRecipientCount` stays the snapshot size); the list shows provider evidence and distinguishes provider failures, final compliance skips, cancellation closures and unconfirmed sends. While the run is `SENDING` the panel polls every four seconds.
- The SMS worker claims each snapshot row (`PENDING` to `SENDING`) before the provider call and re-reads the member immediately before sending. A new opt-out, suspension, audience mismatch, unverified phone or changed number becomes a recorded failed delivery rather than a message to the stale destination. If the provider is unavailable, every snapshot recipient gets failed evidence; if the worker dies, unresolved snapshot rows receive explicit unconfirmed failed rows, and a redelivered job closes stale `SENDING` claims without resending a claimed or recorded recipient.
- **Cancel** stops after the batch already in flight; messages already delivered stay delivered and the row ends `CANCELLED` with its counters intact. One transaction also closes unresolved SMS rows (`PENDING` as cancelled, `SENDING` as unconfirmed), updates the SMS counters and writes `broadcast.cancel_requested` plus `broadcast.cancelled`; the worker writes no second closing audit. **Duplicate** turns any row into a fresh `DRAFT` for editing. **Delete** is offered only for drafts, cancelled runs and failed runs — a sent or partial broadcast is delivery evidence and is refused by the API.
- A finished run is `SENT` when every requested destination succeeded, `PARTIAL` when at least one succeeded and at least one failed, and `FAILED` when none succeeded or the job died. For SMS, “succeeded” means the configured provider accepted the request; it is not a handset-delivery receipt. An email-only or SMS-only run uses the same rule without Telegram counts. A selected destination that matched nobody is not counted as a success, and the run's error line says so. All transitions write audit events.
- Every real broadcast email carries a signed **Unsubscribe from broadcast emails** link; every real SMS carries a separately signed **Stop SMS announcements** link. The email link sets `emailBroadcastOptOutAt`, while the SMS link sets `smsBroadcastOptOutAt`; neither token can make the other channel’s decision. Account email/text such as sign-in codes, receipts, verification texts and security notices is unaffected. The links are stateless HMAC tokens, so they need no extra table and work signed out.

### In the bot
`/broadcast` and the staff **Broadcasts** button previously opened a stub. They now check `bot.manage` and reply with a pointer to the console, because composing a long message, previewing it and reading the delivery log needs the web editor. The member-facing bot is unchanged.

## YekisBot: The Platform-Wide Assistant (added 2026-12-07)

YekisBot used to live only inside a support conversation. It is now a helper on
every screen, in the member workspace and in the operations console.

1. **Asking.** The launcher sits in the corner of every screen except Messages,
   which already has the in-thread YekisBot co-pilot dock and whose composer the
   floating button used to cover on phones. Press the launcher and the panel
   opens over the page - the page stays interactive and scrollable. Type a
   question, or press one of the starter questions, which are written in the
   member's language and in the words a member uses ("How do I get my money
   out?", "እንዴት እውጣለሁ?"). The question goes to `POST /api/v1/ai/ask`.
2. **The answer.** YekisBot answers from Yekis's own policy articles and says so:
   the answer names the articles it used, gives the next steps in order, offers
   two follow-up questions as chips that ask the next question when pressed, and
   offers the screen to go to next ("Open Wallet", "Open Verification"). With no
   provider configured the platform quotes its policy text instead of a model
   answer, and the panel labels which of the two produced it.
3. **What it will not do.** The panel answers from policy only. It cannot move
   money, approve a verification or rule on a dispute, and a request for it to
   do so is answered with what the member does instead. The disclaimer is in the
   panel, in the member's language.
4. **Feedback.** The thumbs-up / thumbs-down under every answer writes one row
   with the question, the answer and the articles it used. That row is the raw
   material for the next version of the corpus.
5. **In the console.** The same panel is mounted in the operations console, with
   the console's own screens behind the action buttons: "Open Support" opens
   the Support Desk, "Open Payments" opens the payments queue.
6. **In the four languages.** The launcher, the title, the starter questions,
   the disclaimers **and the citation titles** are all in the member's language.
   The policy corpus itself stays in English — it is the quotable text the
   model is shown — but the answer, the steps and the follow-up questions are
   written in the language of the question.

## Member Messaging, Live Briefs, and Push Alerts (added 2026-12-06)

1. When a member changes their photo or display name, `PATCH /api/v1/users/me/profile` (and the avatar upload) calls `notifyProfileUpdated`. Every distinct peer who shares a `DIRECT` conversation receives `profile:updated`; the Messages list and the open header swap the avatar and name without a reload, and cached messages from that sender are patched too. A peer who has never opened a conversation with the editor receives nothing.
2. Publishing a brief broadcasts `jobs:new` on the public `jobs` channel after the database write. A freelancer with the Jobs view open sees the card at the top immediately and hears the brief chime once; the publisher does not hear their own brief. The payload carries `clientId` for that check and no private proposal or contract data.
3. An incoming chat message on a conversation that is **not** the open thread chimes from the global `chat:new_message` listener. The open thread is already handled by its own message list, so it does not chime twice. Both chat and notification listeners claim the same message id in `notificationSoundLedger`, so a `new-message` notification that also arrives over the socket cannot play a second time.
4. The bell feed reconciles on its own: 15 seconds while the socket is connected, 3 seconds when it is not, and 60 seconds while the tab is hidden. Reconnecting, returning to the tab, or receiving any `notify:*` frame refreshes it immediately instead of waiting for the next tick.
5. **Settings → Browser & Device Alerts** (and the bell's compact toggle) shows one of: unsupported browser, push not configured on the server, permission blocked, ready to enable, or enabled with a **Send test** button. Enabling calls `GET /notifications/push/config`, asks the browser for permission, subscribes through the root-scoped `/sw.js`, and posts the endpoint and keys to the server. Disabling removes the server row and the browser subscription.
6. A push click opens `${FRONTEND_URL}/#/<view>?</entityId>=…`. The shell parses that fragment after authentication and focuses the conversation, contract, job or proposal it names. Without VAPID keys the toggle explicitly says alerts are unavailable; it never claims they are on.

## Contract Review Rating Stars (added 2026-12-11)

1. A finished contract shows **Rate this contract** to a party who has not reviewed yet. The row is five native radio buttons named after the contract, each wrapped in a `<label>` with the clickable star, and each carrying an `sr-only` label ("1 star" through "5 stars"). The group is `required`, exactly one radio is checked at a time, and a submit with nothing chosen fails the browser check and shows the inline "choose a rating" message instead of calling the API.
2. Choosing a rating fills every star up to and including it: pick the fourth star and four stars turn solid amber, not one. `RatingStars` computes this from the whole value and puts `is-filled` on those stars, rather than leaving it to a CSS rule that could only see the checked input of a single star.
3. Moving the pointer across the row previews what a click would give. Leaving the row, tabbing away, or committing the choice clears the preview, so the row always settles on the real rating instead of whatever was under the cursor last.
4. After submission the review card shows **You rated N of 5** with `N` filled stars and the remaining outlines, in the same amber; the counterparty's review, once the blind lifts, is drawn the same way. The fill is `fill`, not just an outline colour, so the count is readable at a glance.
5. The fill transition is behind `prefers-reduced-motion: no-preference`, so a device that asks for reduced motion gets the stars switching instantly with no fade.

## Telegram Dispute and Contract Buttons That Actually Work (added 2026-12-15)

1. Seven buttons in the contract, milestone and dispute keyboards acknowledged the tap and then did nothing at all: Telegram stops the spinner, so the button visibly depresses and the chat never changes. The two that mattered were **Escalate** and **Escalate to arbitration**, which is how a dispute leaves the 7-day negotiation window.
2. **Escalate** calls `escalateToEvidence()` and **Escalate to arbitration** calls `escalateToArbitration()`. The handler does not re-implement the rules: the service decides whether the stage allows it, whether a party's negotiation window has actually elapsed, and whether the dispute is already resolved (a settled dispute must not be pushed back into arbitration and paid twice). A refusal the service names — wrong stage, not a party, no such dispute — comes back to the chat as a message; anything it does not recognise is rethrown, so a real fault still reaches the error handler instead of being reported as a tidy refusal.
3. Arbitration says what it means: escalating to arbitration does **not** file the case. A member of the compliance team still files with AACCSA by hand, and the reply says so rather than implying the platform filed it.
4. The five buttons that open a screen (**Mediate**, **View milestone**, **View dispute**, **Negotiate**, **View evidence**) now open the right Mini App route, resolving a milestone's contract first the way delivery already does. **Dispute** on a contract used to pass a `contractId` to a scene that reads only `milestoneId`, so it could never have worked; it now resolves the contract's first milestone and says honestly when there is none.
5. A guard in `bot-scenes-wired.unit.test.ts` fails when a callback's only outward effect is stopping the spinner. Making that guard real took three attempts, which is the useful part of the story: the first version was satisfied by any body containing local variable reads, and the second by any acknowledgement carrying `text:` — so a handler that merely *reported* a stage it never checked passed. Deleting exactly the two service calls now fails exactly those two buttons; restoring them passes. Acknowledgements that legitimately belong to a conversation scene are listed as exemptions, and a test keeps that list honest by requiring every entry to still match a real handler.
