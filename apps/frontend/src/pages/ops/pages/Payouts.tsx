/* ────────────────────────────────────────────────────────────────────────
   Payouts.tsx — split-pane freelancer disbursement & rail settlement workbench.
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
  Eye,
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
  Banner,
  Card,
  ConfirmActionModal,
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
  useToast,
  Button,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv } from "../opsExport";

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
    if (rows.length > 0 && (!selId || !rows.some((r) => r.id === selId))) {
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

  const grossAmt = sel ? (sel.gross ?? sel.net) : 0;
  const platformFeeAmt = sel ? (sel.fee ?? Math.max(0, grossAmt - sel.net)) : 0;
  const whtAmt = sel ? Math.max(0, grossAmt - platformFeeAmt - sel.net) : 0;

  const openDisbursementDocs = (idx: number) => {
    if (!sel) return;
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: `${sel.provider}_DISBURSEMENT_VOUCHER`,
          k: "id-front",
          name: `${sel.user.displayName} (${sel.acct})`,
          doc: `Net Payable: ${fmt(sel.net)} · Ref: ${sel.ref ?? "PENDING"}`,
          tin: `Gross: ${fmt(grossAmt)} · Fee: ${fmt(platformFeeAmt)}`,
        },
        {
          id: "doc-2",
          t: "FREELANCER_WHT_RECEIPT_PREVIEW",
          k: "tin",
          name: `${sel.user.displayName} · Fee & Tax Summary`,
          doc:
            whtAmt > 0
              ? `Withheld Tax: ${fmt(whtAmt)}`
              : `Platform Fee: ${fmt(platformFeeAmt)} · Withholding: Deferred (ETB 0)`,
          tin: `Account: ${sel.user.email}`,
        },
      ],
      idx,
    );
  };

  return (
    <div className="fade">
      <PageHead
        title="Payouts & Disbursements Workbench"
        sub="Inspect freelancer withdrawals, verify tax & fee deductions, and settle transfers"
        right={
          <Button
            variant="outline"
            size="sm"
            disabled={rows.length === 0}
            onClick={() =>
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
              )
            }
          >
            <Download size={14} /> Export CSV
          </Button>
        }
      />

      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Awaiting settlement"
          v={String(awaitingCount)}
          warn={awaitingCount > 0}
          active={status === "PENDING"}
          title="Filter to pending payouts awaiting settlement"
          onClick={() => setStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
        />
        <Kv
          k="Pending net (on page)"
          v={fmt(pendingVolume)}
          title="Filter to pending payouts"
          onClick={() => setStatus("PENDING")}
        />
        <Kv
          k="Settled net (on page)"
          v={fmt(confirmedVolume)}
          active={status === "CONFIRMED"}
          title="Filter to confirmed settled payouts"
          onClick={() => setStatus((s) => (s === "CONFIRMED" ? "" : "CONFIRMED"))}
        />
        <Kv
          k="Total payouts"
          v={total.toLocaleString()}
          active={status === "" && provider === ""}
          title="Show all payouts across all rails"
          onClick={() => {
            setStatus("");
            setProvider("");
          }}
        />
      </div>

      {pendingOnPage ? (
        <Banner
          tone="b-amber"
          icon={Clock}
          strong={`${pendingOnPage} payout(s) awaiting disbursement on this page (${fmt(pendingVolume)}).`}
          rest="Select a payout below to inspect deductions, enter a rail settlement reference, or fail & re-credit back to wallet."
        />
      ) : null}

      <div className="filters" style={{ marginTop: 14 }}>
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search payouts by provider ref, payout account or freelancer email"
            placeholder="Search provider ref, payout account or freelancer email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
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
        <Button variant="outline" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {rows.length === 0 ? (
        <Card>
          <Empty
            icon={Wallet}
            title="No payouts found"
            description="Clear the search or change the status and rail filters to inspect disbursements."
          />
        </Card>
      ) : (
        <div className="queue-wrap">
          <div className="queue-list">
            {rows.map((p) => {
              const active = sel?.id === p.id;
              return (
                <button
                  type="button"
                  key={p.id}
                  className={`queue-item ${active ? "active" : ""}`}
                  onClick={() => setSelId(p.id)}
                >
                  <div className="qi-top">
                    <div>
                      <div className="qi-name">{p.user.displayName}</div>
                      <div className="qi-sub mono">{p.acct}</div>
                    </div>
                    <Pill s={p.status} />
                  </div>
                  <div className="qi-foot">
                    <Rail p={p.provider} />
                    <span>·</span>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {fmt(p.net)}
                    </span>
                    {p.ref ? (
                      <>
                        <span>·</span>
                        <span className="mono">{p.ref}</span>
                      </>
                    ) : null}
                  </div>
                </button>
              );
            })}
            <Pager page={page} pages={pages} total={total} onPage={setPage} unit="payouts" />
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
                    <Rail p={sel.provider} />
                    <Pill s={sel.status} />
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
                    {sel.user.displayName} — {fmt(sel.net)}
                  </h3>
                  <div style={{ fontSize: 12.5, color: "var(--ops-text-2)" }}>
                    Destination: <span className="mono">{sel.acct}</span> · {sel.user.email}
                    {sel.created ? ` · Requested ${dts(sel.created)}` : ""}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn btn-tone-info btn-subtle btn-sm" onClick={() => ui.navigate("users")}>
                    <ExternalLink size={13} /> Beneficiary Profile
                  </button>
                  <button className="btn btn-tone-info btn-subtle btn-sm" onClick={() => ui.navigate("withholding")}>
                    <ExternalLink size={13} /> WHT Schedule
                  </button>
                </div>
              </div>

              {sel.err ? (
                <div
                  style={{
                    marginTop: 12,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--ops-panel)",
                    border: "1px solid var(--ops-border)",
                    color: "var(--ops-red)",
                    fontSize: 12.5,
                    fontWeight: 700,
                  }}
                >
                  Rail Notice / Error: {sel.err}
                </div>
              ) : null}

              <div className="info-grid">
                <div className="info-cell">
                  <div className="k">Gross Withdrawal</div>
                  <div className="v mono">{fmt(grossAmt)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Platform Fee Deducted</div>
                  <div className="v mono">{fmt(platformFeeAmt)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Withholding Deducted</div>
                  <div className="v mono">{whtAmt > 0 ? fmt(whtAmt) : "ETB 0 (Deferred)"}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Net Rail Disbursement</div>
                  <div className="v mono" style={{ color: "var(--ops-green)" }}>
                    {fmt(sel.net)}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Destination Account</div>
                  <div className="v mono">{sel.acct}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Provider Settlement Ref</div>
                  <div className="v mono">{sel.ref ?? "Awaiting Confirmation"}</div>
                </div>
              </div>

              <div className="sec-title" style={{ marginBottom: 8 }}>
                Disbursement &amp; Identity Verification Status
              </div>
              <div className="checks-row">
                <span
                  className={`check ${
                    sel.user.kycStatus === "VERIFIED"
                      ? "pass"
                      : sel.user.kycStatus === "REJECTED"
                        ? "fail"
                        : "warn"
                  }`}
                >
                  <ShieldCheck size={13} />{" "}
                  {sel.user.kycStatus === "VERIFIED"
                    ? `${sel.user.kycTier ?? "KYC"} Verified`
                    : `KYC: ${(sel.user.kycStatus ?? "UNKNOWN").replace(/_/g, " ")}`}
                </span>
                <span className={`check ${whtAmt > 0 ? "pass" : "none"}`}>
                  <CheckCircle2 size={13} />{" "}
                  {whtAmt > 0 ? `WHT Retained (${fmt(whtAmt)})` : "Withholding Deferred (0%)"}
                </span>
                <span className={`check ${sel.err ? "fail" : sel.ref ? "pass" : "warn"}`}>
                  {sel.err ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}
                  {sel.err
                    ? "Rail Error Reported"
                    : sel.ref
                      ? `Provider Ref: ${sel.ref}`
                      : "Awaiting Provider Reference"}
                </span>
                <span
                  className={`check ${
                    sel.status === "CONFIRMED"
                      ? "pass"
                      : sel.status === "FAILED" || sel.status === "REVERSED"
                        ? "fail"
                        : "warn"
                  }`}
                >
                  <CheckCircle2 size={13} /> Status: {sel.status}
                </span>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Disbursement Voucher & Tax Receipt (Click to Inspect)
                </div>
                <div className="doc-tiles">
                  <button type="button" className="doc-tile" onClick={() => openDisbursementDocs(0)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">Rail Disbursement Slip</div>
                    <div className="dt-tag">
                      <Eye size={10} /> Inspect
                    </div>
                  </button>
                  <button type="button" className="doc-tile" onClick={() => openDisbursementDocs(1)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">Freelancer WHT Certificate</div>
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
                  Rail Settlement Decision
                </div>

                {(() => {
                  const isTerminal =
                    sel.status === "CONFIRMED" ||
                    sel.status === "FAILED" ||
                    sel.status === "REVERSED";
                  const lockInputs = busy || isTerminal || !canSettlePayout;
                  return (
                    <>
                      <div className="grid g2" style={{ gap: 10, marginBottom: 10 }}>
                        <div className="fld">
                          <label htmlFor="payout-ref-input" className="lbl">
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
                        <div className="fld">
                          <label htmlFor="payout-reason-input" className="lbl">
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

                      <div className="action-bar" style={{ flexWrap: "wrap", gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-tone-success"
                          disabled={lockInputs}
                          title={!canSettlePayout ? "Requires payouts.settle permission" : undefined}
                          onClick={() => openConfirmSettle("CONFIRMED")}
                        >
                          <Check size={14} /> Confirm Disbursement
                        </button>
                        <button
                          type="button"
                          className="btn btn-tone-danger"
                          disabled={lockInputs}
                          title={!canSettlePayout ? "Requires payouts.settle permission" : undefined}
                          onClick={() => openConfirmSettle("FAILED")}
                        >
                          <X size={14} /> Fail &amp; Re-Credit Wallet
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            </Card>
          ) : null}
        </div>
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
              : `Mark payout ${sel.id} as FAILED and re-credit ${fmt(grossAmt)} to ${sel.user.displayName}'s wallet.`
            : undefined
        }
        amountEtb={sel ? fmt(confirmOutcome === "CONFIRMED" ? sel.net : grossAmt) : undefined}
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
