/* ────────────────────────────────────────────────────────────────────────
   opsApi.ts — data layer for the Operations Console.

   This is an ADAPTER, not a second API client. It reads through the shared
   `api` client (Bearer auth, /api/v1 prefix, automatic token refresh) and
   maps real backend payloads into the compact console domain model declared
   in opsTypes.ts.

   The console was originally written against a planned `/admin/*` surface
   (overview, badges, activity, health, risk-flags, kyc/queue,
   disputes/mediation, profile-reports). Those routes do not exist. This file
   maps the console onto what the backend actually serves:

     console          → real endpoint
     ────────────────────────────────────────────────────────────────────
     overview()       → dashboard/summary + monitoring/health + payments +
                        payouts + escrows + reconciliation + kyc/review-queue
                        + disputes/staff/queue + staff/reports + tms/queue
     badges()         → dashboard/summary metrics + queue totals
     health()         → monitoring/health
     contracts()      → contracts            (detail fetched on demand)
     payments()       → payments
     payouts()        → payouts
     escrows()        → escrows
     reconciliation() → reconciliation
     ledger()         → ledger + ledger/journals
     users()          → users                (summary fetched on demand)
     staff()          → staff
     reports()        → reports/summary      (+ series derived from lists)
     riskFlags()      → tms/queue
     kycQueue()       → kyc/review-queue
     disputes()       → disputes/staff/queue
     profileReports() → staff/reports

   Permission notes: `/admin/*` uses `requirePermission`, but every other
   staff surface (kyc, tms, disputes, topups, chat, staff reports) uses the
   coarser `requireStaffRole`. A restricted role therefore gets 403 on parts
   of the aggregate — `overview()` degrades per-section instead of failing,
   so the Command Center still renders for SUPPORT or FINANCE_ADMIN.

   Time series: the backend exposes aggregate totals only, no time-series or
   trend endpoint. Charts that need history are derived here from the most
   recent 100 rows of the underlying list endpoints. That is real data, but
   it is windowed — the UI labels these charts accordingly.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type TelegramBroadcastInput } from "../../api/client";
import { resolveMemberDisplayName } from "../../lib/memberDisplayName";
import type { ListFetchParams } from "./opsList";
import type {
  ActivityEvent,
  BroadcastAudience,
  BroadcastAudienceOption,
  BroadcastChannels,
  BroadcastDetail,
  BroadcastList,
  BroadcastPresetsResponse,
  BroadcastPreset,
  BroadcastStatus,
  BroadcastSummary,
  Contract,
  DisputeItem,
  DisputeOutcome,
  Escrow,
  HealthState,
  KycDecision,
  KycItem,
  LedgerBundle,
  OpsBadges,
  OverviewBundle,
  Payment,
  Payout,
  ProfileReport,
  ProfileReportQueueStats,
  ReconRow,
  ReconSummary,
  ReportsBundle,
  ReportResolution,
  RetentionMetrics,
  RiskFlag,
  RiskQueueStats,
  StaffMember,
  StaffRole,
  User,
} from "./opsTypes";
import type {
  PrismaEscrowState,
  PrismaLedgerAccountType,
  PrismaPayoutStatus,
  PrismaReportStatus,
  RawAuditLogPage,
  RawBroadcastAudienceOption,
  RawBroadcastChannels,
  RawBroadcastDetail,
  RawBroadcastList,
  RawBroadcastPreset,
  RawBroadcastSummary,
  RawChatMessage,
  RawContractDetail,
  RawContractRow,
  RawConversationPage,
  RawGigModeration,
  RawDashboardSummary,
  RawDisputeItem,
  RawEscrow,
  RawJournal,
  RawKycItem,
  RawLedgerSummary,
  RawPayment,
  RawPayout,
  RawPermissionMatrix,
  RawProfileReportPage,
  RawReconRow,
  RawReconSummary,
  RawReportsSummary,
  RawRiskFlag,
  RawRetentionMetrics,
  RawStaffRow,
  RawSystemHealth,
  RawTopUpPage,
  RawUserRow,
  RawUserSummary,
} from "./opsBackend";

/** Rows pulled for list-backed pages and chart series. */
const LIST_LIMIT = 100;
/** Rows for the primary admin tables. */
const TABLE_LIMIT = 25;

const DAY_MS = 86_400_000;

/* ── error type ───────────────────────────────────────────────────────── */
export class OpsApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string) {
    super(`OPS API ${status} — ${path}`);
    this.name = "OpsApiError";
    this.status = status;
    this.path = path;
  }
}

/** Distinguishes expected role-scoped 403 refusals from real server/network errors. */
function isForbiddenError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; code?: string; message?: string };
  return (
    e.status === 403 ||
    e.code === "PERMISSION_DENIED" ||
    e.code === "STAFF_ROLE_REQUIRED" ||
    Boolean(e.message && /\b403\b|PERMISSION_DENIED|STAFF_ROLE_REQUIRED/i.test(e.message))
  );
}

/**
 * Resolves to `fallback` ONLY when the caller lacks permission (HTTP 403), or
 * on secondary auxiliary feeds when allowed, while surfacing non-403 failures
 * on primary calls.
 */
async function soft<T>(p: Promise<T>, fallback: T, ignoreAllErrors = false): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (ignoreAllErrors || isForbiddenError(err)) {
      return fallback;
    }
    throw err;
  }
}

/* ── mapping helpers ──────────────────────────────────────────────────── */
type Party = { displayName: string | null; email: string } | null | undefined;

const nameOf = (p: Party) => p?.displayName?.trim() || p?.email || "Unknown";

const kycState = (s: string | null | undefined): User["kyc"] =>
  s === "VERIFIED" || s === "UNDER_REVIEW" || s === "REJECTED" ? s : "PENDING";

/** The backend's EscrowState has PAYMENT_PENDING; the console models it as PENDING. */
const escrowState = (s: PrismaEscrowState): Escrow["state"] =>
  s === "PAYMENT_PENDING" ? "PENDING" : s;

const payoutStatus = (s: PrismaPayoutStatus): Payout["status"] => s;

/** Escrow states in which the client's money is actually out of their hands. */
const WALLET_FUNDED_ESCROW_STATES = new Set<Escrow["state"]>([
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "ACCEPTED",
  "DISPUTED",
  "RELEASED",
  "REFUNDED",
  "PARTIAL_REFUND",
]);

const isWalletFundedState = (s: PrismaEscrowState) => WALLET_FUNDED_ESCROW_STATES.has(escrowState(s));

/** Payment status is a free-form String server-side. */
const paymentStatus = (s: string): Payment["status"] =>
  s === "SUCCESS" || s === "FAILED" ? s : "PENDING";

const ACCOUNT_COLOR: Record<PrismaLedgerAccountType, string> = {
  ASSET: "var(--tone-info-ink)",
  LIABILITY: "var(--tone-warning-ink)",
  EQUITY: "var(--ops-violet)",
  REVENUE: "var(--tone-success-ink)",
  EXPENSE: "var(--tone-danger-ink)",
};

/** TMS flag status → the console's OPEN / REVIEWING / RESOLVED vocabulary. */
const flagStatus = (s: string): RiskFlag["status"] =>
  s === "PENDING_REVIEW" ? "OPEN" : s === "STR_FILED" ? "REVIEWING" : "RESOLVED";

/** Profile reports read as OPEN until they reach a terminal state. */
const reportStatus = (s: PrismaReportStatus): ProfileReport["status"] =>
  s === "PENDING" || s === "UNDER_REVIEW" ? "OPEN" : s;

/** Hours until a deadline; negative once breached, Infinity when unset. */
function hoursUntil(iso: string | null | undefined): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  return (new Date(iso).getTime() - Date.now()) / 3_600_000;
}

/** KYC document type → the console's short document keys. */
const KYCDOC: Record<string, KycItem["docs"][number]["k"]> = {
  NATIONAL_ID: "id-front",
  PASSPORT: "id-front",
  DRIVERS_LICENSE: "license",
  TIN_CERTIFICATE: "tin",
  BUSINESS_REGISTRATION: "tin",
  SELFIE_LIVENESS: "selfie",
};

