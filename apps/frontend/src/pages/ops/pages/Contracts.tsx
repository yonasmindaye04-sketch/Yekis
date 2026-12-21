/* ────────────────────────────────────────────────────────────────────────
   Contracts.tsx — split-pane contract & milestone intervention workbench.
   GET /admin/contracts · GET /admin/contracts/:id · POST /admin/contracts/:id/intervene
   Provides full counterparty & tax context, milestone escrow schedule,
   inbound payments, dispute checks, and 5 administrative interventions.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { dt, fmt, opsApi, opsListApi, withContractDetail } from "../opsApi";
import { useListPage } from "../opsList";
import { CONTRACT_STATUSES } from "../opsConst";
import type { Contract } from "../opsTypes";
import {
  Button,
  Card,
  Empty,
  ErrorBox,
  FilterSelect,
  Kv,
  LoadingBox,
  PageHead,
  Pager,
  Pill,
  Rail,
  isTyping,
  useHotkeys,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv, dateOnly } from "../opsExport";

export default function Contracts({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();

  const [status, setStatus] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);
  const [detailMap, setDetailMap] = useState<Record<string, Contract>>({});
  const [detailBusy, setDetailBusy] = useState(false);

  const list = useListPage<Contract>(
    (p) => opsListApi.contracts({ ...p, status }),
    25,
    [status],
  );
  const { rows, page, pages, total, loading, error, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && status !== "") {
      setStatus("");
    }
  }, [focusId, rows, status]);

  const loadContractDetail = useCallback(
    async (row: Contract) => {
      setDetailBusy(true);
      try {
        const raw = await opsApi.contractDetail(row.id);
        const enriched = withContractDetail(row, raw);
        setDetailMap((prev) => ({ ...prev, [row.id]: enriched }));
      } catch {
        setDetailMap((prev) => ({ ...prev, [row.id]: row }));
      } finally {
        setDetailBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (rows.length > 0 && (!selId || !rows.some((r) => r.id === selId))) {
      setSelId(rows[0].id);
    } else if (rows.length === 0) {
      setSelId(null);
    }
  }, [rows, selId]);

  const baseRow = useMemo(() => rows.find((r) => r.id === selId) ?? null, [rows, selId]);

  useEffect(() => {
    if (baseRow) {
      void loadContractDetail(baseRow);
    }
  }, [baseRow, loadContractDetail]);

  const sel = baseRow ? detailMap[baseRow.id] ?? baseRow : null;

  useHotkeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (ui.viewerOpen || ui.paletteOpen || isTyping() || !rows.length) return;
        const idx = rows.findIndex((r) => r.id === selId);
        if (e.key === "ArrowDown" && idx >= 0 && idx < rows.length - 1) {
          e.preventDefault();
          setSelId(rows[idx + 1].id);
        }
        if (e.key === "ArrowUp" && idx > 0) {
          e.preventDefault();
          setSelId(rows[idx - 1].id);
        }
      },
      [rows, selId, ui.viewerOpen, ui.paletteOpen],
    ),
  );

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const activeCount = rows.filter((c) => c.status === "ACTIVE").length;
  const completedCount = rows.filter((c) => c.status === "COMPLETED").length;
  const totalMilestonesOnPage = rows.reduce((s, c) => s + c.ms, 0);

  const feeRate = sel?.feeConfiguration
    ? sel.feeConfiguration.freelancerFeeRate + sel.feeConfiguration.providerFeeRate
    : 0.075;
  const whtEnabled = Boolean(sel?.feeConfiguration?.withholdingEnabled);
  const feePctLabel = `${(feeRate * 100).toFixed(1).replace(/\.0$/, "")}%`;

  const totalContractValue = sel
    ? sel.milestones.reduce((s, m) => s + m.a, 0) || sel.escrowHeld
    : 0;
  const platformFeeMinor = Math.round(totalContractValue * feeRate);
  const whtMinor = 0;

  const openContractDoc = (idx: number) => {
    if (!sel) return;
    const msRows = sel.milestones.map((m, i) => ({
      id: m.id ?? `ms-${i + 1}`,
      title: m.t,
      state: m.s,
      amount: fmt(m.a),
      net: fmt(m.a - Math.round(m.a * feeRate)),
    }));
    ui.openViewer(
      [
        {
          id: `contract-pdf-${sel.id}`,
          t: "SIGNED_ESCROW_AGREEMENT",
          k: "license",
          name: `${sel.title} (${sel.id})`,
          doc: `${sel.client} <-> ${sel.fl}`,
          tin: fmt(totalContractValue),
          contractId: sel.id,
          status: sel.status,
          createdAt: dt(sel.created),
          clientName: sel.client,
          clientEmail: sel.clientEmail,
          freelancerName: sel.fl,
          freelancerEmail: sel.flEmail,
          milestones: msRows,
          extraRows: [
            { label: "Category", value: sel.cat.replace(/_/g, " ") },
            { label: "Gross Contract Value", value: fmt(totalContractValue) },
            { label: "Currently Locked in Escrow", value: fmt(sel.escrowHeld) },
            { label: `Yekis Platform & Rail Fee (${feePctLabel})`, value: fmt(platformFeeMinor) },
            {
              label: "Withholding Tax",
              value: whtEnabled ? fmt(whtMinor) : "Deferred (0% active)",
            },
            {
              label: "Estimated Net Freelancer Allocation",
              value: fmt(totalContractValue - platformFeeMinor - whtMinor),
            },
          ],
        },
        {
          id: `contract-tax-${sel.id}`,
          t: "ERCA_TIN_WITHHOLDING_SCHEDULE",
          k: "tin",
          name: `${sel.fl} · Fee & Tax Schedule (${sel.id})`,
          doc: `Platform & Rail Fee (${feePctLabel}): ${fmt(platformFeeMinor)}`,
          tin: whtEnabled ? `Withholding Tax: ${fmt(whtMinor)}` : "Withholding: Deferred (0% active)",
          contractId: sel.id,
          status: sel.status,
          createdAt: dt(sel.created),
          clientName: sel.client,
          clientEmail: sel.clientEmail,
          freelancerName: sel.fl,
          freelancerEmail: sel.flEmail,
          milestones: msRows,
          extraRows: [
            { label: "Tax Authority", value: "Ethiopian Ministry of Revenues (MOR)" },
            { label: "Governing Law", value: "Federal Income Tax Proclamation No. 979/2016" },
            { label: "Gross Contract Base", value: fmt(totalContractValue) },
            {
              label: "Withholding Mode",
              value: whtEnabled ? "Active per configured rate" : "Deferred pending TIN configuration (0%)",
            },
            { label: "Withholding Deducted", value: fmt(whtMinor) },
            { label: `Yekis Platform & Rail Fee (${feePctLabel})`, value: fmt(platformFeeMinor) },
            {
              label: "Estimated Net Disbursement to Freelancer",
              value: fmt(totalContractValue - platformFeeMinor - whtMinor),
            },
          ],
        },
      ],
      idx,
    );
  };

  return (
    <div className="fade">
      <PageHead
        title="Contracts Workbench"
        sub="Full contract inspection, milestone escrow schedules, tax breakdowns & multi-task intervention"
        right={
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Button
              variant="outline"
              size="sm"
              disabled={rows.length === 0}
              onClick={() =>
                downloadCsv(
                  `yekis-contracts-page-${page}`,
                  toCsv(
                    [
                      "Contract ID",
                      "Title",
                      "Category",
                      "Client",
                      "Client Email",
                      "Freelancer",
                      "Freelancer Email",
                      "Milestones",
                      "Status",
                      "Created",
                    ],
                    rows.map((c) => [
                      c.id,
                      c.title,
                      c.cat,
                      c.client,
                      c.clientEmail,
                      c.fl,
                      c.flEmail,
                      c.ms,
                      c.status,
                      dateOnly(c.created),
                    ]),
                  ),
                )
              }
            >
              <Download size={14} /> Export CSV
            </Button>
          </div>
        }
      />

      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Matching contracts"
          v={total.toLocaleString()}
          active={status === ""}
          title="Show all contracts"
          onClick={() => setStatus("")}
        />
        <Kv
          k="Active on page"
          v={String(activeCount)}
          active={status === "ACTIVE"}
          title="Filter to active contracts"
          onClick={() => setStatus((s) => (s === "ACTIVE" ? "" : "ACTIVE"))}
        />
        <Kv
          k="Completed on page"
          v={String(completedCount)}
          active={status === "COMPLETED"}
          title="Filter to completed contracts"
          onClick={() => setStatus((s) => (s === "COMPLETED" ? "" : "COMPLETED"))}
        />
        <Kv
          k="Milestones on page"
          v={String(totalMilestonesOnPage)}
          title="Open Escrow Oversight Workbench"
          onClick={() => ui.can("escrow") && ui.navigate("escrow")}
        />
      </div>

      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search contracts by ID, job title, client or freelancer"
            placeholder="Search contract ID, job title, client or freelancer…"
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={status}
          onChange={setStatus}
          options={CONTRACT_STATUSES}
          allLabel="All contract statuses"
          label="Contract status"
        />
        <Button variant="outline" onClick={list.reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {rows.length === 0 ? (
        <Card>
          <Empty
            icon={FileText}
            title="No contracts found"
            description="Clear or broaden the current filters to see contracts and their payment schedules."
          />
        </Card>
      ) : (
        <div className="queue-wrap">
          <div className="queue-list">
            {rows.map((c) => {
              const active = sel?.id === c.id;
              return (
                <button
                  type="button"
                  key={c.id}
                  className={`queue-item ${active ? "active" : ""}`}
                  onClick={() => setSelId(c.id)}
                >
                  <div className="qi-top">
                    <div>
                      <div className="qi-name">{c.title}</div>
                      <div className="qi-sub">
                        {c.client} → {c.fl}
                      </div>
                    </div>
                    <Pill s={c.status} />
                  </div>
                  <div className="qi-foot">
                    <span className="mono">{c.id}</span>
                    <span>·</span>
                    <span>{c.ms} milestone(s)</span>
                    <span>·</span>
                    <span>{dt(c.created)}</span>
                  </div>
                </button>
              );
            })}
            <Pager page={page} pages={pages} total={total} onPage={list.setPage} unit="contracts" />
          </div>

          {sel ? (
            <Card className="queue-detail">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "var(--ops-text-2)" }}>
                      {sel.cat.replace(/_/g, " ")}
                    </span>
                    <Pill s={sel.status} />
                    <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: "var(--ops-green)" }}>
                      Escrow Held: {fmt(sel.escrowHeld)}
                    </span>
                    <span className="mono" style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
                      {sel.id}
                    </span>
                  </div>
                  <h3
                    style={{
                      fontSize: 19,
                      fontWeight: 800,
                      margin: "8px 0 2px",
                      letterSpacing: "-.02em",
                    }}
                  >
                    {sel.title}
                  </h3>
                  <div style={{ fontSize: 12.5, color: "var(--ops-text-2)" }}>
                    Created {dt(sel.created)} · {sel.ms} Milestone(s) · {feePctLabel} Platform &amp; Rail Fee ·{" "}
                    {whtEnabled ? "ERCA WHT Active" : "WHT Deferred (0%)"}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {ui.can("escrow") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={() => ui.navigate("escrow")}
                      title="Inspect milestones in Escrow tab"
                    >
                      <ExternalLink size={13} /> Escrow Queue
                    </button>
                  ) : null}
                  {ui.can("users") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={() => ui.navigate("users")}
                      title="Inspect party profiles"
                    >
                      <ExternalLink size={13} /> Party Directory
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="info-grid">
                <div className="info-cell">
                  <div className="k">Client Counterparty</div>
                  <div className="v">{sel.client}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ops-text-2)", marginTop: 2 }}>
                    {sel.clientEmail}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Freelancer Counterparty</div>
                  <div className="v">{sel.fl}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ops-text-2)", marginTop: 2 }}>
                    {sel.flEmail}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Gross Contract Value</div>
                  <div className="v mono">{fmt(totalContractValue)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Currently Locked in Escrow</div>
                  <div
                    className="v mono"
                    style={{ color: sel.escrowHeld > 0 ? "var(--ops-blue)" : "var(--ops-text)" }}
                  >
                    {fmt(sel.escrowHeld)}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Platform &amp; Rail Fee ({feePctLabel})</div>
                  <div className="v mono">{fmt(platformFeeMinor)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Withholding Tax</div>
                  <div className="v mono">{whtEnabled ? fmt(whtMinor) : "Deferred (0%)"}</div>
                </div>
              </div>

              <div className="sec-title" style={{ marginBottom: 8 }}>
                Contract &amp; Escrow Status Checks
              </div>
              <div className="checks-row">
                <span
                  className={`check ${
                    sel.clientKycStatus === "VERIFIED" && sel.flKycStatus === "VERIFIED"
                      ? "pass"
                      : sel.clientKycStatus === "REJECTED" || sel.flKycStatus === "REJECTED"
                        ? "fail"
                        : "warn"
                  }`}
                >
                  <ShieldCheck size={13} />{" "}
                  {sel.clientKycStatus === "VERIFIED" && sel.flKycStatus === "VERIFIED"
                    ? "Both Parties KYC Verified"
                    : `KYC: ${sel.clientKycStatus ?? "Unknown"} / ${sel.flKycStatus ?? "Unknown"}`}
                </span>
                <span className={`check ${sel.escrowHeld > 0 ? "pass" : "none"}`}>
                  <CheckCircle2 size={13} />{" "}
                  {sel.escrowHeld > 0 ? `${fmt(sel.escrowHeld)} in Custody` : "ETB 0 Held in Escrow"}
                </span>
                <span className={`check ${sel.disputes.length > 0 ? "fail" : "pass"}`}>
                  {sel.disputes.length > 0 ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}
                  {sel.disputes.length > 0
                    ? `${sel.disputes.length} Active Dispute(s)`
                    : "Zero Open Disputes"}
                </span>
                <span className="check none">
                  <CheckCircle2 size={13} /> {feePctLabel} combined fee ·{" "}
                  {whtEnabled ? "Withholding active" : "Withholding deferred (0%)"}
                </span>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Milestone Schedule ({sel.milestones.length || sel.ms})
                </div>
                {detailBusy && sel.milestones.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--ops-text-3)", padding: "8px 0" }}>
                    Loading milestone schedule…
                  </div>
                ) : sel.milestones.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--ops-text-3)", padding: "8px 0" }}>
                    No milestones recorded on this contract yet.
                  </div>
                ) : (
                  <div
                    className="tbl-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Contract milestone schedule"
                    style={{ border: "1px solid var(--ops-border-soft)", borderRadius: 10 }}
                  >
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Milestone</th>
                          <th>Escrow State</th>
                          <th>Gross Amount</th>
                          <th>Net After Fee</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sel.milestones.map((ms, i) => (
                          <tr key={ms.id ?? i}>
                            <td className="cell-main">
                              {ms.t}
                              {ms.id ? (
                                <span
                                  className="mono"
                                  style={{ marginLeft: 6, fontSize: 11, color: "var(--ops-text-3)" }}
                                >
                                  ({ms.id})
                                </span>
                              ) : null}
                            </td>
                            <td>
                              <Pill s={ms.s} />
                            </td>
                            <td className="amount">{fmt(ms.a)}</td>
                            <td className="amount" style={{ color: "var(--ops-text-2)" }}>
                              {fmt(ms.a - Math.round(ms.a * feeRate))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Inbound Rail Funding Transactions ({sel.pays.length})
                </div>
                {sel.pays.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--ops-text-3)" }}>
                    No funding transactions recorded yet.
                  </div>
                ) : (
                  <div
                    className="tbl-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Inbound rail funding transactions"
                    style={{ border: "1px solid var(--ops-border-soft)", borderRadius: 10 }}
                  >
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Provider Rail</th>
                          <th>TX Reference</th>
                          <th>Milestone</th>
                          <th>Status</th>
                          <th>Amount</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sel.pays.map((p, i) => (
                          <tr key={i}>
                            <td>
                              <Rail p={p.p} />
                            </td>
                            <td className="mono" style={{ fontSize: 11.5 }}>{p.txId ?? "—"}</td>
                            <td>{p.milestoneTitle ?? "—"}</td>
                            <td>
                              <Pill s={p.s} />
                            </td>
                            <td className="amount">{fmt(p.a)}</td>
                            <td style={{ color: "var(--ops-text-2)", fontSize: 12 }}>{dt(p.c)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Contract Documents & Tax Schedules (Click to Inspect)
                </div>
                <div className="doc-tiles">
                  <button type="button" className="doc-tile" onClick={() => openContractDoc(0)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">Signed Escrow Contract</div>
                    <div className="dt-tag">
                      <Eye size={10} /> Inspect
                    </div>
                  </button>
                  <button type="button" className="doc-tile" onClick={() => openContractDoc(1)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">ERCA WHT Tax Schedule</div>
                    <div className="dt-tag">
                      <Eye size={10} /> Inspect
                    </div>
                  </button>
                </div>
              </div>

              <div
                style={{
                  marginTop: 18,
                  paddingTop: 16,
                  borderTop: "1px solid var(--ops-border-soft)",
                }}
              >
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Authoritative Intervention Workbenches
                </div>
                <p style={{ fontSize: 12.5, color: "var(--ops-text-2)", margin: "0 0 12px" }}>
                  Milestone releases/holds are executed inside Escrow Oversight, and contract terminations or split settlements are decided inside Dispute Mediation.
                </p>

                <div className="action-bar" style={{ flexWrap: "wrap", gap: 8 }}>
                  {ui.can("escrow") ? (
                    <button
                      type="button"
                      className="btn btn-tone-success"
                      onClick={() => ui.navigate("escrow")}
                    >
                      <ExternalLink size={14} /> Release or Hold Milestone in Escrow
                    </button>
                  ) : null}
                  {ui.can("dispute-queue") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle"
                      onClick={() => ui.navigate("dispute-queue")}
                    >
                      <Scale size={14} /> Open Dispute Mediation
                    </button>
                  ) : null}
                  {ui.can("payments") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle"
                      onClick={() => ui.navigate("payments")}
                    >
                      <ExternalLink size={14} /> Inspect Inbound Funding
                    </button>
                  ) : null}
                  {ui.can("users") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle"
                      onClick={() => ui.navigate("users")}
                    >
                      <ExternalLink size={14} /> Review Parties in User Directory
                    </button>
                  ) : null}
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
