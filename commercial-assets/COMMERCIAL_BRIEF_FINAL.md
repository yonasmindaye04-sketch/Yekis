# YekisJobs — Commercial Production Brief (Final Verified Answers)

> Prepared directly from the YekisJobs repository and owner confirmations (2026-12-20).  
> **Single source of truth:** no invented features, fake interfaces, fabricated statistics, or unauthorized brand modifications.

---

## 01. Brand assets

All assets live in [`commercial-assets/brand/`](./brand/).

| Asset | File(s) | Status |
|---|---|---|
| Official YekisJobs monogram logo | [`yj-logo.svg`](./brand/yj-logo.svg), [`yj-logo-1024.png`](./brand/yj-logo-1024.png), [`yj-logo.png`](./brand/yj-logo.png) | ✅ Ready (exact original geometry) |
| White / negative monogram logo | [`yj-logo-white.svg`](./brand/yj-logo-white.svg), [`yj-logo-white-1024.png`](./brand/yj-logo-white-1024.png), [`yj-logo-white-flat.svg`](./brand/yj-logo-white-flat.svg), [`yj-logo-white-flat-1024.png`](./brand/yj-logo-white-flat-1024.png) | ✅ Ready |
| Monochrome dark monogram | [`yj-logo-dark.svg`](./brand/yj-logo-dark.svg) | ✅ Ready |
| Horizontal & stacked `YekisJobs` lockups | [`yekisjobs-lockup-light.svg`](./brand/yekisjobs-lockup-light.svg) + `-2400.png`, [`yekisjobs-lockup-dark.svg`](./brand/yekisjobs-lockup-dark.svg) + `-2400.png`, [`yekisjobs-lockup-white.svg`](./brand/yekisjobs-lockup-white.svg) + `-2400.png`, [`yekisjobs-stacked-light.svg`](./brand/yekisjobs-stacked-light.svg) + `-1536.png`, [`yekisjobs-stacked-dark.svg`](./brand/yekisjobs-stacked-dark.svg) + `-1536.png` | ✅ Ready |
| Brand icon / app icon | [`app-icon-512.png`](./brand/app-icon-512.png) | ✅ Ready |
| Brand guidelines PDF | [`YekisJobs-Brand-Guidelines.pdf`](./brand/YekisJobs-Brand-Guidelines.pdf) (source: [`brand-guidelines.html`](./brand/brand-guidelines.html)) | ✅ Ready |
| Live payment rail mark | [`payment-telebirr.png`](./brand/payment-telebirr.png) | ✅ Ready (Telebirr is the live automated rail) |
| Official brand font files (`.ttf`/`.otf`/`.woff2`) | Loaded via Google Fonts (`Hanken Grotesk`, `DM Sans`, `Geist`, `DM Mono`, `JetBrains Mono`, `Noto Sans Ethiopic`) — no local font binaries stored in repo | ℹ️ Load from Google Fonts / install for offline rendering |
| Official app store badges | N/A — Web SPA / PWA + Telegram Mini App (no native Play Store / App Store apps) | ⛔ Do not include |

### Brand identity

- **Official brand spelling:** `YekisJobs`
- **Primary colour (HEX):** `#14573B` (logo deep emerald) · `#16A34A` (UI primary, light mode) · `#22C55E` (UI primary, dark mode)
- **Secondary colour (HEX):** `#0D9488` (light teal) · `#14B8A6` (dark teal)
- **Accent colour (HEX):** `#5DB190` (logo mint green) · `#16A34A` / `#22C55E` (primary action emerald)
- **Background colour (HEX):** `#06090D` / `#0B1116` (dark) · `#F8FAFC` / `#FFFFFF` (light)
- **Official font family:** `Hanken Grotesk` (headings), `DM Sans` (body), `Geist` (dashboard UI), `DM Mono` / `JetBrains Mono` (tabular numerals & references), `Noto Sans Ethiopic` (Amharic & Tigrinya)
- **Official tagline:** `"Hire with trust. Work with confidence."`
- **Official website URL:** `https://yekis.com/`

---

## 02. Real website and application screenshots

Old QA captures in `test-evidence/responsive-qa/` are **excluded from this commercial kit** (retained untouched on disk for QA history only).  
Fresh high-resolution captures of the real running YekisJobs frontend are saved under:

- **Desktop (`2880×1800` @ 2× Retina PNG):** [`commercial-assets/screenshots/desktop/`](./screenshots/desktop/)
- **Mobile (`1170×2532` @ 3× Retina PNG):** [`commercial-assets/screenshots/mobile/`](./screenshots/mobile/)

> **Note:** Authenticated workspace captures use the app's built-in non-personal demo store (`mockData.ts`) rendered through the real React components — zero real user PII, real product UI.

