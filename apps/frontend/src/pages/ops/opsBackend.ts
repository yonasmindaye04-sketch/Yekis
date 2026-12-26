/* ────────────────────────────────────────────────────────────────────────
   opsBackend.ts — wire types for the EXISTING NestJS admin/staff endpoints
   that the Operations Console reads from.

   The console's own domain model (opsTypes.ts) is deliberately compact
   (short keys, pre-formatted) to keep table payloads small. This file
   describes the real backend shapes verbatim; opsApi.ts is the only place
   that translates between the two.

   Endpoints (all under /api/v1, Bearer auth via api client):
     GET    admin/dashboard/summary
     GET    admin/monitoring/health
     GET    admin/reports/summary
     GET    admin/ledger · admin/ledger/journals
     GET    admin/reconciliation · admin/payments · admin/escrows
     GET    admin/payouts        · POST admin/payouts/:id/settle
     GET    admin/contracts      · GET admin/contracts/:id
     GET    admin/users          · GET admin/users/:id
     GET    admin/staff          · POST admin/staff/:id/role
     GET    admin/audit-logs     · GET admin/permissions/matrix
     GET    kyc/review-queue     · POST kyc/:userId/review
     GET    tms/queue
     GET    disputes/staff/queue · POST disputes/:id/resolve
     GET    staff/reports        · PATCH staff/reports/:id
     GET    wallet/topups/queue
     GET    chat/admin/conversations
   ──────────────────────────────────────────────────────────────────────── */

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type PageLimit<T> = { items: T[]; total: number; page: number; limit: number };

export type PrismaUserRole = "CLIENT" | "FREELANCER" | "BOTH";
export type PrismaStaffRole =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "OPERATIONS_ADMIN"
  | "FINANCE_ADMIN"
  | "DISPUTE_MEDIATOR"
  | "COMPLIANCE_ADMIN"
  | "COMPLIANCE_OFFICER"
  | "SUPPORT";
export type PrismaKycTier = "TIER_1" | "TIER_2" | "TIER_3";
export type PrismaKycStatus = "PENDING" | "UNDER_REVIEW" | "VERIFIED" | "REJECTED";
export type PrismaProvider = "TELEBIRR" | "CBE_BIRR" | "M_PESA";
export type PrismaContractStatus =
  | "ACTIVE"
  | "COMPLETED"
  | "TERMINATED"
  | "CANCELLED";
export type PrismaEscrowState =
  | "PAYMENT_PENDING"
  | "ESCROW_HELD"
  | "WORK_IN_PROGRESS"
  | "SUBMITTED_FOR_REVIEW"
  | "ACCEPTED"
  | "RELEASED"
  | "DISPUTED"
  | "REFUNDED"
  | "PARTIAL_REFUND";
export type PrismaPayoutStatus =
  | "PENDING"
  | "PROCESSING"
  | "CONFIRMED"
  | "FAILED"
  | "REVERSED";
export type PrismaDisputeStage =
  | "NONE"
  | "STAGE_1_NEGOTIATION"
  | "STAGE_2_EVIDENCE"
  | "STAGE_3_MEDIATION"
  | "STAGE_4_ARBITRATION"
  | "RESOLVED";
export type PrismaResolutionOutcome =
  | "RELEASE_TO_FREELANCER"
  | "REFUND_TO_CLIENT"
  | "PARTIAL_SPLIT";
export type PrismaLedgerAccountType =
  | "ASSET"
  | "LIABILITY"
  | "EQUITY"
  | "REVENUE"
  | "EXPENSE";
export type PrismaReportStatus =
  | "PENDING"
  | "UNDER_REVIEW"
  | "RESOLVED_NO_ACTION"
  | "RESOLVED_PROFILE_HIDDEN"
  | "RESOLVED_PROFILE_BANNED";

