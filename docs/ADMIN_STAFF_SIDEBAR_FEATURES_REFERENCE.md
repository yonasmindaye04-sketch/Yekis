# Yekis Operations Console Sidebar Features Reference (Admin & Employees)

> **Canonical Scope**: This document specifies every item in the Operations Console sidebar (`apps/frontend/src/pages/ops/opsNav.ts` and `apps/frontend/src/pages/ops/OpsConsole.tsx`), detailing what each view **shows** and **executes** for **Platform Administrators** (`SUPER_ADMIN`, legacy `ADMIN`) and **Departmental Employees / Staff** (`OPERATIONS_ADMIN`, `FINANCE_ADMIN`, `DISPUTE_MEDIATOR`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER`, `SUPPORT`). All permission gates, UI controls, endpoints, validations, hotkeys, and caveats below are verified directly against the current frontend and backend source code.
>
> - **Workspace Isolation**: In `apps/frontend/src/FullPlatformApp.tsx` (`L1523-L1530`), any authenticated account with `user?.staffRole` set is routed exclusively to `<OpsConsole user={user} onExit={logout} />`. Staff accounts do not see the client/freelancer marketplace sidebar.
> - **Client & Freelancer Workspace**: For standard `CLIENT`, `FREELANCER`, and `BOTH` accounts, see [docs/SIDEBAR_FEATURES_REFERENCE.md](./SIDEBAR_FEATURES_REFERENCE.md).
> - **Dashboard / Overview Widget Reference**: For a widget-by-widget breakdown of the `Overview` command center (`dashboard-1` and `dashboard-2`), Command Palette, Notification Bell, and Layout Customizer, see [docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md](./ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md).
> - **Telegram Mini App Note**: `apps/frontend/src/App.tsx` does not mount `OpsConsole`. It retains standalone `role === "ADMIN"` UI branches even though Prisma `UserRole` only defines `CLIENT | FREELANCER | BOTH` and staff roles live on `User.staffRole`.

---

## 1. Console Shell, Role Split, Step-Up Auth & Shared Navigation Mechanics

### 1.1 Platform Administrators vs. Departmental Employees

Access inside the Operations Console is governed by two layers:
1. **UI Navigation Gate (`apps/frontend/src/pages/ops/opsPerms.ts`)**: `useOpsPerms()` fetches the live server matrix from `GET /api/v1/admin/permissions/matrix` (falling back to `FALLBACK_MATRIX` on error) and filters `OPS_NAV` using `can(OPS_PERMS[item.id])`.
2. **Backend Enforcement (`apps/backend/src/modules/admin/permissions.ts`)**: Every operational endpoint re-reads the caller's live `staffRole` and `status` from the database via `requirePermission(...)` (or `requireStaffRole(...)` on auxiliary staff routers) rather than trusting JWT claims alone.

| Tier | `staffRole` Values | `ROLE_LABEL` Display | Scope Summary | Sidebar Pages Visible |
|---|---|---|---|---|
| **Platform Administrators** | `SUPER_ADMIN`, `ADMIN` (legacy) | `Super Admin`, `Admin (legacy)` | Holds all 32 `PERMISSIONS` keys (`ALL` / `["*"]`). Unlocks every workbench and exclusive platform administration, account-closure and escrow control actions. | **24 / 24** |
| **Operations Employee** | `OPERATIONS_ADMIN` | `Operations Admin` | Runs support tickets, contract/payment/payout settlement, user suspensions, targeted user messaging, and system health monitoring. Read-only on disputes and escrow; no account closure, moderation or admin config access. | **10 / 24** |
| **Finance Employee** | `FINANCE_ADMIN` | `Finance Admin` | Runs payments, payout settlement, escrow inspection, reconciliation, ERCA withholding reports, ledger accounting, financial/cohort analytics, user lookup, and audit logs. | **12 / 24** |
| **Dispute Mediator Employee** | `DISPUTE_MEDIATOR` | `Dispute Mediator` | Claims and resolves contract/gig milestone disputes (`RELEASE_TO_FREELANCER`, `PARTIAL_SPLIT`, `REFUND_TO_CLIENT`) with contract & user inspection. | **5 / 24** |
| **Compliance Employee** | `COMPLIANCE_ADMIN`, `COMPLIANCE_OFFICER` (legacy) | `Compliance Admin`, `Compliance Officer (legacy)` | Owns Fayda KYC review, Risk/AML (`TMS`) alert review & STR filing, profile report moderation, top-up receipt approvals, audit logs, targeted user messaging, monitoring, read/claim dispute access, and assigned support threads. | **11 / 24** |
| **Support Employee** | `SUPPORT` | `Support Agent` | Full support conversation queue visibility (`isFullStaff`), live chat reply/internal notes/claim/close/reopen, read-only user lookup, targeted user messaging and own profile. | **4 / 24** |

> **Verified RBAC Mismatches & Backend-Only Capabilities**:
> - **Receipt Approvals mismatch**: `OPERATIONS_ADMIN` and `FINANCE_ADMIN` hold `receipts.view` in `permissions.ts`, whereas `opsPerms.ts` gates the **Receipt Approvals** (`receipts`) page on `topups.review` (held only by `SUPER_ADMIN`, `ADMIN`, `COMPLIANCE_ADMIN`, and `COMPLIANCE_OFFICER`). Backend receipt endpoints likewise gate on `topups.review`.
> - **Read vs. Action sub-splits**:
>   - `Escrow Control`: `OPERATIONS_ADMIN` and `FINANCE_ADMIN` hold `escrow.view` (can open the page and inspect milestones) but lack `escrow.release` and `escrow.freeze` (`403` on release or hold).
>   - `Disputes & Mediation`: `OPERATIONS_ADMIN` holds `disputes.view` only; `COMPLIANCE_ADMIN` / `COMPLIANCE_OFFICER` hold `disputes.view` + `disputes.mediate` (can claim cases) without `disputes.resolve` (`403` on binding settlement).
>   - `Profile Reports -> User Suspension`: `COMPLIANCE_ADMIN` / `COMPLIANCE_OFFICER` hold `profiles.moderate` without `users.suspend`; clicking **Ban & Suspend** submits the moderation `BAN_USER` decision cleanly while its secondary `opsApi.suspendUser` call suppresses errors in `.catch(() => {})`.
>   - `User Directory -> Force KYC Re-review`: `OPERATIONS_ADMIN` holds `users.view` + `users.suspend` (cannot force KYC re-review unless also holding `kyc.review`). `COMPLIANCE_ADMIN` / `COMPLIANCE_OFFICER` hold `kyc.review` without `users.suspend`.
>   - `Support Desk Scoping`: `GET /api/v1/chat/admin/conversations` grants full-queue visibility only to `isFullStaff` (`ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `SUPPORT`); `COMPLIANCE_ADMIN` / `COMPLIANCE_OFFICER` only receive conversations already assigned to their `staffId` unless holding one of those roles.
> - **Unmounted / Backend-Only Admin Routes** (exist in backend permissions/routers with no mounted Operations Console page):
>   - `incidents.manage` (`POST /api/v1/admin/incidents/breach`, `GET /api/v1/admin/incidents/breaches`)
>   - `settings.manage` (permission declared in `permissions.ts`)
>   - `POST /api/v1/disputes/:id/arbitration-award` (`opsApi.awardDispute` declared in `opsApi.ts` but uncalled by any UI component)
>   - `PATCH /api/v1/chat/admin/conversations/:id/assign` (`ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`)
>   - `POST /api/v1/telegram/set-webhook` (`bot.manage`)
>   - `GET /api/v1/finance/reconciliation` and `GET /api/v1/finance/ledger/fees`

### 1.2 Step-Up Fresh Authentication (`requireFreshAuth(300)`)

