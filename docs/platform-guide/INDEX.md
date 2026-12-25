# Yekis platform guide — index

Area | Article id | Audience | Roles | Implemented | Verified how | Source path
--- | --- | --- | --- | --- | --- | ---
Dashboard | dashboard-overview | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §2–4
Dashboard | dashboard-pipeline | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §5
Dashboard | pipeline-list | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §5.1
Dashboard | pipeline-board | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §5.2
Dashboard | pipeline-calendar | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §5.3
Dashboard | dashboard-search | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §1, §5
Dashboard | quick-jump | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §6
Dashboard | dashboard-export | member | client, freelancer, both | yes | UI + code | DASHBOARD_CONTENTS_REFERENCE.md §5.1
Dashboard | workspace-reminders | member | client, freelancer, both | yes | code | SYSTEM_DESIGN.md §3.20
Account | account-signup | member | client, freelancer, both | yes | UI + code | apps/frontend/src/App.tsx, SYSTEM_DESIGN.md §3.1
Account | account-signin | member | client, freelancer, both | yes | UI + code | apps/frontend/src/App.tsx, SYSTEM_DESIGN.md §3.1
Account | password-reset | member | client, freelancer, both | yes | UI + code | apps/frontend/src/FullPlatformApp.tsx, SYSTEM_DESIGN.md §3.1
Account | sessions-signout | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.1
Account | dual-role | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.1
Account | linked-accounts | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.1
Account | account-language | member | client, freelancer, both | yes | UI + code | apps/frontend/src/i18n.ts, SettingsWorkspace.tsx
Account | account-theme | member | client, freelancer, both | yes | UI + code | apps/frontend/src/theme/ThemeContext.tsx
Payments | wallet-balance | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §2.1, §3.5
Payments | wallet-topup | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.6
Payments | receipts | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.5
Payments | transaction-history | member | client, freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §2.1
Payments | withdrawal | member | freelancer, both | yes | UI + code | SYSTEM_DESIGN.md §3.5
Payments | fees | member | client, freelancer, both | yes | code + Terms | apps/backend/src/modules/escrow/fees.ts, terms-of-service.md
Payments | withholding-tax | member | freelancer, both | yes (configured, not applied) | code | apps/backend/src/modules/escrow/fees.ts
Jobs | jobs-posting | member | client, both | yes | UI + code | apps/backend/src/modules/jobs/jobs.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Jobs | jobs-feed | member | freelancer, both | yes | UI + code | apps/backend/src/modules/jobs/jobs.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Jobs | jobs-detail | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/jobs/jobs.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Jobs | proposals-submit | member | freelancer, both | yes | UI + code | apps/backend/src/modules/jobs/proposals.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Jobs | proposals-decide | member | client, both | yes | UI + code | apps/backend/src/modules/jobs/proposals.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Jobs | proposals-withdraw | member | freelancer, both | yes | UI + code | apps/backend/src/modules/jobs/proposals.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Contracts | contracts-signing | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/contracts/contracts.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Contracts | contracts-cancellation | member | client, both | yes | code | apps/backend/src/modules/contracts/contracts.service.ts
Contracts | contracts-review | member | client, freelancer, both | yes (data model supports both parties; see open-questions.md) | code | apps/backend/src/modules/reviews/review.service.ts, apps/backend/prisma/schema.prisma
Milestones | milestones-funding | member | client, both | yes | UI + code | apps/backend/src/modules/escrow/escrow.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Milestones | milestones-delivery | member | freelancer, both | moved to blocked/ | code | apps/backend/src/modules/escrow/escrow.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Milestones | milestones-release | member | client, both | moved to blocked/ | code | apps/backend/src/modules/escrow/escrow.service.ts
Milestones | milestones-revision | member | client, both | yes | UI + code | apps/backend/src/modules/escrow/escrow.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Milestones | escrow-hold | member | n/a (staff only) | yes | code | apps/backend/src/modules/escrow/escrow.service.ts
Gigs | gigs-browse | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/gigs/gig.service.ts, apps/frontend/src/GigMarketplace.tsx
Gigs | gigs-order | member | client, both | yes | UI + code | apps/backend/src/modules/gigs/gig.service.ts, apps/frontend/src/GigOrders.tsx
Gigs | gigs-sell | member | freelancer, both | yes | UI + code | apps/backend/src/modules/gigs/gig.service.ts, apps/frontend/src/GigSellerDashboard.tsx
Gigs | gigs-delivery-revision | member | freelancer, both | moved to blocked/ | code | apps/backend/src/modules/gigs/gig.service.ts, apps/frontend/src/SellerGigOrders.tsx
Jobs | counter-offer | member | client, freelancer, both | not live | schema only | apps/backend/prisma/schema.prisma (CounterOffer model, no route, no UI)
Disputes | disputes-raise | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/disputes/dispute.service.ts, apps/frontend/src/WorkflowWorkspace.tsx
Disputes | disputes-stages | member | client, freelancer, both | yes | code | apps/backend/src/modules/disputes/dispute.service.ts
Disputes | disputes-evidence-outcome | member | client, freelancer, both | yes | code | apps/backend/src/modules/disputes/dispute.service.ts
Identity | identity-verification | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/kyc/kyc.service.ts, apps/backend/src/modules/kyc/fayda.client.ts
Profile | profile-completeness | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Profile | profile-visibility | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Profile | profile-skills | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Profile | profile-portfolio | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Profile | profile-views | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Profile | profile-featured | member | freelancer, both | yes | UI + code | apps/backend/src/modules/featured/featured.service.ts
Profile | saved-talent | member | client, both | yes | UI + code | apps/backend/src/modules/featured/featured.service.ts
Reviews | reviews | member | client, freelancer, both | yes (respond via Support only) | code | apps/backend/src/modules/reviews/review.service.ts
Messaging | messaging | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/chat/chat.service.ts
Support | support-tickets | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/chat/chat.service.ts
Support | guest-chat | member | n/a (no account) | yes | code | apps/backend/src/modules/chat/chat.service.ts
Assistant | yekis-bot | member | client, freelancer, both | yes | code | apps/backend/src/modules/ai/service.ts, apps/backend/src/modules/ai/knowledge.ts
Notifications | notifications | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/notifications/notification.service.ts
Telegram | telegram-linking | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/auth/telegram-code.service.ts, apps/backend/src/modules/bot/handlers/commands.ts
Telegram | telegram-commands | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/bot/handlers/commands.ts
Telegram | telegram-mini-app | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/bot/handlers/commands.ts
Privacy | privacy-export | member | client, freelancer, both | yes | code | apps/backend/src/modules/privacy/privacy.service.ts
Privacy | privacy-erasure | member | client, freelancer, both | yes | code | apps/backend/src/modules/privacy/privacy.service.ts
Reporting | profile-reporting | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/profiles/profile.service.ts
Security | account-security | member | client, freelancer, both | yes | UI + code | apps/backend/src/modules/auth/auth.service.ts, apps/backend/src/modules/escrow/withdrawalOtp.service.ts
Staff | staff-roles-permissions | staff | all staff roles | yes | code | apps/backend/src/modules/admin/permissions.ts
Staff | staff-support-desk | staff | support, compliance, operations | yes | UI + code | apps/backend/src/modules/chat/chat.service.ts, apps/backend/src/modules/sla/sla.service.ts
Staff | staff-kyc-queue | staff | compliance, operations | yes | code | apps/backend/src/modules/kyc/kyc.service.ts
Staff | staff-dispute-queue | staff | dispute mediation | yes | code | apps/backend/src/modules/disputes/dispute.service.ts, apps/backend/src/modules/sla/sla.service.ts
Staff | staff-risk-fraud | staff | compliance, operations | yes | code | apps/backend/src/modules/admin/permissions.ts
Staff | staff-profile-reports | staff | compliance, operations | yes | code | apps/backend/src/modules/profiles/profile.service.ts
Staff | staff-finance-payouts | staff | finance, operations | yes | code | apps/backend/src/modules/admin/financeAdmin.service.ts, apps/backend/src/modules/admin/operational.service.ts
Staff | staff-audit-log | staff | finance, compliance | yes | code | apps/backend/src/modules/admin/permissions.ts
Staff | staff-broadcasts | staff | operations | yes | code | apps/backend/src/modules/admin/permissions.ts, apps/backend/src/modules/bot/broadcast.service.ts