### Screen availability & mapping

| # | Screen | Supported on platform? | Commercial asset |
|---|---|---|---|
| 01 | Homepage / Landing page | Yes | `desktop/01-landing-hero-dark.png`, `01b-landing-hero-light.png`, `02-landing-escrow-steps.png`, `03-landing-categories.png`, `04-landing-pricing-fees.png`, `22-landing-hero-amharic.png`, `mobile/01-landing-mobile.png` |
| 02 | Job listings (Find Work) | Yes | `desktop/14-freelancer-find-work.png`, `mobile/03-freelancer-find-work-mobile.png` |
| 03 | Search and filters | Yes | Included on `14-freelancer-find-work.png` (keyword, category, budget preset/custom, deadline) |
| 04 | Job details & proposal form | Yes | `desktop/15-freelancer-job-detail-apply.png` |
| 05 | Proposal management (Freelancer) | Yes | `desktop/16-freelancer-proposals.png` |
| 06 | Application confirmation / Contracts | Yes | `desktop/18-freelancer-contracts.png` |
| 07 | Freelancer profile / Portfolio | Yes (no CV builder) | `desktop/20-freelancer-profile.png` |
| 08 | Saved jobs / Job alerts | **No** (adapt/omit) | N/A |
| 09 | Client dashboard | Yes | `desktop/05-client-dashboard-overview.png`, `06-client-pipeline-board.png`, `05b-freelancer-dashboard-dark.png`, `mobile/02-freelancer-overview-mobile.png` |
| 10 | Post a job brief | Yes | `desktop/07-client-post-job.png` |
| 11 | Applicant / proposal management (Client) | Yes | `desktop/08-client-proposals.png` |
| 12 | Candidate review | Yes | `desktop/20-freelancer-profile.png` + `08-client-proposals.png` |
| 13 | Shortlisting | Yes | Included in `08-client-proposals.png` (`SUBMITTED` → `SHORTLISTED` → `ACCEPTED` / `REJECTED`) |
| 14 | Messaging (real-time chat) | Yes | `desktop/12-client-chat.png`, `mobile/05-chat-mobile.png` |
| + | Services / Gigs marketplace & Seller dashboard | Yes | `desktop/10-client-services-gigs.png`, `17-freelancer-my-gigs.png` |
| + | Contracts & Escrow | Yes | `desktop/09-client-contracts.png` |
| + | Wallet & Telebirr payouts | Yes | `desktop/11-client-wallet.png`, `19-freelancer-wallet.png`, `mobile/04-wallet-mobile.png` |
| + | Fayda KYC verification | Yes | `desktop/21-verification-kyc.png` |

---

## 03. Platform fact sheet

