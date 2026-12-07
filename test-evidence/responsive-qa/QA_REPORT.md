# Yekis Platform — Responsive & Routing QA Report

- **Target:** `http://127.0.0.1:3000` (Vite dev, React 19 SPA) + `http://127.0.0.1:4000` (Express API)
- **Viewports:** Phone `390×844`, tablet `768×1024`, PC `1440×900` (CSS pixels, freeform resize)
- **Roles tested:** guest, CLIENT (`client@yekis.et`), FREELANCER (`seller@yekis.et`), ADMIN/staff (`admin@yekis.et`)
- **Method:** Deep-link hard loads + in-app navigation; measured `documentElement.scrollWidth` overflow, offending elements, tap-target sizes, console/API failures; screenshots under `test-evidence/responsive-qa/<viewport>/`
- **Product code changes:** none. Only local environment repair (Prisma migrations + client regeneration) and QA artifacts.
- **Companion report:** `test-evidence/ops/QA_REPORT.md` (staff-console functional/role matrix, 400 screenshots)

---

## 1. Executive summary

The platform is visually solid across all three widths: **every tested route/view rendered, no page had horizontal overflow, and there were zero console errors after the database/Prisma repair**. The consumer-side shell is genuinely responsive — the bottom tab bar appears ≤1024px and the sidebar becomes a drawer; tables and cards reflow cleanly.

Routing is where the risks are. The workspace is **not URL-addressable**: views live in React state + `history.state`, so a reload always drops the user on Overview after ~2 s of the public marketing page, and deep links cannot open a view. Password reset only works at the path URL (`/reset-password?token=…`); the app's own hash form (`#/reset-password?token=…`) falls through to the marketing home. Unknown hash routes also fall through to the home page rather than 404.

| Area | Verdict | Notes |
|---|---|---|
| Public marketing routes (17) | PASS | No overflow; drawer links all route correctly; 404 works only at `#/404` |
| Auth flows (sign-in, register, forgot, reset, unsubscribe) | PASS with defects | Valid/invalid login messages correct; reset hash form broken; several missing `autocomplete`/live-region behaviours |
| Client workspace (10 views, all tabs) | PASS with defects | All views + tabs render at 3 widths; reload resets view; two data-display defects |
| Freelancer workspace (7 views) | PASS | Find Work / Gigs / My Gigs / Contracts / Wallet / Messages at 3 widths, no overflow |
| Staff Ops Console (23 sections) | PASS | 23/23 render at 390 + 1440, 8/8 at 768; no overflow; 500s fixed mid-run |
| Accessibility / target size | PARTIAL | Form-error association, labels, live regions and a few <24 px targets |

**Severity counts:** 2 high, 8 medium, 8 low, 4 informational (22 findings).

---

## 2. Coverage matrix

| Surface | Phone 390 | Tablet 768 | PC 1440 |
|---|---|---|---|
| Marketing home, FAQ, Fees, About, Case Studies, Privacy, Terms, 404, thank-you ×3, Telegram auth, payment return, unsubscribe | PASS | PASS | PASS |
| Sign in (valid + invalid), register, forgot password, reset password, cookie consent | PASS | — | PASS (earlier runs) |
| Client: Overview (+Pipeline), Jobs (+My jobs/Proposals), Services/Gigs, Contracts (+Payments/Disputes), Wallet (+Instant/Manual, history), Messages (+All/Direct/Support), Profile, KYC, Settings (5 tabs), Notifications, Command palette | PASS | PASS | PASS |
| Freelancer: Overview, Find Work (+Proposals), Gigs, My Gigs, Contracts, Wallet & Payouts, Messages | PASS | PASS | PASS |
| Ops: all 23 sidebar sections | PASS (23) | PASS (8 spot-checked) | PASS (23) |

Overflow metric: `scrollWidth − clientWidth` was `≤ 0` on every page at every width. The only `0` readings are pages whose content fits the fixed viewport exactly (no scrollbar).

---

## 3. Findings

### High