/* ── series derivation (real rows, minor units) ──────────────────────── */
function lastNDays(n: number): string[] {
  const out: string[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(today.getTime() - i * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

function lastNWeeks(n: number): string[] {
  const out: string[] = [];
  const now = Date.now();
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(now - i * 7 * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

function lastNMonths(n: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    out.push(new Date(now.getFullYear(), now.getMonth() - i, 1).toISOString().slice(0, 7));
  }
  return out;
}

/** Monday-anchored week key, so weekly buckets line up across call sites. */
const weekKey = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - ((d.getDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
};

function bucket(rows: Array<{ createdAt: string; amountMinor: number }>, keys: string[], keyOf: (iso: string) => string) {
  const idx = new Map(keys.map((k, i) => [k, i]));
  const out = new Array<number>(keys.length).fill(0);
  for (const r of rows) {
    const i = idx.get(keyOf(r.createdAt));
    if (i !== undefined) out[i] += r.amountMinor;
  }
  return out;
}

/** Successful payment volume, bucketed by day / week / month key. */
const bucketPayments = (rows: RawPayment[], keys: string[], by: "day" | "week" | "month") =>
  bucket(
    rows.filter((r) => r.status === "SUCCESS"),
    keys,
    by === "day"
      ? (iso) => iso.slice(0, 10)
      : by === "month"
        ? (iso) => iso.slice(0, 7)
        : weekKey,
  );

const bucketPayouts = (rows: RawPayout[], keys: string[]) => bucket(rows, keys, weekKey);

const bucketRefunds = (rows: RawEscrow[], keys: string[]) =>
  bucket(
    rows.filter((r) => r.escrowState === "REFUNDED" || r.escrowState === "PARTIAL_REFUND"),
    keys,
    weekKey,
  );

/* ── raw calls ────────────────────────────────────────────────────────── */
const rDashboard = () => api.adminDashboardSummary() as Promise<RawDashboardSummary>;
const rHealth = () => api.adminSystemHealth() as Promise<RawSystemHealth>;
const rReportsSummary = () => api.adminReportsSummary() as Promise<RawReportsSummary>;
const rLedger = () => api.adminLedgerSummary() as Promise<RawLedgerSummary>;
const rPayments = () =>
  api.adminListPayments({ limit: LIST_LIMIT }) as Promise<{ items: RawPayment[] }>;
const rEscrows = () =>
  api.adminListEscrows({ limit: LIST_LIMIT }) as Promise<{ items: RawEscrow[] }>;
const rPayouts = () =>
  api.adminListPayouts({ limit: LIST_LIMIT }) as Promise<{ items: RawPayout[] }>;
const rRecon = () =>
  api.adminListReconciliation({ limit: LIST_LIMIT }) as Promise<{ items: RawReconRow[] }>;
const rContracts = () =>
  api.adminListContracts({ limit: TABLE_LIMIT }) as Promise<{ items: RawContractRow[] }>;
const rUsers = () =>
  api.adminListUsers({ limit: TABLE_LIMIT }) as Promise<{ items: RawUserRow[] }>;
const rStaff = () => api.getStaffUsers() as Promise<{ items: RawStaffRow[] }>;
const rMatrix = () => api.getPermissionMatrix() as Promise<RawPermissionMatrix>;
const rAudit = () => api.getAuditLogs({ limit: 50 }) as Promise<RawAuditLogPage>;
const rKyc = () =>
  api.getKycReviewQueue({ pageSize: TABLE_LIMIT }) as Promise<{ items: RawKycItem[] }>;
const rDisputes = () =>
  api.getDisputeQueue({ pageSize: TABLE_LIMIT }) as unknown as Promise<{
    items: RawDisputeItem[];
  }>;
const rFlags = () =>
  api.getTmsQueue({ pageSize: TABLE_LIMIT }) as Promise<{ items: RawRiskFlag[]; total?: number }>;
/**
 * Staff-only funnel and retention metrics (Phase E).
 *
 * The response is already in the console's domain shape — the backend owns the
 * threshold rule and the aggregate-only rule — so the adapter maps it straight
 * across. Errors are NOT swallowed: a broken query must show as an error, not
 * as an empty console that reads like "nobody has signed up".
 */
const rRetentionMetrics = () =>
  api.adminEngagementMetrics() as Promise<RawRetentionMetrics>;
const rProfileReports = (params?: {
  status?: string;
  reason?: string;
  severity?: string;
  search?: string;
  reportId?: string;
  repeat?: boolean;
  escrow?: boolean;
}) =>
  api.getProfileReports({ limit: TABLE_LIMIT, ...params }) as Promise<RawProfileReportPage>;
const rTopUps = (status: string) =>
  api.getTopUpReviewQueue({ pageSize: TABLE_LIMIT, status }) as Promise<RawTopUpPage>;
const rConversations = (status: "OPEN" | "ALL") =>
  api.getStaffConversations({ pageSize: TABLE_LIMIT, status }) as Promise<RawConversationPage>;

/* ── mappers ──────────────────────────────────────────────────────────── */
const toActivity = (e: RawDashboardSummary["recentActivity"][number]): ActivityEvent => ({
  a: e.eventType,
  e: [e.entityType, e.action].filter(Boolean).join(" · "),
  t: e.createdAt,
});

const toPayment = (r: RawPayment): Payment => ({
  id: r.id,
  txId: r.providerTransactionId,
  job: r.milestone?.contract.job.title ?? "—",
  milestoneTitle: r.milestone?.title ?? "Escrow Funding Deposit",
  contractId: r.milestone?.contract.id,
  client: nameOf(r.milestone?.contract.client),
  clientEmail: r.milestone?.contract.client.email,
  freelancer: nameOf(r.milestone?.contract.freelancer),
  provider: r.provider,
  status: paymentStatus(r.status),
  amount: r.amountMinor,
  rawWebhookPayload: r.rawWebhookPayload,
  created: r.createdAt,
});

const toPayout = (r: RawPayout): Payout => ({
  id: r.id,
  user: {
    displayName: nameOf(r.user),
    email: r.user.email,
    id: r.user.id,
    kycTier: r.user.cachedKycTier ?? null,
    kycStatus: r.user.cachedKycStatus ? kycState(r.user.cachedKycStatus) : null,
  },
  acct: r.payoutAccountIdentifier,
  provider: r.provider,
  ref: r.providerPayoutId,
  gross: r.amountMinor,
  fee: r.feeMinor,
  net: r.netAmountMinor,
  status: payoutStatus(r.status),
  err: r.errorMessage,
  created: r.createdAt,
});

export const toEscrow = (r: RawEscrow): Escrow => {
  const primaryTx =
    r.paymentTransactions.find((p) => p.status === "SUCCESS") ?? r.paymentTransactions[0];
  return {
    id: r.id,
    title: r.title,
    amt: r.amountMinor,
    state: escrowState(r.escrowState),
    job: r.contract.job.title,
    contractId: r.contract.id,
    client: nameOf(r.contract.client),
    clientEmail: r.contract.client.email,
    fl: nameOf(r.contract.freelancer),
    flEmail: r.contract.freelancer.email,
    // Not every funded milestone has a provider rail: wallet funding debits
    // the client's balance and posts an escrow journal, with no
    // PaymentTransaction at all. Printing "WALLET" as if it were a rail made an
    // unfunded milestone look settled. null means "no provider rail recorded"
    // and every render site must say so.
    rail: primaryTx?.provider ?? null,
    txId: primaryTx?.providerTransactionId,
    hasPaymentTx: r.paymentTransactions.length > 0,
    // Escrow money that arrived from the platform wallet rather than a rail.
    fundedFromWallet: r.paymentTransactions.length === 0 && isWalletFundedState(r.escrowState),
    fundedAt: r.fundedAt ?? null,
    deliverableUrl: r.deliverableUrl ?? null,
    created: r.createdAt,
    held: r.escrowHolds.length > 0,
    holdReason: r.escrowHolds[0]?.reason ?? null,
  };
};

const toRecon = (r: RawReconRow): ReconRow => ({
  id: r.id,
  txId: r.providerTransactionId,
  provider: r.provider,
  amt: r.amountMinor,
  expectedMinor: r.expectedPaymentMinor ?? null,
  rec: r.reconciliationStatus,
  diff: r.differenceMinor,
  reasons: r.reasons ?? [],
  isException: Boolean(r.isException ?? (r.reconciliationStatus === "MISMATCH")),
  esc: r.milestone ? escrowState(r.milestone.escrowState) : "PENDING",
  created: r.createdAt,
});

const toReconSummary = (s: RawReconSummary): ReconSummary => ({
  ...s,
  exceptions: (s.exceptions ?? []).map(toRecon),
});

const toContract = (r: RawContractRow): Contract => ({
  id: r.id,
  title: r.job.title,
  cat: r.job.category,
  client: nameOf(r.client),
  clientEmail: r.client.email,
  fl: nameOf(r.freelancer),
  flEmail: r.freelancer.email,
  status: r.status,
  ms: r._count.milestones,
  created: r.createdAt,
  escrowHeld: 0,
  milestones: [],
  pays: [],
  disputes: [],
});

/** Folds an on-demand detail payload into a list row. */
export const withContractDetail = (row: Contract, d: RawContractDetail): Contract => ({
  ...row,
  status: d.contract?.status ?? row.status,
  clientKycStatus: d.parties?.client?.cachedKycStatus ? kycState(d.parties.client.cachedKycStatus) : row.clientKycStatus,
  clientKycTier: d.parties?.client?.cachedKycTier ?? row.clientKycTier,
  flKycStatus: d.parties?.freelancer?.cachedKycStatus ? kycState(d.parties.freelancer.cachedKycStatus) : row.flKycStatus,
  flKycTier: d.parties?.freelancer?.cachedKycTier ?? row.flKycTier,
  escrowHeld: d.totals?.escrowHeldMinor ?? 0,
  feeConfiguration: d.feeConfiguration ?? row.feeConfiguration,
  milestones: (d.milestones ?? []).map((m) => ({
    id: m.id,
    t: m.title,
    s: escrowState(m.escrowState),
    a: m.amountMinor,
  })),
  pays: (d.payments ?? []).map((p) => ({
    p: p.provider,
    s: paymentStatus(p.status),
    a: p.amountMinor,
    c: p.createdAt,
    txId: p.providerTransactionId,
    milestoneTitle: p.milestone?.title,
  })),
  disputes: (d.disputes ?? []).map((x) => ({ cat: x.category, stage: x.stage })),
});

export const toUser = (r: RawUserRow): User => ({
  id: r.id,
  ucid: r.ucid,
  email: r.email,
  phone: r.phone,
  name: resolveMemberDisplayName(r),
  role: r.role,
  staffRole: r.staffRole,
  kyc: kycState(r.cachedKycStatus),
  created: r.createdAt,
  suspended: r.isSuspended,
  erased: Boolean(r.isErased),
  completeness: 0,
  wallet: 0,
  act: { jobs: 0, props: 0, cClient: 0, cFree: 0, gigs: 0, orders: 0 },
});

/** Folds an on-demand user summary into a list row (always preferring fresh server state). */
export const withUserDetail = (row: User, d: RawUserSummary): User => ({
  ...row,
  ucid: d.user?.ucid ?? row.ucid,
  email: d.user?.email ?? row.email,
  phone: d.user?.phone ?? row.phone,
  name: (d.user ? resolveMemberDisplayName(d.user) : "") || row.name,
  role: d.user?.role ?? row.role,
  staffRole: d.user?.staffRole ?? row.staffRole,
  suspended: d.user?.isSuspended ?? row.suspended,
  erased: d.user?.isErased ?? row.erased,
  wallet: d.walletBalance ?? 0,
  kyc: kycState(d.kyc?.status ?? d.user?.cachedKycStatus ?? row.kyc),
  completeness: d.user?.profileCompleteness ?? row.completeness,
  created: d.user?.createdAtIso ?? d.user?.createdAt ?? row.created,
  act: {
    jobs: d.activity?.jobsPosted ?? 0,
    props: d.activity?.proposalsSubmitted ?? 0,
    cClient: d.activity?.contractsAsClient ?? 0,
    cFree: d.activity?.contractsAsFreelancer ?? 0,
    gigs: d.activity?.gigsOwned ?? 0,
    orders: d.activity?.gigOrders ?? 0,
  },
});

/** Machine-readable flags the backend writes into KycRecord.rejectionReason
 *  while a record is still UNDER_REVIEW. Surfacing them is what enables the
 *  Reject button and the "Duplicate identity" chip in the queue. */
const KYC_FLAG = {
  duplicate: "DUPLICATE_IDENTITY_FLAGGED_FOR_REVIEW",
  faydaUnavailable: "FAYDA_UNAVAILABLE",
  faydaRejected: "FAYDA_REJECTED",
  faydaNotFound: "FAYDA_NOT_FOUND",
} as const;

const toKyc = (r: RawKycItem): KycItem => ({
  id: r.userId,
  email: r.user.email,
  ucid: r.user.ucid,
  tier: r.tier,
  tin: r.tin,
  biz: r.businessRegNumber,
  pep: r.isPepMatch,
  faydaA: r.faydaVerificationAttempted,
  faydaS: r.faydaVerificationSucceeded,
  /* Was hardcoded false, so a duplicate-identity case showed no flag and its
     Reject button stayed permanently disabled. */
  dup: r.rejectionReason?.startsWith(KYC_FLAG.duplicate) ?? false,
  flag: r.status === "UNDER_REVIEW" ? r.rejectionReason : null,
  name: r.fullName?.trim() || resolveMemberDisplayName(r.user),
  accountName: resolveMemberDisplayName(r.user),
  phone: r.user.phone ?? null,
  dob: r.submittedDateOfBirth ?? null,
  doc: r.documentNumber ?? "—",
  status: r.status,
  updated: r.updatedAt,
  docs: r.documents.map((d) => ({ id: d.id, t: d.documentType, k: KYCDOC[d.documentType] ?? "id-front" })),
  history: [],
});

export const toDispute = (r: RawDisputeItem): DisputeItem => {
  const allMs = r.contract?.milestones ?? [];
  const linkedMs =
    r.disputedMilestone ??
    (r.milestoneId ? allMs.find((m) => m.id === r.milestoneId) ?? null : null);
  const disputedList = linkedMs
    ? [linkedMs]
    : allMs.filter((m) => m.escrowState === "DISPUTED");
  const amt =
    typeof r.disputedAmountMinor === "number"
      ? r.disputedAmountMinor
      : disputedList.reduce((s, m) => s + m.amountMinor, 0);
  const deliverable = linkedMs?.deliverableUrl
    ? linkedMs
    : disputedList.find((m) => Boolean(m.deliverableUrl)) ?? null;
  return {
    id: r.id,
    cat: r.category,
    stage: r.stage,
    job: r.contract?.job.title ?? "—",
    clientId: r.contract?.client.id ?? "—",
    clientEmail: r.contract?.client.email,
    freelancerEmail: r.contract?.freelancer.email,
    scope: r.description,
    ms: linkedMs?.title || disputedList.map((m) => m.title).join(", ") || "—",
    amt,
    hasDel: Boolean(deliverable?.deliverableUrl),
    deliverableUrl: deliverable?.deliverableUrl ?? null,
    // The server computes the SLA (the Roadmap's "disputes within 3 business
    // days" first-response clock). The mediation deadline is a different,
    // later stage deadline, so it is kept as a fallback for rows that predate
    // the server-side SLA rather than being presented as the SLA.
    slaH: r.sla
      ? r.sla.firstResponse.remainingMinutes / 60
      : hoursUntil(r.mediationDeadlineAt),
    sla: r.sla ?? null,
    created: r.createdAt,
    ev: r.evidence.map((e) => {
      const rawRole = e.submittedByRole;
      const isFreelancer =
        rawRole === "FREELANCER" ||
        e.submittedByUserId === r.contract?.freelancer.id;
      const isClient =
        rawRole === "CLIENT" ||
        e.submittedByUserId === r.contract?.client.id;
      const isMediator =
        !isFreelancer && !isClient && Boolean(rawRole && rawRole !== "PARTY");
      return {
        side: isMediator
          ? ("mediator" as const)
          : isFreelancer
            ? ("freelancer" as const)
            : ("client" as const),
        roleLabel: isMediator
          ? `Staff (${rawRole})`
          : isFreelancer
            ? "Freelancer"
            : "Client",
        internal: Boolean(e.isInternal),
        s: e.statement,
        at: e.createdAt,
      };
    }),
  };
};

const REPORT_SEVERITY_BY_REASON: Record<string, ProfileReport["severity"]> = {
  FAKE_IDENTITY: "CRITICAL",
  OFF_PLATFORM_CONTACT: "HIGH",
  OFFENSIVE_CONTENT: "MEDIUM",
  MISLEADING_SKILLS: "LOW",
  SPAM: "LOW",
  OTHER: "LOW",
};

const toProfileReport = (r: RawProfileReportPage["data"][number]): ProfileReport => ({
  id: r.id,
  reported: r.reportedUser.displayName ?? r.reportedUser.ucid,
  reportedUserId: r.reportedUser.id,
  reportedEmail: r.reportedUser.email ?? "—",
  reportedUcid: r.reportedUser.ucid,
  reportedRole: r.reportedUser.role ?? "FREELANCER",
  reportedKycTier: r.reportedUser.kycTier ?? "TIER_1",
  reportedKycStatus: kycState(r.reportedUser.kycStatus),
  reporter: r.reporter?.displayName ?? r.reporter?.email ?? r.reporter?.ucid ?? "Reporter on record",
  reporterEmail: r.reporter?.email ?? "—",
  reporterUcid: r.reporter?.ucid ?? "—",
  reporterRole: r.reporter?.role ?? "CLIENT",
  reason: r.reason as ProfileReport["reason"],
  severity: r.severity ?? REPORT_SEVERITY_BY_REASON[r.reason] ?? "LOW",
  sourceContext: r.sourceContext ?? "User profile & marketplace interaction",
  details: r.details ?? "",
  flaggedExcerpt:
    r.flaggedExcerpt ??
    r.details ??
    "No text excerpt submitted with report.",
  priorReportsCount: r.priorReportsCount ?? 1,
  priorWarningsCount: r.priorWarningsCount ?? 0,
  activeContractsCount: r.activeContractsCount ?? 0,
  escrowExposureMinor: r.escrowExposureMinor ?? 0,
  checks: r.checks ?? {
    regexFlagged: r.reason === "OFF_PLATFORM_CONTACT" || r.reason === "SPAM",
    repeatOffender: (r.priorReportsCount ?? 1) > 1,
    escrowAtRisk: (r.escrowExposureMinor ?? 0) > 0,
    faydaVerified: r.reportedUser.kycStatus === "VERIFIED",
  },
  evidence: r.evidence ?? [],
  history: r.history ?? [],
  staffNotes: r.staffNotes ?? null,
  created: r.createdAt,
  status: reportStatus(r.status),
});

const toRiskFlag = (f: RawRiskFlag): RiskFlag => ({
  id: f.id,
  type: f.type,
  status: flagStatus(f.status),
  created: f.createdAt,
  updatedAt: f.updatedAt ?? null,
  details: f.details ?? {},
  reviewNotes: f.reviewNotes ?? null,
  strRef: f.strReferenceNumber ?? null,
  strDeadlineAt: f.strDeadlineAt ?? null,
  strFiledAt: f.strFiledAt ?? null,
  user: {
    id: f.user.id,
    email: f.user.email,
    phone: f.user.phone,
    ucid: f.user.ucid,
    kycTier: f.user.kyc?.tier ?? null,
    kycStatus: f.user.kyc?.status ?? null,
    walletMinor: f.user.wallet?.balanceMinor ?? null,
    flagCount: f.user.transactionFlags?.length ?? 0,
    isComplianceHeld: Boolean(f.user.isComplianceHeld),
  },
});

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const countOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;

const countOrZero = (value: unknown): number => countOrNull(value) ?? 0;

const nullableString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const BROADCAST_AUDIENCES = new Set<BroadcastAudience>([
  "ALL",
  "CLIENTS",
  "FREELANCERS",
  "STAFF",
  "KYC_VERIFIED",
]);

const BROADCAST_STATUSES = new Set<BroadcastStatus>([
  "DRAFT",
  "SENDING",
  "SENT",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
]);

const isBroadcastAudience = (value: unknown): value is BroadcastAudience =>
  typeof value === "string" && BROADCAST_AUDIENCES.has(value as BroadcastAudience);

const isBroadcastStatus = (value: unknown): value is BroadcastStatus =>
  typeof value === "string" && BROADCAST_STATUSES.has(value as BroadcastStatus);

export const toBroadcastAudienceOption = (raw: RawBroadcastAudienceOption): BroadcastAudienceOption => {
  const record = asRecord(raw);
  if (!isBroadcastAudience(record.audience)) {
    throw new Error("Broadcast audience response contained an invalid audience.");
  }
  return {
    audience: record.audience,
    label: typeof record.label === "string" ? record.label : record.audience,
    description: typeof record.description === "string" ? record.description : "",
    // A missing count is unavailable, not zero. The send gate uses null to
    // prevent a false "0 recipients" confirmation.
    recipients: countOrNull(record.recipients),
    emailRecipients: countOrNull(record.emailRecipients),
    smsRecipients: countOrNull(record.smsRecipients),
  };
};

export const toBroadcastChannels = (raw: RawBroadcastChannels): BroadcastChannels => {
  const record = asRecord(raw);
  if (
    !("publishingEnabled" in record) &&
    !("channels" in record) &&
    !("emailConfigured" in record) &&
    !("smsConfigured" in record)
  ) {
    throw new Error("Broadcast configuration response was invalid.");
  }
  const channels = Array.isArray(record.channels)
    ? record.channels.flatMap((channel) => {
        const item = asRecord(channel);
        return typeof item.id === "string"
          ? [{ id: item.id, label: typeof item.label === "string" ? item.label : item.id }]
          : [];
      })
    : [];
  const smsConfigured = record.smsConfigured === true;
  return {
    publishingEnabled: record.publishingEnabled === true,
    channels,
    emailConfigured: record.emailConfigured === true,
    smsConfigured,
    smsProvider: smsConfigured ? nullableString(record.smsProvider) : null,
  };
};

export const toBroadcastPreset = (raw: RawBroadcastPreset): BroadcastPreset => {
  const record = asRecord(raw);
  if (
    typeof record.key !== "string" ||
    typeof record.name !== "string" ||
    typeof record.body !== "string" ||
    !isBroadcastAudience(record.audience)
  ) {
    throw new Error("Broadcast template response was invalid.");
  }
  return {
    key: record.key,
    label: typeof record.label === "string" ? record.label : record.key,
    description: typeof record.description === "string" ? record.description : "",
    category: record.category as BroadcastPreset["category"],
    name: record.name,
    heading: typeof record.heading === "string" ? record.heading : "",
    body: record.body,
    emailSubject: typeof record.emailSubject === "string" ? record.emailSubject : "",
    linkLabel: nullableString(record.linkLabel),
    linkUrl: nullableString(record.linkUrl),
    audience: record.audience,
    placeholders: Array.isArray(record.placeholders)
      ? record.placeholders.filter((item): item is string => typeof item === "string")
      : [],
  };
};

export const toBroadcastSummary = (raw: RawBroadcastSummary): BroadcastSummary => {
  const record = asRecord(raw);
  if (
    typeof record.id !== "string" ||
    !record.id ||
    typeof record.name !== "string" ||
    !isBroadcastStatus(record.status) ||
    typeof record.createdAt !== "string"
  ) {
    throw new Error("Broadcast response was invalid or incomplete.");
  }
  const createdByRecord = asRecord(record.createdBy);
  const sentByRecord = asRecord(record.sentBy);
  const sendToSms = record.sendToSms === true;
  return {
    id: record.id,
    name: record.name,
    heading: nullableString(record.heading),
    body: typeof record.body === "string" ? record.body : "",
    imageUrl: nullableString(record.imageUrl),
    linkUrl: nullableString(record.linkUrl),
    linkLabel: nullableString(record.linkLabel),
    audience: isBroadcastAudience(record.audience) ? record.audience : "ALL",
    sendToUsers: record.sendToUsers === true,
    channelTarget: nullableString(record.channelTarget),
    channelStatus:
      record.channelStatus === "SENT" || record.channelStatus === "FAILED"
        ? record.channelStatus
        : null,
    channelMessageId: nullableString(record.channelMessageId),
    channelError: nullableString(record.channelError),
    channelSentAt: nullableString(record.channelSentAt),
    sendToEmail: record.sendToEmail === true,
    emailSubject: nullableString(record.emailSubject),
    emailRecipientCount: countOrZero(record.emailRecipientCount),
    emailDeliveredCount: countOrZero(record.emailDeliveredCount),
    emailFailedCount: countOrZero(record.emailFailedCount),
    emailError: nullableString(record.emailError),
    emailSentAt: nullableString(record.emailSentAt),
    sendToSms,
    // The API field is historically named `smsDeliveredCount`, but its durable
    // meaning is provider acceptance. Keep the legacy wire name and expose an
    // honest console name. Missing counters stay unknown instead of becoming 0.
    smsRecipientCount: sendToSms ? countOrNull(record.smsRecipientCount) : 0,
    smsAcceptedCount: sendToSms ? countOrNull(record.smsDeliveredCount) : 0,
    smsFailedCount: sendToSms ? countOrNull(record.smsFailedCount) : 0,
    smsError: nullableString(record.smsError),
    smsSentAt: nullableString(record.smsSentAt),
    status: record.status,
    recipientCount: countOrZero(record.recipientCount),
    deliveredCount: countOrZero(record.deliveredCount),
    failedCount: countOrZero(record.failedCount),
    lastError: nullableString(record.lastError),
    queuedAt: nullableString(record.queuedAt),
    startedAt: nullableString(record.startedAt),
    sentAt: nullableString(record.sentAt),
    createdAt: record.createdAt,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : record.createdAt,
    createdBy: {
      id: typeof createdByRecord.id === "string" ? createdByRecord.id : "unknown",
      email: typeof createdByRecord.email === "string" ? createdByRecord.email : "",
      displayName: nullableString(createdByRecord.displayName),
    },
    sentBy:
      typeof sentByRecord.id === "string"
        ? {
            id: sentByRecord.id,
            email: typeof sentByRecord.email === "string" ? sentByRecord.email : "",
            displayName: nullableString(sentByRecord.displayName),
          }
        : null,
  };
};

const isBroadcastDeliveryStatus = (
  value: unknown,
): value is "SENT" | "FAILED" => value === "SENT" || value === "FAILED";

const toBroadcastDeliveryRows = (
  raw: unknown,
): BroadcastDetail["deliveries"] => {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const record = asRecord(item);
    if (
      typeof record.id !== "string" ||
      !isBroadcastDeliveryStatus(record.status) ||
      typeof record.createdAt !== "string"
    ) {
      return [];
    }
    const user = asRecord(record.user);
    return [
      {
        id: record.id,
        userId: typeof record.userId === "string" ? record.userId : "",
        chatId: typeof record.chatId === "string" ? record.chatId : "",
        status: record.status,
        error: nullableString(record.error),
        sentAt: nullableString(record.sentAt),
        createdAt: record.createdAt,
        user:
          typeof user.id === "string"
            ? {
                id: user.id,
                email: typeof user.email === "string" ? user.email : "",
                displayName: nullableString(user.displayName),
              }
            : null,
      },
    ];
  });
};

const toBroadcastEmailDeliveryRows = (
  raw: unknown,
): BroadcastDetail["emailDeliveries"] => {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const record = asRecord(item);
    if (
      typeof record.id !== "string" ||
      !isBroadcastDeliveryStatus(record.status) ||
      typeof record.createdAt !== "string"
    ) {
      return [];
    }
    const user = asRecord(record.user);
    return [
      {
        id: record.id,
        userId: typeof record.userId === "string" ? record.userId : "",
        email: typeof record.email === "string" ? record.email : "",
        status: record.status,
        messageId: nullableString(record.messageId),
        error: nullableString(record.error),
        sentAt: nullableString(record.sentAt),
        createdAt: record.createdAt,
        user:
          typeof user.id === "string"
            ? {
                id: user.id,
                displayName: nullableString(user.displayName),
              }
            : null,
      },
    ];
  });
};

const toBroadcastSmsDeliveryRows = (
  raw: unknown,
): BroadcastDetail["smsDeliveries"] => {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const record = asRecord(item);
    if (
      typeof record.id !== "string" ||
      !isBroadcastDeliveryStatus(record.status) ||
      typeof record.createdAt !== "string"
    ) {
      return [];
    }
    const user = asRecord(record.user);
    return [
      {
        id: record.id,
        userId: typeof record.userId === "string" ? record.userId : "",
        phone: typeof record.phone === "string" ? record.phone : "",
        status: record.status,
        // A null provider id means that no provider was recorded for the row.
        // It is not evidence that no provider call was made.
        provider: nullableString(record.provider),
        error: nullableString(record.error),
        sentAt: nullableString(record.sentAt),
        createdAt: record.createdAt,
        user:
          typeof user.id === "string"
            ? {
                id: user.id,
                displayName: nullableString(user.displayName),
              }
            : null,
      },
    ];
  });
};