```text
BRAND INFORMATION
Official brand name: YekisJobs (legal entity referenced in docs: Yekis Technologies PLC)
Website: https://yekis.com/
Official tagline: Hire with trust. Work with confidence.
Country: Ethiopia (Addis Ababa)
Target market: Ethiopian clients, businesses, startups, NGOs, and freelance professionals
Supported languages: English (en), Amharic (am), Afaan Oromo (om), Tigrinya (ti)
Year established (optional): Not specified in repo

PLATFORM DESCRIPTION
What is YekisJobs in one sentence?
YekisJobs is Ethiopia's escrow-backed freelance marketplace and gig platform connecting verified clients and freelancers with milestone payments, local Telebirr payouts, and structured dispute mediation.

What problem does YekisJobs solve?
Clients and freelancers in Ethiopia often transact through informal DMs, Telegram groups, and verbal promises — clients fear paying upfront without delivery, freelancers fear delivering without getting paid, and neither side can verify who they are working with.

What makes YekisJobs different from other job platforms?
Milestone escrow workflow (with 7-day review / auto-release and cooling-off rules), Fayda KYC identity verification before economic actions, Telebirr ETB wallet & payouts, structured evidence-based dispute mediation, dual-role Client/Freelancer accounts, Telegram Bot + Mini App integration, Ethiopian Fiscal Calendar support, and four languages (en, am, om, ti).

JOB SEEKER / FREELANCER FEATURES
1. Browse & filter open job briefs (keyword, category, budget range, deadline) and submit proposals with cover letter, quote, timeline, live net-payout breakdown, and file attachments (PDF/DOC/DOCX/JPG/PNG, up to 25 MB, max 6 files).
2. Publish and sell tiered service packages (Gigs: Basic/Standard/Premium) from a seller dashboard.
3. Track contracts, milestones, reviews, wallet balance, and Telebirr B2C payouts with OTP approval.
4. Build a verified profile with skills, bio, portfolio items, visibility settings (PUBLIC / PROPOSERS / PRIVATE), and Fayda KYC verification.
5. Communicate in real time via in-app messaging, Telegram Bot/Mini App notifications, Web Push, and YekisBot policy assistant (in all 4 languages).

EMPLOYER / CLIENT FEATURES
1. Post KYC-gated job briefs with category, scope, ETB budget range, and target deadline.
2. Manage incoming proposals in a hiring pipeline (shortlist, accept into a contract, or reject), inspect attachments, and message freelancers directly.
3. Browse and order fixed-scope freelancer service packages (Gigs).
4. Manage contracts and milestones via Overview, List, Kanban Board, and Calendar views (Gregorian + Ethiopian Fiscal Calendar), plus saved talent and reminders.
5. Raise and resolve milestone disputes through structured, evidence-based mediation with full audit trail.

OTHER FEATURES
1. Dual-role accounts (CLIENT / FREELANCER / BOTH) with an instant Workspace Mode switcher and single identity/wallet.
2. Telegram Bot + Telegram Mini App for sign-in, job discovery/channel announcements, workspace access, and notifications.
3. YekisBot grounded policy assistant (English, Amharic, Oromo, Tigrinya) + multi-channel login (email, password, Google, Apple/Facebook code support, Telegram).

PRICING
Is registration free? Yes.
Is applying for jobs free? Yes.
Is posting jobs free? Yes (0% client fee / no deposit surcharge).
Are there paid packages? No paid platform subscription packages. Freelancers can sell tiered Gig packages to clients.
Approved pricing statement: Free to register, free to post jobs, free to apply. 0% client fee. Freelancers pay 7% platform commission + 0.5% payment fee (7.5% total on released milestone amounts; 92.5% net payout preview). Statutory withholding tax is currently gated off at 0% (TIN_FEATURE_ENABLED=false; configured as 3% with TIN / 30% without TIN once enabled).

AVAILABILITY
Website: Yes (https://yekis.com/ — Web SPA / PWA)
Android app: No native Play Store app
iOS app: No native App Store app
Other: Telegram Bot & Telegram Mini App

CALL TO ACTION
Exact CTA text: "Post a Job" / "Find Work" (dual audience) — or "Get started" on single-CTA end card
Destination URL: https://yekis.com/
```

---

## 04. Verified statistics and trust signals

No verified, publishable live user/transaction counts exist in the repository.  
**Decision:** **Omit the statistics / proof scene** and allocate those 3 seconds to showcasing the real YekisJobs platform UI. Do **not** use placeholder strings from `apps/frontend/src/i18n.ts` (`10k+`, `100M+ ETB`) or illustrative reviews from `landingV2Copy.ts`.

Verified structural facts (safe to mention):
- **10 skill categories** (`DEVELOPMENT`, `DESIGN`, `MARKETING`, `WRITING`, `TRANSLATION`, `DATA_ENTRY`, `VIDEO_AUDIO`, `BUSINESS`, `ENGINEERING`, `OTHER`)
- **4 supported languages** (`en`, `am`, `om`, `ti`)
- **0% client fee · 7.5% freelancer fee** (7% platform + 0.5% payment fee)
- **7-day review / auto-release & cooling-off window**

---

## 05. Target audience
- **Primary target:** **C — Both clients and freelancers equally**
- **Ideal audience:** Freelancers, experienced professionals, university students/fresh graduates, skilled digital workers, small businesses, startups, NGOs, and studios across Ethiopia
- **Main objective:** Brand awareness, new registrations, job postings, and proposals

## 06. Language and copywriting
- **Language:** **D — Separate English and Amharic versions** (using `Noto Sans Ethiopic` for Ethiopic script)
- **Preferred communication tone:** **E — Balanced bold + professional**
- **Original advertising copy strictly from verified facts:** **Yes**

## 07. Creative direction
- **Motion direction:** **E — Hybrid** (bold kinetic typography + premium 3D floating UI panels + geometric transitions)
- **Floating panels without device frames:** Yes (recommended)
- **Gradients using approved brand colours only:** Yes (`#14573B`, `#16A34A`, `#22C55E`, `#5DB190`, `#0D9488`, `#06090D`, `#0B1116`)
- **Abstract geometric shapes using brand colours only:** Yes
- **Subtle reflections and realistic shadows:** Yes
- **Confirmation colour:** Official emerald green (`#16A34A` / `#22C55E`) IS an official brand colour — approved directly
- **Logo reveal:** Clean shape-mask animation keeping the exact `yj-logo.svg` / `YekisJobs` geometry unchanged

