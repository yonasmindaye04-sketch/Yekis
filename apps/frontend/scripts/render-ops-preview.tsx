/**
 * Renders the Operations Console's own markup — shell, page chrome and the
 * shared primitives — into one static HTML file, so the console can be
 * screenshotted in the light and the dark theme without a database or a
 * signed-in staff session.
 *
 * This is a preview harness, not a test. It imports the shipped stylesheets
 * and the console's own components, then prints the markup those rules were
 * written for. Point it at the bundled CSS once `vite build` has run:
 *
 *   node <tsx-cli> --tsconfig tsconfig.app.json scripts/render-ops-preview.tsx \
 *     <assets/index-*.css> <out.html> [light|dark] [overview|table|workbench]
 *
 * The shell markup below mirrors `OpsConsole.tsx` (same elements, same class
 * names, same nesting) with the interactive state pinned to its default: the
 * sidebar expanded, one nav group open, the active page selected. When the
 * shell changes, change it here too — the point is to see the real rules.
 */
import { writeFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Activity,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Bell,
  ChevronRight,
  Eye,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  Search,
  ShieldCheck,
  UserCheck,
  Wallet,
  XCircle,
} from "lucide-react";

import {
  Banner,
  Button,
  Card,
  Empty,
  FilterSelect,
  Kv,
  OpsTable,
  PageHead,
  Pager,
  Pill,
  SecTitle,
  StatCard,
  toneButtonClass,
} from "../src/pages/ops/components/ui";
import { OPS_NAV } from "../src/pages/ops/opsNav";

const noop = () => {};

/* ── Shell ─────────────────────────────────────────────────────────────── */

const BADGES: Record<string, number> = {
  kyc: 6,
  disputes: 3,
  support: 4,
  risk: 1,
  receipts: 2,
  payouts: 5,
  escrow: 1,
  reconciliation: 2,
};

