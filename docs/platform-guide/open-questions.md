# Open questions — batch 1 (dashboard, account, payments)

## High-priority contradictions (code vs docs/Terms)

### Auto-release period — NOT settled
Do not state an auto-release period as settled until the service agreement, FAQ, and code agree.

**7 calendar days (code / Terms / service agreement clause 2.2(b) — the live value):**
- `apps/backend/src/config/env.ts:27` — `AUTO_RELEASE_WINDOW_DAYS_DEFAULT = 7`
- `apps/backend/src/config/env.ts:579` — `AUTO_RELEASE_WINDOW_DAYS` defaults to 7; comment cites Service Agreement Clause 2.2(b) "SEVEN calendar days"
- `apps/backend/src/modules/escrow/escrow.service.ts:82-90` — `autoReleaseDate()` adds `AUTO_RELEASE_WINDOW_DAYS` calendar days; line 418 emails "${env.AUTO_RELEASE_WINDOW_DAYS} days"
- `apps/backend/src/modules/gigs/gig.service.ts:43-49` — `autoReleaseDate()`; comment cites "seven calendar days"
- `apps/backend/src/lib/email/email.service.ts:734, 748` — receipt/email text "${env.AUTO_RELEASE_WINDOW_DAYS} days"
- `apps/backend/src/modules/ai/knowledge.ts:81` (auto-release article) and `:1073` (milestones-and-release) — "7 calendar days"
- `docs/terms-of-service.md:69` — "seven calendar days"
- `docs/SYSTEM_DESIGN.md:1322, 1936, 3028` — 7-day auto-release period
- `docs/ARCHITECTURE.md:158, 174, 214` — 7 calendar days
- `docs/FLOW.md:127` — 7 calendar days
- `docs/DOCUMENT_UNIFICATION_2026-11-09.md:50, 96, 121, 199` — 7 calendar days
- `docs/DECISIONS.md:159` — defaults to 7
- `docs/CHANGELOG.md:1519, 1613, 1615, 1898` — corrected to 7 days
- `docs/ROADMAP_ALIGNMENT.md:166, 313` — 7 days, "5 days" superseded
- `docs/WALKTHROUGH.md:534` — seven calendar days
- `apps/frontend/src/i18n.ts:501` — "7-day auto-release after delivery"
- `apps/frontend/src/pages/ops/components/ui.tsx:1097` — "7-day auto-release after delivery"
- `apps/backend/tests/escrow-wallet-funding-semantics.test.ts:25, 324, 335, 338, 607-608`
- `apps/backend/tests/google-auth-and-email.test.ts:63`
- `.env.production.example:166` — `AUTO_RELEASE_WINDOW_DAYS=7`
- `.env.example:77` — `AUTO_RELEASE_WINDOW_DAYS=` (empty)
- Local `apps/backend/.env` previously had `5`, corrected to `7` (per CHANGELOG)

**5 business days / 120 hours (conflicting / stale value):**
- `apps/frontend/src/FAQPage.tsx:96` — "120-hour (5-business-day) review timer... releases automatically"
- `apps/frontend/src/FAQPage.tsx:250` — "the 120-hour review timer ends"
- `apps/backend/src/modules/contracts/serviceAgreement.template.ts:166` — clause 2.1: "5 business days from delivery... deemed accepted" (note: this is a different clause than auto-release 2.2(b))
- `apps/frontend/src/components/guide/guideConfig.ts:302, 307, 336, 698, 847, 848, 851, 910` — multiple "120-hour" references
- `apps/backend/src/modules/disputes/dispute.service.ts:200` — `MEDIATION_WINDOW_DAYS = 5` (Stage 3 mediation SLA, a different period)
- `apps/backend/prisma/schema.prisma:653` — `mediationDeadlineAt` "Stage 3 - 3-5 business days" (mediation, not auto-release)
- `docs/hardening/UX-AUDIT.md:115, 630` — notes disagreement (.env sets 5, code default 7, service agreement 7)
- `docs/hardening/AUDIT_FINANCE_WORKERS.md:805` — stale "default (5)" comments
- `docs/ROADMAP_ALIGNMENT.md` — stale "5 days" superseded by 7

**Status:** Code, Terms, and service agreement clause 2.2(b) all agree on 7 calendar days. FAQPage.tsx, guideConfig.ts, and (stale) roadmap docs say 120 hours / 5 business days. Guide articles follow the code (7 days) until the docs are aligned.

