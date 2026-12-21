/**
 * Overview.tsx — Unified Dual-Dashboard Operations Command Center.
 * - Executive Command (dashboard-1): Interactive expandable KPI cards (with drill-down
 *   drawers), prioritized Action Center, real date-bucketed payment & payout charts
 *   (zero synthetic fallbacks or hardcoded percentage deltas), escrow breakdown,
 *   queue workload, system health, and recent audit activity.
 * - Operations Console (dashboard-2): Multi-mode workbench synced with
 *   ShadcnLayoutContext (`opsSubTab`: table | kanban | calendar) backed exclusively
 *   by live API records.
 */

import { useMemo, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronDown,
  Command,
  Kanban,
  RefreshCw,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  Table2,
  Wallet,
} from "lucide-react";
import { useOpsUi } from "../opsUiContext";
import { dt, dts, fmt, opsApi, useApi } from "../opsApi";
import type {
  DisputeItem,
  Escrow,
  KycItem,
  OverviewBundle,
  Payment,
  Payout,
  ReconRow,
  RiskFlag,
} from "../opsTypes";
import { ActionCenter, buildActionItems } from "../components/actionCenter";
import type { ActionItem } from "../components/actionCenter";
import { AreaChart, BarChart, ChartLegend, Donut, HBars } from "../components/charts";
import { Empty, ErrorBox, LoadingBox, OpsTable, PageHead, Pill } from "../components/ui";
import { useShadcnLayout } from "../../../components/dashboard/ShadcnLayoutContext";

type TimeRange = "7d" | "30d" | "90d" | "12m";
type KpiId = "escrow" | "disputes" | "payouts" | "compliance";

interface BucketSpec {
  label: string;
  startMs: number;
  endMs: number;
}

function buildBuckets(range: TimeRange, nowMs: number): BucketSpec[] {
  const dayMs = 86_400_000;
  if (range === "7d") {
    const out: BucketSpec[] = [];
    for (let i = 6; i >= 0; i--) {
      const end = nowMs - i * dayMs;
      const start = end - dayMs;
      const d = new Date(end);
      out.push({
        label: d.toLocaleDateString(undefined, { weekday: "short" }),
        startMs: start,
        endMs: end,
      });
    }
    return out;
  }
  if (range === "30d") {
    const out: BucketSpec[] = [];
    const span = 3 * dayMs;
    for (let i = 9; i >= 0; i--) {
      const end = nowMs - i * span;
      const start = end - span;
      const d = new Date(end);
      out.push({
        label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        startMs: start,
        endMs: end,
      });
    }
    return out;
  }
  if (range === "90d") {
    const out: BucketSpec[] = [];
    const week = 7 * dayMs;
    for (let i = 11; i >= 0; i--) {
      const end = nowMs - i * week;
      const start = end - week;
      const d = new Date(end);
      out.push({
        label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        startMs: start,
        endMs: end,
      });
    }
    return out;
  }
  // 12m
  const out: BucketSpec[] = [];
  const base = new Date(nowMs);
  for (let i = 11; i >= 0; i--) {
    const mStart = new Date(base.getFullYear(), base.getMonth() - i, 1);
    const mEnd = new Date(base.getFullYear(), base.getMonth() - i + 1, 1);
    out.push({
      label: mStart.toLocaleDateString(undefined, { month: "short" }),
      startMs: mStart.getTime(),
      endMs: mEnd.getTime(),
    });
  }
  return out;
}