/* ── dashboard/summary ── */
export interface RawMetrics {
  totalUsers: number;
  activeContracts: number;
  fundsInEscrowMinor: number;
  pendingPayouts: number;
  openDisputes: number;
  pendingIdentity: number;
  openSupportTickets: number;
  pendingPayments: number;
  pendingTopUps: number;
  reconExceptions?: number;
}
export interface RawActivityEvent {
  id: string;
  eventType: string;
  action: string | null;
  entityType: string;
  entityId: string;
  createdAt: string;
  actorRole: string | null;
  amountMinor: number | null;
}
export interface RawFeeConfiguration {
  freelancerFeeRate: number;
  clientFeeRate: number;
  providerFeeRate: number;
  withholdingEnabled: boolean;
  partialSplitEnabled?: boolean;
}
export type RawReconReason = "PAID_NOT_HELD" | "AMOUNT_VARIANCE" | "PENDING_OVERDUE";
export interface RawReconSummary {
  totalCount: number;
  matchedCount: number;
  mismatchCount: number;
  pendingCount: number;
  failedCount: number;
  exceptionCount: number;
  totalAbsoluteVarianceMinor: number;
  exceptions: RawReconRow[];
  staleThresholdHours: number;
  computedAt: string;
}
export interface RawDashboardSummary {
  metrics: RawMetrics;
  restricted?: {
    contracts?: boolean;
    escrow?: boolean;
    payouts?: boolean;
    disputes?: boolean;
    kyc?: boolean;
    support?: boolean;
    payments?: boolean;
    topUps?: boolean;
    audit?: boolean;
    reconciliation?: boolean;
    ledgerIntegrity?: boolean;
  };
  ledgerIntegrity?: {
    debitsMinor: number;
    creditsMinor: number;
    discrepancyMinor: number;
    isBalanced: boolean;
  } | null;
  reconSummary?: RawReconSummary | null;
  feeConfiguration?: RawFeeConfiguration;
  recentActivity: RawActivityEvent[];
}

/* ── monitoring/health ── */
export interface RawHealthCheck {
  ok: boolean;
  detail?: string;
}
export interface RawSystemHealth {
  checks: Record<string, RawHealthCheck>;
  ledger: { debitsMinor: number; creditsMinor: number; isBalanced: boolean };
  checkedAt: string;
}

/* ── reports/summary ── */
export interface RawReportMonthPoint {
  month: string;
  label: string;
  volumeMinor: number;
  payoutMinor: number;
  refundMinor: number;
  feeMinor: number;
  telebirrMinor: number;
  cbeBirrMinor: number;
  mpesaMinor: number;
  legacyMinor?: number;
}
export interface RawReportRailSummary {
  provider: PrismaProvider | "LEGACY";
  label?: string;
  volumeMinor: number;
  payoutMinor: number;
  count: number;
  failedCount: number;
}
export interface RawReportCategorySummary {
  category: string;
  count: number;
  volumeMinor: number;
}
export interface RawReportsSummary {
  financial: {
    transactionVolumeMinor: number;
    approvedWalletTopUpsMinor?: number;
    releasedFundsMinor: number;
    refundedFundsMinor: number;
    payoutsMinor: number;
    platformFeesMinor: number;
    disbursementFeesMinor?: number;
    withholdingMinor: number;
    ledgerReconciliation?: {
      gl4000Minor: number;
      gl4010Minor: number;
      gl2050Minor: number;
      platformFeeCreditFeeMinor: number;
      poaFeeMinor: number;
      platformFeeCreditWhtMinor: number;
      poaWithholdingMinor: number;
      feesAligned: boolean;
      whtAligned: boolean;
    };
    failedPaymentCount: number;
    failedPayoutCount: number;
  };
  marketplace: {
    clientCount: number;
    freelancerCount: number;
    totalContracts: number;
    contractsByStatus: Record<string, number>;
    openDisputes: number;
    openRiskFlags: number;
  };
  feeConfiguration?: RawFeeConfiguration;
  months?: RawReportMonthPoint[];
  rails?: RawReportRailSummary[];
  categories?: RawReportCategorySummary[];
  reconciliationSummary?: RawReconSummary;
  generatedAt: string;
}

