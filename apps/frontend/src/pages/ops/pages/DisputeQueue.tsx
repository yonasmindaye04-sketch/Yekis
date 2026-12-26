/* ────────────────────────────────────────────────────────────────────────
   DisputeQueue.tsx — Stage-3 mediation: queue + case workspace.

   Queue screen: four tinted-band KPI cards, a search/stage toolbar and a
   queue table whose rows open a case. Case screen: breadcrumb, job title +
   stage/SLA labels + escrow amount, case facts, the tinted scope & terms
   card, the evidence statements, the mediation resolution form (outcome,
   split slider, live settlement preview, recommendation) and a sticky
   decision bar holding the resolution / arbitration-award action.

   GET  /disputes/staff/queue
   POST /disputes/:id/resolve · /claim · /evidence · /escalate · /arbitration
   POST /disputes/:id/arbitration-award · /admin/disputes/:id/split-preview
   Hotkeys: ↑↓ navigate between cases.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useState } from "react";
import {
  Eye,
  FileText,
  HandHelping,
  LayoutList,
  RefreshCw,
  Scale,
  Search,
  TriangleAlert,
  TrendingUp,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { dt, dts, fmt, fmt2, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { DISPUTE_STAGES } from "../opsConst";
import type { DisputeItem, DisputeOutcome, DisputeSplitPreview } from "../opsTypes";
import {
  ConfirmActionModal,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  SlaBadge,
  isTyping,
  useHotkeys,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

const OUTCOMES: { id: DisputeOutcome; label: string; tone: "success" | "warning" | "info" }[] = [
  { id: "RELEASE_TO_FREELANCER", label: "Release to Freelancer", tone: "success" },
  { id: "PARTIAL_SPLIT", label: "Partial Split", tone: "warning" },
  { id: "REFUND_TO_CLIENT", label: "Refund to Client", tone: "info" },
];

const STAGE_LABEL: Record<string, string> = {
  NONE: "No stage",
  STAGE_1_NEGOTIATION: "Stage 1 · Negotiation",
  STAGE_2_EVIDENCE: "Stage 2 · Evidence",
  STAGE_3_MEDIATION: "Stage 3 · Mediation",
  STAGE_4_ARBITRATION: "Stage 4 · Arbitration",
  RESOLVED: "Resolved",
};

const STAGE_SHORT: Record<string, string> = {
  NONE: "None",
  STAGE_1_NEGOTIATION: "Negotiation",
  STAGE_2_EVIDENCE: "Evidence",
  STAGE_3_MEDIATION: "Mediation",
  STAGE_4_ARBITRATION: "Arbitration",
  RESOLVED: "Resolved",
};

const STAGE_CLASS: Record<string, string> = {
  NONE: "none",
  STAGE_1_NEGOTIATION: "negotiation",
  STAGE_2_EVIDENCE: "evidence",
  STAGE_3_MEDIATION: "mediation",
  STAGE_4_ARBITRATION: "arbitration",
  RESOLVED: "resolved",
};

function humanize(value: string): string {
  const words = value.replace(/_/g, " ").toLowerCase().trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : value;
}

const stageLabel = (stage: string) => STAGE_LABEL[stage] ?? humanize(stage);
const stageShort = (stage: string) => STAGE_SHORT[stage] ?? humanize(stage);
const stageClass = (stage: string) => STAGE_CLASS[stage] ?? "none";
const catLabel = (cat: string) => humanize(cat);

/** Server-computed SLA state wins; the hours fallback predates it. */
const isBreached = (d: DisputeItem) => d.sla?.breached ?? d.slaH < 0;

interface SlaPresentation {
  cls: "breach" | "warn" | "ok" | "none";
  label: string;
}

function slaPresentation(d: DisputeItem): SlaPresentation {
  if (d.sla) {
    if (d.sla.breached) {
      const clock = d.sla.firstResponse.breached ? d.sla.firstResponse : d.sla.resolution;
      const hours = Math.max(1, Math.floor(Math.abs(clock.remainingMinutes) / 60));
      return { cls: "breach", label: `Breached ${hours}h` };
    }
    const clock = d.sla.firstResponse.metAt ? d.sla.resolution : d.sla.firstResponse;
    if (clock.metAt) return { cls: "ok", label: "SLA met" };
    const hours = Math.max(0, Math.floor(clock.remainingMinutes / 60));
    return hours < 24
      ? { cls: "warn", label: `Due in ${hours}h` }
      : { cls: "ok", label: `Due in ${Math.floor(hours / 24)}d` };
  }
  if (!Number.isFinite(d.slaH)) return { cls: "none", label: "No deadline" };
  if (d.slaH < 0) {
    return { cls: "breach", label: `Breached ${Math.max(1, Math.round(Math.abs(d.slaH)))}h` };
  }
  const rounded = Math.round(d.slaH);
  if (rounded < 24) return { cls: "warn", label: `Due in ${Math.max(0, rounded)}h` };
  return { cls: "ok", label: `Due in ${Math.floor(rounded / 24)}d` };
}

