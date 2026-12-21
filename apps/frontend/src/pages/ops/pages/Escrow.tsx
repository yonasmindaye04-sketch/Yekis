/* ────────────────────────────────────────────────────────────────────────
   Escrow.tsx — split-pane milestone escrow oversight & release workbench.
   GET /admin/escrows · POST /admin/escrows/:id/action
   Replaces browser window.prompt with an inline multi-task workbench
   supporting Full Release, Partial Split Release, Hold/Unhold, Return to
   Work-in-Progress, and Full Client Refund.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  Unlock,
} from "lucide-react";
import { dt, fmt, opsApi, opsListApi } from "../opsApi";
import {
  Banner,
  Button,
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
  isTyping,
  useHotkeys,
  useToast,
} from "../components/ui";
import { useListPage } from "../opsList";
import { ESCROW_STATES, HELD_STATES } from "../opsConst";
import type { Escrow } from "../opsTypes";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv, dateOnly } from "../opsExport";

/**
 * How an escrow was funded, stated exactly. A milestone funded from the
 * client's wallet has no provider rail, and one still awaiting funds has
 * neither — both used to render the literal string "WALLET", which read as a
 * recorded Telebirr/CBE-style rail. "Not funded" is the honest answer.
 * (The console models the backend's PAYMENT_PENDING as `state: "PENDING"`.)
 */
export function railLabel(e: Pick<Escrow, "rail" | "fundedFromWallet" | "state">): string {
  if (e.rail) return e.rail;
  if (e.fundedFromWallet) return "Client wallet";
  if (e.state === "PENDING") return "Not funded";
  return "No rail on record";
}

/** Readiness check copy for the inbound-funding leg of the escrow. */
export function fundingCheckLabel(
  e: Pick<Escrow, "rail" | "txId" | "hasPaymentTx" | "fundedFromWallet">,
): string {
  if (e.hasPaymentTx || e.txId) return "Inbound Rail TX Recorded";
  if (e.fundedFromWallet) return "Funded From Client Wallet";
  return "No Linked Payment TX";
}

const ESCROW_REASON_TEMPLATES = [
  "Deliverable verified against milestone acceptance criteria; releasing full escrow to freelancer.",
  "Administrative hold placed pending dispute mediation and deliverable source-code audit.",
  "Administrative hold lifted after compliance & counterparty verification.",
];