/* ── ledger ── */
export interface RawLedgerAccount {
  id: string;
  code: string;
  name: string;
  type: PrismaLedgerAccountType;
  currency: string;
  balanceMinor: number;
}
export interface RawLedgerSummary {
  accounts: RawLedgerAccount[];
  journalCount: number;
  integrity: {
    isBalanced: boolean;
    totalEntries: number;
    totalDebitsMinor: number;
    totalCreditsMinor: number;
    discrepancyMinor: number;
  };
}
export interface RawJournalEntryLine {
  id: string;
  debitMinor: number;
  creditMinor: number;
  account: {
    code: string;
    name: string;
    type: PrismaLedgerAccountType;
  };
}
export interface RawJournal {
  id: string;
  description: string;
  referenceType: string;
  referenceId: string | null;
  idempotencyKey?: string | null;
  postedAt: string;
  totalDebitsMinor: number;
  totalCreditsMinor: number;
  entries?: RawJournalEntryLine[];
}

/* ── payments / escrows / payouts / reconciliation ── */
export interface RawParty {
  id: string;
  email: string;
  displayName: string | null;
  cachedKycTier?: PrismaKycTier | null;
  cachedKycStatus?: PrismaKycStatus | null;
}
export interface RawPayment {
  id: string;
  provider: PrismaProvider;
  providerTransactionId: string;
  amountMinor: number;
  status: string;
  rawWebhookPayload?: unknown;
  createdAt: string;
  milestone: {
    id: string;
    title: string;
    contract: {
      id: string;
      client: RawParty;
      freelancer: RawParty;
      job: { title: string };
    };
  } | null;
}
export interface RawEscrow {
  id: string;
  title: string;
  amountMinor: number;
  escrowState: PrismaEscrowState;
  deliverableUrl?: string | null;
  createdAt: string;
  contract: {
    id: string;
    job: { title: string };
    client: RawParty;
    freelancer: RawParty;
  };
  paymentTransactions: Array<{
    provider: PrismaProvider;
    providerTransactionId: string;
    status: string;
  }>;
  escrowHolds: Array<{ id: string; reason: string; createdAt: string }>;
  /** When the money actually landed (provider SUCCESS, else ESCROW_FUND
      journal). null for a milestone still awaiting funds. */
  fundedAt?: string | null;
}
export interface RawPayout {
  id: string;
  amountMinor: number;
  feeMinor: number;
  netAmountMinor: number;
  provider: PrismaProvider;
  providerPayoutId: string | null;
  payoutAccountIdentifier: string;
  status: PrismaPayoutStatus;
  errorMessage: string | null;
  createdAt: string;
  user: RawParty;
}
export interface RawReconRow {
  id: string;
  provider: PrismaProvider;
  providerTransactionId: string;
  amountMinor: number;
  expectedPaymentMinor?: number | null;
  status: string;
  createdAt: string;
  reconciliationStatus: "PENDING" | "FAILED" | "MATCHED" | "MISMATCH";
  differenceMinor: number | null;
  reasons?: RawReconReason[];
  isException?: boolean;
  milestone: { escrowState: PrismaEscrowState; amountMinor?: number } | null;
}

