# Operations Console — React 19 + TypeScript (Vite)

The staff operations console. It replaces the previous flat
`Admin*Page.tsx` + `StaffDashboard.tsx` arrangement: those19 files were
retired, and their surfaces were folded into this single shell.

Stack matches the app: React 19 + TS, one scoped CSS file, `lucide-react`
icons, dependency-free SVG charts, the shared `api` client, and the global
`ThemeContext`.

The console keeps its emerald Operations Console skin while its shared
primitives are built on top of **shadcn/ui** (see "shadcn/ui layer" below)
instead of hand-rolled markup.

## Mounting

Already wired — `FullPlatformApp.tsx` renders it for any account with a
`staffRole`:

```tsx
if (user?.staffRole) return <OpsConsole user={user} onExit={logout} />;
```

No providers needed. The console ships its own contexts (`OpsUiContext`,
`ChartTipContext`, `ToastContext`) and reads the global theme from
`<html data-theme="dark|light">`.

## Files

```
src/pages/ops/
  OpsConsole.tsx        shell: sidebar, header, sub-router, palette/viewer/toast hosts
  opsNav.ts             sidebar groups + badge selectors
  opsPerms.ts           role → permission gating, driven by /admin/permissions/matrix
  opsTypes.ts           console domain model (compact keys; money = minor units)
  opsBackend.ts         verbatim wire types for the real backend payloads
  opsApi.ts             the adapter (see below) + useApi hook + formatters
  opsList.ts            useListPage() — server paging, debounced search, derived loading
  opsConst.ts           option lists mirroring the Prisma enums the API accepts
  opsExport.ts          RFC 4180 CSV export for on-screen tables
  opsUiContext.ts       navigate / openViewer / toast / refreshBadges
  components/
    charts.tsx          <AreaChart/> <BarChart/> <Donut/> <Sparkline/> <HBars/> + tooltip ctx
    ui.tsx              Pill (bold text only), Banner, Card, OpsActionModal (<dialog>), OpsTable, Pager, FilterSelect, Kv, hotkeys…
    actionCenter.tsx    buildActionItems() + <ActionCenter/>
    CommandPalette.tsx  Ctrl/⌘K native <dialog> palette (views, pages, live records, layout quick actions)
    EvidenceViewer.tsx  zoom/rotate/drag lightbox over REAL signed document URLs
    NotificationBell.tsx GET /notifications + mark-read, console-styled popover
  pages/
    Overview.tsx        Dual-mode Command Center (Executive Command + Operations Console synced with ShadcnLayoutContext)
    SupportDesk.tsx     support inbox (two-pane queue pattern, like KYC/Disputes)
    DisputeQueue.tsx    mediation, settlement preview, claim/evidence/escalate/arbitrate
    Risk.tsx            TMS flags: file STR, dismiss, lift hold, rule detail
    KycQueue.tsx        identity review + real document viewer + decision history
    ReportsQueue.tsx    profile reports + featured-carousel refresh
    Receipts.tsx        wallet top-up review (two-pane expand-row decisions)
    Contracts.tsx  Payments.tsx  Payouts.tsx  Escrow.tsx
    Reconciliation.tsx  Ledger.tsx  Reports.tsx
    Users.tsx     Staff.tsx    AuditLogs.tsx   Monitoring.tsx
src/styles/ops-console.css
```

## shadcn/ui layer