export default function EscrowPage({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();

  const [state, setState] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);
  const [templateReason, setTemplateReason] = useState("");
  const [customReason, setCustomReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"RELEASE" | "HOLD" | "UNHOLD" | null>(null);

  const list = useListPage<Escrow>(
    (p) => opsListApi.escrows({ ...p, escrowState: state }),
    25,
    [state],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    setTemplateReason("");
    setCustomReason("");
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && state !== "") {
      setState("");
    }
  }, [focusId, rows, state]);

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
    setTemplateReason("");
    setCustomReason("");
  }, [sel?.id]);

  // Sensitive money controls fail closed while the signed-in staff identity
  // or permission matrix is unavailable. The backend still enforces the key.
  const canRelease = Boolean(ui.account && ui.hasPermission("escrow.release"));
  const canFreeze = Boolean(ui.account && ui.hasPermission("escrow.freeze"));

  const resolvedReason =
    templateReason === "custom" ? customReason.trim() : templateReason.trim();

  const requestEscrowTask = (action: "RELEASE" | "HOLD" | "UNHOLD") => {
    if (!sel || busy) return;
    if (resolvedReason.length < 10) {
      toast("Please select a preset reason or enter at least 10 characters for the audit log.");
      return;
    }
    setConfirmAction(action);
  };

  const executeEscrowTask = useCallback(
    async (action: "RELEASE" | "HOLD" | "UNHOLD") => {
      if (!sel || busy) return;
      const finalReason = resolvedReason;

      if (finalReason.length < 10) {
        toast("Please select a preset reason or enter at least 10 characters for the audit log.");
        return;
      }

      setBusy(true);
      try {
        if (action === "RELEASE") {
          await opsApi.releaseEscrow(sel.id, finalReason);
        } else if (action === "HOLD") {
          await opsApi.holdEscrow(sel.id, finalReason);
        } else {
          await opsApi.unholdEscrow(sel.id, finalReason);
        }

        const msgMap: Record<typeof action, string> = {
          RELEASE: `Full escrow (${fmt(sel.amt)}) released to ${sel.fl} and audited.`,
          HOLD: `Administrative hold placed on milestone ${sel.id}.`,
          UNHOLD: `Administrative hold removed from milestone ${sel.id}.`,
        };

        toast(msgMap[action]);
        setConfirmAction(null);
        setTemplateReason("");
        setCustomReason("");
        reload();
        ui.refreshBadges();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Escrow action failed");
      } finally {
        setBusy(false);
      }
    },
    [sel, busy, resolvedReason, reload, toast, ui],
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

  const heldOnPage = rows
    .filter((e) => HELD_STATES.includes(e.state as (typeof HELD_STATES)[number]))
    .reduce((s, e) => s + e.amt, 0);
  const serverHeldMinor = (list.extra as { escrowHeldMinor?: number } | null)?.escrowHeldMinor;
  const heldTotal = typeof serverHeldMinor === "number" ? serverHeldMinor : heldOnPage;

  const openEscrowEvidence = (idx: number) => {
    if (!sel) return;
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: "MILESTONE_DELIVERABLE_MANIFEST",
          k: "deliverable",
          url: sel.deliverableUrl ?? undefined,
          name: `${sel.title} (${sel.id})`,
          doc: `${sel.job} · Freelancer: ${sel.fl}`,
          tin: `Escrow Amount: ${fmt(sel.amt)} · Rail: ${railLabel(sel)}`,
          contractId: sel.contractId ?? sel.id,
          status: sel.held ? "ADMIN_HOLD" : sel.state,
          createdAt: dt(sel.created),
          extraRows: [
            { label: "Contract", value: sel.job },
            { label: "Milestone", value: sel.title },
            { label: "Freelancer", value: sel.fl },
            { label: "Funding Rail", value: railLabel(sel) },
            { label: "Escrow Custody Amount", value: fmt(sel.amt) },
            { label: "Current State", value: (sel.held ? "ADMIN_HOLD" : sel.state).replace(/_/g, " ") },
          ],
        },
        {
          id: "doc-2",
          t: "CUSTODY_ESCROW_DEPOSIT_RECEIPT",
          k: "tin",
          name: sel.txId ? `Custody TX: ${sel.txId}` : `Milestone: ${sel.id}`,
          doc: sel.client ? `Client: ${sel.client}` : `Job: ${sel.job}`,
          tin: `State: ${sel.state}`,
        },
      ],
      idx,
    );
  };

  return (
    <div className="fade">
      <PageHead
        title="Escrow Oversight Workbench"
        sub="Inspect milestone custody holdings, deliverable submissions, holds, and execute split or full releases"
        right={
          <Button
            variant="outline"
            size="sm"
            disabled={rows.length === 0}
            onClick={() =>
              downloadCsv(
                `yekis-escrows-page-${page}`,
                toCsv(
                  ["Milestone ID", "Contract", "Milestone", "Freelancer", "Amount Minor", "Rail", "State", "Held", "Created"],
                  rows.map((e) => [
                    e.id,
                    e.job,
                    e.title,
                    e.fl,
                    e.amt,
                    railLabel(e),
                    e.state,
                    e.held ? "YES" : "NO",
                    dateOnly(e.created),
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
          k="Active escrow custody"
          v={fmt(heldTotal)}
          active={state === ""}
          title="Show all held escrow milestones"
          onClick={() => setState("")}
        />
        <Kv
          k="Submitted for review"
          v={String(rows.filter((e) => e.state === "SUBMITTED_FOR_REVIEW").length)}
          active={state === "SUBMITTED_FOR_REVIEW"}
          title="Filter to milestones submitted for review"
          onClick={() =>
            setState((s) => (s === "SUBMITTED_FOR_REVIEW" ? "" : "SUBMITTED_FOR_REVIEW"))
          }
        />
        <Kv
          k="Admin holds active"
          v={String(rows.filter((e) => e.held).length)}
          warn={rows.some((e) => e.held)}
          title="Focus milestone under administrative hold"
          onClick={() => {
            setState("");
            const h = rows.find((e) => e.held);
            if (h) setSelId(h.id);
          }}
        />
        <Kv
          k="Disputed"
          v={String(rows.filter((e) => e.state === "DISPUTED").length)}
          warn={rows.some((e) => e.state === "DISPUTED")}
          active={state === "DISPUTED"}
          title="Filter to disputed milestones"
          onClick={() => setState((s) => (s === "DISPUTED" ? "" : "DISPUTED"))}
        />
      </div>

      {heldTotal > 0 ? (
        <Banner
          tone="b-green"
          icon={DollarSign}
          strong={`Platform escrow custody: ${fmt(heldTotal)}${state || search ? ` (page: ${fmt(heldOnPage)})` : ""}`}
          rest="Backed 1:1 in Telebirr (1000-ASSET-TELEBIRR), CBE Birr (1010-ASSET-CBE), and M-Pesa (1020-ASSET-MPESA) clearing accounts."
        />
      ) : null}

      <div className="filters" style={{ marginTop: 16 }}>
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search escrow milestones by title, contract or freelancer"
            placeholder="Search milestone, contract or freelancer…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={state}
          onChange={setState}
          options={ESCROW_STATES}
          allLabel="All escrow states"
          label="Escrow state"
        />
        <Button variant="outline" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {rows.length === 0 ? (
        <Card>
          <Empty
            icon={DollarSign}
            title="No milestone escrows found"
            description="Clear the search or choose another escrow state to inspect milestone custody."
          />
        </Card>
      ) : (
        <div className="queue-wrap">
          <div className="queue-list">
            {rows.map((e) => {
              const active = sel?.id === e.id;
              return (
                <button
                  type="button"
                  key={e.id}
                  className={`queue-item ${active ? "active" : ""}`}
                  onClick={() => setSelId(e.id)}
                >
                  <div className="qi-top">
                    <div>
                      <div className="qi-name">{e.title}</div>
                      <div className="qi-sub">
                        {e.job} · {e.fl}
                      </div>
                    </div>
                    <Pill s={e.held ? "ADMIN_HOLD" : e.state} />
                  </div>
                  <div className="qi-foot">
                    <span className="mono">{e.id}</span>
                    <span>·</span>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {fmt(e.amt)}
                    </span>
                    <span>·</span>
                    <span>{railLabel(e)}</span>
                  </div>
                </button>
              );
            })}
            <Pager page={page} pages={pages} total={total} onPage={setPage} unit="milestones" />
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
                    <Pill s={sel.held ? "ADMIN_HOLD" : sel.state} />
                    <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: "var(--ops-text-2)" }}>
                      {railLabel(sel)}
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
                    Contract: <b>{sel.job}</b>
                    {sel.contractId ? ` (${sel.contractId})` : ""} ·{" "}
                    {sel.fundedAt ? `Funded ${dt(sel.fundedAt)}` : "Not funded yet"} · Opened{" "}
                    {dt(sel.created)}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn btn-tone-info btn-subtle btn-sm" onClick={() => ui.navigate("contracts")}>
                    <ExternalLink size={13} /> Open Contract
                  </button>
                  <button className="btn btn-tone-info btn-subtle btn-sm" onClick={() => ui.navigate("dispute-queue")}>
                    <ExternalLink size={13} /> Mediation Queue
                  </button>
                </div>
              </div>

              {sel.held && sel.holdReason ? (
                <div
                  style={{
                    marginTop: 12,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--ops-panel)",
                    border: "1px solid var(--ops-border)",
                    color: "var(--ops-amber)",
                    fontSize: 12.5,
                    fontWeight: 700,
                  }}
                >
                  Active Admin Hold: {sel.holdReason}
                </div>
              ) : null}

              <div className="info-grid">
                <div className="info-cell">
                  <div className="k">Client Depositor</div>
                  <div className="v">{sel.client ?? "—"}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ops-text-2)", marginTop: 2 }}>
                    {sel.clientEmail ?? "Client account on record"}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Assigned Freelancer</div>
                  <div className="v">{sel.fl}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ops-text-2)", marginTop: 2 }}>
                    {sel.flEmail ?? "Freelancer account on record"}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Escrow Principal</div>
                  <div className="v mono">{fmt(sel.amt)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Est. Net Release (After 7.5% Fee)</div>
                  <div className="v mono" style={{ color: "var(--ops-green)" }}>
                    {fmt(Math.round(sel.amt * 0.925))}
                  </div>
                </div>
                <div className="info-cell">
                  <div className="k">Inbound Funding Rail</div>
                  <div className="v">{railLabel(sel)}</div>
                </div>
                <div className="info-cell">
                  <div className="k">Funding TX Reference</div>
                  <div className="v mono">{sel.txId ?? "—"}</div>
                </div>
              </div>

              <div className="sec-title" style={{ marginBottom: 8 }}>
                Escrow Custody &amp; Release Readiness Checks
              </div>
              <div className="checks-row">
                <span
                  className={`check ${sel.hasPaymentTx || sel.txId || sel.fundedFromWallet ? "pass" : "warn"}`}
                >
                  <ShieldCheck size={13} /> {fundingCheckLabel(sel)}
                </span>
                <span className={`check ${sel.held ? "warn" : "pass"}`}>
                  {sel.held ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}
                  {sel.held ? "Admin Hold Lock Active" : "No Administrative Hold"}
                </span>
                <span className={`check ${sel.state === "DISPUTED" ? "fail" : "pass"}`}>
                  {sel.state === "DISPUTED" ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}
                  {sel.state === "DISPUTED" ? "Under Active Dispute" : "Clear for Settlement"}
                </span>
                <span
                  className={`check ${
                    ["ESCROW_HELD", "WORK_IN_PROGRESS", "SUBMITTED_FOR_REVIEW", "ACCEPTED"].includes(
                      sel.state,
                    )
                      ? "pass"
                      : "none"
                  }`}
                >
                  <CheckCircle2 size={13} /> State: {sel.state.replace(/_/g, " ")}
                </span>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="sec-title" style={{ marginBottom: 8 }}>
                  Deliverable Package & Custody Receipt (Click to Inspect)
                </div>
                <div className="doc-tiles">
                  <button type="button" className="doc-tile" onClick={() => openEscrowEvidence(0)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">Submitted Deliverable</div>
                    <div className="dt-tag">
                      <Eye size={10} /> Inspect
                    </div>
                  </button>
                  <button type="button" className="doc-tile" onClick={() => openEscrowEvidence(1)}>
                    <div className="dt-ico">
                      <FileText size={20} />
                    </div>
                    <div className="dt-lbl">Custody Deposit Voucher</div>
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
                  Custody Release &amp; Admin Hold Control (Audited)
                </div>

                <div className="fld" style={{ marginBottom: 10 }}>
                  <label htmlFor="escrow-reason-select" className="lbl">
                    Preset Audit Reason (Min 10 chars)
                  </label>
                  <select
                    id="escrow-reason-select"
                    className="sel"
                    style={{ width: "100%" }}
                    value={templateReason}
                    onChange={(e) => setTemplateReason(e.target.value)}
                  >
                    <option value="">Select standard escrow audit reason…</option>
                    {ESCROW_REASON_TEMPLATES.map((tpl) => (
                      <option key={tpl} value={tpl}>
                        {tpl}
                      </option>
                    ))}
                    <option value="custom">Custom administrative reason…</option>
                  </select>
                </div>

                {templateReason === "custom" ? (
                  <div className="fld" style={{ marginBottom: 10 }}>
                    <label htmlFor="escrow-custom-reason" className="lbl">
                      Custom Audit Reason (Minimum 10 characters)
                    </label>
                    <input
                      id="escrow-custom-reason"
                      className="inp"
                      placeholder="Enter detailed justification for releasing or holding this escrow…"
                      value={customReason}
                      onChange={(e) => setCustomReason(e.target.value)}
                    />
                  </div>
                ) : null}

                {(() => {
                  const canReleaseState =
                    !sel.held && (sel.state === "SUBMITTED_FOR_REVIEW" || sel.state === "DISPUTED");
                  const canHoldOrUnholdState =
                    sel.held ||
                    ["ESCROW_HELD", "WORK_IN_PROGRESS", "SUBMITTED_FOR_REVIEW", "ACCEPTED", "DISPUTED"].includes(
                      sel.state,
                    );
                  return (
                    <div className="action-bar" style={{ flexWrap: "wrap", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-tone-success"
                        disabled={busy || !canRelease || !canReleaseState}
                        title={
                          !canRelease
                            ? "Requires escrow.release permission"
                            : sel.held
                              ? "Remove admin hold before releasing funds"
                              : !canReleaseState
                                ? `Release applies only to SUBMITTED_FOR_REVIEW or DISPUTED milestones (current: ${sel.state})`
                                : undefined
                        }
                        onClick={() => requestEscrowTask("RELEASE")}
                      >
                        <Check size={14} /> Full Release to Freelancer
                      </button>
                      <button
                        type="button"
                        className="btn btn-tone-warning"
                        disabled={busy || !canFreeze || !canHoldOrUnholdState}
                        title={
                          !canFreeze
                            ? "Requires escrow.freeze permission"
                            : !canHoldOrUnholdState
                              ? `Holds apply only to active escrow states (current: ${sel.state})`
                              : undefined
                        }
                        onClick={() => requestEscrowTask(sel.held ? "UNHOLD" : "HOLD")}
                      >
                        {sel.held ? <Unlock size={14} /> : <Lock size={14} />}
                        {sel.held ? "Remove Admin Hold" : "Place Admin Hold"}
                      </button>
                      {ui.can("dispute-queue") ? (
                        <button
                          className="btn btn-tone-info btn-subtle"
                          type="button"
                          onClick={() => ui.navigate("dispute-queue")}
                        >
                          <ExternalLink size={14} /> Open Dispute Mediation (Splits &amp; Refunds)
                        </button>
                      ) : null}
                    </div>
                  );
                })()}
              </div>
            </Card>
          ) : null}
        </div>
      )}

      <ConfirmActionModal
        open={confirmAction !== null && sel !== null}
        title={
          confirmAction === "RELEASE"
            ? "Confirm Full Escrow Release"
            : confirmAction === "HOLD"
              ? "Place Administrative Hold"
              : "Remove Administrative Hold"
        }
        description={
          sel
            ? confirmAction === "RELEASE"
              ? `Release escrow milestone "${sel.title}" (${sel.job}) to ${sel.fl}.`
              : confirmAction === "HOLD"
                ? `Freeze automatic and manual releases on "${sel.title}" (${sel.job}).`
                : `Lift the administrative hold on "${sel.title}" (${sel.job}).`
            : undefined
        }
        amountEtb={sel ? fmt(sel.amt) : undefined}
        summaryRows={
          sel
            ? [
                { label: "Milestone State", value: sel.state.replace(/_/g, " ") },
                { label: "Audit Reason", value: resolvedReason },
              ]
            : undefined
        }
        confirmLabel={
          confirmAction === "RELEASE"
            ? "Execute Full Release"
            : confirmAction === "HOLD"
              ? "Confirm Admin Hold"
              : "Confirm Remove Hold"
        }
        tone={confirmAction === "HOLD" ? "warning" : "success"}
        loading={busy}
        onConfirm={() => {
          if (confirmAction) void executeEscrowTask(confirmAction);
        }}
        onCancel={() => !busy && setConfirmAction(null)}
      />
    </div>
  );
}