export const toBroadcastDetail = (raw: RawBroadcastDetail): BroadcastDetail => {
  const record = asRecord(raw);
  const deliveries = toBroadcastDeliveryRows(record.deliveries);
  const emailDeliveries = toBroadcastEmailDeliveryRows(record.emailDeliveries);
  const smsDeliveries = toBroadcastSmsDeliveryRows(record.smsDeliveries);
  return {
    ...toBroadcastSummary(raw),
    deliveries,
    failureCount:
      countOrNull(record.failureCount) ??
      deliveries.filter((delivery) => delivery.status === "FAILED").length,
    emailDeliveries,
    emailFailureCount:
      countOrNull(record.emailFailureCount) ??
      emailDeliveries.filter((delivery) => delivery.status === "FAILED").length,
    smsDeliveries,
    smsFailureCount:
      countOrNull(record.smsFailureCount) ??
      smsDeliveries.filter((delivery) => delivery.status === "FAILED").length,
  };
};

export const toBroadcastList = (raw: RawBroadcastList): BroadcastList => {
  const record = asRecord(raw);
  if (!Array.isArray(record.items)) {
    throw new Error("Broadcast list response was invalid.");
  }
  return {
    items: record.items.map((item) => toBroadcastSummary(item as RawBroadcastSummary)),
    total: countOrZero(record.total),
    page: countOrZero(record.page),
    limit: countOrZero(record.limit),
    pages: countOrZero(record.pages),
  };
};

