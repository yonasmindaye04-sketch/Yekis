// === IMPORTS ===
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Check,
  FileText,
  Gavel,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Send,
  Star,
  Trash2,
  UserRound,
  WalletCards,
  X,
} from "lucide-react";
import {
  api,
  type Contract,
  type Dispute,
  type EscrowFeeConfig,
  type Job,
  type MilestoneLedgerEntry,
  type Proposal,
} from "./api/client";
import { events } from "./analytics";
import { useI18n } from "./i18n";
import {
  WORKFLOW_WORKSPACE_COPY,
  type WorkflowWorkspaceCopy,
} from "./workflowWorkspaceCopy";
import {
  ConfirmActionModal,
  EscrowFeeBreakdown,
  formatEtbMajor,
  formatStatusLabel,
} from "./pages/ops/components/ui";
import { TbAlertTriangle } from "react-icons/tb";
import { Alert, AlertTitle } from "@/components/base-ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/base-ui/avatar";
import { FileUploader } from "@/components/ui/file-upload-1";
import { ContextualHelpTrigger } from "./components/guide/ContextualHelpTrigger";
import { ContractReviewPanel } from "./components/reviews/ContractReviewPanel";
import { saveFundReturnContext } from "./utils/fundReturnContext";

// === INTERFACES & TYPES ===
type MarketplaceRole = "CLIENT" | "FREELANCER" | "BOTH";

/** One editable row of a freelancer's proposal milestone breakdown. */
type ProposalMilestoneDraft = {
  title: string;
  amountEtb: string;
  dueDate: string;
};

const emptyProposalMilestone = (): ProposalMilestoneDraft => ({
  title: "",
  amountEtb: "",
  dueDate: "",
});
type BudgetPreset =
  | "ALL"
  | "UNDER_10K"
  | "10K_30K"
  | "30K_75K"
  | "OVER_75K"
  | "CUSTOM";
type DeadlineWindow = "ALL" | "3" | "7" | "14" | "30";

export const DEFAULT_CATEGORY_LABELS: Record<string, string> = {
  WEB_APP_DEVELOPMENT: "Web app development",
  GRAPHIC_DESIGN: "Graphic design",
  DIGITAL_MARKETING: "Digital marketing",
  CONTENT_WRITING: "Content writing",
  TRANSLATION: "Translation",
  DATA_ENTRY: "Data entry",
};

export const DEFAULT_CATEGORIES = Object.keys(DEFAULT_CATEGORY_LABELS);

const isHiring = (role: MarketplaceRole) => role === "CLIENT" || role === "BOTH";
const isWorking = (role: MarketplaceRole) => role === "FREELANCER" || role === "BOTH";

// === MAIN COMPONENT ===
const money = (minor: number) => formatEtbMajor(minor / 100);
const date = (value: string) => new Date(value).toLocaleDateString();
const label = (value: string, dict?: Record<string, string>) =>
  formatStatusLabel(value, dict);