### Withholding tax — configured, not applied
- `apps/backend/src/modules/escrow/fees.ts:82-88` — withholding block is commented out; `withholdingTax = 0`. The ERA remittance channel, form numbers, filing frequency, and responsible party are unconfirmed (TAX-002). `TIN_FEATURE_ENABLED` is the switch.
- `apps/backend/src/modules/escrow/fees.ts:66-80` — accountant sign-off pending; nothing deducted today.
- Knowledge base article `withholding-tax` states the statutory rates (3% with TIN / 30% without) as policy intent, but this is NOT live.
- Guide articles state withholding as configured-but-not-applied.

### Fee finding (corrected)
**Terms of Service (`docs/terms-of-service.md:75`):** "7% platform commission plus a 0.5% payment and disbursement provider fee — a single 7.5% all-in fee on the freelancer's released milestone amount — and no client deposit surcharge. The freelancer therefore receives 92.5%."

**Code (`apps/backend/src/modules/escrow/fees.ts`):** `PLATFORM_FEE_RATE_FREELANCER = 0.07` (7%), `PAYMENT_PROVIDER_FEE_RATE = 0.005` (0.5%), `PLATFORM_FEE_RATE_CLIENT = 0` (client pays nothing extra). `freelancerNet = gross - 7% - 0.5% = 92.5%`. `clientTotalCharge = gross + 0`.

**Verdict:** Terms and code agree — 7% + 0.5% = 7.5% all-in, freelancer receives 92.5%, no client surcharge. This is NOT a conflict. No production override for fee rates appears in `.env.example` or `.env.production.example`; a deployed host would only change them by setting its own env values.

## Known conflicts resolved during batch 1 (verified consistent)

- **0.5% provider fee on top of 7% platform fee:** consistent across Terms, `fees.ts`, and knowledge base. Not a conflict.
- **Featured Talent shows demo/placeholder data:** not true. `apps/frontend/src/FeaturedCarousel.tsx:200` reads `hourlyRateETB` from the API; `:1.3` and `:4.3` confirm it fetches `GET /api/v1/featured`, renders real verified freelancers, zero `DEMO_TALENTS` fallback, retry on error or empty state. Not a conflict.
- **Hourly rate field:** `FeaturedCarousel.tsx:43` declares `hourlyRateETB?: number` and renders it at `:655-657` and `:962-965` ONLY when the API returns a number > 0. The current backend returns neither hourly rate nor location (`DASHBOARD_CONTENTS_REFERENCE.md:4.3`). So the card can render an hourly rate, but it is never populated — effectively no hourly rate is shown. Not a conflict, but a UI rendering path exists without data.
- **Submit and respond to reviews:** members CAN submit a review (`ContractReviewPanel.tsx` + `POST /contracts/:contractId/review`). Responding/disputing a review is NOT available via the member app UI (backend routes exist, no frontend respond screen). Matches knowledge base. Not a conflict.

## High-priority bug: Review unique-index drift (do not fix in this task)

**Question: Can BOTH parties review the same contract?**
- `apps/backend/src/modules/reviews/review.service.ts:11-103` (`submitReview`): EITHER party (client or freelancer) on the contract can submit a review, provided they haven't already reviewed (`alreadyReviewed` checks `authorId`). The comment at `:21-22` says "A contract holds one review per party". When both parties have reviewed, the blind is lifted (`:86-94`). So the service supports two reviews per contract (one per party).
- `apps/backend/prisma/schema.prisma:959-1001` (`Review` model): `:997` declares `@@unique([contractId, authorId])` — a COMPOSITE unique index that correctly allows one review per party per contract (two reviews per contract total). The comment at `:962-963` confirms this intent.
- Migration `apps/backend/prisma/migrations/20260821215600_add_profile_reviews_chat_platform_models/migration.sql:338` created a SINGLE-COLUMN unique index `Review_contractId_key` on `Review("contractId")`, and no later migration drops it.

**Bug:** If the `Review_contractId_key` single-column unique index exists in the deployed database, the second party's review would be rejected by the database even though the service and schema intend two reviews per contract. This is a real schema/migration drift. Recorded as high-priority; not fixed in this task. The `contracts-review` guide article flags it, and both-party contract reviews should not be described as fully live until the index is resolved.

## Article-id overlaps with knowledge.ts

The guide is a separate corpus (not auto-loaded into YekisBot), but several guide article ids collide with existing `apps/backend/src/modules/ai/knowledge.ts` ids. If these guide articles are ever migrated into `KNOWLEDGE_BASE`, colliding ids must be renamed or reconciled, because ids are stable and never reused for different content.