const toHealth = (h: RawSystemHealth): HealthState => ({
  checks: Object.fromEntries(
    Object.entries(h.checks).map(([k, v]) => [
      k,
      { ok: v.ok, d: v.ok ? (v.detail?.trim() || "OK") : (v.detail?.trim() || "Unavailable") },
    ]),
  ),
  ledger: {
    dr: h.ledger.debitsMinor,
    cr: h.ledger.creditsMinor,
    bal: h.ledger.isBalanced,
  },
  checkedAt: h.checkedAt,
});

const EMPTY_HEALTH: HealthState = {
  checks: {},
  ledger: { dr: 0, cr: 0, bal: true },
  checkedAt: new Date().toISOString(),
};

const EMPTY_BADGES: OpsBadges = {
  payouts: 0,
  kyc: 0,
  disputes: 0,
  reports: 0,
  risk: 0,
  recon: 0,
  monitoring: 0,
  tickets: 0,
  receipts: 0,
};

/* ── aggregates ───────────────────────────────────────────────────────── */
async function loadOverview(): Promise<OverviewBundle> {
  const [dash, reportsSummary, health, payments, payouts, escrows, recon, kyc, disputes, reports, flags] =
    await Promise.all([
      soft(rDashboard(), null),
      soft(rReportsSummary(), null),
      soft(rHealth(), null),
      soft(rPayments(), { items: [] as RawPayment[] }),
      soft(rPayouts(), { items: [] as RawPayout[] }),
      soft(rEscrows(), { items: [] as RawEscrow[] }),
      soft(rRecon(), { items: [] as RawReconRow[] }),
      soft(rKyc(), { items: [] as RawKycItem[] }),
      soft(rDisputes(), { items: [] as RawDisputeItem[] }),
      soft(rProfileReports(), null),
      soft(rFlags(), { items: [] as RawRiskFlag[] }),
    ]);

  const d14 = lastNDays(14);
  const w8 = lastNWeeks(8);

  const HELD_ESCROW_STATES = new Set([
    "ESCROW_HELD",
    "WORK_IN_PROGRESS",
    "SUBMITTED_FOR_REVIEW",
    "ACCEPTED",
  ]);
  const metrics = dash?.metrics ?? {
    totalUsers: 0,
    activeContracts: 0,
    openDisputes: disputes.items.length,
    pendingIdentity: kyc.items.length,
    fundsInEscrowMinor: escrows.items
      .filter((e) => HELD_ESCROW_STATES.has(e.escrowState))
      .reduce((s, e) => s + e.amountMinor, 0),
    pendingPayments: payments.items.filter((p) => p.status === "PENDING").length,
    pendingPayouts: payouts.items.filter((p) => p.status === "PENDING").length,
    pendingTopUps: 0,
    openSupportTickets: 0,
  };

  const reconSummaryRaw = dash?.reconSummary ?? reportsSummary?.reconciliationSummary ?? null;
  const reconSummary = reconSummaryRaw ? toReconSummary(reconSummaryRaw) : null;
  const mappedHealth = health ? toHealth(health) : { ...EMPTY_HEALTH };
  if (dash?.ledgerIntegrity) {
    mappedHealth.ledger = {
      dr: dash.ledgerIntegrity.debitsMinor,
      cr: dash.ledgerIntegrity.creditsMinor,
      bal: dash.ledgerIntegrity.isBalanced,
    };
  }
  const ledgerRestricted = !health && !dash?.ledgerIntegrity;

  return {
    metrics,
    restricted: dash?.restricted,
    ledgerRestricted,
    feeConfiguration: dash?.feeConfiguration ?? reportsSummary?.feeConfiguration,
    collectedFeesMinor: reportsSummary?.financial.platformFeesMinor,
    disbursementFeesMinor: reportsSummary?.financial.disbursementFeesMinor,
    reconSummary,
    activity: (dash?.recentActivity ?? []).map(toActivity),
    health: mappedHealth,
    escrows: escrows.items.map(toEscrow),
    payments: payments.items.map(toPayment),
    recon: recon.items.map(toRecon),
    riskFlags: flags.items.map(toRiskFlag),
    queues: {
      kyc: kyc.items.map(toKyc),
      disputes: disputes.items.map(toDispute),
      reports: (reports?.data ?? []).map(toProfileReport),
      payouts: payouts.items.map(toPayout),
    },
    series: {
      volume14: {
        labels: d14.map((d) => d.slice(5)),
        values: bucketPayments(payments.items, d14, "day"),
      },
      payoutsWeekly: {
        labels: w8.map((d) => d.slice(5)),
        payouts: bucketPayouts(payouts.items, w8),
        refunds: bucketRefunds(escrows.items, w8),
      },
      sparks: {},
    },
  };
}