- Sensitive administrative and financial write routes enforce `requireFreshAuth(300)` in the backend, requiring a password-verified `auth_time` within the last 300 seconds (5 minutes). The admin router has **35 registrations**, of which **13** use this gate: gig moderation; escrow release/hold/unhold; user suspend/unsuspend; force KYC re-review; targeted member message; compliant account deletion; staff role/status changes; payout settlement; and opening a breach incident. The gate also covers escrow funding (`/escrow/fund`, `/escrow/fund-from-wallet`), milestone submission and acceptance, wallet withdrawal, and mutual dispute withdrawal. Broadcast sends and cancels use the longer `requireFreshAuth(600)` window.
- Calls exceeding the 5-minute window fail with HTTP `401` (`REAUTH_REQUIRED`); OAuth or Telegram-authenticated sessions without a fresh password timestamp fail with HTTP `403` (`STEP_UP_REQUIRED`).

### 1.3 Sidebar Layout, Badges, Topbar & Responsive Navigation (`OpsConsole.tsx`)

- **Desktop Grid (`>= 1025px`)**: Root CSS uses 90% desktop font-size scaling inside a `256px minmax(0, 1fr)` grid (`ops-console.css`). Brand header displays `Yekis Operations` plus a sidebar collapse toggle (`PanelLeftClose` / `PanelLeftOpen`) synced with `ShadcnLayoutContext` (`sidebar` / `inset` / `floating` variants, `compact` / `comfortable` density, configurable `--sh-radius`).
- **Sidebar Footer User Chip**: Renders `YekisAvatar`, user display name, formatted role label (`ROLE_LABEL[user.staffRole]`), direct button opening **My Profile** (`profile`), and **Log out** (`LogOut`).
- **Live Sidebar Badges (`opsApi.badges()`)**: Polls `GET /api/v1/admin/metrics` with `ignoreAllErrors: true` (suppressing `403` on roles lacking metrics access) and renders bold count badges whenever a queue count exceeds `0`:
  - `support` <- `openTickets`
  - `disputes` <- `openDisputes`
  - `risk` <- `openRiskFlags`
  - `kyc` <- `pendingKyc`
  - `reports` <- `openProfileReports`
  - `gigs` <- `pendingGigs`
  - `receipts` <- `pendingReceipts`
  - `payouts` <- `pendingPayouts`
  - `recon` <- `pendingPayments` *(maps pending inbound payments count to the Reconciliation badge)*
  - `monitoring` <- `0` *(hardcoded `0` in `loadBadges()`, so no sidebar badge renders even when `Overview` displays degraded health checks)*
- **Topbar Controls**:
  - **Back button (`history`)**: Tracks up to the last 15 visited pages (`slice(-14)`).
  - **Breadcrumb**: Shows Group > Active Page (plus `#<focusId>` chip when navigated to a deep-linked record; group label hides at `<= 1024px`).
  - **Quick Jump (`Ctrl/Cmd + K` / `Esc`)**: Opens `CommandPalette` (renders full `.ops-cmd-trigger` input bar on desktop, compact `.ops-mobile-search-btn` at `<= 1024px`).
  - **Layout Customizer Drawer**: Opens `LayoutCustomizerDrawer` (`ShadcnLayoutContext`).
  - **Sound Toggle**: Toggles notification chime preference.
  - **Theme Toggle**: Switches light/dark themes on `:root[data-theme]`.
  - **Notification Bell (`NotificationBell`)**: Live socket (`notify:*`) + persisted notifications panel with role-aware navigation.
- **Mobile & Tablet (`<= 1024px` / `<= 768px`)**:
  - At `<= 1024px`, sidebar converts into off-canvas drawer `#ops-mobile-drawer`.
  - At `<= 768px`, `.ops-bottom-nav` pins the **first 4 permitted sidebar items** for the user's role plus a **Menu** button to toggle `#ops-mobile-drawer`.

---

## 2. Sidebar Role Visibility & Route Map

All 24 pages use in-console state navigation (`OpsPageId`) inside `OpsConsole.tsx` (`PAGE_MAP`), optionally paired with a `focusId` when jumping from another page, search result, or notification. Primary list calls run through `opsListApi.*` with `strictErrors: true` (`ApiClient.isStaffApiPath`), never falling back to `mockStore`.

| Group | Page Title | `OpsPageId` | Gate Permission (`opsPerms.ts`) | Admin (`SUPER_ADMIN`, `ADMIN`) | `OPERATIONS_ADMIN` | `FINANCE_ADMIN` | `DISPUTE_MEDIATOR` | `COMPLIANCE_ADMIN` / `_OFFICER` | `SUPPORT` | Primary Component |
|---|---|---|---|---|---|---|---|---|---|---|
| **Overview** | Overview | `overview` | `overview.view` | Full (all feeds) | Filtered feeds | Filtered feeds | Filtered feeds | Filtered feeds | Minimal feeds | `Overview.tsx` |
| **Overview** | Member Retention | `retention` | `reports.view` | Full | Hidden | Full | Hidden | Hidden | Hidden | `Retention.tsx` |
| **Cases** | Support Desk | `support` | `support.view` | Full queue | Full queue | Hidden | Hidden | Assigned only | Full queue | `SupportDesk.tsx` |
| **Cases** | Disputes & Mediation | `dispute-queue` | `disputes.view` | View + Claim + Resolve | View only | Hidden | View + Claim + Resolve | View + Claim only | Hidden | `DisputeQueue.tsx` |
| **Cases** | Risk & AML Alerts | `risk` | `tms.view` | Full + `tms.review` | Hidden | Hidden | Hidden | Full + `tms.review` | Hidden | `Risk.tsx` |
| **Review Queues** | KYC Identity | `kyc` | `kyc.view` | Full + `kyc.review` | Hidden | Hidden | Hidden | Full + `kyc.review` | Hidden | `KycQueue.tsx` |
| **Review Queues** | Profile Reports | `reports-queue` | `profiles.moderate` | Full + User Suspend | Hidden | Hidden | Hidden | Moderate only | Hidden | `ReportsQueue.tsx` |
| **Review Queues** | Gig Moderation | `gigs-moderation` | `gigs.moderate` | Admin-only | Hidden | Hidden | Hidden | Hidden | Hidden | `GigModeration.tsx` |
| **Review Queues** | Receipt Approvals | `receipts` | `topups.review` | Full | Hidden | Hidden | Hidden | Full | Hidden | `Receipts.tsx` |
| **Financial** | Contracts | `contracts` | `contracts.view` | Full | Full | Hidden | Full | Hidden | Hidden | `Contracts.tsx` |
| **Financial** | Payments | `payments` | `payments.view` | Full | Full | Full | Hidden | Hidden | Hidden | `Payments.tsx` |
| **Financial** | Payouts | `payouts` | `payouts.view` | Full + `payouts.settle` | Full + `payouts.settle` | Full + `payouts.settle` | Hidden | Hidden | Hidden | `Payouts.tsx` |
| **Financial** | Escrow Control | `escrow` | `escrow.view` | View + Release + Hold | View only | View only | Hidden | Hidden | Hidden | `Escrow.tsx` |
| **Financial** | Reconciliation | `reconciliation` | `reconciliation.view` | Full | Hidden | Full | Hidden | Hidden | Hidden | `Reconciliation.tsx` |
| **Financial** | ERCA Withholding | `withholding` | `ledger.view` | Full | Hidden | Full | Hidden | Hidden | Hidden | `WithholdingReports.tsx` |
| **Financial** | Platform Ledger | `ledger` | `ledger.view` | Full | Hidden | Full | Hidden | Hidden | Hidden | `Ledger.tsx` |
| **Financial** | Reports & Analytics | `reports` | `reports.view` | Full | Hidden | Full | Hidden | Hidden | Hidden | `Reports.tsx` |
| **Administration** | User Directory | `users` | `users.view` | View + Suspend + KYC + Message + Close/Erase | View + Suspend + Message | View only | View only | View + KYC + Message | View + Message | `Users.tsx` |
| **Administration** | Staff & Roles | `staff` | `admins.manage` | Admin-only | Hidden | Hidden | Hidden | Hidden | Hidden | `Staff.tsx` |
| **Administration** | Featured Talent | `featured` | `featured.manage` | Admin-only | Hidden | Hidden | Hidden | Hidden | Hidden | `FeaturedTalent.tsx` |
| **Administration** | Telegram Bot | `bot` | `bot.manage` | Admin-only | Hidden | Hidden | Hidden | Hidden | Hidden | `BotOperations.tsx` |
| **Administration** | Audit Logs | `audit` | `audit.view` | Full | Hidden | Full | Hidden | Full | Hidden | `AuditLogs.tsx` |
| **Administration** | System Health | `monitoring` | `monitoring.view` | Full | Full | Hidden | Hidden | Full | Hidden | `Monitoring.tsx` |
| **Account** | My Profile | `profile` | `null` (all staff) | Self-service | Self-service | Self-service | Self-service | Self-service | Self-service | `Profile.tsx` |

