/**
 * Reports.tsx — Honest, Live-Data Financial & Marketplace Analytics Workbench.
 * Powered exclusively by `opsApi.reports()` and `opsApi.overview()`:
 * - Real monthly settled volume & rail breakdown (Telebirr, CBE Birr, M-Pesa, legacy CHAPA)
 * - Real financial & marketplace summary KPIs + CSV export
 * - Actionable queue breakdown linking directly to authoritative workbenches
 *   (no synthetic time-range multipliers, fallback mock arrays, or hardcoded cohorts)
 */

import { useCallback, useMemo, useState } from "react";
import {
  BarChart3,
  Briefcase,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Download,
  ExternalLink,
  RefreshCw,
  TriangleAlert,
  Users,
  Wallet,
} from "lucide-react";
import { fmt, opsApi, useApi } from "../opsApi";
import type { OpsPageId } from "../opsPerms";
import type { OverviewBundle, ReportsBundle } from "../opsTypes";
import { AreaChart, BarChart, ChartLegend, Donut, HBars } from "../components/charts";
import {
  Button,
  Empty,
  ErrorBox,
  LoadingBox,
  OpsTable,
  Pill,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { downloadCsv, etb, toCsv } from "../opsExport";
import { WbFact, WbKpi, WbNotice } from "../components/workbench";

interface LiveQueueCohort {
  id: string;
  title: string;
  sub: string;
  targetTab: OpsPageId;
  count: number;
  exposureMinor: number;
  status: string;
  items: Array<{
    id: string;
    party: string;
    detail: string;
    amountMinor: number | null;
    status: string;
  }>;
}

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: "#059669",
  COMPLETED: "#2563eb",
  DISPUTED: "#dc2626",
  PAUSED: "#d97706",
  CANCELLED: "#64748b",
  DRAFT: "#94a3b8",
  PENDING_SIGNATURE: "#0284c7",
};