## 08. Music and sound design
- **Music preference:** **D — Modern instrumental with Ethiopian musical influences** (no voiceover, no lyrics)
- **Sound effects:** Confirmed — subtle transition whooshes, soft UI interaction taps, application/milestone confirmation tick, gentle bass impacts, logo reveal sound, and final brand sonic signature
- **Licensed music/SFX supplied:** None in repo (source licensed track or synthesize sonic signature during production)

## 09. Delivery and production requirements
- **Deliverable:** **G — Complete production package** (storyboard, motion specifications, script/copy sheet, and executable Remotion/React animation source code)
- **Technical specs:** Exactly 30 seconds · 30 fps · 900 frames · 16:9 (`3840×2160`), 9:16 (`2160×3840`), 1:1 (`2160×2160`) — dedicated layout per aspect ratio · Rec.709 · H.264 MP4 (ProRes 422 HQ master if required) · Stereo 48 kHz · Continuous forward camera drift · No voiceover
- **Publishing platforms:** Telegram, LinkedIn, Instagram Reels & Feed, TikTok, YouTube, Website, Facebook

---

## Quick-start response form (completed)

```text
YEKISJOBS — COMMERCIAL PRODUCTION BRIEF

01. Official brand name: YekisJobs
02. Website URL: https://yekis.com/
03. Country: Ethiopia (Addis Ababa)
04. Language: Separate English and Amharic versions (D)
05. Official tagline: Hire with trust. Work with confidence.
06. One-sentence platform description: YekisJobs is Ethiopia's escrow-backed freelance marketplace and gig platform connecting verified clients and freelancers with milestone payments, local Telebirr payouts, and structured dispute mediation.
07. Job seeker / freelancer features: Browse & filter open job briefs, submit proposals with live fee breakdown & attachments, sell tiered Gig packages, track contracts/milestones/wallet/Telebirr payouts, Fayda KYC, real-time chat, Telegram Bot & Mini App, YekisBot assistant.
08. Employer / client features: Post KYC-gated job briefs, manage proposal pipeline (shortlist/accept/reject), order Gig packages, contracts & milestones (Overview/List/Board/Calendar incl. Ethiopian Fiscal Calendar), saved talent, evidence-based dispute mediation.
09. Other verified features: Dual-role accounts (Client/Freelancer switcher), 4 languages (en/am/om/ti), Telegram Bot + Mini App, Web Push notifications, YekisBot grounded assistant.
10. Pricing information: Free registration, free to post jobs, free to apply. 0% client fee; 7% platform commission + 0.5% payment fee (7.5% total) deducted from freelancer's released milestone.
11. Verified statistics (optional): None verified — omit stats scene (allocate 3s to real platform UI).
12. Primary audience: Both clients and freelancers equally (C)
13. Main advertising objective: Brand awareness, new registrations, job postings, and proposals
14. Exact call to action: "Post a Job" / "Find Work" (dual) or "Get started" -> https://yekis.com/
15. Brand colours: #14573B (logo deep emerald), #5DB190 (logo mint), #16A34A (UI primary light), #22C55E (UI primary dark), #0D9488/#14B8A6 (teal), #06090D/#0B1116 (dark bg), #F8FAFC/#FFFFFF (light bg).
16. Brand font: Hanken Grotesk (headings), DM Sans (body), Geist (dashboard UI), DM Mono/JetBrains Mono (mono), Noto Sans Ethiopic (Amharic/Tigrinya).
17. Creative direction (A–E): E — Hybrid (bold kinetic typography + 3D UI motion + geometric transitions)
18. Music preference (A–G): D — Modern instrumental with Ethiopian musical influences (no VO/lyrics)
19. Delivery format (A–H): G — Complete production package (storyboard + motion specs + Remotion/React code)
20. Publishing platforms: Telegram, LinkedIn, Instagram Reels & Feed, TikTok, YouTube, Website, Facebook
21. Reference commercial links: None supplied
22. Additional requirements: Exclude old QA screenshots; exclude unverified stats & placeholder reviews; only claim Telebirr as live automated payment rail (no automated CBE/M-Pesa APIs); no native app store badges.

ATTACHMENTS
[x] Official logo & white/negative + horizontal/stacked wordmark lockups (commercial-assets/brand/)
[x] Brand guidelines PDF (commercial-assets/brand/YekisJobs-Brand-Guidelines.pdf)
[~] Brand fonts (Google Fonts spec — no local TTF/OTF/WOFF2 binaries)
[x] Fresh real website screenshots (commercial-assets/screenshots/desktop/ & mobile/)
[x] Fresh real application screenshots (client & freelancer workspaces)
[ ] Screen recordings (none in repo)
[ ] Music and sound effects (none in repo)
[x] Payment rail logo (commercial-assets/brand/payment-telebirr.png)

Use your recommended defaults for unanswered creative and technical preferences: Yes
```

**All assets uploaded — review before production.**