The live backend matrix contains **32** permission keys. The seven platform-administration keys reserved to `SUPER_ADMIN`/`ADMIN` are `users.delete`, `featured.manage`, `bot.manage`, `escrow.freeze`, `escrow.release`, `admins.manage` and `settings.manage`. `gigs.moderate` is also assigned only to those two roles, so the matrix has eight keys with no departmental-role grant; the seven-key list above is the high-impact administration set. `users.message` is granted to `SUPER_ADMIN`, legacy `ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER` and `SUPPORT`.

---

## 3. Detailed Feature Reference (All 24 Sidebar Pages)

### 3.1 Overview (`overview`) — Operations Command Center

- **Component**: `apps/frontend/src/pages/ops/pages/Overview.tsx`
- **Permission Gate**: `overview.view` (visible to **all 8 Admin and Employee roles**).
- **Admin vs. Employee Differences**: Runs `loadOverview()` (`11` parallel calls wrapped in `soft()`, suppressing HTTP `403`). **Admins** populate every KPI, chart, Action Center item, Workboard lane, and System Health card. **Employees** only populate feeds allowed by their `staffRole`; unauthorized widgets remain empty/zero rather than failing the dashboard.
- **What It Shows & Executes**: Dual-mode command surface (`Executive Command` / `dashboard-1` and `Operations Console` / `dashboard-2` with Cross-Queue Ledger, 4-column Workboard, and chronological SLA Schedule), 4 expandable KPI cards, prioritized Action Center (`buildActionItems`), inbound/payout charts, escrow custody donut, queue workload bars, infrastructure checks, and recent audit trail.
- **Full Documentation**: Covered widget-by-widget in [docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md](./ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md).

---

### 3.2 Member Retention (`retention`)
- **Component**: `apps/frontend/src/pages/ops/pages/Retention.tsx`
- **Permission Gate**: `reports.view`
  - **Admin & Finance Admin**: Full view.
  - **Operations Admin / Dispute Mediator / Compliance Admin / Compliance Officer / Support**: Hidden.
- **Backend**: `GET /api/v1/admin/engagement/metrics` (`requirePermission("reports.view")`), served by the one shared service `apps/backend/src/lib/engagement/retentionMetrics.ts`. **Staff-only**: no public marketing page, landing page or member-facing surface displays these figures, and the Operations Console is their only reader.
- **What It Shows**:
  - **Staff-only banner**: States plainly that the figures are internal and that no public page displays them.
  - **Journey funnels (Client / Freelancer)**: A nested ladder — `Registered → Contact verified → Identity verified → First marketplace action → Contract signed → Milestone completed` — with the member count and the share of registered members at each step. Each step requires every earlier step, so the counts can never run backwards.
  - **Registration cohorts**: A table of registration months, the number of members in each cohort, and the members with tracked activity in month 0 through month N after registration.
  - **Withheld figures are explained, never filled in**: a journey population below `RETENTION_METRICS_MIN_BASE` and a registration month below `RETENTION_METRICS_MIN_COHORT` are withheld, and the page says how many months were withheld. A cohort month that has not finished, one the event log did not cover, and one whose records have passed the retention window render as a dash with the reason in its tooltip — never as a zero.
  - **Provenance footer**: the moment the figures were computed and the first tracked activity on record.
- **What It Executes**:
  - Read-only inspection, plus a **Recalculate** button that re-runs the query. Errors render as an error box (`503 RETENTION_METRICS_UNAVAILABLE`), never as an empty console — a broken query must never read as "no members".

---

### 3.3 Support Desk (`support`)