**Exact id collisions (10):**
| Guide article id | knowledge.ts id | Topic |
|---|---|---|
| dashboard-pipeline | dashboard-pipeline | Pipeline view |
| quick-jump | quick-jump | Command palette |
| workspace-reminders | workspace-reminders | Personal reminders |
| password-reset | password-reset | Forgotten password |
| dual-role | dual-role | Client + freelancer |
| wallet-balance | wallet-balance | Wallet balance |
| transaction-history | transaction-history | Wallet history |
| withdrawal | withdrawal | Withdrawals |
| fees | fees | Platform/payment fees |
| withholding-tax | withholding-tax | Withholding tax |

**Topic overlaps (different id, same topic):**
- `dashboard-overview` ↔ knowledge.ts `dashboard-kpis` (dashboard numbers)
- `pipeline-list` / `pipeline-board` / `pipeline-calendar` ↔ knowledge.ts `dashboard-pipeline` (Pipeline sub-views)
- `dashboard-search` ↔ knowledge.ts `search-and-filters` (search/filter)
- `account-signup` ↔ knowledge.ts `account-registration` (signup)
- `account-signin` ↔ knowledge.ts `sign-in-methods` (sign in)
- `sessions-signout` ↔ knowledge.ts `sessions-and-signout` (sessions)
- `linked-accounts` ↔ knowledge.ts `telegram` (Telegram linking)
- `account-language` ↔ knowledge.ts `languages` (language)
- `wallet-topup` ↔ knowledge.ts `top-up` (top-ups)
- `receipts` ↔ knowledge.ts `receipts-and-statements` (receipts, topic subset)

## guideConfig.ts inaccuracies (frontend tour content, not policy)

`apps/frontend/src/components/guide/guideConfig.ts` contains statements that conflict with code/Terms and should not be treated as authoritative:
- `:308, :848` — "5% platform fee" (code/Terms: 7%)
- `:302, :307, :336, :698, :847, :848, :851, :910` — "120-hour" auto-release (code/Terms: 7 calendar days)
- `:848` — "withholding tax (3% with verified TIN, 30% without)" described as live (code holds it at 0)

## Unverified / gaps

- Whether the Settings screens show active sessions and allow signing out of all devices (Sessions article relies on `SYSTEM_DESIGN.md` and `App.tsx` sign-out behavior; the Settings session list was not visually confirmed).
- Whether the email-linked-accounts flow in Settings matches the "one-time code from Settings" description for every host (mail transport may be unavailable on some hosts).
- Whether CBE Birr and M-Pesa are genuinely offered as top-up rails in the UI or only appear in enum fallbacks.

## Batch 2 open questions (jobs, contracts/milestones, gigs, disputes)

**Dispute SLA defaults vs deployed values.** `env.ts:619-620` defaults dispute first-response to 3 business days and resolution to 7 business days (business days Monday–Saturday, per `sla.service.ts:52-67`); `dispute.service.ts:199` hardcodes the Stage 1 negotiation window at 7 days, and `MEDIATION_WINDOW_DAYS = 5` at `:200`. These are defaults/configured values; confirm they match the deployed host's env before stating them as fixed deadlines in member-facing answers.

**Gig moderation page live?** Staff moderation publishes gigs (DRAFT → ACTIVE only via staff), per `gig.service.ts:212-268` and `gigRead.service.ts:157-180` (public search filters `status: "ACTIVE"`). The ops console has a `GigModeration` page (`apps/frontend/src/pages/ops/pages/GigModeration.tsx`), but whether it is functionally live and enforces the publish gate was not verified end-to-end.

**Blocked articles.** `milestones-delivery` and `milestones-release` are flagged `blocked: true` because the auto-release/review-window period is disputed between code/Terms (7 calendar days) and FAQ/guideConfig (120-hour / 5-business-day). They have been moved to `docs/platform-guide/blocked/` so they cannot be loaded by accident. `gigs-delivery-revision` is also moved there for the same reason.

**Counter-offer.** The `CounterOffer` model exists in `apps/backend/prisma/schema.prisma:1172` and is referenced from `Proposal.counterOffer` (`:479`), but there is no counter-offer route in `apps/backend/src/modules/jobs/` and no counter-offer UI in `apps/frontend/src/WorkflowWorkspace.tsx` (only a mock-data rationale string). Counter-offer is in the data model but is NOT live in the app.