async function loadBadges(): Promise<OpsBadges> {
  const dash = await soft(rDashboard(), null, true);
  if (!dash) return EMPTY_BADGES;
  const m = dash.metrics;
  const [flags, reports, tickets, health] = await Promise.all([
    soft(rFlags(), { items: [] as RawRiskFlag[] }, true),
    soft(rProfileReports({ status: "OPEN" }), null, true),
    soft(rConversations("OPEN"), { items: [], total: 0, page: 1, pageSize: 0 }, true),
    dash.ledgerIntegrity ? Promise.resolve(null) : soft(rHealth(), null, true),
  ]);
  const ledgerBalanced =
    dash.ledgerIntegrity?.isBalanced ?? health?.ledger.isBalanced ?? true;
  return {
    payouts: m.pendingPayouts,
    kyc: m.pendingIdentity,
    disputes: m.openDisputes,
    reports: reports?.pagination?.total ?? (reports?.data ?? []).filter((r) => reportStatus(r.status) === "OPEN").length,
    risk: flags.total ?? flags.items.filter((f) => flagStatus(f.status) === "OPEN").length,
    recon: dash.reconSummary ? dash.reconSummary.exceptionCount : 0,
    monitoring: ledgerBalanced ? 0 : 1,
    tickets: tickets.total,
    receipts: m.pendingTopUps,
  };
}

