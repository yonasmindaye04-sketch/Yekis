/**
 * WithholdingReports.tsx — Ethiopian Revenues & Customs Authority (ERCA/MOR)
 * Withholding Tax (Form WHT-03) filing & CSV export workbench.
 * Backed strictly by `opsApi.withholdingReports()` and `opsApi.fileWithholdingReport()`,
 * without synthetic contractor splits or stubbed local toggles.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck,
  FileText,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { dt, fmt, opsApi } from "../opsApi";
import {
  Button,
  ConfirmActionModal,
  Empty,
  ErrorBox,
  LoadingBox,
  OpsTable,
  Pager,
  Pill,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { dateOnly, downloadCsv, toCsv } from "../opsExport";
import { WbCheck, WbFact, WbKpi, WbNotice } from "../components/workbench";

interface WithholdingReport {
  id: string;
  periodMonth: string;
  totalWithholdingMinor: number;
  transactionCount: number;
  eraReferenceNumber: string | null;
  filedAt: string | null;
}

export default function WithholdingReports({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();

  const [rows, setRows] = useState<WithholdingReport[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [whtEnabled, setWhtEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selId, setSelId] = useState<string | null>(focusId ?? null);
  const [eraRefInput, setEraRefInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmFileOpen, setConfirmFileOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = (await opsApi.withholdingReports({ page, limit: 25 })) as {
        items?: WithholdingReport[];
        total?: number;
        totalPages?: number;
        withholdingEnabled?: boolean;
      };
      const items = (res.items ?? []) as WithholdingReport[];
      setRows(items);
      setTotal(res.total ?? items.length);
      setTotalPages(Math.max(1, res.totalPages ?? 1));
      if (typeof res.withholdingEnabled === "boolean") {
        setWhtEnabled(res.withholdingEnabled);
      }
      setSelId((cur) => {
        if (focusId && items.some((r) => r.id === focusId)) return focusId;
        if (cur && items.some((r) => r.id === cur)) return cur;
        return null;
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to load ERCA withholding reports";
      setError(msg);
      toast(msg);
    } finally {
      setLoading(false);
    }
  }, [page, focusId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const sel = useMemo(() => rows.find((r) => r.id === selId) ?? null, [rows, selId]);

  useEffect(() => {
    setEraRefInput(sel?.eraReferenceNumber ?? "");
  }, [sel?.id, sel?.eraReferenceNumber]);

  const openConfirmFile = () => {
    if (!sel || busy) return;
    if (eraRefInput.trim().length < 4) {
      toast("Enter the official ERA / MOR filing reference number (min 4 characters).");
      return;
    }
    setConfirmFileOpen(true);
  };

  const fileWithEra = async () => {
    if (!sel || busy) return;
    const value = eraRefInput.trim();
    if (value.length < 4) {
      toast("Enter the official ERA / MOR filing reference number (min 4 characters).");
      return;
    }
    setBusy(true);
    try {
      await opsApi.fileWithholdingReport(sel.id, value);
      toast(`Tax period ${sel.periodMonth} marked as filed with ERA (${value}).`);
      setConfirmFileOpen(false);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not file withholding report");
    } finally {
      setBusy(false);
    }
  };

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={() => void load()} />;

  const totalLiability = rows.reduce((s, r) => s + r.totalWithholdingMinor, 0);
  const unfiledCount = rows.filter((r) => !r.filedAt).length;
  const filedCount = rows.filter((r) => Boolean(r.filedAt)).length;
  const totalTxCount = rows.reduce((s, r) => s + r.transactionCount, 0);

  const closeCase = () => setSelId(null);

  const exportPeriodsCsv = () =>
    downloadCsv(
      "yekis-erca-withholding-periods",
      toCsv(
        [
          "Report ID",
          "Period Month",
          "Withheld Minor",
          "Transaction Count",
          "ERA Reference",
          "Filed At",
        ],
        rows.map((r) => [
          r.id,
          r.periodMonth,
          r.totalWithholdingMinor,
          r.transactionCount,
          r.eraReferenceNumber ?? "",
          r.filedAt ? dateOnly(r.filedAt) : "",
        ]),
      ),
    );

  const renderReportCase = (r: WithholdingReport) => {
    const regimeLabel =
      r.totalWithholdingMinor > 0
        ? `${fmt(r.totalWithholdingMinor)} withheld (GL 2050)`
        : whtEnabled
          ? "ETB 0 withheld in period"
          : "ETB 0 (Withholding deferred, 0%)";
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#wht-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  ERCA Withholding Tax (WHT)
                </a>
              </li>
              <li>
                <a
                  href={`#wht-${r.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  Period {r.periodMonth}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title">Withholding Return — {r.periodMonth}</h1>
              <div className="ops-wb-case-labels">
                <Pill s={r.filedAt ? "CONFIRMED" : "PENDING"} />
                <span className="ops-wb-chip">ERCA Form WHT-03</span>
                <span className="ops-wb-row-sub mono">{r.id}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{fmt(r.totalWithholdingMinor)}</span>
              <span className="ops-wb-case-aside-label">Total WHT remittance</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="wht-scope-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="wht-scope-title" className="ops-wb-card-title">
                    Period remittance &amp; filing position
                  </h2>
                  <p className="ops-wb-card-sub">
                    {r.filedAt
                      ? `Filed on ${dt(r.filedAt)} · ERA Reference: ${r.eraReferenceNumber}`
                      : "Due by the 30th of the following month per Ethiopian Federal Income Tax Proclamation"}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("ledger")}
                  >
                    <ExternalLink size={13} /> Account 2050 Ledger
                  </button>
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("payouts")}
                  >
                    <ExternalLink size={13} /> Source Payouts
                  </button>
                </div>
              </div>
              <div className="ops-wb-facts">
                <WbFact
                  label="Total WHT remittance"
                  value={<span className="mono">{fmt(r.totalWithholdingMinor)}</span>}
                />
                <WbFact label="Withholding tax regime" value={<span className="mono">{regimeLabel}</span>} />
                <WbFact label="Withheld payout count" value={<span className="mono">{r.transactionCount} payouts</span>} />
                <WbFact
                  label="ERA filing reference"
                  value={<span className="mono">{r.eraReferenceNumber ?? "Pending Submission"}</span>}
                />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="wht-audit-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="wht-audit-title" className="ops-wb-card-title">
                    Period audit &amp; filing status
                  </h2>
                </div>
              </div>
              <div className="ops-wb-checks">
                <WbCheck tone="ok" icon={ShieldCheck}>
                  Aggregated from Account 2050 Remittances
                </WbCheck>
                <WbCheck
                  tone={r.filedAt ? "ok" : "warn"}
                  icon={r.filedAt ? CheckCircle2 : TriangleAlert}
                >
                  {r.filedAt
                    ? `ERA Receipt Recorded (${r.eraReferenceNumber})`
                    : "Awaiting ERA E-Tax Filing"}
                </WbCheck>
              </div>
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="wht-guide-title">
              <div className="ops-wb-card-head">
                <h2 id="wht-guide-title" className="ops-wb-card-title">
                  Filing guidance
                </h2>
              </div>
              <p className="ops-wb-card-sub">
                Record the official ERA / MOR reference after filing the return. Filed periods are locked
                from re-filing and can be exported as a period summary CSV.
              </p>
              {!r.filedAt ? (
                <WbNotice tone="warn" icon={TriangleAlert}>
                  This period is still awaiting an ERA filing reference.
                </WbNotice>
              ) : (
                <WbNotice tone="success" icon={CheckCircle2}>
                  This period is filed with reference{" "}
                  <strong>{r.eraReferenceNumber}</strong>.
                </WbNotice>
              )}
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="Withholding filing decision">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-fields">
              {!r.filedAt ? (
                <div>
                  <label className="ops-wb-kyc-label" htmlFor="era-ref-input">
                    ERA / MOR Official Filing Reference Number
                  </label>
                  <input
                    id="era-ref-input"
                    className="inp mono"
                    placeholder="e.g. ERCA-WH-202610-90412"
                    value={eraRefInput}
                    onChange={(e) => setEraRefInput(e.target.value)}
                  />
                </div>
              ) : null}
            </div>
          </div>
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Record ERA filing receipt &amp; export return</strong>
              <span>
                {r.filedAt
                  ? "Filing is complete; export the period summary for your records."
                  : "Enter the official reference before marking the period as filed."}
              </span>
            </div>
            <div className="ops-wb-decision-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() =>
                  downloadCsv(
                    `erca-wht-${r.periodMonth}`,
                    toCsv(
                      [
                        "Period",
                        "Report ID",
                        "Total Withheld Minor",
                        "Transactions",
                        "ERA Reference",
                        "Filed At",
                      ],
                      [
                        [
                          r.periodMonth,
                          r.id,
                          r.totalWithholdingMinor,
                          r.transactionCount,
                          r.eraReferenceNumber ?? "UNFILED",
                          r.filedAt ? dateOnly(r.filedAt) : "UNFILED",
                        ],
                      ],
                    ),
                  )
                }
              >
                <Download size={14} /> Export Period Summary CSV
              </button>
              {!r.filedAt ? (
                <button
                  type="button"
                  className="btn btn-tone-success"
                  disabled={busy || eraRefInput.trim().length < 4}
                  onClick={openConfirmFile}
                >
                  <FileCheck size={14} /> Mark Filed with ERA Reference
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
          renderReportCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#wht-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      ERCA Withholding Tax (WHT)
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
                  title="This withholding period could not be found"
                  description="Return to the queue and refresh to check the latest filings."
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
              <h1 className="page-title">ERCA Withholding Tax (WHT)</h1>
              <p className="ops-wb-sub">
                {whtEnabled
                  ? "Monthly Ethiopian Revenues & Customs Authority remittances and return filings"
                  : "Monthly Ethiopian Revenues & Customs Authority remittances — withholding currently deferred (0%)"}
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportPeriodsCsv}>
                <Download size={14} /> Export CSV
              </Button>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                <RefreshCw size={14} /> Refresh
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Withholding summary">
            <WbKpi
              label="Total WHT Liability"
              tone="info"
              icon={ShieldCheck}
              value={fmt(totalLiability)}
              foot="Aggregated from periodic returns"
              chip="GL 2050"
              chipTone="info"
              title="Inspect Account 2050 in Ledger"
              onClick={() => ui.navigate("ledger")}
            />
            <WbKpi
              label="Pending Tax Filings"
              tone="warn"
              icon={TriangleAlert}
              value={String(unfiledCount)}
              foot="Periods awaiting ERA reference"
              chip={unfiledCount > 0 ? "File" : "Clear"}
              chipTone={unfiledCount > 0 ? "warn" : "success"}
              title="Select unfiled tax period"
              onClick={() => {
                const unfiled = rows.find((r) => !r.filedAt);
                if (unfiled) setSelId(unfiled.id);
              }}
            />
            <WbKpi
              label="Filed Tax Periods"
              tone="success"
              icon={CheckCircle2}
              value={`${filedCount} / ${rows.length}`}
              foot="Filed in this view"
              chip="Filed"
              chipTone="success"
              title="Select most recent filed tax period"
              onClick={() => {
                const filed = rows.find((r) => Boolean(r.filedAt));
                if (filed) setSelId(filed.id);
              }}
            />
            <WbKpi
              label="Withholding Transactions"
              tone="violet"
              icon={FileText}
              value={String(totalTxCount)}
              foot="Payouts in this view"
              chip="Payouts"
              chipTone="neutral"
              title="Open Payouts & Disbursements Workbench"
              onClick={() => ui.navigate("payouts")}
            />
          </div>

          {error ? (
            <WbNotice tone="danger" icon={TriangleAlert}>
              {error}
            </WbNotice>
          ) : null}

          <div className="ops-wb-queue">
            <OpsTable
              bare
              heads={["Tax period", "Transactions", "Total withheld", "ERA reference", "Filed", "Status", ""]}
              foot={<Pager page={page} pages={totalPages} total={total} onPage={setPage} unit="periods" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty
                      icon={FileText}
                      title="No withholding periods found"
                      description="Periods appear after withholding is recorded. Refresh to check the latest filings."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setSelId(r.id)}>
                    <td>
                      <div className="ops-wb-row-main">Period {r.periodMonth}</div>
                      <div className="ops-wb-row-sub mono">{r.id}</div>
                    </td>
                    <td className="ops-wb-cell-nowrap">{r.transactionCount} payouts</td>
                    <td className="ops-wb-amount">{fmt(r.totalWithholdingMinor)}</td>
                    <td className="mono ops-wb-cell-nowrap">{r.eraReferenceNumber ?? "Unfiled"}</td>
                    <td className="ops-wb-cell-nowrap">
                      {r.filedAt ? dt(r.filedAt) : "Not filed"}
                    </td>
                    <td>
                      <Pill s={r.filedAt ? "CONFIRMED" : "PENDING"} />
                    </td>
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
                ))
              )}
            </OpsTable>
          </div>
        </>
      )}

      <ConfirmActionModal
        open={confirmFileOpen && sel !== null}
        title="Confirm ERCA / MOR Tax Period Filing"
        description={
          sel
            ? `Record official filing reference "${eraRefInput.trim()}" for WHT period ${sel.periodMonth}.`
            : undefined
        }
        amountEtb={sel ? fmt(sel.totalWithholdingMinor) : undefined}
        summaryRows={
          sel
            ? [
                { label: "Tax Period", value: sel.periodMonth },
                { label: "Withheld Payout Count", value: String(sel.transactionCount) },
                { label: "ERA Reference", value: eraRefInput.trim() },
              ]
            : undefined
        }
        confirmLabel="Mark Period as Filed"
        tone="success"
        loading={busy}
        onConfirm={() => void fileWithEra()}
        onCancel={() => !busy && setConfirmFileOpen(false)}
      />
    </div>
  );
}