### Coverage notes (batch 3)
- **Identity verification:** Fayda eSignet auto-verifies Tier 1 when Fayda answers affirmatively; otherwise manual review. Documents accepted: PDF, JPG, PNG, WEBP. Rejected verifications can be resubmitted. Periodic re-verification cadence is configured but not counsel-confirmed; not stated as a fixed period in member-facing answers. Live in `kyc.service.ts`.
- **Profile completeness:** Score 0-100 based on photo, name, bio, primary skill, skills count, portfolio items, KYC status. Guidance only — verification is the only gate for money actions. Live in `profile.service.ts`.
- **Profile visibility:** Public / Proposers / Private. Proposers shows limited info to viewers without a shared contract or proposal. Live in `profile.service.ts`.
- **Skills:** Chosen from a fixed platform-managed list. Primary skill counts double in job feed matching. No verification needed to add skills. Live in `profile.service.ts`.
- **Portfolio:** Title, description, optional link and image. Can be added without verification. Live in `profile.service.ts`.
- **Profile views:** Count tracked for last 30 days. Anonymous viewers don't have a user ID recorded. Live in `profile.service.ts`.
- **Featured Talent:** Staff-pinned, top-rated, recently verified, and category balancing. Real profiles only — no demo data. No guarantee of placement. Live in `featured.service.ts`.
- **Saved talent:** Private bookmark — freelancer is not told. Suspended freelancers disappear from shortlist. No duplicates. Live in `featured.service.ts`.
- **Reviews:** Double-blind (hidden until both submit, or fourteen days pass and the daily reveal sweep publishes it). One review per party per contract. Only after milestone released. Gig buyers can also review a completed gig order. Responding to a review requires Support (no member-facing UI). Live in `review.service.ts`, `queue/reviewReveal.handler.ts`.
- **Messaging:** Attachments authorization-checked on every read. Phone numbers, Telegram handles, external payment prompts blocked in chat. Live in `chat.service.ts`.
- **Support tickets:** Tickets are assigned to the least-loaded available staff member. Guests can open tickets without an account (scoped token). Disputes belong in the dispute flow, not support. Live in `chat.service.ts`.
- **Guest chat:** Signed-out visitor support without account creation. Email is contact info, not an account key. Live in `chat.service.ts`.
- **YekisBot:** Assistant answers from policy articles with citations. Cannot move money, approve KYC, close disputes, or change payments. Live in `ai/service.ts`, `knowledge.ts`.
- **Notifications:** In-app bell (always on), email (switchable, account email cannot be unsubscribed), browser push (opt-in), Telegram (when connected). Broadcasts have separate unsubscribe. Live in `notification.service.ts`.
- **Telegram linking:** One-time link from Settings. Notification and convenience channel only — never replaces password or withdrawal confirmation. Live in `auth/telegram-code.service.ts`, `bot/handlers/commands.ts`.
- **Telegram commands:** Member commands: /start, /login, /link, /menu, /help, /language, /jobs, /wallet, /kyc, /contracts, /proposals, /disputes, /notifications, /account, /settings. Staff-only commands (/staff, /broadcast) exist but are not described in the member-facing article. Live in `bot/handlers/commands.ts`.
- **Telegram Mini App:** Same web app, phone-sized layout. Signs in from inside Telegram without password. Live in `bot/handlers/commands.ts`.
- **Privacy export:** Complete archive grouped by category. Schema version 2. Audit log retained 10 years, not in export. Live in `privacy.service.ts`.
- **Privacy erasure:** Destroys personal content, retains AML/financial records for 10 years, closes account. Blocked if wallet balance, pending payouts/top-ups, active contracts, open disputes, or active gig orders exist. Live in `privacy.service.ts`.
- **Profile reporting:** Reasons: fake identity, offensive content, off-platform contact, misleading skills, spam, other. Staff review every report. Member cannot see report outcome. Live in `profile.service.ts`.
- **Account security:** Password min 10 chars. Step-up confirmation for withdrawals, payout rail changes, email/phone changes. Support never asks for password. Live in `auth.service.ts`, `withdrawalOtp.service.ts`.