type DisputeKpiTone = "warn" | "danger" | "success" | "info";
type DisputeChipTone = "neutral" | "info" | "danger";

interface DisputeKpiCardProps {
  label: string;
  tone: DisputeKpiTone;
  icon: LucideIcon;
  value: string;
  foot: string;
  chip?: string | null;
  chipTone?: DisputeChipTone;
  active: boolean;
  title: string;
  onClick: () => void;
}

/**
 * One summary card: a tinted label band, the figure and a foot line. The
 * disputes queue has no server-side weekly stats block, so the foot carries
 * what the number means and a chip carries the filter state instead of the
 * week-over-week delta the Risk/Support/Reports cards show.
 */
function DisputeKpiCard({
  label,
  tone,
  icon: Icon,
  value,
  foot,
  chip,
  chipTone = "neutral",
  active,
  title,
  onClick,
}: DisputeKpiCardProps) {
  const chipClass =
    chipTone === "neutral"
      ? "dispute-kpi-chip"
      : `dispute-kpi-chip dispute-kpi-chip-${chipTone}`;
  return (
    <button
      type="button"
      className={`dispute-kpi${active ? " is-active" : ""}`}
      onClick={onClick}
      aria-pressed={active}
      title={title}
    >
      <span className={`dispute-kpi-band dispute-kpi-band-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
      </span>
      <span className="dispute-kpi-value">{value}</span>
      <span className="dispute-kpi-foot">
        <span>{foot}</span>
        {chip ? (
          <span className={chipClass}>{chip}</span>
        ) : (
          <span className="dispute-kpi-chip" aria-hidden="true">
            —
          </span>
        )}
      </span>
    </button>
  );
}

interface DisputeCaseProps {
  sel: DisputeItem;
  outcome: DisputeOutcome | "";
  onOutcome: (o: DisputeOutcome | "") => void;
  split: number;
  onSplit: (n: number) => void;
  rec: string;
  onRec: (s: string) => void;
  busy: boolean;
  canMediate: boolean;
  canResolve: boolean;
  partialSplitEnabled: boolean;
  splitPreview: DisputeSplitPreview | null;
  previewLoading: boolean;
  previewError: string | null;
  onBack: () => void;
  onViewDeliverable: () => void;
  onResolve: () => void;
  onAward: () => void;
  onWorkflow: (kind: "claim" | "escalate" | "arbitration") => void;
  onEvidenceNote: () => void;
}

function DisputeCase({
  sel,
  outcome,
  onOutcome,
  split,
  onSplit,
  rec,
  onRec,
  busy,
  canMediate,
  canResolve,
  partialSplitEnabled,
  splitPreview,
  previewLoading,
  previewError,
  onBack,
  onViewDeliverable,
  onResolve,
  onAward,
  onWorkflow,
  onEvidenceNote,
}: DisputeCaseProps) {
  const fGross = splitPreview?.freelancerGrossMinor ?? 0;
  const cRefund = splitPreview?.clientRefundMinor ?? 0;
  const fee = splitPreview?.totalFeeMinor ?? 0;
  const wh = splitPreview?.withholdingTaxMinor ?? 0;
  const net = splitPreview?.freelancerNetMinor ?? 0;
  const feePctLabel = splitPreview
    ? ((splitPreview.freelancerFeeRate + splitPreview.providerFeeRate) * 100).toFixed(1)
    : "7.5";

  const decisionHint = !canResolve
    ? "View/mediation role only — final financial resolution requires disputes.resolve."
    : sel.stage === "RESOLVED"
      ? "Dispute is already resolved."
      : sel.stage === "STAGE_1_NEGOTIATION" || sel.stage === "STAGE_2_EVIDENCE"
        ? `Current stage is ${stageLabel(sel.stage)}. Advance to Stage 3 Mediation to settle.`
        : outcome
          ? `Outcome: ${OUTCOMES.find((o) => o.id === outcome)?.label ?? humanize(outcome)}`
          : "Select an outcome to preview the settlement math";

  return (
    <div className="dispute-case-page">
      <header className="dispute-case-head">
        <nav className="dispute-crumbs" aria-label="Breadcrumbs">
          <ol>
            <li>
              <a
                href="#dispute-queue"
                onClick={(event) => {
                  event.preventDefault();
                  onBack();
                }}
              >
                Dispute Mediation
              </a>
            </li>
            <li>
              <a
                href={`#dispute-${sel.id}`}
                aria-current="page"
                onClick={(event) => event.preventDefault()}
              >
                {catLabel(sel.cat)}
              </a>
            </li>
          </ol>
        </nav>

        <div className="dispute-case-title-row">
          <div className="dispute-case-heading">
            <h1 className="dispute-case-title">{sel.job}</h1>
            <div className="dispute-case-labels">
              <span className={`dispute-stage dispute-stage-${stageClass(sel.stage)}`}>
                {stageLabel(sel.stage)}
              </span>
              <SlaBadge h={sel.slaH} sla={sel.sla} />
            </div>
          </div>
          <div className="dispute-case-escrow">
            <span className="dispute-case-amount">{fmt2(sel.amt)}</span>
            <span className="dispute-escrow-sep" aria-hidden="true">
              ·
            </span>
            <span className="dispute-escrow-held">Escrow held</span>
          </div>
        </div>
      </header>

      <div className="dispute-case-grid">
        <div className="dispute-case-left">
          <section className="dispute-card" aria-labelledby="dispute-case-title">
            <h2 id="dispute-case-title" className="dispute-card-title">
              Case
            </h2>
            <dl className="dispute-rows">
              <div className="dispute-row">
                <dt>Category</dt>
                <dd>{catLabel(sel.cat)}</dd>
              </div>
              <div className="dispute-row">
                <dt>Opened</dt>
                <dd>{dts(sel.created)}</dd>
              </div>
              <div className="dispute-row">
                <dt>Client</dt>
                <dd className={sel.clientEmail ? undefined : "dispute-muted"}>
                  {sel.clientEmail ?? "—"}
                </dd>
              </div>
              <div className="dispute-row">
                <dt>Freelancer</dt>
                <dd className={sel.freelancerEmail ? undefined : "dispute-muted"}>
                  {sel.freelancerEmail ?? "—"}
                </dd>
              </div>
              <div className="dispute-row">
                <dt>Disputed milestone</dt>
                <dd>{sel.ms}</dd>
              </div>
            </dl>
          </section>

          <section className="dispute-scope" aria-labelledby="dispute-scope-title">
            <h2 id="dispute-scope-title" className="dispute-card-title">
              Original Scope &amp; Terms
            </h2>
            <p className="dispute-scope-copy">{sel.scope}</p>
            <div className="dispute-milestone">
              <span className="dispute-milestone-label">Disputed milestone</span>
              <strong>{sel.ms}</strong>
              <span className="dispute-milestone-amt">{fmt2(sel.amt)}</span>
            </div>
            <div className="dispute-deliverable">
              {sel.hasDel ? (
                <button
                  type="button"
                  className="dispute-deliverable-btn"
                  onClick={onViewDeliverable}
                >
                  <Eye size={14} aria-hidden="true" /> View deliverable file
                </button>
              ) : (
                <p className="dispute-deliverable-empty">
                  No deliverable file or link was formally attached to this milestone.
                </p>
              )}
            </div>
          </section>

          <section className="dispute-card" aria-labelledby="dispute-evidence-title">
            <h2 id="dispute-evidence-title" className="dispute-card-title">
              Stage 2 — Evidence Statements ({sel.ev.length})
            </h2>
            <div className="dispute-ev-list">
              {sel.ev.length === 0 ? (
                <p className="dispute-ev-empty">No evidence submitted by either party.</p>
              ) : (
                sel.ev.map((ev, i) => (
                  <div
                    className={`dispute-ev-bubble dispute-ev-${ev.side}${ev.internal ? " dispute-ev-internal" : ""}`}
                    key={i}
                  >
                    <div className="dispute-ev-head">
                      <strong>
                        {ev.roleLabel ||
                          (ev.side === "client"
                            ? "Client"
                            : ev.side === "freelancer"
                              ? "Freelancer"
                              : "Mediator")}
                        {ev.internal ? " · Internal Only" : ""}
                      </strong>
                      <time dateTime={ev.at}>{dts(ev.at)}</time>
                    </div>
                    <p>{ev.s}</p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        <div className="dispute-case-right">
          <section className="dispute-card" aria-labelledby="dispute-resolution-title">
            <h2 id="dispute-resolution-title" className="dispute-card-title">
              Mediation Resolution
            </h2>
            <div className="dispute-outcome-row" role="group" aria-label="Resolution outcome">
              {OUTCOMES.map((o) => {
                const disabled = o.id === "PARTIAL_SPLIT" && !partialSplitEnabled;
                return (
                  <button
                    key={o.id}
                    type="button"
                    disabled={disabled}
                    title={
                      disabled
                        ? "Partial split is disabled by the server feature flag."
                        : undefined
                    }
                    className={`dispute-outcome dispute-outcome-${o.tone}${outcome === o.id ? " is-active" : ""}`}
                    onClick={() => onOutcome(o.id)}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            {outcome === "PARTIAL_SPLIT" && partialSplitEnabled ? (
              <div className="dispute-split">
                <div className="dispute-split-lbl">
                  <label htmlFor="dispute-partial-split-range">
                    Freelancer share: <b>{split}%</b>
                  </label>
                  <span>{splitPreview ? fmt2(fGross) : "…"}</span>
                </div>
                <input
                  id="dispute-partial-split-range"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={split}
                  onChange={(e) => onSplit(Math.round(Number(e.target.value)))}
                />
              </div>
            ) : null}
            {outcome ? (
              <div className="dispute-calc">
                <h5>Resolution Financial Preview</h5>
                {previewLoading ? (
                  <p className="dispute-calc-note">Calculating authoritative split on server…</p>
                ) : previewError ? (
                  <p className="dispute-calc-note dispute-calc-error">{previewError}</p>
                ) : splitPreview ? (
                  <>
                    <div className="dispute-calc-row">
                      <span>Client receives (refund)</span>
                      <b>{fmt2(cRefund)}</b>
                    </div>
                    <div className="dispute-calc-row">
                      <span>Freelancer gross allocation</span>
                      <b>{fmt2(fGross)}</b>
                    </div>
                    <div className="dispute-calc-row sub">
                      <span>− Platform &amp; rail fee ({feePctLabel}%)</span>
                      <span>{fmt2(fee)}</span>
                    </div>
                    <div className="dispute-calc-row sub">
                      <span>− Withholding tax ({wh > 0 ? "WHT applied" : "deferred / 0%"})</span>
                      <span>{fmt2(wh)}</span>
                    </div>
                    <div className="dispute-calc-row total">
                      <span>Freelancer net receivable</span>
                      <b>{fmt2(net)}</b>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
            <label htmlFor="dispute-recommendation" className="dispute-field-label">
              Mediator recommendation &amp; rationale
            </label>
            <textarea
              id="dispute-recommendation"
              className="dispute-rec"
              placeholder="Explain the reason for this decision. This will be visible to both parties."
              value={rec}
              onChange={(e) => onRec(e.target.value)}
            />
          </section>

          <section className="dispute-card" aria-labelledby="dispute-workflow-title">
            <h2 id="dispute-workflow-title" className="dispute-card-title">
              Case workflow
            </h2>
            <p className="dispute-workflow-note">
              {canMediate
                ? "Claiming and arbitration apply in Stage 3 (Mediation); Escalate stage applies in Stage 1 (Negotiation). Mediator evidence notes can be attached in Stages 1–3."
                : "View-only role (disputes.view). Mediation workflow actions require DISPUTE_MEDIATOR, COMPLIANCE_ADMIN, or SUPER_ADMIN."}
            </p>
            <div className="dispute-workflow-actions">
              <button
                type="button"
                className="btn btn-tone-accent btn-subtle btn-sm"
                disabled={busy || !canMediate || sel.stage !== "STAGE_3_MEDIATION"}
                onClick={() => onWorkflow("claim")}
                title={
                  !canMediate
                    ? "Requires disputes.mediate permission"
                    : sel.stage !== "STAGE_3_MEDIATION"
                      ? `Claiming is available only in Stage 3 Mediation (current: ${sel.stage})`
                      : "Assign this mediation case to yourself"
                }
              >
                <HandHelping size={13} aria-hidden="true" /> Claim case
              </button>
              <button
                type="button"
                className="btn btn-tone-info btn-subtle btn-sm"
                disabled={
                  busy ||
                  !canMediate ||
                  sel.stage === "STAGE_4_ARBITRATION" ||
                  sel.stage === "RESOLVED"
                }
                onClick={onEvidenceNote}
                title={
                  !canMediate
                    ? "Requires disputes.mediate permission"
                    : sel.stage === "STAGE_4_ARBITRATION" || sel.stage === "RESOLVED"
                      ? `Evidence statements cannot be attached in stage ${sel.stage}`
                      : "Attach a mediator evidence statement to the case record"
                }
              >
                <FileText size={13} aria-hidden="true" /> Add evidence note
              </button>
              <button
                type="button"
                className="btn btn-tone-warning btn-sm"
                disabled={busy || !canMediate || sel.stage !== "STAGE_1_NEGOTIATION"}
                onClick={() => onWorkflow("escalate")}
                title={
                  !canMediate
                    ? "Requires disputes.mediate permission"
                    : sel.stage !== "STAGE_1_NEGOTIATION"
                      ? `Stage escalation applies only in Stage 1 Negotiation (current: ${sel.stage})`
                      : "Advance the dispute to Stage 2 Evidence"
                }
              >
                <TrendingUp size={13} aria-hidden="true" /> Escalate stage
              </button>
              <button
                type="button"
                className="btn btn-tone-danger btn-sm"
                disabled={busy || !canMediate || sel.stage !== "STAGE_3_MEDIATION"}
                onClick={() => onWorkflow("arbitration")}
                title={
                  !canMediate
                    ? "Requires disputes.mediate permission"
                    : sel.stage !== "STAGE_3_MEDIATION"
                      ? `Arbitration escalation applies only in Stage 3 Mediation (current: ${sel.stage})`
                      : "Move the dispute into stage 4 arbitration"
                }
              >
                <Scale size={13} aria-hidden="true" /> Send to arbitration
              </button>
            </div>
          </section>
        </div>
      </div>

      <div className="dispute-decision" role="region" aria-label="Case decision">
        <div className="dispute-decision-copy">
          <strong>Decision</strong>
          <span>{decisionHint}</span>
        </div>
        <div className="dispute-decision-actions">
          {sel.stage === "STAGE_4_ARBITRATION" ? (
            <button
              type="button"
              className="btn btn-tone-accent"
              disabled={!outcome || !rec.trim() || busy || !canResolve || previewLoading}
              title={
                !canResolve
                  ? "Recording arbitration awards requires disputes.resolve permission"
                  : undefined
              }
              onClick={onAward}
            >
              Record Arbitration Award
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-tone-success"
              disabled={
                !outcome || !rec.trim() || busy || !canResolve || sel.stage !== "STAGE_3_MEDIATION"
              }
              title={
                !canResolve
                  ? "Resolving disputes requires disputes.resolve permission"
                  : sel.stage !== "STAGE_3_MEDIATION"
                    ? `Final mediation resolution applies only in Stage 3 Mediation (current: ${sel.stage})`
                    : undefined
              }
              onClick={onResolve}
            >
              Confirm Final Resolution
            </button>
          )}
        </div>
        <div className="kbd-hint dispute-decision-kbd">
          <span className="kbd">↑</span> <span className="kbd">↓</span> move between cases
        </div>
      </div>
    </div>
  );
}

export default function DisputeQueue({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [stage, setStage] = useState("STAGE_3_MEDIATION");
  const [kpiFilter, setKpiFilter] = useState<"ALL" | "BREACHED">("ALL");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);
  const [outcome, setOutcome] = useState<DisputeOutcome | "">("");
  const [split, setSplit] = useState(50);
  const [rec, setRec] = useState("");
  const [busy, setBusy] = useState(false);
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);
  const [awardModalOpen, setAwardModalOpen] = useState(false);
  const [splitPreview, setSplitPreview] = useState<DisputeSplitPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const list = useListPage<DisputeItem>(
    (p) => opsListApi.disputes({ ...p, status: stage }),
    25,
    [stage],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;
  const partialSplitEnabled = Boolean(
    (list.extra as { partialSplitEnabled?: boolean } | null)?.partialSplitEnabled,
  );

  // The breach flag comes from the server (either clock missed). The
  // browser-side `slaH` is only the fallback for rows that predate the
  // server-side SLA.
  const visibleRows = kpiFilter === "BREACHED" ? rows.filter(isBreached) : rows;
  const sel =
    visibleRows.find((d) => d.id === selId) ?? rows.find((d) => d.id === selId) ?? null;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    setOutcome("");
    setRec("");
  }, [focusId]);

  /* A deep-linked case that is not on the current page (the staff queue has
     no fetch-by-id route) is found by widening the stage filter once. The
     `selId` guard keeps the widen from re-firing after the mediator closes
     the case and picks filters of their own. */
  useEffect(() => {
    if (!focusId || !selId || loading || sel) return;
    if (stage !== "" || kpiFilter !== "ALL") {
      setStage("");
      setKpiFilter("ALL");
    }
  }, [focusId, selId, loading, sel, stage, kpiFilter]);

  useEffect(() => {
    if (!sel || !outcome) {
      setSplitPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    if (outcome === "PARTIAL_SPLIT" && !partialSplitEnabled) {
      setSplitPreview(null);
      setPreviewError("Partial split settlement is currently disabled.");
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void opsApi
      .splitPreview(sel.id, {
        outcome,
        freelancerSharePct: outcome === "PARTIAL_SPLIT" ? split : undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setSplitPreview(res);
          setPreviewLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSplitPreview(null);
          setPreviewError(err instanceof Error ? err.message : "Failed to load preview");
          setPreviewLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sel?.id, outcome, split, partialSplitEnabled]);

  useHotkeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          ui.viewerOpen ||
          ui.paletteOpen ||
          isTyping() ||
          !selId ||
          !sel ||
          !visibleRows.length
        ) {
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const idx = visibleRows.findIndex((d) => d.id === selId);
        if (e.key === "ArrowDown" && idx >= 0 && idx < visibleRows.length - 1) {
          e.preventDefault();
          setSelId(visibleRows[idx + 1].id);
          setOutcome("");
          setRec("");
        }
        if (e.key === "ArrowUp" && idx > 0) {
          e.preventDefault();
          setSelId(visibleRows[idx - 1].id);
          setOutcome("");
          setRec("");
        }
      },
      [visibleRows, selId, sel, ui.viewerOpen, ui.paletteOpen],
    ),
  );

  const resolve = async () => {
    if (!sel || !outcome || !rec.trim()) {
      toast("Select an outcome and write the recommendation.");
      return;
    }
    setBusy(true);
    try {
      await opsApi.resolveDispute(sel.id, {
        outcome,
        splitPct: outcome === "PARTIAL_SPLIT" ? split : undefined,
        recommendation: rec.trim(),
      });
      toast(`Dispute resolved — ${outcome.replace(/_/g, " ").toLowerCase()}.`);
      setConfirmResolveOpen(false);
      setSelId(null);
      setOutcome("");
      setRec("");
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Resolve failed");
    } finally {
      setBusy(false);
    }
  };

  const awardArbitration = async ({ values }: { values: Record<string, string> }) => {
    if (!sel || !outcome || !rec.trim()) {
      toast("Select an outcome and write the recommendation.");
      return;
    }
    setBusy(true);
    try {
      await opsApi.awardDispute(sel.id, {
        awardReferenceNumber: values.awardReferenceNumber,
        outcome,
        recommendation: rec.trim(),
        split:
          outcome === "PARTIAL_SPLIT"
            ? (splitPreview?.freelancerGrossMinor ?? Math.round((sel.amt * split) / 100))
            : undefined,
      });
      toast(`Arbitration award recorded — ${outcome.replace(/_/g, " ").toLowerCase()}.`);
      setAwardModalOpen(false);
      setSelId(null);
      setOutcome("");
      setRec("");
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Arbitration award failed");
    } finally {
      setBusy(false);
    }
  };

  /* Non-terminal case actions. Each maps to a real backend route; the UI
     disables transitions that do not apply to the active stage and the server
     enforces the same stage & permission rules. */
  // Sensitive dispute controls fail closed while the signed-in staff identity
  // or permission matrix is unavailable. The backend still enforces the key.
  const canMediate = Boolean(ui.account && ui.hasPermission("disputes.mediate"));
  const canResolve = Boolean(ui.account && ui.hasPermission("disputes.resolve"));

  const workflow = async (kind: "claim" | "escalate" | "arbitration") => {
    if (!sel) return;
    setBusy(true);
    try {
      if (kind === "claim") {
        await opsApi.claimDispute(sel.id);
        toast("Case claimed and assigned to you.");
      } else if (kind === "escalate") {
        await opsApi.escalateDispute(sel.id);
        toast("Dispute escalated to the next stage.");
      } else {
        await opsApi.escalateToArbitration(sel.id);
        toast("Dispute moved to stage 4 arbitration.");
      }
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const submitEvidenceNote = async ({
    values,
    checked,
  }: {
    values: Record<string, string>;
    checked: boolean;
  }) => {
    if (!sel) return;
    setBusy(true);
    try {
      await opsApi.submitDisputeEvidence(sel.id, values.statement, checked);
      toast(
        checked
          ? "Internal staff note attached (hidden from parties)."
          : "Evidence statement attached to the case.",
      );
      setEvidenceModalOpen(false);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Action failed");
      setEvidenceModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const openCase = useCallback((id: string) => {
    setSelId(id);
    setOutcome("");
    setRec("");
    window.scrollTo({ top: 0 });
  }, []);

  const closeCase = useCallback(() => {
    setSelId(null);
    setOutcome("");
    setRec("");
  }, []);

  const viewDeliverable = () => {
    if (!sel) return;
    ui.openViewer(
      [
        {
          id: `del-${sel.id}`,
          t: `MILESTONE_DELIVERABLE — ${sel.ms}`,
          k: "deliverable",
          url: sel.deliverableUrl ?? undefined,
          name: `${sel.job} (${sel.id})`,
          doc: `Disputed Milestone: ${sel.ms}`,
          tin: `Escrow Held: ${fmt2(sel.amt)}`,
          scope: sel.scope,
          contractId: sel.id,
          status: sel.stage,
          createdAt: dt(sel.created),
          extraRows: [
            { label: "Dispute Category", value: catLabel(sel.cat) },
            { label: "Mediation Stage", value: stageLabel(sel.stage) },
            { label: "Milestone Escrow Value", value: fmt2(sel.amt) },
            { label: "Evidence Statements", value: `${sel.ev.length} attached` },
            {
              label: "Artifact Location",
              value: sel.deliverableUrl ?? "Uploaded file URL not returned",
            },
            {
              label: "SLA Status",
              value: !Number.isFinite(sel.slaH)
                ? "No SLA deadline"
                : sel.slaH < 0
                  ? `Breached ${Math.round(Math.abs(sel.slaH))}h ago`
                  : `Due in ${Math.round(sel.slaH)}h`,
            },
          ],
        },
      ],
      0,
    );
  };

  if (!selId) {
    if (loading && rows.length === 0) return <LoadingBox />;
    if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;
  }

  const breachedCount = rows.filter(isBreached).length;
  const escrowInView = visibleRows.reduce((sum, d) => sum + d.amt, 0);

  /* The widen effect above owns the "deep link not on this page yet" window;
     once the filters are as wide as they can get and the case is still
     missing, it genuinely is not in the queue. */
  const pendingWiden =
    Boolean(focusId) &&
    Boolean(selId) &&
    !sel &&
    !loading &&
    (stage !== "" || kpiFilter !== "ALL");
  const caseMissing = Boolean(selId) && !sel && !loading && !pendingWiden;

  const cRefund = splitPreview?.clientRefundMinor ?? 0;
  const fee = splitPreview?.totalFeeMinor ?? 0;
  const net = splitPreview?.freelancerNetMinor ?? 0;

  const kpiCards: DisputeKpiCardProps[] = [
    {
      label: "Matching disputes",
      tone: "warn",
      icon: Scale,
      value: total.toLocaleString(),
      foot: "Server total for this filter",
      chip: stage === "" ? "All stages" : stageShort(stage),
      chipTone: stage === "" ? "neutral" : "info",
      active: stage === "" && kpiFilter === "ALL",
      title: "Show disputes in every stage",
      onClick: () => {
        setStage("");
        setKpiFilter("ALL");
      },
    },
    {
      label: "On this page",
      tone: "info",
      icon: LayoutList,
      value: String(visibleRows.length),
      foot: "Loaded in this view",
      chip: total > 0 ? `of ${total.toLocaleString()}` : null,
      chipTone: "neutral",
      active: stage === "STAGE_3_MEDIATION" && kpiFilter === "ALL",
      title: "Filter to the Stage 3 Mediation queue",
      onClick: () => {
        setStage("STAGE_3_MEDIATION");
        setKpiFilter("ALL");
      },
    },
    {
      label: "Escrow in view",
      tone: "success",
      icon: Wallet,
      value: fmt(escrowInView),
      foot: "Held across these cases",
      chip: "Workbench",
      chipTone: "info",
      active: false,
      title: "Open the Escrow Oversight workbench",
      onClick: () => ui.navigate("escrow"),
    },
    {
      label: "SLA breached",
      tone: "danger",
      icon: TriangleAlert,
      value: String(breachedCount),
      foot: "Past the mediation deadline",
      chip: kpiFilter === "BREACHED" ? "Filtering" : "Filter",
      chipTone: kpiFilter === "BREACHED" ? "danger" : "neutral",
      active: kpiFilter === "BREACHED",
      title: "Filter to SLA-breached disputes",
      onClick: () => setKpiFilter(kpiFilter === "BREACHED" ? "ALL" : "BREACHED"),
    },
  ];

  const actionModals = (
    <>
      <OpsActionModal
        open={evidenceModalOpen}
        title="Attach Mediator Evidence Statement"
        description={sel ? `Case: ${sel.job} (${sel.ms})` : undefined}
        confirmLabel="Attach Evidence Statement"
        tone="info"
        busy={busy}
        fields={[
          {
            name: "statement",
            label: "Evidence Statement",
            placeholder: "Record mediator findings, deliverable inspection notes, or log references…",
            multiline: true,
            required: true,
            minLength: 10,
            maxLength: 2000,
          },
        ]}
        checkbox={{
          label: "Internal staff-only note (hidden from client and freelancer)",
          hint: "Internal notes are visible only in the Ops Console and excluded from party evidence views and bundles.",
          defaultChecked: true,
        }}
        onConfirm={submitEvidenceNote}
        onCancel={() => !busy && setEvidenceModalOpen(false)}
      />

      <ConfirmActionModal
        open={confirmResolveOpen}
        title="Confirm Dispute Mediation Resolution"
        description={
          sel
            ? `Apply financial settlement (${outcome ? outcome.replace(/_/g, " ") : ""}) to "${sel.ms}" on "${sel.job}".`
            : undefined
        }
        amountEtb={sel ? fmt2(sel.amt) : undefined}
        summaryRows={
          sel
            ? [
                { label: "Freelancer Net Receivable", value: fmt2(net) },
                { label: "Client Refund", value: fmt2(cRefund) },
                { label: "Total Fees", value: fmt2(fee) },
              ]
            : undefined
        }
        confirmLabel="Execute Resolution"
        tone="success"
        loading={busy}
        onConfirm={() => void resolve()}
        onCancel={() => !busy && setConfirmResolveOpen(false)}
      />

      <OpsActionModal
        open={awardModalOpen}
        title="Record Stage 4 Arbitration Award"
        description={
          sel
            ? `Record the binding external/institutional arbitration award for "${sel.job}" (${fmt2(sel.amt)}).`
            : undefined
        }
        confirmLabel="Execute Arbitration Award"
        tone="accent"
        busy={busy}
        disableSubmitUntilValid
        fields={[
          {
            name: "awardReferenceNumber",
            label: "Arbitration Award Reference Number",
            placeholder: "e.g. AACCSA-ARB-2026-0142",
            required: true,
            minLength: 4,
            maxLength: 200,
          },
        ]}
        onConfirm={awardArbitration}
        onCancel={() => !busy && setAwardModalOpen(false)}
      />
    </>
  );

  return (
    <div className="fade dispute-page">
      {selId ? (
        sel ? (
          <DisputeCase
            key={sel.id}
            sel={sel}
            outcome={outcome}
            onOutcome={setOutcome}
            split={split}
            onSplit={setSplit}
            rec={rec}
            onRec={setRec}
            busy={busy}
            canMediate={canMediate}
            canResolve={canResolve}
            partialSplitEnabled={partialSplitEnabled}
            splitPreview={splitPreview}
            previewLoading={previewLoading}
            previewError={previewError}
            onBack={closeCase}
            onViewDeliverable={viewDeliverable}
            onResolve={() => setConfirmResolveOpen(true)}
            onAward={() => setAwardModalOpen(true)}
            onWorkflow={(kind) => void workflow(kind)}
            onEvidenceNote={() => setEvidenceModalOpen(true)}
          />
        ) : (
          <div className="dispute-case-page">
            <header className="dispute-case-head">
              <nav className="dispute-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#dispute-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Dispute Mediation
                    </a>
                  </li>
                </ol>
              </nav>
            </header>
            {error ? (
              <ErrorBox error={error} reload={reload} />
            ) : caseMissing ? (
              <div className="dispute-missing">
                <Empty
                  icon={Scale}
                  title="This dispute could not be found"
                  description="It may have been resolved or withdrawn, or it sits outside the stages this queue shows. Return to the queue and search for it."
                  action={
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={closeCase}
                    >
                      Back to queue
                    </button>
                  }
                />
              </div>
            ) : (
              <LoadingBox label="Loading case…" />
            )}
          </div>
        )
      ) : (
        <>
          <div className="dispute-head">
            <h1 className="page-title">Dispute Mediation</h1>
          </div>

          <div className="dispute-kpi-grid" role="group" aria-label="Dispute queue summary">
            {kpiCards.map((card) => (
              <DisputeKpiCard key={card.label} {...card} />
            ))}
          </div>

          <div className="dispute-toolbar">
            <div className="dispute-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search disputes by client or freelancer email"
                placeholder="Search by client or freelancer email…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="dispute-toolbar-selects">
              <FilterSelect
                value={stage}
                onChange={(v) => {
                  setStage(v);
                  setKpiFilter("ALL");
                }}
                options={DISPUTE_STAGES}
                allLabel="All stages"
                label="Dispute stage"
                labels={STAGE_LABEL}
              />
              <button
                type="button"
                className="btn btn-ghost dispute-refresh"
                onClick={reload}
                aria-label="Refresh disputes"
                title="Refresh disputes"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? <ErrorBox error={error} reload={reload} /> : null}

          <div className="dispute-queue">
            <OpsTable
              bare
              heads={["Dispute", "Stage", "SLA", "Opened", "Escrow", ""]}
              foot={
                <Pager
                  page={page}
                  pages={pages}
                  total={total}
                  onPage={setPage}
                  unit="disputes"
                />
              }
            >
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <Empty
                      icon={Scale}
                      title="No disputes found"
                      description="Clear the search or change the stage filter to inspect mediation cases."
                      action={
                        stage !== "STAGE_3_MEDIATION" || kpiFilter !== "ALL" ? (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => {
                              setStage("STAGE_3_MEDIATION");
                              setKpiFilter("ALL");
                            }}
                          >
                            Show Stage 3 queue
                          </button>
                        ) : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                visibleRows.map((d) => {
                  const sla = slaPresentation(d);
                  return (
                    <tr
                      key={d.id}
                      className="clickable"
                      onClick={() => openCase(d.id)}
                    >
                      <td>
                        <div className="dispute-queue-job" title={d.job}>
                          {d.job}
                        </div>
                        <div className="dispute-queue-sub">{catLabel(d.cat)}</div>
                      </td>
                      <td>
                        <span
                          className={`dispute-stage dispute-stage-${stageClass(d.stage)}`}
                        >
                          {stageShort(d.stage)}
                        </span>
                      </td>
                      <td>
                        <span className={`dispute-sla dispute-sla-${sla.cls}`}>
                          {sla.label}
                        </span>
                      </td>
                      <td className="dispute-queue-date" title={dts(d.created)}>
                        {dt(d.created)}
                      </td>
                      <td className="dispute-queue-escrow">{fmt2(d.amt)}</td>
                      <td className="dispute-action-cell">
                        <button
                          type="button"
                          className="btn btn-tone-info btn-subtle dispute-review-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            openCase(d.id);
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

      {actionModals}
    </div>
  );
}