/* ── contracts ── */
export interface RawContractRow {
  id: string;
  status: PrismaContractStatus;
  createdAt: string;
  client: RawParty & { role: PrismaUserRole };
  freelancer: RawParty & { role: PrismaUserRole };
  job: { id: string; title: string; category: string };
  _count: { milestones: number };
}
export interface RawContractDetail {
  contract: {
    id: string;
    status: PrismaContractStatus;
    createdAt: string;
    jobTitle: string;
    jobCategory: string;
  };
  parties: { client: RawParty; freelancer: RawParty };
  milestones: Array<{
    id: string;
    title: string;
    amountMinor: number;
    escrowState: PrismaEscrowState;
  }>;
  payments: Array<{
    provider: PrismaProvider;
    providerTransactionId?: string;
    amountMinor: number;
    status: string;
    createdAt: string;
    milestone?: { title?: string };
  }>;
  disputes: Array<{ id: string; stage: PrismaDisputeStage; category: string }>;
  totals: { escrowHeldMinor: number; milestoneCount: number };
  feeConfiguration?: RawFeeConfiguration;
}

/* ── users / staff ── */
export interface RawUserRow {
  id: string;
  ucid: string;
  email: string;
  phone: string;
  firstName?: string | null;
  lastName?: string | null;
  displayName: string | null;
  role: PrismaUserRole;
  staffRole: PrismaStaffRole | null;
  isSuspended: boolean;
  /** True after the compliant erasure workflow has closed the account. */
  isErased?: boolean;
  cachedKycTier: PrismaKycTier | null;
  cachedKycStatus: PrismaKycStatus | null;
  createdAt: string;
}
export interface RawUserSummary {
  user: {
    id: string;
    ucid?: string;
    email: string;
    phone: string;
    firstName?: string | null;
    lastName?: string | null;
    displayName: string | null;
    role?: PrismaUserRole;
    staffRole?: PrismaStaffRole | null;
    isSuspended?: boolean;
    isErased?: boolean;
    cachedKycTier: PrismaKycTier | null;
    cachedKycStatus: PrismaKycStatus | null;
    createdAt?: string;
    createdAtIso?: string;
    profileCompleteness: number;
  };
  kyc?: {
    tier: PrismaKycTier;
    status: PrismaKycStatus;
    nextReviewDueAt: string | null;
  } | null;
  walletBalance: number;
  activity: {
    jobsPosted: number;
    proposalsSubmitted: number;
    contractsAsClient: number;
    contractsAsFreelancer: number;
    gigsOwned: number;
    gigOrders: number;
  };
  recentConversations: Array<{ id: string; subject: string; status: string; updatedAt: string }>;
  recentAudit: Array<{
    id: string;
    eventType: string;
    entityType: string;
    entityId: string;
    createdAt: string;
    actorRole: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
}
export interface RawStaffRow {
  id: string;
  ucid: string;
  email: string;
  displayName: string | null;
  role: PrismaUserRole;
  staffRole: PrismaStaffRole | null;
  isSuspended: boolean;
}

/* ── KYC ── */
export interface RawKycDocument {
  id: string;
  documentType: string;
  uploadedAt: string;
}
export interface RawKycItem {
  id: string;
  userId: string;
  tier: PrismaKycTier;
  status: PrismaKycStatus;
  fullName: string | null;
  documentNumber: string | null;
  tin: string | null;
  businessRegNumber: string | null;
  isPepMatch: boolean;
  faydaVerificationAttempted: boolean;
  faydaVerificationSucceeded: boolean;
  rejectionReason: string | null;
  submittedDateOfBirth?: string | null;
  updatedAt: string;
  user: {
    id: string;
    email: string;
    phone?: string | null;
    ucid: string;
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
  };
  documents: RawKycDocument[];
}
export interface RawKycHistory {
  id: string;
  decision: PrismaKycStatus;
  tierAtDecision: PrismaKycTier;
  reason: string | null;
  createdAt: string;
}

/* ── disputes ── */
export interface RawDisputeItem {
  id: string;
  milestoneId?: string | null;
  category: string;
  stage: PrismaDisputeStage;
  description: string;
  negotiationDeadlineAt: string | null;
  mediationDeadlineAt: string | null;
  createdAt: string;
  disputedAmountMinor?: number;
  disputedMilestone?: {
    id: string;
    title: string;
    amountMinor: number;
    escrowState: PrismaEscrowState;
    deliverableUrl: string | null;
  } | null;
  /**
   * SLA state, computed server-side (see modules/sla/sla.service.ts). The
   * Roadmap's "disputes within 3 business days" is the FIRST RESPONSE clock
   * here; the mediation deadline is a separate, later stage deadline.
   */
  sla?: {
    firstResponse: SlaClock;
    resolution: SlaClock;
    breached: boolean;
  };
  evidence: Array<{
    id: string;
    submittedByUserId: string;
    submittedByRole?: string;
    isInternal?: boolean;
    statement: string;
    createdAt: string;
  }>;
  contract: {
    id: string;
    job: { title: string };
    client: { id: string; email: string };
    freelancer: { id: string; email: string };
    milestones: Array<{
      id: string;
      title: string;
      amountMinor: number;
      escrowState?: PrismaEscrowState;
      deliverableUrl: string | null;
    }>;
  } | null;
}

/* ── TMS risk flags ── */
export interface RawRiskFlag {
  id: string;
  type: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  reviewNotes: string | null;
  strReferenceNumber: string | null;
  strDeadlineAt?: string | null;
  strFiledAt?: string | null;
  details: Record<string, unknown>;
  user: {
    id: string;
    email: string;
    phone: string;
    ucid: string;
    isComplianceHeld?: boolean;
    kyc: { tier: PrismaKycTier; status: PrismaKycStatus } | null;
    wallet: { balanceMinor: number } | null;
    transactionFlags: Array<{
      id: string;
      type: string;
      status: string;
      createdAt: string;
      strFiledAt: string | null;
    }>;
  };
}

/* ── staff profile reports ── */
export interface RawProfileReport {
  id: string;
  reason: string;
  details: string | null;
  status: PrismaReportStatus;
  staffNotes: string | null;
  createdAt: string;
  reportedUser: {
    id: string;
    ucid: string;
    displayName: string | null;
    email?: string;
    role?: PrismaUserRole;
    kycTier?: PrismaKycTier;
    kycStatus?: PrismaKycStatus;
  };
  reporter?: {
    id: string;
    ucid: string;
    displayName: string | null;
    email?: string;
    role?: PrismaUserRole;
  };
  severity?: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  sourceContext?: string;
  flaggedExcerpt?: string;
  priorReportsCount?: number;
  priorWarningsCount?: number;
  activeContractsCount?: number;
  escrowExposureMinor?: number;
  checks?: {
    regexFlagged: boolean;
    repeatOffender: boolean;
    escrowAtRisk: boolean;
    faydaVerified: boolean;
  };
  evidence?: Array<{
    id: string;
    t: string;
    k: "id-front" | "id-back" | "tin" | "license" | "selfie";
  }>;
  history?: Array<{
    d: string;
    by: string;
    at: string;
    reason?: string;
  }>;
}
export interface RawProfileReportStats {
  awaitingModeration: { count: number; change: number };
  criticalHigh: { count: number; change: number };
  repeatOffenders: { count: number; change: number };
  escrowAtRisk: { amountMinor: number; changeMinor: number };
  computedAt: string;
}
export type RawProfileReportPage = {
  data: RawProfileReport[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  stats?: RawProfileReportStats;
};

/* ── wallet top-up (receipt) queue ── */
export interface RawTopUpItem {
  id: string;
  provider: PrismaProvider;
  amountMinor: number;
  referenceNumber: string;
  status: string;
  rejectionReason: string | null;
  receiptImagePath: string | null;
  createdAt: string;
  user: { id: string; email: string; phone: string; ucid: string };
  userHistory: {
    approvedCount: number;
    approvedTotalMinor: number;
    rejectedCount: number;
  };
}
export type RawTopUpPage = {
  items: RawTopUpItem[];
  total: number;
  page: number;
  pageSize: number;
};

/* ── support chat queue ── */
/**
 * One SLA clock: a deadline, when the obligation was met (if it has been),
 * and whether it was missed. Computed server-side.
 */
export interface SlaClock {
  dueAt: string;
  metAt: string | null;
  breached: boolean;
  remainingMinutes: number;
}

export interface RawConversation {
  id: string;
  subject: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  creator: {
    id: string;
    email: string;
    role: PrismaUserRole;
    displayName?: string | null;
  };
  assignedStaff: { id: string; name: string } | null;
  messages: Array<{ body: string; createdAt: string }>;
  /** Server-computed wait state from the latest client-facing message. */
  waiting?: {
    awaitingReply: boolean;
    since: string | null;
    minutes: number;
  };
  /**
   * SLA state, computed server-side so the console does not redraw the clock
   * and a breach is the same fact everywhere. Absent on older cached rows.
   */
  sla?: {
    firstResponse: SlaClock;
    resolution: SlaClock;
    breached: boolean;
  };
}
export interface RawConversationStats {
  openTickets: { count: number; change: number };
  waitingOver24h: { count: number; change: number };
  longestWait: { hours: number; change: number };
  unassigned: { count: number; change: number };
  computedAt: string;
}
export type RawConversationPage = {
  items: RawConversation[];
  total: number;
  page: number;
  pageSize: number;
  stats?: RawConversationStats;
};
export interface RawChatMessage {
  id: string;
  /**
   * Present on the wire: ChatMessage.conversationId is a real column, and both
   * `listMessages` and the `chat:message` broadcast return the raw Prisma row.
   * SupportDesk filters on it before appending, so omitting it here was a type
   * error rather than a runtime one -- the value was always there.
   */
  conversationId: string;
  body: string;
  attachmentUrl: string | null;
  origin?: string;
  createdAt: string;
  sender: {
    id: string;
    email: string;
    staffRole: PrismaStaffRole | null;
    displayName: string | null;
  };
}

/* ── audit ── */
export interface RawAuditLog {
  id: string;
  userId: string | null;
  eventType: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown> | null;
  actorRole: string | null;
  action: string | null;
  amountMinor: number | null;
  ipAddress: string | null;
  createdAt: string;
}
export type RawAuditLogPage = PageLimit<RawAuditLog>;

/* ── permissions ── */
export interface RawPermissionMatrix {
  permissions: readonly string[];
  roles: Record<string, readonly string[]>;
}

/* ── engagement funnel & retention metrics (Phase E) ── */
/**
 * Staff-only funnel and retention metrics.
 *
 * Every figure is an aggregate over a population of real members. A figure
 * that is below its publication threshold arrives as `null` with the reason
 * attached — the console explains the gap rather than showing a number it
 * cannot support. No member id, name or address is ever present.
 */
export interface RawRetentionFunnelStep {
  key: string;
  label: string;
  members: number | null;
  rate: number | null;
}
export interface RawRetentionJourney {
  role: "CLIENT" | "FREELANCER";
  label: string;
  published: boolean;
  /** Eligible population, present even while the ladder is withheld. */
  eligible: number;
  members: number | null;
  steps: RawRetentionFunnelStep[];
  suppressionReason: string | null;
}
export interface RawRetentionCohortMonth {
  offset: number;
  month: string;
  active: number | null;
  rate: number | null;
  reason: string | null;
}
export interface RawRetentionCohort {
  cohortMonth: string;
  members: number;
  months: RawRetentionCohortMonth[];
}
export interface RawRetentionMetrics {
  asOf: string;
  thresholds: { minBase: number; minCohort: number };
  coverage: {
    eventLogFrom: string | null;
    cohortMonths: number;
    retentionMonths: number;
  };
  journeys: RawRetentionJourney[];
  cohorts: RawRetentionCohort[];
  suppressedCohorts: number;
  notes: string[];
}

export interface RawGigModeration {
  id: string;
  title: string;
  description: string;
  category: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  freelancer: { id: string; email: string; displayName: string | null; ucid: string };
  packages: Array<{ id: string; tier: string; priceMinor: number; deliveryDays: number }>;
}

/* ── broadcasts ── */
export interface RawBroadcastAudienceOption {
  audience: "ALL" | "CLIENTS" | "FREELANCERS" | "STAFF" | "KYC_VERIFIED";
  label: string;
  description: string;
  recipients: number;
  emailRecipients: number;
  /** Absent on an older API; the console treats it as zero, never as SMS-ready. */
  smsRecipients?: number;
}

export interface RawBroadcastChannels {
  publishingEnabled: boolean;
  channels: Array<{ id: string; label: string }>;
  emailConfigured: boolean;
  /** Absent on an older API; this does not mean SMS is available. */
  smsConfigured?: boolean;
  smsProvider?: string | null;
}

export interface RawBroadcastPreset {
  key: string;
  label: string;
  description: string;
  category: "PRODUCT" | "LEGAL" | "OPERATIONS" | "SECURITY";
  name: string;
  heading: string;
  body: string;
  emailSubject: string;
  linkLabel: string | null;
  linkUrl: string | null;
  audience: RawBroadcastAudienceOption["audience"];
  placeholders: string[];
}

export interface RawBroadcastAuthor {
  id: string;
  email: string;
  displayName: string | null;
}

export interface RawBroadcastDeliveryRow {
  id: string;
  userId: string;
  chatId: string;
  status: "SENT" | "FAILED";
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  user?: { id: string; email: string; displayName: string | null } | null;
}

export interface RawBroadcastEmailDeliveryRow {
  id: string;
  userId: string;
  email: string;
  status: "SENT" | "FAILED";
  messageId: string | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  user?: { id: string; displayName: string | null } | null;
}

export interface RawBroadcastSmsDeliveryRow {
  id: string;
  userId: string;
  phone: string;
  status: "SENT" | "FAILED";
  provider: string | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  user?: { id: string; displayName: string | null } | null;
}

export interface RawBroadcastSummary {
  id: string;
  name: string;
  heading: string | null;
  body: string;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  audience: RawBroadcastAudienceOption["audience"];
  sendToUsers: boolean;
  channelTarget: string | null;
  channelStatus: "SENT" | "FAILED" | null;
  channelMessageId: string | null;
  channelError: string | null;
  channelSentAt: string | null;
  sendToEmail: boolean;
  emailSubject: string | null;
  emailRecipientCount: number;
  emailDeliveredCount: number;
  emailFailedCount: number;
  emailError: string | null;
  emailSentAt: string | null;
  /** Absent on an older API; the console treats it as an SMS-disabled draft. */
  sendToSms?: boolean;
  smsRecipientCount?: number;
  smsDeliveredCount?: number;
  smsFailedCount?: number;
  smsError?: string | null;
  smsSentAt?: string | null;
  status: "DRAFT" | "SENDING" | "SENT" | "PARTIAL" | "FAILED" | "CANCELLED";
  recipientCount: number;
  deliveredCount: number;
  failedCount: number;
  lastError: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: RawBroadcastAuthor;
  sentBy: RawBroadcastAuthor | null;
}

export interface RawBroadcastDetail extends RawBroadcastSummary {
  deliveries: RawBroadcastDeliveryRow[];
  failureCount: number;
  emailDeliveries: RawBroadcastEmailDeliveryRow[];
  emailFailureCount: number;
  smsDeliveries?: RawBroadcastSmsDeliveryRow[];
  smsFailureCount?: number;
}

export interface RawBroadcastList {
  items: RawBroadcastSummary[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface RawBroadcastTestResult {
  sent: boolean;
  telegramSent: boolean;
  emailSent: boolean;
  /** Absent on an older API; it must not be inferred from the other legs. */
  smsSent?: boolean;
  warnings: string[];
}
