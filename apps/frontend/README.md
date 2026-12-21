# Yekis_jobs Frontend

React 19, TypeScript, and Vite frontend for the Yekis_jobs browser experience and Telegram Mini App entry path.

## Main Surfaces

- Registration/login and Telegram session bootstrap
- Tier 1 identity upload/status and Tier 2 upgrade request
- Client jobs, proposal decisions, contracts, funding, delivery acceptance, and disputes
- Freelancer discovery, proposals, contract signing, milestone delivery, wallet, and withdrawal
- Notifications, manual top-ups, and support chat
- Staff KYC/top-up queues, dispute resolution, and TMS review

The API adapter is `src/api/client.ts`. The end-to-end workflow UI is split across `FullPlatformApp.tsx`, `WorkflowWorkspace.tsx`, `BrowserVerification.tsx`, `BrowserWallet.tsx`, `StaffDashboard.tsx`, and `StaffCompliancePanel.tsx`.

## Run

Start the backend and local infrastructure first, then:

```bash
pnpm --filter frontend dev
```

Open `http://127.0.0.1:3000`. During local development, Vite proxies relative `/api` requests to the backend.

## Build And Lint

```bash
pnpm --filter frontend build
pnpm --filter frontend lint
```

The production build was verified on 2026-08-07. See the root `WALKTHROUGH.md` for user journeys and `API.md` for current server routes.

## Analytics (GA4 + Microsoft Clarity)

Two independent vendors are wired in `src/analytics.ts`, and both are
**consent- and environment-gated**. A vendor's tag is injected only when ALL of
these hold:

1. **Production build** (`import.meta.env.PROD`). Local `vite dev` and `vite preview` never send real events (preview can be verified via DebugView, see below).
2. **Its identifier is set** — `VITE_GA_MEASUREMENT_ID` (GA4, `G-` + 10 characters) and/or `VITE_CLARITY_PROJECT_ID` (Clarity, 10 lowercase letters) in `apps/frontend/.env` or the host environment, then rebuild: Vite bakes them in at build time. They are never hardcoded — use separate GA4 properties and Clarity projects for staging and production. Leave either empty to disable that vendor; the placeholder `G-XXXXXXXXXX` and malformed Clarity ids are rejected rather than loaded.
3. **Cookie consent** — the user accepted "Analytics" in the `CookieBanner` (stored in `localStorage.yekis_consent`). Declining or ignoring the banner means zero traffic to either vendor. Ethiopia has no GDPR-equivalent enforcement yet, but this keeps us compliant for cross-border users.

The two gates are independent: a build with only a Clarity id loads Clarity
alone, and vice versa.

### Microsoft Clarity

Clarity adds session replays and heatmaps. Two things differ from GA4:

- **It is loaded as an external script.** Clarity's own install snippet is
  inline, and the production CSP (`vite.config.ts`, `PRODUCTION_CSP`) has no
  `'unsafe-inline'` in `script-src`. `initClarity()` therefore installs the
  snippet's command stub itself (`window.clarity` plus its `q` queue) and loads
  `https://www.clarity.ms/tag/<id>`; `clarity.js` replays the queue on load.
  The CSP also names `https://*.clarity.ms` and `https://c.bing.com` in
  `connect-src` for Clarity's beacons — a missing host loads the script and
  then silently drops every upload.
- **Consent is signalled explicitly.** The banner choice is forwarded through
  the ConsentV2 API — `window.clarity("consentv2", { ad_Storage, analytics_Storage })`
  — and the analytics category maps to `analytics_Storage`, "Marketing" to
  `ad_Storage`. The consent call is queued *before* the tag loads, so it is the
  first command Clarity sees; until it arrives both storages are denied and no
  Clarity cookie is set. Changing the banner choice calls
  `setClarityConsent()` again.

**Masking is an ops setting, not a code setting.** The app shows KYC documents,
balances and payout details, so the Clarity project must stay on **Strict**
masking (Clarity → Settings → Masking). Clarity masks input fields in every
mode, but Strict also masks all visible text. Recordings are retained per the
plan's retention window; nothing in this repo can shorten that.

`events.pageView()` feeds both vendors: GA4 gets its usual `page_view`, and
Clarity gets `clarity("set", "virtual_page", path)` + `clarity("event", "page_view")`,
because a state-based SPA never changes the real URL. Funnel events are GA4-only.