async function loadReports(): Promise<ReportsBundle> {
  const raw = await rReportsSummary();
  const palette = ["#16a34a", "#0d9488", "#2563eb", "#d97706", "#dc2626", "#64748b"];

  if (raw.months && raw.months.length > 0) {
    const labels = raw.months.map((m) => m.label);
    return {
      financial: {
        vol: raw.financial.transactionVolumeMinor,
        walletTopUps: raw.financial.approvedWalletTopUpsMinor ?? 0,
        released: raw.financial.releasedFundsMinor,
        refunded: raw.financial.refundedFundsMinor,
        payouts: raw.financial.payoutsMinor,
        fees: raw.financial.platformFeesMinor,
        disbursementFees: raw.financial.disbursementFeesMinor ?? 0,
        wh: raw.financial.withholdingMinor,
        failPay: raw.financial.failedPaymentCount,
        failPo: raw.financial.failedPayoutCount,
      },
      marketplace: {
        clients: raw.marketplace.clientCount,
        freelancers: raw.marketplace.freelancerCount,
        totalContracts: raw.marketplace.totalContracts,
        byStatus: raw.marketplace.contractsByStatus ?? {},
        disputes: raw.marketplace.openDisputes,
        flags: raw.marketplace.openRiskFlags,
      },
      feeConfiguration: raw.feeConfiguration,
      reconSummary: raw.reconciliationSummary ? toReconSummary(raw.reconciliationSummary) : undefined,
      series: {
        volume12: {
          labels,
          values: raw.months.map((m) => m.volumeMinor),
        },
        railMonthly: {
          labels,
          telebirr: raw.months.map((m) => m.telebirrMinor),
          cbe: raw.months.map((m) => m.cbeBirrMinor),
          mpesa: raw.months.map((m) => m.mpesaMinor),
          legacy: raw.months.map((m) => m.legacyMinor ?? 0),
        },
        categoryDone: (raw.categories ?? []).map((c, i) => ({
          label: c.category.replace(/_/g, " "),
          value: c.count,
          volumeMinor: c.volumeMinor,
          color: palette[i % palette.length],
        })),
      },
    };
  }

  const [payments, contracts] = await Promise.all([
    soft(rPayments(), { items: [] as RawPayment[] }),
    soft(rContracts(), { items: [] as RawContractRow[] }),
  ]);
  const m6 = lastNMonths(6);
  const telebirr = new Array<number>(m6.length).fill(0);
  const cbe = new Array<number>(m6.length).fill(0);
  const mpesa = new Array<number>(m6.length).fill(0);
  const monthlyVol = new Array<number>(m6.length).fill(0);
  const mIdx = new Map(m6.map((k, i) => [k, i]));
  for (const p of payments.items) {
    if (p.status !== "SUCCESS") continue;
    const i = mIdx.get(p.createdAt.slice(0, 7));
    if (i === undefined) continue;
    monthlyVol[i] += p.amountMinor;
    if (p.provider === "TELEBIRR") telebirr[i] += p.amountMinor;
    else if (p.provider === "CBE_BIRR") cbe[i] += p.amountMinor;
    else if (p.provider === "M_PESA") mpesa[i] += p.amountMinor;
  }

  const byCat = new Map<string, number>();
  for (const c of contracts.items) {
    if (c.status !== "COMPLETED") continue;
    byCat.set(c.job.category, (byCat.get(c.job.category) ?? 0) + 1);
  }
  const categoryDone = [...byCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, value], i) => ({
      label: label.replace(/_/g, " "),
      value,
      color: palette[i % palette.length],
    }));

  const f = raw.financial;
  const mk = raw.marketplace;
  const labels = m6.map((m) => m.slice(2));

  return {
    financial: {
      vol: f.transactionVolumeMinor,
      walletTopUps: f.approvedWalletTopUpsMinor ?? 0,
      released: f.releasedFundsMinor,
      refunded: f.refundedFundsMinor,
      payouts: f.payoutsMinor,
      fees: f.platformFeesMinor,
      disbursementFees: f.disbursementFeesMinor ?? 0,
      wh: f.withholdingMinor,
      failPay: f.failedPaymentCount,
      failPo: f.failedPayoutCount,
    },
    marketplace: {
      clients: mk.clientCount,
      freelancers: mk.freelancerCount,
      totalContracts: mk.totalContracts,
      byStatus: mk.contractsByStatus ?? {},
      disputes: mk.openDisputes,
      flags: mk.openRiskFlags,
    },
    feeConfiguration: raw.feeConfiguration,
    series: {
      volume12: { labels, values: monthlyVol },
      railMonthly: { labels, telebirr, cbe, mpesa },
      categoryDone,
    },
  };
}

async function loadLedger(): Promise<LedgerBundle> {
  const summary = await rLedger();
  return {
    accounts: (summary.accounts ?? []).map((a) => ({
      code: a.code,
      name: a.name,
      type: a.type,
      bal: a.balanceMinor,
      c: ACCOUNT_COLOR[a.type],
    })),
    journal: [],
    integrity: {
      dr: summary.integrity?.totalDebitsMinor ?? 0,
      cr: summary.integrity?.totalCreditsMinor ?? 0,
      bal: summary.integrity?.isBalanced ?? true,
      entries: summary.integrity?.totalEntries ?? 0,
      journals: summary.journalCount ?? 0,
    },
  };
}

/* ── service ──────────────────────────────────────────────────────────── */

/** Default rejection text used when a reviewer asks for a clearer photo. */
export const KYC_CLEARER_REASON =
  "Photo is unclear, blurry, or cropped. Please re-upload a clear image.";

/** Paging + search plus the endpoint-specific filters a page exposes. */
type ListFilters = ListFetchParams & {
  status?: string;
  provider?: string;
  role?: string;
  escrowState?: string;
  recStatus?: string;
  referenceType?: string;
  flagType?: string;
  overdue?: boolean;
  reason?: string;
  severity?: string;
  reportId?: string;
  repeat?: boolean;
  escrow?: boolean;
  assignment?: string;
  sort?: string;
};

/**
 * Server-paginated list endpoints. Each returns the console row type plus the
 * backend's own totals, so `useListPage` can drive <Pager> and search runs
 * against the full dataset rather than the first page of it.
 */
export const opsListApi = {
  payments: async ({ page, limit, q, status, provider }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.adminListPayments({
      page,
      limit,
      q: q || undefined,
      status: status || undefined,
      provider: provider || undefined,
    })) as { items: RawPayment[]; total: number; page: number; pageSize: number };
    return { rows: r.items.map(toPayment), total: r.total, page: r.page, pageSize: r.pageSize };
  },

  payouts: async ({ page, limit, q, status, provider }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.adminListPayouts({
      page,
      limit,
      q: q || undefined,
      status: status || undefined,
      provider: provider || undefined,
    })) as {
      items: RawPayout[];
      total: number;
      page: number;
      pageSize: number;
      pendingPayouts?: number;
    };
    return {
      rows: r.items.map(toPayout),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: { pendingPayouts: r.pendingPayouts ?? 0 },
    };
  },

  escrows: async ({ page, limit, q, escrowState }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.adminListEscrows({
      page,
      limit,
      q: q || undefined,
      escrowState: escrowState || undefined,
    })) as {
      items: RawEscrow[];
      total: number;
      page: number;
      pageSize: number;
      escrowHeldMinor?: number;
    };
    return {
      rows: r.items.map(toEscrow),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: { escrowHeldMinor: r.escrowHeldMinor ?? 0 },
    };
  },

  reconciliation: async ({ page, limit, q, provider, recStatus }: ListFilters) => {
    const r = (await api.adminListReconciliation({
      page,
      limit,
      q: q.trim() || undefined,
      provider: provider || undefined,
      recStatus: recStatus || undefined,
    })) as {
      items: RawReconRow[];
      total: number;
      page: number;
      pageSize: number;
      summary?: RawReconSummary;
    };
    return {
      rows: r.items.map(toRecon),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: r.summary ? { summary: toReconSummary(r.summary) } : undefined,
    };
  },

  contracts: async ({ page, limit, q, status }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.adminListContracts({
      page,
      limit,
      q: q || undefined,
      status: status || undefined,
    })) as { items: RawContractRow[]; total: number; page: number; pageSize: number };
    return { rows: r.items.map(toContract), total: r.total, page: r.page, pageSize: r.pageSize };
  },

  users: async ({ page, limit, q, role }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.adminListUsers({
      page,
      limit,
      q: q || undefined,
      role: role || undefined,
    })) as { items: RawUserRow[]; total: number; page: number; pageSize: number };
    return { rows: r.items.map(toUser), total: r.total, page: r.page, pageSize: r.pageSize };
  },

  staff: async ({ page, limit }: ListFetchParams) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getStaffUsers({ page, limit })) as {
      items: RawStaffRow[];
      total: number;
      page: number;
      limit: number;
    };
    return {
      rows: r.items.map(
        (x): StaffMember => ({
          id: x.id,
          email: x.email,
          ucid: x.ucid,
          userRole: x.role,
          staffRole: x.staffRole,
          suspended: x.isSuspended,
        }),
      ),
      total: r.total,
      page: r.page,
      pageSize: r.limit,
    };
  },

  riskFlags: async ({ page, limit, q, flagType, status, overdue }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getTmsQueue({
      page,
      pageSize: limit,
      search: q || undefined,
      flagType: flagType || undefined,
      // An empty status filter means every status, not the backend's
      // PENDING_REVIEW default (which stays in place for other callers).
      status: status || "ALL",
      overdue: overdue || undefined,
    })) as {
      items: RawRiskFlag[];
      total: number;
      page: number;
      pageSize: number;
      stats?: RiskQueueStats;
    };
    return {
      rows: r.items.map(toRiskFlag),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: { stats: r.stats ?? null },
    };
  },

  kycQueue: async ({ page, limit, q, status }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getKycReviewQueue({
      page,
      pageSize: limit,
      search: q || undefined,
      status: status || undefined,
    })) as unknown as {
      items: RawKycItem[];
      total: number;
      page: number;
      limit: number;
      counts?: { pending: number; underReview: number; actionable?: number };
    };
    return {
      rows: r.items.map(toKyc),
      total: r.total,
      page: r.page,
      pageSize: r.limit,
      extra: {
        pending: r.counts?.pending ?? 0,
        underReview: r.counts?.underReview ?? r.total,
        actionable: r.counts?.actionable ?? r.total,
      },
    };
  },

  disputes: async ({ page, limit, q, status }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getDisputeQueue({ page, pageSize: limit, search: q || undefined, status: status || undefined })) as unknown as {
      items: RawDisputeItem[];
      total: number;
      page: number;
      pageSize: number;
      partialSplitEnabled?: boolean;
    };
    return {
      rows: r.items.map(toDispute),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: { partialSplitEnabled: Boolean(r.partialSplitEnabled) },
    };
  },

  auditLogs: async ({ page, limit, q }: ListFetchParams) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = await api.getAuditLogs({ page, limit, q: q.trim() || undefined });
    return { rows: r.items, total: r.total, page: r.page, pageSize: r.limit };
  },

  /** Receives wallet top-ups awaiting receipt verification. */
  topUps: async ({ page, limit, q, status }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getTopUpReviewQueue({
      page,
      pageSize: limit,
      search: q || undefined,
      status: status === undefined ? "PENDING" : status === "" ? "ALL" : status,
    })) as RawTopUpPage;
    return { rows: r.items, total: r.total, page: r.page, pageSize: r.pageSize };
  },

  /** Staff support queue. */
  conversations: async ({ page, limit, q, status, assignment, sort }: ListFilters) => {
    // Errors are NOT swallowed: the page renders an ErrorBox from the
    // rejection, so a missing or shadowed route shows up as a failure
    // instead of looking exactly like "there is no data" — which is how
    // the top-up queue 404 went unnoticed.
    const r = (await api.getStaffConversations({
      page,
      pageSize: limit,
      search: q || undefined,
      status: status || "ALL",
      assignment: assignment ? assignment.toLowerCase() : undefined,
      sort: sort || "newest",
    })) as RawConversationPage;
    return {
      rows: r.items,
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
      extra: { stats: r.stats ?? null },
    };
  },

  gigs: async ({ page, limit, q, status }: ListFilters) => {
    const r = (await api.adminListGigs({
      page,
      limit,
      q: q || undefined,
      status: status || undefined,
    })) as { items: RawGigModeration[]; total: number; page: number; pageSize: number };
    return { rows: r.items, total: r.total, page: r.page, pageSize: r.pageSize };
  },

  /** Profile moderation reports with server-side search, status, reason, severity and preset filters. */
  profileReports: async ({
    page,
    limit,
    q,
    status,
    reason,
    severity,
    reportId,
    repeat,
    escrow,
  }: ListFilters) => {
    const r = (await api.getProfileReports({
      page,
      limit,
      status: status || "ALL",
      reason: reason || undefined,
      severity: severity || undefined,
      search: q || undefined,
      reportId: reportId || undefined,
      repeat: repeat || undefined,
      escrow: escrow || undefined,
    })) as RawProfileReportPage;
    return {
      rows: (r.data ?? []).map(toProfileReport),
      total: r.pagination?.total ?? 0,
      page: r.pagination?.page ?? 1,
      pageSize: r.pagination?.limit ?? limit,
      extra: {
        stats: (r.stats ?? null) as ProfileReportQueueStats | null,
      },
    };
  },

  ledgerJournals: async ({ page, limit, q, referenceType }: ListFilters) => {
    const r = (await api.adminLedgerJournals({
      page,
      limit,
      q: q || undefined,
      referenceType: referenceType || "ALL",
    })) as { items: RawJournal[]; total: number; page: number; pageSize: number };
    return {
      rows: r.items.map((j) => ({
        id: j.id,
        desc: j.description,
        ref: j.referenceType,
        refId: j.referenceId,
        idempotencyKey: j.idempotencyKey ?? null,
        dr: j.totalDebitsMinor,
        cr: j.totalCreditsMinor,
        posted: j.postedAt,
        entries: (j.entries ?? []).map((e) => ({
          code: e.account.code,
          name: e.account.name,
          type: e.account.type,
          dr: e.debitMinor,
          cr: e.creditMinor,
        })),
      })),
      total: r.total,
      page: r.page,
      pageSize: r.pageSize,
    };
  },
};