**Dispute timelines.** Specific dispute stage durations (negotiation window, first-response SLA, resolution SLA) are code defaults only (`env.ts:619-620`, `dispute.service.ts:199`, `sla.service.ts:52-67`). They do not appear in the Terms of Service or confirmed UI text. Member articles state stages without specific durations; durations are recorded here as unverified code defaults.

**Contracts-review blocked by DB index drift.** Two-party contract reviews are intended by the service and schema (`@@unique([contractId, authorId])`) but may be blocked at the database layer by the leftover single-column `Review_contractId_key` unique index (see high-priority bug above). Do not describe two-party contract reviews as fully live until resolved.

## Batch 3 open questions (identity, profile, reviews, messaging, support, YekisBot, notifications, Telegram, privacy, reporting, security)

**Periodic re-verification cadence.** `kyc.service.ts:44` sets `REVIEW_CYCLE_MONTHS = 12` with the comment "confirm exact cadence with counsel". The 12-month figure is configured but not counsel-confirmed. Do not state a specific periodic review interval as settled in member-facing answers.

**Review respond UI.** The `Review` model has `response` and `respondedAt` fields, and `review.routes.ts` has a `/:reviewId/respond` route, but there is no member-facing respond screen in `WorkflowWorkspace.tsx`. Members must contact Support to respond to a review. Recorded in `reviews.md`.

**Profile reporting outcome visibility.** `profile.service.ts:464-479` (`reportProfile`) creates a `ProfileReport` but returns no status to the reporter. Members cannot see the status or outcome of their own report. Recorded in `profile-reporting.md`.

**Guest chat email not used for account lookup.** `chat.service.ts:85-98` (`createGuestConversation`) explicitly does NOT look up or upsert a User by the visitor's email — it is contact information only, stored on the conversation. Verified against code. Not a conflict, but worth documenting as it differs from common expectation.

**KYC document formats.** Accepted files: PDF, JPG, PNG, WEBP (`kyc.service.ts`). Verified against code. Not a conflict.

**Article-id overlaps with knowledge.ts (batch 3 additions).**
- `reviews` ↔ knowledge.ts `reviews` (reviews)
- `messaging` ↔ knowledge.ts `messaging` (messaging)
- `notifications` ↔ knowledge.ts `notifications` (notifications)
- `telegram-linking` ↔ knowledge.ts `telegram` (Telegram linking)
- `account-security` ↔ knowledge.ts `account-security` (account security)
- `yekis-bot` ↔ knowledge.ts `assistant-yekis-bot` (assistant, different id)
- `privacy-export` / `privacy-erasure` ↔ knowledge.ts `data-privacy` (privacy, topic subset)
- `identity-verification` ↔ knowledge.ts `kyc-tiers` (verification, different id)
- `profile-completeness` ↔ knowledge.ts `profile-completeness` (exact id match)
- `profile-skills` / `profile-portfolio` ↔ knowledge.ts `profile-completeness` and `portfolio-and-skills` (topic overlap)
- `profile-views` / `profile-featured` / `saved-talent` ↔ knowledge.ts `profile-views-and-featured` (topic overlap)

## Staff open questions (batch 4)

**Staff SLA defaults vs deployed values.** Support SLA defaults (first response 24h, resolution 72h) and dispute SLA defaults (first response 3 business days, resolution 7 business days) are code defaults in `env.ts`/`sla.service.ts`. Staff see SLA clocks in the ops console (`pages/ops/`), but these specific durations are not confirmed as deployed values and do not appear in the Terms of Service. Treat as unverified code defaults in staff-facing answers.

**Staff accounts created by bootstrap.** Verified against `SYSTEM_DESIGN.md` and `admin.ts` bootstrap — staff accounts are never created through a public route. Confirmed; not an open question, but worth documenting.

**Broadcast center live?** Staff with `bot.manage` can send broadcasts through Telegram, email, SMS, or channel. The ops console has a `BroadcastCenter` page (`pages/ops/pages/BroadcastCenter.tsx`), but whether it is functionally live end-to-end was not verified.

**Article-id overlaps with knowledge.ts (staff additions).**
- `staff-support-desk` ↔ knowledge.ts `support-sla` (support SLA, topic overlap)
- `staff-kyc-queue` ↔ knowledge.ts `kyc-tiers` (KYC, topic overlap)
- `staff-dispute-queue` ↔ knowledge.ts `disputes` (disputes, topic overlap)
- `staff-audit-log` ↔ knowledge.ts `audit-log` (audit, topic overlap)
- `staff-broadcasts` ↔ knowledge.ts `broadcasts` (broadcasts, exact id match)