- **Component**: `apps/frontend/src/pages/ops/pages/SupportDesk.tsx`
- **Permission Gate**: `support.view`
  - **Admin / Operations Admin / Support**: Full ticket queue visibility via `isFullStaff` (`ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `SUPPORT`).
  - **Compliance Admin / Compliance Officer**: Can open `Support Desk`, but `GET /api/v1/chat/admin/conversations` filters to `staffId === req.user.id` because compliance roles are not in `isFullStaff`.
  - **Finance Admin / Dispute Mediator**: Hidden.
- **What It Shows**:
  - **KPI Strip**: Open conversations, unassigned count, breached/SLA-warning tickets (`server SLA badges`), and total loaded threads.
  - **Filter Bar**: Filter by ticket `status`, `assignment` (unassigned / mine / all), and `sort`.
  - **Split-Pane Thread & Live Transcript**: Ticket list with SLA badges, counterparty user profile summary, real-time message thread (`chat:new_message`, `chat:new_conversation`, `conversation:<id>` + `chat:message` socket events with a `15s` polling fallback), attachments, and clearly tagged internal staff notes (`origin: "STAFF_INTERNAL"`).
- **What It Executes**:
  - **Claim Thread**: Assigns the ticket to the current operator.
  - **Send Public Reply / Internal Staff Note**: Posts message to the thread; toggling the **Internal staff-only note** checkbox sets `origin: "STAFF_INTERNAL"` so users never see internal coordination notes. Supports file attachment upload.
  - **Close / Reopen Ticket**: Updates ticket lifecycle state cleanly via backend support endpoints.
  - *Backend-only sibling*: `PATCH /api/v1/chat/admin/conversations/:id/assign` (`ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`) exists on the backend for manager reassignment, though the UI primarily relies on self-claim.

---

### 3.4 Disputes & Mediation (`dispute-queue`)

- **Component**: `apps/frontend/src/pages/ops/pages/DisputeQueue.tsx`
- **Permission Gate**: `disputes.view`
  - **Admin & Dispute Mediator**: Full visibility + claim (`disputes.mediate`) + binding settlement (`disputes.resolve`).
  - **Compliance Admin / Compliance Officer**: Full visibility + **Claim case** (`disputes.mediate`), but lacks `disputes.resolve` (binding resolution fails with `403`).
  - **Operations Admin**: View-only (`disputes.view` only); both claim and resolve actions fail with `403`.
  - **Finance Admin / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & SLA Breach Banner**: Active disputes, unclaimed/assigned split, arbitration stage count, and red SLA breach banner when any case exceeds its negotiation/mediation deadline.
  - **Filters & Split-Pane Inspector**: Search and filter by stage/status; right inspector shows disputed contract/gig details, milestone escrow amount, SLA timers, party profiles, Stage 2 evidence chat stream, and deliverable viewer powered by `EvidenceViewer`.
  - **Financial Split Preview**: Displays net payout math preview when `PARTIAL_SPLIT` is selected (`Math.round(fGross * 0.075)` platform fee deduction; preview hardcodes `wh = 0` to mirror deferred WHT policy).
- **What It Executes**:
  - **Keyboard Navigation**: `ArrowUp` / `ArrowDown` cycles through queue items.
  - **Claim Case**: Assigns the dispute to the logged-in mediator (`disputes.mediate`).
  - **Mediation Resolution (`disputes.resolve`)**: Executes binding settlement outcome (`RELEASE_TO_FREELANCER`, `PARTIAL_SPLIT`, or `REFUND_TO_CLIENT`), triggering atomic escrow release/refund and ledger entries.
  - **Stage Workflow Actions (`Add evidence note` via `OpsActionModal`, `Escalate stage`, `Send to arbitration`)**: Invokes `/disputes/:id/evidence`, `/disputes/:id/escalate`, and `/disputes/:id/arbitration`. *Important verified caveat*: in `apps/backend/src/modules/disputes/dispute.service.ts` (`L168`, `L209`, `L680`, `L960-L976`), these three handlers call `getDisputeForParty(disputeId, userId)` which throws `NotDisputePartyError` (`403 NOT_PARTY`) for any caller who is not `contract.clientId`/`freelancerId` or `gigOrder.clientId`/`gig.freelancerId`. Non-party staff must use **Claim case** and **Resolve** rather than party stage transitions. Meanwhile, `opsApi.awardDispute` (`POST /api/v1/disputes/:id/arbitration-award`) is declared in `opsApi.ts` (`L1314`) but not wired to any button in `DisputeQueue.tsx`.

---

### 3.5 Risk & AML Alerts (`risk`)

- **Component**: `apps/frontend/src/pages/ops/pages/Risk.tsx`
- **Permission Gate**: `tms.view` (actions require `tms.review`)
  - **Admin, Compliance Admin & Compliance Officer**: Full view and full remediation actions (`tms.review`).
  - **Operations Admin / Finance Admin / Dispute Mediator / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Critical Alert Banner**: Four colour-toned, clickable tiles — every matching flag (blue), open flags on the page (amber), critical `WALLET_MISMATCH` on the page (red) and flags under STR review (violet). Clicking a tile applies or clears its filter. A critical-severity alert banner sits below when open flags exist. Tone colours the label, value and bare icon only; card surface and geometry are unchanged, and `aria-pressed` reports the active filter.
  - **Filter Bar & Rule Inspector**: Filter by `flagType` and `status`. Detail pane displays user KYC summary, cumulative `flagCount`, existing STR reference, and an expandable **Rule detail** box showing the raw JSON TMS trigger payload.
  - **Case workspace (evidence + conversation)**: The expanded flag splits into the evidence column and `CaseMessagePanel`. The panel loads the member's newest `SUPPORT` thread (`GET /chat/admin/users/:userId/thread`), renders it as an `aria-live` log, and prefills a rule-aware draft — `WALLET_MISMATCH` asks which phone and payout account were used; every other rule names itself. The first send calls `POST /chat/admin/conversations/message-user`; later messages call it again so the thread is reopened and the officer stays a participant. Enter sends (ignored while an IME is composing), Shift+Enter inserts a newline, and **Open in Support Desk** hands the thread to the full inbox.
- **What It Executes** (all actions via `OpsActionModal` requiring `tms.review`):
  - **File STR**: Records an Ethiopian FIC Suspicious Transaction Report reference/notes, with an optional checkbox to simultaneously suspend the flagged user account.
  - **Dismiss Flag**: Marks the alert dismissed with mandatory audit rationale.
  - **Lift Hold**: Clears temporary compliance holds on the flagged record/user with written justification.
  - **Credit Client**: For a late successful top-up (`WALLET_MISMATCH` with `source = topup_late_success`), posts the ledger entry that credits the client's wallet; dismissing the same flag without credit closes it on the top-up too.

---

### 3.6 KYC Identity (`kyc`)

- **Component**: `apps/frontend/src/pages/ops/pages/KycQueue.tsx`
- **Permission Gate**: `kyc.view` (decisions require `kyc.review`)
  - **Admin, Compliance Admin & Compliance Officer**: Full queue inspection and Approve/Reject actions (`kyc.review`).
  - **Operations Admin / Finance Admin / Dispute Mediator / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Under-Review Notice**: Pending/Under-Review/Approved/Rejected metrics plus server-derived notice card distinguishing `underReview` from fresh `pending` submissions.
  - **ChecksRow Verification Matrix**: Renders `faydaA` (Fayda automated check), `faydaS` (Fayda selfie/similarity), `pep` (Politically Exposed Person / sanctions screen), and `dup` (duplicate identity detection), plus automated `flag` routing notices.
  - **Document Inspection & History**: Signed private document tiles inspected through `EvidenceViewer` (`National ID` / Fayda front/back & selfie) alongside prior `kycHistory`.
- **What It Executes**:
  - **Keyboard Hotkeys**: `ArrowUp` / `ArrowDown` navigate queue; `A` opens/triggers Approve; `R` focuses/triggers Reject.
  - **Approve**: Verifies applicant identity and advances user KYC state.
  - **Reject**: Requires selecting a rejection preset or typing a custom reason before denying verification.
  - **Ask for Clearer Photo**: One-click standardized rejection using `KYC_CLEARER_REASON` so the user can re-upload legible documents cleanly.

---

### 3.7 Profile Reports (`reports-queue`)

- **Component**: `apps/frontend/src/pages/ops/pages/ReportsQueue.tsx`
- **Permission Gate**: `profiles.moderate`
  - **Admin**: Full moderation plus effective **Ban & Suspend** enforcement.
  - **Compliance Admin & Compliance Officer**: Full profile moderation (`DISMISS`, `HIDE_PROFILE`, `BAN_USER` on report record). Note that the secondary `opsApi.suspendUser` call inside **Ban & Suspend** is `.catch(() => {})` wrapped because compliance roles do not hold `users.suspend`.
  - **Operations Admin / Finance Admin / Dispute Mediator / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Header Action**: Open/High-Severity/Resolved metrics plus header CTA **Refresh Featured Carousel** (`POST /api/v1/featured/staff/refresh` — restricted on backend to roles holding `featured.manage` / Admin).
  - **Filter Bar**: Filters by `status`, `reasonFilter`, and `severityFilter` (client-side filter applied to the mapped response page). Auto-selects the first row on load.
  - **Safety Inspector & Evidence**: Automated Trust & Safety rule checks, `flaggedExcerpt`, reporter rationale, `EvidenceViewer` attachments, enforcement templates, and **Inspect User Directory** deep link (`users#<reportedUserId>`).
- **What It Executes**:
  - **Keyboard Hotkeys**: `ArrowUp` / `ArrowDown` navigate; `H` = Hide Profile; `B` = Ban & Suspend; `D` = Dismiss; `R` = Reset/Focus.
  - **Dismiss (No Action)**: Closes report without penalizing the reported profile.
  - **Hide Profile**: Applies profile visibility moderation on the reported freelancer/user.
  - **Ban & Suspend**: Marks report `BAN_USER` and attempts `opsApi.suspendUser` (succeeds for Admins; secondary account suspension call catches `403` silently for Compliance roles lacking `users.suspend`).

---

### 3.8 Gig Moderation (`gigs-moderation`)

- **Component**: `apps/frontend/src/pages/ops/pages/GigModeration.tsx`
- **Permission Gate**: `gigs.moderate` (**Admin-only** — `SUPER_ADMIN` and legacy `ADMIN`).
- **What It Shows**:
  - **Status Filter Bar**: Defaults to `DRAFT` pending review; supports switching moderation status states.
  - **Gig Detail Pane**: Freelancer identity, gig title, category, description, pricing tiers/packages, and moderation decision textarea.
- **What It Executes**:
  - **Approve & Publish**: Publishes the gig to the public marketplace (`ACTIVE`).
  - **Reject**: Sets status to `REJECTED`; enforces minimum `10` characters in the moderation feedback textarea before submission.

---

### 3.9 Receipt Approvals (`receipts`)

- **Component**: `apps/frontend/src/pages/ops/pages/Receipts.tsx`
- **Permission Gate**: `topups.review`
  - **Admin, Compliance Admin & Compliance Officer**: Full view and decision authority (`Approve & credit`, `Reject`, `Flag as suspicious`).
  - **Operations Admin / Finance Admin / Dispute Mediator / Support**: Hidden in UI (despite `OPERATIONS_ADMIN` and `FINANCE_ADMIN` holding `receipts.view` in backend `permissions.ts`, both backend top-up routes and `opsPerms.ts` enforce `topups.review`).
- **What It Shows**:
  - **KPI Strip & Table**: Defaults to `PENDING` submissions inside `OpsTable`. Displays reference ID, user, ETB amount, bank/payment channel, timestamp, and a clickable receipt icon that opens `topUpReceiptUrl` in a new browser tab (`window.open`).
  - **Expandable Decision Row**: Inline/expanded controls for review notes and compliance decisioning.
- **What It Executes**:
  - **Approve & Credit**: Credits the verified ETB top-up into the client's wallet and logs the ledger entry.
  - **Reject**: Denies receipt via `OpsActionModal` with mandatory rejection reason.
  - **Flag as Suspicious**: Escalates the top-up receipt via `OpsActionModal` for compliance/AML scrutiny.

---

### 3.10 Contracts (`contracts`)

- **Component**: `apps/frontend/src/pages/ops/pages/Contracts.tsx`
- **Permission Gate**: `contracts.view`
  - **Admin, Operations Admin, Dispute Mediator**: Full contract & milestone inspection.
  - **Finance Admin / Compliance Admin / Compliance Officer / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Filters**: Active, completed, disputed, and total ETB value metrics; search bar + status dropdown; CSV export button (`opsExport.ts`).
  - **Lazy Contract Detail Inspector (`GET /api/v1/admin/contracts/:id`)**: Client & freelancer identity and KYC verification badges, milestone breakdown table, inbound payments history, live `sel.feeConfiguration` panel (7.5% platform fee, WHT deferred).
  - **Verified UI Copy Caveat**: Line `L379` still renders static subtitle text `"10% Platform Commission · 3% ERCA WHT"`, whereas the detail grid directly below reads the live `sel.feeConfiguration` payload (`7.5%` commission, WHT deferred).
  - **Evidence & Document Previews**: `EvidenceViewer` tabs for signed contract agreements and generated WHT tax schedule sheets.
- **What It Executes**:
  - Read-only inspection + CSV export.
  - Four cross-workbench jump buttons pre-filtering related consoles: **Escrow Control** (`escrow`), **Disputes** (`dispute-queue`), **Payments** (`payments`), and **User Directory** (`users`).

---

### 3.11 Payments (`payments`)

- **Component**: `apps/frontend/src/pages/ops/pages/Payments.tsx`
- **Permission Gate**: `payments.view`
  - **Admin, Operations Admin, Finance Admin**: Full view.
  - **Dispute Mediator / Compliance Admin / Compliance Officer / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Filters**: Settled, pending, failed, and total ETB gateway volume; filters by `status` and payment `provider` (`TELEBIRR`, `CBE_BIRR`, `MPESA`, manual/internal); CSV export button.
  - **Split-Pane Inspector**: Read-only gateway verification checks, provider transaction references, webhook timestamps, and `EvidenceViewer` payment slip & webhook payload logs.
- **What It Executes**:
  - Read-only inspection + CSV export.
  - Cross-navigation buttons to **Reconciliation** (`reconciliation`), **Contracts** (`contracts`), **Escrow Control** (`escrow`), **Platform Ledger** (`ledger`), and **Disputes** (`dispute-queue`).

---

### 3.12 Payouts (`payouts`)

- **Component**: `apps/frontend/src/pages/ops/pages/Payouts.tsx`
- **Permission Gate**: `payouts.view` (settlement requires `payouts.settle`)
  - **Admin, Operations Admin, Finance Admin**: Hold both `payouts.view` and `payouts.settle`, granting full read + disbursement settlement controls.
  - **Dispute Mediator / Compliance Admin / Compliance Officer / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Pending Banner**: Pending disbursements count/value, settled volume, failed volume, and CSV export.
  - **Split-Pane Inspector**: Beneficiary KYC status check, WHT / net disbursement breakdown, bank/mobile-money destination, and `EvidenceViewer` disbursement slip & WHT sheet previews.
- **What It Executes**:
  - **Confirm Disbursement (`CONFIRMED`)**: Requires an external settlement `ref` (`min 4` characters), finalizes payout state, and posts ledger entries.
  - **Fail & Re-Credit Wallet (`FAILED`)**: Requires a failure `reason` (`min 5` characters), marks disbursement failed, and re-credits the freelancer's available wallet balance.

---

### 3.13 Escrow Control (`escrow`)

- **Component**: `apps/frontend/src/pages/ops/pages/Escrow.tsx`
- **Permission Gate**: `escrow.view` (mutations require `escrow.release` and `escrow.freeze`)
  - **Admin (`SUPER_ADMIN`, `ADMIN`)**: Full visibility plus exclusive authority to execute **Full Release to Freelancer**, **Place Admin Hold**, and **Remove Admin Hold**.
  - **Operations Admin & Finance Admin**: View-only (`escrow.view`); lacks `escrow.release` and `escrow.freeze` (execution attempts return `403`).
  - **Dispute Mediator / Compliance Admin / Compliance Officer / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Custody Banner**: Highlights clearing custody accounts (`Accounts 1010 / 1020`) and escrow state distribution (`ESCROW_STATES`); CSV export.
  - **Inspector**: Milestone state, release readiness checklist, `Est. Net Release After 7.5% Fee`, preset/custom audit reason selector (`min 10` characters required), and `EvidenceViewer` deliverable & custody receipt sheets.
- **What It Executes**:
  - **Full Release to Freelancer** (**Admin-only**, `escrow.release`, step-up protected): Releases escrowed milestone funds to freelancer wallet with fee ledger posting.
  - **Place Admin Hold / Remove Admin Hold** (**Admin-only**, `escrow.freeze`, step-up protected): Freezes or unfreezes milestone release with mandatory `>= 10`-character audit justification.
  - **Open in Dispute Mediation**: Deep links to `dispute-queue` when conflict requires formal mediation.

---

### 3.14 Reconciliation (`reconciliation`)

- **Component**: `apps/frontend/src/pages/ops/pages/Reconciliation.tsx`
- **Permission Gate**: `reconciliation.view`
  - **Admin & Finance Admin**: Full access.
  - **Operations Admin / Dispute Mediator / Compliance Admin / Compliance Officer / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & Mismatch Banner**: Unmatched/variance alerts banner, clearing totals, filters, and page CSV export.
  - **Note on Search**: Client-side search input filters the currently loaded page (`opsListApi.reconciliation`).
  - **Split-Pane Comparison**: Side-by-side Provider Settlement Amount vs. Expected Milestone Amount, Variance calculation, Clearing Account Code (`1010` / `1020` / `1030`), and `EvidenceViewer` manifest & audit trail sheets.
- **What It Executes**:
  - **Export Exception CSV** (per selected exception row) and full-list CSV export.
  - Cross-navigation buttons to **Platform Ledger** (`ledger`), **Escrow Control** (`escrow`), and **Payments** (`payments`).

---

### 3.15 ERCA Withholding (`withholding`)

- **Component**: `apps/frontend/src/pages/ops/pages/WithholdingReports.tsx`
- **Permission Gate**: `ledger.view`
  - **Admin & Finance Admin**: Full view and ERA filing completion authority.
  - **All Other Employee Roles**: Hidden.
- **What It Shows**:
  - **KPI Strip & Period List**: Calls `opsApi.withholdingReports({ limit: 50 })`. Displays Ethiopian Revenue & Customs Authority (ERCA) WHT-03 monthly filing periods, withheld totals, unfiled vs. filed counts, and filing timestamps.
- **What It Executes**:
  - **Mark Filed with ERA Reference**: Accepts filing reference (`min 4` characters) and submits `POST /api/v1/finance/withholding/:reportId/file` (note: backend router protects `/api/v1/finance/*` via `ledger.view` / staff guard) to close the period with audit confirmation.
  - **Period CSV & All-Period CSV Export**: Exports statutory withholding schedules ready for offline ERCA upload/archival.

---

### 3.16 Platform Ledger (`ledger`)

- **Component**: `apps/frontend/src/pages/ops/pages/Ledger.tsx`
- **Permission Gate**: `ledger.view`
  - **Admin & Finance Admin**: Full double-entry accounting ledger inspection.
  - **All Other Employee Roles**: Hidden.
- **What It Shows**:
  - **Journal Detail Header**: White breadcrumb/total strip (`Ledger / <reference type> · <posted date>` with a 4-digit year, right-aligned `ETB <total>`) above the journal description title and bold text-only `Balanced` / `Unbalanced` status (`discrepancyMinor === 0`, no background pill).
  - **Journal Entries Card**: Semantic debit/credit table for the selected journal's real itemized `entries[]` legs (`Account` code prefix + friendly label, `Type`, `Debit (ETB)`, `Credit (ETB)`, `—` for the zero side, bold `Total` footer from the journal totals). Long account labels truncate visually while the full `code · name` stays in the DOM and `title`.
  - **References Card**: `Journal ID`, `Source` (`refId`, falling back to the journal id) and `Idempotency key` in monospace, wrapping long identifiers.
  - **Current Account Balances Rail**: All chart-of-accounts balances (no `12`-card cap): core GL accounts sorted by code with friendly labels (`Telebirr settlement`, `CBE settlement`, `Milestone escrow pool`, `Withholding tax payable`, `Commission revenue`, `Disbursement fee revenue`, etc.), a combined `N user wallets (net)` liability row aggregating all `2100-USER-*` accounts, and individual negative wallet rows in bold red (`--tone-danger-ink`). The card footer confirms global `SUM(debits) === SUM(credits)` with entry and journal counts.
  - **Journal Switcher & Pager**: Journal select, server-debounced search (`q`, minimum 2 characters over description/reference ID/idempotency key), `JOURNAL_TYPES` type filter, Refresh, and server pagination (`25` per page). `focusId` deep links select the target journal and clear an incompatible type filter.
- **What It Executes**:
  - **Open reconciliation queue**: Navigates to `reconciliation` only when `ui.can("reconciliation")` (otherwise hidden).
  - **Export CSV**: Downloads the selected journal's itemized legs (`ledger-journal-<id>`) when loaded, falling back to the server-paginated journal rows page (`yekis-ledger-journals-page-<page>`).
  - **View signed voucher**: Opens the `DOUBLE_ENTRY_JOURNAL_VOUCHER` in `EvidenceViewer` with the journal description and debit/credit totals.

---

### 3.17 Reports & Analytics (`reports`)

- **Component**: `apps/frontend/src/pages/ops/pages/Reports.tsx`
- **Permission Gate**: `reports.view`
  - **Admin & Finance Admin**: Full platform BI analytics.
  - **All Other Employee Roles**: Hidden.
- **What It Shows**:
  - **Server-Aggregated Financial & Marketplace KPIs**: Reads `GET /api/v1/admin/reports/summary` (true full-database SQL/Prisma aggregation across all-time records, unlike `Overview.tsx` which buckets the latest `100` rows). `Provider Escrow Payment Volume` (`transactionVolumeMinor`, provider-funded `PaymentTransaction` only) and `Approved Client Wallet Top-Ups` (`approvedWalletTopUpsMinor`, approved `WalletTopUp` rows) are reported as two separate metrics — wallet-funded escrow never creates a `PaymentTransaction`, and the two figures are never added together.
  - **Trailing-6-Month DB Charts**: `AreaChart` of monthly provider escrow payment volume and `BarChart` of payment rail throughput across **Telebirr**, **CBE Birr**, and **M-Pesa**.
  - **5 Interactive Live Queue Cohorts**: Clickable cards (`payouts`, `recon`, `disputes`, `escrows`, `risk`) linking straight into their authoritative workbenches (note: Finance employees clicking `disputes` or `risk` land inside `OpsConsole` where unauthorized pages remain gated).
  - **Marketplace Breakdown**: **Users by Role** and **Contracts by Status** count-based `Donut` charts plus **Completed by Category** horizontal `HBars`.
- **What It Executes**:
  - **Export Analytics CSV** (`opsExport.ts`) and deep links from queue cohorts to operational workbenches.

---

### 3.18 User Directory (`users`)

- **Component**: `apps/frontend/src/pages/ops/pages/Users.tsx`
- **Permission Gate**: `users.view` for the directory, plus `users.suspend` for suspend/reinstate, `users.message` for targeted messaging, `kyc.review` for force KYC re-review, `users.delete` for account closure, and `audit.view` for deletion-reason evidence in user detail.
  - **Admin**: Full inspection + Suspend/Reinstate + Force KYC Re-review + targeted Message + **Close account & erase**.
  - **Operations Admin**: Full inspection + **Suspend / Reinstate account** + targeted **Message user**; cannot trigger KYC re-review without `kyc.review`, close an account, or read deletion-reason metadata without `audit.view`.
  - **Compliance Admin & Compliance Officer**: Full inspection + **Force KYC re-review** + targeted **Message user**; cannot suspend/reinstate or close an account.
  - **Support**: Read-only inspection + targeted **Message user**.
  - **Finance Admin, Dispute Mediator**: Read-only inspection (`users.view` only).
- **What It Shows**:
  - **KPI Strip & Searchable Table**: Role filter + search (`OpsTable` paginated list), including a closed-account count and KYC-verified count.
  - **Click-Through User Detail (`GET /api/v1/admin/users/:id`)**: Wallet balance, Fayda KYC status, profile completeness, activity counters, recent support threads and recent audit events. A closed account is labelled **ERASED** and states that personal data/credentials were erased while legally required financial and AML records remain.
  - **Audit-Gated Deletion Reason**: Recent `ADMIN_USER_DELETION_REQUESTED`, `ADMIN_USER_DELETION_BLOCKED`, `ADMIN_USER_DELETION_FAILED`, `ADMIN_USER_DELETED` and `PRIVACY_DATA_ERASED` activity can show the mandatory reason only when the signed-in staff identity holds `audit.view`; without that key, the event is still visible but its reason metadata is withheld.
- **What It Executes**:
  - **Suspend Account**: Requires reason (`min 5` characters), revokes active access (`users.suspend`).
  - **Reinstate Account**: Restores suspended user status (`users.suspend`).
  - **Force KYC Re-review**: Commits `periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit in one transaction first; if that audit cannot be written, the marker rolls back and no notice is attempted. It then attempts a transactional account notice only to the member's verified, non-erased account address (`emailVerifiedAt` non-null; `kyc.review`; broadcast opt-out does not suppress it). The API response reports `{ attempted, delivered, error, reasonCode }`; the toast and persistent notice distinguish "not attempted" from "attempted but failed", and say only that the transport accepted the notification when `delivered` is true — never that the inbox received it. `KYC_FORCED_REREVIEW_EMAIL_SENT` / `_FAILED` / `_NOT_ATTEMPTED` records the outcome with a stable `reasonCode`; not-attempted rows carry `error: null` and an explanatory `reason`. Outcome audits are best-effort after the committed request transaction, so an audit failure only logs. Notice failure never rolls back the saved review. `email.delivered: true` is the mail service's success flag, not an inbox receipt: with SMTP/Brevo configured it means the transport accepted the request, while the development-only no-transport fallback is a mock success that explicitly did not send mail.
  - **Message User (`POST /api/v1/admin/users/:userId/message`)**: Opens a native `<dialog>` confirmation/form with optional subject (≤120) and required message (1–4000). The server requires fresh strong auth and `users.message`, then returns `202` after the normal notification queue accepts one `admin-message` job. The job persists the in-app notice and attempts configured email, Telegram and Web Push delivery independently (no SMS leg); a job that runs after the account was closed is dropped. `ADMIN_MESSAGE_REQUESTED` is recorded before queueing and `ADMIN_MESSAGE_SENT` after acceptance; actor, target, subject, length and a keyed SHA-256 HMAC fingerprint are audited, but the message body is not.
  - **Close Account & Erase (`DELETE /api/v1/admin/users/:userId`)**: Shown only to full-access administrators with `users.delete`. It opens a native `<dialog>` with an irreversible-action explanation and a required trimmed reason (20–1000). Staff targets and already closed accounts are disabled/refused. The dialog states that personal content and credentials are erased, sessions are revoked, and identity/KYC, financial/ledger, consent, contract/dispute, **gig-order transactions, settlement status and deliverable hashes**, moderation and audit records are retained.
  - **Structured Erasure Blockers**: A `409 ERASURE_BLOCKED` response remains inside the open dialog as an inline accessible error (`role="alert"`), followed by each blocker message. Codes include `WALLET_BALANCE`, `PENDING_PAYOUT`, `PENDING_TOPUP`, `ACTIVE_CONTRACT`, `OPEN_DISPUTE` and `ACTIVE_GIG_ORDER`. A gig order in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` must be completed or cancelled before closure. A successful closure reports the retained categories; completed/cancelled gig-order transaction, settlement-status and deliverable-hash records remain while the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared, and a gig with orders is scrubbed/archived. Two further refusals stay in the same dialog: `409 ERASURE_STORAGE_FAILED` when an uploaded copy could not be deleted from both the bucket and its local-disk fallback (the account stays open so the cleanup can be retried), and `409 ERASURE_STATE_CHANGED` when the target or the acting administrator changed during the operation.
  - **Action Attribution**: The target account is named in each dialog; the API and audit rows attribute both actor and target. Deletion writes `ADMIN_USER_DELETION_REQUESTED`, `ADMIN_USER_DELETION_BLOCKED` when applicable, `ADMIN_USER_DELETION_FAILED` when an attempt does not complete, `PRIVACY_DATA_ERASED` and `ADMIN_USER_DELETED`. Validation and server errors stay in the dialog as `role="alert"` text rather than disappearing into a toast behind inert page content.

---

### 3.19 Staff & Roles (`staff`)

- **Component**: `apps/frontend/src/pages/ops/pages/Staff.tsx`
- **Permission Gate**: `admins.manage` (**Admin-only** — `SUPER_ADMIN` and legacy `ADMIN`).
- **What It Shows**:
  - **Staff Roster Table (`OpsTable`)**: Fetches `GET /api/v1/admin/staff` showing name, email, status, last auth / staff role badge, and inline controls.
  - **Live Permission Matrix**: Fetches `GET /api/v1/admin/permissions/matrix` and renders every `PERMISSIONS` key across active role columns (note: UI matrix table omits the legacy `ADMIN` column while displaying all other roles).
- **What It Executes** (backend enforces `admins.manage` + `requireFreshAuth(300)`):
  - **Edit Role Dropdown (`POST /api/v1/admin/staff/:id/role`)**: Reassigns a staff member to any `StaffRole` or revokes console access (`null` / `No console access`).
  - **Suspend / Reactivate Staff (`POST /api/v1/admin/staff/:id/status`)**: Suspending opens `OpsActionModal` enforcing a mandatory `min 20` characters justification; reactivation restores staff access immediately.

---

### 3.20 Featured Talent (`featured`)

- **Component**: `apps/frontend/src/pages/ops/pages/FeaturedTalent.tsx`
- **Permission Gate**: `featured.manage` (**Admin-only** — `SUPER_ADMIN` and legacy `ADMIN`).
- **What It Shows**: Concise operational controls for homepage and dashboard featured-freelancer curation (pinning form + carousel cache refresh button).
- **What It Executes**:
  - **Pin a Freelancer (`POST /api/v1/featured/staff/pin`)**: Manually pins a chosen freelancer into the featured showcase rotation.
  - **Refresh Carousel (`POST /api/v1/featured/staff/refresh`)**: Recomputes and refreshes the active featured talent pool immediately.

---

### 3.21 Telegram Bot (`bot`)

- **Component**: `apps/frontend/src/pages/ops/pages/BotOperations.tsx` and `apps/frontend/src/pages/ops/pages/BroadcastCenter.tsx`
- **Permission Gate**: `bot.manage` (**Admin-only** — `SUPER_ADMIN` and legacy `ADMIN`).
- **Layout**: The page has two accessible tabs (`role="tablist"`, roving tabindex, arrow/Home/End keys) — **Status** and **Broadcasts**. The broadcasts panel stays mounted while hidden, so switching tabs does not discard an unsaved draft.
- **Status tab — What It Shows**:
  - **Bot Telemetry Cards**: Fetches `GET /api/v1/telegram/health` and `GET /api/v1/telegram/info` to display connection status, bot username/metadata, webhook URL state, and `Pending Updates` count.
- **Status tab — What It Executes** (backend enforces `bot.manage` + `requireFreshAuth(300)`):
  - **Start Polling**: Starts long-polling worker mode.
  - **Stop Bot**: Halts running Telegram bot ingestion.
  - **Delete Webhook**: Confirms via `OpsActionModal` before clearing the active Telegram webhook URL.
  - *Backend-only route*: `POST /api/v1/telegram/set-webhook` is also available in `bot.routes.ts` (`bot.manage`, `requireFreshAuth(300)`) via API/CLI when re-registering a webhook endpoint.
- **Broadcasts tab — What It Shows**:
 - **Destinations**: Native checkboxes for **Bot users**, **Telegram channel**, **Email** and **SMS**, plus a channel picker fed by `GET /api/v1/broadcasts/channels` (the server’s `PUBLISHING_ALLOWED_CHANNELS` allow-list plus `emailConfigured`, `smsConfigured` and `smsProvider`). At least one destination is required; a channel-only run is allowed when the audience is empty. Email is disabled when the server has no SMTP/Brevo transport, and SMS is disabled when no supported provider has its complete credential set; an explicit `SMS_PROVIDER` with incomplete credentials fails closed rather than falling back to another gateway. These flags report configuration, not live provider reachability or handset delivery.
  - **Template picker**: Grouped native `<select>` from `GET /api/v1/broadcasts/presets` (new release, terms, privacy, fees, feature, maintenance, security, welcome) and a **Use template** button that fills name, heading, body, email subject, link, button label and audience. Templates never tick a destination or send on their own.
  - **Composer**: Internal name, audience (with live Telegram, email and SMS counts from `GET /api/v1/broadcasts/audiences`), optional bold heading, escaped message body, optional email subject (≤160), optional image URL and one button URL/label. The Telegram character budget switches from 4,096 to 1,024 when an image is attached; SMS has a separate 1,600-character visible-copy limit. A reach count that cannot be read is shown as loading, unavailable or an error with a retry - never as a fabricated zero - and a channel-only draft does not depend on the member counts at all.
  - **Live preview**: A Telegram-style bubble renders the heading, line breaks and inline button exactly as `composeBroadcastHtml()` builds them; a separate plain-text SMS preview shows the heading, body, labelled public link and the signed **Stop SMS announcements** line. The reach summary includes Telegram, email and SMS.
  - **Content library**: Paginated `OpsTable` from `GET /api/v1/broadcasts` with status filter, name/body search, destination labels, Telegram, email and SMS delivered/total counters (or the channel outcome), author, and per-row Open/Duplicate/Delete actions.
  - **Delivery log**: For the selected broadcast — status pill, Telegram, email and SMS recipient/delivered/failed/remaining counters, a channel card (`channelStatus`, `channelSentAt`, `channelError` and an **Open post** link when a message id exists), `lastError`, the first 20 failed Telegram recipients, separate failed-email and failed-SMS lists, SMS provider evidence, and a Cancel action while `SENDING`. SMS counters and rows come from the durable queue-time `BroadcastSmsDelivery` snapshot; `smsRecipientCount` stays the snapshot size, while a failed SMS row may be a provider refusal, a final compliance skip, a cancellation closure or an unconfirmed send recovered after worker failure. The wire `smsDeliveredCount` is presented as the SMS **accepted** count because `SENT` is provider acceptance, not handset delivery, and the status is derived from the durable counters and provider errors rather than `smsSentAt`. Recovery uses only unresolved snapshot rows, and a redelivered job closes stale `SENDING` claims without resending a claimed or recorded recipient. `SENT` requires the selected provider's explicit acknowledgement and means provider acceptance, not guaranteed handset receipt. A selected destination that matched nobody is not counted as a success, and the run's `lastError` explains the empty audience. While a run is in progress the row is polled every four seconds.
- **Broadcasts tab — What It Executes**:
  - **Save draft** (`POST /api/v1/broadcasts`, `PATCH /api/v1/broadcasts/:id`): creates or updates a `DRAFT`; non-draft rows are read-only.
  - **Send test to me** (`POST /api/v1/broadcasts/:id/test`): saves pending edits first, then sends the persisted content to the signed-in admin’s own linked Telegram chat, verified email and/or verified, non-opted-out phone, whichever destinations are selected. An SMS test requires a configured provider, prefixes its first visible line with `[Test]` (whether that line is a heading or the body) and has no opt-out token; `smsSent: true` is provider acceptance only. Surfaces `TEST_RECIPIENT_NOT_LINKED` for a Telegram-only test with no linked chat, or `BROADCAST_INVALID` with the exact reasons when no selected test destination succeeds.
  - **Send** (`POST /api/v1/broadcasts/:id/send`): saves, waits for a fresh reach recount, then opens an `OpsActionModal` naming the Telegram, email and SMS counts and/or channel and the irreversibility; the confirmation freezes those counts and that destination set into the plan it displays. The send transaction also writes the SMS recipient/phone snapshot; if Redis rejects the job, one transaction restores the draft and deletes the snapshot so a retry takes a fresh one. The API refuses a draft with no destination, a channel that has left the allow-list, email when no transport is configured, SMS when no provider is configured, and SMS copy over 1,600 visible characters. Behind `requireFreshAuth(600)`; the UI explains `REAUTH_REQUIRED` / `STEP_UP_REQUIRED` instead of showing a generic error.
  - **Cancel** (`POST /api/v1/broadcasts/:id/cancel`): confirms, then stops after the in-flight batch; already-delivered messages remain. One transaction moves the run to `CANCELLED`, closes unresolved SMS rows (`PENDING` as cancelled, `SENDING` as unconfirmed), updates SMS counters and writes `broadcast.cancel_requested` plus `broadcast.cancelled`; the worker writes no second closing audit.
  - **Duplicate** (`POST /api/v1/broadcasts/:id/duplicate`) and **Delete** (`DELETE /api/v1/broadcasts/:id`, drafts/cancelled/failed only).
  - **Offline/demo sessions**: broadcast state is never synthesized by the offline store. A mock session or the dev proxy's `X-Yekis-Offline` response fails with `MOCK_BROADCAST_UNSUPPORTED` and tells the operator to connect the API; a strict call surfaces `API_OFFLINE` first. Fabricating an empty draft or zero counters would make the console look usable when no delivery state exists.
  - Delivery itself runs on the `telegram-broadcasts` BullMQ queue (see `docs/SYSTEM_DESIGN.md` §3.12), not in the request.


---

### 3.22 Audit Logs (`audit`)

- **Component**: `apps/frontend/src/pages/ops/pages/AuditLogs.tsx`
- **Permission Gate**: `audit.view`
  - **Admin, Finance Admin, Compliance Admin, Compliance Officer**: Full immutable audit trail read access.
  - **Operations Admin / Dispute Mediator / Support**: Hidden.
- **What It Shows**:
  - **KPI Strip & 8-Column `OpsTable`**: Fetches `GET /api/v1/admin/audit-logs`, displaying event, entity, action, actor, **Evidence**, amount, IP and timestamp.
  - **Evidence Column**: Displays the raw affected-member target identifier (`metadata.targetUserId`, or `entityId` for a `User` entity) and the mandatory deletion reason (`metadata.reason`). It does **not** resolve the identifier to a member name or email. This is where the actor/target trail for `ADMIN_MESSAGE_REQUESTED`, `ADMIN_MESSAGE_SENT`, `ADMIN_USER_DELETION_REQUESTED`, `ADMIN_USER_DELETION_BLOCKED`, `ADMIN_USER_DELETION_FAILED`, `ADMIN_USER_DELETED`, `PRIVACY_DATA_ERASED`, `KYC_FORCED_REREVIEW`, `KYC_FORCED_REREVIEW_EMAIL_SENT`, `KYC_FORCED_REREVIEW_EMAIL_FAILED` and `KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED` becomes readable; the message body is never present because only its length and a keyed fingerprint were audited.
  - **Search Behavior**: The search input is debounced and sent to the backend as `q`; matching and pagination are server-side. The API also supports `from`/`to` date bounds, although this console currently exposes no date-range controls.
- **What It Executes**: Read-only forensic inspection.

---

### 3.23 System Health (`monitoring`)

- **Component**: `apps/frontend/src/pages/ops/pages/Monitoring.tsx`
- **Permission Gate**: `monitoring.view`
  - **Admin, Operations Admin, Compliance Admin, Compliance Officer**: Full infrastructure status access.
  - **Finance Admin / Dispute Mediator / Support**: Hidden.
- **What It Shows**:
  - **Infrastructure Check Grid**: Live status cards for `database` (PostgreSQL), `redis`, `objectStore` (MinIO/S3), `telebirrConfigured`, `cbeConfigured`, and `mpesaConfigured`.
  - **Trial-Balance Integrity Banner & Last-Checked Timestamp**: Mirrors ledger double-entry health check (`SUM(debits) === SUM(credits)`).
  - **Badge Caveat**: Even if checks report degraded/down, `loadBadges()` sets `monitoring: 0`, so no sidebar badge appears on `System Health`.
- **What It Executes**: Read-only live diagnostics check on load/refresh.

---

### 3.24 My Profile (`profile`)

- **Component**: `apps/frontend/src/pages/ops/pages/Profile.tsx`
- **Permission Gate**: `null` (available to **all 8 Admin and Employee roles**).
- **What It Shows**:
  - **Self-Service Profile Card**: Fetches `GET /api/v1/users/me/profile` and renders profile completeness meter, first/last name inputs, bio (`2000` char max), `Open to work` toggle, and `profileVisibility` selector.
- **What It Executes**:
  - **Save Profile (`PATCH /api/v1/users/me/profile`)**: Validates names against `NAME_RE` and persists personal profile settings for the signed-in staff user.

---

## 4. Shared Operational Utilities Across Sidebar Pages

- **`EvidenceViewer` (`apps/frontend/src/pages/ops/components/EvidenceViewer.tsx`)**: Modal sheet inspector shared across Disputes, KYC Identity, Profile Reports, Contracts, Payments, Payouts, Escrow, Reconciliation, and Ledger. Renders private signed files, deliverable previews, synthetic agreement/WHT/voucher sheets, and webhook payloads with zoom/fullscreen inspection.
- **`OpsActionModal` (`apps/frontend/src/pages/ops/components/ui.tsx`)**: Standardized confirmation dialog enforcing minimum rationale lengths (`>= 5`, `>= 10`, or `>= 20` characters depending on risk level) across Dispute notes, Risk STR/dismiss/hold-lift, Receipt reject/flag, Staff suspension, and Bot webhook deletion.
- **`OpsTable` (`apps/frontend/src/pages/ops/components/ui.tsx`)**: Responsive server-paginated table that automatically offers a Card vs. Table toggle at mobile widths (`<= 768px`).
- **`opsExport.ts` (`apps/frontend/src/pages/ops/opsExport.ts`)**: Shared RFC-4180 CSV exporter powering report downloads across Contracts, Payments, Payouts, Escrow, Reconciliation, ERCA Withholding, Platform Ledger, and Reports & Analytics.