function formatCategoryName(
  category: string,
  labelsMap: Record<string, string>,
): string {
  if (labelsMap[category]) return labelsMap[category];
  const normalized = category.replaceAll("_", " ").toLowerCase();
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function getDaysUntilDeadline(deadlineStr: string): number | null {
  const parsed = new Date(deadlineStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const targetStartOfDay = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
  ).getTime();
  return Math.round((targetStartOfDay - startOfToday) / 86_400_000);
}

/**
 * The files a freelancer attached to a proposal.
 *
 * The attachment itself is private object storage, so the chip opens it
 * through the API (which checks that the reader is one of the two parties)
 * rather than linking to a path.
 */
function ProposalAttachments({
  proposal,
  onOpen,
}: {
  proposal: Proposal;
  onOpen: (proposalId: string, index: number) => void;
}) {
  const files = proposal.attachments ?? [];
  if (files.length === 0) return null;
  return (
    <div className="proposal-attachments-list">
      {files.map((file, index) => (
        <button
          key={`${file.path}-${index}`}
          type="button"
          className="attachment-chip attachment-chip--open"
          onClick={() => onOpen(proposal.id, index)}
        >
          <Paperclip size={12} aria-hidden="true" />
          <span>{file.fileName}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The next step after a proposal is accepted.
 *
 * Accepting creates the contract — it does not start the work. Both sides
 * still have to sign it and the client still has to fund the first
 * milestone, so the accepted proposal says so and offers the one action
 * that moves things forward.
 */
function ProposalNextStep({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="proposal-next-step">
      <div className="proposal-next-step-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          className="sh-btn sh-btn-primary proposal-next-step-action"
          onClick={onAction}
        >
          {actionLabel} <ArrowRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function JobsWorkspace({
  role,
  openJobs,
  onChanged,
  categories = DEFAULT_CATEGORIES,
  categoryLabels = DEFAULT_CATEGORY_LABELS,
  section = "jobs",
  onBrowseJobs,
  onOpenChat,
  onSelectProfile,
  onOpenContract,
  onEditJob,
}: {
  role: MarketplaceRole;
  openJobs: Job[];
  onChanged: () => Promise<void>;
  categories?: string[];
  categoryLabels?: Record<string, string>;
  /**
   * Which half of the jobs workspace to render.
   *
   * Jobs and Proposals are two sidebar tabs, not two sub-tabs: the sidebar
   * owns the split, so the workspace just renders the half it was asked for.
   * "jobs" is the brief board — browse, publish, and the briefs you own.
   * "proposals" is the proposal pipeline — the bids you sent and the bids
   * you are receiving.
   */
  section?: "jobs" | "proposals";
  /** Called when the person asks to go back to the briefs board. */
  onBrowseJobs?: () => void;
  /** Opens a direct chat thread with a freelancer / applicant. */
  onOpenChat?: (recipientId: string, recipientName?: string) => void;
  /** Opens the public profile of a user. */
  onSelectProfile?: (userId: string) => void;
  /**
   * Opens a contract in the Contracts workspace.
   *
   * This is the "next step" after a proposal is accepted: the contract
   * exists, and both sides have to sign it before any money moves.
   */
  onOpenContract?: (contractId: string) => void;
  /**
   * Loads an OPEN brief into the posting form for editing.
   *
   * Absent when the shell has no publish form to edit (or the brief is no
   * longer editable), in which case no edit button is rendered.
   */
  onEditJob?: (job: Job) => void;
}) {
  const { language, t } = useI18n();
  const copy = WORKFLOW_WORKSPACE_COPY[language] ?? WORKFLOW_WORKSPACE_COPY.en;
  const jf = t.workspace.jobsFlow;
  const fb = t.workspace.feeBreakdown;
  const statuses = t.workspace.statuses;

  const [ownedJobs, setOwnedJobs] = useState<Job[]>([]);
  const [myProposals, setMyProposals] = useState<Proposal[]>([]);
  const [proposalsByJob, setProposalsByJob] = useState<
    Record<string, Proposal[]>
  >({});
  const showProposals = section === "proposals";
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [coverLetter, setCoverLetter] = useState("");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("7");
  const [dueDate, setDueDate] = useState("");
  const [proposalMilestones, setProposalMilestones] = useState<
    ProposalMilestoneDraft[]
  >([emptyProposalMilestone()]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [budgetPreset, setBudgetPreset] = useState<BudgetPreset>("ALL");
  const [customMinEtb, setCustomMinEtb] = useState("");
  const [customMaxEtb, setCustomMaxEtb] = useState("");
  const [deadlineWindow, setDeadlineWindow] = useState<DeadlineWindow>("ALL");
  const [withdrawTarget, setWithdrawTarget] = useState<Proposal | null>(null);
  const [pendingAccept, setPendingAccept] = useState<{
    proposalId: string;
    jobId: string;
    freelancerName: string;
    jobTitle: string;
    quotedAmountMinor: number;
    milestones: Proposal["milestoneBreakdown"];
  } | null>(null);

  const refresh = useCallback(async () => {
    if (isHiring(role)) {
      try {
        const jobs = await api.getMyJobs();
        setOwnedJobs(jobs);
        if (jobs.length > 0) {
          const entries = await Promise.all(
            jobs.map(
              async (job) => [job.id, await api.getJobProposals(job.id)] as const,
            ),
          );
          setProposalsByJob(Object.fromEntries(entries));
        } else {
          setProposalsByJob({});
        }
      } catch {
        // Retain current state on transient network error
      }
    }
    if (isWorking(role)) {
      try {
        const list = await api.getMyProposals();
        setMyProposals(list);
      } catch {
        // Retain current state on transient network error
      }
    }
  }, [role]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * Runs a workspace action and reports what actually happened.
   *
   * A failure is reported as a failure. The previous version applied an
   * optimistic local update and showed the SUCCESS message even when the
   * request had been rejected by the server — which is how "Proposal
   * accepted" could appear on screen while nothing had been accepted.
   */
  const act = async (
    operation: () => Promise<unknown>,
    success: string,
  ) => {
    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      await operation();
      setMessage(success);
      await Promise.all([refresh(), onChanged().catch(() => {})]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : copy.common.actionFailed;
      setErrorMessage(msg);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Opens an attachment of a proposal.
   *
   * The file lives in private object storage, so it is fetched with the
   * session token and handed to the browser as a blob. A failure is
   * reported rather than swallowed — a chip that silently does nothing is
   * indistinguishable from a broken feature.
   */
  const openAttachment = async (proposalId: string, index: number) => {
    setErrorMessage("");
    try {
      await api.openProposalAttachment(proposalId, index);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : copy.jobs.attachmentOpenFailed,
      );
    }
  };

  /**
   * Opens the proposal form for a brief.
   *
   * The client's suggested milestones are a starting point, not a constraint:
   * the freelancer may add or remove rows and change every amount. The only
   * hard rule is that the rows add up to the quote, which is what the server
   * locks into the contract when the proposal is accepted.
   */
  const openProposalForm = (job: Job) => {
    const deadline = job.deadline ? job.deadline.slice(0, 10) : "";
    const suggested = (job.proposedMilestones ?? []).map((milestone) => ({
      title: milestone.title ?? "",
      amountEtb: String(
        (milestone.amount?.amountMinor ??
          (milestone as unknown as { amountMinor?: number }).amountMinor ??
          0) / 100,
      ),
      dueDate: String(milestone.dueDate ?? "").slice(0, 10),
    }));
    const drafts =
      suggested.length > 0
        ? suggested
        : [
            {
              title: copy.jobs.defaultMilestoneTitle,
              amountEtb: String(job.budgetMaxMinor / 100),
              dueDate: deadline,
            },
          ];
    const suggestedTotal = drafts.reduce((sum, milestone) => {
      const amount = Number(milestone.amountEtb);
      return sum + (Number.isFinite(amount) ? amount : 0);
    }, 0);
    setProposalMilestones(drafts);
    setAmount(
      String(
        suggestedTotal > 0 ? suggestedTotal : job.budgetMaxMinor / 100,
      ),
    );
    setDueDate(deadline);
    setDetailJobId(null);
    setSelectedJobId(job.id);
    setErrorMessage("");
  };

  const updateProposalMilestone = (
    index: number,
    patch: Partial<ProposalMilestoneDraft>,
  ) => {
    setProposalMilestones((current) =>
      current.map((milestone, i) =>
        i === index ? { ...milestone, ...patch } : milestone,
      ),
    );
  };

  const submitProposal = async (job: Job) => {
    const amountMinor = Math.round(Number(amount) * 100);
    if (
      coverLetter.trim().length < 20 ||
      !Number.isFinite(amountMinor) ||
      amountMinor <= 0 ||
      !dueDate
    ) {
      setErrorMessage(copy.jobs.validationError);
      return;
    }

    const milestones = proposalMilestones.map((milestone) => {
      const milestoneAmountMinor = Math.round(Number(milestone.amountEtb) * 100);
      return {
        title: milestone.title.trim(),
        amountMinor: milestoneAmountMinor,
        dueDate: milestone.dueDate,
      };
    });
    if (
      milestones.some(
        (milestone) =>
          milestone.title.length < 3 ||
          !Number.isFinite(milestone.amountMinor) ||
          milestone.amountMinor <= 0 ||
          !milestone.dueDate,
      )
    ) {
      setErrorMessage(copy.jobs.validationError);
      return;
    }
    const breakdownMinor = milestones.reduce(
      (sum, milestone) => sum + milestone.amountMinor,
      0,
    );
    if (breakdownMinor !== amountMinor) {
      setErrorMessage(copy.jobs.milestoneBreakdownMismatch);
      return;
    }

    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      const attachmentPaths: string[] = [];
      for (const file of attachments) {
        const result = await api.uploadProposalAttachment(job.id, file);
        attachmentPaths.push(result.path);
      }

      await api.submitProposal({
        jobId: job.id,
        coverLetter: coverLetter.trim(),
        quotedAmountMinor: amountMinor,
        estimatedDays: Number(days),
        milestoneBreakdown: milestones,
        attachmentPaths,
      });
      events.proposalSubmitted();
      setMessage(copy.jobs.proposalSubmitted);
      setCoverLetter("");
      setAmount("");
      setDueDate("");
      setAttachments([]);
      setProposalMilestones([emptyProposalMilestone()]);
      setSelectedJobId(null);
      await Promise.all([refresh(), onChanged().catch(() => {})]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : copy.jobs.unableToSubmitProposal,
      );
    } finally {
      setBusy(false);
    }
  };

  /**
   * The client's own briefs — the Jobs tab half.
   *
   * The proposals that came in against these briefs live on the Proposals
   * tab, so this is a plain list of what you have published and how much
   * interest each brief has drawn.
   */
  const myBriefsPanel = isHiring(role) ? (
    <div className="sh-card" data-tour="jobs-my-briefs">
      <div className="sh-card-header">
        <div>
          <h3 className="sh-card-title">{jf.tabMyBriefs}</h3>
          <p className="sh-card-desc">{jf.tabMyBriefsDesc}</p>
        </div>
        <span className="sh-kbd">{copy.jobs.activeBriefsCount(ownedJobs.length)}</span>
      </div>
      {ownedJobs.length === 0 ? (
        <p className="empty-state">{jf.noBriefsYet}</p>
      ) : (
        <div className="workflow-stack">
          {ownedJobs.map((job) => (
            <article className="workflow-item sh-subcard" key={job.id}>
              <div className="workflow-item-head">
                <div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <span className="sh-status-inline emerald">
                      {label(job.status, statuses)}
                    </span>
                    <span className="sh-mono" style={{ fontSize: "0.84rem", fontWeight: 700, color: "var(--color-primary)" }}>
                      {money(job.budgetMinMinor)} – {money(job.budgetMaxMinor)}
                    </span>
                  </div>
                  <h3>{job.title}</h3>
                  <small className="sh-cell-meta">
                    {copy.common.categoryPrefix}: {formatCategoryName(job.category, categoryLabels)} · {copy.common.deadlinePrefix}:{" "}
                    <span className="sh-mono">{date(job.deadline)}</span>
                  </small>
                </div>
                <div className="workflow-actions">
                  <span className="sh-kbd">
                    {copy.jobs.proposalsCount(proposalsByJob[job.id]?.length ?? 0)}
                  </span>
                  {onEditJob && job.status === "OPEN" && (
                    <button
                      type="button"
                      className="sh-btn sh-btn-secondary"
                      onClick={() => onEditJob(job)}
                    >
                      <Pencil size={13} aria-hidden="true" />{" "}
                      {copy.jobs.editBriefBtn}
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  ) : null;

  /**
   * The proposal pipeline — the Proposals tab half.
   *
   * Every brief the client has published, and the proposals that came in
   * against it. Shortlisting, accepting and rejecting all happen here,
   * because this is the tab that a proposal notification points at.
   */
  const hiringPanel = isHiring(role) ? (
    <div className="sh-card" data-tour="proposals-hiring-pipeline">
      <div className="sh-card-header">
        <div>
          <div className="yk-help-heading-row">
            <h3 className="sh-card-title">{jf.pipelineTitle}</h3>
            <ContextualHelpTrigger helpId="proposals-pipeline" />
          </div>
          <p className="sh-card-desc">{jf.pipelineDesc}</p>
        </div>
        <span className="sh-kbd">{copy.jobs.activeBriefsCount(ownedJobs.length)}</span>
      </div>
      {ownedJobs.length === 0 ? (
        <p className="empty-state">{copy.jobs.yourPublishedJobsEmpty}</p>
      ) : (
        <div className="workflow-stack">
          {ownedJobs.map((job) => (
            <article className="workflow-item sh-subcard" key={job.id}>
              <div className="workflow-item-head">
                <div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <span className="sh-status-inline emerald">
                      {label(job.status, statuses)}
                    </span>
                    <span className="sh-mono" style={{ fontSize: "0.84rem", fontWeight: 700, color: "var(--color-primary)" }}>
                      {money(job.budgetMinMinor)} – {money(job.budgetMaxMinor)}
                    </span>
                  </div>
                  <h3>{job.title}</h3>
                  <p>{job.description}</p>
                  <small className="sh-cell-meta">
                    {copy.common.categoryPrefix}: {formatCategoryName(job.category, categoryLabels)} · {copy.common.deadlinePrefix}:{" "}
                    <span className="sh-mono">{date(job.deadline)}</span>
                  </small>
                </div>
                <span className="sh-kbd">
                  {copy.jobs.proposalsCount(proposalsByJob[job.id]?.length ?? 0)}
                </span>
              </div>
              {(proposalsByJob[job.id] ?? []).length > 0 && (
                <div className="proposal-list">
                  {proposalsByJob[job.id].map((proposal) => {
                    const fl = proposal.freelancer;
                    const flName =
                      fl?.displayName ||
                      [fl?.firstName, fl?.lastName].filter(Boolean).join(" ") ||
                      fl?.email ||
                      copy.common.freelancerFallback;
                    const flInitials = fl
                      ? (
                          (fl.displayName ?? `${fl.firstName} ${fl.lastName}`)
                            .trim()
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((w) => w[0]?.toUpperCase() ?? "")
                            .join("")
                        )
                      : "?";
                    const isVerified = fl?.kyc?.status === "VERIFIED";
                    return (
                    <div
                      className="proposal-row"
                      key={proposal.id}
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 12,
                      }}
                    >
                      <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                        {/* Freelancer identity row */}
                        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 5 }}>
                          <Avatar className="size-9 rounded-[7px] shrink-0">
                            {fl?.avatarUrl && (
                              <AvatarImage src={fl.avatarUrl} alt={flName} />
                            )}
                            <AvatarFallback className="rounded-[7px] text-white" style={{ background: "var(--color-primary)", fontSize: "0.78rem", fontWeight: 700 }}>
                              {flInitials}
                            </AvatarFallback>
                          </Avatar>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                              <strong style={{ fontSize: "0.92rem", color: "var(--color-text)" }}>
                                {flName}
                              </strong>
                              {isVerified && (
                                <BadgeCheck
                                  size={15}
                                  aria-label={jf.verifiedBadgeLabel}
                                  style={{ color: "var(--color-primary)", flexShrink: 0 }}
                                />
                              )}
                              {onSelectProfile && fl?.id && (
                                <button
                                  type="button"
                                  className="sh-icon-only-btn"
                                  style={{ padding: "0 2px" }}
                                  aria-label={jf.viewProfileLabel}
                                  onClick={() => onSelectProfile(fl.id)}
                                >
                                  <UserRound size={13} />
                                </button>
                              )}
                            </div>
                            {/* Rating + completed jobs */}
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
                              {fl?.ratingAverage !== null && fl?.ratingAverage !== undefined ? (
                                <span style={{ display: "flex", alignItems: "center", gap: 3, fontSize: "0.78rem", color: "var(--color-text-secondary)", fontWeight: 700 }}>
                                  <Star size={11} style={{ color: "#f59e0b", fill: "#f59e0b" }} />
                                  {fl.ratingAverage.toFixed(1)}
                                  <span style={{ fontWeight: 400 }}>({fl.ratingCount})</span>
                                </span>
                              ) : (
                                <span style={{ fontSize: "0.78rem", color: "var(--color-text-secondary)", fontWeight: 700 }}>
                                  {jf.ratingNewLabel}
                                </span>
                              )}
                              {(fl?.totalJobsCompleted ?? 0) > 0 && (
                                <span style={{ fontSize: "0.78rem", color: "var(--color-text-secondary)" }}>
                                  · {fl!.totalJobsCompleted === 1 ? jf.jobsDoneSingular : `${fl!.totalJobsCompleted} ${jf.jobsDonePlural}`}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "3px 0 6px" }}>
                          <span className="sh-mono" style={{ fontWeight: 600, color: "var(--color-primary)", fontSize: "0.86rem" }}>
                            {money(proposal.quotedAmountMinor)}
                          </span>
                          <span className="sh-mono" style={{ color: "var(--color-text-secondary)", fontSize: "0.82rem" }}>
                            · {copy.common.daysCount(proposal.estimatedDays)}
                          </span>
                          <span
                            className={`sh-status-inline ${
                              proposal.status === "ACCEPTED"
                                ? "emerald"
                                : proposal.status === "REJECTED"
                                  ? "crimson"
                                  : "amber"
                            }`}
                          >
                            {label(proposal.status, statuses)}
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--color-text-secondary)", lineHeight: 1.45 }}>
                          {proposal.coverLetter}
                        </p>
                        {proposal.milestoneBreakdown?.length > 0 && (
                          <details className="proposal-milestones">
                            <summary className="sh-cell-meta">
                              {copy.jobs.milestonesHeading} (
                              {proposal.milestoneBreakdown.length})
                            </summary>
                            <ul>
                              {proposal.milestoneBreakdown.map(
                                (milestone, index) => (
                                  <li key={index}>
                                    <span>{milestone.title}</span>
                                    <span className="sh-mono">
                                      {money(milestone.amount.amountMinor)} ·{" "}
                                      {date(milestone.dueDate)}
                                    </span>
                                  </li>
                                ),
                              )}
                            </ul>
                          </details>
                        )}
                        <ProposalAttachments
                          proposal={proposal}
                          onOpen={(proposalId, index) =>
                            void openAttachment(proposalId, index)
                          }
                        />
                      </div>
                      {proposal.status === "ACCEPTED" && (
                        <div className="proposal-row-next-step">
                          <ProposalNextStep
                            title={copy.jobs.clientAcceptedNextStepTitle}
                            description={copy.jobs.clientAcceptedNextStepDesc}
                            actionLabel={
                              job.contract?.id && onOpenContract
                                ? copy.jobs.openContractBtn
                                : undefined
                            }
                            onAction={
                              job.contract?.id && onOpenContract
                                ? () => onOpenContract(job.contract!.id!)
                                : undefined
                            }
                          />
                        </div>
                      )}
                      {["SUBMITTED", "SHORTLISTED"].includes(proposal.status) && (
                        <div className="workflow-actions" style={{ flexShrink: 0, marginTop: 4 }}>
                          {onOpenChat && proposal.freelancerId && (
                            <button
                              type="button"
                              className="sh-btn sh-btn-secondary"
                              onClick={() =>
                                onOpenChat(
                                  proposal.freelancerId,
                                  fl?.displayName || [fl?.firstName, fl?.lastName].filter(Boolean).join(" ") || fl?.email,
                                )
                              }
                            >
                              <MessageSquare size={13} /> Chat
                            </button>
                          )}
                          {proposal.status === "SUBMITTED" && (
                            <button
                              className="sh-btn sh-btn-secondary"
                              disabled={busy}
                              onClick={() =>
                                void act(
                                  () => api.decideProposal(proposal.id, "SHORTLISTED"),
                                  copy.jobs.proposalShortlisted,
                                )
                              }
                            >
                              {copy.jobs.shortlistBtn}
                            </button>
                          )}
                          <button
                            className="sh-btn sh-btn-primary"
                            disabled={busy}
                            onClick={() =>
                              setPendingAccept({
                                proposalId: proposal.id,
                                jobId: job.id,
                                freelancerName: flName,
                                jobTitle: job.title,
                                quotedAmountMinor: proposal.quotedAmountMinor,
                                milestones: proposal.milestoneBreakdown ?? [],
                              })
                            }
                          >
                            {copy.jobs.acceptBtn} <Check size={14} />
                          </button>
                          <button
                            className="sh-icon-only-btn"
                            disabled={busy}
                            onClick={() =>
                              void act(
                                () => api.decideProposal(proposal.id, "REJECTED"),
                                copy.jobs.proposalRejected,
                              )
                            }
                            aria-label={copy.jobs.rejectProposalAria}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  ) : null;

  const proposalByJob = new Map(
    myProposals.map((proposal) => [proposal.jobId, proposal]),
  );
  const effectiveOpenJobs = openJobs;

  const availableCategories = Array.from(
    new Set([
      ...categories,
      ...effectiveOpenJobs.map((j) => j.category).filter(Boolean),
    ]),
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedCategory !== "ALL" ||
    budgetPreset !== "ALL" ||
    deadlineWindow !== "ALL";

  const resetAllFilters = () => {
    setSearchQuery("");
    setSelectedCategory("ALL");
    setBudgetPreset("ALL");
    setCustomMinEtb("");
    setCustomMaxEtb("");
    setDeadlineWindow("ALL");
  };

  const filteredOpenJobs = effectiveOpenJobs.filter((j) => {
    // 1. Keyword search (title, description, or category label)
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const catLabel = formatCategoryName(j.category, categoryLabels).toLowerCase();
      const matchesKeyword =
        j.title.toLowerCase().includes(q) ||
        j.description.toLowerCase().includes(q) ||
        catLabel.includes(q);
      if (!matchesKeyword) return false;
    }

    // 2. Category filter
    if (selectedCategory !== "ALL" && j.category !== selectedCategory) {
      return false;
    }

    // 3. Budget range filter (overlap-aware in minor ETB units)
    if (budgetPreset !== "ALL") {
      let minMinor = 0;
      let maxMinor = Number.POSITIVE_INFINITY;
      if (budgetPreset === "UNDER_10K") {
        maxMinor = 10_000 * 100;
      } else if (budgetPreset === "10K_30K") {
        minMinor = 10_000 * 100;
        maxMinor = 30_000 * 100;
      } else if (budgetPreset === "30K_75K") {
        minMinor = 30_000 * 100;
        maxMinor = 75_000 * 100;
      } else if (budgetPreset === "OVER_75K") {
        minMinor = 75_000 * 100;
      } else if (budgetPreset === "CUSTOM") {
        const parsedMin =
          customMinEtb.trim() !== "" ? Number(customMinEtb) : Number.NaN;
        const parsedMax =
          customMaxEtb.trim() !== "" ? Number(customMaxEtb) : Number.NaN;
        if (Number.isFinite(parsedMin) && parsedMin >= 0) {
          minMinor = Math.round(parsedMin * 100);
        }
        if (Number.isFinite(parsedMax) && parsedMax >= 0) {
          maxMinor = Math.round(parsedMax * 100);
        }
      }
      if (minMinor > maxMinor) return false;
      const jobMin = j.budgetMinMinor ?? 0;
      const jobMax = j.budgetMaxMinor ?? jobMin;
      if (jobMax < minMinor || jobMin > maxMinor) {
        return false;
      }
    }

    // 4. Deadline proximity filter (due within N days from today)
    if (deadlineWindow !== "ALL") {
      const maxDays = Number(deadlineWindow);
      const daysUntil = getDaysUntilDeadline(j.deadline);
      if (daysUntil === null || daysUntil < 0 || daysUntil > maxDays) {
        return false;
      }
    }

    return true;
  });

  const proposalMilestoneTotalMinor = proposalMilestones.reduce(
    (sum, milestone) => {
      const amountMinor = Math.round(Number(milestone.amountEtb) * 100);
      return sum + (Number.isFinite(amountMinor) ? amountMinor : 0);
    },
    0,
  );

  return (
    <div className="workflow-stack">
      {message && (
        <Alert variant="success" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-emerald-600 dark:bg-emerald-600/80 rounded-[5px] text-white">
              <Check className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{message}</AlertTitle>
        </Alert>
      )}
      {errorMessage && (
        <Alert variant="destructive" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-destructive dark:bg-destructive/60 rounded-[5px] text-white">
              <TbAlertTriangle className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{errorMessage}</AlertTitle>
        </Alert>
      )}
      {showProposals ? hiringPanel : myBriefsPanel}

      {isWorking(role) && showProposals && (
        <section className="sh-card" data-tour="proposals-my-list">
          <div className="sh-card-header">
            <div>
              <div className="yk-help-heading-row">
                <h3 className="sh-card-title">{jf.tabMyProposals}</h3>
                <ContextualHelpTrigger helpId="proposals-pipeline" />
              </div>
              <p className="sh-card-desc">{copy.jobs.myProposalsDesc}</p>
            </div>
            <span className="sh-kbd sh-mono">
              {copy.jobs.bidsCount(myProposals.length)}
            </span>
          </div>
          {myProposals.length === 0 ? (
            <div style={{ padding: "24px 8px", textAlign: "center" }}>
              <p style={{ fontWeight: 700, margin: "0 0 6px", color: "var(--color-text)" }}>
                {jf.noProposalsYetTitle}
              </p>
              <p style={{ margin: "0 0 14px", fontSize: "0.86rem", color: "var(--color-text-secondary)" }}>
                {jf.noProposalsYetDesc}
              </p>
              <button
                type="button"
                className="sh-btn sh-btn-primary"
                onClick={() => onBrowseJobs?.()}
              >
                <Briefcase size={14} /> {jf.tabBrowseBriefs}
              </button>
            </div>
          ) : (
            <div className="sh-compact-list">
              {myProposals.map((proposal) => (
                <div className="sh-compact-row-wrap" key={proposal.id}>
                <div className="sh-compact-row">
                  <div className="sh-compact-row-main">
                    <div className="sh-cell-primary">
                      {proposal.job?.title ?? copy.common.jobBriefFallback}
                    </div>
                    <div className="sh-cell-meta">
                      <span className="sh-mono">{money(proposal.quotedAmountMinor)}</span>
                      <span>·</span>
                      <span className="sh-mono">
                        {copy.common.daysDelivery(proposal.estimatedDays)}
                      </span>
                    </div>
                    <ProposalAttachments
                      proposal={proposal}
                      onOpen={(proposalId, index) =>
                        void openAttachment(proposalId, index)
                      }
                    />
                  </div>
                  <div className="sh-compact-row-right">
                    <span
                      className={`sh-status-inline ${
                        proposal.status === "ACCEPTED"
                          ? "emerald"
                          : proposal.status === "REJECTED"
                            ? "crimson"
                            : "amber"
                      }`}
                    >
                      {label(proposal.status, statuses)}
                    </span>
                    {["SUBMITTED", "SHORTLISTED"].includes(proposal.status) && (
                      <button
                        type="button"
                        className="sh-row-action-btn"
                        disabled={busy}
                        onClick={() => setWithdrawTarget(proposal)}
                      >
                        {jf.withdrawBtn}
                      </button>
                    )}
                  </div>
                </div>
                {proposal.status === "ACCEPTED" && (
                  <ProposalNextStep
                    title={copy.jobs.freelancerAcceptedNextStepTitle}
                    description={copy.jobs.freelancerAcceptedNextStepDesc}
                    actionLabel={
                      proposal.job?.contract?.id && onOpenContract
                        ? copy.jobs.openContractBtn
                        : undefined
                    }
                    onAction={
                      proposal.job?.contract?.id && onOpenContract
                        ? () => onOpenContract(proposal.job!.contract!.id)
                        : undefined
                    }
                  />
                )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {!showProposals && isWorking(role) && (
        <div className="sh-card" data-tour="jobs-board-list">
          <div className="sh-card-header">
            <div>
              <h3 className="sh-card-title">{jf.tabBrowseBriefs}</h3>
              <p className="sh-card-desc">{copy.jobs.browseBriefsDesc}</p>
            </div>
            <span className="sh-kbd sh-mono">
              {copy.jobs.showingBriefsCount(
                filteredOpenJobs.length,
                effectiveOpenJobs.length,
              )}
            </span>
          </div>

          {/* Compact Multi-Criteria Filter Bar */}
          <div
            className="sh-table-toolbar"
            role="region"
            aria-label={copy.jobs.filterOpenBriefsAria}
            data-tour="jobs-filters"
            style={{
              paddingBottom: 12,
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            <div className="sh-search-input-wrap" style={{ minWidth: 220, flex: "1 1 240px" }}>
              <Search size={14} />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={jf.searchPlaceholder}
                aria-label={copy.jobs.searchBriefsAria}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="sh-clear-input"
                  onClick={() => setSearchQuery("")}
                  aria-label={copy.jobs.clearSearchAria}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <select
                className="sh-select"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label={copy.jobs.filterCategoryAria}
              >
                <option value="ALL">{copy.jobs.allCategories}</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {formatCategoryName(cat, categoryLabels)}
                  </option>
                ))}
              </select>

              <select
                className="sh-select"
                value={budgetPreset}
                onChange={(e) => {
                  const next = e.target.value as BudgetPreset;
                  setBudgetPreset(next);
                  if (next !== "CUSTOM") {
                    setCustomMinEtb("");
                    setCustomMaxEtb("");
                  }
                }}
                aria-label={copy.jobs.filterBudgetAria}
              >
                <option value="ALL">{copy.jobs.budgetAll}</option>
                <option value="UNDER_10K">{copy.jobs.budgetUnder10k}</option>
                <option value="10K_30K">{copy.jobs.budget10kTo30k}</option>
                <option value="30K_75K">{copy.jobs.budget30kTo75k}</option>
                <option value="OVER_75K">{copy.jobs.budgetOver75k}</option>
                <option value="CUSTOM">{copy.jobs.budgetCustom}</option>
              </select>

              {budgetPreset === "CUSTOM" && (
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <input
                    type="number"
                    min="0"
                    step="500"
                    className="sh-mono"
                    value={customMinEtb}
                    onChange={(e) => setCustomMinEtb(e.target.value)}
                    placeholder={copy.jobs.minEtbPlaceholder}
                    aria-label={copy.jobs.minEtbAria}
                    style={{
                      width: 104,
                      height: 34,
                      padding: "0 10px",
                      fontSize: "0.78rem",
                      borderRadius: "var(--sh-radius)",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg)",
                      color: "var(--color-text)",
                    }}
                  />
                  <span
                    aria-hidden="true"
                    style={{
                      color: "var(--color-neutral-text, #64748b)",
                      fontSize: "0.78rem",
                    }}
                  >
                    –
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="500"
                    className="sh-mono"
                    value={customMaxEtb}
                    onChange={(e) => setCustomMaxEtb(e.target.value)}
                    placeholder={copy.jobs.maxEtbPlaceholder}
                    aria-label={copy.jobs.maxEtbAria}
                    style={{
                      width: 104,
                      height: 34,
                      padding: "0 10px",
                      fontSize: "0.78rem",
                      borderRadius: "var(--sh-radius)",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
              )}

              <select
                className="sh-select"
                value={deadlineWindow}
                onChange={(e) =>
                  setDeadlineWindow(e.target.value as DeadlineWindow)
                }
                aria-label={copy.jobs.filterDeadlineAria}
              >
                <option value="ALL">{copy.jobs.deadlineAll}</option>
                <option value="3">{copy.jobs.deadline3Days}</option>
                <option value="7">{copy.jobs.deadline7Days}</option>
                <option value="14">{copy.jobs.deadline14Days}</option>
                <option value="30">{copy.jobs.deadline30Days}</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  className="sh-btn sh-btn-secondary"
                  onClick={resetAllFilters}
                >
                  <X size={13} /> {copy.jobs.resetFiltersBtn}
                </button>
              )}
            </div>
          </div>

          {filteredOpenJobs.length === 0 ? (
            <div style={{ padding: "24px 8px", textAlign: "center" }}>
              <p className="empty-state" style={{ marginBottom: 10 }}>
                {jf.noMatchingJobs}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="sh-btn sh-btn-secondary"
                  onClick={resetAllFilters}
                >
                  {jf.clearSearchBtn}
                </button>
              )}
            </div>
          ) : (
            <div className="workflow-stack">
              {filteredOpenJobs.map((job) => {
                const existing = proposalByJob.get(job.id);
                const showDetail = detailJobId === job.id;
                const showForm = selectedJobId === job.id;
                const daysUntil = getDaysUntilDeadline(job.deadline);

                return (
                  <article className="workflow-item sh-subcard" key={job.id}>
                    <div
                      className="workflow-item-head"
                      style={showDetail ? { cursor: "pointer" } : {}}
                      onClick={() =>
                        !showForm && setDetailJobId(showDetail ? null : job.id)
                      }
                    >
                      <div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                          <span className="sh-status-inline emerald">
                            {label(job.status || "OPEN", statuses)}
                          </span>
                          <span className="sh-mono" style={{ fontSize: "0.84rem", fontWeight: 700, color: "var(--color-primary)" }}>
                            {money(job.budgetMinMinor)} – {money(job.budgetMaxMinor)}
                          </span>
                        </div>
                        <h3>{job.title}</h3>
                        {!showDetail && (
                          <p>
                            {job.description.substring(0, 160)}
                            {job.description.length > 160 ? "..." : ""}
                          </p>
                        )}
                        <small className="sh-cell-meta">
                          {copy.common.categoryPrefix}: {formatCategoryName(job.category, categoryLabels)} · {copy.common.deadlinePrefix}:{" "}
                          <span className="sh-mono">{date(job.deadline)}</span>
                          {daysUntil !== null && (
                            <>
                              {" "}
                              ·{" "}
                              <span className="sh-mono">
                                {daysUntil < 0
                                  ? copy.jobs.daysOverdue(Math.abs(daysUntil))
                                  : daysUntil === 0
                                    ? copy.jobs.dueToday
                                    : copy.jobs.daysLeft(daysUntil)}
                              </span>
                            </>
                          )}
                        </small>
                      </div>
                      {existing ? (
                        <span className="sh-status-inline amber">
                          {label(existing.status, statuses)}
                        </span>
                      ) : (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                          {!showForm && (
                            <>
                              <button
                                type="button"
                                className="sh-btn sh-btn-secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDetailJobId(showDetail ? null : job.id);
                                }}
                              >
                                {showDetail ? jf.hideDetailsBtn : jf.viewDetailsBtn}
                              </button>
                              <button
                                type="button"
                                className="sh-btn sh-btn-primary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openProposalForm(job);
                                }}
                              >
                                {jf.applyBtn}
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {showDetail && !showForm && (
                      <div className="job-detail-panel" style={{ marginTop: 14 }}>
                        <h4>{copy.jobs.scopeDeliverablesHeading}</h4>
                        <p>{job.description}</p>
                        {!existing && (
                          <button
                            type="button"
                            className="sh-btn sh-btn-primary"
                            style={{ marginTop: 12 }}
                            onClick={() => {
                              openProposalForm(job);
                            }}
                          >
                            {jf.submitProposalTitle} <ArrowRight size={14} />
                          </button>
                        )}
                      </div>
                    )}

                    {showForm && !existing && (
                      <div className="inline-workflow-form">
                        <div
                          style={{
                            gridColumn: "1 / -1",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <h3 style={{ margin: 0, fontSize: "0.95rem" }}>
                            {jf.submitProposalTitle}
                          </h3>
                          <button
                            type="button"
                            className="sh-btn sh-btn-secondary"
                            onClick={() => {
                              setSelectedJobId(null);
                              setDetailJobId(job.id);
                            }}
                          >
                            {jf.backToBriefBtn}
                          </button>
                        </div>
                        <label className="form-wide">
                          {jf.coverLetterLabel}
                          <textarea
                            value={coverLetter}
                            onChange={(event) => setCoverLetter(event.target.value)}
                            minLength={20}
                            placeholder={jf.coverLetterPlaceholder}
                          />
                        </label>
                        <label>
                          {jf.quoteEtbLabel}
                          <input
                            type="number"
                            min="1"
                            value={amount}
                            onChange={(event) => setAmount(event.target.value)}
                            placeholder={String(Math.round(job.budgetMaxMinor / 100))}
                          />
                        </label>
                        <label>
                          {jf.estimatedDaysLabel}
                          <input
                            type="number"
                            min="1"
                            value={days}
                            onChange={(event) => setDays(event.target.value)}
                          />
                        </label>
                        <label>
                          {jf.dueDateLabel}
                          <input
                            type="date"
                            value={dueDate}
                            onChange={(event) => setDueDate(event.target.value)}
                          />
                        </label>

                        <div
                          className="proposal-milestone-builder form-wide"
                          style={{ gridColumn: "1 / -1" }}
                        >
                          <strong style={{ fontSize: "0.9rem" }}>
                            {copy.jobs.proposalMilestonesLabel}
                          </strong>
                          <p
                            className="sh-cell-meta"
                            style={{ margin: "4px 0 10px" }}
                          >
                            {copy.jobs.proposalMilestonesDesc}
                          </p>
                          <div className="milestone-plan-rows">
                            {proposalMilestones.map((milestone, index) => (
                              <div className="milestone-plan-row" key={index}>
                                <label>
                                  {copy.jobs.milestoneTitleLabel}
                                  <input
                                    value={milestone.title}
                                    onChange={(event) =>
                                      updateProposalMilestone(index, {
                                        title: event.target.value,
                                      })
                                    }
                                    minLength={3}
                                    required
                                  />
                                </label>
                                <label>
                                  {copy.jobs.milestoneAmountLabel}
                                  <input
                                    type="number"
                                    min="1"
                                    value={milestone.amountEtb}
                                    onChange={(event) =>
                                      updateProposalMilestone(index, {
                                        amountEtb: event.target.value,
                                      })
                                    }
                                    required
                                  />
                                </label>
                                <label>
                                  {jf.dueDateLabel}
                                  <input
                                    type="date"
                                    value={milestone.dueDate}
                                    onChange={(event) =>
                                      updateProposalMilestone(index, {
                                        dueDate: event.target.value,
                                      })
                                    }
                                    required
                                  />
                                </label>
                                <button
                                  type="button"
                                  className="sh-icon-only-btn milestone-remove"
                                  aria-label={copy.jobs.removeMilestoneAria(
                                    index + 1,
                                  )}
                                  disabled={proposalMilestones.length <= 1}
                                  onClick={() =>
                                    setProposalMilestones((current) =>
                                      current.length <= 1
                                        ? current
                                        : current.filter((_, i) => i !== index),
                                    )
                                  }
                                >
                                  <Trash2 size={15} aria-hidden="true" />
                                </button>
                              </div>
                            ))}
                          </div>
                          <div className="milestone-plan-actions">
                            <button
                              type="button"
                              className="sh-btn sh-btn-secondary"
                              onClick={() =>
                                setProposalMilestones((current) => [
                                  ...current,
                                  emptyProposalMilestone(),
                                ])
                              }
                            >
                              <Plus size={14} aria-hidden="true" />{" "}
                              {copy.jobs.addMilestoneBtn}
                            </button>
                            <span className="sh-cell-meta sh-mono">
                              {money(proposalMilestoneTotalMinor)} /{" "}
                              {money(
                                Number.isFinite(Number(amount))
                                  ? Math.round(Number(amount) * 100)
                                  : 0,
                              )}
                            </span>
                          </div>
                        </div>

                        {/* Inline Escrow & Net Payout Breakdown (FR-02) */}
                        <div style={{ gridColumn: "1 / -1" }}>
                          <EscrowFeeBreakdown
                            grossEtb={
                              Number(amount) > 0
                                ? Number(amount)
                                : Math.round(job.budgetMaxMinor / 100)
                            }
                            labels={fb}
                          />
                        </div>

                        <div className="proposal-attachments form-wide" style={{ gridColumn: "1 / -1" }}>
                          <FileUploader
                            compact
                            showCard={false}
                            showHeader={false}
                            maxFiles={6}
                            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                            label={jf.attachSpecBtn}
                            acceptedLabel={copy.jobs.uploadAcceptedLabel}
                            dropSubtitle={copy.jobs.uploadDropSubtitle}
                            maxSizeMB={25}
                            onFilesChange={(files) => setAttachments(files)}
                            value={attachments}
                            showFooter={false}
                            showEncryptionBadge={true}
                          />
                        </div>

                        <button
                          type="button"
                          className="sh-btn sh-btn-primary"
                          disabled={busy}
                          style={{ gridColumn: "1 / -1", width: "fit-content" }}
                          onClick={() => void submitProposal(job)}
                        >
                          <Send size={14} /> {jf.submitProposalTitle}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Proposal Withdrawal Confirmation Modal (FR-04) */}
      <ConfirmActionModal
        open={withdrawTarget !== null}
        title={jf.withdrawConfirmTitle}
        description={jf.withdrawConfirmDesc}
        amountEtb={
          withdrawTarget ? money(withdrawTarget.quotedAmountMinor) : undefined
        }
        summaryRows={
          withdrawTarget
            ? [
                {
                  label: copy.jobs.briefSummaryLabel,
                  value: withdrawTarget.job?.title ?? copy.common.jobBriefFallback,
                },
                {
                  label: jf.quoteEtbLabel,
                  value: money(withdrawTarget.quotedAmountMinor),
                },
              ]
            : undefined
        }
        confirmLabel={jf.withdrawBtn}
        cancelLabel={t.workspace.gigsFlow.cancelBtn}
        tone="danger"
        loading={busy}
        onCancel={() => setWithdrawTarget(null)}
        onConfirm={() => {
          if (!withdrawTarget) return;
          const target = withdrawTarget;
          setWithdrawTarget(null);
          void act(
            () => api.withdrawProposal(target.id),
            copy.jobs.proposalWithdrawn,
          );
        }}
      />

      {/* Accept Proposal Confirmation Modal (Phase 3A) */}
      <ConfirmActionModal
        open={pendingAccept !== null}
        title={jf.acceptConfirmTitle}
        description={
          pendingAccept
            ? `${jf.acceptConfirmDescPrefix} ${pendingAccept.freelancerName} — ${jf.acceptConfirmDescSuffix}`
            : ""
        }
        summaryRows={
          pendingAccept
            ? [
                {
                  label: copy.jobs.briefSummaryLabel,
                  value: pendingAccept.jobTitle,
                },
                {
                  label: jf.quoteEtbLabel,
                  value: money(pendingAccept.quotedAmountMinor),
                },
                ...pendingAccept.milestones.map((milestone, index) => ({
                  label: `${copy.jobs.milestoneTitleLabel} ${index + 1}`,
                  value: `${milestone.title} — ${money(
                    milestone.amount.amountMinor,
                  )} · ${date(milestone.dueDate)}`,
                })),
              ]
            : undefined
        }
        confirmLabel={jf.acceptConfirmBtn}
        cancelLabel={t.workspace.gigsFlow.cancelBtn}
        tone="primary"
        loading={busy}
        onCancel={() => setPendingAccept(null)}
        onConfirm={() => {
          if (!pendingAccept) return;
          const target = pendingAccept;
          setPendingAccept(null);
          void act(
            () => api.decideProposal(target.proposalId, "ACCEPTED"),
            copy.jobs.proposalAccepted,
          );
        }}
      />
    </div>
  );
}

export function ContractsWorkspace({
  userId,
  onChanged,
  focusContractId,
  onOpenEscrow,
  onOpenChat,
  feeConfig: _feeConfig,
}: {
  userId: string;
  onChanged: () => Promise<void>;
  focusContractId?: string | null;
  onOpenEscrow?: (contractId: string) => void;
  onOpenChat?: (conversationId: string) => void;
  feeConfig?: EscrowFeeConfig | null;
}) {
  const { language, t } = useI18n();
  const copy = WORKFLOW_WORKSPACE_COPY[language] ?? WORKFLOW_WORKSPACE_COPY.en;
  const statuses = t.workspace.statuses;
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "AWAITING_SIGNATURES" | "EXECUTED" | "CANCELLED"
  >("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [acceptConfirmContract, setAcceptConfirmContract] =
    useState<Contract | null>(null);
  const [justAcceptedReadyContractId, setJustAcceptedReadyContractId] =
    useState<string | null>(null);

  const handleOpenContractChat = async (contract: Contract) => {
    const isClient = userId === contract.clientId;
    const recipientId = isClient ? contract.freelancerId : contract.clientId;
    if (!recipientId) return;

    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      const subject = copy.contracts.directChatSubject(
        contract.job?.title || copy.contracts.milestoneAgreementFallback,
      );
      const conv = await api.createDirectConversation(recipientId, subject);
      if (onOpenChat) {
        onOpenChat(conv.id);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : copy.contracts.failedOpenChat,
      );
    } finally {
      setBusy(false);
    }
  };

  const refresh = useCallback(async () => {
    try {
      const list = await api.getContracts();
      setContracts(list);
    } catch {
      // Retain current state on transient network error
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const act = async (
    operation: () => Promise<unknown>,
    _fallbackUpdate: () => void,
    success: string,
  ) => {
    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      await operation();
      setMessage(success);
      await Promise.all([refresh(), onChanged().catch(() => {})]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : copy.common.actionFailed,
      );
    } finally {
      setBusy(false);
    }
  };

  const viewDocument = async (contractId: string) => {
    setMessage("");
    setErrorMessage("");
    try {
      const { url } = await api.getContractDocumentUrl(contractId);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      // The API answers 503 with a message when the PDF is not in storage yet
      // (it is regenerated on the next attempt). Surfacing that beats the old
      // "generated preview" notice, which claimed a document the member could
      // not open.
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : copy.contracts.generatedPreviewNotice(contractId.slice(0, 8)),
      );
    }
  };

  const totalContracts = contracts.length;
  const awaitingSignatureCount = contracts.filter(
    (c) => c.status !== "CANCELLED" && !c.fullyExecuted,
  ).length;
  const executedCount = contracts.filter(
    (c) => c.status !== "CANCELLED" && c.fullyExecuted,
  ).length;
  const cancelledCount = contracts.filter(
    (c) => c.status === "CANCELLED",
  ).length;

  const rawQuery = searchQuery.trim();
  const normalizedQuery = rawQuery.toLowerCase();
  const normalizedIdQuery = normalizedQuery.replace(/^#/, "");
  const hasActiveContractFilters =
    rawQuery !== "" || statusFilter !== "ALL";

  const filteredContractEntries = contracts
    .filter((contract) => {
      if (statusFilter === "AWAITING_SIGNATURES") {
        if (contract.status === "CANCELLED" || contract.fullyExecuted)
          return false;
      } else if (statusFilter === "EXECUTED") {
        if (contract.status === "CANCELLED" || !contract.fullyExecuted)
          return false;
      } else if (statusFilter === "CANCELLED") {
        if (contract.status !== "CANCELLED") return false;
      }
      return true;
    })
    .flatMap((contract) => {
      if (!normalizedQuery) {
        return [
          {
            contract,
            visibleMilestones: contract.milestones,
            matchedByMilestoneOnly: false,
          },
        ];
      }

      const matchesContractTitle = contract.job.title
        .toLowerCase()
        .includes(normalizedQuery);
      const matchesContractId =
        Boolean(normalizedIdQuery) &&
        contract.id.toLowerCase().includes(normalizedIdQuery);
      const matchesContractLevel = matchesContractTitle || matchesContractId;

      const matchingMilestones = contract.milestones.filter(
        (m) =>
          m.title.toLowerCase().includes(normalizedQuery) ||
          (Boolean(normalizedIdQuery) &&
            m.id.toLowerCase().includes(normalizedIdQuery)),
      );

      if (!matchesContractLevel && matchingMilestones.length === 0) {
        return [];
      }

      return [
        {
          contract,
          visibleMilestones: matchesContractLevel
            ? contract.milestones
            : matchingMilestones,
          matchedByMilestoneOnly:
            !matchesContractLevel && matchingMilestones.length > 0,
        },
      ];
    });

  const totalVisibleMilestones = filteredContractEntries.reduce(
    (sum, entry) => sum + entry.visibleMilestones.length,
    0,
  );

  const resetContractFilters = () => {
    setSearchQuery("");
    setStatusFilter("ALL");
  };

  return (
    <div className="workflow-stack">
      <div className="sh-kpi-grid" style={{ marginBottom: 4 }} data-tour="contracts-kpis">
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">Total Contracts</span>
            <FileText size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{totalContracts}</div>
          <div className="sh-kpi-sub">Bilingual AACCSA service agreements</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">Awaiting Signatures</span>
            <FileText size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{awaitingSignatureCount}</div>
          <div className="sh-kpi-sub">Pending bilateral e-signature execution</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">Active & Executed</span>
            <Check size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{executedCount}</div>
          <div className="sh-kpi-sub">Legally binding & milestone-backed</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">Cancelled / Closed</span>
            <X size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{cancelledCount}</div>
          <div className="sh-kpi-sub">Terminated or cooling-off withdrawn</div>
        </div>
      </div>

      <div className="sh-card sh-filter-card" data-tour="contracts-filters">
        <div className="sh-segmented" role="tablist" aria-label="Filter contracts by status">
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "ALL"}
            className={`sh-seg-btn ${statusFilter === "ALL" ? "active" : ""}`}
            onClick={() => setStatusFilter("ALL")}
          >
            All ({totalContracts})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "AWAITING_SIGNATURES"}
            className={`sh-seg-btn ${statusFilter === "AWAITING_SIGNATURES" ? "active" : ""}`}
            onClick={() => setStatusFilter("AWAITING_SIGNATURES")}
          >
            Awaiting Signatures ({awaitingSignatureCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "EXECUTED"}
            className={`sh-seg-btn ${statusFilter === "EXECUTED" ? "active" : ""}`}
            onClick={() => setStatusFilter("EXECUTED")}
          >
            Executed ({executedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "CANCELLED"}
            className={`sh-seg-btn ${statusFilter === "CANCELLED" ? "active" : ""}`}
            onClick={() => setStatusFilter("CANCELLED")}
          >
            Cancelled ({cancelledCount})
          </button>
        </div>

        <div className="sh-filter-card-actions">
          <ContextualHelpTrigger helpId="contracts-management" />
          {hasActiveContractFilters && (
            <span className="sh-cell-meta sh-mono" style={{ whiteSpace: "nowrap" }}>
              {totalVisibleMilestones}{" "}
              {totalVisibleMilestones === 1 ? "milestone" : "milestones"} ·{" "}
              {filteredContractEntries.length}{" "}
              {filteredContractEntries.length === 1 ? "contract" : "contracts"}
            </span>
          )}
          <div className="sh-search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter milestones by title or contract ID..."
              aria-label="Filter milestones by title or contract ID"
            />
            {searchQuery && (
              <button
                type="button"
                className="sh-clear-input"
                onClick={() => setSearchQuery("")}
                aria-label="Clear milestone and contract search"
                title="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
          {hasActiveContractFilters && (
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={resetContractFilters}
            >
              <X size={13} /> Reset
            </button>
          )}
        </div>
      </div>

      {message && (
        <Alert variant="success" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-emerald-600 dark:bg-emerald-600/80 rounded-[5px] text-white">
              <Check className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{message}</AlertTitle>
        </Alert>
      )}
      {errorMessage && (
        <Alert variant="destructive" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-destructive dark:bg-destructive/60 rounded-[5px] text-white">
              <TbAlertTriangle className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{errorMessage}</AlertTitle>
        </Alert>
      )}
      {filteredContractEntries.length === 0 ? (
        <div
          className="sh-card"
          data-tour="contracts-list"
          style={{ textAlign: "center", padding: "28px 16px" }}
        >
          <p className="empty-state" style={{ marginBottom: hasActiveContractFilters ? 12 : 0 }}>
            {contracts.length === 0
              ? "No contracts yet. Accepting a proposal creates one here."
              : `No milestones or contracts match "${rawQuery || statusFilter}".`}
          </p>
          {contracts.length > 0 && hasActiveContractFilters && (
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={resetContractFilters}
            >
              <X size={13} /> Clear Search &amp; Filters
            </button>
          )}
        </div>
      ) : (
        filteredContractEntries.map(
          ({ contract, visibleMilestones, matchedByMilestoneOnly }, contractIdx) => {
            const viewerIsClient =
              contract.clientId === userId || userId === "usr-both-addis-03";
            const viewerIsFreelancer =
              contract.freelancerId === userId || userId === "usr-both-addis-03";

            const acceptedByMe = viewerIsClient
              ? contract.clientAcceptedAt
              : viewerIsFreelancer
                ? contract.freelancerAcceptedAt
                : null;
            const isCancelled = contract.status === "CANCELLED";
            const totalContractMinor = contract.milestones.reduce(
              (sum, m) => sum + m.amountMinor,
              0,
            );
            const isFocused = focusContractId === contract.id;

            return (
              <article
                className="sh-card"
                key={contract.id}
                data-tour={contractIdx === 0 ? "contracts-list" : undefined}
                style={
                  isFocused
                    ? {
                        borderColor: "var(--color-primary)",
                        boxShadow:
                          "0 0 0 2px color-mix(in srgb, var(--color-primary) 18%, transparent)",
                      }
                    : undefined
                }
              >
                <div className="sh-card-header">
                  <div>
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        alignItems: "center",
                        marginBottom: "6px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className={`sh-status-inline ${
                          isCancelled
                            ? "crimson"
                            : contract.fullyExecuted
                              ? "emerald"
                              : "amber"
                        }`}
                      >
                        {isCancelled
                          ? "CANCELLED"
                          : contract.fullyExecuted
                            ? "FULLY EXECUTED"
                            : "AWAITING SIGNATURES"}
                      </span>
                      <span className="sh-kbd sh-mono">
                        #{contract.id.toUpperCase()}
                      </span>
                      <span className="sh-cell-meta sh-mono">
                        <span className="sh-meta-sep">·</span> Total Value:{" "}
                        <strong style={{ color: "var(--color-text)" }}>
                          {money(totalContractMinor)}
                        </strong>
                      </span>
                      <span className="sh-cell-meta">
                        <span className="sh-meta-sep">·</span>{" "}
                        {viewerIsClient && viewerIsFreelancer
                          ? "Dual-Role Party"
                          : viewerIsClient
                            ? "Your Role: Client"
                            : "Your Role: Freelancer"}
                      </span>
                    </div>
                    <h3 className="sh-card-title">{contract.job.title}</h3>
                    <p className="sh-card-desc">
                      Agreement {contract.templateVersion} ·{" "}
                      {matchedByMilestoneOnly ? (
                        <span className="sh-mono">
                          Showing {visibleMilestones.length} of{" "}
                          {contract.milestones.length}{" "}
                          {contract.milestones.length === 1
                            ? "milestone"
                            : "milestones"}{" "}
                          matching &ldquo;{rawQuery}&rdquo;
                        </span>
                      ) : (
                        <>
                          {contract.milestones.length}{" "}
                          {contract.milestones.length === 1
                            ? "Milestone"
                            : "Milestones"}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="workflow-actions">
                    <button
                      className="sh-btn sh-btn-secondary"
                      onClick={() => void viewDocument(contract.id)}
                    >
                      <FileText size={14} /> Agreement PDF
                    </button>
                    {onOpenEscrow && (
                      <button
                        type="button"
                        className="sh-btn sh-btn-secondary"
                        onClick={() => onOpenEscrow(contract.id)}
                      >
                        <WalletCards size={14} /> View payments
                      </button>
                    )}
                    {onOpenChat && (
                      <button
                        type="button"
                        className="sh-btn sh-btn-secondary"
                        onClick={() => void handleOpenContractChat(contract)}
                        disabled={busy}
                        title={viewerIsClient ? "Chat with Freelancer" : "Chat with Client"}
                      >
                        <MessageSquare size={14} /> {viewerIsClient ? "Chat with Freelancer" : "Chat with Client"}
                      </button>
                    )}
                    {!isCancelled && !acceptedByMe && (
                      <button
                        type="button"
                        className="sh-btn sh-btn-primary"
                        disabled={busy}
                        onClick={() => setAcceptConfirmContract(contract)}
                      >
                        Accept Agreement
                      </button>
                    )}
                    {!isCancelled &&
                      acceptedByMe &&
                      viewerIsClient &&
                      contract.fullyExecuted &&
                      contract.milestones.some(
                        (m) => m.escrowState === "PAYMENT_PENDING",
                      ) &&
                      onOpenEscrow && (
                        <button
                          type="button"
                          className="sh-btn sh-btn-primary"
                          onClick={() => onOpenEscrow(contract.id)}
                        >
                          <WalletCards size={14} /> Fund first milestone
                        </button>
                      )}
                  </div>
                </div>

                {!isCancelled &&
                  acceptedByMe &&
                  justAcceptedReadyContractId === contract.id &&
                  viewerIsClient &&
                  contract.fullyExecuted &&
                  onOpenEscrow && (
                    <Alert
                      variant="success"
                      className="flex items-center justify-between gap-3 mb-2.5"
                    >
                      <AlertTitle>
                        Agreement signed by both parties. Fund the first milestone in Payments to begin work.
                      </AlertTitle>
                      <button
                        type="button"
                        className="sh-btn sh-btn-primary sh-btn-compact"
                        onClick={() => onOpenEscrow(contract.id)}
                      >
                        Fund first milestone
                      </button>
                    </Alert>
                  )}

                <div className="signature-grid">
                  <span className={contract.clientAcceptedAt ? "done" : ""}>
                    {contract.clientAcceptedAt && <Check size={12} />}
                    Client E-Signature:{" "}
                    <strong>
                      {contract.clientAcceptedAt ? "Verified" : "Pending"}
                    </strong>
                  </span>
                  <span className={contract.freelancerAcceptedAt ? "done" : ""}>
                    {contract.freelancerAcceptedAt && <Check size={12} />}
                    Freelancer E-Signature:{" "}
                    <strong>
                      {contract.freelancerAcceptedAt ? "Verified" : "Pending"}
                    </strong>
                  </span>
                </div>

                <div className="milestone-list">
                  {visibleMilestones.map((milestone) => (
                    <div className="milestone-row" key={milestone.id}>
                      <div>
                        <strong className="sh-cell-primary">
                          {milestone.title}
                        </strong>
                        <span className="sh-cell-meta">
                          <strong
                            className="sh-mono"
                            style={{ color: "var(--color-text)" }}
                          >
                            {money(milestone.amountMinor)}
                          </strong>{" "}
                          · Due{" "}
                          <span className="sh-mono">
                            {date(milestone.dueDate)}
                          </span>{" "}
                          ·{" "}
                          <span className="sh-mono">
                            #{contract.id.toUpperCase()}
                          </span>
                        </span>
                      </div>
                      <span
                        className={`sh-status-inline ${
                          milestone.escrowState === "RELEASED"
                            ? "emerald"
                            : milestone.escrowState === "DISPUTED"
                              ? "crimson"
                              : "amber"
                        }`}
                      >
                        {label(milestone.escrowState, statuses)}
                      </span>
                      <div className="workflow-actions">
                        {onOpenEscrow && (
                          <button
                            type="button"
                            className="sh-row-action-btn"
                            onClick={() => onOpenEscrow(contract.id)}
                          >
                            <WalletCards size={13} /> View payments
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <ContractReviewPanel
                  contract={contract}
                  copy={copy.reviews}
                  onSubmitted={onChanged}
                />
              </article>
            );
          },
        )
      )}

      <ConfirmActionModal
        open={acceptConfirmContract !== null}
        title="Accept & Sign Agreement"
        description="Signing does not move money. You'll fund each milestone separately."
        summaryRows={
          acceptConfirmContract
            ? [
                {
                  label: "Contract",
                  value:
                    acceptConfirmContract.job?.title ||
                    `Contract #${acceptConfirmContract.id.slice(0, 8)}`,
                },
                {
                  label: "Agreed Total",
                  value: money(
                    acceptConfirmContract.milestones.reduce(
                      (sum, m) => sum + m.amountMinor,
                      0,
                    ),
                  ),
                },
                {
                  label: "Milestones",
                  value: `${acceptConfirmContract.milestones.length}`,
                },
              ]
            : undefined
        }
        confirmLabel="Accept & Sign"
        cancelLabel="Cancel"
        tone="primary"
        loading={busy}
        onCancel={() => {
          if (!busy) setAcceptConfirmContract(null);
        }}
        onConfirm={() => {
          const target = acceptConfirmContract;
          if (!target) return;
          const viewerIsClient =
            target.clientId === userId || userId === "usr-both-addis-03";
          const willBeFullyExecuted = Boolean(
            (viewerIsClient ? target.freelancerAcceptedAt : target.clientAcceptedAt) ||
              target.fullyExecuted,
          );
          setAcceptConfirmContract(null);
          void act(
            async () => {
              await api.acceptContract(target.id);
              events.contractSigned(viewerIsClient ? "client" : "freelancer");
              if (willBeFullyExecuted) {
                setJustAcceptedReadyContractId(target.id);
              }
            },
            () => {},
            willBeFullyExecuted
              ? "Agreement signed by both parties. Fund the first milestone in Payments when ready."
              : "Agreement signed. Waiting for counterparty e-signature.",
          );
        }}
      />
    </div>
  );
}

/**
 * Per-milestone escrow ledger, projected to the viewing member.
 *
 * The server strips internal account codes and the counterparty's fee split,
 * so every number rendered here is the member's own amount for this milestone.
 */
export function MilestoneLedgerPanel({
  entries,
  status,
  escrowStateLabel,
  copy,
}: {
  entries: MilestoneLedgerEntry[];
  status: "loading" | "ready" | "error";
  escrowStateLabel: string;
  copy: WorkflowWorkspaceCopy["escrow"];
}) {
  return (
    <section
      className="sh-card sh-ledger-panel"
      aria-label={copy.ledgerTitle}
      data-tour="escrow-milestone-ledger"
    >
      <div className="sh-ledger-head">
        <div>
          <h4 className="sh-ledger-title">{copy.ledgerTitle}</h4>
          <span className="sh-cell-meta">
            {copy.ledgerStateLabel}: <strong>{escrowStateLabel}</strong>
          </span>
        </div>
        <span className="sh-cell-meta">{copy.ledgerNote}</span>
      </div>

      {status === "loading" && (
        <p className="sh-cell-meta" role="status">
          {copy.ledgerLoading}
        </p>
      )}

      {status === "error" && (
        <p className="sh-cell-meta" role="alert">
          {copy.ledgerError}
        </p>
      )}

      {status === "ready" && entries.length === 0 && (
        <p className="sh-cell-meta">{copy.ledgerEmpty}</p>
      )}

      {status === "ready" && entries.length > 0 && (
        <ol className="sh-ledger-entries">
          {entries.map((entry) => {
            const kindLabel = copy.ledgerKinds[entry.kind] ?? entry.kind;
            let memberLabel: string | null = null;
            if (entry.memberAmountMinor !== null) {
              memberLabel =
                entry.kind === "ESCROW_FUND"
                  ? copy.ledgerAmountLabels.chargedToYou
                  : entry.kind === "MILESTONE_RELEASE"
                    ? copy.ledgerAmountLabels.netToYou
                    : copy.ledgerAmountLabels.refundedToYou;
            }
            return (
              <li key={entry.journalId} className="sh-ledger-entry">
                <div className="sh-ledger-entry-head">
                  <strong>{kindLabel}</strong>
                  <span className="sh-cell-meta">
                    {copy.ledgerPostedLabel}:{" "}
                    <span className="sh-mono">
                      {new Date(entry.postedAt).toLocaleString()}
                    </span>
                  </span>
                </div>
                <p className="sh-ledger-description">{entry.description}</p>
                <dl className="sh-ledger-amounts">
                  <div>
                    <dt>{copy.ledgerAmountLabels.escrowAmount}</dt>
                    <dd className="sh-mono">
                      {money(entry.escrowAmountMinor)}
                    </dd>
                  </div>
                  {memberLabel !== null && entry.memberAmountMinor !== null && (
                    <div>
                      <dt>{memberLabel}</dt>
                      <dd className="sh-mono">
                        {money(entry.memberAmountMinor)}
                      </dd>
                    </div>
                  )}
                  {entry.platformFeeMinor !== null && (
                    <div>
                      <dt>{copy.ledgerAmountLabels.platformFee}</dt>
                      <dd className="sh-mono">
                        {money(entry.platformFeeMinor)}
                      </dd>
                    </div>
                  )}
                  {entry.providerFeeMinor !== null && (
                    <div>
                      <dt>{copy.ledgerAmountLabels.providerFee}</dt>
                      <dd className="sh-mono">
                        {money(entry.providerFeeMinor)}
                      </dd>
                    </div>
                  )}
                  {entry.withholdingMinor !== null && (
                    <div>
                      <dt>{copy.ledgerAmountLabels.withholding}</dt>
                      <dd className="sh-mono">
                        {money(entry.withholdingMinor)}
                      </dd>
                    </div>
                  )}
                </dl>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function EscrowWorkspace({
  userId,
  onChanged,
  focusContractId,
  onOpenContract,
  feeConfig,
  walletBalanceMinor,
  onNavigateToWallet,
}: {
  userId: string;
  onChanged: () => Promise<void>;
  focusContractId?: string | null;
  onOpenContract?: (contractId: string) => void;
  feeConfig?: EscrowFeeConfig | null;
  walletBalanceMinor?: number;
  onNavigateToWallet?: () => void;
}) {
  const { language, t } = useI18n();
  const ec = (WORKFLOW_WORKSPACE_COPY[language] ?? WORKFLOW_WORKSPACE_COPY.en)
    .escrow;
  const statuses = t.workspace.statuses;
  const fb = t.workspace.feeBreakdown;
  const ff = t.workspace.fundingFlow;
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [ledgerEntriesByMilestone, setLedgerEntriesByMilestone] = useState<
    Record<string, MilestoneLedgerEntry[]>
  >({});
  const [ledgerStatus, setLedgerStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [expandedLedgerId, setExpandedLedgerId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [stateFilter, setStateFilter] = useState<
    | "ALL"
    | "PAYMENT_PENDING"
    | "ESCROW_HELD"
    | "SUBMITTED_FOR_REVIEW"
    | "RELEASED"
    | "DISPUTED"
  >("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedBreakdownId, setExpandedBreakdownId] = useState<string | null>(
    null,
  );
  const [disputeMilestoneId, setDisputeMilestoneId] = useState<string | null>(
    null,
  );
  const [pendingAction, setPendingAction] = useState<{
    kind: "FUND" | "RELEASE";
    contractId?: string;
    milestoneId: string;
    title: string;
    counterparty: string;
    amountMinor: number;
    clientFeeMinor: number;
    clientTotalChargeMinor: number;
  } | null>(null);
  const [insufficientFundingTarget, setInsufficientFundingTarget] = useState<{
    contractId?: string;
    milestoneId: string;
    title: string;
    requiredMinor: number;
    shortfallMinor: number;
  } | null>(null);
  const [category, setCategory] = useState("QUALITY_ISSUE");
  const [description, setDescription] = useState("");

  const refresh = useCallback(async () => {
    const [contractsResult, milestonesResult] = await Promise.allSettled([
      api.getContracts(),
      api.getMilestones(),
    ]);
    if (contractsResult.status === "fulfilled") {
      setContracts(contractsResult.value);
    }
    // On a transient contracts error retain current state instead of blanking.
    if (milestonesResult.status === "fulfilled") {
      const byMilestone: Record<string, MilestoneLedgerEntry[]> = {};
      for (const milestone of milestonesResult.value) {
        byMilestone[milestone.id] = milestone.ledgerEntries ?? [];
      }
      setLedgerEntriesByMilestone(byMilestone);
      setLedgerStatus("ready");
    } else {
      setLedgerStatus("error");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const act = async (
    operation: () => Promise<unknown>,
    _fallbackUpdate: () => void,
    success: string,
  ) => {
    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      await operation();
      setMessage(success);
      await Promise.all([refresh(), onChanged().catch(() => {})]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  const raise = async (contractId: string, milestoneId: string) => {
    if (description.trim().length < 20) {
      setErrorMessage("Describe the issue in at least 20 characters.");
      return;
    }
    await act(
      () =>
        api.raiseDispute({
          contractId,
          milestoneId,
          category,
          description: description.trim(),
        }),
      () => {},
      "Dispute opened and auto-release timer paused.",
    );
    setDescription("");
    setDisputeMilestoneId(null);
  };

  const allMilestones = contracts.flatMap((contract) =>
    contract.milestones.map((m) => ({
      ...m,
      contract,
    })),
  );

  const heldMinor = allMilestones
    .filter((m) =>
      ["ESCROW_HELD", "WORK_IN_PROGRESS", "SUBMITTED_FOR_REVIEW"].includes(
        m.escrowState,
      ),
    )
    .reduce((sum, m) => sum + m.amountMinor, 0);

  const pendingMinor = allMilestones
    .filter((m) => m.escrowState === "PAYMENT_PENDING")
    .reduce((sum, m) => sum + m.amountMinor, 0);

  const releasedMinor = allMilestones
    .filter((m) => m.escrowState === "RELEASED")
    .reduce((sum, m) => sum + m.amountMinor, 0);

  const disputedMinor = allMilestones
    .filter((m) => m.escrowState === "DISPUTED")
    .reduce((sum, m) => sum + m.amountMinor, 0);

  const rawEscrowQuery = searchQuery.trim();
  const normalizedEscrowQuery = rawEscrowQuery.toLowerCase();
  const normalizedEscrowIdQuery = normalizedEscrowQuery.replace(/^#/, "");
  const hasActiveEscrowFilters =
    rawEscrowQuery !== "" ||
    stateFilter !== "ALL" ||
    Boolean(focusContractId);

  const filteredMilestones = allMilestones.filter((m) => {
    if (focusContractId && m.contract.id !== focusContractId) return false;
    if (stateFilter !== "ALL") {
      if (stateFilter === "ESCROW_HELD") {
        if (
          m.escrowState !== "ESCROW_HELD" &&
          m.escrowState !== "WORK_IN_PROGRESS"
        ) {
          return false;
        }
      } else if (m.escrowState !== stateFilter) {
        return false;
      }
    }

    if (normalizedEscrowQuery) {
      const matchesMilestoneTitle = m.title
        .toLowerCase()
        .includes(normalizedEscrowQuery);
      const matchesMilestoneId =
        Boolean(normalizedEscrowIdQuery) &&
        m.id.toLowerCase().includes(normalizedEscrowIdQuery);
      const matchesContractId =
        Boolean(normalizedEscrowIdQuery) &&
        m.contract.id.toLowerCase().includes(normalizedEscrowIdQuery);
      const matchesContractTitle = m.contract.job.title
        .toLowerCase()
        .includes(normalizedEscrowQuery);
      if (
        !matchesMilestoneTitle &&
        !matchesMilestoneId &&
        !matchesContractId &&
        !matchesContractTitle
      ) {
        return false;
      }
    }

    return true;
  });

  const resetEscrowFilters = () => {
    setSearchQuery("");
    setStateFilter("ALL");
    if (focusContractId && onOpenContract) {
      onOpenContract("");
    }
  };

  return (
    <div className="workflow-stack">
      <div className="sh-kpi-grid" style={{ marginBottom: 4 }} data-tour="escrow-kpis">
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">{t.escrow.heldTotal}</span>
            <WalletCards size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{money(heldMinor)}</div>
          <div className="sh-kpi-sub">Locked in milestone escrow vaults</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">{t.escrow.states.PAYMENT_PENDING}</span>
            <Briefcase size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{money(pendingMinor)}</div>
          <div className="sh-kpi-sub">Awaiting client wallet funding</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">{t.escrow.releasedTotal}</span>
            <Check size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{money(releasedMinor)}</div>
          <div className="sh-kpi-sub">Disbursed to freelancer wallets</div>
        </div>
        <div className="sh-card sh-kpi-card">
          <div className="sh-kpi-top">
            <span className="sh-kpi-label">{t.escrow.disputedTotal}</span>
            <AlertTriangle size={15} className="sh-text-muted" />
          </div>
          <div className="sh-kpi-value sh-mono">{money(disputedMinor)}</div>
          <div className="sh-kpi-sub">Frozen pending mediation review</div>
        </div>
      </div>

      <div className="sh-card sh-filter-card" data-tour="escrow-filters">
        <div className="sh-segmented" role="tablist" aria-label="Filter escrow milestones">
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "ALL"}
            className={`sh-seg-btn ${stateFilter === "ALL" ? "active" : ""}`}
            onClick={() => setStateFilter("ALL")}
          >
            All Milestones ({allMilestones.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "PAYMENT_PENDING"}
            className={`sh-seg-btn ${stateFilter === "PAYMENT_PENDING" ? "active" : ""}`}
            onClick={() => setStateFilter("PAYMENT_PENDING")}
          >
            {t.escrow.states.PAYMENT_PENDING}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "ESCROW_HELD"}
            className={`sh-seg-btn ${stateFilter === "ESCROW_HELD" ? "active" : ""}`}
            onClick={() => setStateFilter("ESCROW_HELD")}
          >
            {t.escrow.states.ESCROW_HELD}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "SUBMITTED_FOR_REVIEW"}
            className={`sh-seg-btn ${stateFilter === "SUBMITTED_FOR_REVIEW" ? "active" : ""}`}
            onClick={() => setStateFilter("SUBMITTED_FOR_REVIEW")}
          >
            {t.escrow.states.SUBMITTED_FOR_REVIEW}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "RELEASED"}
            className={`sh-seg-btn ${stateFilter === "RELEASED" ? "active" : ""}`}
            onClick={() => setStateFilter("RELEASED")}
          >
            {t.escrow.states.RELEASED}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stateFilter === "DISPUTED"}
            className={`sh-seg-btn ${stateFilter === "DISPUTED" ? "active" : ""}`}
            onClick={() => setStateFilter("DISPUTED")}
          >
            {t.escrow.states.DISPUTED}
          </button>
        </div>

        <div className="sh-filter-card-actions">
          <ContextualHelpTrigger helpId="escrow-financial-actions" />
          {hasActiveEscrowFilters && (
            <span className="sh-cell-meta sh-mono" style={{ whiteSpace: "nowrap" }}>
              Showing {filteredMilestones.length} of {allMilestones.length}
            </span>
          )}
          <div className="sh-search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter milestones by title or contract ID..."
              aria-label="Filter escrow milestones by title or contract ID"
            />
            {searchQuery && (
              <button
                type="button"
                className="sh-clear-input"
                onClick={() => setSearchQuery("")}
                aria-label="Clear escrow milestone search"
                title="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
          {focusContractId && onOpenContract && (
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              title={focusContractId}
              onClick={() => onOpenContract("")}
            >
              <X size={13} /> Clear contract #{focusContractId.slice(0, 8).toUpperCase()}
            </button>
          )}
          {hasActiveEscrowFilters && (
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={resetEscrowFilters}
            >
              <X size={13} /> Reset
            </button>
          )}
        </div>
      </div>

      {message && (
        <Alert variant="success" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-emerald-600 dark:bg-emerald-600/80 rounded-[5px] text-white">
              <Check className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{message}</AlertTitle>
        </Alert>
      )}
      {errorMessage && (
        <Alert variant="destructive" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-destructive dark:bg-destructive/60 rounded-[5px] text-white">
              <TbAlertTriangle className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{errorMessage}</AlertTitle>
        </Alert>
      )}

      {filteredMilestones.length === 0 ? (
        <div
          className="sh-card"
          data-tour="escrow-milestones-list"
          style={{ textAlign: "center", padding: "28px 16px" }}
        >
          <p className="empty-state" style={{ marginBottom: hasActiveEscrowFilters ? 12 : 0 }}>
            {allMilestones.length === 0
              ? "No escrow milestones yet."
              : `No escrow milestones match "${rawEscrowQuery || stateFilter}".`}
          </p>
          {allMilestones.length > 0 && hasActiveEscrowFilters && (
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={resetEscrowFilters}
            >
              <X size={13} /> Clear Search &amp; Filters
            </button>
          )}
        </div>
      ) : (
        <div
          className="sh-card"
          data-tour="escrow-milestones-list"
          style={{ padding: 0, overflow: "hidden" }}
        >
          <div className="milestone-list" style={{ margin: 0 }}>
            {filteredMilestones.map((item) => {
              const { contract } = item;
              const viewerIsClient =
                contract.clientId === userId || userId === "usr-both-addis-03";
              const viewerIsFreelancer =
                contract.freelancerId === userId ||
                userId === "usr-both-addis-03";
              const isCancelled = contract.status === "CANCELLED";
              const canDispute =
                !isCancelled &&
                (viewerIsClient || viewerIsFreelancer) &&
                [
                  "ESCROW_HELD",
                  "WORK_IN_PROGRESS",
                  "SUBMITTED_FOR_REVIEW",
                ].includes(item.escrowState);
              const showBreakdown = expandedBreakdownId === item.id;
              const showLedger = expandedLedgerId === item.id;

              return (
                <div
                  className="milestone-row"
                  key={item.id}
                  style={{ padding: "16px 20px" }}
                >
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 4,
                        flexWrap: "wrap",
                      }}
                    >
                      <strong className="sh-cell-primary">{item.title}</strong>
                      <span className="sh-kbd sh-mono">
                        #{contract.id.toUpperCase()}
                      </span>
                    </div>
                    <span className="sh-cell-meta">
                      Contract: <strong>{contract.job.title}</strong> · Amount:{" "}
                      <strong
                        className="sh-mono"
                        style={{ color: "var(--color-text)" }}
                      >
                        {money(item.amountMinor)}
                      </strong>{" "}
                      · Due <span className="sh-mono">{date(item.dueDate)}</span>
                    </span>
                  </div>

                  <span
                    className={`sh-status-inline ${
                      item.escrowState === "RELEASED"
                        ? "emerald"
                        : item.escrowState === "DISPUTED"
                          ? "crimson"
                          : "amber"
                    }`}
                  >
                    {label(item.escrowState, statuses)}
                  </span>

                  <div className="workflow-actions">
                    <button
                      type="button"
                      className="sh-btn sh-btn-secondary"
                      aria-expanded={showBreakdown}
                      onClick={() =>
                        setExpandedBreakdownId(showBreakdown ? null : item.id)
                      }
                    >
                      {showBreakdown
                        ? ec.hideTaxFeeBtn
                        : ec.taxFeeSplitBtn}
                    </button>
                    <button
                      type="button"
                      className="sh-btn sh-btn-secondary"
                      aria-expanded={showLedger}
                      aria-controls={`milestone-ledger-${item.id}`}
                      onClick={() =>
                        setExpandedLedgerId(showLedger ? null : item.id)
                      }
                    >
                      {showLedger ? ec.ledgerHideBtn : ec.ledgerToggleBtn}
                    </button>
                    {onOpenContract && (
                      <button
                        type="button"
                        className="sh-btn sh-btn-secondary"
                        onClick={() => onOpenContract(contract.id)}
                      >
                        <FileText size={14} /> View Contract
                      </button>
                    )}
                    {!isCancelled &&
                      viewerIsClient &&
                      contract.fullyExecuted &&
                      item.escrowState === "PAYMENT_PENDING" && (
                        <button
                          type="button"
                          className="sh-btn sh-btn-primary"
                          disabled={busy}
                          onClick={() =>
                            setPendingAction({
                              kind: "FUND",
                              contractId: contract.id,
                              milestoneId: item.id,
                              title: item.title,
                              counterparty:
                                contract.job?.title || `#${contract.id.slice(0, 8)}`,
                              amountMinor: item.amountMinor,
                              clientFeeMinor: item.clientFeeMinor ?? 0,
                              clientTotalChargeMinor:
                                item.clientTotalChargeMinor ?? item.amountMinor,
                            })
                          }
                        >
                          <WalletCards size={14} /> {t.escrow.fundMilestone}
                        </button>
                      )}
                    {viewerIsFreelancer &&
                      ["ESCROW_HELD", "WORK_IN_PROGRESS"].includes(
                        item.escrowState,
                      ) && (
                        <button
                          type="button"
                          className="sh-btn sh-btn-primary"
                          disabled={busy}
                          onClick={() =>
                            void act(
                              async () => {
                                await api.submitMilestone(item.id);
                                events.milestoneDelivered();
                              },
                              () => {},
                              "Milestone submitted for client QA review.",
                            )
                          }
                        >
                          {t.escrow.submitWork}
                        </button>
                      )}
                    {viewerIsClient &&
                      ["SUBMITTED_FOR_REVIEW", "ESCROW_HELD", "WORK_IN_PROGRESS"].includes(item.escrowState) && (
                        <button
                          type="button"
                          className="sh-btn sh-btn-primary"
                          disabled={busy}
                          onClick={() =>
                            setPendingAction({
                              kind: "RELEASE",
                              milestoneId: item.id,
                              title: item.title,
                              counterparty:
                                contract.job?.title || `#${contract.id.slice(0, 8)}`,
                              amountMinor: item.amountMinor,
                              clientFeeMinor: item.clientFeeMinor ?? 0,
                              clientTotalChargeMinor:
                                item.clientTotalChargeMinor ?? item.amountMinor,
                            })
                          }
                        >
                          {t.escrow.releaseFunds}
                        </button>
                      )}
                    {canDispute && (
                      <button
                        className="sh-row-action-btn"
                        onClick={() =>
                          setDisputeMilestoneId(
                            disputeMilestoneId === item.id ? null : item.id,
                          )
                        }
                      >
                        <AlertTriangle size={13} /> Dispute
                      </button>
                    )}
                  </div>

                  {showBreakdown && (
                    <div style={{ gridColumn: "1 / -1", marginTop: 10 }}>
                      <EscrowFeeBreakdown
                        grossEtb={Math.round(item.amountMinor / 100)}
                        viewerRole={
                          viewerIsClient && !viewerIsFreelancer
                            ? "CLIENT"
                            : "FREELANCER"
                        }
                        feeRate={feeConfig?.freelancerPlatformFeeRate}
                        providerFeeRate={feeConfig?.paymentProviderFeeRate}
                        labels={fb}
                      />
                    </div>
                  )}

                  {showLedger && (
                    <div
                      id={`milestone-ledger-${item.id}`}
                      style={{ gridColumn: "1 / -1", marginTop: 10 }}
                    >
                      <MilestoneLedgerPanel
                        entries={ledgerEntriesByMilestone[item.id] ?? []}
                        status={ledgerStatus}
                        escrowStateLabel={label(item.escrowState, statuses)}
                        copy={ec}
                      />
                    </div>
                  )}

                  {disputeMilestoneId === item.id && (
                    <div className="inline-workflow-form dispute-form">
                      <label>
                        Category
                        <select
                          value={category}
                          onChange={(event) => setCategory(event.target.value)}
                        >
                          <option value="NON_DELIVERY">Non-delivery</option>
                          <option value="LATE_DELIVERY">Late delivery</option>
                          <option value="QUALITY_ISSUE">Quality issue</option>
                          <option value="SCOPE_CREEP">Scope creep</option>
                          <option value="NON_PAYMENT">Non-payment</option>
                          <option value="COMMUNICATION_BREAKDOWN">
                            Communication breakdown
                          </option>
                        </select>
                      </label>
                      <label className="form-wide">
                        What happened?
                        <textarea
                          value={description}
                          onChange={(event) =>
                            setDescription(event.target.value)
                          }
                          minLength={20}
                          placeholder="Provide factual context and deliverable references..."
                        />
                      </label>
                      <button
                        type="button"
                        className="sh-btn sh-btn-primary"
                        disabled={busy}
                        onClick={() => void raise(contract.id, item.id)}
                      >
                        Open Dispute Case
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {insufficientFundingTarget && (
        <div
          className="sh-card"
          role="alert"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            borderColor: "var(--color-danger, #dc2626)",
          }}
        >
          <div>
            <strong>{ff.insufficientHeadingPrefix} "{insufficientFundingTarget.title}"</strong>
            <div className="sh-cell-meta" style={{ marginTop: 2 }}>
              {ff.requiredLabel}: {money(insufficientFundingTarget.requiredMinor)} · {ff.availableLabel}:{" "}
              {money(walletBalanceMinor ?? 0)} · {ff.shortfallShortLabel}:{" "}
              {money(Math.max(0, insufficientFundingTarget.requiredMinor - (walletBalanceMinor ?? 0)))}
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {onNavigateToWallet && (
              <button
                type="button"
                className="sh-btn sh-btn-primary"
                onClick={() => {
                  saveFundReturnContext({
                    returnView: "contracts",
                    contractsTab: "payments",
                    contractId: insufficientFundingTarget.contractId,
                    milestoneId: insufficientFundingTarget.milestoneId,
                    milestoneTitle: insufficientFundingTarget.title,
                    requiredMinor: insufficientFundingTarget.requiredMinor,
                    shortfallMinor: Math.max(
                      0,
                      insufficientFundingTarget.requiredMinor -
                        (walletBalanceMinor ?? 0),
                    ),
                  });
                  setInsufficientFundingTarget(null);
                  onNavigateToWallet();
                }}
              >
                {ff.topUpReturnBtn}
              </button>
            )}
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={() => setInsufficientFundingTarget(null)}
            >
              {ff.dismissBtn}
            </button>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={pendingAction !== null}
        title={
          pendingAction?.kind === "RELEASE"
            ? "Accept Delivery & Release Funds"
            : "Fund Milestone into Escrow"
        }
        description={
          pendingAction?.kind === "RELEASE"
            ? "Releasing is final. Disputes can only be opened before release."
            : pendingAction
              ? walletBalanceMinor !== undefined &&
                walletBalanceMinor < pendingAction.clientTotalChargeMinor
                ? `${ff.shortfallBannerDescPrefix} (${money(walletBalanceMinor)}) ${ff.shortfallBannerDescMiddle} ${money(pendingAction.clientTotalChargeMinor - walletBalanceMinor)}. ${ff.shortfallBannerDescSuffix}`
                : `Funding moves ${money(pendingAction.clientTotalChargeMinor)} from your available wallet into protected escrow until you approve delivery.`
              : undefined
        }
        amountEtb={
          pendingAction
            ? pendingAction.kind === "RELEASE"
              ? money(pendingAction.amountMinor)
              : money(pendingAction.clientTotalChargeMinor)
            : undefined
        }
        summaryRows={
          pendingAction
            ? pendingAction.kind === "RELEASE"
              ? [
                  { label: "Milestone", value: pendingAction.title },
                  { label: "Contract", value: pendingAction.counterparty },
                  { label: "Release Amount", value: money(pendingAction.amountMinor) },
                  { label: "Destination", value: "Freelancer wallet" },
                ]
              : [
                  { label: "Milestone", value: pendingAction.title },
                  { label: "Contract", value: pendingAction.counterparty },
                  { label: "Gross Escrow", value: money(pendingAction.amountMinor) },
                  { label: "Client Fee", value: money(pendingAction.clientFeeMinor) },
                  {
                    label: "Total Wallet Debit",
                    value: money(pendingAction.clientTotalChargeMinor),
                  },
                  ...(walletBalanceMinor !== undefined
                    ? [
                        {
                          label: ff.availableWalletLabel,
                          value: money(walletBalanceMinor),
                        },
                        ...(walletBalanceMinor < pendingAction.clientTotalChargeMinor
                          ? [
                              {
                                label: ff.shortfallLabel,
                                value: money(
                                  pendingAction.clientTotalChargeMinor -
                                    walletBalanceMinor,
                                ),
                              },
                            ]
                          : []),
                      ]
                    : []),
                ]
            : undefined
        }
        confirmLabel={
          pendingAction?.kind === "RELEASE"
            ? "Confirm & Release Funds"
            : pendingAction &&
                walletBalanceMinor !== undefined &&
                walletBalanceMinor < pendingAction.clientTotalChargeMinor &&
                onNavigateToWallet
              ? ff.topUpReturnBtn
              : ff.confirmFundBtn
        }
        cancelLabel={ff.cancelBtn}
        tone={pendingAction?.kind === "RELEASE" ? "danger" : "primary"}
        loading={busy}
        onCancel={() => {
          if (!busy) setPendingAction(null);
        }}
        onConfirm={() => {
          const action = pendingAction;
          if (!action) return;
          setPendingAction(null);
          if (action.kind === "FUND") {
            if (
              walletBalanceMinor !== undefined &&
              walletBalanceMinor < action.clientTotalChargeMinor &&
              onNavigateToWallet
            ) {
              saveFundReturnContext({
                returnView: "contracts",
                contractsTab: "payments",
                contractId: action.contractId,
                milestoneId: action.milestoneId,
                milestoneTitle: action.title,
                requiredMinor: action.clientTotalChargeMinor,
                shortfallMinor:
                  action.clientTotalChargeMinor - walletBalanceMinor,
              });
              onNavigateToWallet();
              return;
            }
            void (async () => {
              setBusy(true);
              setMessage("");
              setErrorMessage("");
              setInsufficientFundingTarget(null);
              try {
                await api.fundMilestoneFromWallet(action.milestoneId);
                events.escrowFunded("contract_milestone");
                setMessage("Escrow funded from your wallet. Work can begin!");
                await Promise.all([refresh(), onChanged().catch(() => {})]);
              } catch (err) {
                const apiErr = err as Error & { code?: string; status?: number };
                if (
                  apiErr.code === "INSUFFICIENT_BALANCE" ||
                  apiErr.status === 422
                ) {
                  await onChanged().catch(() => {});
                  setInsufficientFundingTarget({
                    contractId: action.contractId,
                    milestoneId: action.milestoneId,
                    title: action.title,
                    requiredMinor: action.clientTotalChargeMinor,
                    shortfallMinor: Math.max(
                      0,
                      action.clientTotalChargeMinor - (walletBalanceMinor ?? 0),
                    ),
                  });
                } else {
                  setErrorMessage(
                    err instanceof Error ? err.message : "Action failed.",
                  );
                }
              } finally {
                setBusy(false);
              }
            })();
          } else {
            void act(
              async () => {
                await api.acceptMilestone(action.milestoneId);
                events.milestoneAccepted();
              },
              () => {},
              "Milestone accepted and escrow released.",
            );
          }
        }}
      />
    </div>
  );
}

export function DisputesWorkspace() {
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [statement, setStatement] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.getDisputes();
      setDisputes(list);
    } catch {
      // Retain current state on transient network error
    }
  }, []);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    void refresh();
    setNow(Date.now());
  }, [refresh]);

  const act = async (
    operation: () => Promise<unknown>,
    _fallbackUpdate: () => void,
    success: string,
  ) => {
    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      await operation();
      setMessage(success);
      await refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workflow-stack" data-tour="disputes-workspace">
      {message && (
        <Alert variant="success" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-emerald-600 dark:bg-emerald-600/80 rounded-[5px] text-white">
              <Check className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{message}</AlertTitle>
        </Alert>
      )}
      {errorMessage && (
        <Alert variant="destructive" className="flex items-center gap-2.5 mb-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-destructive dark:bg-destructive/60 rounded-[5px] text-white">
              <TbAlertTriangle className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle>{errorMessage}</AlertTitle>
        </Alert>
      )}
      {disputes.length === 0 ? (
        <div className="sh-card">
          <p className="empty-state">
            No disputes. Open one from an active milestone when needed.
          </p>
        </div>
      ) : (
        disputes.map((dispute) => {
          const canEscalate =
            dispute.stage === "STAGE_1_NEGOTIATION" &&
            !!dispute.negotiationDeadlineAt &&
            new Date(dispute.negotiationDeadlineAt).getTime() <= now;
          return (
            <article className="sh-card" key={dispute.id}>
              <div className="sh-card-header">
                <div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <span className="sh-status-inline crimson">
                      {label(dispute.stage)}
                    </span>
                    <span className="sh-kbd">#{dispute.id.toUpperCase()}</span>
                  </div>
                  <h3 className="sh-card-title">
                    {dispute.contract?.job.title ?? "Contract dispute"}
                  </h3>
                  <p className="sh-card-desc">{dispute.description}</p>
                  {/* Joined parts: a missing milestone used to leave a bare
                      "Category · " with the separator dangling at the end. */}
                  <small className="sh-cell-meta" style={{ marginTop: 4 }}>
                    {[
                      label(dispute.category),
                      dispute.milestone?.title,
                      dispute.milestone?.amountMinor
                        ? money(dispute.milestone.amountMinor)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
                <Gavel size={20} className="sh-text-muted" />
              </div>

              {dispute.negotiationDeadlineAt &&
                dispute.stage === "STAGE_1_NEGOTIATION" && (
                  <p className="deadline-note sh-mono">
                    Negotiation window ends {date(dispute.negotiationDeadlineAt)}.
                  </p>
                )}

              {dispute.evidence && dispute.evidence.length > 0 && (
                <div className="evidence-list">
                  {dispute.evidence.map((item) => (
                    <blockquote key={item.id}>{item.statement}</blockquote>
                  ))}
                </div>
              )}

              <div className="workflow-actions">
                {dispute.stage === "STAGE_1_NEGOTIATION" && (
                  <button
                    className="sh-btn sh-btn-secondary"
                    disabled={!canEscalate || busy}
                    onClick={() =>
                      void act(
                        () => api.escalateDispute(dispute.id),
                        () =>
                          setDisputes((prev) =>
                            prev.map((d) =>
                              d.id === dispute.id
                                ? { ...d, stage: "STAGE_2_EVIDENCE" }
                                : d,
                            ),
                          ),
                        "Dispute moved to Stage 2 Evidence.",
                      )
                    }
                  >
                    Escalate to Evidence
                  </button>
                )}
                {dispute.stage === "STAGE_2_EVIDENCE" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
                    <textarea
                      className="evidence-input"
                      value={statement[dispute.id] ?? ""}
                      onChange={(event) =>
                        setStatement((current) => ({
                          ...current,
                          [dispute.id]: event.target.value,
                        }))
                      }
                      placeholder="Submit your written evidence statement or technical verification notes..."
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        className="sh-btn sh-btn-primary"
                        disabled={
                          busy || (statement[dispute.id]?.trim().length ?? 0) < 10
                        }
                        onClick={() => {
                          const text = statement[dispute.id]?.trim() ?? "";
                          void act(
                            async () => {
                              await api.submitDisputeEvidence(dispute.id, text);
                              setStatement((curr) => ({
                                ...curr,
                                [dispute.id]: "",
                              }));
                            },
                            () => {},
                            "Evidence statement recorded for staff mediation.",
                          );
                        }}
                      >
                        Submit Evidence Statement
                      </button>
                    </div>
                  </div>
                )}
                {["STAGE_3_MEDIATION", "RESOLVED"].includes(dispute.stage) && (
                  <button
                    className="sh-btn sh-btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => api.escalateDisputeToArbitration(dispute.id),
                        () => {},
                        "Arbitration escalation recorded for AACCSA filing.",
                      )
                    }
                  >
                    <Gavel size={14} /> Escalate to AACCSA Arbitration
                  </button>
                )}
              </div>
            </article>
          );
        })
      )}
    </div>
  );
}