export const opsApi = {
  overview: () => loadOverview(),
  badges: () => loadBadges(),
  activity: async () => {
    const dash = await soft(rDashboard(), null);
    return dash ? (dash.recentActivity ?? []).map(toActivity) : [];
  },
  health: async () => toHealth(await rHealth()),

  contracts: async () => {
    const r = await soft(rContracts(), null);
    return r ? r.items.map(toContract) : [];
  },
  contractDetail: (id: string) => api.adminGetContract(id) as Promise<RawContractDetail>,
  payments: async () => {
    const r = await soft(rPayments(), null);
    return r ? r.items.map(toPayment) : [];
  },

  payouts: async () => {
    const r = await soft(rPayouts(), null);
    return r ? r.items.map(toPayout) : [];
  },
  settlePayout: (
    id: string,
    body: {
      outcome: "CONFIRMED" | "FAILED";
      ref?: string;
      reason?: string;
    },
  ) =>
    api.adminSettlePayout(id, {
      decision: body.outcome,
      providerPayoutId: body.ref,
      failureReason: body.reason,
    }),
  releaseEscrow: (id: string, reason: string) => api.adminReleaseEscrow(id, reason),
  holdEscrow: (id: string, reason: string) => api.adminHoldEscrow(id, reason),
  unholdEscrow: (id: string, reason: string) => api.adminUnholdEscrow(id, reason),

  escrows: async () => {
    const r = await soft(rEscrows(), null);
    return r ? r.items.map(toEscrow) : [];
  },
  reconciliation: async () => {
    const r = await soft(rRecon(), null);
    return r ? r.items.map(toRecon) : [];
  },

  ledger: () => loadLedger(),

  users: async () => {
    const r = await soft(rUsers(), null);
    return r ? r.items.map(toUser) : [];
  },
  userDetail: (id: string) => api.adminGetUser(id) as Promise<RawUserSummary>,

  staff: async () => {
    const r = await soft(rStaff(), null);
    return r
      ? r.items.map(
          (x): StaffMember => ({
            id: x.id,
            email: x.email,
            ucid: x.ucid,
            userRole: x.role,
            staffRole: x.staffRole,
            suspended: x.isSuspended,
          }),
        )
      : [];
  },
  /** `null` demotes the account back to a regular user. */
  setStaffRole: (id: string, role: StaffRole | null) => api.setStaffRole(id, role),
  setStaffStatus: (id: string, suspended: boolean, reason?: string) => api.setStaffStatus(id, suspended, reason),

  reports: () => loadReports(),

  /** Staff-only funnel and retention metrics. */
  retentionMetrics: async (): Promise<RetentionMetrics> => {
    const r = await rRetentionMetrics();
    return {
      asOf: r.asOf,
      thresholds: r.thresholds,
      coverage: r.coverage,
      journeys: r.journeys ?? [],
      cohorts: r.cohorts ?? [],
      suppressedCohorts: r.suppressedCohorts ?? 0,
      notes: r.notes ?? [],
    };
  },

  riskFlags: async () => {
    const r = await soft(rFlags(), null);
    return r ? r.items.map(toRiskFlag) : [];
  },

  kycQueue: async () => {
    const r = await soft(rKyc(), null);
    return r ? r.items.map(toKyc) : [];
  },
  kycHistory: (userId: string) => api.getKycReviewHistory(userId),
  kycDocumentUrl: (documentId: string) => api.getKycDocumentUrl(documentId),
  kycDocumentBlob: (documentId: string) => api.getKycDocumentBlob(documentId),
  kycDecide: (
    userId: string,
    decision: KycDecision,
    reason?: string,
    corrections?: {
      verifiedFullName?: string;
      verifiedDocumentNumber?: string;
    },
  ) =>
    api.reviewKyc(
      userId,
      decision === "VERIFIED" ? "VERIFIED" : "REJECTED",
      decision === "VERIFIED" ? undefined : reason ?? KYC_CLEARER_REASON,
      decision === "VERIFIED" ? corrections : undefined,
    ),

  disputes: async () => {
    const r = await soft(rDisputes(), null);
    return r ? r.items.map(toDispute) : [];
  },
  splitPreview: (
    id: string,
    body: {
      outcome: DisputeOutcome;
      freelancerSharePct?: number;
      freelancerShareMinor?: number;
    },
  ) => api.previewDisputeSplit(id, body),
  resolveDispute: (
    id: string,
    body: {
      outcome: DisputeOutcome;
      splitPct?: number;
      freelancerShareMinor?: number;
      recommendation: string;
    },
  ) =>
    api.resolveDispute(id, {
      outcome: body.outcome,
      recommendation: body.recommendation,
      ...(body.outcome === "PARTIAL_SPLIT"
        ? body.splitPct !== undefined
          ? { freelancerSharePct: body.splitPct }
          : { freelancerShareMinor: body.freelancerShareMinor }
        : {}),
    }),

  profileReports: async () => (await rProfileReports()).data.map(toProfileReport),
  /** Loads one report by id for deep-linked case views (not just the current page). */
  profileReport: async (reportId: string): Promise<ProfileReport | null> => {
    const r = (await api.getProfileReports({ reportId, limit: 1 })) as RawProfileReportPage;
    return r.data[0] ? toProfileReport(r.data[0]) : null;
  },
  resolveProfileReport: (id: string, action: ReportResolution, notes: string) =>
    api.resolveProfileReport(id, action, notes),

  /* ── surfaces carried over from the dashboard this console replaces ── */
  auditLogs: () => rAudit(),
  permissionMatrix: () => rMatrix(),

  /* ── compliance actions (tms) ── */
  riskFlag: async (flagId: string): Promise<RiskFlag | null> => {
    const r = (await api.getTmsQueue({ flagId, pageSize: 1 })) as {
      items: RawRiskFlag[];
    };
    return r.items[0] ? toRiskFlag(r.items[0]) : null;
  },
  tmsUser: async (userId: string) => {
    const r = (await api.getTmsQueue({ pageSize: 1, search: userId })) as {
      items: RawRiskFlag[];
    };
    return r.items[0] ?? null;
  },
  tmsActivity: () => api.getTmsActivity(),
  fileStr: (flagId: string, notes: string, ref: string, suspendAccount = false) =>
    api.fileStr(flagId, notes, ref, suspendAccount),
  dismissFlag: (flagId: string, notes: string) => api.dismissFlag(flagId, notes),
  // A late provider payment is not a generic flag dismissal: crediting it posts
  // a wallet ledger entry, so it goes through the wallet module's own route.
  creditLateProviderPayment: (topUpId: string, note: string) =>
    api.creditLateProviderPayment(topUpId, note),
  dismissLateProviderPayment: (topUpId: string, note: string) =>
    api.dismissLateProviderPayment(topUpId, note),
  liftHold: (userId: string, reason?: string) => api.liftTmsHold(userId, reason),

  /* ── user moderation actions (admin) ── */
  suspendUser: (userId: string, reason: string) => api.adminSuspendUser(userId, reason),
  unsuspendUser: (userId: string) => api.adminUnsuspendUser(userId),
  messageUser: (userId: string, message: string, subject?: string) =>
    api.adminMessageUser(userId, message, subject),
  deleteUser: (userId: string, reason: string) => api.adminDeleteUser(userId, reason),
  forceKycRereview: (userId: string) => api.adminForceKycRereview(userId),

  /* ── dispute workflow ── */
  claimDispute: (id: string) => api.claimDispute(id),
  escalateDispute: (id: string) => api.escalateDispute(id),
  escalateToArbitration: (id: string) => api.escalateDisputeToArbitration(id),
  submitDisputeEvidence: (id: string, statement: string, isInternal?: boolean) =>
    api.submitDisputeEvidence(id, statement, isInternal),
  awardDispute: (
    id: string,
    input: {
      awardReferenceNumber: string;
      outcome: DisputeOutcome;
      recommendation: string;
      split?: number;
    },
  ) =>
    api.awardDispute(id, {
      awardReferenceNumber: input.awardReferenceNumber,
      outcome: input.outcome,
      recommendation: input.recommendation,
      freelancerShareMinor: input.split,
    }),

  reviewTopUp: (id: string, decision: "APPROVED" | "REJECTED", reason?: string) =>
    api.reviewTopUp(id, decision, reason),
  flagTopUp: (id: string, reason: string) => api.flagTopUpSuspicious(id, reason),
  topUpReceiptUrl: (id: string) => api.getTopUpReceiptUrl(id),
  topUpQueue: (status = "PENDING") => rTopUps(status).then((r) => r.items),

  conversations: (status: "OPEN" | "ALL") => rConversations(status),
  conversation: async (id: string) => {
    const r = (await api.getStaffConversations({
      conversationId: id,
      page: 1,
      pageSize: 1,
    })) as unknown as RawConversationPage;
    return r.items[0] ?? null;
  },
  moderateGig: (id: string, status: "ACTIVE" | "REJECTED" | "PAUSED" | "ARCHIVED", reason?: string) =>
    api.adminModerateGig(id, status, reason),
  chatMessages: (id: string) => api.getChatMessages(id) as Promise<RawChatMessage[]>,
  sendChatMessage: (id: string, body: string, attachmentUrl?: string) =>
    api.sendChatMessage(id, body, attachmentUrl),
  sendInternalChatMessage: (id: string, body: string, attachmentUrl?: string) =>
    api.sendChatMessage(id, body, attachmentUrl, true),
  uploadChatAttachment: (file: File) => api.uploadChatAttachment(file),
  setConversationStatus: (id: string, status: "OPEN" | "CLOSED") =>
    api.setConversationStatus(id, status),
  claimConversation: (id: string) => api.claimConversation(id),

  /* ── case workspaces: talk to the member before deciding a flag ── */
  userSupportThread: async (userId: string) => {
    const thread = await api.getStaffUserSupportThread(userId);
    // Staff thread payloads always include the sender's email; the shared
    // ChatMessage type marks it optional because member-to-member threads
    // deliberately omit it. The case panel renders staff/support messages.
    return { ...thread, messages: thread.messages as unknown as RawChatMessage[] };
  },
  messageMember: (input: {
    userId: string;
    subject: string;
    body: string;
    flagId?: string;
  }) => api.messageMemberAsStaff(input),
  refreshFeaturedCarousel: () => api.refreshFeaturedCarousel(),
  pinFeaturedUser: (userId: string, category: string, notes?: string) => api.pinFeaturedUser(userId, category, notes),
  botHealth: () => api.getBotHealth(),
  botInfo: () => api.getBotInfo(),
  deleteBotWebhook: () => api.deleteBotWebhook(),
  startBotPolling: () => api.startBotPolling(),
  stopBot: () => api.stopBot(),

  /* Broadcasts. Wire payloads are normalized in one place so an older API
     cannot accidentally make an SMS leg look available or count as ready. */
  broadcastAudiences: async () => {
    const raw = asRecord(await api.listBroadcastAudiences());
    if (!Array.isArray(raw.audiences)) {
      throw new Error("Broadcast audience response was invalid.");
    }
    return {
      audiences: raw.audiences.map((item) =>
        toBroadcastAudienceOption(item as RawBroadcastAudienceOption),
      ),
    };
  },
  broadcastChannels: async () =>
    toBroadcastChannels((await api.listBroadcastChannels()) as RawBroadcastChannels),
  broadcastPresets: async () => {
    const raw = asRecord(await api.listBroadcastPresets());
    if (!Array.isArray(raw.presets)) {
      throw new Error("Broadcast template response was invalid.");
    }
    return {
      presets: raw.presets.map((item) => toBroadcastPreset(item as RawBroadcastPreset)),
    } satisfies BroadcastPresetsResponse;
  },
  broadcasts: async (params?: { page?: number; limit?: number; status?: string; q?: string }) =>
    toBroadcastList((await api.listBroadcasts(params)) as RawBroadcastList),
  broadcast: async (id: string) =>
    toBroadcastDetail((await api.getBroadcast(id)) as RawBroadcastDetail),
  createBroadcast: async (input: TelegramBroadcastInput) =>
    toBroadcastDetail((await api.createBroadcast(input)) as RawBroadcastDetail),
  updateBroadcast: async (id: string, input: TelegramBroadcastInput) =>
    toBroadcastDetail((await api.updateBroadcast(id, input)) as RawBroadcastDetail),
  deleteBroadcast: (id: string) => api.deleteBroadcast(id),
  duplicateBroadcast: async (id: string) =>
    toBroadcastDetail((await api.duplicateBroadcast(id)) as RawBroadcastDetail),
  testBroadcast: async (id: string) => {
    const raw = asRecord(await api.testBroadcast(id));
    if (
      !("sent" in raw) &&
      !("telegramSent" in raw) &&
      !("emailSent" in raw) &&
      !("smsSent" in raw)
    ) {
      throw new Error("Broadcast test response was invalid.");
    }
    return {
      sent: raw.sent === true,
      telegramSent: raw.telegramSent === true,
      emailSent: raw.emailSent === true,
      // Missing means the older API did not run an SMS leg; it does not mean SMS
      // was attempted successfully.
      smsSent: raw.smsSent === true,
      warnings: Array.isArray(raw.warnings)
        ? raw.warnings.filter((item): item is string => typeof item === "string")
        : [],
    };
  },
  sendBroadcast: async (id: string) =>
    toBroadcastDetail((await api.sendBroadcast(id)) as RawBroadcastDetail),
  cancelBroadcast: async (id: string) =>
    toBroadcastDetail((await api.cancelBroadcast(id)) as RawBroadcastDetail),
  withholdingReports: (params?: { page?: number; limit?: number }) => api.getWithholdingReports(params),
  fileWithholdingReport: (id: string, ref: string) => api.fileWithholdingReport(id, ref),
};

