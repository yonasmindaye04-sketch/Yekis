/* ────────────────────────────────────────────────────────────────────────
   Risk.tsx — TMS transaction-monitoring flags and the AML decisions that
   resolve them.
   GET /tms/queue
   POST /tms/:flagId/file-str · /tms/:flagId/dismiss · /tms/users/:userId/lift-hold
   ──────────────────────────────────────────────────────────────────────── */

import { Fragment, useEffect, useState } from "react";
import {
  ClipboardList,
  Clock3,
  FileCheck2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  Unlock,
} from "lucide-react";
import { dts, fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { FLAG_STATUSES, FLAG_TYPES } from "../opsConst";
import { RISK_LEVEL } from "../opsTypes";
import type { RiskFlag } from "../opsTypes";
import { CaseMessagePanel } from "../components/CaseMessagePanel";
import {
  Banner,
  Card,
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
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

type RiskDialogState =
  | { kind: "str"; flag: RiskFlag }
  | { kind: "dismiss"; flag: RiskFlag }
  | { kind: "credit"; flag: RiskFlag }
  | { kind: "lift"; flag: RiskFlag }
  | null;

/**
 * A WALLET_MISMATCH raised by the top-up webhook is different from the AML
 * rules: the provider already took the client's money and the wallet was never
 * credited. Dismissing it silently leaves the client out of pocket, so the
 * resolve actions go through the wallet route that can post the ledger entry.
 */
function latePaymentTopUpId(flag: RiskFlag): string | null {
  if (flag.type !== "WALLET_MISMATCH") return null;
  if (flag.details?.source !== "topup_late_success") return null;
  const id = flag.details?.topUpId;
  return typeof id === "string" && id ? id : null;
}

/**
 * A message that asks for the one fact the officer cannot see, instead of an
 * empty compose box. It is only a starting draft: the officer edits it, and
 * nothing is sent until they submit.
 */
function memberMessageDraft(flag: RiskFlag): string {
  if (flag.type === "WALLET_MISMATCH") {
    return [
      "Hello,",
      "",
      "We are reviewing a wallet top-up where the payment account did not match the phone number registered on your profile.",
      "Could you confirm which phone number and payout account you used for the top-up, and share the transaction reference if you have it?",
      "",
      "Thank you,",
      "Yekis Compliance",
    ].join("\n");
  }
  return [
    "Hello,",
    "",
    `Our compliance team is reviewing a ${flag.type.replace(/_/g, " ").toLowerCase()} alert on your account.`,
    "Could you confirm the details of the recent activity and share any supporting reference so we can complete the review?",
    "",
    "Thank you,",
    "Yekis Compliance",
  ].join("\n");
}

export default function Risk({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [flagType, setFlagType] = useState("");
  const [status, setStatus] = useState("PENDING_REVIEW");
  const [openId, setOpenId] = useState<string | null>(focusId ?? null);
  const [dialog, setDialog] = useState<RiskDialogState>(null);
  const [busy, setBusy] = useState(false);

  const list = useListPage<RiskFlag>(
    (p) => opsListApi.riskFlags({ ...p, flagType, status }),
    25,
    [flagType, status],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setOpenId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && (status !== "" || flagType !== "")) {
      setStatus("");
      setFlagType("");
    }
  }, [focusId, rows, status, flagType]);

  const handleConfirm = async ({
    values,
    checked,
  }: {
    values: Record<string, string>;
    checked: boolean;
  }) => {
    if (!dialog) return;
    setBusy(true);
    try {
      if (dialog.kind === "str") {
        await opsApi.fileStr(dialog.flag.id, values.notes, values.ref, checked);
        toast(checked ? "STR filed and account suspended." : "STR filed.");
      } else if (dialog.kind === "dismiss") {
        const topUpId = latePaymentTopUpId(dialog.flag);
        if (topUpId) {
          // Dismissing this one means "no credit", so it must close the flag on
          // the top-up too — otherwise the queue and the wallet disagree.
          await opsApi.dismissLateProviderPayment(topUpId, values.notes);
          toast("Flag closed without crediting the client.");
        } else {
          await opsApi.dismissFlag(dialog.flag.id, values.notes);
          toast("Flag dismissed.");
        }
      } else if (dialog.kind === "credit") {
        const topUpId = latePaymentTopUpId(dialog.flag);
        if (!topUpId) throw new Error("This flag has no linked top-up.");
        await opsApi.creditLateProviderPayment(topUpId, values.notes);
        toast("Payment credited to the client's wallet.");
      } else {
        await opsApi.liftHold(dialog.flag.user.id, values.reason || undefined);
        toast("Compliance hold lifted.");
      }
      setDialog(null);
      setOpenId(null);
      reload();
      ui.refreshBadges();
    } catch (e) {
      const raw = e instanceof Error ? e.message : "Compliance action failed";
      // The API answers with a code, never prose; translate the two the officer
      // can actually act on.
      if (raw.includes("SELF_REVIEW_FORBIDDEN")) {
        toast("You raised this flag — a second officer has to resolve it.");
      } else if (raw.includes("NO_OPEN_MISMATCH_FLAG")) {
        toast("Another officer already resolved this payment.");
        reload();
      } else {
        toast(raw);
      }
    } finally {
      setBusy(false);
    }
  };

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const open = rows.filter((f) => f.status === "OPEN");
  const critical = open.filter((f) => (RISK_LEVEL[f.type] ?? "LOW") === "CRITICAL").length;
  const strFiled = rows.filter((f) => f.status === "REVIEWING").length;

  return (
    <div className="fade">
      <PageHead
        title="Risk & Fraud"
        sub="Transaction-monitoring alerts from the compliance queue"
        right={
          <button type="button" className="btn btn-ghost" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />
      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Matching flags"
          v={total.toLocaleString()}
          tone="info"
          icon={ClipboardList}
          hint="Every rule in this queue"
          active={status === "" && flagType === ""}
          title="Show all compliance risk flags"
          onClick={() => {
            setStatus("");
            setFlagType("");
          }}
        />
        <Kv
          k="Awaiting review"
          v={String(open.length)}
          tone="warn"
          icon={Clock3}
          hint="Open flags on this page"
          active={status === "PENDING_REVIEW"}
          title="Filter to open risk flags"
          onClick={() =>
            setStatus((s) => (s === "PENDING_REVIEW" ? "" : "PENDING_REVIEW"))
          }
        />
        <Kv
          k="Critical (on page)"
          v={String(critical)}
          tone="danger"
          icon={TriangleAlert}
          hint="WALLET_MISMATCH needs a hold decision"
          active={flagType === "WALLET_MISMATCH"}
          title="Filter to critical WALLET_MISMATCH flags"
          onClick={() =>
            setFlagType((t) => (t === "WALLET_MISMATCH" ? "" : "WALLET_MISMATCH"))
          }
        />
        <Kv
          k="STR filed"
          v={String(strFiled)}
          tone="violet"
          icon={FileCheck2}
          hint="Under STR review on this page"
          active={status === "STR_FILED"}
          title="Filter to flags under STR review"
          onClick={() => setStatus((s) => (s === "STR_FILED" ? "" : "STR_FILED"))}
        />
      </div>
      {open.length ? (
        <Banner
          tone="b-red"
          icon={TriangleAlert}
          strong={`${open.length} flag(s) await a decision.`}
          rest="WALLET_MISMATCH is CRITICAL — freeze related wallets until reviewed. Filing an STR records a reference number and audit event."
        />
      ) : null}

      <div className="filters" style={{ marginTop: 12 }}>
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search risk flags by user email, phone or UCID"
            placeholder="Search by user email, phone or UCID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={flagType}
          onChange={setFlagType}
          options={FLAG_TYPES}
          allLabel="All rule types"
          label="Flag type"
        />
        <FilterSelect
          value={status}
          onChange={setStatus}
          options={FLAG_STATUSES}
          allLabel="All statuses"
          label="Flag status"
        />
        <button type="button" className="btn btn-ghost" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <OpsTable
        heads={["Rule", "Risk", "Status", "User", "KYC", "Wallet", "Detected", ""]}
        foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="flags" />}
      >
        {rows.length === 0 ? (
          <tr>
            <td colSpan={8}>
              <Empty
                icon={ShieldAlert}
                title="No risk flags found"
                description="Clear the search or change the rule and status filters to inspect compliance alerts."
              />
            </td>
          </tr>
        ) : (
          rows.map((f) => {
            const lv = RISK_LEVEL[f.type] ?? "LOW";
            return (
              <Fragment key={f.id}>
                <tr
                  className="clickable"
                  onClick={() => setOpenId(openId === f.id ? null : f.id)}
                >
                  <td>
                    <div className="cell-main">{f.type.replace(/_/g, " ")}</div>
                    <div className="cell-sub mono">{f.id}</div>
                  </td>
                  <td>
                    <Pill s={lv} />
                  </td>
                  <td>
                    <Pill s={f.status} />
                  </td>
                  <td>
                    <div className="cell-main" style={{ fontWeight: 600 }}>
                      {f.user.email}
                    </div>
                    <div className="cell-sub mono">{f.user.ucid}</div>
                  </td>
                  <td style={{ fontSize: 12.5 }}>
                    {f.user.kycTier ? `${f.user.kycTier.replace("_", " ")} · ${f.user.kycStatus}` : "—"}
                  </td>
                  <td className="amount">
                    {f.user.walletMinor != null ? fmt(f.user.walletMinor) : "—"}
                  </td>
                  <td style={{ color: "var(--ops-text-2)", fontSize: 12.5 }}>
                    {dts(f.created)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenId(openId === f.id ? null : f.id);
                      }}
                    >
                      {openId === f.id ? "Close" : "Review"}
                    </button>
                  </td>
                </tr>
                {openId === f.id ? (
                  <tr className="expand-row">
                    <td colSpan={8}>
                      <Card className="card-pad" style={{ margin: 0 }}>
                        <div className="sec-title">Rule detail</div>
                        <div className="kv" style={{ marginTop: 10 }}>
                          <div className="kv-k">Trigger payload</div>
                          <div
                            className="kv-v mono"
                            style={{ fontSize: 11.5, whiteSpace: "pre-wrap" }}
                          >
                            {JSON.stringify(f.details, null, 2)}
                          </div>
                        </div>
                        <div className="case-detail-grid">
                          <div className="case-detail-main">
                            <div className="grid g2">
                              <Kv k="Flags on this user" v={String(f.user.flagCount)} />
                              <Kv k="STR reference" v={f.strRef ?? "—"} />
                              <Kv k="KYC tier" v={f.user.kycTier ?? "—"} />
                              <Kv k="Phone / KYC" v={f.user.phone ? `${f.user.phone} · ${f.user.kycStatus ?? "—"}` : f.user.kycStatus ?? "—"} />
                            </div>
                            {f.reviewNotes ? (
                              <div className="kv" style={{ marginTop: 10 }}>
                                <div className="kv-k">Compliance Review Notes</div>
                                <div className="kv-v" style={{ fontSize: 12.5 }}>{f.reviewNotes}</div>
                              </div>
                            ) : null}
                            <div className="action-bar" style={{ marginTop: 14 }}>
                              {latePaymentTopUpId(f) && f.status === "OPEN" ? (
                                <button
                                  type="button"
                                  className="btn btn-tone-success btn-sm"
                                  onClick={() => setDialog({ kind: "credit", flag: f })}
                                >
                                  <ShieldCheck size={13} /> Credit client
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-tone-danger btn-sm"
                                disabled={f.status !== "OPEN"}
                                title={f.status !== "OPEN" ? "STR can only be filed on OPEN flags" : undefined}
                                onClick={() => setDialog({ kind: "str", flag: f })}
                              >
                                <TriangleAlert size={13} /> File STR
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                disabled={f.status === "RESOLVED"}
                                title={f.status === "RESOLVED" ? "Flag is already resolved" : undefined}
                                onClick={() => setDialog({ kind: "dismiss", flag: f })}
                              >
                                {latePaymentTopUpId(f) ? "Dismiss without credit" : "Dismiss flag"}
                              </button>
                              <button
                                type="button"
                                className="btn btn-tone-success btn-subtle btn-sm"
                                onClick={() => setDialog({ kind: "lift", flag: f })}
                              >
                                <Unlock size={13} /> Lift hold
                              </button>
                            </div>
                          </div>
                          <CaseMessagePanel
                            key={f.id}
                            userId={f.user.id}
                            email={f.user.email}
                            caseRef={f.id}
                            subject={`Compliance review: ${f.type.replace(/_/g, " ")}`}
                            draft={memberMessageDraft(f)}
                            onOpenSupportDesk={(conversationId) =>
                              ui.navigate("support", conversationId)
                            }
                            onSent={reload}
                          />
                        </div>
                      </Card>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })
        )}
      </OpsTable>

      <OpsActionModal
        open={dialog?.kind === "str"}
        title="File Suspicious Transaction Report (STR)"
        description={
          dialog?.kind === "str"
            ? `Record compliance investigation notes and the FIU/STR reference number for ${dialog.flag.user.email}.`
            : undefined
        }
        tone="danger"
        confirmLabel="Submit STR Filing"
        busy={busy}
        fields={[
          {
            name: "ref",
            label: "STR Reference Number",
            placeholder: "e.g. FIU-STR-2026-00419",
            required: true,
            minLength: 1,
            maxLength: 200,
          },
          {
            name: "notes",
            label: "Compliance Review Notes",
            placeholder: "Summarize suspicious pattern, linked accounts, and evidence…",
            multiline: true,
            required: true,
            minLength: 10,
            maxLength: 1000,
          },
        ]}
        checkbox={{
          label: "Also suspend this user account",
          hint: "Suspending blocks the user immediately on every authenticated request.",
          defaultChecked: false,
        }}
        onConfirm={handleConfirm}
        onCancel={() => !busy && setDialog(null)}
      />

      <OpsActionModal
        open={dialog?.kind === "credit"}
        title="Credit a late provider payment"
        description={
          dialog?.kind === "credit"
            ? `The provider confirmed this transfer after the top-up was rejected. Crediting posts a wallet ledger entry and closes the flag for ${dialog.flag.user.email}.`
            : undefined
        }
        confirmLabel="Credit client"
        tone="success"
        busy={busy}
        fields={[
          {
            name: "notes",
            label: "Verification note",
            placeholder: "What did you check — provider statement, receipt, bank confirmation?",
            multiline: true,
            required: true,
            minLength: 10,
            maxLength: 1000,
          },
        ]}
        onConfirm={handleConfirm}
        onCancel={() => !busy && setDialog(null)}
      />

      <OpsActionModal
        open={dialog?.kind === "dismiss"}
        title="Dismiss Compliance Flag"
        description={
          dialog?.kind === "dismiss"
            ? `Document why ${dialog.flag.type.replace(/_/g, " ")} for ${dialog.flag.user.email} is cleared.`
            : undefined
        }
        confirmLabel="Dismiss Flag"
        busy={busy}
        fields={[
          {
            name: "notes",
            label: "Dismissal Reason",
            placeholder: "Explain verification checks confirming legitimate activity…",
            multiline: true,
            required: true,
            minLength: 10,
            maxLength: 1000,
          },
        ]}
        onConfirm={handleConfirm}
        onCancel={() => !busy && setDialog(null)}
      />

      <OpsActionModal
        open={dialog?.kind === "lift"}
        title="Lift Compliance Hold"
        description={
          dialog?.kind === "lift"
            ? `Remove the TMS compliance hold on ${dialog.flag.user.email} (${dialog.flag.user.ucid}).`
            : undefined
        }
        confirmLabel="Lift Compliance Hold"
        tone="success"
        busy={busy}
        fields={[
          {
            name: "reason",
            label: "Audit Note (optional)",
            placeholder: "Optional note recorded in the audit log…",
            multiline: true,
            maxLength: 500,
          },
        ]}
        onConfirm={handleConfirm}
        onCancel={() => !busy && setDialog(null)}
      />
    </div>
  );
}