The console does not ship its own component kit. The primitives live in
`src/components/ui/` (ported from
[shadcn-dashboard-landing-template](https://github.com/shadcnstore/shadcn-dashboard-landing-template),
MIT) and are driven by `@base-ui/react` rather than Radix.

Two rules make them fit the existing design system:

1. **One palette.** `src/index.css` derives every shadcn semantic token
   (`--background`, `--card`, `--muted`, `--sidebar`, `--chart-*`, …) from the
   app's own `--color-*` tokens, so primitives render in the Yekis palette and
   flip with `data-theme` for free. The same file registers those tokens in
   `@theme inline` so `bg-card`, `text-muted-foreground`, `border-border` and
   friends resolve correctly.
2. **The console still owns its skin.** `components/ui.tsx` re-exports
   `Button`, `Card`, `Pill`, `OpsTable`, `FilterSelect`, `Banner`, `ErrorBox`
   and `LoadingBox`, each wrapping the shadcn primitive while keeping the
   `.ops-root` class names. `ops-console.css` therefore still decides the
   console's look — `.ops-root .card` neutralises the primitive's built-in
   padding with `--card-spacing: 0px`, for example.

So a page can adopt a primitive directly when it wants the plain shadcn look:

```tsx
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
```

Imports use the `@/*` alias (`@/*` → `src/*`), configured in
`tsconfig.app.json` and `vite.config.ts`. `components.json` at the app root
makes `npx shadcn@latest add <primitive>` work against this setup.

## Console design layer (AsellaOrganic dashboard design)

The Operations Console follows the same design approach as the AsellaOrganic
dashboard: zinc/slate surfaces (`#f8fafc` canvas, `#ffffff` cards, `#e4e4e7`
hairline borders), emerald accent `#059669`, 12px card radius, subtle
single-elevation shadows with hover lift, DM Sans typography, compact
uppercase table headers, bordered controls and quiet centered empty states.

The **sidebar** is the dark-charcoal AsellaOrganic navigation: a 3-line
hamburger toggle, uppercase dim section labels with hairline separators,
rounded neutral active pill, circular amber count badges and a bottom profile
row. It is 260px expanded and a 60px desktop icon rail; on phones it is the
off-canvas drawer. The topbar carries the current-page breadcrumb only (no
back arrow).

**KPI cards** use the Asella card layout: muted label, large tabular value,
colored 36px icon tile (emerald/teal/sky/amber on Overview; tone colors on
Risk/Retention `.kv` cards) and a ruled footer with the hint/trend. Standard
cards (`.card`, `.ui-card`, `.sh-card`, `.sh-kpi-card`, `.kv`, `.stat`) share
the same 12px radius, border, shadow and hover treatment. `ops-console.css`
stays the single scoped stylesheet and `OpsConsole.tsx` imports only
`styles/shadcn-dashboard.css` and `styles/ops-console.css`; the old
`ops-rebrand.css` layer is gone.

`ops-console.css` is organised in three parts:

- **Console base** — tokens (`--ops-*`), shell and sidebar, header, buttons and
  tone skins, filters, cards, tables, dialogs, palette, Support Desk, evidence
  viewer, notifications, Broadcast Center, mobile table cards, bottom nav and
  the responsive/touch rules.
- **Composition helpers and newer components** — layout primitives (`ops-row`,
  `ops-row-between`, `ops-stack`, `ops-detail-head`, `ops-detail-title`,
  `ops-detail-foot`, `ops-tbl-frame`, `ops-note-panel`), spacing utilities
  (`ops-mt-*`, `ops-mb-*`, `ops-gap-*`), tone labels (`ops-tone-*`) and the
  newer console surfaces (Member Retention progress cards, shared `Empty`
  primitive, expandable KPI trigger, wrapping table cells, icon-only buttons,
  notification popover wrapper and their touch/responsive rules).
- **AsellaOrganic dashboard design layer** — the appended tokens and
  component styling for cards, KPI tiles, charts split, tables, inputs,
  buttons, tabs, dialogs, popovers, Support Desk and empty states described
  above.

`features/ai-support/support.css` owns the AI Support Center's `--ai-*` palette
scoped under `.yekis-ai`; the surrounding Operations Console shell uses the
shared console tokens above.

Inline `style` is reserved for genuinely dynamic values: chart series colours
and bar animation delays (`charts.tsx`), tooltip position (`OpsConsole.tsx`),
avatar/progress widths, ledger account-class colours (`ACCOUNT_COLOR` in
`opsApi.ts`, mapped onto `--tone-*-ink`), and the Evidence Viewer's `.fdoc`
printed-document internals. Theme-conditional rules only change colour,
background, border-color, box-shadow and opacity; geometry is defined once in
un-themed rules.

## Navigation

The sidebar follows the AsellaOrganic responsive grouped navigation exactly:
a deep-charcoal `#1a1a1a` surface in both themes, 260px expanded and a 60px
desktop icon rail, uppercase dim section labels with hairline separators,
rounded neutral active pills (`rgba(255,255,255,0.13)`), circular amber count
badges and a bottom profile row. All sections are visible by default; a section
can still be folded and the choice persists in `localStorage` under
`yekis-ops-nav-groups`.

The **3-line hamburger button** (`Menu` icon) at the top-left of the sidebar
collapses it into the icon rail instead of removing it: section dividers remain,
icons sit in 44×42 tiles with the active tile highlighted, count badges ride
the icon corner, and only the account avatar remains at the foot (sign-out
returns when expanded). Rail buttons keep `title` tooltips and count-bearing
`aria-label`s. The preference persists in `localStorage`. At ≤1024px the same
charcoal sidebar becomes the off-canvas drawer with 44px touch targets, and the
rail class is not applied.

The topbar no longer carries a back arrow or a local history back-stack; its
left side is the current-page breadcrumb (plus the mobile menu button on
phones). Navigation happens through the sidebar, command palette and page
actions.

## Theme and contrast

`--ops-text-3` is tertiary text (timestamps, table sub-labels, hints) and is
used by 27 rules. Both themes are tuned to clear WCAG AA (≥4.5:1) against the
panel *and* the tinted `--ops-primary-soft` row background, because the earlier
light-mode value measured only 2.65:1 — legible on the dark theme, invisible on
the light one. Icons and glyphs that sit on the console surface must use
`var(--ops-text-3)` or another token; do not hardcode a hex, or the dark theme
loses them.

## Action button tones

Every action button carries a tone that says **what the button does**, the same
way on every tab — so a reviewer does not have to read the label to know that
green commits, amber pauses and red destroys.

| Tone | Class | Reads as | Examples |
|---|---|---|---|
| success | `btn-tone-success` | commit money, identity or access | Approve (KYC, receipts, gigs), Release / Full release, Credit, Confirm, Save, Reinstate, Resume, Close ticket |
| warning | `btn-tone-warning` | stop, pause, ask, escalate | Hold, Pause, Escalate stage, Flag, Ask for clearer photo, Reopen |
| danger | `btn-tone-danger` | refuse or destroy | Reject, Suspend, Ban, Delete, Fail payout, Confirm suspend, Send broadcast / Delete draft |
| info | `btn-tone-info` | go and look, never writes | Inspect, Zoom, Open workbench, Open ledger, Jump to queue, Claim ticket |
| accent | `btn-tone-accent` | take ownership of a decision | Claim case, Add evidence, Arbitration award |
| primary | `btn-primary` | legacy brand-green default | kept for buttons outside the tone vocabulary |
| none | `btn` / `btn-outline` / `btn-ghost` | chrome, not a decision | Refresh, Export CSV, Cancel, Dismiss, Show all |

Two skins share one tone:

- **Solid** (`btn-tone-*` on its own) — the decisive action of a group, white
  label on the tone fill. Use it once per row or panel.
- **Subtle** (`btn-tone-* btn-subtle`) — a secondary action of the same tone:
  tone-coloured bold label and tone border on the panel background, promoted to
  the solid fill on hover and focus. Use it when a row has three or four
  same-weight choices (KYC: Reject / Ask for clearer photo / Approve) so the
  colours distinguish without four loud fills in a row.

Colour is never the only signal: the label stays on every button, and the
neutral chrome is deliberately uncoloured so a real decision never competes
with Refresh or Export.

The tokens (`--tone-{success,warning,danger,info,accent}-{fill,hover,edge,ink}`)
live on `.ops-root`; the dark theme only re-points the `-ink` values to the
lighter shade. Fills and labels clear WCAG AA (≥4.5:1) in both themes, and the
focus ring uses each tone's own `-edge` colour (`--ops-btn-ring`). The legacy
aliases (`.btn-green`, `.btn-amber`, `.btn-red`, `.btn-success`, `.btn-warn`,
`.btn-danger`, `.ui-button-destructive`, …) map onto the same tokens, so old
markup follows the vocabulary.

In TSX, prefer the helpers over raw class strings:

```tsx
import { Button, toneButtonClass } from "../components/ui";

<Button variant="success">Approve</Button>              {/* solid */}
<Button variant="danger" subtle>Delete</Button>   {/* subtle */}
<button className={`${toneButtonClass("warning")} btn-subtle`}>Pause</button>
```

`ConfirmActionModal` and `OpsActionModal` take the same `tone`, so the
confirmation's confirm button matches the button that opened it.

## Listing, search and paging

`useListPage(fetcher, limit, deps)` pushes `page`, `limit` and `q` to the
server (350ms debounce) and returns real totals for `<Pager>`. Filters are
passed through `deps`; changing any of them re-queries from page 1. `loading`
is derived by tagging each response with the request that produced it, so
stale rows never flash while the next page loads.

Earlier revisions fetched a fixed 100 rows and filtered in the browser, which
silently missed anything outside that window — that is gone.

Endpoints filter and page **on the server** (including `recStatus` on `/admin/reconciliation` and status/reason/search on `/staff/reports`). Only `audit-logs` narrows the current page in the browser because that route has no text search and no date filter.

## opsApi is an adapter, not a second API client

The console was authored against a *planned* `/admin/*` surface
(`/admin/overview`, `/admin/badges`, `/admin/risk-flags`, `/admin/kyc/queue`,
`/admin/disputes/mediation`, `/admin/profile-reports`, cookie auth). **None of
those routes exist.** `opsApi.ts` maps each console operation onto the
endpoints the backend actually serves, through the shared `api` client
(Bearer auth, `/api/v1`, automatic refresh):

| Console operation | Real endpoint |
|---|---|
| `overview()` | `dashboard/summary` + `monitoring/health` + `payments` + `payouts` + `escrows` + `reconciliation` + `kyc/review-queue` + `disputes/staff/queue` + `staff/reports` + `tms/queue` |
| `badges()` | `dashboard/summary` metrics + queue totals |
| `health()` | `admin/monitoring/health` |
| `contracts()` | `admin/contracts` (detail via `admin/contracts/:id`, fetched on open) |
| `payments()` / `payouts()` / `escrows()` / `reconciliation()` | same-named `admin/*` list routes |
| `ledger()` | `admin/ledger` + `admin/ledger/journals` |
| `users()` | `admin/users` (summary via `admin/users/:id`, fetched on open) |
| `staff()` / `setStaffRole()` | `admin/staff`, `POST admin/staff/:userId/role` |
| `reports()` | `admin/reports/summary` (+ series derived from list routes) |
| `riskFlags()` | `tms/queue` |
| `kycQueue()` / `kycDecide()` | `kyc/review-queue`, `POST kyc/:userId/review` |
| `disputes()` / `resolveDispute()` | `disputes/staff/queue`, `POST disputes/:id/resolve` |
| `profileReports()` | `staff/reports`, `PATCH staff/reports/:id` |

### Things worth knowing

- **`overview()` suppresses expected `403` role denials.** Both `/admin/*` and staff routers (`kyc`, `tms`, `topups`, `finance`, `featured`, `bot`, `staff/reports`) now enforce granular `requirePermission(...)`. When a restricted role opens Overview or badges, `soft()` catches only `403 PERMISSION_DENIED`/`STAFF_ROLE_REQUIRED` errors unless `ignoreAllErrors=true`; live staff API paths also use `strictErrors: true` so failures never silently load `mockStore`.
- **Reports series come from database aggregates.** `GET /admin/reports/summary` now returns `feeConfiguration` plus real trailing-6-month `series` (`months`, `rails`, `categories`) computed in Postgres; charts accept minor units (cents) with adaptive `ETB`/`K`/`M` formatting (and `unit="count"` for non-monetary Donors).
- **`kycDecide` has no "CLEARER" route.** The backend accepts
  `VERIFIED | REJECTED` only, so `CLEARER` resolves as a `REJECTED` carrying a
  re-upload reason (`KYC_CLEARER_REASON`).
- **Settlement bodies are renamed, not invented.** `settlePayout` maps
  `{outcome, ref, reason}` → `{decision, providerPayoutId, failureReason}`.
  All money and monetary chart values are **minor units**.
- **Evidence is real.** `EvidenceViewer` takes either a direct `url` (a
  milestone deliverable) or a `KycDocument` id, which it exchanges for a
  300-second signed URL via `GET /kyc/documents/:documentId/url`. It renders
  whatever the object store returns; nothing is mocked.
- **CSV export covers what is on screen.** `opsExport.ts` exports the current
  page of the current filter and says so — there is no server-side export
  route, so it does not pretend to export everything.

## Staff actions wired to real routes

| Surface | Actions |
|---|---|
| Users | open profile, suspend, reinstate, force KYC re-review |
| KYC | view signed documents, decision history, verify / reject / request clearer |
| Disputes | claim, add evidence, escalate stage, send to arbitration, resolve |
| Risk | inspect rule payload, file STR (optional account suspension), dismiss, lift hold |
| Payouts | confirm (`CONFIRMED`) or fail (`FAILED`) settlement with provider ref or failure reason |
| Escrow | release full escrow, place admin hold, or remove admin hold |
| Withholding | record ERCA filing reference and export period summary CSV |
| Receipts | approve, reject, flag as suspicious |
| Staff | change role, remove console access |
| Profile reports | no-action / hide / ban, refresh featured carousel |
| Support | reply, attach files, close, reopen |

## Permission gating

`opsPerms.ts` fetches `GET /admin/permissions/matrix` and derives which nav
entries to render. The backend remains the enforcement point — this only
hides links a reviewer cannot open. A deep link into a forbidden page falls
back to the first permitted one during render.

## Conventions honoured

- Routing: local `useState<OpsPageId>` inside the shell, no React Router.
- State: `useState`/`useContext` only; `useApi` is a small fetch hook with
  abort + reload. No React Query/Redux.
- Icons: lucide-react everywhere.
- Styling: one scoped stylesheet under `.ops-root`, dark mode via
  `:root[data-theme="dark"] .ops-root`. Theme-conditional rules only touch
  colour tokens — layout stays theme-invariant per `.agents/AGENTS.md`.
- Components: shadcn/ui primitives from `src/components/ui/`, wrapped by
  `components/ui.tsx` so the console keeps its own skin.
- Charts and tables guard against empty data rather than rendering `NaN`.