### Coverage notes (batch 4 — staff)
- **Staff roles and permissions:** Seven roles (SUPER_ADMIN, ADMIN legacy, OPERATIONS_ADMIN, FINANCE_ADMIN, DISPUTE_MEDIATOR, COMPLIANCE_ADMIN, COMPLIANCE_OFFICER legacy, SUPPORT). Permissions are `domain.action` keys with a VIEW→MANAGE ladder; the guard re-reads staff role from the DB on every request. Staff accounts are created by startup bootstrap, never through a public route. Live in `permissions.ts`.
- **Staff support desk:** `support.handle` permission. Tickets assigned to least-loaded available staff. SLA clocks (first response / resolution) visible to staff in the ops console; defaults are code values, not published to members. Guests can open scoped-token tickets. Live in `chat.service.ts`, `sla.service.ts`.
- **Staff KYC queue:** `kyc.review` permission. Only evidence-bearing records appear (empty PENDING shells excluded). Staff decide VERIFIED/REJECTED with immutable KycReviewEvent. Tier 2 requires Tier 1 VERIFIED and always routes through manual review (TIN + PEP screening). Live in `kyc.service.ts`.
- **Staff dispute queue:** `disputes.view`/`mediate`/`resolve`. Stages: negotiation → evidence → mediation → arbitration → resolved. SLA defaults: first response 3 business days, resolution 7 business days (Mon–Sat). Outcomes: release to freelancer, refund to client, partial split (disabled by default). Staff internal notes hidden from parties. Live in `dispute.service.ts`, `sla.service.ts`.
- **Staff risk & fraud:** `tms.review` permission. Flag types: STRUCTURING, VELOCITY, PASS_THROUGH, WALLET_MISMATCH, STAFF_FLAGGED. Statuses: PENDING_REVIEW, STR_FILED, DISMISSED. 24-hour filing window. Live in `permissions.ts`, `tms.service.ts`.
- **Staff profile reports:** `profiles.moderate` permission. Reasons: FAKE_IDENTITY, OFFENSIVE_CONTENT, OFF_PLATFORM_CONTACT, MISLEADING_SKILLS, SPAM, OTHER. Statuses: PENDING, UNDER_REVIEW, RESOLVED_NO_ACTION, RESOLVED_PROFILE_HIDDEN, RESOLVED_PROFILE_BANNED. Reporter cannot see outcome. Live in `profile.service.ts`.
- **Staff finance/payouts/reconciliation:** FINANCE_ADMIN sees money state but cannot release escrow or suspend users; OPERATIONS_ADMIN can settle payouts. Payout statuses: PENDING, PROCESSING, CONFIRMED, FAILED, REVERSED. Reconciliation exceptions: PAID_NOT_HELD, AMOUNT_VARIANCE, PENDING_OVERDUE. Double-entry ledger must balance. Live in `financeAdmin.service.ts`, `operational.service.ts`.
- **Staff audit log:** `audit.view` permission. Records actor, action, previous/new state, amount, request id, address. Retained 10 years, append-only, purged only by controlled routine. Live in `permissions.ts`.
- **Staff broadcasts:** `bot.manage` permission. Channels: Telegram, email, SMS, channel, or combination. Previewed and confirmed before send. Email/SMS announcements have one-click unsubscribe. Partial sends reported as partial. Announcements cannot include account-critical notices. Live in `permissions.ts`, `broadcast.service.ts`.