export default function Reports() {
  const ui = useOpsUi();
  const reportsLoader = useCallback(async () => {
    const [rep, ov] = await Promise.all([
      opsApi.reports(),
      opsApi.overview().catch(() => null),
    ]);
    return { rep, ov };
  }, []);
  const { data, error, loading, reload } = useApi<{
    rep: ReportsBundle;
    ov: OverviewBundle | null;
  }>(reportsLoader);
  const [selectedQueueId, setSelectedQueueId] = useState<string>("payouts");

  const cohorts = useMemo<LiveQueueCohort[]>(() => {
    if (!data) return [];
    const { ov, rep } = data;
    const pendingPayouts = (ov?.queues.payouts ?? []).filter(
      (p) => p.status === "PENDING" || p.status === "PROCESSING" || p.status === "FAILED",
    );
    const openDisputes = (ov?.queues.disputes ?? []).filter((d) => d.stage !== "RESOLVED");
    const reconSummary = ov?.reconSummary ?? rep.reconSummary;
    const reconExceptions = reconSummary
      ? reconSummary.exceptions
      : (ov?.recon ?? []).filter((r) => r.isException ?? r.rec === "MISMATCH");
    const reconCount = reconSummary ? reconSummary.exceptionCount : reconExceptions.length;
    const reconExposureMinor = reconSummary
      ? reconSummary.totalAbsoluteVarianceMinor
      : reconExceptions.reduce((s, r) => s + Math.abs(r.diff ?? 0), 0);
    const heldEscrows = (ov?.escrows ?? []).filter((e) => e.held || e.state === "DISPUTED");
    const openRisks = (ov?.riskFlags ?? []).filter(
      (f) => f.status === "OPEN" || f.status === "REVIEWING",
    );

    const out: LiveQueueCohort[] = [];
    if (ui.can("payouts")) {
      out.push({
        id: "payouts",
        title: "Payouts Awaiting Settlement / Retry",
        sub: "Pending, processing, or failed freelancer rail disbursements",
        targetTab: "payouts",
        count: pendingPayouts.length,
        exposureMinor: pendingPayouts.reduce((s, p) => s + p.net, 0),
        status: pendingPayouts.some((p) => p.status === "FAILED")
          ? "FAILED"
          : pendingPayouts.length > 0
            ? "PENDING"
            : "CONFIRMED",
        items: pendingPayouts.slice(0, 8).map((p) => ({
          id: p.id,
          party: p.user.displayName,
          detail: `${p.provider} · ${p.acct}`,
          amountMinor: p.net,
          status: p.status,
        })),
      });
    }
    if (ui.can("reconciliation")) {
      out.push({
        id: "recon",
        title: "Reconciliation Exceptions",
        sub: "Amount variances, unheld successes, and overdue pending rail transactions",
        targetTab: "reconciliation",
        count: reconCount,
        exposureMinor: reconExposureMinor,
        status: reconExceptions.some((r) => r.rec === "MISMATCH")
          ? "MISMATCH"
          : reconCount > 0
            ? "PENDING"
            : "MATCHED",
        items: reconExceptions.slice(0, 8).map((r) => ({
          id: r.id,
          party: `${r.provider} · ${r.txId}`,
          detail: [
            ...(r.reasons ?? []).map((x) => x.replace(/_/g, " ")),
            r.diff ? `Diff: ${fmt(r.diff)}` : `State: ${r.esc}`,
          ].join(" · "),
          amountMinor: r.amt,
          status: r.rec,
        })),
      });
    }
    if (ui.can("dispute-queue")) {
      out.push({
        id: "disputes",
        title: "Open Escrow Disputes",
        sub: "Milestones requiring mediation or arbitration ruling",
        targetTab: "dispute-queue",
        count: openDisputes.length,
        exposureMinor: openDisputes.reduce((s, d) => s + d.amt, 0),
        status: openDisputes.some((d) => d.sla?.breached ?? d.slaH < 0)
          ? "SLA_BREACHED"
          : openDisputes.length > 0
            ? "STAGE_3_MEDIATION"
            : "RESOLVED",
        items: openDisputes.slice(0, 8).map((d) => ({
          id: d.id,
          party: d.job,
          detail: !Number.isFinite(d.slaH)
            ? "No SLA deadline"
            : d.slaH < 0
              ? `${Math.round(Math.abs(d.slaH))}h SLA overdue`
              : `${Math.round(d.slaH)}h SLA remaining`,
          amountMinor: d.amt,
          status: d.stage,
        })),
      });
    }
    if (ui.can("escrow")) {
      out.push({
        id: "escrows",
        title: "Flagged / Admin-Held Escrows",
        sub: "Custody milestones paused by Admin Hold or active dispute",
        targetTab: "escrow",
        count: heldEscrows.length,
        exposureMinor: heldEscrows.reduce((s, e) => s + e.amt, 0),
        status: heldEscrows.length > 0 ? "ADMIN_HOLD" : "RELEASED",
        items: heldEscrows.slice(0, 8).map((e) => ({
          id: e.id,
          party: e.fl,
          detail: e.holdReason ?? e.job,
          amountMinor: e.amt,
          status: e.held ? "ADMIN_HOLD" : e.state,
        })),
      });
    }
    if (ui.can("risk")) {
      out.push({
        id: "risk",
        title: "Open AML / TMS Compliance Flags",
        sub: "Transaction monitoring alerts requiring STR filing or dismissal",
        targetTab: "risk",
        count: openRisks.length,
        exposureMinor: openRisks.reduce((s, f) => s + (f.user.walletMinor ?? 0), 0),
        status: openRisks.length > 0 ? "OPEN" : "DISMISSED",
        items: openRisks.slice(0, 8).map((f) => ({
          id: f.id,
          party: f.user.email,
          detail: f.type.replace(/_/g, " "),
          amountMinor: f.user.walletMinor,
          status: f.status,
        })),
      });
    }
    return out;
  }, [data, ui]);

  const selCohort = useMemo(
    () => cohorts.find((c) => c.id === selectedQueueId) ?? cohorts[0] ?? null,
    [cohorts, selectedQueueId],
  );

  if (loading && !data) return <LoadingBox />;
  if (error) return <ErrorBox error={error} reload={reload} />;
  if (!data) return null;

  const { rep } = data;
  const fin = rep.financial;
  const mk = rep.marketplace;
  const hasMonthlyVolume = rep.series.volume12.values.some((v) => v > 0);
  const hasRailMonthly =
    rep.series.railMonthly.telebirr.some((v) => v > 0) ||
    rep.series.railMonthly.cbe.some((v) => v > 0) ||
    rep.series.railMonthly.mpesa.some((v) => v > 0) ||
    Boolean(rep.series.railMonthly.legacy?.some((v) => v > 0));
  const bucketMonths = rep.series.volume12.labels.length || 6;
  const whtEnabled = Boolean(rep.feeConfiguration?.withholdingEnabled);

  const statusSegs = Object.entries(mk.byStatus).map(([k, v]) => ({
    label: k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, " "),
    value: v,
    color: STATUS_COLORS[k] ?? "#64748b",
  }));

  return (
    <div className="fade ops-wb-page">
      <div className="ops-wb-head">
        <div className="ops-wb-head-copy">
          <h1 className="page-title">Financial &amp; Marketplace Reports</h1>
          <p className="ops-wb-sub">
            Authoritative {bucketMonths}-month platform volume, rail throughput, ledger totals &amp;
            live operational queues
          </p>
        </div>
        <div className="ops-wb-head-actions">
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadCsv(
                "yekis-financial-report",
                toCsv(
                  ["Metric", "Value", "Notes"],
                  [
                    ["Provider Escrow Payment Volume", etb(fin.vol), `${bucketMonths} monthly buckets`],
                    ["Approved Client Wallet Top-Ups", etb(fin.walletTopUps ?? 0), "Approved wallet deposits; shown separately from provider-funded escrow"],
                    ["Escrow Released", etb(fin.released), "Completed milestones settled to freelancers"],
                    ["Escrow Refunded", etb(fin.refunded), "Disputes & cancellations returned to clients"],
                    ["Confirmed Payouts", etb(fin.payouts), "Telebirr / CBE / M-Pesa disbursements"],
                    ["Platform fees (4000)", etb(fin.fees), "GL 4000 commission & client fees earned"],
                    ["Disbursement fees (4010)", etb(fin.disbursementFees ?? 0), "GL 4010 provider payout fees earned"],
                    [
                      "Withholding Tax Remitted",
                      etb(fin.wh),
                      whtEnabled
                        ? "Accrued withholding liability"
                        : "Deferred (0% active in current environment)",
                    ],
                    ["Failed Payments", String(fin.failPay), "Inbound rail failures"],
                    ["Failed Payouts", String(fin.failPo), "Outbound rail failures"],
                    ["Clients", String(mk.clients), "Registered client accounts"],
                    ["Freelancers", String(mk.freelancers), "Registered freelancer accounts"],
                    ["Total Contracts", String(mk.totalContracts), `${mk.disputes} active disputes`],
                  ],
                ),
              )
            }
          >
            <Download size={14} /> Export CSV
          </Button>
        </div>
      </div>

      <div className="ops-wb-kpi-grid" role="group" aria-label="Financial headline totals">
        <WbKpi
          label="Provider escrow volume"
          tone="info"
          icon={CreditCard}
          value={fmt(fin.vol)}
          foot="All-time verified provider rail volume"
          chip="Inbound"
          chipTone="info"
          title="Inspect inbound payments"
          onClick={() => ui.navigate("payments")}
        />
        <WbKpi
          label="Escrow released"
          tone="success"
          icon={DollarSign}
          value={fmt(fin.released)}
          foot="Settled to freelancers"
          chip="Custody"
          chipTone="success"
          title="Open escrow oversight"
          onClick={() => ui.navigate("escrow")}
        />
        <WbKpi
          label="Confirmed payouts"
          tone="violet"
          icon={Wallet}
          value={fmt(fin.payouts)}
          foot="Telebirr / CBE / M-Pesa disbursements"
          chip="Outbound"
          chipTone="neutral"
          title="Open payouts workbench"
          onClick={() => ui.navigate("payouts")}
        />
        <WbKpi
          label="Failed rail events"
          tone={fin.failPay + fin.failPo > 0 ? "danger" : "success"}
          icon={fin.failPay + fin.failPo > 0 ? TriangleAlert : CheckCircle2}
          value={String(fin.failPay + fin.failPo)}
          foot={`${fin.failPay} inbound · ${fin.failPo} outbound`}
          chip={fin.failPay + fin.failPo > 0 ? "Review" : "Clear"}
          chipTone={fin.failPay + fin.failPo > 0 ? "danger" : "success"}
          title="Open payouts workbench"
          onClick={() => ui.navigate("payouts")}
        />
      </div>

      {fin.failPay > 0 || fin.failPo > 0 ? (
        <WbNotice
          tone="warn"
          icon={TriangleAlert}
          strong={`${fin.failPay} failed inbound payment(s) and ${fin.failPo} failed payout(s) are on record.`}
        >
          Open the Payments or Payouts workbench to inspect rail errors and retry.
        </WbNotice>
      ) : null}

      <div className="ops-wb-section">
        <div className="ops-wb-section-head">
          <CreditCard size={16} aria-hidden="true" />
          <span>Financial Totals (All-Time Verified)</span>
        </div>
        <div className="ops-wb-facts">
          <WbFact
            label="Provider Escrow Payment Volume"
            value={<span className="mono">{fmt(fin.vol)}</span>}
            sub="Inspect inbound payments"
          />
          <WbFact
            label="Approved Client Wallet Top-Ups"
            value={<span className="mono">{fmt(fin.walletTopUps ?? 0)}</span>}
            sub="Review approved client wallet top-ups"
          />
          <WbFact
            label="Escrow Released"
            value={<span className="mono">{fmt(fin.released)}</span>}
            sub="Open escrow oversight"
          />
          <WbFact
            label="Confirmed Payouts"
            value={<span className="mono">{fmt(fin.payouts)}</span>}
            sub="Open payouts workbench"
          />
          <WbFact
            label="Platform fees (4000)"
            value={<span className="mono">{fmt(fin.fees)}</span>}
            sub="GL 4000 commission & client fees earned"
          />
          <WbFact
            label="Disbursement fees (4010)"
            value={<span className="mono">{fmt(fin.disbursementFees ?? 0)}</span>}
            sub="GL 4010 provider payout fees earned"
          />
          <WbFact
            label="Escrow Refunded"
            value={<span className="mono">{fmt(fin.refunded)}</span>}
            sub="Disputes & cancellations returned to clients"
          />
          <WbFact
            label={whtEnabled ? "Withholding Remitted" : "Withholding (Deferred)"}
            value={<span className="mono">{fmt(fin.wh)}</span>}
            sub={whtEnabled ? "Accrued withholding liability" : "Deferred (0% active in current environment)"}
            tone={whtEnabled ? undefined : "info"}
          />
          <WbFact
            label="Failed Inbound Payments"
            value={<span className="mono">{fin.failPay}</span>}
            sub="Inbound rail failures"
            tone={fin.failPay > 0 ? "danger" : undefined}
          />
          <WbFact
            label="Failed Outbound Payouts"
            value={<span className="mono">{fin.failPo}</span>}
            sub="Outbound rail failures"
            tone={fin.failPo > 0 ? "danger" : undefined}
          />
        </div>
      </div>

      <div className="ops-wb-section">
        <div className="ops-wb-section-head">
          <BarChart3 size={16} aria-hidden="true" />
          <span>Monthly Volume &amp; Rail Throughput</span>
        </div>
        <div className="ops-wb-panel-grid">
          <section className="ops-wb-card ops-wb-chart-card">
            <div className="ch-head">
              <div>
                <h2 className="ch-title">Monthly Payment Volume</h2>
                <div className="ch-sub">Settled provider escrow payments across the trailing {bucketMonths} months</div>
              </div>
            </div>
            {hasMonthlyVolume ? (
              <AreaChart
                labels={rep.series.volume12.labels}
                values={rep.series.volume12.values}
                color="#16a34a"
                unit="ETB"
              />
            ) : (
              <div className="sh-chart-empty">
                <strong>No monthly payment volume returned</strong>
                <span>Completed payment records will populate this chart automatically.</span>
              </div>
            )}
          </section>

          <section className="ops-wb-card ops-wb-chart-card">
            <div className="ch-head">
              <div>
                <h2 className="ch-title">Monthly Throughput by Rail</h2>
                <div className="ch-sub">Telebirr, CBE Birr &amp; M-Pesa (trailing {bucketMonths} months)</div>
              </div>
              <ChartLegend
                series={[
                  { name: "Telebirr", color: "#16a34a" },
                  { name: "CBE Birr", color: "#0d9488" },
                  { name: "M-Pesa", color: "#64748b" },
                  ...(rep.series.railMonthly.legacy?.some((v) => v > 0)
                    ? [{ name: "CHAPA (legacy)", color: "#94a3b8" }]
                    : []),
                ]}
              />
            </div>
            {hasRailMonthly ? (
              <BarChart
                labels={rep.series.railMonthly.labels}
                series={[
                  { name: "Telebirr", values: rep.series.railMonthly.telebirr, color: "#16a34a" },
                  { name: "CBE Birr", values: rep.series.railMonthly.cbe, color: "#0d9488" },
                  { name: "M-Pesa", values: rep.series.railMonthly.mpesa, color: "#64748b" },
                  ...(rep.series.railMonthly.legacy?.some((v) => v > 0)
                    ? [{ name: "CHAPA (legacy)", values: rep.series.railMonthly.legacy, color: "#94a3b8" }]
                    : []),
                ]}
              />
            ) : (
              <div className="sh-chart-empty">
                <strong>No rail breakdown available yet</strong>
                <span>Telebirr, CBE Birr and M-Pesa monthly totals appear once settled.</span>
              </div>
            )}
          </section>
        </div>
      </div>

      <div className="ops-wb-section">
        <div className="ops-wb-section-head">
          <Briefcase size={16} aria-hidden="true" />
          <span>Live Operational Queues &amp; Workbench Routing</span>
        </div>
        {selCohort ? (
          <>
            <div className="ops-wb-queue">
              <OpsTable
                bare
                heads={["Operational queue", "Exposure", "Records", "State", ""]}
              >
                {cohorts.map((c) => {
                  const active = selCohort.id === c.id;
                  return (
                    <tr
                      key={c.id}
                      className="clickable"
                      onClick={() => setSelectedQueueId(c.id)}
                    >
                      <td>
                        <div className="ops-wb-row-main">{c.title}</div>
                        <div className="ops-wb-row-sub">{c.sub}</div>
                      </td>
                      <td className="ops-wb-amount">{fmt(c.exposureMinor)}</td>
                      <td className="ops-wb-cell-nowrap">{c.count} item(s)</td>
                      <td>
                        <Pill s={c.status} />
                      </td>
                      <td className="ops-wb-action-cell">
                        <button
                          type="button"
                          className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                          aria-pressed={active}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedQueueId(c.id);
                          }}
                        >
                          {active ? "Selected" : "Inspect"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </OpsTable>
            </div>

            <div className="ops-wb-queue-detail">
              <div className="ops-wb-queue-detail-head">
                <div>
                  <div className="ops-wb-case-labels">
                    <Pill s={selCohort.status} />
                    <span className="mono ops-wb-muted">
                      {selCohort.count} live records
                    </span>
                  </div>
                  <h2 className="ops-wb-card-title ops-wb-note-gap">{selCohort.title}</h2>
                  <p className="ops-wb-card-sub">{selCohort.sub}</p>
                </div>

                <button
                  type="button"
                  className="btn btn-tone-info btn-sm"
                  onClick={() => ui.navigate(selCohort.targetTab)}
                >
                  <ExternalLink size={13} /> Open Authoritative Workbench
                </button>
              </div>

              <div className="ops-wb-facts ops-wb-queue-detail-facts">
                <WbFact
                  label="Queue Exposure"
                  value={<span className="mono">{fmt(selCohort.exposureMinor)}</span>}
                  tone="warn"
                />
                <WbFact
                  label="Live Record Count"
                  value={<span className="mono">{selCohort.count}</span>}
                />
              </div>

              <div className="ops-wb-card-head">
                <h3 className="ops-wb-card-title">
                  Live Queue Records ({selCohort.items.length})
                </h3>
              </div>
              {selCohort.items.length === 0 ? (
                <Empty
                  icon={BarChart3}
                  title="This queue is clear"
                  description="There are no pending records in this operational queue. Open the workbench to review completed records."
                />
              ) : (
                <div className="ops-wb-table-wrap" tabIndex={0} role="region" aria-label="Live queue records">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Party / Subject</th>
                        <th>Details</th>
                        <th>Amount</th>
                        <th>State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selCohort.items.map((item) => (
                        <tr
                          key={item.id}
                          tabIndex={0}
                          className="clickable"
                          onClick={() => ui.navigate(selCohort.targetTab, item.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              ui.navigate(selCohort.targetTab, item.id);
                            }
                          }}
                        >
                          <td className="mono ops-bold">{item.id}</td>
                          <td className="ops-wb-row-main">{item.party}</td>
                          <td>{item.detail}</td>
                          <td className="ops-wb-amount">
                            {item.amountMinor !== null ? fmt(item.amountMinor) : "—"}
                          </td>
                          <td>
                            <Pill s={item.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>

      <div className="ops-wb-section">
        <div className="ops-wb-section-head">
          <Users size={16} aria-hidden="true" />
          <span>Marketplace Breakdown</span>
        </div>
        <div className="ops-wb-panel-grid ops-wb-panel-grid-3">
          <section className="ops-wb-card ops-wb-chart-card">
            <div className="ch-head">
              <div>
                <div className="ch-title">Users by Role</div>
                <div className="ch-sub">Registered accounts</div>
              </div>
              <Users size={15} className="ops-tone-muted" />
            </div>
            <Donut
              centerSub="Total"
              unit="count"
              segs={[
                { label: "Clients", value: mk.clients, color: "#2563eb" },
                { label: "Freelancers", value: mk.freelancers, color: "#16a34a" },
              ]}
            />
          </section>
          <section className="ops-wb-card ops-wb-chart-card">
            <div className="ch-head">
              <div>
                <h2 className="ch-title">Contracts by Status</h2>
                <div className="ch-sub">{mk.totalContracts} total contracts</div>
              </div>
              <Briefcase size={15} className="ops-tone-muted" />
            </div>
            <Donut centerSub="Contracts" unit="count" segs={statusSegs} />
          </section>
          <section className="ops-wb-card ops-wb-chart-card">
            <div className="ch-head">
              <div>
                <div className="ch-title">Completed by Category</div>
                <div className="ch-sub">Top marketplace categories</div>
              </div>
              <CreditCard size={15} className="ops-tone-muted" />
            </div>
            {rep.series.categoryDone.length ? (
              <HBars rows={rep.series.categoryDone} />
            ) : (
              <div className="empty">No completed contracts categorized yet.</div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