### Page views

`send_page_view` is disabled in the gtag config. Because this is a state-based SPA (no URL router), `page_view` events are sent manually on every client-side "route" change with virtual paths:

| Virtual path | Meaning |
| --- | --- |
| `/`, `/faq`, `/fees`, `/privacy`, `/terms`, `/about`, `/case-studies`, `/404`, `/thank-you-*` | Marketing pages |
| `/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password` | Auth screens |
| `/app/overview`, `/app/jobs`, `/app/gigs`, `/app/contracts`, `/app/wallet`, `/app/chat`, `/app/profile`, `/app/profile-edit`, `/app/verification`, `/app/cases`, `/app/settings` | Browser workspace views (not tracked on the staff dashboard) |
| `/mini/welcome`, `/mini/home`, `/mini/jobs`, `/mini/escrow`, `/mini/wallet`, `/mini/kyc`, `/mini/disputes` | Telegram Mini App screens |

Params: `page_name`, `page_title`, `page_location` (origin + virtual path).

### Funnel events

Event parameters are deliberately PII-free: **no emails, names, phone numbers, account identifiers, or user-tied amounts** are ever sent.

| Event | Fires when | Parameters |
| --- | --- | --- |
| `signup_started` | Registration form becomes visible | `method`: `email` \| `mobile`, `user_type`: `client` \| `freelancer` |
| `signup_completed` | Account created (register API succeeded) | `user_type`: `client` \| `freelancer` |
| `login` | Sign-in succeeded | `method`: `email` \| `mobile` \| `telegram` \| `google` \| `apple` \| `facebook` |
| `auth_abandoned` | Auth screen closed without completing, after input was entered (browser: any exit; mini app: back out of the mobile form) | `flow`: `login` \| `register` \| `forgot-password` \| `reset-password` |
| `job_posted` | Client publishes a job | — |
| `proposal_submitted` | Freelancer submits a proposal | — |
| `contract_signed` | Client or freelancer accepts the agreement | `user_type`: signer role |
| `escrow_funded` | Milestone funded from wallet, or gig order funded | `source`: `contract_milestone` \| `gig_order` |
| `milestone_delivered` | Freelancer submits deliverables | — |
| `milestone_accepted` | Client accepts delivery and escrow releases to the freelancer wallet | — |
| `payout_requested` | Freelancer withdrawal request accepted by the backend | — |
| `payout_completed` | Staff member confirms the payout settled on the payment rail (best-effort — fires only if the staff browser has analytics consent) | `provider`: `TELEBIRR` \| `CBE_BIRR` \| `M_PESA` |
| `cta_clicked` | Landing hero CTA clicked ("I Need to Hire" / "I Want to Work") | `cta_label`: `hire` \| `work` |
| `faq_expanded` | FAQ question expanded | `question` (the question text) |

Register `user_type`, `method`, `flow`, `source`, `cta_label`, `question` as event-scoped custom dimensions in GA4 (Admin → Data display → Custom definitions) to break reports down by them. (`language_changed` helper exists in `analytics.ts` for when the language toggle ships.)

### Verifying with GA4 DebugView and Clarity

1. Set `VITE_GA_MEASUREMENT_ID` (and optionally `VITE_CLARITY_PROJECT_ID`) in `apps/frontend/.env`, then make a production build: `pnpm --filter frontend build && pnpm --filter frontend preview`.
2. Open the preview URL with **`?ga_debug=1`** appended (or run `localStorage.setItem("yekis_ga_debug", "1")` and reload). This enables gtag `debug_mode` and lifts the localhost block for both vendors.
3. Accept analytics cookies in the banner.
4. In the GA4 property: **Admin → DebugView** — events appear within ~30 seconds, tagged with `debug_mode`, and stay out of standard reports until you ship to the real domain.
5. In Clarity: **Settings → Live** shows the session within a minute of the first interaction. A session that appears only after consent, and whose cookie (`_clck`/`_clsk`) is absent before it, is the expected behaviour.

In `vite dev`, calls are printed to the console as `[analytics] <event> <params>` (with PII warnings) and nothing is sent to either vendor. `apps/frontend/tests/analytics-loading.test.ts` pins the gates, the consent ordering and the CSP hosts, so a regression fails `pnpm --filter frontend test` instead of silently breaking production.
