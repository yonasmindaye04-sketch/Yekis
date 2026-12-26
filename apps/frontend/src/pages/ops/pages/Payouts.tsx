/* ────────────────────────────────────────────────────────────────────────
   Payouts.tsx — freelancer disbursement & rail settlement queue + case.
   GET /admin/payouts · POST /admin/payouts/:payoutId/settle
   Provides gross-to-net fee & ERCA WHT breakdown, beneficiary KYC/TIN checks,
   bank slip viewer, rail switching, auto-retry, hold, and confirm/fail tasks.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  Wallet,
  X,
} from "lucide-react";
import { dts, fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { PAYOUT_STATUSES, RAILS } from "../opsConst";
import type { Payout } from "../opsTypes";
import {
  Button,
  ConfirmActionModal,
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
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv } from "../opsExport";
import { WbCheck, WbDoc, WbFact, WbKpi, WbNotice } from "../components/workbench";

const PAYOUT_NOTES = [
  "Disbursement confirmed on provider rail; bank/mobile money reference recorded.",
  "Transfer rejected by provider rail (dormant/invalid account) — freelancer wallet re-credited.",
];

export default function Payouts({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();

  const [status, setStatus] = useState("");
  const [provider, setProvider] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);

  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmOutcome, setConfirmOutcome] = useState<"CONFIRMED" | "FAILED" | null>(null);

  const list = useListPage<Payout>(
    (p) => opsListApi.payouts({ ...p, status, provider }),
    25,
    [status, provider],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && (status || provider)) {
      setStatus("");
      setProvider("");
    }
  }, [focusId, rows, status, provider]);

  useEffect(() => {
    if (focusId && rows.some((r) => r.id === focusId)) return;
    if (selId && rows.length > 0 && !rows.some((r) => r.id === selId)) {
      setSelId(rows[0].id);
    } else if (rows.length === 0) {
      setSelId(null);
    }
  }, [rows, selId, focusId]);

  const sel = useMemo(() => rows.find((r) => r.id === selId) ?? null, [rows, selId]);

  useEffect(() => {
    setRef(sel?.ref ?? "");
    setReason("");
  }, [sel?.id, sel?.ref]);

  // Sensitive money controls fail closed while the signed-in staff identity
  // or permission matrix is unavailable. The backend still enforces the key.
  const canSettlePayout = Boolean(
    ui.account && ui.hasPermission("payouts.settle"),
  );

  const openConfirmSettle = (outcome: "CONFIRMED" | "FAILED") => {
    if (!sel || busy) return;
    const trimmedRef = ref.trim();
    const trimmedReason = reason.trim();
    if (outcome === "CONFIRMED" && trimmedRef.length < 4) {
      toast("Provider settlement reference must be at least 4 characters.");
      return;
    }
    if (outcome === "FAILED" && trimmedReason.length < 5) {
      toast("Failure reason must be at least 5 characters so the freelancer sees why.");
      return;
    }
    setConfirmOutcome(outcome);
  };

  const executeSettle = useCallback(
    async (outcome: "CONFIRMED" | "FAILED") => {
      if (!sel || busy) return;
      const trimmedRef = ref.trim();
      const trimmedReason = reason.trim();

      if (outcome === "CONFIRMED" && trimmedRef.length < 4) {
        toast("Provider settlement reference must be at least 4 characters.");
        return;
      }
      if (outcome === "FAILED" && trimmedReason.length < 5) {
        toast("Failure reason must be at least 5 characters so the freelancer sees why.");
        return;
      }

      setBusy(true);
      try {
        await opsApi.settlePayout(sel.id, {
          outcome,
          ref: outcome === "CONFIRMED" ? trimmedRef : undefined,
          reason:
            outcome === "FAILED"
              ? trimmedReason
              : trimmedReason.length >= 5
                ? trimmedReason
                : PAYOUT_NOTES[0],
        });

        toast(
          outcome === "CONFIRMED"
            ? `Payout ${sel.id} confirmed on ${sel.provider}.`
            : `Payout ${sel.id} marked failed — freelancer wallet re-credited.`,
        );
        setConfirmOutcome(null);
        setReason("");
        reload();
        ui.refreshBadges();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Payout settlement failed");
      } finally {
        setBusy(false);
      }
    },
    [sel, busy, ref, reason, reload, toast, ui],
  );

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

  const serverPendingPayouts = (list.extra as { pendingPayouts?: number } | null)?.pendingPayouts;
  const pendingOnPage = rows.filter(
    (p) => p.status === "PENDING" || p.status === "PROCESSING",
  ).length;
  const awaitingCount = typeof serverPendingPayouts === "number" ? serverPendingPayouts : pendingOnPage;
  const pendingVolume = rows
    .filter((p) => p.status === "PENDING" || p.status === "PROCESSING")
    .reduce((s, p) => s + p.net, 0);
  const confirmedVolume = rows
    .filter((p) => p.status === "CONFIRMED")
    .reduce((s, p) => s + p.net, 0);

  const closeCase = () => setSelId(null);

  const openDisbursementDocs = (idx: number, row: Payout | null = sel) => {
    if (!row) return;
    const g = row.gross ?? row.net;
    const fee = row.fee ?? Math.max(0, g - row.net);
    const wht = Math.max(0, g - fee - row.net);
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: `${row.provider}_DISBURSEMENT_VOUCHER`,
          k: "id-front",
          name: `${row.user.displayName} (${row.acct})`,
          doc: `Net Payable: ${fmt(row.net)} · Ref: ${row.ref ?? "PENDING"}`,
          tin: `Gross: ${fmt(g)} · Fee: ${fmt(fee)}`,
        },
        {
          id: "doc-2",
          t: "FREELANCER_WHT_RECEIPT_PREVIEW",
          k: "tin",
          name: `${row.user.displayName} · Fee & Tax Summary`,
          doc:
            wht > 0
              ? `Withheld Tax: ${fmt(wht)}`
              : `Platform Fee: ${fmt(fee)} · Withholding: Deferred (ETB 0)`,
          tin: `Account: ${row.user.email}`,
        },
      ],
      idx,
    );
  };

  const exportCsv = () =>
    downloadCsv(
      `yekis-payouts-page-${page}`,
      toCsv(
        ["Payout ID", "Freelancer", "Email", "Account", "Provider", "Reference", "Net Minor", "Status"],
        rows.map((p) => [
          p.id,
          p.user.displayName,
          p.user.email,
          p.acct,
          p.provider,
          p.ref ?? "",
          p.net,
          p.status,
        ]),
      ),
    );

  const renderPayoutCase = () => {
    if (!sel) return null;
    const p = sel;
    const gross = p.gross ?? p.net;
    const fee = p.fee ?? Math.max(0, gross - p.net);
    const wht = Math.max(0, gross - fee - p.net);
    const isTerminal =
      sel.status === "CONFIRMED" ||
      sel.status === "FAILED" ||
      sel.status === "REVERSED";
    const lockInputs = busy || isTerminal || !canSettlePayout;
    const kycTone =
      p.user.kycStatus === "VERIFIED"
        ? "ok"
        : p.user.kycStatus === "REJECTED"
          ? "fail"
          : "warn";
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#payouts-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  Payouts &amp; Disbursements
                </a>
              </li>
              <li>
                <a
                  href={`#payout-${p.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  {p.user.displayName}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title">
                {p.user.displayName} — {fmt(p.net)}
              </h1>
              <div className="ops-wb-case-labels">
                <Pill s={p.status} />
                <Rail p={p.provider} />
                <span className="ops-wb-row-sub mono">{p.id}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{fmt(p.net)}</span>
              <span className="ops-wb-case-aside-label">Net rail disbursement</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="payout-scope-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="payout-scope-title" className="ops-wb-card-title">
                    Gross-to-net breakdown &amp; destination
                  </h2>
                  <p className="ops-wb-card-sub">
                    Destination: <span className="mono">{p.acct}</span> · {p.user.email}
                    {p.created ? ` · Requested ${dts(p.created)}` : ""}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("users")}
                  >
                    <ExternalLink size={13} /> Beneficiary Profile
                  </button>
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("withholding")}
                  >
                    <ExternalLink size={13} /> WHT Schedule
                  </button>
                </div>
              </div>
              {p.err ? (
                <div className="ops-wb-note ops-wb-note-danger ops-wb-note-gap">
                  Rail Notice / Error: {p.err}
                </div>
              ) : null}
              <div className="ops-wb-facts">
                <WbFact label="Gross withdrawal" value={<span className="mono">{fmt(gross)}</span>} />
                <WbFact label="Platform fee deducted" value={<span className="mono">{fmt(fee)}</span>} />
                <WbFact
                  label="Withholding deducted"
                  value={<span className="mono">{wht > 0 ? fmt(wht) : "ETB 0 (Deferred)"}</span>}
                />
                <WbFact
                  label="Net rail disbursement"
                  value={<span className="mono">{fmt(p.net)}</span>}
                  tone="success"
                />
                <WbFact label="Destination account" value={<span className="mono">{p.acct}</span>} />
                <WbFact
                  label="Provider settlement ref"
                  value={<span className="mono">{p.ref ?? "Awaiting Confirmation"}</span>}
                />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="payout-checks-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="payout-checks-title" className="ops-wb-card-title">
                    Disbursement &amp; identity verification status
                  </h2>
                </div>
              </div>
              <div className="ops-wb-checks">
                <WbCheck tone={kycTone} icon={ShieldCheck}>
                  {p.user.kycStatus === "VERIFIED"
                    ? `${p.user.kycTier ?? "KYC"} Verified`
                    : `KYC: ${(p.user.kycStatus ?? "UNKNOWN").replace(/_/g, " ")}`}
                </WbCheck>
                <WbCheck tone={wht > 0 ? "ok" : "none"} icon={CheckCircle2}>
                  {wht > 0 ? `WHT Retained (${fmt(wht)})` : "Withholding Deferred (0%)"}
                </WbCheck>
                <WbCheck
                  tone={p.err ? "fail" : p.ref ? "ok" : "warn"}
                  icon={p.err ? TriangleAlert : CheckCircle2}
                >
                  {p.err
                    ? "Rail Error Reported"
                    : p.ref
                      ? `Provider Ref: ${p.ref}`
                      : "Awaiting Provider Reference"}
                </WbCheck>
                <WbCheck
                  tone={
                    sel.status === "CONFIRMED"
                      ? "ok"
                      : sel.status === "FAILED" || sel.status === "REVERSED"
                        ? "fail"
                        : "warn"
                  }
                  icon={CheckCircle2}
                >
                  Status: {p.status}
                </WbCheck>
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="payout-docs-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="payout-docs-title" className="ops-wb-card-title">
                    Disbursement voucher &amp; tax receipt
                  </h2>
                  <p className="ops-wb-card-sub">Click a document to inspect it in the viewer.</p>
                </div>
              </div>
              <div className="ops-wb-doc-grid">
                <WbDoc
                  icon={FileText}
                  label="Rail Disbursement Slip"
                  onClick={() => openDisbursementDocs(0, p)}
                />
                <WbDoc
                  icon={FileText}
                  label="Freelancer WHT Certificate"
                  onClick={() => openDisbursementDocs(1, p)}
                />
              </div>
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="payout-decision-guide-title">
              <div className="ops-wb-card-head">
                <h2 id="payout-decision-guide-title" className="ops-wb-card-title">
                  Rail settlement decision
                </h2>
              </div>
              <p className="ops-wb-card-sub">
                Confirming records the provider reference on the audit trail. Failing re-credits the
                gross amount back to the freelancer wallet.
              </p>
              {isTerminal ? (
                <WbNotice tone="info" icon={CheckCircle2}>
                  This payout is already {p.status} and can no longer be re-settled.
                </WbNotice>
              ) : null}
              {!canSettlePayout ? (
                <WbNotice tone="warn" icon={ShieldCheck}>
                  Settling requires the <strong>payouts.settle</strong> permission.
                </WbNotice>
              ) : null}
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="Payout decision">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-fields">
              <div>
                <label htmlFor="payout-ref-input" className="ops-wb-kyc-label">
                  Provider Reference / Bank Slip ID (min 4 chars)
                </label>
                <input
                  id="payout-ref-input"
                  className="inp mono"
                  disabled={lockInputs}
                  placeholder="e.g. TB-OUT-99412"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="payout-reason-input" className="ops-wb-kyc-label">
                  Failure Reason (required min 5 chars if failing)
                </label>
                <input
                  id="payout-reason-input"
                  className="inp"
                  disabled={lockInputs}
                  placeholder="Enter reason if failing transfer back to wallet…"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Decision</strong>
              <span>
                {isTerminal
                  ? `Already ${p.status} — settlement actions are locked.`
                  : "Enter a reference to confirm, or a reason to fail and re-credit."}
              </span>
            </div>
            <div className="ops-wb-decision-actions">
              <button
                type="button"
                className="btn btn-tone-danger"
                disabled={lockInputs}
                title={!canSettlePayout ? "Requires payouts.settle permission" : undefined}
                onClick={() => openConfirmSettle("FAILED")}
              >
                <X size={14} /> Fail &amp; Re-Credit Wallet
              </button>
              <button
                type="button"
                className="btn btn-tone-success"
                disabled={lockInputs}
                title={!canSettlePayout ? "Requires payouts.settle permission" : undefined}
                onClick={() => openConfirmSettle("CONFIRMED")}
              >
                <Check size={14} /> Confirm Disbursement
              </button>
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
          renderPayoutCase()
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#payouts-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Payouts &amp; Disbursements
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
                  icon={Wallet}
                  title="This payout could not be found"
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
              <h1 className="page-title">Payouts &amp; Disbursements Workbench</h1>
              <p className="ops-wb-sub">
                Inspect freelancer withdrawals, verify tax &amp; fee deductions, and settle transfers
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
                <Download size={14} /> Export CSV
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Payouts summary">
            <WbKpi
              label="Awaiting settlement"
              tone="warn"
              icon={Clock}
              value={String(awaitingCount)}
              foot="Pending or processing"
              chip={awaitingCount > 0 ? "Action" : "Clear"}
              chipTone={awaitingCount > 0 ? "warn" : "success"}
              active={status === "PENDING"}
              title="Filter to pending payouts awaiting settlement"
              onClick={() => setStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
            />
            <WbKpi
              label="Pending net (on page)"
              tone="danger"
              icon={Wallet}
              value={fmt(pendingVolume)}
              foot="Net value awaiting rail"
              chip="Pending"
              chipTone="neutral"
              title="Filter to pending payouts"
              onClick={() => setStatus("PENDING")}
            />
            <WbKpi
              label="Settled net (on page)"
              tone="success"
              icon={CheckCircle2}
              value={fmt(confirmedVolume)}
              foot="Confirmed on provider rail"
              chip="Confirmed"
              chipTone="success"
              active={status === "CONFIRMED"}
              title="Filter to confirmed settled payouts"
              onClick={() => setStatus((s) => (s === "CONFIRMED" ? "" : "CONFIRMED"))}
            />
            <WbKpi
              label="Total payouts"
              tone="info"
              icon={FileText}
              value={total.toLocaleString()}
              foot="Server total for this filter"
              chip={status === "" && provider === "" ? "All rails" : "Filtered"}
              chipTone="neutral"
              active={status === "" && provider === ""}
              title="Show all payouts across all rails"
              onClick={() => {
                setStatus("");
                setProvider("");
              }}
            />
          </div>

          {pendingOnPage ? (
            <WbNotice
              tone="warn"
              icon={Clock}
              strong={`${pendingOnPage} payout(s) awaiting disbursement on this page (${fmt(pendingVolume)}).`}
            >
              Select a payout to inspect deductions, enter a rail settlement reference, or fail &amp;
              re-credit back to wallet.
            </WbNotice>
          ) : null}

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search payouts by provider ref, payout account or freelancer email"
                placeholder="Search provider ref, payout account or freelancer email…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={status}
                onChange={setStatus}
                options={PAYOUT_STATUSES}
                allLabel="Any status"
                label="Payout status"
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
                aria-label="Refresh payouts"
                title="Refresh payouts"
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
              heads={["Freelancer", "Account", "Rail", "Net", "Reference", "Status", "Requested", ""]}
              foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="payouts" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <Empty
                      icon={Wallet}
                      title="No payouts found"
                      description="Clear the search or change the status and rail filters to inspect disbursements."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => setSelId(p.id)}>
                    <td>
                      <div className="ops-wb-row-main">{p.user.displayName}</div>
                      <div className="ops-wb-row-sub">{p.user.email}</div>
                    </td>
                    <td className="mono ops-wb-cell-nowrap">{p.acct}</td>
                    <td>
                      <Rail p={p.provider} />
                    </td>
                    <td className="ops-wb-amount">{fmt(p.net)}</td>
                    <td className="mono ops-wb-cell-nowrap">{p.ref ?? "—"}</td>
                    <td>
                      <Pill s={p.status} />
                    </td>
                    <td className="ops-wb-cell-nowrap">{p.created ? dts(p.created) : "—"}</td>
                    <td className="ops-wb-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelId(p.id);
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
        open={confirmOutcome !== null && sel !== null}
        title={
          confirmOutcome === "CONFIRMED"
            ? "Confirm Payout Disbursement"
            : "Fail Payout & Re-Credit Wallet"
        }
        description={
          sel
            ? confirmOutcome === "CONFIRMED"
              ? `Mark payout ${sel.id} to ${sel.user.displayName} as CONFIRMED on ${sel.provider}.`
              : `Mark payout ${sel.id} as FAILED and re-credit ${fmt(sel.gross ?? sel.net)} to ${sel.user.displayName}'s wallet.`
            : undefined
        }
        amountEtb={sel ? fmt(confirmOutcome === "CONFIRMED" ? sel.net : (sel.gross ?? sel.net)) : undefined}
        summaryRows={
          sel
            ? [
                { label: "Provider & Account", value: `${sel.provider} · ${sel.acct}` },
                {
                  label: confirmOutcome === "CONFIRMED" ? "Settlement Reference" : "Failure Reason",
                  value: confirmOutcome === "CONFIRMED" ? ref.trim() : reason.trim(),
                },
              ]
            : undefined
        }
        confirmLabel={
          confirmOutcome === "CONFIRMED" ? "Execute Disbursement Confirmation" : "Fail & Re-Credit Wallet"
        }
        tone={confirmOutcome === "FAILED" ? "danger" : "success"}
        loading={busy}
        onConfirm={() => {
          if (confirmOutcome) void executeSettle(confirmOutcome);
        }}
        onCancel={() => !busy && setConfirmOutcome(null)}
      />
    </div>
  );
}
