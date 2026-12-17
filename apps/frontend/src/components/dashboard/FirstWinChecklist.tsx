import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Clock,
  Compass,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { useI18n } from "../../i18n";
import { DASHBOARD_EXTRAS_COPY } from "./dashboardExtrasCopy";

export interface FirstWinChecklistProps {
  kycVerified: boolean;
  kycStatus?: string;
  hasProposal: boolean;
  hasContract: boolean;
  onNavigateView: (view: string) => void;
  onHideChecklist: () => void;
}

interface FirstWinStep {
  id: string;
  order: number;
  title: string;
  hint: string;
  done: boolean;
  pending?: boolean;
  pendingLabel?: string;
  locked: boolean;
  unlockLabel?: string;
  onUnlock?: () => void;
  actionLabel: string;
  onAction: () => void;
}

/**
 * Freelancer first-win checklist: verify identity, send the first proposal,
 * and win the first contract. Mirrors FirstRunChecklist for clients; shown
 * until the freelancer has a contract of their own or hides the guide.
 */
export function FirstWinChecklist({
  kycVerified,
  kycStatus,
  hasProposal,
  hasContract,
  onNavigateView,
  onHideChecklist,
}: FirstWinChecklistProps) {
  const { language } = useI18n();
  const extra = DASHBOARD_EXTRAS_COPY[language] ?? DASHBOARD_EXTRAS_COPY.en;
  const copy = extra.firstWin;
  const s = copy.steps;

  const kycUnderReview = !kycVerified && kycStatus === "UNDER_REVIEW";
  const kycHint = kycVerified
    ? s.kycVerifiedHint
    : kycUnderReview
      ? s.kycReviewHint
      : kycStatus === "REJECTED"
        ? s.kycRejectedHint
        : s.kycDefaultHint;

  const steps: FirstWinStep[] = [
    {
      id: "kyc",
      order: 1,
      title: s.kycTitle,
      hint: kycHint,
      done: kycVerified,
      pending: kycUnderReview,
      pendingLabel: kycUnderReview ? extra.underReviewBadge : undefined,
      locked: false,
      actionLabel: kycUnderReview ? s.kycActionStatus : s.kycActionVerify,
      onAction: () => onNavigateView("verification"),
    },
    {
      id: "proposal",
      order: 2,
      title: s.proposalTitle,
      hint: kycVerified ? s.proposalReadyHint : s.proposalLockedHint,
      done: hasProposal,
      locked: !kycVerified,
      unlockLabel: !kycVerified ? s.proposalUnlockLink : undefined,
      onUnlock: !kycVerified
        ? () => onNavigateView("verification")
        : undefined,
      actionLabel: s.proposalAction,
      onAction: () => onNavigateView("jobs"),
    },
    {
      id: "contract",
      order: 3,
      title: s.contractTitle,
      hint: s.contractHint,
      done: hasContract,
      locked: false,
      actionLabel: s.contractAction,
      onAction: () => onNavigateView("contracts"),
    },
  ];

  const completedCount = steps.filter((step) => step.done).length;

  return (
    <section
      className="sh-card sh-first-run-card"
      aria-label={copy.ariaLabel}
      data-tour="freelancer-first-win"
    >
      <div className="sh-first-run-head">
        <div>
          <div className="sh-first-run-eyebrow">
            <Compass size={15} aria-hidden="true" />
            <span>{copy.progressLabel(completedCount, steps.length)}</span>
          </div>
          <h3 className="sh-card-title" style={{ marginTop: 4 }}>
            {copy.heading}
          </h3>
          <p className="sh-card-desc">{copy.subtitle}</p>
        </div>

        <div className="sh-first-run-links">
          <button
            type="button"
            className="sh-text-action"
            onClick={() => onNavigateView("jobs")}
          >
            {copy.browseJobsBtn} <ArrowRight size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="sh-row-action-btn"
            onClick={onHideChecklist}
          >
            {copy.hideGuideBtn}
          </button>
        </div>
      </div>

      <ol className="sh-first-run-steps">
        {steps.map((step) => (
          <li
            key={step.id}
            className={`sh-first-run-step ${step.done ? "is-done" : ""} ${step.pending ? "is-pending" : ""} ${step.locked ? "is-locked" : ""}`}
          >
            <div className="sh-first-run-step-icon" aria-hidden="true">
              {step.done ? (
                <CheckCircle2 size={18} />
              ) : step.pending ? (
                <Clock size={17} />
              ) : step.locked ? (
                <Lock size={16} />
              ) : (
                <Circle size={17} />
              )}
            </div>
            <div className="sh-first-run-step-body">
              <div className="sh-first-run-step-title">
                <span className="sh-first-run-step-num sh-tabular">
                  {step.order}.
                </span>{" "}
                <span>{step.title}</span>
                {step.done && (
                  <span className="sh-first-run-done-label">
                    <CheckCircle2 size={13} aria-hidden="true" /> {copy.doneLabel}
                  </span>
                )}
                {!step.done && step.pending && step.pendingLabel && (
                  <span className="sh-first-run-pending-label">
                    <Clock size={13} aria-hidden="true" /> {step.pendingLabel}
                  </span>
                )}
              </div>
              <p className="sh-first-run-step-hint">{step.hint}</p>
            </div>
            {(!step.done || (step.locked && step.unlockLabel && step.onUnlock)) && (
              <div className="sh-first-run-step-actions">
                {step.locked && step.unlockLabel && step.onUnlock && (
                  <button
                    type="button"
                    className="sh-btn sh-btn-secondary sh-unlock-btn"
                    onClick={step.onUnlock}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>{step.unlockLabel}</span>
                  </button>
                )}
                {!step.done && (
                  <button
                    type="button"
                    className={
                      step.locked
                        ? "sh-btn sh-btn-secondary"
                        : "sh-row-action-btn"
                    }
                    disabled={step.locked}
                    onClick={step.onAction}
                  >
                    {step.actionLabel}{" "}
                    <ArrowRight size={12} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