/* ── tiny data hook ───────────────────────────────────────────────────── */
export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

interface InternalState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useApi<T>(fetcher: (s: AbortSignal) => Promise<T>): ApiState<T> {
  const [state, setState] = useState<InternalState<T>>({
    data: null,
    error: null,
    loading: true,
  });

  /* `fetcher` is a fresh closure on every render, so it is kept in a ref and
     synced in an effect rather than used as an effect dependency — otherwise
     every render would retrigger the request. */
  const fnRef = useRef(fetcher);
  useEffect(() => {
    fnRef.current = fetcher;
  }, [fetcher]);

  const ctrlRef = useRef<AbortController | null>(null);

  /** Issues the request; only ever calls setState asynchronously. */
  const run = useCallback((ctrl: AbortController) => {
    fnRef.current(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setState({ data, error: null, loading: false });
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setState((prev) => ({
            ...prev,
            error: e instanceof Error ? e.message : String(e),
            loading: false,
          }));
        }
      });
  }, []);

  const reload = useCallback(() => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    run(ctrl);
  }, [run]);

  useEffect(() => {
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    run(ctrl);
    return () => ctrl.abort();
  }, [run]);

  return { ...state, reload };
}

/* ── formatting helpers (minor units → ETB) ──────────────────────────── */
export const fmt = (v: number) => `ETB ${(v / 100).toLocaleString()}`;
export const fmt2 = (v: number) => `ETB ${(v / 100).toFixed(2)}`;
export const fmtE = (v: number) => {
  const e = v / 100;
  return e >= 1e6
    ? `${(e / 1e6).toFixed(1)}M`
    : e >= 1e3
      ? `${(e / 1e3).toFixed(0)}K`
      : e.toFixed(0);
};
export const dt = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const dts = (s: string) =>
  new Date(s).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