function Shell({ active, title, children }: { active: string; title: string; children: React.ReactNode }) {
  const activeGroup = OPS_NAV.find((g) => g.items.some((i) => i.id === active));
  const activeItem = OPS_NAV.flatMap((g) => g.items).find((i) => i.id === active);
  return (
    <div className="ops-root sh-ops-shell sh-variant-sidebar">
      <div className="app">
        <aside id="ops-mobile-drawer" className="sidebar" aria-label="Operations Console navigation">
          <div className="sidebar-brand-row">
            <button type="button" className="brand" title="Operations Command Center">
              <div className="brand-logo">
                <img src="/svgviewer-output.svg" alt="Yekis Jobs" />
              </div>
              <div className="brand-name">
                <span>Yekis</span>
                <span className="brand-tag">Workspace</span>
              </div>
            </button>
            <button type="button" className="icon-btn" title="Collapse sidebar" aria-label="Collapse sidebar">
              <PanelLeftClose size={16} />
            </button>
          </div>

          <nav className="nav" aria-label="Console pages">
            {OPS_NAV.map((g) => {
              const open = g.label === activeGroup?.label;
              const groupBadge = g.items.reduce((sum, i) => sum + (BADGES[i.id] ?? 0), 0);
              const hasActive = g.items.some((i) => i.id === active);
              return (
                <div className={`nav-group ${open ? "open" : ""}`} key={g.label}>
                  <button
                    type="button"
                    className={`nav-group-head ${hasActive ? "has-active" : ""}`}
                    aria-expanded={open}
                  >
                    <ChevronRight className="nav-group-caret" size={12} aria-hidden="true" />
                    <span className="nav-group-name">{g.label}</span>
                    {!open && groupBadge ? <span className="nav-group-count sh-mono">{groupBadge}</span> : null}
                  </button>
                  <div className="nav-group-items" hidden={!open}>
                    {g.items.map((i) => {
                      const count = BADGES[i.id] ?? 0;
                      return (
                        <button
                          key={i.id}
                          type="button"
                          className={`nav-item ${active === i.id ? "active" : ""}`}
                          aria-current={active === i.id ? "page" : undefined}
                          title={i.name}
                        >
                          <i.icon size={16} />
                          <span className="nav-item-label">{i.name}</span>
                          {count ? <span className="nav-badge sh-mono">{count}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="sidebar-foot">
            <div className="user-chip">
              <button type="button" className="user-chip-main" title="Edit your profile">
                <span className="avatar">S</span>
                <span className="user-chip-id">
                  <span className="nm">Selam Operations</span>
                  <span className="em">Operations lead · ops@yekis.jobs</span>
                </span>
              </button>
              <button type="button" className="icon-btn" title="Sign out" aria-label="Sign out">
                <LogOut size={15} />
              </button>
            </div>
          </div>
        </aside>

        <div className="main">
          <header className="header">
            <div className="hdr-left">
              <button type="button" className="menu-btn" aria-label="Open navigation" title="Open navigation">
                <Menu size={17} />
              </button>
              <button type="button" className="icon-btn" aria-label="Go back" title="Go back to previous page">
                <ArrowLeft size={16} />
              </button>
              <nav className="crumb" aria-label="Operations Console breadcrumb">
                <button type="button" className="crumb-link">
                  Console
                </button>
                <span className="crumb-sep" aria-hidden="true">
                  /
                </span>
                <span className="crumb-current" aria-current="page">
                  {title}
                </span>
              </nav>
            </div>
            <div className="hdr-right">
              <button type="button" className="ops-cmd-trigger" aria-label="Search pages and actions">
                <Search size={14} aria-hidden="true" />
                <span>Search / Jump</span>
                <span className="kbd">⌘K</span>
              </button>
              <button type="button" className="icon-btn" aria-label="Notifications" title="Notifications">
                <Bell size={16} />
              </button>
              <button type="button" className="icon-btn" aria-label="Switch theme" title="Switch to dark mode">
                <Moon size={16} />
              </button>
              <button type="button" className="ops-topbar-avatar-btn" title="Selam Operations" aria-label="Open staff profile">
                <span className="avatar">S</span>
              </button>
            </div>
          </header>
          <div className="content">{children}</div>
        </div>
      </div>
    </div>
  );
}

/* ── Pages ─────────────────────────────────────────────────────────────── */

const rows = [
  { id: "KYC-1042", who: "Selamawit Tadesse", sub: "Fayda Tier 1 · submitted 2 h ago", status: "PENDING", amount: "—" },
  { id: "KYC-1041", who: "Dawit Bekele", sub: "Fayda Tier 2 · selfie mismatch", status: "REVIEW", amount: "—" },
  { id: "PAY-88231", who: "Hanna Girma", sub: "Telebirr B2C · settled", status: "SETTLED", amount: "12,500.00" },
  { id: "PAY-88230", who: "Yonas Alemu", sub: "CBE Birr · manual transfer", status: "FAILED", amount: "3,400.00" },
];

/** shadcn-admin's KPI card: label + muted icon on one row, 2xl value, an
 *  outline trend badge, then a muted footnote carrying the readable delta. */
function Kpi({
  label,
  value,
  icon: Icon,
  delta,
  up = true,
  note,
  foot,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number }>;
  delta: string;
  up?: boolean;
  note: string;
  foot: string;
}) {
  return (
    <Card className="stat">
      <div className="stat-ic" style={{ justifyContent: "space-between", marginBottom: 10 }}>
        <span className="stat-l" style={{ fontSize: "0.78rem", fontWeight: 500 }}>{label}</span>
        <Icon size={16} />
      </div>
      <div className="stat-v">{value}</div>
      <div className="stat-t" style={{ position: "static", marginTop: 10, alignSelf: "flex-start" }}>
        {up ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
        {delta}
      </div>
      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 3 }}>
        <strong style={{ fontSize: "0.8rem", fontWeight: 600 }}>{note}</strong>
        <span className="page-sub" style={{ margin: 0 }}>{foot}</span>
      </div>
    </Card>
  );
}

/** The toolbar shadcn's data table puts above the rows: search, faceted
 *  outline filters, then Reset. */
function Toolbar() {
  return (
    <div className="filters">
      <div className="f-search">
        <Search size={14} aria-hidden="true" />
        <input placeholder="Filter members…" aria-label="Filter members" />
      </div>
      <FilterSelect value="" onChange={noop} options={["Telebirr", "CBE Birr", "M-Pesa"]} allLabel="All rails" label="Rail" />
      <FilterSelect value="" onChange={noop} options={["OPERATIONS_ADMIN", "FINANCE_ADMIN", "SUPPORT"]} allLabel="All roles" label="Role" />
      <span style={{ flex: 1 }} />
      <Button variant="ghost" size="sm">Reset</Button>
    </div>
  );
}

const queueRows: [string, string, string, string, string][] = [
  ["KYC-1042", "Selamawit Tadesse", "Fayda Tier 1 · 2 h", "UNDER_REVIEW", "KYC Reviews"],
  ["PAY-88231", "Hanna Girma", "Telebirr B2C · settled", "PAID", "Payments"],
  ["DSP-3301", "Brand identity refresh", "Stage 3 · 24,000 held", "STAGE_3_MEDIATION", "Disputes"],
  ["OUT-4471", "Yonas Alemu", "CBE Birr · manual retry", "FAILED", "Payouts"],
  ["RCP-2210", "Meron Hailu", "Bank transfer · 8,500", "PENDING", "Receipts"],
];

function Overview() {
  return (
    <>
      <PageHead
        title="Command Center"
        sub="Everything waiting on a decision, in one place"
        right={
          <div className="action-bar" style={{ marginTop: 0, gap: 8 }}>
            <button type="button" className="btn btn-outline">
              Export
            </button>
            <button type="button" className="btn btn-primary">
              Refresh
            </button>
          </div>
        }
      />

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi label="Funds in escrow" value="ETB 1.24M" icon={Wallet} delta="+12.5%" note="Trending up this month" foot="Custody across 184 active contracts" />
        <Kpi label="Pending review" value="18" icon={UserCheck} delta="+3" note="Needs a decision today" foot="KYC, receipts and profile reports" />
        <Kpi label="Cleared today" value="42" icon={ShieldCheck} delta="-4%" up={false} note="Down 4% this period" foot="Median decision time 37 minutes" />
        <Kpi label="SLA breached" value="3" icon={Activity} delta="2 cases" note="Breaches need arbitration" foot="Oldest case open for 31 hours" />
      </div>

      <div className="grid gc-2-1" style={{ marginBottom: 16 }}>
        <Card>
          <div className="card-pad">
            <div className="ch-head">
              <div>
                <div className="ch-title">Decisions per day</div>
                <div className="ch-sub">Last 14 days · all queues</div>
              </div>
              <div className="chart-legend">
                <span className="cl-item">
                  <span className="lg-dot" style={{ background: "var(--ops-green)" }} /> Cleared
                </span>
                <span className="cl-item">
                  <span className="lg-dot" style={{ background: "var(--ops-amber)" }} /> Held
                </span>
              </div>
            </div>
            <svg className="chart" viewBox="0 0 520 180" role="img" aria-label="Decisions per day">
              {[0, 1, 2, 3].map((i) => (
                <line key={i} className="ops-gridline" x1="0" x2="520" y1={20 + i * 45} y2={20 + i * 45} />
              ))}
              <polyline
                className="draw"
                pathLength={1}
                fill="none"
                stroke="var(--ops-green)"
                strokeWidth="2.5"
                points="0,120 40,104 80,112 120,86 160,92 200,70 240,78 280,54 320,62 360,40 400,48 440,30 480,36 520,22"
              />
            </svg>
          </div>
        </Card>
        <Card>
          <div className="card-pad">
            <div className="ch-head">
              <div>
                <div className="ch-title">Queue load</div>
                <div className="ch-sub">Open items by desk</div>
              </div>
            </div>
            {[
              ["KYC reviews", 6, 18, "var(--ops-amber)"],
              ["Payouts", 5, 12, "var(--ops-blue)"],
              ["Support", 4, 9, "var(--ops-green)"],
              ["Disputes", 3, 7, "var(--ops-violet)"],
            ].map(([label, n, total, color]) => (
              <div className="hb-row" key={String(label)}>
                <div className="hb-top">
                  <span className="hb-l">{label}</span>
                  <span className="hb-m">
                    <span className="hb-v">{n}</span> / {total}
                  </span>
                </div>
                <div className="hb-track">
                  <div className="hb-fill" style={{ width: `${(Number(n) / Number(total)) * 100}%`, background: String(color) }} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <div className="ac-head" style={{ padding: "16px 18px 0" }}>
          <SecTitle>Action Center</SecTitle>
          <span className="ac-count">4 open</span>
        </div>
        <div style={{ padding: "8px 18px 16px" }}>
          <div className="ac-prog">
            <div className="ac-prog-f" style={{ width: "35%" }} />
          </div>
          <div className="ac-prog-l">4 of 11 cleared today</div>
          <div className="ac-grid">
            {[
              ["KYC", "Selamawit Tadesse needs a second look", "Selfie does not match the Fayda photo", "var(--ops-amber)"],
              ["PAYOUT", "Telebirr batch 8821 is stalled", "3 transfers waiting on a manual retry", "var(--ops-red)"],
            ].map(([tag, t, w, color]) => (
              <div className="ac-item" key={String(t)}>
                <span className="ac-sev" style={{ background: String(color) }} />
                <div className="ac-body">
                  <div className="ac-t">
                    {t}
                    <span className="ac-tag" style={{ color: String(color) }}>
                      {tag}
                    </span>
                  </div>
                  <div className="ac-w">{w}</div>
                </div>
                <div className="ac-acts">
                  <button type="button" className={`${toneButtonClass("info")} btn-subtle btn-xs`}>
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      <div style={{ marginTop: 16 }}>
        <SecTitle right={<span className="hint">72 members</span>}>Cross-queue operations ledger</SecTitle>
        <Toolbar />
        <OpsTable heads={["Reference", "Member", "Queue", "Status", "Actions"]}>
          {queueRows.map(([id, who, sub, status, queue]) => (
            <tr key={id}>
              <td className="mono cell-main">{id}</td>
              <td>
                <div className="cell-main">{who}</div>
                <div className="cell-sub">{sub}</div>
              </td>
              <td className="cell-sub" style={{ marginTop: 0 }}>
                {queue}
              </td>
              <td>
                <Pill s={status} />
              </td>
              <td>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className={`${toneButtonClass("info")} btn-subtle btn-xs`}>
                    Inspect
                  </button>
                  <button type="button" className={`${toneButtonClass("success")} btn-xs`}>
                    Approve
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </OpsTable>
        <div className="pager" style={{ borderTop: 0, paddingInline: 0 }}>
          <span>Page 1 of 4 · 72 records</span>
          <div className="pager-btns">
            <button type="button" className="btn btn-outline btn-sm" disabled>
              Previous
            </button>
            <button type="button" className="btn btn-outline btn-sm">
              Next
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function TablePage() {
  return (
    <>
      <PageHead
        title="KYC Reviews"
        sub="Identity submissions waiting for a decision"
        right={
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-outline">
              Export CSV
            </button>
            <button type="button" className="btn btn-primary">
              Refresh
            </button>
          </div>
        }
      />

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <StatCard label="Pending review" value="18" icon={UserCheck} color="var(--ops-amber)" trend="up" trendValue="+3" />
        <StatCard label="Cleared today" value="42" icon={ShieldCheck} color="var(--ops-green)" />
        <StatCard label="Held in escrow" value="ETB 1.24M" icon={Wallet} color="var(--ops-blue)" />
        <StatCard label="Median decision" value="37 m" icon={Activity} color="var(--ops-violet)" />
      </div>

      <div className="filters">
        <div className="f-search">
          <Search size={14} aria-hidden="true" />
          <input placeholder="Search name, email, phone…" aria-label="Search" />
        </div>
        <FilterSelect value="all" onChange={noop} options={["PENDING", "REVIEW", "CLEARED"]} allLabel="All statuses" label="Status" />
        <FilterSelect value="all" onChange={noop} options={["TIER_1", "TIER_2"]} allLabel="All tiers" label="Tier" />
        <span style={{ flex: 1 }} />
        <Button variant="success">Approve</Button>
        <Button variant="warning" subtle>
          Ask for a clearer photo
        </Button>
        <Button variant="danger" subtle>
          Reject
        </Button>
      </div>

      <Card>
        <div className="card-pad" style={{ paddingBottom: 0 }}>
          <SecTitle right={<span className="hint">72 records</span>}>Identity submissions</SecTitle>
        </div>
        <OpsTable heads={["Reference", "Member", "Status", "Amount (ETB)", "Actions"]}>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="mono">{r.id}</td>
              <td>
                <div className="cell-main">{r.who}</div>
                <div className="cell-sub">{r.sub}</div>
              </td>
              <td>
                <Pill s={r.status} />
              </td>
              <td className="mono amount">{r.amount}</td>
              <td>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className={`${toneButtonClass("info")} btn-subtle btn-xs`}>
                    Inspect
                  </button>
                  <button type="button" className={`${toneButtonClass("success")} btn-xs`}>
                    Approve
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </OpsTable>
        <Pager page={1} pages={4} total={72} onPage={noop} />
      </Card>

      <div style={{ marginTop: 16 }}>
        <Banner
          tone="b-amber"
          icon={Activity}
          strong="SLA warning."
          rest="3 cases in this queue have been open for more than 4 hours."
        />
      </div>

      <div style={{ marginTop: 16 }}>
        <Card>
          <Empty>No reconciliation exceptions in the selected window.</Empty>
        </Card>
      </div>
    </>
  );
}

function Workbench() {
  return (
    <>
      <PageHead
        title="Dispute Mediation"
        sub="Claim a case, read the evidence, decide the split"
        right={
          <button type="button" className="btn btn-outline">
            Refresh
          </button>
        }
      />
      <div className="queue-wrap">
        <div className="queue-list">
          <div className="sec-title" style={{ padding: "0 4px" }}>
            <span style={{ flex: 1 }}>Queue</span>
            <span className="hint">7</span>
          </div>
          {["DSP-3301 · Brand identity refresh", "DSP-3298 · Landing page rebuild", "DSP-3290 · Data entry batch"].map((t, i) => (
            <button key={t} type="button" className={`queue-item ${i === 0 ? "active" : ""}`}>
              <div className="qi-top">
                <span className="qi-name">{t}</span>
                <span className="q-date">6 h</span>
              </div>
              <div className="qi-sub">ETB 24,000.00 · stage 2 mediation</div>
              <div className="qi-foot">
                <span className="sla warn">SLA 2 h left</span>
                <Pill s="STAGE_2_MEDIATION" />
              </div>
            </button>
          ))}
        </div>
        <div className="queue-detail card">
          <div className="qd-head">
            <h3>DSP-3301 · Brand identity refresh</h3>
            <div className="qd-meta">Opened 2 days ago · client vs freelancer · ETB 24,000.00 held</div>
          </div>
          <div className="qd-body">
            <div className="info-grid">
              <div className="info-cell">
                <div className="k">Milestone</div>
                <div className="v">Final delivery</div>
              </div>
              <div className="info-cell">
                <div className="k">Held in escrow</div>
                <div className="v">ETB 24,000.00</div>
              </div>
            </div>
            <div className="checks-row">
              <span className="check pass">
                <ShieldCheck size={14} /> Identity verified
              </span>
              <span className="check warn">
                <Activity size={14} /> Evidence incomplete
              </span>
            </div>
            <div className="kv">
              <Kv k="Claimed by" v="Unclaimed" warn />
              <Kv k="Stage" v="2 · mediation" />
            </div>
            <div className="doc-tiles" style={{ marginTop: 14 }}>
              <span className="doc-tile">
                <span className="dt-ico">
                  <Wallet size={14} />
                </span>
                <span className="dt-lbl">brief.pdf</span>
                <span className="dt-tag">2.4 MB</span>
              </span>
              <span className="doc-tile">
                <span className="dt-ico">
                  <Wallet size={14} />
                </span>
                <span className="dt-lbl">delivery.zip</span>
                <span className="dt-tag">18 MB</span>
              </span>
            </div>
          </div>
          <div className="qd-actions">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button variant="accent">Claim case</Button>
              <Button variant="warning" subtle>
                Escalate stage
              </Button>
              <Button variant="info" subtle>
                Add evidence note
              </Button>
              <Button variant="success" subtle>
                Release to freelancer
              </Button>
              <Button variant="danger" subtle>
                Send to arbitration
              </Button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/* ── Entry ─────────────────────────────────────────────────────────────── */

const [cssHref, outPath, theme = "light", variant = "overview"] = process.argv.slice(2);

/** The KYC review workbench: a queue rail, then the split-screen decision
 *  card (extracted info, automated checks, ID photo vs filled values). */
function KycWorkbench() {
  return (
    <>
      <PageHead
        title="KYC Reviews"
        sub="Identity verification queue — 72 applications"
        right={
          <div className="action-bar" style={{ marginTop: 0, gap: 8 }}>
            <button type="button" className="btn btn-ghost">
              Refresh
            </button>
            <button type="button" className="btn btn-primary">
              Approve
            </button>
          </div>
        }
      />
      <div className="queue-wrap">
        <div className="queue-list">
          {[
            ["Selamawit Tadesse", "Fayda TIER_1 Request", "UNDER_REVIEW", true],
            ["Dawit Bekele", "Fayda TIER_2 Request", "PENDING", false],
            ["Hanna Girma", "Fayda TIER_1 Request", "PENDING", false],
          ].map(([who, sub, status, active]) => (
            <button key={String(who)} type="button" className={`q-card ${active ? "selected" : ""}`}>
              <div className="q-head">
                <strong>{who}</strong>
                <span className="q-date">2 h ago</span>
              </div>
              <div className="q-sub">
                <span className="subject">{sub}</span>
                <Pill s={status as string} />
              </div>
            </button>
          ))}
          <Pager page={1} pages={4} total={72} onPage={noop} unit="applications" />
        </div>

        <div className="queue-detail card">
          <div className="qd-head">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h3>Identity Review</h3>
              <Pill s="UNDER_REVIEW" />
            </div>
            <div className="qd-meta">User: selam@example.et · UCID YK-88421 · Selamawit Tadesse</div>
          </div>
          <div className="qd-body">
            <div className="sec-title" style={{ marginTop: 0 }}>Extracted Information</div>
            <div className="info-grid">
              <div className="kv"><div className="kv-k">Tier Request</div><div className="kv-v">TIER 2</div></div>
              <div className="kv"><div className="kv-k">Fayda Number</div><div className="kv-v mono">3901-2245-8812</div></div>
              <div className="kv"><div className="kv-k">TIN</div><div className="kv-v mono">0041772588</div></div>
              <div className="kv"><div className="kv-k">Business Reg</div><div className="kv-v mono">—</div></div>
            </div>
            <div className="sec-title" style={{ marginTop: 20 }}>Automated Checks</div>
            <div className="checks-row">
              <span className="check pass">
                <ShieldCheck size={14} /> Fayda signature valid
              </span>
              <span className="check warn">
                <Activity size={14} /> Selfie mismatch
              </span>
              <span className="check none">Duplicate identity: none</span>
            </div>
            <div className="kyc-review-split">
              <div className="kyc-inline-card">
                <div className="doc-tiles">
                  <button type="button" className="doc-tile active" style={{ borderColor: "var(--ops-primary)", color: "var(--ops-primary)" }}>
                    <Eye size={14} /> Fayda front
                  </button>
                  <button type="button" className="doc-tile">
                    <Eye size={14} /> Selfie
                  </button>
                </div>
                <div className="kyc-inline-frame">
                  <div className="fdoc">
                    <div className="fdoc-band" />
                    <div className="fdoc-head">
                      <span className="fh-t">Federal Democratic Republic of Ethiopia</span>
                      <span className="fh-b">FAYDA / NATIONAL ID</span>
                    </div>
                    <div className="fdoc-body">
                      <div className="fdoc-row">
                        <div className="fdoc-photo">PHOTO</div>
                        <div className="fdoc-fields">
                          <div className="fdoc-field"><div className="ff-k">Full Name</div><div className="ff-v">SELAMAWIT TADESSE</div></div>
                          <div className="fdoc-field"><div className="ff-k">Fayda Number</div><div className="ff-v">3901-2245-8812</div></div>
                          <div className="fdoc-field"><div className="ff-k">Date of Birth</div><div className="ff-v">1996-04-11</div></div>
                          <div className="fdoc-field"><div className="ff-k">Sex</div><div className="ff-v">F</div></div>
                        </div>
                      </div>
                      <div className="fdoc-foot">
                        <div className="fdoc-sig">Holder's signature</div>
                        <div className="fdoc-stamp">FAYDA VERIFIED</div>
                      </div>
                    </div>
                    <div className="fdoc-mrz">ID3901224588123&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;<br />9604115F3012314ETB&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</div>
                  </div>
                </div>
              </div>
              <div className="kyc-compare-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <strong style={{ fontSize: "0.78rem", fontWeight: 600 }}>Filled Applicant Details</strong>
                  <button type="button" className={`${toneButtonClass("info")} btn-subtle btn-xs`}>
                    Correct to match card
                  </button>
                </div>
                {[
                  ["Filled Full Name", "Selamawit Tadesse"],
                  ["Filled Fayda / ID Number", "3901-2245-8812"],
                  ["Filled Date of Birth", "1996-04-11"],
                  ["Account Phone", "+251 91 122 8834"],
                ].map(([k, v]) => (
                  <div key={k} style={{ marginBottom: 10 }}>
                    <div className="kv-k">{k}</div>
                    <div style={{ fontWeight: 600, fontSize: "0.82rem" }}>{v}</div>
                  </div>
                ))}
                <label className="field" style={{ marginTop: 6 }}>
                  <span className="field-l">Reviewer note</span>
                  <textarea className="inp-t" rows={2} placeholder="Why this decision…" />
                </label>
              </div>
            </div>
            <div className="sec-title" style={{ marginTop: 20 }}>Review History</div>
            <div className="hist-item">
              <b>SUBMITTED</b> by <span className="mono">applicant</span> · 2 h ago
            </div>
            <div className="hist-item">
              <b>FLAGGED</b> by <span className="mono">auto-checks</span> · 2 h ago
              <div className="hist-reason">Reason: selfie does not match the Fayda photo.</div>
            </div>
          </div>
          <div className="qd-actions">
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <select className="sel" aria-label="Select rejection reason" style={{ flex: "1 1 220px", minWidth: 0 }} defaultValue="">
                <option value="">— Select rejection reason —</option>
                <option value="blurry">Photo unreadable</option>
              </select>
              <button type="button" className={`${toneButtonClass("danger")} btn-subtle`}>
                Reject
              </button>
              <button type="button" className={toneButtonClass("warning")}>
                Ask for a clearer photo
              </button>
              <button type="button" className={toneButtonClass("success")}>
                Approve
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** The confirmation dialog and the notification popover, rendered open. */
function Overlays() {
  return (
    <>
      <PageHead title="Dispute Mediation" sub="Confirm a decision" />
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kv k="Open disputes" v="7" />
        <Kv k="SLA breached" v="3" warn />
        <Kv k="Escrow held" v="ETB 84,000" />
      </div>
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div className="notif-pop" style={{ position: "static" }}>
          <div className="notif-head">
            <span>Notifications · 2 unread</span>
            <button type="button" className="btn btn-ghost btn-sm">Mark all read</button>
          </div>
          <div className="notif-list">
            <button type="button" className="notif-row unread">
              <div className="notif-msg">New KYC submission for Selamawit Tadesse needs a second look.</div>
              <div className="notif-meta">
                KYC_SUBMITTED · 4 minutes ago
                <span className="notif-go">KYC Reviews</span>
              </div>
            </button>
            <button type="button" className="notif-row unread">
              <div className="notif-msg">Telebirr payout batch 8821 is stalled and needs a manual retry.</div>
              <div className="notif-meta">
                PAYOUT_STALLED · 22 minutes ago
                <span className="notif-go">Payouts</span>
              </div>
            </button>
            <button type="button" className="notif-row">
              <div className="notif-msg">Reconciliation completed with 2 variances.</div>
              <div className="notif-meta">RECON_DONE · 1 hour ago</div>
            </button>
          </div>
        </div>

        <dialog className="ops-native-dialog" open style={{ position: "static", margin: 0, width: "min(460px, 100%)" }}>
          <div className="ops-dlg-head">
            <div>
              <h1 className="ops-dlg-title">Reject this submission?</h1>
              <p className="ops-dlg-sub">The applicant is notified and can resubmit. This is written to the audit trail.</p>
            </div>
            <button type="button" className="icon-btn" aria-label="Close dialog">
              <XCircle size={15} />
            </button>
          </div>
          <form>
            <div className="ops-dlg-body">
              <label className="field">
                <span className="field-l">
                  <span>Reason</span>
                  <em>12/20 min</em>
                </span>
                <textarea className="inp-t" rows={3} defaultValue="The selfie does not match the Fayda photo." />
              </label>
              <label className="chat-internal-toggle" style={{ alignItems: "flex-start", gap: 10 }}>
                <input type="checkbox" defaultChecked />
                <span>
                  <strong style={{ display: "block" }}>Notify the applicant</strong>
                  <span className="hint" style={{ display: "block" }}>Sends a Telegram message with the reason.</span>
                </span>
              </label>
            </div>
            <div className="ops-dlg-foot">
              <button type="button" className="btn btn-ghost">Cancel</button>
              <button type="button" className={toneButtonClass("danger")}>Reject submission</button>
            </div>
          </form>
        </dialog>
      </div>
    </>
  );
}

const PAGES = {
  overview: { active: "overview", title: "Command Center", body: <Overview /> },
  table: { active: "kyc", title: "KYC Reviews", body: <TablePage /> },
  workbench: { active: "disputes", title: "Dispute Mediation", body: <Workbench /> },
  kyc: { active: "kyc", title: "KYC Reviews", body: <KycWorkbench /> },
  overlays: { active: "disputes", title: "Dispute Mediation", body: <Overlays /> },
} as const;

const page = PAGES[variant as keyof typeof PAGES] ?? PAGES.overview;

const body = renderToStaticMarkup(
  <Shell active={page.active} title={page.title}>
    {page.body}
  </Shell>,
);

const html = `<!doctype html>
<html lang="en" data-theme="${theme}" class="${theme === "dark" ? "dark" : ""}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Ops console — ${variant} — ${theme}</title>
<link rel="stylesheet" href="${cssHref}" />
<style>
  /* The console is mounted inside the app shell, which owns the page
     background; the harness supplies the same two declarations. */
  html, body { margin: 0; min-height: 100%; }
  body { background: var(--color-bg); color: var(--color-text); font-family: var(--font-sans); }
  .ops-root { min-height: 100vh; }
</style>
</head>
<body>
${body}
</body>
</html>`;

writeFileSync(outPath, html);
process.stdout.write(`wrote ${outPath} (${variant}, ${theme})\n`);
