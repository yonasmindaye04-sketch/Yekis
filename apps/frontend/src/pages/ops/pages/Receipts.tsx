/* ────────────────────────────────────────────────────────────────────────
   Receipts.tsx — wallet top-up review queue.

   Approve, reject or flag a manual transfer. Flagging raises a
   STAFF_FLAGGED TransactionFlag that then surfaces under Risk & Fraud.
   GET  /wallet/topups/queue
   POST /wallet/topups/:id/approve · /reject · /flag
   ──────────────────────────────────────────────────────────────────────── */

import { Fragment, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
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
  Kv,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  PageHead,
  Pager,
  Pill,
  Rail,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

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

  return (
    <div className="fade">
      <PageHead
        title="Receipt Reviews"
        sub="Manual bank and mobile-money transfers awaiting verification"
        right={
          <button type="button" className="btn btn-ghost" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />
      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Matching transfers"
          v={total.toLocaleString()}
          active={status === ""}
          title="Show all manual transfer top-ups"
          onClick={() => setStatus("")}
        />
        <Kv
          k="Pending on page"
          v={String(pending.length)}
          warn={pending.length > 0}
          active={status === "PENDING"}
          title="Filter to pending receipt reviews"
          onClick={() => setStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
        />
        <Kv
          k="Pending value"
          v={fmt(pendingValue)}
          title="Filter to pending transfers"
          onClick={() => setStatus("PENDING")}
        />
        <Kv
          k="Without a receipt"
          v={String(rows.filter((r) => !r.receiptImagePath).length)}
          title="Expand first transfer missing a receipt"
          onClick={() => {
            const m = rows.find((r) => !r.receiptImagePath);
            if (m) setOpenId(m.id);
          }}
        />
      </div>

      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search top-ups by email or phone"
            placeholder="Search by user email or phone…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={status}
          onChange={setStatus}
          options={TOPUP_STATUSES}
          allLabel="All statuses"
          label="Top-up status"
        />
        <button type="button" className="btn btn-ghost" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <OpsTable
        heads={["User", "Amount", "Rail", "Reference", "History", "Submitted", "Status", ""]}
        foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="transfers" />}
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
            <Fragment key={r.id}>
              <tr
                className="clickable"
                onClick={() => setOpenId(openId === r.id ? null : r.id)}
              >
                <td>
                  <div className="cell-main">{r.user.email}</div>
                  <div className="cell-sub mono">{r.user.ucid}</div>
                </td>
                <td className="amount">{fmt(r.amountMinor)}</td>
                <td>
                  <Rail p={r.provider} />
                </td>
                <td className="mono" style={{ fontSize: 12.5 }}>
                  {r.referenceNumber || "—"}
                </td>
                <td style={{ fontSize: 12.5, color: "var(--ops-text-2)" }}>
                  {r.userHistory.approvedCount} approved ·{" "}
                  {fmt(r.userHistory.approvedTotalMinor)}
                  {r.userHistory.rejectedCount ? ` · ${r.userHistory.rejectedCount} rejected` : ""}
                </td>
                <td style={{ color: "var(--ops-text-2)", fontSize: 12.5 }}>
                  {dt(r.createdAt)}
                </td>
                <td>
                  <Pill s={r.status} />
                </td>
                <td>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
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
                        <Eye size={12} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenId(openId === r.id ? null : r.id);
                      }}
                    >
                      {openId === r.id ? "Close" : "Decide"}
                      <ChevronDown size={12} />
                    </button>
                  </div>
                </td>
              </tr>
              {openId === r.id ? (
                <tr className="expand-row">
                  <td colSpan={8}>
                    <div className="settle-grid">
                      <div style={{ fontSize: 12.5, color: "var(--ops-text-2)" }}>
                        {r.receiptImagePath
                          ? "A receipt image is attached — open it to verify before deciding."
                          : "No receipt image was attached. This is normal for automatic checkout top-ups, which the provider confirms directly."}
                        {r.rejectionReason ? (
                          <div style={{ marginTop: 6, color: "var(--ops-red)", fontWeight: 600 }}>
                            Rejection / flag note: {r.rejectionReason}
                          </div>
                        ) : null}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-tone-warning btn-sm"
                          disabled={busyId === r.id || r.status !== "PENDING"}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDialog({ kind: "FLAG", row: r });
                          }}
                        >
                          <TriangleAlert size={13} /> Flag as suspicious
                        </button>
                        <button
                          type="button"
                          className="btn btn-tone-danger btn-sm"
                          disabled={busyId === r.id || !isDecidable(r.status)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDialog({ kind: "REJECTED", row: r });
                          }}
                        >
                          <XCircle size={13} /> Reject
                        </button>
                        <button
                          type="button"
                          className="btn btn-tone-success btn-sm"
                          disabled={busyId === r.id || !isDecidable(r.status)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDialog({ kind: "APPROVED", row: r });
                          }}
                        >
                          <CheckCircle2 size={13} /> Approve &amp; credit
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))
        )}
      </OpsTable>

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