#### QA-01 — Reload/back cannot restore the current workspace view; signed-in reload flashes the public landing page for ~2 s
- **Viewport:** all; reproducible at 390 and 1440
- **Steps:** sign in as `client@yekis.et` → open **Jobs** → press browser **Reload** (or open any deep link).
- **Observed:** the marketing home renders for ~2 s (`1 s: FINDTHERIGHTEXPERTISE. → 3 s: Dashboard & Operations Overview`), then the workspace appears on **Overview** — never on Jobs. Views are `useState<View>("overview")` (`FullPlatformApp.tsx:711`); `history.state.yekisView` is written (`:759-766`) but only read on `popstate` (`:771-783`), never at mount. `pushState` reuses `window.location.pathname` (`:762`), so every view shares `/#/`.
- **Impact:** refresh, link sharing, back/forward between documents and crash recovery all lose the task context. On slow connections the public-page flash is longer.
- **Evidence:** `phone/workspace-shell-after-reload.png`; timing samples recorded at 1 s intervals.
- **Suggested fix:** encode the view (`#/app/jobs`, or `?view=jobs`) or read `history.state.yekisView` in the mount effect before rendering the landing; gate the marketing render on `authBootstrapping` to remove the flash.

#### QA-02 — Password-reset deep link is inconsistent between path and hash routing
- **Steps:** open `http://127.0.0.1:3000/#/reset-password?token=bogus` (cold load).
- **Observed:** marketing home. The handler checks `window.location.pathname === "/reset-password"` and `window.location.search` (`FullPlatformApp.tsx:1038-1046`), while the rest of the app routes through the hash. The real email link (``${env.FRONTEND_URL}/reset-password?token=…``, `apps/backend/src/lib/email/email.service.ts:438`) is path-based and **does work** (verified with a bogus token: the form appears and the API returns *Invalid or expired reset token*). Any in-app/help link or doc that uses the hash form silently lands on marketing.
- **Impact:** support links and any future hash-based navigation to reset are dead ends; inconsistent router conventions invite regressions.
- **Suggested fix:** accept the token from `location.hash` query as well (or move reset to the hash router consistently), and render an explicit invalid-link state when no token is present.

### Medium

#### QA-03 — Reset token displayed in a visible text field after being scrubbed from the URL
- `Reset token` is a plain `type=text` input prefilled with the secret (`FullPlatformApp.tsx:2063-2131`), immediately after the code deliberately removes it from the address bar for security (`:1030-1044`). Shoulder-surfing/screenshot leakage; also makes the token easy to alter accidentally.
- **Evidence:** verified in the live DOM at 390 px (`input[type=text]` with the token value, label “Reset token”); the page scrubs `?token=` from the address bar while the field keeps the secret.
- **Suggested fix:** keep the token in state only, display a masked read-only summary, and remove the field from the form.

#### QA-04 — Unknown routes render the marketing home instead of 404
- `/#/this-route-does-not-exist` cold load → Home. `NotFoundPage` renders only for the explicit `/#/404`.
- **Impact:** broken links/campaign URLs look valid; analytics sees a home-page hit.
- **Suggested fix:** resolve unmatched marketing paths to the NotFound page (keep `/` as home).

#### QA-05 — Local database was 8 migrations behind + Prisma client was stale (500s on Chat, Disputes, broadcast audiences)
- At session start `POST /chat/...` and `/contracts/disputes` returned 500 because `Conversation.type` / `DisputeEvidence.submittedByRole` did not exist; **Chat and Disputes were unusable** until `npx prisma migrate deploy` applied 8 pending migrations (all 50 now applied).
- Later, the Ops **Telegram Bot** page called `GET /api/v1/broadcasts/audiences` → **500** `{"error":"Failed to count audiences"}` because the generated client lacked `emailBroadcastOptOutAt` (schema `schema.prisma:331`, used in `broadcast.message.ts:99-107`). `pnpm --filter backend prisma:generate` fixed it; the API then returned 200. Two console 500s disappeared.
- **Impact:** any developer pulling the branch and starting the API without `migrate deploy` + `prisma generate` sees broken Chat/Disputes/Bot pages. The `predev` script runs `prisma:generate` but not `migrate deploy`.
- **Suggested fix / docs:** document `pnpm --filter backend exec prisma migrate deploy` (or run it in `predev`) and regenerate after schema pulls; add these to `docs/SETUP.md` §troubleshooting.

