/* ────────────────────────────────────────────────────────────────────────
   Reconciliation.tsx — rail vs. ledger variance queue + case workspace.
   GET /admin/reconciliation · POST /admin/reconciliation/:id/resolve
   Provides side-by-side Provider Settlement vs. Internal Escrow Ledger
   comparison, automated variance diagnostics, settlement manifest viewer,
   and 4 resolution tasks (Force-Match, Post Adjustment Journal, Flag
   Provider Dispute, Mark Resolved).
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { dts, fmt, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { RECON_STATUSES, RAILS } from "../opsConst";
import type { ReconRow, ReconSummary } from "../opsTypes";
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
  formatRailText,
  isTyping,
  useHotkeys,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv } from "../opsExport";
import { WbCheck, WbDoc, WbFact, WbKpi, WbNotice } from "../components/workbench";

function clearingAccountLabel(provider: string): string {
  if (provider === "TELEBIRR") return "1000-ASSET-TELEBIRR · Telebirr Clearing";
  if (provider === "M_PESA") return "1020-ASSET-MPESA · M-Pesa Clearing";
  if (provider === "CBE_BIRR") return "1010-ASSET-CBE · CBE Birr Clearing";
  return "Legacy CHAPA (Discontinued)";
}

export default function Reconciliation({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();

  const [recStatus, setRecStatus] = useState("");
  const [provider, setProvider] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);

  const list = useListPage<ReconRow>(
    (p) => opsListApi.reconciliation({ ...p, recStatus, provider }),
    25,
    [recStatus, provider],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && (recStatus || provider)) {
      setRecStatus("");
      setProvider("");
    }
  }, [focusId, rows, recStatus, provider]);

  useEffect(() => {
    if (focusId && rows.some((r) => r.id === focusId)) return;
    if (selId && rows.length > 0 && !rows.some((r) => r.id === selId)) {
      setSelId(rows[0].id);
    } else if (rows.length === 0) {
      setSelId(null);
    }
  }, [rows, selId, focusId]);

  const sel = useMemo(() => rows.find((r) => r.id === selId) ?? null, [rows, selId]);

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

  const summary = (list.extra as { summary?: ReconSummary } | null)?.summary;
  const pageExceptions = rows.filter((r) => r.isException ?? r.rec === "MISMATCH");
  const exceptionCount = summary ? summary.exceptionCount : pageExceptions.length;
  const matchedCount = summary
    ? summary.matchedCount
    : rows.filter((r) => r.rec === "MATCHED").length;
  const pendingCount = summary
    ? summary.pendingCount
    : rows.filter((r) => r.rec === "PENDING").length;
  const totalVarianceMinor = summary
    ? summary.totalAbsoluteVarianceMinor
    : pageExceptions.reduce((s, r) => s + Math.abs(r.diff ?? 0), 0);

  const internalExpectedMinor =
    sel?.expectedMinor ?? (sel && sel.diff != null ? sel.amt - sel.diff : null);

  const closeCase = () => setSelId(null);

  const openReconEvidence = (idx: number) => {
    if (!sel) return;
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: `${sel.provider}_SETTLEMENT_MANIFEST`,
          k: "tin",
          name: `Rail TX: ${sel.txId}`,
          doc: `Provider Settled: ${fmt(sel.amt)} · Expected Milestone: ${
            internalExpectedMinor != null ? fmt(internalExpectedMinor) : "—"
          }`,
          tin: `Variance: ${sel.diff != null ? fmt(sel.diff) : "Awaiting computation"}`,
        },
        {
          id: "doc-2",
          t: "INTERNAL_LEDGER_AUDIT_TRAIL",
          k: "license",
          name: `Recon Record ${sel.id}`,
          doc: `Escrow State: ${sel.esc} · Status: ${sel.rec}`,
          tin: `Provider: ${sel.provider}`,
        },
      ],
      idx,
    );
  };

  const exportCsv = () =>
    downloadCsv(
      `yekis-reconciliation-page-${page}`,
      toCsv(
        ["Recon ID", "Provider TX ID", "Provider", "Provider Amount Minor", "Escrow State", "Recon Status", "Difference Minor"],
        rows.map((r) => [
          r.id,
          r.txId,
          r.provider,
          r.amt,
          r.esc,
          r.rec,
          r.diff ?? "",
        ]),
      ),
    );

  const renderReconCase = (r: ReconRow) => {
    const expected =
      r.expectedMinor ?? (r.diff != null ? r.amt - r.diff : null);
    const varianceLabel =
      r.diff == null
        ? "Awaiting Verification"
        : r.diff === 0
          ? "ETB 0 (Exact Match)"
          : r.diff > 0
            ? `+${fmt(r.diff)} Over-Credit`
            : `${fmt(r.diff)} Shortfall`;
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#reconciliation-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  Reconciliation Workbench
                </a>
              </li>
              <li>
                <a
                  href={`#recon-${r.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  {r.txId}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title ops-wb-case-title-mono">{r.txId}</h1>
              <div className="ops-wb-case-labels">
                <Rail p={r.provider} />
                <Pill s={r.rec} />
                <Pill s={r.esc} />
                {(r.reasons ?? []).map((reason) => (
                  <Pill key={reason} s={reason} />
                ))}
                <span className="ops-wb-row-sub mono">{r.id}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{fmt(r.amt)}</span>
              <span className="ops-wb-case-aside-label">Provider transaction amount</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="recon-scope-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="recon-scope-title" className="ops-wb-card-title">
                    Provider settlement vs. internal ledger
                  </h2>
                  <p className="ops-wb-card-sub">
                    {formatRailText(r.provider)} ·{" "}
                    {r.created ? `Recorded ${dts(r.created)}` : "Automated ledger check"}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
                  {ui.can("ledger") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={() => ui.navigate("ledger")}
                    >
                      <ExternalLink size={13} /> Double-Entry Ledger
                    </button>
                  ) : null}
                  {ui.can("payments") ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={() => ui.navigate("payments")}
                    >
                      <ExternalLink size={13} /> Inbound Payments
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="ops-wb-facts">
                <WbFact label="Provider transaction amount" value={<span className="mono">{fmt(r.amt)}</span>} />
                <WbFact
                  label="Expected milestone amount"
                  value={<span className="mono">{expected != null ? fmt(expected) : "—"}</span>}
                />
                <WbFact
                  label="Net discrepancy (variance)"
                  value={<span className="mono">{varianceLabel}</span>}
                  tone={r.diff ? "danger" : r.diff === 0 ? "success" : undefined}
                />
                <WbFact
                  label="Clearing account code"
                  value={<span className="mono">{clearingAccountLabel(r.provider)}</span>}
                />
                <WbFact label="Linked milestone state" value={r.esc.replace(/_/g, " ")} />
                <WbFact label="Reconciliation verdict" value={r.rec} />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="recon-diag-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="recon-diag-title" className="ops-wb-card-title">
                    Reconciliation diagnostics
                  </h2>
                </div>
              </div>
              <div className="ops-wb-checks">
                <WbCheck tone={r.txId ? "ok" : "warn"} icon={ShieldCheck}>
                  {r.txId ? "Transaction Reference Present" : "Missing Transaction Reference"}
                </WbCheck>
                <WbCheck
                  tone={
                    r.rec === "MISMATCH" || r.rec === "FAILED"
                      ? "fail"
                      : r.rec === "MATCHED"
                        ? "ok"
                        : "warn"
                  }
                  icon={
                    r.rec === "MISMATCH" || r.rec === "FAILED" ? TriangleAlert : CheckCircle2
                  }
                >
                  {r.rec === "MISMATCH"
                    ? `Variance Detected (${fmt(r.diff ?? 0)})`
                    : r.rec === "FAILED"
                      ? "Payment Failed on Rail"
                      : r.rec === "MATCHED"
                        ? "Principal Amount Matches 1:1"
                        : "Awaiting Settlement Match"}
                </WbCheck>
                <WbCheck tone={r.rec === "PENDING" ? "warn" : "ok"} icon={CheckCircle2}>
                  {r.rec === "PENDING" ? "Pending Final Settlement" : `Verdict: ${r.rec}`}
                </WbCheck>
              </div>
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="recon-docs-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="recon-docs-title" className="ops-wb-card-title">
                    Settlement manifest &amp; ledger proof
                  </h2>
                  <p className="ops-wb-card-sub">Click a document to inspect it in the viewer.</p>
                </div>
              </div>
              <div className="ops-wb-doc-grid">
                <WbDoc
                  icon={FileText}
                  label="Provider Settlement CSV"
                  onClick={() => openReconEvidence(0)}
                />
                <WbDoc
                  icon={FileText}
                  label="Ledger Journal Audit"
                  onClick={() => openReconEvidence(1)}
                />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="recon-investigate-title">
              <div className="ops-wb-card-head">
                <h2 id="recon-investigate-title" className="ops-wb-card-title">
                  Settlement investigation
                </h2>
              </div>
              <p className="ops-wb-card-sub">
                Automated reconciliation compares Telebirr/CBE/M-Pesa manifests against internal custody
                ledger postings. Export the exception record or inspect the linked escrow and ledger
                entries below:
              </p>
              <WbNotice icon={Scale}>
                Variance diagnostics are recomputed from the provider rail and the double-entry journal.
              </WbNotice>
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="Reconciliation actions">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Investigation &amp; export</strong>
              <span>Download this exception or jump to the owning ledger, escrow or payments view.</span>
            </div>
            <div className="ops-wb-decision-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  downloadCsv(
                    `recon-${r.txId}`,
                    toCsv(
                      ["Recon ID", "Provider TX ID", "Provider", "Provider Amount Minor", "Diff Minor", "Escrow State", "Status"],
                      [[r.id, r.txId, r.provider, r.amt, r.diff ?? "", r.esc, r.rec]],
                    ),
                  )
                }
              >
                <Download size={14} /> Export Exception CSV
              </button>
              {ui.can("ledger") ? (
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle"
                  onClick={() => ui.navigate("ledger")}
                >
                  <BookOpen size={14} /> Inspect Ledger Journal
                </button>
              ) : null}
              {ui.can("escrow") ? (
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle"
                  onClick={() => ui.navigate("escrow")}
                >
                  <ExternalLink size={14} /> Hold / Inspect Escrow
                </button>
              ) : null}
              {ui.can("payments") ? (
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle"
                  onClick={() => ui.navigate("payments")}
                >
                  <ExternalLink size={14} /> Inbound Payments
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
          renderReconCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#reconciliation-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Reconciliation Workbench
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
                  icon={Scale}
                  title="This reconciliation record could not be found"
                  description="It may be outside the current status or rail filter. Return to the queue and search for it."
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
              <h1 className="page-title">Reconciliation Workbench</h1>
              <p className="ops-wb-sub">
                Side-by-side verification of Telebirr, CBE Birr &amp; M-Pesa settlement manifests against
                internal escrow custody
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
                <Download size={14} /> Export CSV
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Reconciliation summary">
            <WbKpi
              label="Exceptions"
              tone="danger"
              icon={TriangleAlert}
              value={String(exceptionCount)}
              foot="Variances &amp; unheld successes"
              chip={exceptionCount > 0 ? "Investigate" : "Clear"}
              chipTone={exceptionCount > 0 ? "danger" : "success"}
              active={recStatus === "EXCEPTION"}
              title="Filter to reconciliation exceptions (variances, unheld successes, stale pending)"
              onClick={() => setRecStatus((s) => (s === "EXCEPTION" ? "" : "EXCEPTION"))}
            />
            <WbKpi
              label="Matched"
              tone="success"
              icon={CheckCircle2}
              value={String(matchedCount)}
              foot="Verified against ledger"
              chip="Matched"
              chipTone="success"
              active={recStatus === "MATCHED"}
              title="Filter to reconciled matched rows"
              onClick={() => setRecStatus((s) => (s === "MATCHED" ? "" : "MATCHED"))}
            />
            <WbKpi
              label="Pending settlement"
              tone="warn"
              icon={RefreshCw}
              value={String(pendingCount)}
              foot="Awaiting rail confirmation"
              chip="Pending"
              chipTone="warn"
              active={recStatus === "PENDING"}
              title="Filter to pending settlement rows"
              onClick={() => setRecStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
            />
            <WbKpi
              label="Exception variance"
              tone="danger"
              icon={Scale}
              value={fmt(totalVarianceMinor)}
              foot="Absolute variance in exceptions"
              chip={totalVarianceMinor > 0 ? "Review" : "Balanced"}
              chipTone={totalVarianceMinor > 0 ? "danger" : "success"}
              title="Filter to reconciliation exceptions"
              onClick={() => {
                setRecStatus("EXCEPTION");
                if (pageExceptions[0]) setSelId(pageExceptions[0].id);
              }}
            />
          </div>

          {exceptionCount > 0 ? (
            <WbNotice
              tone="danger"
              icon={TriangleAlert}
              strong={`${exceptionCount} reconciliation exception(s) detected (${fmt(totalVarianceMinor)} total variance).`}
            >
              Select an exception to inspect reason flags, expected charge, and ledger posting status.
            </WbNotice>
          ) : null}

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search reconciliation records by provider transaction ID"
                placeholder="Search provider transaction ID…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={recStatus}
                onChange={setRecStatus}
                options={RECON_STATUSES}
                allLabel="All reconciliation statuses"
                label="Reconciliation status"
              />
              <FilterSelect
                value={provider}
                onChange={setProvider}
                options={RAILS}
                allLabel="Any rail"
                label="Provider"
                humanise={false}
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh reconciliation records"
                title="Refresh reconciliation records"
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
              heads={["Provider TX", "Rail", "Provider amount", "Expected", "Variance", "Verdict", "Escrow", ""]}
              foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="transactions" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <Empty
                      icon={Scale}
                      title="No provider transactions found"
                      description="Clear the search or change the reconciliation status and rail filters."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const expected =
                    r.expectedMinor ?? (r.diff != null ? r.amt - r.diff : null);
                  return (
                    <tr key={r.id} className="clickable" onClick={() => setSelId(r.id)}>
                      <td>
                        <div className="ops-wb-row-main ops-wb-row-main-mono">{r.txId}</div>
                        <div className="ops-wb-row-sub mono">{r.id}</div>
                      </td>
                      <td>
                        <Rail p={r.provider} />
                      </td>
                      <td className="ops-wb-amount">{fmt(r.amt)}</td>
                      <td className="ops-wb-cell-nowrap">
                        {expected != null ? fmt(expected) : "—"}
                      </td>
                      <td
                        className={`ops-wb-cell-nowrap ${
                          r.diff == null
                            ? "ops-wb-cell-muted"
                            : r.diff !== 0
                              ? "ops-wb-cell-danger"
                              : "ops-wb-cell-success"
                        }`}
                      >
                        {r.diff == null
                          ? "Awaiting verification"
                          : r.diff !== 0
                            ? `Diff: ${r.diff > 0 ? `+${fmt(r.diff)}` : fmt(r.diff)}`
                            : "Zero variance"}
                      </td>
                      <td>
                        <Pill s={r.rec} />
                        {(r.reasons ?? []).length ? (
                          <div className="ops-wb-row-sub">
                            {r.reasons!.map((reason) => (
                              <Pill key={reason} s={reason} />
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="ops-wb-cell-nowrap">{r.esc.replace(/_/g, " ")}</td>
                      <td className="ops-wb-action-cell">
                        <button
                          type="button"
                          className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelId(r.id);
                          }}
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </OpsTable>
          </div>
        </>
      )}
    </div>
  );
}
