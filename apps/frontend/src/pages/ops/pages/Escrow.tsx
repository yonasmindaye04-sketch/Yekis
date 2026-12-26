/* ────────────────────────────────────────────────────────────────────────
   Escrow.tsx — milestone escrow oversight & release queue + case workspace.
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
  Button,
  ConfirmActionModal,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsTable,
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
import { WbCheck, WbDoc, WbFact, WbKpi, WbNotice } from "../components/workbench";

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
    if (selId && rows.length > 0 && !rows.some((r) => r.id === selId)) {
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

  const closeCase = () => setSelId(null);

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

  const exportCsv = () =>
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
    );

  const renderEscrowCase = (e: Escrow) => {
    const canReleaseState =
      !e.held && (e.state === "SUBMITTED_FOR_REVIEW" || e.state === "DISPUTED");
    const canHoldOrUnholdState =
      e.held ||
      ["ESCROW_HELD", "WORK_IN_PROGRESS", "SUBMITTED_FOR_REVIEW", "ACCEPTED", "DISPUTED"].includes(
        e.state,
      );
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#escrow-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  Escrow Oversight
                </a>
              </li>
              <li>
                <a
                  href={`#escrow-${e.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  {e.title}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title">{e.title}</h1>
              <div className="ops-wb-case-labels">
                <Pill s={e.held ? "ADMIN_HOLD" : e.state} />
                <span className="ops-wb-chip">{railLabel(e)}</span>
                <span className="ops-wb-row-sub mono">{e.id}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{fmt(e.amt)}</span>
              <span className="ops-wb-case-aside-label">Escrow principal</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="escrow-scope-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="escrow-scope-title" className="ops-wb-card-title">
                    Milestone custody &amp; parties
                  </h2>
                  <p className="ops-wb-card-sub">
                    Contract: <b>{e.job}</b>
                    {e.contractId ? ` (${e.contractId})` : ""} ·{" "}
                    {e.fundedAt ? `Funded ${dt(e.fundedAt)}` : "Not funded yet"} · Opened{" "}
                    {dt(e.created)}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("contracts")}
                  >
                    <ExternalLink size={13} /> Open Contract
                  </button>
                  <button
                    type="button"
                    className="btn btn-tone-info btn-subtle btn-sm"
                    onClick={() => ui.navigate("dispute-queue")}
                  >
                    <ExternalLink size={13} /> Mediation Queue
                  </button>
                </div>
              </div>
              {e.held && e.holdReason ? (
                <div className="ops-wb-note ops-wb-note-warn ops-wb-note-gap">
                  <strong>Active Admin Hold:</strong> {e.holdReason}
                </div>
              ) : null}
              <div className="ops-wb-facts">
                <WbFact
                  label="Client depositor"
                  value={e.client ?? "—"}
                  sub={e.clientEmail ?? "Client account on record"}
                />
                <WbFact
                  label="Assigned freelancer"
                  value={e.fl}
                  sub={e.flEmail ?? "Freelancer account on record"}
                />
                <WbFact label="Escrow principal" value={<span className="mono">{fmt(e.amt)}</span>} />
                <WbFact
                  label="Est. net release (after 7.5% fee)"
                  value={<span className="mono">{fmt(Math.round(e.amt * 0.925))}</span>}
                  tone="success"
                />
                <WbFact label="Inbound funding rail" value={railLabel(e)} />
                <WbFact label="Funding TX reference" value={<span className="mono">{e.txId ?? "—"}</span>} />
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="escrow-checks-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="escrow-checks-title" className="ops-wb-card-title">
                    Escrow custody &amp; release readiness checks
                  </h2>
                </div>
              </div>
              <div className="ops-wb-checks">
                <WbCheck
                  tone={e.hasPaymentTx || e.txId || e.fundedFromWallet ? "ok" : "warn"}
                  icon={ShieldCheck}
                >
                  {fundingCheckLabel(e)}
                </WbCheck>
                <WbCheck
                  tone={e.held ? "warn" : "ok"}
                  icon={e.held ? TriangleAlert : CheckCircle2}
                >
                  {e.held ? "Admin Hold Lock Active" : "No Administrative Hold"}
                </WbCheck>
                <WbCheck
                  tone={e.state === "DISPUTED" ? "fail" : "ok"}
                  icon={e.state === "DISPUTED" ? TriangleAlert : CheckCircle2}
                >
                  {e.state === "DISPUTED" ? "Under Active Dispute" : "Clear for Settlement"}
                </WbCheck>
                <WbCheck
                  tone={
                    ["ESCROW_HELD", "WORK_IN_PROGRESS", "SUBMITTED_FOR_REVIEW", "ACCEPTED"].includes(
                      e.state,
                    )
                      ? "ok"
                      : "none"
                  }
                  icon={CheckCircle2}
                >
                  State: {e.state.replace(/_/g, " ")}
                </WbCheck>
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="escrow-docs-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="escrow-docs-title" className="ops-wb-card-title">
                    Deliverable package &amp; custody receipt
                  </h2>
                  <p className="ops-wb-card-sub">Click a document to inspect it in the viewer.</p>
                </div>
              </div>
              <div className="ops-wb-doc-grid">
                <WbDoc
                  icon={FileText}
                  label="Submitted Deliverable"
                  onClick={() => openEscrowEvidence(0)}
                />
                <WbDoc
                  icon={FileText}
                  label="Custody Deposit Voucher"
                  onClick={() => openEscrowEvidence(1)}
                />
              </div>
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="escrow-control-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="escrow-control-title" className="ops-wb-card-title">
                    Custody release &amp; admin hold control
                  </h2>
                  <p className="ops-wb-card-sub">Every action is audited with the reason below.</p>
                </div>
              </div>
              <div>
                <label htmlFor="escrow-reason-select" className="ops-wb-kyc-label">
                  Preset Audit Reason (Min 10 chars)
                </label>
                <select
                  id="escrow-reason-select"
                  className="sel ops-w-full"
                  value={templateReason}
                  onChange={(ev) => setTemplateReason(ev.target.value)}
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
                <div className="ops-wb-note-gap">
                  <label htmlFor="escrow-custom-reason" className="ops-wb-kyc-label">
                    Custom Audit Reason (Minimum 10 characters)
                  </label>
                  <input
                    id="escrow-custom-reason"
                    className="inp"
                    placeholder="Enter detailed justification for releasing or holding this escrow…"
                    value={customReason}
                    onChange={(ev) => setCustomReason(ev.target.value)}
                  />
                </div>
              ) : null}
              {e.held ? (
                <WbNotice tone="warn" icon={Lock}>
                  Remove the admin hold before releasing funds.
                </WbNotice>
              ) : null}
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="Escrow decision">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Decision</strong>
              <span>
                Choose a preset or custom audit reason above, then release funds or toggle the hold.
              </span>
            </div>
            <div className="ops-wb-decision-actions">
              <button
                type="button"
                className="btn btn-tone-success"
                disabled={busy || !canRelease || !canReleaseState}
                title={
                  !canRelease
                    ? "Requires escrow.release permission"
                    : e.held
                      ? "Remove admin hold before releasing funds"
                      : !canReleaseState
                        ? `Release applies only to SUBMITTED_FOR_REVIEW or DISPUTED milestones (current: ${e.state})`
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
                      ? `Holds apply only to active escrow states (current: ${e.state})`
                      : undefined
                }
                onClick={() => requestEscrowTask(e.held ? "UNHOLD" : "HOLD")}
              >
                {e.held ? <Unlock size={14} /> : <Lock size={14} />}
                {e.held ? "Remove Admin Hold" : "Place Admin Hold"}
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
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fade ops-wb-page">
      {selId ? (
        sel ? (
          renderEscrowCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#escrow-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Escrow Oversight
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
                  icon={DollarSign}
                  title="This escrow milestone could not be found"
                  description="It may be outside the current escrow state filter. Return to the queue and search for it."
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
              <h1 className="page-title">Escrow Oversight Workbench</h1>
              <p className="ops-wb-sub">
                Inspect milestone custody holdings, deliverable submissions, holds, and execute split or
                full releases
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
                <Download size={14} /> Export CSV
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Escrow summary">
            <WbKpi
              label="Active escrow custody"
              tone="success"
              icon={DollarSign}
              value={fmt(heldTotal)}
              foot="Held across escrow milestones"
              chip="Custody"
              chipTone="success"
              active={state === ""}
              title="Show all held escrow milestones"
              onClick={() => setState("")}
            />
            <WbKpi
              label="Submitted for review"
              tone="info"
              icon={FileText}
              value={String(rows.filter((e) => e.state === "SUBMITTED_FOR_REVIEW").length)}
              foot="Ready for release review"
              chip="Review"
              chipTone="info"
              active={state === "SUBMITTED_FOR_REVIEW"}
              title="Filter to milestones submitted for review"
              onClick={() =>
                setState((s) => (s === "SUBMITTED_FOR_REVIEW" ? "" : "SUBMITTED_FOR_REVIEW"))
              }
            />
            <WbKpi
              label="Admin holds active"
              tone="warn"
              icon={Lock}
              value={String(rows.filter((e) => e.held).length)}
              foot="Locked by compliance"
              chip={rows.some((e) => e.held) ? "Hold" : "Clear"}
              chipTone={rows.some((e) => e.held) ? "warn" : "success"}
              title="Focus milestone under administrative hold"
              onClick={() => {
                setState("");
                const h = rows.find((e) => e.held);
                if (h) setSelId(h.id);
              }}
            />
            <WbKpi
              label="Disputed"
              tone="danger"
              icon={TriangleAlert}
              value={String(rows.filter((e) => e.state === "DISPUTED").length)}
              foot="Under active mediation"
              chip={rows.some((e) => e.state === "DISPUTED") ? "Dispute" : "Clear"}
              chipTone={rows.some((e) => e.state === "DISPUTED") ? "danger" : "success"}
              active={state === "DISPUTED"}
              title="Filter to disputed milestones"
              onClick={() => setState((s) => (s === "DISPUTED" ? "" : "DISPUTED"))}
            />
          </div>

          {heldTotal > 0 ? (
            <WbNotice
              tone="success"
              icon={DollarSign}
              strong={`Platform escrow custody: ${fmt(heldTotal)}${state || search ? ` (page: ${fmt(heldOnPage)})` : ""}`}
            >
              Backed 1:1 in Telebirr (1000-ASSET-TELEBIRR), CBE Birr (1010-ASSET-CBE), and M-Pesa
              (1020-ASSET-MPESA) clearing accounts.
            </WbNotice>
          ) : null}

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search escrow milestones by title, contract or freelancer"
                placeholder="Search milestone, contract or freelancer…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={state}
                onChange={setState}
                options={ESCROW_STATES}
                allLabel="All escrow states"
                label="Escrow state"
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh escrow milestones"
                title="Refresh escrow milestones"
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
              heads={["Milestone", "Contract / freelancer", "Principal", "Rail", "State", "Created", ""]}
              foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="milestones" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty
                      icon={DollarSign}
                      title="No milestone escrows found"
                      description="Clear the search or choose another escrow state to inspect milestone custody."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => setSelId(e.id)}>
                    <td>
                      <div className="ops-wb-row-main">{e.title}</div>
                      <div className="ops-wb-row-sub mono">{e.id}</div>
                    </td>
                    <td>
                      <div className="ops-wb-row-main">{e.job}</div>
                      <div className="ops-wb-row-sub">{e.fl}</div>
                    </td>
                    <td className="ops-wb-amount">{fmt(e.amt)}</td>
                    <td className="ops-wb-cell-nowrap">{railLabel(e)}</td>
                    <td>
                      <Pill s={e.held ? "ADMIN_HOLD" : e.state} />
                    </td>
                    <td className="ops-wb-cell-nowrap">{dt(e.created)}</td>
                    <td className="ops-wb-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelId(e.id);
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