#### QA-06 — Password fields lack `autocomplete`; sign-in password has no accessible name; reset error is not announced
- Sign-in password: no `aria-label`, no `<label>`, no `autocomplete="current-password"` (WCAG 1.3.1 / 1.3.5 / 3.3.2).
- Register and reset `new password`: no `autocomplete="new-password"`.
- `Invalid or expired reset token` renders as plain text, not `role="alert"`/`aria-live`, so screen readers do not announce it (WCAG 4.1.3).
- **Suggested fix:** add visible labels/`aria-label` + correct autocomplete tokens, and a live region for async form errors.

#### QA-07 — Primary submit actions can be dead with no explanation
- **Register:** `Create account` is disabled until the terms checkbox is ticked (`btnDisabled: true`); nothing explains why it is unavailable or what to do next, and `aria-describedby` is absent.
- **Reset:** `Set password` is enabled with an empty password; clicking produces no message at all.
- **Post a Job:** submitting empty relies solely on native validation; custom error text is never rendered (focus correctly moves to the Job Title field).
- **Impact:** WCAG 3.3.1/3.3.3; users cannot tell whether the app is broken.
- **Suggested fix:** keep the button enabled and show per-field errors on submit (or explain the disabled state); add `aria-describedby` hints.

#### QA-08 — Profile completeness and KYC state contradict each other
- Banner/edit page: **25% complete** (API `profileCompleteness`); the checklist modal computes a separate two-item score and reports **0 of 2 complete / 0%** for the same account (`client@yekis.et`). The two surfaces measure different things and never agree.
- KYC page shows a **TIER 1 · Verified** chip and panel while still prompting “Verify your identity”; the seed has `documentsSubmitted: []`.
- **Evidence:** `phone/profile-checklist.png`, `phone/kyc.png`.
- **Impact:** users cannot trust the completion meter or the verification status.
- **Suggested fix:** derive both from one server-side completeness/KYC payload.

#### QA-09 — Profile checklist modal does not take or trap focus
- `role="dialog" aria-modal="true"` (`phone/profile-checklist.png`) but opening it does not move focus: it stayed on the previously focused control (in one run, the Yekis Guide close button behind it) and there is no focus trap; the page behind remains scrollable/clickable.
- Because dismissal is a window-level Escape listener, another open overlay (the guide) can consume Escape first and the checklist stays open.
- **Impact:** keyboard/screen-reader users can tab into the page behind the dialog and may not be able to dismiss the top layer (WCAG 2.1.2 / 2.4.3 / 2.4.11).
- **Suggested fix:** use a native `<dialog>` + `showModal()` (top layer handles Escape and focus), or focus the close button on open, trap focus, and make only the top-most overlay handle Escape; restore focus on close.

#### QA-10 — Ops Reports shows only “LOADING…” for 1–2.5 s
- `phone/ops-reports.png` captured the state; after ~2.5 s the report renders. No skeleton/progress, and “Refresh” is the only affordance.
- **Impact:** feels stuck on first visit; on a slow link users retry/reload.
- **Suggested fix:** skeleton rows + `aria-busy` on the report card, or cached last-known values.

### Low

#### QA-11 — Dangling “SCOPE CREEP ·” separator when a dispute has no milestone
- Dispute card renders `category · milestone · amount` with the milestone optional, leaving the middle dot (`WorkflowWorkspace.tsx:2948-2953`). Visible in `phone/workspace-disputes.png` (“SCOPE CREEP ·”).
- **Fix:** join non-empty parts and drop the separator when absent.

