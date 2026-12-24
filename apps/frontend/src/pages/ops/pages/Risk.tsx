/* ────────────────────────────────────────────────────────────────────────
   Risk.tsx — TMS transaction-monitoring flags and the AML decisions that
   resolve them.
   GET /tms/queue
   POST /tms/:flagId/file-str · /tms/:flagId/dismiss · /tms/users/:userId/lift-hold
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  Clock3,
  FileCheck2,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { FLAG_STATUSES, FLAG_TYPES } from "../opsConst";
import { RISK_LEVEL } from "../opsTypes";
import type { RiskFlag, RiskQueueStats } from "../opsTypes";
import { CaseMessagePanel } from "../components/CaseMessagePanel";
import {
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

type RiskDialogKind = "str" | "dismiss" | "credit" | "lift";

type RiskDialogState =
  | { kind: "str"; flag: RiskFlag }
  | { kind: "dismiss"; flag: RiskFlag }
  | { kind: "credit"; flag: RiskFlag }
  | { kind: "lift"; flag: RiskFlag }
  | null;

const DAY_MS = 24 * 60 * 60 * 1000;

const FLAG_TYPE_LABEL: Record<string, string> = {
  STRUCTURING: "Structuring",
  VELOCITY: "Velocity",
  ROUND_AMOUNTS: "Round amounts",
  PASS_THROUGH: "Pass-through",
  WALLET_MISMATCH: "Wallet mismatch",
  STAFF_FLAGGED: "Staff flagged",
  VAT_THRESHOLD_REACHED: "VAT threshold reached",
};

/** Short evidence tag shown beside "Why this was flagged". */
const EVIDENCE_TAG: Record<string, string> = {
  WALLET_MISMATCH: "Mismatch",
  STRUCTURING: "Structuring",
  VELOCITY: "Velocity",
  ROUND_AMOUNTS: "Round amounts",
  PASS_THROUGH: "Pass-through",
  STAFF_FLAGGED: "Staff flagged",
  VAT_THRESHOLD_REACHED: "VAT threshold",
};

const FLAG_STATUS_LABEL: Record<string, string> = {
  PENDING_REVIEW: "Pending review",
  STR_FILED: "STR filed",
  DISMISSED: "Dismissed",
};

const RISK_LABEL: Record<string, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

const KYC_STATUS_LABEL: Record<string, string> = {
  VERIFIED: "Verified",
  UNDER_REVIEW: "Under review",
  PENDING: "Pending",
  REJECTED: "Rejected",
};

const EVIDENCE_ORDER = [
  "registeredPhone",
  "payoutAccountIdentifier",
  "amountMinor",
  "provider",
  "providerTransactionId",
  "windowHours",
  "txCount",
  "releasesInWindow",
  "splitDeposits",
  "totalMinor",
  "totalAmountMinor",
  "nearThresholdMinor",
  "withdrawalAmountMinor",
  "relatedMilestoneId",
  "note",
];

const EVIDENCE_LABELS: Record<string, string> = {
  registeredPhone: "Registered phone",
  payoutAccountIdentifier: "Payout account",
  amountMinor: "Amount",
  provider: "Provider",
  providerTransactionId: "Provider transaction",
  windowHours: "Window",
  txCount: "Transactions",
  releasesInWindow: "Releases in window",
  splitDeposits: "Split deposits",
  totalMinor: "Total",
  totalAmountMinor: "Total amount",
  nearThresholdMinor: "Near threshold",
  withdrawalAmountMinor: "Withdrawal amount",
  relatedMilestoneId: "Related milestone",
  note: "Note",
};

/** Fields that are bookkeeping/internal rather than evidence for the officer. */
const EVIDENCE_HIDDEN = new Set(["source", "topUpId", "strSlaBreachAlertedAt"]);

interface EvidenceFact {
  label: string;
  value: string;
  /** Unmasked value exposed on hover for the officer reviewing the case. */
  raw?: string;
  wide?: boolean;
}

interface ActivityEvent {
  at: string;
  label: string;
  withTime?: boolean;
}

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

const flagTypeLabel = (type: string) =>
  FLAG_TYPE_LABEL[type] ?? humanizeKey(type);

const riskLabel = (lv: string) => RISK_LABEL[lv] ?? lv;

function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase()
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function ageDays(created: string): number {
  const t = new Date(created).getTime();
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / DAY_MS));
}