function parseTs(iso?: string): number {
  if (!iso) return Number.NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export default function Overview() {
  const ui = useOpsUi();
  const {
    dashboardVariant,
    setDashboardVariant,
    opsSubTab,
    setOpsSubTab,
    setCommandPaletteOpen,
  } = useShadcnLayout();

  const { data, error, loading, reload } = useApi<OverviewBundle>(opsApi.overview);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [timeRange, setTimeRange] = useState<TimeRange>("30d");
  const [expandedKpi, setExpandedKpi] = useState<KpiId | null>(null);
  const [tableFilter, setTableFilter] = useState<"ALL" | "ESCROW" | "PAYOUT" | "DISPUTE" | "RISK">(
    "ALL",
  );
  const [tableSearch, setTableSearch] = useState("");
  const [mountNowMs] = useState(() => Date.now());
  const referenceNowMs = useMemo(() => {
    const checked = data?.health.checkedAt ? parseTs(data.health.checkedAt) : Number.NaN;
    return Number.isFinite(checked) ? checked : mountNowMs;
  }, [data, mountNowMs]);

  const actionItems = useMemo(() => {
    if (!data) return [];
    return buildActionItems({
      disputes: data.queues.disputes,
      riskFlags: data.riskFlags,
      health: data.health,
      ledgerRestricted: Boolean(
        data.ledgerRestricted ||
          data.restricted?.ledgerIntegrity ||
          (!ui.can("monitoring") && !ui.can("ledger")),
      ),
      canMonitor: ui.can("monitoring"),
      recon: data.recon,
      reconSummary: data.reconSummary,
      payouts: data.queues.payouts,
      kyc: data.queues.kyc,
      reports: data.queues.reports,
    });
  }, [data, ui]);

  const seriesData = useMemo(() => {
    if (!data) return null;
    const buckets = buildBuckets(timeRange, referenceNowMs);
    const windowStart = buckets[0]?.startMs ?? 0;

    const paymentBuckets = buckets.map(() => 0);
    let successCount = 0;
    let totalSuccessMinor = 0;

    (data.payments as Payment[]).forEach((p) => {
      if (p.status !== "SUCCESS") return;
      const ts = parseTs(p.created);
      if (!Number.isFinite(ts) || ts < windowStart) return;
      const idx = buckets.findIndex((b) => ts >= b.startMs && ts <= b.endMs);
      if (idx >= 0) {
        paymentBuckets[idx] += p.amount;
        successCount += 1;
        totalSuccessMinor += p.amount;
      }
    });

    const payoutSettledBuckets = buckets.map(() => 0);
    const payoutFailedBuckets = buckets.map(() => 0);
    let payoutSettledMinor = 0;
    let payoutPendingMinor = 0;

    (data.queues.payouts as Payout[]).forEach((po) => {
      const ts = parseTs(po.created);
      if (po.status === "PENDING" || po.status === "PROCESSING") {
        payoutPendingMinor += po.net;
      }
      if (!Number.isFinite(ts) || ts < windowStart) return;
      const idx = buckets.findIndex((b) => ts >= b.startMs && ts <= b.endMs);
      if (idx < 0) return;
      if (po.status === "CONFIRMED") {
        payoutSettledBuckets[idx] += po.net;
        payoutSettledMinor += po.net;
      } else if (po.status === "FAILED" || po.status === "REVERSED") {
        payoutFailedBuckets[idx] += po.net;
      }
    });

    const hasVolume = paymentBuckets.some((v) => v > 0);
    const hasPayoutSeries =
      payoutSettledBuckets.some((v) => v > 0) || payoutFailedBuckets.some((v) => v > 0);

    return {
      labels: buckets.map((b) => b.label),
      paymentValues: paymentBuckets,
      hasVolume,
      successCount,
      totalSuccessMinor,
      collectedFeesMinor: data.collectedFeesMinor,
      disbursementFeesMinor: data.disbursementFeesMinor,
      payoutSettledBuckets,
      payoutFailedBuckets,
      hasPayoutSeries,
      payoutSettledMinor,
      payoutPendingMinor,
    };
  }, [data, timeRange, referenceNowMs]);

  const escrowSegments = useMemo(() => {
    if (!data) return [];
    const groups = {
      held: 0,
      submitted: 0,
      disputed: 0,
      adminHold: 0,
      released: 0,
    };
    (data.escrows as Escrow[]).forEach((e) => {
      if (e.held) {
        groups.adminHold += e.amt;
      } else if (e.state === "DISPUTED") {
        groups.disputed += e.amt;
      } else if (e.state === "SUBMITTED_FOR_REVIEW") {
        groups.submitted += e.amt;
      } else if (e.state === "RELEASED" || e.state === "ACCEPTED") {
        groups.released += e.amt;
      } else {
        groups.held += e.amt;
      }
    });
    return [
      { label: "Active Custody", value: groups.held, color: "var(--ops-green)" },
      { label: "In Review", value: groups.submitted, color: "var(--ops-sky)" },
      { label: "Disputed", value: groups.disputed, color: "var(--ops-red)" },
      { label: "Admin Hold", value: groups.adminHold, color: "var(--ops-amber)" },
      { label: "Released", value: groups.released, color: "var(--ops-text-3)" },
    ].filter((s) => s.value > 0);
  }, [data]);

  const unifiedRows = useMemo(() => {
    if (!data) return [];
    const rows: Array<{
      id: string;
      kind: "ESCROW" | "PAYOUT" | "DISPUTE" | "RISK";
      title: string;
      party: string;
      status: string;
      amountMinor: number | null;
      when: string;
      page: "escrow" | "payouts" | "dispute-queue" | "risk";
    }> = [];

    (data.escrows as Escrow[]).forEach((e) => {
      rows.push({
        id: e.id,
        kind: "ESCROW",
        title: e.title,
        party: `${e.job} · ${e.fl}`,
        status: e.held ? "ADMIN_HOLD" : e.state,
        amountMinor: e.amt,
        when: e.created,
        page: "escrow",
      });
    });
    (data.queues.payouts as Payout[]).forEach((p) => {
      rows.push({
        id: p.id,
        kind: "PAYOUT",
        title: `${p.provider} · ${p.acct}`,
        party: p.user.displayName,
        status: p.status,
        amountMinor: p.net,
        when: p.created ?? "",
        page: "payouts",
      });
    });
    (data.queues.disputes as DisputeItem[]).forEach((d) => {
      rows.push({
        id: d.id,
        kind: "DISPUTE",
        title: d.job,
        party: d.ms,
        status: d.stage,
        amountMinor: d.amt,
        when: d.sla?.resolution.dueAt ?? "",
        page: "dispute-queue",
      });
    });
    (data.riskFlags as RiskFlag[]).forEach((f) => {
      rows.push({
        id: f.id,
        kind: "RISK",
        title: f.type.replace(/_/g, " "),
        party: f.user.email,
        status: f.status,
        amountMinor: f.user.walletMinor,
        when: f.created,
        page: "risk",
      });
    });

    const q = tableSearch.trim().toLowerCase();
    return rows.filter((r) => {
      if (tableFilter !== "ALL" && r.kind !== tableFilter) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.party.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });
  }, [data, tableFilter, tableSearch]);

  const kanbanCols = useMemo(() => {
    if (!data) return [];
    const triage: Array<{ id: string; tag: string; title: string; meta: string; status: string; page: Parameters<typeof ui.navigate>[0] }> = [];
    const active: typeof triage = [];
    const escalated: typeof triage = [];
    const cleared: typeof triage = [];

    (data.queues.kyc as KycItem[]).forEach((k) => {
      const card = {
        id: k.id,
        tag: "KYC",
        title: k.name || k.email,
        meta: `${k.tier} · ${k.doc}`,
        status: k.status,
        page: "kyc" as const,
      };
      if (k.status === "VERIFIED") cleared.push(card);
      else if (k.flag || k.dup || k.pep) escalated.push(card);
      else triage.push(card);
    });

    (data.queues.disputes as DisputeItem[]).forEach((d) => {
      const slaText =
        d.slaH < 0
          ? `${Math.round(Math.abs(d.slaH))}h overdue`
          : Number.isFinite(d.slaH)
            ? `${Math.round(d.slaH)}h SLA`
            : "No SLA";
      const card = {
        id: d.id,
        tag: "Dispute",
        title: d.job,
        meta: `${fmt(d.amt)} · ${slaText}`,
        status: d.stage,
        page: "dispute-queue" as const,
      };
      if (d.stage === "RESOLVED") cleared.push(card);
      else if (d.slaH < 0 || d.stage === "STAGE_4_ARBITRATION") escalated.push(card);
      else active.push(card);
    });

    (data.queues.payouts as Payout[]).forEach((p) => {
      const card = {
        id: p.id,
        tag: "Payout",
        title: p.user.displayName,
        meta: `${p.provider} · ${fmt(p.net)}`,
        status: p.status,
        page: "payouts" as const,
      };
      if (p.status === "CONFIRMED") cleared.push(card);
      else if (p.status === "FAILED" || p.status === "REVERSED") escalated.push(card);
      else if (p.status === "PROCESSING") active.push(card);
      else triage.push(card);
    });

    return [
      { id: "triage", label: "Needs Review", items: triage },
      { id: "active", label: "In Progress", items: active },
      { id: "escalated", label: "Escalated / Exception", items: escalated },
      { id: "cleared", label: "Cleared / Settled", items: cleared },
    ];
  }, [data, ui]);

  const scheduleItems = useMemo(() => {
    if (!data) return [];
    const events: Array<{
      id: string;
      when: string;
      sortMs: number;
      kind: string;
      title: string;
      detail: string;
      status: string;
      page: Parameters<typeof ui.navigate>[0];
    }> = [];

    (data.queues.disputes as DisputeItem[]).forEach((d) => {
      const dueIso = d.sla?.resolution.dueAt;
      const ms = dueIso
        ? parseTs(dueIso)
        : Number.isFinite(d.slaH)
          ? referenceNowMs + d.slaH * 3_600_000
          : Number.POSITIVE_INFINITY;
      const fallbackWhen =
        d.slaH < 0
          ? `${Math.round(Math.abs(d.slaH))}h overdue`
          : Number.isFinite(d.slaH)
            ? `In ${Math.round(d.slaH)}h`
            : "No SLA deadline";
      events.push({
        id: d.id,
        when: dueIso ? dt(dueIso) : fallbackWhen,
        sortMs: Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER,
        kind: "Dispute SLA",
        title: d.job,
        detail: `${d.ms} · ${fmt(d.amt)}`,
        status: d.slaH < 0 ? "SLA_BREACHED" : d.stage,
        page: "dispute-queue",
      });
    });

    (data.queues.payouts as Payout[])
      .filter((p) => p.status === "PENDING" || p.status === "PROCESSING")
      .forEach((p) => {
        const ms = parseTs(p.created);
        events.push({
          id: p.id,
          when: p.created ? dt(p.created) : "Queued",
          sortMs: Number.isFinite(ms) ? ms : 0,
          kind: "Payout Window",
          title: `${p.user.displayName} (${p.provider})`,
          detail: `${fmt(p.net)} · ${p.acct}`,
          status: p.status,
          page: "payouts",
        });
      });

    (data.riskFlags as RiskFlag[])
      .filter((f) => f.status === "OPEN" || f.status === "REVIEWING")
      .forEach((f) => {
        const ms = parseTs(f.created);
        events.push({
          id: f.id,
          when: dt(f.created),
          sortMs: Number.isFinite(ms) ? ms : 0,
          kind: "Compliance Review",
          title: f.type.replace(/_/g, " "),
          detail: f.user.email,
          status: f.status,
          page: "risk",
        });
      });

    return events.sort((a, b) => a.sortMs - b.sortMs);
  }, [data, referenceNowMs, ui]);

  if (loading && !data) return <LoadingBox />;
  if (error) return <ErrorBox error={error} reload={reload} />;
  if (!data || !seriesData) {
    return (
      <Empty
        title="No overview data is available"
        description="Refresh the command center to request the latest operational snapshot."
        action={<button type="button" className="btn btn-outline" onClick={reload}>Refresh</button>}
      />
    );
  }

  const m = data.metrics;
  const openRiskCount = data.riskFlags.filter(
    (f) => f.status === "OPEN" || f.status === "REVIEWING",
  ).length;
  const heldEscrowsCount = data.escrows.filter((e) => e.state !== "RELEASED" && e.state !== "REFUNDED").length;
  const adminHoldCount = data.escrows.filter((e) => e.held).length;
  const breachedDisputesCount = data.queues.disputes.filter((d) => d.slaH < 0).length;
  const failedPayoutsCount = data.queues.payouts.filter((p) => p.status === "FAILED").length;
  const canEscrow = ui.can("escrow") && !data.restricted?.escrow;
  const canDisputes = ui.can("dispute-queue") && !data.restricted?.disputes;
  const canPayouts = ui.can("payouts") && !data.restricted?.payouts;
  const canCompliance =
    ui.can("kyc") || ui.can("risk") || ui.can("support") || ui.can("receipts");
  const canMonitoring = ui.can("monitoring");
  const canLedger = ui.can("ledger");
  const isLedgerRestricted = Boolean(
    data.ledgerRestricted || data.restricted?.ledgerIntegrity || (!canMonitoring && !canLedger),
  );
  const canAudit = ui.can("audit") && !data.restricted?.audit;

  const complianceTotal =
    (ui.can("kyc") ? m.pendingIdentity : 0) +
    (ui.can("support") ? m.openSupportTickets : 0) +
    (ui.can("risk") ? openRiskCount : 0) +
    (ui.can("receipts") ? m.pendingTopUps : 0);
  const reconExceptions = data.reconSummary
    ? data.reconSummary.exceptionCount
    : (data.recon as ReconRow[]).filter(
        (r) => r.isException ?? r.rec === "MISMATCH",
      ).length;

  const handleActionOpen = (item: ActionItem) => {
    ui.navigate(item.page, item.refId);
  };

  const healthEntries = Object.entries(data.health.checks);

  const toggleKpi = (id: KpiId) => {
    setExpandedKpi((cur) => (cur === id ? null : id));
  };

  const onDashboardTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const views = ["dashboard-1", "dashboard-2"] as const;
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % views.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + views.length) % views.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = views.length - 1;
    else return;
    event.preventDefault();
    const view = views[next];
    setDashboardVariant(view);
    document.getElementById(`overview-tab-${view}`)?.focus();
  };

  const onConsoleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const views = ["table", "kanban", "calendar"] as const;
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % views.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + views.length) % views.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = views.length - 1;
    else return;
    event.preventDefault();
    const view = views[next];
    setOpsSubTab(view);
    document.getElementById(`overview-tab-${view}`)?.focus();
  };

  return (
    <div className="fade">
      <PageHead
        title="Operations Command Center"
        sub="Live supervision across escrow custody, payouts, disputes, KYC, AML & infrastructure health"
      />

      {/* Unified Sub-navigation Toolbar matching Client & Freelancer Workspace */}
      <div className="sh-subnav-bar" style={{ marginBottom: 16 }}>
        <div className="sh-subnav-left">
          <div className="sh-segmented" role="tablist" aria-label="Operations dashboard view">
            <button
              type="button"
              role="tab"
              id="overview-tab-dashboard-1"
              aria-controls="overview-panel-dashboard-1"
              aria-selected={dashboardVariant === "dashboard-1"}
              tabIndex={dashboardVariant === "dashboard-1" ? 0 : -1}
              className={`sh-seg-btn ${dashboardVariant === "dashboard-1" ? "active" : ""}`}
              onClick={() => setDashboardVariant("dashboard-1")}
              onKeyDown={(event) => onDashboardTabKeyDown(event, 0)}
            >
              Executive Command
            </button>
            <button
              type="button"
              role="tab"
              id="overview-tab-dashboard-2"
              aria-controls="overview-panel-dashboard-2"
              aria-selected={dashboardVariant === "dashboard-2"}
              tabIndex={dashboardVariant === "dashboard-2" ? 0 : -1}
              className={`sh-seg-btn ${dashboardVariant === "dashboard-2" ? "active" : ""}`}
              onClick={() => setDashboardVariant("dashboard-2")}
              onKeyDown={(event) => onDashboardTabKeyDown(event, 1)}
            >
              Operations Console
            </button>
          </div>

          {dashboardVariant === "dashboard-2" && (
            <div className="sh-segmented" role="tablist" aria-label="Console view mode">
              <button
                type="button"
                role="tab"
                id="overview-tab-table"
                aria-controls="overview-panel-table"
                aria-selected={opsSubTab === "table"}
                tabIndex={opsSubTab === "table" ? 0 : -1}
                className={`sh-seg-btn ${opsSubTab === "table" ? "active" : ""}`}
                onClick={() => setOpsSubTab("table")}
                onKeyDown={(event) => onConsoleTabKeyDown(event, 0)}
              >
                <Table2 size={13} /> Ledger
              </button>
              <button
                type="button"
                role="tab"
                id="overview-tab-kanban"
                aria-controls="overview-panel-kanban"
                aria-selected={opsSubTab === "kanban"}
                tabIndex={opsSubTab === "kanban" ? 0 : -1}
                className={`sh-seg-btn ${opsSubTab === "kanban" ? "active" : ""}`}
                onClick={() => setOpsSubTab("kanban")}
                onKeyDown={(event) => onConsoleTabKeyDown(event, 1)}
              >
                <Kanban size={13} /> Workboard
              </button>
              <button
                type="button"
                role="tab"
                id="overview-tab-calendar"
                aria-controls="overview-panel-calendar"
                aria-selected={opsSubTab === "calendar"}
                tabIndex={opsSubTab === "calendar" ? 0 : -1}
                className={`sh-seg-btn ${opsSubTab === "calendar" ? "active" : ""}`}
                onClick={() => setOpsSubTab("calendar")}
                onKeyDown={(event) => onConsoleTabKeyDown(event, 2)}
              >
                <Calendar size={13} /> SLA Schedule
              </button>
            </div>
          )}
        </div>

        <div className="sh-subnav-right">
          {dashboardVariant === "dashboard-1" && (
            <div className="sh-segmented" role="group" aria-label="Chart date range">
              {(["7d", "30d", "90d", "12m"] as TimeRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`sh-seg-btn ${timeRange === r ? "active" : ""}`}
                  aria-pressed={timeRange === r}
                  onClick={() => setTimeRange(r)}
                >
                  {r.toUpperCase()}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="sh-btn sh-btn-outline"
            onClick={() => setCommandPaletteOpen(true)}
            title="Open Command Palette (Ctrl/⌘K)"
          >
            <Command size={13} /> Jump <kbd className="kbd">⌘K</kbd>
          </button>
          <button
            type="button"
            className="sh-btn sh-btn-outline"
            onClick={reload}
            title="Refresh overview metrics"
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div
        role="tabpanel"
        id={`overview-panel-${dashboardVariant}`}
        aria-labelledby={`overview-tab-${dashboardVariant}`}
      >
      {dashboardVariant === "dashboard-1" ? (
        <>
          {/* Expandable KPI Trend Cards (flat hairline + bare Lucide icons + drill-down drawers) */}
          <div className="sh-kpi-grid" style={{ marginBottom: 16 }}>
            <div className={`sh-kpi-card ${expandedKpi === "escrow" ? "expanded" : ""}`}>
              <button
                type="button"
                aria-expanded={expandedKpi === "escrow"}
                className="sh-kpi-trigger"
                onClick={() => toggleKpi("escrow")}
              >
                <div className="sh-kpi-top">
                  <span className="sh-kpi-label">Funds in Escrow</span>
                  <Shield size={15} />
                </div>
                <div className="sh-kpi-value mono">
                  {canEscrow ? fmt(m.fundsInEscrowMinor) : "Restricted"}
                </div>
                <div className="sh-kpi-foot">
                  <span className="sh-trend-delta neutral">
                    {canEscrow
                      ? `${heldEscrowsCount} active · ${adminHoldCount} admin hold`
                      : "Requires escrow.view"}
                  </span>
                  <ChevronDown size={14} className="sh-kpi-chev" />
                </div>
              </button>
              {expandedKpi === "escrow" && (
                <div className="sh-kpi-drawer">
                  {canEscrow ? (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>Active contracts</span>
                        <span className="mono">{ui.can("contracts") ? m.activeContracts : "Restricted"}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>Recon exceptions</span>
                        <span className="mono">
                          {ui.can("reconciliation") ? reconExceptions : "Restricted"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-tone-info btn-xs"
                        style={{ marginTop: 4 }}
                        onClick={() => ui.navigate("escrow")}
                      >
                        Open Escrow Oversight <ArrowRight size={12} />
                      </button>
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--ops-text-2)" }}>
                      Escrow custody metrics are restricted for your role.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className={`sh-kpi-card ${expandedKpi === "disputes" ? "expanded" : ""}`}>
              <button
                type="button"
                aria-expanded={expandedKpi === "disputes"}
                className="sh-kpi-trigger"
                onClick={() => toggleKpi("disputes")}
              >
                <div className="sh-kpi-top">
                  <span className="sh-kpi-label">Open Disputes</span>
                  <Scale size={15} />
                </div>
                <div className="sh-kpi-value mono">
                  {canDisputes ? m.openDisputes : "Restricted"}
                </div>
                <div className="sh-kpi-foot">
                  <span
                    className={`sh-trend-delta ${
                      canDisputes && breachedDisputesCount > 0 ? "negative" : "neutral"
                    }`}
                  >
                    {!canDisputes
                      ? "Requires disputes.view"
                      : breachedDisputesCount > 0
                        ? `${breachedDisputesCount} SLA breached`
                        : m.openDisputes > 0
                          ? "Within SLA window"
                          : "Queue clear"}
                  </span>
                  <ChevronDown size={14} className="sh-kpi-chev" />
                </div>
              </button>
              {expandedKpi === "disputes" && (
                <div className="sh-kpi-drawer">
                  {canDisputes ? (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>In arbitration</span>
                        <span className="mono">
                          {
                            data.queues.disputes.filter(
                              (d) => d.stage === "STAGE_4_ARBITRATION",
                            ).length
                          }
                        </span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>Due within 24h</span>
                        <span className="mono">
                          {
                            data.queues.disputes.filter(
                              (d) => d.slaH >= 0 && d.slaH < 24,
                            ).length
                          }
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-tone-info btn-xs"
                        style={{ marginTop: 4 }}
                        onClick={() => ui.navigate("dispute-queue")}
                      >
                        Open Dispute Mediation <ArrowRight size={12} />
                      </button>
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--ops-text-2)" }}>
                      Dispute metrics are restricted for your role.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className={`sh-kpi-card ${expandedKpi === "payouts" ? "expanded" : ""}`}>
              <button
                type="button"
                aria-expanded={expandedKpi === "payouts"}
                className="sh-kpi-trigger"
                onClick={() => toggleKpi("payouts")}
              >
                <div className="sh-kpi-top">
                  <span className="sh-kpi-label">Pending Payouts</span>
                  <Wallet size={15} />
                </div>
                <div className="sh-kpi-value mono">
                  {canPayouts ? m.pendingPayouts : "Restricted"}
                </div>
                <div className="sh-kpi-foot">
                  <span
                    className={`sh-trend-delta ${
                      canPayouts && failedPayoutsCount > 0 ? "negative" : "neutral"
                    }`}
                  >
                    {!canPayouts
                      ? "Requires payouts.view"
                      : failedPayoutsCount > 0
                        ? `${failedPayoutsCount} failed rail`
                        : fmt(seriesData.payoutPendingMinor)}
                  </span>
                  <ChevronDown size={14} className="sh-kpi-chev" />
                </div>
              </button>
              {expandedKpi === "payouts" && (
                <div className="sh-kpi-drawer">
                  {canPayouts ? (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>Queued net volume</span>
                        <span className="mono">{fmt(seriesData.payoutPendingMinor)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <span style={{ color: "var(--ops-text-2)" }}>Pending wallet topups</span>
                        <span className="mono">{ui.can("receipts") ? m.pendingTopUps : "Restricted"}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-tone-info btn-xs"
                        style={{ marginTop: 4 }}
                        onClick={() => ui.navigate("payouts")}
                      >
                        Open Payouts Workbench <ArrowRight size={12} />
                      </button>
                    </>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--ops-text-2)" }}>
                      Payout metrics are restricted for your role.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className={`sh-kpi-card ${expandedKpi === "compliance" ? "expanded" : ""}`}>
              <button
                type="button"
                aria-expanded={expandedKpi === "compliance"}
                className="sh-kpi-trigger"
                onClick={() => toggleKpi("compliance")}
              >
                <div className="sh-kpi-top">
                  <span className="sh-kpi-label">Compliance Queues</span>
                  <ShieldAlert size={15} />
                </div>
                <div className="sh-kpi-value mono">
                  {canCompliance ? complianceTotal : "Restricted"}
                </div>
                <div className="sh-kpi-foot">
                  <span
                    className={`sh-trend-delta ${
                      canCompliance && openRiskCount > 0 ? "negative" : "neutral"
                    }`}
                  >
                    {canCompliance
                      ? `${ui.can("kyc") ? m.pendingIdentity : "—"} KYC · ${ui.can("risk") ? openRiskCount : "—"} AML · ${ui.can("support") ? m.openSupportTickets : "—"} Help`
                      : "Restricted"}
                  </span>
                  <ChevronDown size={14} className="sh-kpi-chev" />
                </div>
              </button>
              {expandedKpi === "compliance" && (
                <div className="sh-kpi-drawer">
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                    <span style={{ color: "var(--ops-text-2)" }}>KYC review queue</span>
                    <span className="mono">{ui.can("kyc") ? m.pendingIdentity : "Restricted"}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                    <span style={{ color: "var(--ops-text-2)" }}>Profile reports</span>
                    <span className="mono">{ui.can("reports-queue") ? data.queues.reports.length : "Restricted"}</span>
                  </div>
                  {ui.can("kyc") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-xs"
                      style={{ marginTop: 4 }}
                      onClick={() => ui.navigate("kyc")}
                    >
                      Open KYC Verification <ArrowRight size={12} />
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Prioritized Action Center */}
          <ActionCenter
            items={actionItems}
            done={done}
            onToggle={(key) => setDone((d) => ({ ...d, [key]: !d[key] }))}
            onOpen={handleActionOpen}
          />

          {/* Real Date-Bucketed Cashflow & Payout Charts */}
          <div className="sh-charts-split" style={{ marginBottom: 16 }}>
            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">
                    Inbound Escrow Funding ({timeRange.toUpperCase()})
                  </h2>
                  <p className="sh-card-desc">
                    Settled payment transactions grouped across real calendar buckets
                  </p>
                </div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  {fmt(seriesData.totalSuccessMinor)}
                </div>
              </div>
              {seriesData.hasVolume ? (
                <>
                  <AreaChart
                    labels={seriesData.labels}
                    values={seriesData.paymentValues}
                    color="var(--ops-green)"
                    unit="ETB"
                  />
                  <div className="sh-chart-summary-bar">
                    <span>
                      <strong>{seriesData.successCount}</strong> successful transactions
                    </span>
                    {seriesData.collectedFeesMinor !== undefined ? (
                      <span>
                        Platform fees (4000):{" "}
                        <strong className="mono">{fmt(seriesData.collectedFeesMinor)}</strong>
                        {seriesData.disbursementFeesMinor !== undefined ? (
                          <>
                            {" · "}Disbursement fees (4010):{" "}
                            <strong className="mono">{fmt(seriesData.disbursementFeesMinor)}</strong>
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <span>
                        Platform fees (4000): <strong>Restricted</strong>
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="sh-chart-empty">
                  <strong>No settled payments in this {timeRange.toUpperCase()} window</strong>
                  <span>Try extending the horizon or inspect Payments &amp; Receipts.</span>
                </div>
              )}
            </section>

            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">
                    Payout Disbursements ({timeRange.toUpperCase()})
                  </h2>
                  <p className="sh-card-desc">Settled vs failed/reversed disbursements</p>
                </div>
                <ChartLegend
                  series={[
                    { name: "Confirmed", color: "var(--ops-blue)" },
                    { name: "Failed", color: "var(--ops-red)" },
                  ]}
                />
              </div>
              {seriesData.hasPayoutSeries ? (
                <BarChart
                  labels={seriesData.labels}
                  series={[
                    { name: "Confirmed", values: seriesData.payoutSettledBuckets, color: "var(--ops-blue)" },
                    { name: "Failed", values: seriesData.payoutFailedBuckets, color: "var(--ops-red)" },
                  ]}
                />
              ) : (
                <div className="sh-chart-empty">
                  <strong>No payout executions in this window</strong>
                  <span>{m.pendingPayouts} payouts currently awaiting processing.</span>
                </div>
              )}
            </section>
          </div>

          {/* Escrow Breakdown & Live Queue Workload */}
          <div className="grid g2" style={{ marginBottom: 16 }}>
            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">Escrow Custody Allocation</h2>
                  <p className="sh-card-desc">Milestone funds across active lifecycle states</p>
                </div>
                {canEscrow ? (
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-xs"
                    onClick={() => ui.navigate("escrow")}
                  >
                    Inspect <ArrowRight size={12} />
                  </button>
                ) : null}
              </div>
              {!canEscrow ? (
                <div className="sh-chart-empty">
                  <strong>Restricted</strong>
                  <span>Requires escrow.view permission.</span>
                </div>
              ) : escrowSegments.length > 0 ? (
                <Donut centerSub="Milestones" segs={escrowSegments} />
              ) : (
                <div className="sh-chart-empty">
                  <strong>No milestone escrows loaded</strong>
                  <span>Open Escrow Oversight to inspect historical milestones.</span>
                </div>
              )}
            </section>

            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">Live Queue Workload</h2>
                  <p className="sh-card-desc">Open cases &amp; reconciliation variances by desk</p>
                </div>
                <span className="mono" style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
                  {m.totalUsers.toLocaleString()} users
                </span>
              </div>
              <HBars
                rows={[
                  { label: "Pending KYC", value: m.pendingIdentity, color: "var(--ops-sky)" },
                  { label: "Open Disputes", value: m.openDisputes, color: "var(--ops-red)" },
                  { label: "Pending Payouts", value: m.pendingPayouts, color: "var(--ops-green)" },
                  { label: "Open AML Flags", value: openRiskCount, color: "var(--ops-amber)" },
                  { label: "Recon Exceptions", value: reconExceptions, color: "var(--ops-violet)" },
                  { label: "Support Tickets", value: m.openSupportTickets, color: "var(--ops-blue)" },
                ]}
              />
            </section>
          </div>

          {/* System Health & Recent Audit Feed */}
          <div className="grid g2">
            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">Infrastructure &amp; Ledger Integrity</h2>
                  <p className="sh-card-desc">Checked {dts(data.health.checkedAt)}</p>
                </div>
                {canMonitoring ? (
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-xs"
                    onClick={() => ui.navigate("monitoring")}
                  >
                    Monitoring <ArrowRight size={12} />
                  </button>
                ) : canLedger ? (
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-xs"
                    onClick={() => ui.navigate("ledger")}
                  >
                    Ledger <ArrowRight size={12} />
                  </button>
                ) : null}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {healthEntries.length > 0 ? (
                  healthEntries.map(([name, chk]) => (
                    <div
                      key={name}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        border: "1px solid var(--ops-border-soft)",
                        borderRadius: "var(--sh-radius)",
                        fontSize: 12.5,
                      }}
                    >
                      <div>
                        <strong style={{ textTransform: "capitalize" }}>
                          {name.replace(/_/g, " ")}
                        </strong>
                        <div style={{ fontSize: 11.5, color: "var(--ops-text-3)" }}>{chk.d}</div>
                      </div>
                      <Pill s={chk.ok ? "CONFIRMED" : "FAILED"} />
                    </div>
                  ))
                ) : (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "8px 10px",
                      border: "1px solid var(--ops-border-soft)",
                      borderRadius: "var(--sh-radius)",
                      fontSize: 12.5,
                    }}
                  >
                    <div>
                      <strong>Infrastructure Checks</strong>
                      <div style={{ fontSize: 11.5, color: "var(--ops-text-3)" }}>
                        Requires monitoring.view
                      </div>
                    </div>
                    <Pill s="RESTRICTED" />
                  </div>
                )}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 10px",
                    border: "1px solid var(--ops-border-soft)",
                    borderRadius: "var(--sh-radius)",
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <strong>Double-Entry Trial Balance</strong>
                    <div className="mono" style={{ fontSize: 11.5, color: "var(--ops-text-3)" }}>
                      {isLedgerRestricted
                        ? "Restricted — requires ledger.view or monitoring.view"
                        : `DR ${fmt(data.health.ledger.dr)} / CR ${fmt(data.health.ledger.cr)}`}
                    </div>
                  </div>
                  <Pill
                    s={
                      isLedgerRestricted
                        ? "RESTRICTED"
                        : data.health.ledger.bal
                          ? "MATCHED"
                          : "DISCREPANCY"
                    }
                  />
                </div>
              </div>
            </section>

            <section className="sh-card">
              <div className="sh-card-header">
                <div>
                  <h2 className="sh-card-title">Recent Audit Activity</h2>
                  <p className="sh-card-desc">Latest administrative &amp; automated ledger events</p>
                </div>
                {canAudit ? (
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-xs"
                    onClick={() => ui.navigate("audit")}
                  >
                    Audit Log <ArrowRight size={12} />
                  </button>
                ) : null}
              </div>
              {!canAudit ? (
                <div className="sh-chart-empty">
                  <strong>Restricted</strong>
                  <span>Requires audit.view permission.</span>
                </div>
              ) : data.activity.length === 0 ? (
                <div className="sh-chart-empty">
                  <strong>No recent audit activity returned</strong>
                  <span>Inspect the full audit trail in Audit Logs.</span>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.activity.slice(0, 6).map((ev, idx) => (
                    <div
                      key={`${ev.t}-${idx}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10,
                        padding: "8px 10px",
                        border: "1px solid var(--ops-border-soft)",
                        borderRadius: "var(--sh-radius)",
                        fontSize: 12.5,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>{ev.a}</div>
                        <div style={{ fontSize: 11.5, color: "var(--ops-text-2)" }}>{ev.e}</div>
                      </div>
                      <span className="mono" style={{ fontSize: 11.5, color: "var(--ops-text-3)", whiteSpace: "nowrap" }}>
                        {dts(ev.t)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : (
      <div
        role="tabpanel"
        id={`overview-panel-${opsSubTab}`}
        aria-labelledby={`overview-tab-${opsSubTab}`}
      >
      {opsSubTab === "table" ? (
        <section className="sh-card">
          <div className="sh-card-header">
            <div>
              <h2 className="sh-card-title">Cross-Queue Operations Ledger</h2>
              <p className="sh-card-desc">
                Click any row to open its dedicated workbench focused on that record
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div className="f-search" style={{ minWidth: 220 }}>
                <Search size={14} />
                <input
                  aria-label="Filter operational records"
                  placeholder="Filter ID, party, title or status…"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                />
              </div>
              <div className="sh-segmented" role="group" aria-label="Filter record type">
                {(["ALL", "ESCROW", "PAYOUT", "DISPUTE", "RISK"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`sh-seg-btn ${tableFilter === k ? "active" : ""}`}
                    aria-pressed={tableFilter === k}
                    onClick={() => setTableFilter(k)}
                  >
                    {k === "ALL" ? "All" : k.charAt(0) + k.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <OpsTable
            bare
            heads={["Queue", "ID", "Record / Subject", "Counterparty", "Amount", "Status", "Recorded", ""]}
          >
            {unifiedRows.length === 0 ? (
              <tr>
                <td colSpan={8}>
                  <Empty
                    title="No operational records match"
                    description="Clear the search or choose another record type to see the current overview snapshot."
                  />
                </td>
              </tr>
            ) : (
              unifiedRows.slice(0, 40).map((r) => (
                <tr key={`${r.kind}-${r.id}`}>
                  <td style={{ fontWeight: 700 }}>{r.kind}</td>
                  <td className="mono">{r.id}</td>
                  <td className="cell-main cell-wrap">{r.title}</td>
                  <td className="cell-wrap">{r.party}</td>
                  <td className="amount">
                    {r.amountMinor !== null ? fmt(r.amountMinor) : "—"}
                  </td>
                  <td>
                    <Pill s={r.status} />
                  </td>
                  <td className="mono" style={{ fontSize: 12 }}>
                    {r.when ? dts(r.when) : "—"}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Open ${r.kind.toLowerCase()} ${r.id}`}
                      onClick={() => ui.navigate(r.page, r.id)}
                    >
                      Open <ArrowRight size={12} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </OpsTable>
        </section>
      ) : opsSubTab === "kanban" ? (
        <div className="ops-overview-kanban-grid">
          {kanbanCols.map((col) => (
            <section key={col.id} className="sh-card" style={{ padding: 14 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingBottom: 8,
                  borderBottom: "1px solid var(--ops-border-soft)",
                }}
              >
                <strong style={{ fontSize: 13 }}>{col.label}</strong>
                <span className="mono" style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
                  {col.items.length}
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {col.items.length === 0 ? (
                  <Empty
                    title="No items in this column"
                    description="Records move here as their workflow state changes."
                  />
                ) : (
                  col.items.slice(0, 12).map((item) => (
                    <button
                      key={`${item.tag}-${item.id}`}
                      type="button"
                      onClick={() => ui.navigate(item.page, item.id)}
                      style={{
                        textAlign: "left",
                        padding: "10px 12px",
                        border: "1px solid var(--ops-border-soft)",
                        borderRadius: "var(--sh-radius)",
                        background: "var(--ops-kv)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span
                          className="mono"
                          style={{ fontSize: 11, fontWeight: 700, color: "var(--ops-text-3)" }}
                        >
                          {item.tag} · {item.id}
                        </span>
                        <Pill s={item.status} />
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ops-text)" }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--ops-text-2)" }}>{item.meta}</div>
                    </button>
                  ))
                )}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <section className="sh-card">
          <div className="sh-card-header">
            <div>
              <h2 className="sh-card-title">Compliance &amp; Dispute SLA Schedule</h2>
              <p className="sh-card-desc">
                Ordered chronologically from live Dispute SLA deadlines, Payout queues, and AML flags
              </p>
            </div>
            <AlertTriangle size={16} />
          </div>
          {scheduleItems.length === 0 ? (
            <div className="sh-chart-empty">
              <strong>No pending SLA deadlines</strong>
              <span>All live dispute, payout, and compliance queues are up to date.</span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {scheduleItems.map((ev) => (
                <button
                  key={`${ev.kind}-${ev.id}`}
                  type="button"
                  onClick={() => ui.navigate(ev.page, ev.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "10px 14px",
                    border: "1px solid var(--ops-border-soft)",
                    borderRadius: "var(--sh-radius)",
                    background: "var(--ops-panel)",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--ops-text-3)" }}>
                      {ev.kind} · {ev.when}
                    </span>
                    <strong style={{ fontSize: 13.5, color: "var(--ops-text)" }}>{ev.title}</strong>
                    <span style={{ fontSize: 12, color: "var(--ops-text-2)" }}>{ev.detail}</span>
                  </div>
                  <Pill s={ev.status} />
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      </div>
      )}
      </div>
    </div>
  );
}