#### QA-12 — Ops bottom-nav labels truncate at 390 px
- At 390 px the five tabs read `Command…`, `Support …`, `Dispute …`, `Risk & Fra…`, `Menu` (`styles/ops-console.css:3163`, `ops-console.css:3132-3164`). Intentional ellipsis, but four of five labels are unreadable. Consumer bottom nav labels fit.
- **Fix:** shorten ops labels (“Overview”, “Support”, “Disputes”, “Risk”) or use icon-only with accessible names at ≤400 px.

#### QA-13 — Same wallet view is labelled differently by role
- CLIENT sidebar: **Wallet**; FREELANCER sidebar: **Wallet & Payouts**; page H1 always “Wallet & Payouts”. Cosmetic consistency issue (`FullPlatformApp.tsx` nav copy).

#### QA-14 — Settings header shows an unlabeled member code
- The header renders `user.ucid` (`seed-user-client` in the seed) next to **Customize** (`FullPlatformApp.tsx:3776`, `pc/settings.png`). This is a public Yekis member code, not an internal database id, so it is not a leak; it is just unlabeled and looks like an error string.

#### QA-15 — System Health marks deliberately disabled rails as red “DEGRADED”
- Telebirr/CBE/M-Pesa show red **DEGRADED — Disabled via config** on a green/OK dashboard (`phone/ops-system-health.png`). A disabled integration is not a degradation; it trains operators to ignore red.
- **Fix:** neutral “Not configured” state, reserve red for actual failures.

#### QA-16 — Small touch targets on the Fees calculator
- Amount input 22 px high and checkbox 18×18 at 390/768 (< WCAG 2.5.8 24×24 minimum; 44 px recommended).
- **Fix:** min-height 44 px on inputs and a larger checkbox hit area.

#### QA-17 — Docs drift: `/jobs/my` vs `/jobs/mine`
- `docs/SYSTEM_DESIGN.md:1069,1074` documents `/api/v1/jobs/my` and `/api/v1/jobs/proposals/my`; the implementation (and frontend client) uses `/jobs/mine` and `/jobs/proposals/mine`, plus `/gigs/mine` for gigs (verified working, 200).
- **Fix:** correct the doc (doc-parity gate does not cover route names).

#### QA-18 — Telegram WebApp SDK emits v6.0 deprecation warnings on every load
- Console warnings from `telegram.org/js/telegram-web-app.js` (pre-existing; not app code). Filter real errors by `level === 'error'`; zero errors otherwise.

#### QA-19 — Reset form has no confirm-password field and reuses the form as its success state
- After “Request reset link” for an unknown address, the UI switches to the *Set new password* form with an info line (“If an account exists…”) — a confirmation screen would be clearer. Low risk, no account enumeration observed (good).

### Informational / verified-good

- **QA-20** Quick Jump works: `Ctrl+K`, `⌘K`, the toolbar button, and `Esc` all verified (`WorkspaceCommandPalette.tsx:65-84`). Help text is accurate.
- **QA-21** Tablet uses the phone pattern by design: `.platform-mobile-nav` appears at ≤1024 px (`styles/shadcn-dashboard.css:4365`), sidebar collapses to a 300 px drawer.
- **QA-22** Cookie consent persists after **Accept All**; mobile marketing drawer routes all six links correctly; “Contact Support” is a `mailto:support@yekis.com`.

---

## 4. Route inventory (all verified)

**Public/marketing (17):** `#/` home, `#/faq`, `#/fees`, `#/privacy`, `#/terms`, `#/about`, `#/case-studies`, `#/404`, `#/thank-you-signup`, `#/thank-you-job-posted`, `#/thank-you-contact`, `#/auth/telegram`, `/reset-password?token=…` (path), `#/unsubscribe?token=…`, `#/payment-return`, `#/this-route-does-not-exist` (see QA-04), `/unsubscribe?token=…` (path → home; email uses hash form).

**Auth:** sign-in valid (client, freelancer, admin) / invalid (generic message, no enumeration), register (client/freelancer/both), forgot-password (generic response), reset-password (invalid token error), cookie banner.