function isOverdue(flag: RiskFlag): boolean {
  if (flag.status !== "OPEN" || !flag.strDeadlineAt) return false;
  const deadline = new Date(flag.strDeadlineAt).getTime();
  return !Number.isNaN(deadline) && deadline < Date.now();
}

/** "13 Dec, 18:28" (or "14 Dec" when withTime is false). */
function stamp(iso: string, withTime = true): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (!withTime) return day;
  const time = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${day}, ${time}`;
}

function maskPhone(raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  const tail = compact.slice(-3);
  if (compact.startsWith("+251") && compact.length >= 9) {
    return `+251 ${compact.slice(4, 7)} ••• ${tail}`;
  }
  if (compact.length <= 4) return `••• ${tail}`;
  const head = compact.slice(0, Math.max(1, compact.length - 6));
  return `${head} ••• ${tail}`;
}

function maskAccount(raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  if (compact.length <= 3) return `••• ${compact}`;
  if (compact.length <= 6) return `••• ${compact.slice(-3)}`;
  return `${compact.slice(0, 3)} ••• ${compact.slice(-3)}`;
}

function buildEvidenceFacts(details: Record<string, unknown>): EvidenceFact[] {
  const keys = [
    ...EVIDENCE_ORDER.filter((k) => k in details && !EVIDENCE_HIDDEN.has(k)),
    ...Object.keys(details).filter(
      (k) => !EVIDENCE_ORDER.includes(k) && !EVIDENCE_HIDDEN.has(k),
    ),
  ];
  const facts: EvidenceFact[] = [];
  for (const key of keys) {
    const raw = details[key];
    if (raw === null || raw === undefined || raw === "") continue;
    let value: string;
    let rawTitle: string | undefined;
    if (key === "registeredPhone") {
      rawTitle = String(raw);
      value = maskPhone(rawTitle);
    } else if (key === "payoutAccountIdentifier") {
      rawTitle = String(raw);
      value = maskAccount(rawTitle);
    } else if (key.endsWith("Minor") && typeof raw === "number") {
      value = fmt(raw);
    } else if (key === "windowHours") {
      value = `${String(raw)} hours`;
    } else if (Array.isArray(raw)) {
      value = raw.map(String).join(", ");
    } else if (typeof raw === "object" && raw !== null) {
      value = JSON.stringify(raw);
    } else if (typeof raw === "boolean") {
      value = raw ? "Yes" : "No";
    } else if (typeof raw === "number") {
      value = raw.toLocaleString();
    } else {
      value = String(raw);
    }
    if (!value) continue;
    facts.push({
      label: EVIDENCE_LABELS[key] ?? humanizeKey(key),
      value,
      raw: rawTitle,
      wide: key === "note" || value.length > 26,
    });
  }
  return facts;
}

function kycSummary(flag: RiskFlag): string {
  const tier = flag.user.kycTier
    ? flag.user.kycTier.replace(/^TIER_/, "Tier ")
    : null;
  const status = flag.user.kycStatus
    ? (KYC_STATUS_LABEL[flag.user.kycStatus] ?? humanizeKey(flag.user.kycStatus))
    : null;
  return [tier, status].filter(Boolean).join(" · ") || "Not submitted";
}

function deltaPresentation(change: number, increaseIsGood: boolean) {
  const cls =
    change === 0
      ? "risk-delta-neutral"
      : (change > 0) === increaseIsGood
        ? "risk-delta-good"
        : "risk-delta-bad";
  const label = change > 0 ? `+${change}` : change < 0 ? `−${Math.abs(change)}` : "0";
  const title =
    change === 0
      ? "No change from the previous 7 days"
      : `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} than the previous 7 days`;
  return { cls, label, title };
}

function RiskKpiCard({
  label,
  tone,
  icon: Icon,
  count,
  change,
  increaseIsGood = false,
  active,
  title,
  onClick,
}: {
  label: string;
  tone: "warn" | "danger" | "violet" | "success";
  icon: LucideIcon;
  count: number | null;
  change: number | null;
  increaseIsGood?: boolean;
  active: boolean;
  title: string;
  onClick: () => void;
}) {
  const delta = change == null ? null : deltaPresentation(change, increaseIsGood);
  return (
    <button
      type="button"
      className={`risk-kpi risk-kpi-${tone}${active ? " is-active" : ""}`}
      onClick={onClick}
      aria-pressed={active}
      title={title}
    >
      <span className={`risk-kpi-band risk-kpi-band-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
      </span>
      <span className="risk-kpi-value">
        {count == null ? "—" : count.toLocaleString()}
      </span>
      <span className="risk-kpi-foot">
        <span>Since last week</span>
        {delta ? (
          <span className={`risk-delta ${delta.cls}`} title={delta.title}>
            {delta.label}
          </span>
        ) : (
          <span className="risk-delta risk-delta-neutral" aria-hidden="true">
            —
          </span>
        )}
      </span>
    </button>
  );
}

