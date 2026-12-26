/* ────────────────────────────────────────────────────────────────────────
   Contracts.tsx — contract & milestone intervention queue + case workspace.
   GET /admin/contracts · GET /admin/contracts/:id · POST /admin/contracts/:id/intervene
   Provides full counterparty & tax context, milestone escrow schedule,
   inbound payments, dispute checks, and 5 administrative interventions.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { dt, fmt, opsApi, opsListApi, withContractDetail } from "../opsApi";
import { useListPage } from "../opsList";
import { CONTRACT_STATUSES } from "../opsConst";
import type { Contract } from "../opsTypes";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsTable,
  Pager,
  Pill,
  Rail,
  isTyping,
  useHotkeys,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv, dateOnly } from "../opsExport";
import { WbCheck, WbDoc, WbFact, WbKpi, WbNotice } from "../components/workbench";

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
    if (selId && rows.length > 0 && !rows.some((r) => r.id === selId)) {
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

  const closeCase = () => setSelId(null);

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

  const exportCsv = () =>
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
    );

  const renderContractCase = (c: Contract) => {
    const isEnriched = detailMap[c.id] !== undefined;
    const cValue = c.milestones.reduce((s, m) => s + m.a, 0) || c.escrowHeld;
    const fee = Math.round(cValue * feeRate);
    const kycBoth =
      c.clientKycStatus === "VERIFIED" && c.flKycStatus === "VERIFIED";
    const kycRejected =
      c.clientKycStatus === "REJECTED" || c.flKycStatus === "REJECTED";
    const kycTone = kycBoth ? "ok" : kycRejected ? "fail" : "warn";
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#contracts-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  Contracts Workbench
                </a>
              </li>
              <li>
                <a
                  href={`#contract-${c.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  {c.title}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title">{c.title}</h1>
              <div className="ops-wb-case-labels">
                <Pill s={c.status} />
                <span className="ops-wb-chip">{c.cat.replace(/_/g, " ")}</span>
                <span className="ops-wb-row-sub mono">{c.id}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{fmt(c.escrowHeld)}</span>
              <span className="ops-wb-case-aside-label">Held in escrow</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="contract-scope-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-scope-title" className="ops-wb-card-title">
                    Parties, value &amp; tax position
                  </h2>
                  <p className="ops-wb-card-sub">
                    Created {dt(c.created)} · {c.ms} Milestone(s) · {feePctLabel} Platform &amp; Rail Fee ·{" "}
                    {whtEnabled ? "ERCA WHT Active" : "WHT Deferred (0%)"}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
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
              <div className="ops-wb-facts">
                <WbFact label="Client counterparty" value={c.client} sub={c.clientEmail} />
                <WbFact label="Freelancer counterparty" value={c.fl} sub={c.flEmail} />
                <WbFact label="Gross contract value" value={<span className="mono">{fmt(cValue)}</span>} />
                <WbFact
                  label="Currently locked in escrow"
                  value={<span className="mono">{fmt(c.escrowHeld)}</span>}
                  tone={c.escrowHeld > 0 ? "info" : undefined}
                />
                <WbFact
                  label={`Platform & Rail Fee (${feePctLabel})`}
                  value={<span className="mono">{fmt(fee)}</span>}
                />
                <WbFact
                  label="Withholding tax"
                  value={<span className="mono">{whtEnabled ? fmt(whtMinor) : "Deferred (0%)"}</span>}
                />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="contract-checks-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-checks-title" className="ops-wb-card-title">
                    Contract &amp; escrow status checks
                  </h2>
                </div>
              </div>
              <div className="ops-wb-checks">
                <WbCheck tone={kycTone} icon={ShieldCheck}>
                  {kycBoth
                    ? "Both Parties KYC Verified"
                    : `KYC: ${c.clientKycStatus ?? "Unknown"} / ${c.flKycStatus ?? "Unknown"}`}
                </WbCheck>
                <WbCheck tone={c.escrowHeld > 0 ? "ok" : "none"} icon={CheckCircle2}>
                  {c.escrowHeld > 0 ? `${fmt(c.escrowHeld)} in Custody` : "ETB 0 Held in Escrow"}
                </WbCheck>
                <WbCheck
                  tone={c.disputes.length > 0 ? "fail" : "ok"}
                  icon={c.disputes.length > 0 ? TriangleAlert : CheckCircle2}
                >
                  {c.disputes.length > 0
                    ? `${c.disputes.length} Active Dispute(s)`
                    : "Zero Open Disputes"}
                </WbCheck>
                <WbCheck tone="none" icon={CheckCircle2}>
                  {feePctLabel} combined fee ·{" "}
                  {whtEnabled ? "Withholding active" : "Withholding deferred (0%)"}
                </WbCheck>
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="contract-milestones-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-milestones-title" className="ops-wb-card-title">
                    Milestone Schedule ({c.milestones.length || c.ms})
                  </h2>
                </div>
              </div>
              {detailBusy && c.milestones.length === 0 && !isEnriched ? (
                <p className="ops-wb-empty-text">Loading milestone schedule…</p>
              ) : c.milestones.length === 0 ? (
                <p className="ops-wb-empty-text">No milestones recorded on this contract yet.</p>
              ) : (
                <div className="ops-wb-table-wrap" tabIndex={0} role="region" aria-label="Contract milestone schedule">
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
                      {c.milestones.map((ms, i) => (
                        <tr key={ms.id ?? i}>
                          <td>
                            {ms.t}
                            {ms.id ? (
                              <span className="mono ops-ml-8 ops-muted-sm">({ms.id})</span>
                            ) : null}
                          </td>
                          <td>
                            <Pill s={ms.s} />
                          </td>
                          <td className="amount">{fmt(ms.a)}</td>
                          <td className="amount ops-tone-secondary">
                            {fmt(ms.a - Math.round(ms.a * feeRate))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="ops-wb-card" aria-labelledby="contract-funding-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-funding-title" className="ops-wb-card-title">
                    Inbound Rail Funding Transactions ({c.pays.length})
                  </h2>
                </div>
              </div>
              {c.pays.length === 0 ? (
                <p className="ops-wb-empty-text">No funding transactions recorded yet.</p>
              ) : (
                <div
                  className="ops-wb-table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Inbound rail funding transactions"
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
                      {c.pays.map((p, i) => (
                        <tr key={i}>
                          <td>
                            <Rail p={p.p} />
                          </td>
                          <td className="mono cell-sub">{p.txId ?? "—"}</td>
                          <td>{p.milestoneTitle ?? "—"}</td>
                          <td>
                            <Pill s={p.s} />
                          </td>
                          <td className="amount">{fmt(p.a)}</td>
                          <td className="ops-muted-sm ops-tone-secondary">{dt(p.c)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="contract-docs-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-docs-title" className="ops-wb-card-title">
                    Contract documents &amp; tax schedules
                  </h2>
                  <p className="ops-wb-card-sub">Click a document to inspect it in the viewer.</p>
                </div>
              </div>
              <div className="ops-wb-doc-grid">
                <WbDoc
                  icon={FileText}
                  label="Signed Escrow Contract"
                  onClick={() => openContractDoc(0)}
                />
                <WbDoc
                  icon={FileText}
                  label="ERCA WHT Tax Schedule"
                  onClick={() => openContractDoc(1)}
                />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="contract-actions-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="contract-actions-title" className="ops-wb-card-title">
                    Authoritative intervention workbenches
                  </h2>
                </div>
              </div>
              <p className="ops-wb-card-sub">
                Milestone releases/holds are executed inside Escrow Oversight, and contract terminations
                or split settlements are decided inside Dispute Mediation.
              </p>
              <WbNotice icon={Wallet}>
                Use the decision bar below to jump to the owning workbench.
              </WbNotice>
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="Contract actions">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Intervention</strong>
              <span>Every action opens the authoritative workbench with permissions enforced there.</span>
            </div>
            <div className="ops-wb-decision-actions">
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
        </div>
      </div>
    );
  };

  return (
    <div className="fade ops-wb-page">
      {selId ? (
        sel ? (
          renderContractCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#contracts-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Contracts Workbench
                    </a>
                  </li>
                </ol>
              </nav>
            </header>
            {loading ? (
              <LoadingBox label="Loading case…" />
            ) : (
              <div className="ops-wb-card">
                <Empty
                  icon={FileText}
                  title="This contract could not be found"
                  description="It may be outside the current status filter or no longer on this page. Return to the queue and search for it."
                  action={
                    <button type="button" className="btn btn-outline" onClick={closeCase}>
                      Back to queue
                    </button>
                  }
                />
              </div>
            )}
          </div>
        )
      ) : (
        <>
          <div className="ops-wb-head">
            <div className="ops-wb-head-copy">
              <h1 className="page-title">Contracts Workbench</h1>
              <p className="ops-wb-sub">
                Full contract inspection, milestone escrow schedules, tax breakdowns &amp; multi-task
                intervention
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
                <Download size={14} /> Export CSV
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Contracts summary">
            <WbKpi
              label="Matching contracts"
              tone="info"
              icon={FileText}
              value={total.toLocaleString()}
              foot="Server total for this filter"
              chip={status === "" ? "All statuses" : status}
              chipTone={status === "" ? "neutral" : "info"}
              active={status === ""}
              title="Show all contracts"
              onClick={() => setStatus("")}
            />
            <WbKpi
              label="Active on page"
              tone="success"
              icon={CheckCircle2}
              value={String(activeCount)}
              foot="Live contracts in this view"
              chip="Active"
              chipTone="success"
              active={status === "ACTIVE"}
              title="Filter to active contracts"
              onClick={() => setStatus((s) => (s === "ACTIVE" ? "" : "ACTIVE"))}
            />
            <WbKpi
              label="Completed on page"
              tone="violet"
              icon={ShieldCheck}
              value={String(completedCount)}
              foot="Closed contracts in this view"
              chip="Completed"
              chipTone="info"
              active={status === "COMPLETED"}
              title="Filter to completed contracts"
              onClick={() => setStatus((s) => (s === "COMPLETED" ? "" : "COMPLETED"))}
            />
            <WbKpi
              label="Milestones on page"
              tone="warn"
              icon={Wallet}
              value={String(totalMilestonesOnPage)}
              foot="Open escrow oversight"
              chip="Escrow"
              chipTone="warn"
              title="Open Escrow Oversight Workbench"
              onClick={() => ui.can("escrow") && ui.navigate("escrow")}
            />
          </div>

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search contracts by ID, job title, client or freelancer"
                placeholder="Search contract ID, job title, client or freelancer…"
                value={list.search}
                onChange={(e) => list.setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={status}
                onChange={setStatus}
                options={CONTRACT_STATUSES}
                allLabel="All contract statuses"
                label="Contract status"
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh contracts"
                title="Refresh contracts"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? (
            <WbNotice tone="danger" icon={TriangleAlert}>
              {error}
            </WbNotice>
          ) : null}

          <div className="ops-wb-queue">
            <OpsTable
              bare
              heads={["Contract", "Category", "Counterparties", "Escrow held", "Milestones", "Created", "Status", ""]}
              foot={<Pager page={page} pages={pages} total={total} onPage={list.setPage} unit="contracts" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <Empty
                      icon={FileText}
                      title="No contracts found"
                      description="Clear or broaden the current filters to see contracts and their payment schedules."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => setSelId(c.id)}>
                    <td>
                      <div className="ops-wb-row-main">{c.title}</div>
                      <div className="ops-wb-row-sub mono">{c.id}</div>
                    </td>
                    <td className="ops-wb-cell-nowrap">{c.cat.replace(/_/g, " ")}</td>
                    <td>
                      <div className="ops-wb-row-sub">
                        {c.client} → {c.fl}
                      </div>
                    </td>
                    <td className="ops-wb-cell-nowrap">{c.escrowHeld > 0 ? fmt(c.escrowHeld) : "—"}</td>
                    <td className="ops-wb-cell-nowrap">{c.ms}</td>
                    <td className="ops-wb-cell-nowrap">{dt(c.created)}</td>
                    <td>
                      <Pill s={c.status} />
                    </td>
                    <td className="ops-wb-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelId(c.id);
                        }}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </OpsTable>
          </div>
        </>
      )}
    </div>
  );
}