**Client workspace:** overview, pipeline, jobs (`My jobs`, `Proposals`, post form), gigs, contracts (`Overview`, `Payments`, `Disputes`), wallet (`Instant checkout`, `Manual transfer`, history), chat (`All`, `Direct`, `Support`), profile, profile edit, KYC, settings (`Security`, `Preferences`, `Notifications`, `Privacy`, `Data`).

**Freelancer:** overview, find work (`Find work`, `Proposals`), gigs, my gigs, contracts, wallet & payouts, messages.

**Ops Console (23):** command center, support desk, dispute mediation, risk & fraud, KYC reviews, profile reports, gig moderation, receipts, contracts, payments, payouts, escrow, reconciliation, tax reports, ledger, reports, users, staff & roles, featured talent, telegram bot, audit logs, system health, my profile.

---

## 5. Evidence index

Screenshots live in `test-evidence/responsive-qa/` (`phone/`, `tablet/`, `pc/`). Each was captured after a fresh render at the stated width.

| Area | Phone | Tablet | PC |
|---|---|---|---|
| Client dashboard + 5 main views | `workspace-*`, `notifications-panel`, `command-palette`, `quick-jump-palette` | `overview` … `wallet`, `chat` | `overview` … `wallet`, `chat` |
| Account | `profile-edit`, `profile-checklist`, `kyc`, `settings` | `profile`, `verification`, `settings` | `profile`, `verification`, `settings` |
| Freelancer | `freelancer-overview`, `freelancer-find-work`, `freelancer-wallet` | `freelancer-overview` | `freelancer-*` (7) |
| Ops console | `ops-command-center`, `ops-support-desk`, `ops-kyc-reviews`, `ops-escrow`, `ops-users`, `ops-reports`, `ops-system-health`, `ops-my-profile` | — | — |

> Screenshot capture degraded late in the run (desktop renderer stopped returning frames); PC/tab measurements above were taken from live DOM geometry at 1440×900 and are unaffected. PC images are rendered at 1440×900 and stored at 1280×800.

---

## 6. Environment notes & commands used

```powershell
# database repair (non-destructive)
cd apps/backend
npx prisma migrate deploy      # applied 8 pending migrations; Chat/Disputes 500s stopped
npx prisma generate            # refreshed client; broadcasts/audiences 500 stopped
npx tsx watch src/server.ts    # API restart (pnpm dev:backend predev aborts if Docker cannot pull minio)
```

- `pnpm dev:backend` failed at `predev` because `docker compose up -d` tried to pull `minio/minio:latest` and Docker returned *pull access denied*. The API can be started directly with `npx tsx watch src/server.ts`; document this fallback for offline/registry-restricted environments.
- Seeded accounts used: `client@yekis.et` (Hanna Bekele), `seller@yekis.et` (Selam Tadesse), `admin@yekis.et` (Admin Yekis). `super-admin@`, `operations@`, `finance@`, `disputes@`, `compliance-admin@` return 401 — they are not seeded; the six-role matrix needs `pnpm --filter backend dev:accounts`.
- No product code or docs were modified. Artifacts only: this report + screenshots.

### Scope limits

- Read/render/routing paths were exercised. No job, gig, registration, withdrawal, or admin-mutation records were created; money-moving and destructive actions were deliberately not submitted.
- Theme parity (light/dark geometry) was not re-audited in this pass; see `docs/theme-parity/`.
- Late-run screenshots for PC/tablet ops pages were unavailable because the automation renderer stopped returning frames; those pages were verified by live DOM geometry instead.

---

## 7. Recommended fix order

1. **QA-01** view persistence + landing flash (highest user impact, touches every signed-in reload).
2. **QA-02/QA-03** reset-link routing + stop rendering the token.
3. **QA-05** make `migrate deploy` + `prisma generate` part of the documented startup path (prevents whole features 500ing).
4. **QA-04** unknown-route → 404.
5. **QA-08/QA-09** completeness consistency + real modal behaviour.
6. **QA-06/QA-07** form accessibility feedback (labels, autocomplete, live errors, explain disabled actions).
7. Low items as polish; QA-17 doc correction with the next docs pass.