function RiskCase({
  flag,
  onBack,
  onDialog,
  onOpenSupportDesk,
  onSent,
}: {
  flag: RiskFlag;
  onBack: () => void;
  onDialog: (kind: RiskDialogKind, flag: RiskFlag) => void;
  onOpenSupportDesk: (conversationId: string) => void;
  onSent: () => void;
}) {
  const [lastStaffAt, setLastStaffAt] = useState<string | null>(null);
  const lv = RISK_LEVEL[flag.type] ?? "LOW";
  const overdue = isOverdue(flag);
  const days = ageDays(flag.created);
  const dayLabel = `${days} ${days === 1 ? "day" : "days"}`;
  const held = Boolean(flag.user.isComplianceHeld);
  const wallet = flag.user.walletMinor != null ? fmt(flag.user.walletMinor) : "—";
  const topUpId = latePaymentTopUpId(flag);
  const isOpen = flag.status === "OPEN";
  const statusText =
    flag.status === "OPEN"
      ? `Open · ${dayLabel}`
      : flag.status === "REVIEWING"
        ? `STR filed · ${dayLabel}`
        : "Dismissed";
  const facts = buildEvidenceFacts(flag.details ?? {});
  const notes = flag.reviewNotes?.trim();
  const evidenceTag = EVIDENCE_TAG[flag.type] ?? flagTypeLabel(flag.type);

  const alertedAt =
    typeof flag.details?.strSlaBreachAlertedAt === "string"
      ? flag.details.strSlaBreachAlertedAt
      : null;
  const events: ActivityEvent[] = [];
  events.push({
    at: flag.created,
    label: `${flagTypeLabel(flag.type)} detected`,
    withTime: true,
  });
  if (alertedAt) {
    events.push({ at: alertedAt, label: "STR deadline alert raised", withTime: false });
  }
  if (flag.strFiledAt) {
    events.push({
      at: flag.strFiledAt,
      label: flag.strRef ? `STR filed · ${flag.strRef}` : "STR filed",
      withTime: true,
    });
  }
  if (flag.status === "RESOLVED" && flag.updatedAt) {
    events.push({ at: flag.updatedAt, label: "Flag dismissed", withTime: false });
  }
  if (lastStaffAt) {
    events.push({ at: lastStaffAt, label: "Compliance messaged user", withTime: true });
  }
  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <div className="risk-case-page">
      <header className="risk-case-head">
        <nav className="risk-crumbs" aria-label="Breadcrumbs">
          <ol>
            <li>
              <a
                href="#risk-queue"
                onClick={(event) => {
                  event.preventDefault();
                  onBack();
                }}
              >
                Risk &amp; Fraud
              </a>
            </li>
            <li>
              <a
                href={`#flag-${flag.id}`}
                aria-current="page"
                onClick={(event) => event.preventDefault()}
              >
                {flagTypeLabel(flag.type)}
              </a>
            </li>
          </ol>
        </nav>

        <div className="risk-case-title-row">
          <div className="risk-case-heading">
            <h1 className="risk-case-title">{flag.user.email}</h1>
            <div className="risk-case-labels">
              <span className={`risk-level risk-level-${lv.toLowerCase()}`}>
                {riskLabel(lv)}
              </span>
              <span className={`risk-status-line risk-status-${flag.status.toLowerCase()}`}>
                {statusText}
              </span>
              {overdue ? <span className="risk-overdue">STR review overdue</span> : null}
            </div>
          </div>
          <div className="risk-case-wallet">
            <span className="risk-case-amount">{wallet}</span>
            <span className="risk-wallet-sep" aria-hidden="true">·</span>
            <span className={held ? "risk-hold-on" : "risk-hold-off"}>
              {held ? "On hold" : "Not on hold"}
            </span>
          </div>
        </div>
      </header>

      <div className="risk-case-grid">
        <div className="risk-case-left">
          <section className="risk-evidence" aria-labelledby="risk-evidence-title">
            <div className="risk-evidence-head">
              <h2 id="risk-evidence-title">Why this was flagged</h2>
              <span className={`risk-evidence-tag risk-level-${lv.toLowerCase()}`}>
                {evidenceTag}
              </span>
            </div>
            {facts.length ? (
              <div className="risk-evidence-grid">
                {facts.map((fact, index) => (
                  <div
                    key={`${fact.label}-${index}`}
                    className={`risk-fact${fact.wide ? " risk-fact-wide" : ""}`}
                  >
                    <span className="risk-fact-label">{fact.label}</span>
                    <strong className="risk-fact-value" title={fact.raw}>
                      {fact.value}
                    </strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="risk-evidence-empty">
                No rule payload was recorded for this flag.
              </p>
            )}
          </section>

          <section className="risk-card" aria-labelledby="risk-user-title">
            <h2 id="risk-user-title" className="risk-card-title">User</h2>
            <dl className="risk-rows">
              <div className="risk-row">
                <dt>KYC</dt>
                <dd>{kycSummary(flag)}</dd>
              </div>
              <div className="risk-row">
                <dt>Flags on this user</dt>
                <dd>{flag.user.flagCount}</dd>
              </div>
              <div className="risk-row">
                <dt>STR reference</dt>
                <dd className={flag.strRef ? undefined : "risk-muted"}>
                  {flag.strRef ?? "Not filed"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="risk-card" aria-labelledby="risk-activity-title">
            <h2 id="risk-activity-title" className="risk-card-title">Activity</h2>
            <ul className="risk-activity">
              {events.map((event) => (
                <li key={`${event.at}-${event.label}`} className="risk-activity-row">
                  <span className="risk-activity-date">
                    {stamp(event.at, event.withTime)}
                  </span>
                  <span className="risk-activity-label">{event.label}</span>
                </li>
              ))}
            </ul>
            {notes ? (
              <div className="risk-notes">
                <span className="risk-notes-label">Review notes</span>
                <p>{notes}</p>
              </div>
            ) : null}
          </section>
        </div>

        <div className="risk-case-right">
          <CaseMessagePanel
            userId={flag.user.id}
            email={flag.user.email}
            caseRef={flag.id}
            subject={`Compliance review: ${flag.type.replace(/_/g, " ")}`}
            draft={memberMessageDraft(flag)}
            onLastStaffMessage={setLastStaffAt}
            onOpenSupportDesk={onOpenSupportDesk}
            onSent={onSent}
          />
        </div>
      </div>

      <div className="risk-decision" role="region" aria-label="Case decision">
        <div className="risk-decision-copy">
          <strong>Decision</strong>
          <span>Each action asks for a reason and confirmation</span>
        </div>
        <div className="risk-decision-actions">
          {topUpId && isOpen ? (
            <button
              type="button"
              className="btn btn-tone-success btn-subtle"
              onClick={() => onDialog("credit", flag)}
            >
              Credit client
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-tone-success btn-subtle"
            onClick={() => onDialog("lift", flag)}
          >
            Lift hold
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!isOpen}
            title={!isOpen ? "Only open flags can be dismissed" : undefined}
            onClick={() => onDialog("dismiss", flag)}
          >
            {topUpId ? "Dismiss without credit" : "Dismiss flag"}
          </button>
          <button
            type="button"
            className="btn btn-tone-danger"
            disabled={!isOpen}
            title={!isOpen ? "STR can only be filed on open flags" : undefined}
            onClick={() => onDialog("str", flag)}
          >
            File STR
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Risk({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [flagType, setFlagType] = useState("");
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? null);
  const [focusedFlag, setFocusedFlag] = useState<RiskFlag | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [caseNonce, setCaseNonce] = useState(0);
  const [stats, setStats] = useState<RiskQueueStats | null>(null);
  const [dialog, setDialog] = useState<RiskDialogState>(null);
  const [busy, setBusy] = useState(false);

  const list = useListPage<RiskFlag>(
    (p) => opsListApi.riskFlags({ ...p, flagType, status, overdue }),
    25,
    [flagType, status, overdue],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  /* Keep the last server-computed KPI block through a refetch so the four
     cards do not flash to dashes while a filter change is in flight. */
  useEffect(() => {
    const next = (list.extra as { stats?: RiskQueueStats | null } | null)?.stats ?? null;
    if (next) setStats(next);
  }, [list.extra]);

  useEffect(() => {
    if (!focusId) return;
    setSelectedId(focusId);
    setFocusedFlag(null);
    setFocusError(null);
  }, [focusId]);

  /* A case opened from a deep link (or filtered out of the current page) is
     fetched by id so the case view always has real flag data to render. */
  useEffect(() => {
    if (!selectedId) {
      setFocusedFlag(null);
      setFocusError(null);
      setFocusLoading(false);
      return;
    }
    if (rows.some((row) => row.id === selectedId)) {
      setFocusError(null);
      return;
    }
    let alive = true;
    setFocusLoading(true);
    opsApi
      .riskFlag(selectedId)
      .then((flag) => {
        if (!alive) return;
        if (flag) {
          setFocusedFlag(flag);
          setFocusError(null);
        } else {
          setFocusedFlag(null);
          setFocusError("This risk flag could not be found.");
        }
      })
      .catch((e) => {
        if (alive) {
          setFocusError(e instanceof Error ? e.message : "Could not load this risk flag");
        }
      })
      .finally(() => {
        if (alive) setFocusLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedId, rows, caseNonce]);

  const selectedFromRows = selectedId
    ? rows.find((row) => row.id === selectedId) ?? null
    : null;
  const displayFlag =
    selectedFromRows ??
    (selectedId && focusedFlag?.id === selectedId ? focusedFlag : null);

  const openCase = useCallback((id: string) => {
    setSelectedId(id);
    setFocusedFlag(null);
    setFocusError(null);
    window.scrollTo({ top: 0 });
  }, []);

  const closeCase = useCallback(() => {
    setSelectedId(null);
    setFocusedFlag(null);
    setFocusError(null);
  }, []);

  const openDialog = useCallback((kind: RiskDialogKind, flag: RiskFlag) => {
    setDialog({ kind, flag } as RiskDialogState);
  }, []);

  const togglePreset = (
    next: { status: string; flagType: string; overdue: boolean },
    active: boolean,
  ) => {
    if (active) {
      setStatus("");
      setFlagType("");
      setOverdue(false);
    } else {
      setStatus(next.status);
      setFlagType(next.flagType);
      setOverdue(next.overdue);
    }
  };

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
      reload();
      setCaseNonce((n) => n + 1);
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
        setCaseNonce((n) => n + 1);
      } else {
        toast(raw);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!selectedId) {
    if (loading && rows.length === 0) return <LoadingBox />;
    if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;
  }

  const awaitingActive = status === "PENDING_REVIEW" && flagType === "" && !overdue;
  const criticalActive =
    status === "PENDING_REVIEW" && flagType === "WALLET_MISMATCH" && !overdue;
  const overdueActive = status === "PENDING_REVIEW" && flagType === "" && overdue;
  const filedActive = status === "STR_FILED" && flagType === "" && !overdue;

  const kpiCards: Array<{
    key: keyof Omit<RiskQueueStats, "computedAt">;
    label: string;
    tone: "warn" | "danger" | "violet" | "success";
    icon: LucideIcon;
    active: boolean;
    increaseIsGood?: boolean;
    title: string;
    onClick: () => void;
  }> = [
    {
      key: "awaitingReview",
      label: "Awaiting review",
      tone: "warn",
      icon: Clock3,
      active: awaitingActive,
      title: "Show flags awaiting review",
      onClick: () =>
        togglePreset(
          { status: "PENDING_REVIEW", flagType: "", overdue: false },
          awaitingActive,
        ),
    },
    {
      key: "criticalAlerts",
      label: "Critical alerts",
      tone: "danger",
      icon: TriangleAlert,
      active: criticalActive,
      title: "Show critical WALLET_MISMATCH flags awaiting review",
      onClick: () =>
        togglePreset(
          { status: "PENDING_REVIEW", flagType: "WALLET_MISMATCH", overdue: false },
          criticalActive,
        ),
    },
    {
      key: "strOverdue",
      label: "STR overdue",
      tone: "violet",
      icon: Calendar,
      active: overdueActive,
      title: "Show pending flags past their STR filing deadline",
      onClick: () =>
        togglePreset(
          { status: "PENDING_REVIEW", flagType: "", overdue: true },
          overdueActive,
        ),
    },
    {
      key: "strFiled",
      label: "STR filed",
      tone: "success",
      icon: FileCheck2,
      active: filedActive,
      increaseIsGood: true,
      title: "Show flags with a filed STR",
      onClick: () =>
        togglePreset(
          { status: "STR_FILED", flagType: "", overdue: false },
          filedActive,
        ),
    },
  ];

  return (
    <div className="fade risk-page">
      {selectedId ? (
        displayFlag ? (
          <RiskCase
            key={displayFlag.id}
            flag={displayFlag}
            onBack={closeCase}
            onDialog={openDialog}
            onOpenSupportDesk={(conversationId) =>
              ui.navigate("support", conversationId)
            }
            onSent={() => {
              reload();
              setCaseNonce((n) => n + 1);
            }}
          />
        ) : (
          <div className="risk-case-page">
            <header className="risk-case-head">
              <nav className="risk-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#risk-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Risk &amp; Fraud
                    </a>
                  </li>
                </ol>
              </nav>
            </header>
            {focusError ? (
              <ErrorBox
                error={focusError}
                reload={() => setCaseNonce((n) => n + 1)}
              />
            ) : (
              <LoadingBox label={focusLoading ? "Loading case…" : "Loading…"} />
            )}
          </div>
        )
      ) : (
        <>
          <div className="risk-head">
            <h1 className="page-title">Risk &amp; Fraud</h1>
          </div>

          <div className="risk-kpi-grid" role="group" aria-label="Risk queue summary">
            {kpiCards.map((card) => {
              const stat = stats ? stats[card.key] : null;
              return (
                <RiskKpiCard
                  key={card.key}
                  label={card.label}
                  tone={card.tone}
                  icon={card.icon}
                  count={stat ? stat.count : null}
                  change={stat ? stat.change : null}
                  increaseIsGood={card.increaseIsGood}
                  active={card.active}
                  title={card.title}
                  onClick={card.onClick}
                />
              );
            })}
          </div>

          <div className="risk-toolbar">
            <div className="risk-search">
              <input
                aria-label="Search risk flags by user email, phone or UCID"
                placeholder="Search by email, phone or UCID"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="risk-toolbar-selects">
              <FilterSelect
                value={flagType}
                onChange={(value) => {
                  setFlagType(value);
                  setOverdue(false);
                }}
                options={FLAG_TYPES}
                allLabel="All rule types"
                label="Rule type"
                labels={FLAG_TYPE_LABEL}
              />
              <FilterSelect
                value={status}
                onChange={(value) => {
                  setStatus(value);
                  setOverdue(false);
                }}
                options={FLAG_STATUSES}
                allLabel="All statuses"
                label="Flag status"
                labels={FLAG_STATUS_LABEL}
              />
              <button
                type="button"
                className="btn btn-ghost risk-refresh"
                onClick={reload}
                aria-label="Refresh risk queue"
                title="Refresh risk queue"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? <ErrorBox error={error} reload={reload} /> : null}

          <div className="risk-queue">
            <OpsTable
              bare
              heads={["User", "Rule", "Risk", "Age", "Held", ""]}
              foot={
                <Pager
                  page={page}
                  pages={pages}
                  total={total}
                  onPage={setPage}
                  unit="flags"
                />
              }
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <Empty
                      icon={ShieldAlert}
                      title="No risk flags found"
                      description="Clear the search or change the rule and status filters to inspect compliance alerts."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((flag) => {
                  const lv = RISK_LEVEL[flag.type] ?? "LOW";
                  const days = ageDays(flag.created);
                  return (
                    <tr
                      key={flag.id}
                      className="clickable"
                      onClick={() => openCase(flag.id)}
                    >
                      <td>
                        <div className="cell-main risk-user-email">{flag.user.email}</div>
                      </td>
                      <td className="risk-rule-cell">{flagTypeLabel(flag.type)}</td>
                      <td>
                        <span className={`risk-level risk-level-${lv.toLowerCase()}`}>
                          {riskLabel(lv)}
                        </span>
                      </td>
                      <td>
                        <span className="risk-age">
                          {days} {days === 1 ? "day" : "days"}
                          {isOverdue(flag) ? (
                            <span className="risk-overdue"> · Overdue</span>
                          ) : null}
                          {flag.status === "REVIEWING" ? (
                            <span className="risk-status-reviewing"> · STR filed</span>
                          ) : null}
                          {flag.status === "RESOLVED" ? (
                            <span className="risk-status-resolved"> · Dismissed</span>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        <span className="risk-held">
                          {flag.user.walletMinor != null ? fmt(flag.user.walletMinor) : "—"}
                        </span>
                      </td>
                      <td className="risk-action-cell">
                        <button
                          type="button"
                          className="btn btn-tone-info btn-subtle risk-review-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            openCase(flag.id);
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
