/* ────────────────────────────────────────────────────────────────────────
   Receipts.tsx — wallet top-up review queue and case workspace.

   Approve, reject or flag a manual transfer. Flagging raises a
   STAFF_FLAGGED TransactionFlag that then surfaces under Risk & Fraud.
   GET  /wallet/topups/queue
   POST /wallet/topups/:id/approve · /reject · /flag
   ──────────────────────────────────────────────────────────────────────── */

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  Search,
  TriangleAlert,
  WalletCards,
  XCircle,
} from "lucide-react";
import { dt, fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { TOPUP_STATUSES } from "../opsConst";
import type { RawTopUpItem } from "../opsBackend";
import {
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  Pill,
  Rail,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { WbCheck, WbFact, WbKpi, WbNotice } from "../components/workbench";

/**
 * Which rows the review actions apply to.
 *
 * PENDING is fresh work; FLAGGED is a hold that compliance has to finish —
 * clearing a false positive credits the transfer, dismissing it rejects it.
 * Anything else is already settled and must not be re-decided.
 */
function isDecidable(status: string): boolean {
  return status === "PENDING" || status === "FLAGGED";
}

type ReceiptDialogState =
  | { kind: "APPROVED"; row: RawTopUpItem }
  | { kind: "REJECTED"; row: RawTopUpItem }
  | { kind: "FLAG"; row: RawTopUpItem }
  | null;

export default function Receipts({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [status, setStatus] = useState("PENDING");
  const [openId, setOpenId] = useState<string | null>(focusId ?? null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ReceiptDialogState>(null);

  const list = useListPage<RawTopUpItem>(
    (p) => opsListApi.topUps({ ...p, status }),
    25,
    [status],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setOpenId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && status !== "") {
      setStatus("");
    }
  }, [focusId, rows, status]);

  const sel = openId ? rows.find((r) => r.id === openId) ?? null : null;

  const handleModalConfirm = async ({ values }: { values: Record<string, string> }) => {
    if (!dialog) return;
    setBusyId(dialog.row.id);
    try {
      if (dialog.kind === "APPROVED") {
        await opsApi.reviewTopUp(dialog.row.id, "APPROVED");
        toast("Top-up approved and wallet credited.");
      } else if (dialog.kind === "REJECTED") {
        await opsApi.reviewTopUp(dialog.row.id, "REJECTED", values.reason);
        toast("Top-up rejected.");
      } else {
        await opsApi.flagTopUp(dialog.row.id, values.reason);
        toast("Flagged for AML review — see Risk & Fraud.");
      }
      setDialog(null);
      setOpenId(null);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const openReceipt = async (row: RawTopUpItem) => {
    try {
      const { url } = await opsApi.topUpReceiptUrl(row.id);
      ui.openViewer(
        [
          {
            id: row.id,
            t: `Receipt — ${row.user.email} · ${fmt(row.amountMinor)} · ${row.provider} (Ref: ${row.referenceNumber || row.id})`,
            k: "receipt",
            url,
            createdAt: dt(row.createdAt),
          },
        ],
        0,
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "No receipt available");
    }
  };

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const pending = rows.filter((r) => r.status === "PENDING");
  const pendingValue = pending.reduce((s, r) => s + r.amountMinor, 0);
  const missingReceiptCount = rows.filter((r) => !r.receiptImagePath).length;

  const openCase = (id: string) => {
    setOpenId(id);
  };

  const renderReceiptCase = (r: RawTopUpItem) => (
    <div className="ops-wb-case">
      <header className="ops-wb-case-head">
        <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
          <ol>
            <li>
              <a
                href="#receipts-queue"
                onClick={(event) => {
                  event.preventDefault();
                  setOpenId(null);
                }}
              >
                Receipt Reviews
              </a>
            </li>
            <li>
              <a
                href={`#receipt-${r.id}`}
                aria-current="page"
                onClick={(event) => event.preventDefault()}
              >
                {r.referenceNumber ? `Ref ${r.referenceNumber}` : r.id}
              </a>
            </li>
          </ol>
        </nav>
        <div className="ops-wb-case-title-row">
          <div className="ops-wb-case-heading">
            <h1 className="ops-wb-case-title">{r.user.email}</h1>
            <div className="ops-wb-case-labels">
              <Pill s={r.status} />
              <Rail p={r.provider} />
              <span className="ops-wb-row-sub mono">{r.user.ucid}</span>
            </div>
          </div>
          <div className="ops-wb-case-aside">
            <span className="ops-wb-case-aside-value">{fmt(r.amountMinor)}</span>
            <span className="ops-wb-case-aside-label">Transfer amount</span>
          </div>
        </div>
      </header>

      <div className="ops-wb-case-grid">
        <div className="ops-wb-case-main">
          <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="receipt-scope-title">
            <div className="ops-wb-card-head">
              <div>
                <h2 id="receipt-scope-title" className="ops-wb-card-title">
                  Transfer scope &amp; evidence
                </h2>
                <p className="ops-wb-card-sub">
                  Manual bank or mobile-money top-up awaiting wallet credit verification.
                </p>
              </div>
              {r.receiptImagePath ? (
                <div className="ops-wb-card-actions">
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => void openReceipt(r)}
                  >
                    <Eye size={13} /> Inspect receipt
                  </button>
                </div>
              ) : null}
            </div>
            <div className="ops-wb-facts">
              <WbFact label="Payer" value={r.user.email} sub={r.user.ucid} />
              <WbFact label="Rail / provider" value={<Rail p={r.provider} />} />
              <WbFact label="Reference number" value={r.referenceNumber || "Not provided"} />
              <WbFact label="Submitted" value={dt(r.createdAt)} />
              <WbFact
                label="Receipt evidence"
                value={r.receiptImagePath ? "Receipt image attached" : "No receipt image"}
                sub={
                  r.receiptImagePath
                    ? "Inspect before approving"
                    : "Normal for automatic checkout top-ups"
                }
                tone={r.receiptImagePath ? "info" : undefined}
              />
              <WbFact
                label="Decision state"
                value={r.status.replace(/_/g, " ")}
                sub={isDecidable(r.status) ? "Awaiting review" : "Already settled"}
                tone={isDecidable(r.status) ? "warn" : undefined}
              />
            </div>
            {r.rejectionReason ? (
              <div className="ops-wb-note ops-wb-note-danger ops-wb-note-gap">
                <strong>Rejection / flag note:</strong> {r.rejectionReason}
              </div>
            ) : null}
          </section>

          <section className="ops-wb-card" aria-labelledby="receipt-checks-title">
            <div className="ops-wb-card-head">
              <h2 id="receipt-checks-title" className="ops-wb-card-title">
                Verification checklist
              </h2>
            </div>
            <div className="ops-wb-checks">
              <WbCheck
                tone={r.receiptImagePath ? "ok" : "none"}
                icon={r.receiptImagePath ? CheckCircle2 : TriangleAlert}
              >
                {r.receiptImagePath ? "Receipt attached" : "No receipt image attached"}
              </WbCheck>
              <WbCheck
                tone={
                  r.status === "PENDING"
                    ? "ok"
                    : r.status === "FLAGGED"
                      ? "warn"
                      : "none"
                }
              >
                {r.status === "PENDING"
                  ? "Fresh pending review"
                  : r.status === "FLAGGED"
                    ? "Compliance hold active"
                    : "Settled on the audit log"}
              </WbCheck>
              <WbCheck tone={r.userHistory.rejectedCount > 0 ? "warn" : "ok"}>
                {r.userHistory.approvedCount} approved · {r.userHistory.rejectedCount} rejected
              </WbCheck>
            </div>
            <p className="ops-wb-kyc-note">
              {r.receiptImagePath
                ? "A receipt image is attached — open it to verify before deciding."
                : "No receipt image was attached. This is normal for automatic checkout top-ups, which the provider confirms directly."}
            </p>
          </section>
        </div>

        <div className="ops-wb-case-side">
          <section className="ops-wb-card" aria-labelledby="receipt-history-title">
            <div className="ops-wb-card-head">
              <h2 id="receipt-history-title" className="ops-wb-card-title">
                User transfer history
              </h2>
            </div>
            <dl className="ops-wb-rows">
              <div className="ops-wb-row">
                <dt>Approved transfers</dt>
                <dd>{r.userHistory.approvedCount}</dd>
              </div>
              <div className="ops-wb-row">
                <dt>Approved total</dt>
                <dd>{fmt(r.userHistory.approvedTotalMinor)}</dd>
              </div>
              <div className="ops-wb-row">
                <dt>Rejected transfers</dt>
                <dd className={r.userHistory.rejectedCount > 0 ? "ops-wb-row-danger" : "ops-wb-muted"}>
                  {r.userHistory.rejectedCount}
                </dd>
              </div>
              <div className="ops-wb-row">
                <dt>Member UCID</dt>
                <dd className="mono">{r.user.ucid}</dd>
              </div>
            </dl>
          </section>

          <section className="ops-wb-card" aria-labelledby="receipt-guide-title">
            <div className="ops-wb-card-head">
              <h2 id="receipt-guide-title" className="ops-wb-card-title">
                Decision guide
              </h2>
            </div>
            <p className="ops-wb-card-sub">
              Approving credits the wallet immediately. Rejecting records the reason on the audit
              log. Flagging opens a compliance hold in Risk &amp; Fraud.
            </p>
            <div className="ops-wb-note ops-wb-note-gap">
              Decisions refresh queue badges and write an audit entry.
            </div>
          </section>
        </div>
      </div>

      <div className="ops-wb-decision" role="region" aria-label="Receipt decision">
        <div className="ops-wb-decision-row">
          <div className="ops-wb-decision-copy">
            <strong>Decision</strong>
            <span>
              {isDecidable(r.status)
                ? "Each action asks for confirmation before it is applied."
                : "This transfer is already settled and cannot be re-decided."}
            </span>
          </div>
          <div className="ops-wb-decision-actions">
            <button
              type="button"
              className="btn btn-tone-warning btn-subtle"
              disabled={busyId === r.id || r.status !== "PENDING"}
              onClick={() => setDialog({ kind: "FLAG", row: r })}
            >
              <TriangleAlert size={14} /> Flag as suspicious
            </button>
            <button
              type="button"
              className="btn btn-tone-danger"
              disabled={busyId === r.id || !isDecidable(r.status)}
              onClick={() => {
                setDialog({ kind: "REJECTED", row: r });
              }}
            >
              <XCircle size={14} /> Reject
            </button>
            <button
              type="button"
              className="btn btn-tone-success"
              disabled={busyId === r.id || !isDecidable(r.status)}
              onClick={() => {
                setDialog({ kind: "APPROVED", row: r });
              }}
            >
              <CheckCircle2 size={14} /> Approve &amp; credit
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fade ops-wb-page">
      {openId ? (
        sel ? (
          renderReceiptCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#receipts-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        setOpenId(null);
                      }}
                    >
                      Receipt Reviews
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
                  icon={WalletCards}
                  title="This top-up could not be found"
                  description="It may have been settled on another page or outside the current status filter. Return to the queue and search for it."
                  action={
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setOpenId(null)}
                    >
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
              <h1 className="page-title">Receipt Reviews</h1>
              <p className="ops-wb-sub">
                Manual bank and mobile-money transfers awaiting verification
              </p>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Receipt queue summary">
            <WbKpi
              label="Matching transfers"
              tone="info"
              icon={WalletCards}
              value={total.toLocaleString()}
              foot="Server total for this filter"
              chip={status === "" ? "All statuses" : status.replace(/_/g, " ")}
              chipTone={status === "" ? "neutral" : "info"}
              active={status === ""}
              title="Show all manual transfer top-ups"
              onClick={() => setStatus("")}
            />
            <WbKpi
              label="Pending on page"
              tone="warn"
              icon={Clock}
              value={String(pending.length)}
              foot="Loaded in this view"
              chip={total > 0 ? `of ${total.toLocaleString()}` : null}
              chipTone="neutral"
              active={status === "PENDING"}
              title="Filter to pending receipt reviews"
              onClick={() => setStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
            />
            <WbKpi
              label="Pending value"
              tone="success"
              icon={CheckCircle2}
              value={fmt(pendingValue)}
              foot="Value of pending rows"
              chip="Pending total"
              chipTone="neutral"
              title="Filter to pending transfers"
              onClick={() => setStatus("PENDING")}
            />
            <WbKpi
              label="Without a receipt"
              tone="danger"
              icon={TriangleAlert}
              value={String(missingReceiptCount)}
              foot="Need receipt follow-up"
              chip={missingReceiptCount > 0 ? "Review" : "Clear"}
              chipTone={missingReceiptCount > 0 ? "warn" : "success"}
              title="Open first transfer missing a receipt"
              onClick={() => {
                const m = rows.find((r) => !r.receiptImagePath);
                if (m) setOpenId(m.id);
              }}
            />
          </div>

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search top-ups by email or phone"
                placeholder="Search by user email or phone…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={status}
                onChange={setStatus}
                options={TOPUP_STATUSES}
                allLabel="All statuses"
                label="Top-up status"
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh receipt queue"
                title="Refresh receipt queue"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? <WbNotice tone="danger" icon={TriangleAlert}>{error}</WbNotice> : null}

          <div className="ops-wb-queue">
            <OpsTable
              bare
              heads={["User", "Amount", "Rail", "Reference", "History", "Submitted", "Status", ""]}
              foot={
                <Pager page={page} pages={pages} total={total} onPage={setPage} unit="transfers" />
              }
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <Empty
                      icon={WalletCards}
                      title="No top-ups in this state"
                      description="Choose another status or clear the search to find manual transfer receipts."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.id}
                    className="clickable"
                    onClick={() => openCase(r.id)}
                  >
                    <td>
                      <div className="ops-wb-row-main">{r.user.email}</div>
                      <div className="ops-wb-row-sub mono">{r.user.ucid}</div>
                    </td>
                    <td>
                      <span className="ops-wb-amount">{fmt(r.amountMinor)}</span>
                    </td>
                    <td>
                      <Rail p={r.provider} />
                    </td>
                    <td className="mono ops-wb-cell-nowrap">
                      {r.referenceNumber || "—"}
                    </td>
                    <td>
                      <div className="ops-wb-row-sub">
                        {r.userHistory.approvedCount} approved ·{" "}
                        {fmt(r.userHistory.approvedTotalMinor)}
                        {r.userHistory.rejectedCount
                          ? ` · ${r.userHistory.rejectedCount} rejected`
                          : ""}
                      </div>
                    </td>
                    <td className="ops-wb-cell-nowrap">{dt(r.createdAt)}</td>
                    <td>
                      <Pill s={r.status} />
                    </td>
                    <td className="ops-wb-action-cell">
                      {r.receiptImagePath ? (
                        <button
                          type="button"
                          className="btn btn-tone-info btn-subtle btn-sm"
                          title="Inspect the receipt image"
                          aria-label={`Inspect receipt image for ${r.user.email}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void openReceipt(r);
                          }}
                        >
                          <Eye size={13} />
                        </button>
                      ) : null}{" "}
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          openCase(r.id);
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

      <OpsActionModal
        open={dialog !== null}
        title={
          dialog?.kind === "APPROVED"
            ? "Confirm Top-Up Approval & Credit"
            : dialog?.kind === "FLAG"
              ? "Flag Top-Up as Suspicious"
              : "Reject Top-Up Transfer"
        }
        description={
          dialog
            ? `${dialog.row.user.email} · ${fmt(dialog.row.amountMinor)} via ${dialog.row.provider} · Ref: ${dialog.row.referenceNumber || "—"}`
            : undefined
        }
        tone={
          dialog?.kind === "APPROVED"
            ? "success"
            : dialog?.kind === "FLAG"
              ? "warning"
              : "danger"
        }
        confirmLabel={
          dialog?.kind === "APPROVED"
            ? "Approve & Credit"
            : dialog?.kind === "FLAG"
              ? "Flag for AML Review"
              : "Reject Top-Up"
        }
        busy={Boolean(dialog && busyId === dialog.row.id)}
        disableSubmitUntilValid={dialog?.kind === "REJECTED" || dialog?.kind === "FLAG"}
        fields={
          dialog?.kind === "APPROVED"
            ? []
            : [
                {
                  name: "reason",
                  label:
                    dialog?.kind === "FLAG"
                      ? "Suspicious Activity Details"
                      : "Rejection Reason",
                  placeholder:
                    dialog?.kind === "FLAG"
                      ? "Explain why this transfer requires AML escalation…"
                      : "Explain why this manual receipt cannot be verified…",
                  multiline: true,
                  required: true,
                  minLength: dialog?.kind === "FLAG" ? 10 : 5,
                  maxLength: 500,
                },
              ]
        }
        onConfirm={handleModalConfirm}
        onCancel={() => !busyId && setDialog(null)}
      />
    </div>
  );
}
