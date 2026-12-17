/* ────────────────────────────────────────────────────────────────────────
   opsTypes.ts — shared domain types for the Operations Console.
   Mirrors the NestJS admin API payloads (see opsApi.ts for the routes).
   ──────────────────────────────────────────────────────────────────────── */

export type Rail = "TELEBIRR" | "CBE_BIRR" | "M_PESA";

export type PaymentStatus = "SUCCESS" | "PENDING" | "FAILED";
export type PayoutStatus =
  | "PENDING"
  | "PROCESSING"
  | "CONFIRMED"
  | "FAILED"
  | "REVERSED";
export type ContractStatus =
  | "ACTIVE"
  | "COMPLETED"
  | "TERMINATED"
  | "CANCELLED";
export type MilestoneState =
  | "PENDING"
  | "ESCROW_HELD"
  | "WORK_IN_PROGRESS"
  | "SUBMITTED_FOR_REVIEW"
  | "ACCEPTED"
  | "DISPUTED"
  | "RELEASED"
  | "REFUNDED"
  | "PARTIAL_REFUND";
export type ReconStatus = "MATCHED" | "MISMATCH" | "PENDING" | "FAILED";
export type UserRole = "CLIENT" | "FREELANCER" | "BOTH";
export type KycState = "VERIFIED" | "PENDING" | "UNDER_REVIEW" | "REJECTED";
export type RiskLevel = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type RiskStatus = "OPEN" | "REVIEWING" | "RESOLVED";
export type DisputeStage =
  | "NONE"
  | "STAGE_1_NEGOTIATION"
  | "STAGE_2_EVIDENCE"
  | "STAGE_3_MEDIATION"
  | "STAGE_4_ARBITRATION"
  | "RESOLVED";
export type StaffRole =
  | "SUPER_ADMIN"
  | "OPERATIONS_ADMIN"
  | "FINANCE_ADMIN"
  | "SUPPORT"
  | "COMPLIANCE_ADMIN"
  | "DISPUTE_MEDIATOR"
  | "ADMIN"
  | "COMPLIANCE_OFFICER";

/** All money values are minor units (cents) unless a field says otherwise. */
export interface Metrics {
  totalUsers: number;
  activeContracts: number;
  fundsInEscrowMinor: number;
  pendingPayouts: number;
  openDisputes: number;
  pendingIdentity: number;
  openSupportTickets: number;
  pendingPayments: number;
  pendingTopUps: number;
}

export interface ActivityEvent {
  a: string;
  e: string;
  t: string; // ISO timestamp
}

export interface HealthCheck {
  ok: boolean;
  d: string;
}
export interface HealthState {
  checks: Record<string, HealthCheck>;
  ledger: { dr: number; cr: number; bal: boolean };
  checkedAt: string;
}

/* ── engagement funnel & retention metrics (Phase E) ── */
/**
 * One rung of the funnel. `members` and `rate` are null when the population is
 * below the publication threshold; the console then explains the gap instead
 * of showing a number it cannot support.
 */
export interface RetentionFunnelStep {
  key: string;
  label: string;
  members: number | null;
  rate: number | null;
  /**
   * What may be printed: an exact count, or "<5" for one to four people.
   * Those small steps also arrive with `members` and `rate` null, so the
   * console cannot accidentally render the exact figure.
   */
  displayMembers: string | null;
}
export interface RetentionJourney {
  role: "CLIENT" | "FREELANCER";
  label: string;
  published: boolean;
  members: number | null;
  steps: RetentionFunnelStep[];
  suppressionReason: string | null;
}
export interface RetentionCohortMonth {
  offset: number;
  month: string;
  active: number | null;
  rate: number | null;
  reason: string | null;
}
export interface RetentionCohort {
  cohortMonth: string;
  members: number;
  months: RetentionCohortMonth[];
}
export interface RetentionMetrics {
  asOf: string;
  /** When the cached answer was computed; shown instead of implying "live". */
  computedAt: string;
  thresholds: { minBase: number; minCohort: number };
  coverage: {
    eventLogFrom: string | null;
    cohortMonths: number;
    retentionMonths: number;
  };
  journeys: RetentionJourney[];
  cohorts: RetentionCohort[];
  suppressedCohorts: number;
  notes: string[];
}

/* — lifecycle messaging ops metrics (Step 6.2) — */
export type LifecycleSendStatus = "SENDING" | "SENT" | "FAILED" | "SKIPPED";
export type LifecycleChannel = "IN_APP" | "TELEGRAM" | "EMAIL" | "SMS";

export interface LifecycleCountRate {
  count: number;
  /** Fraction of eligible members, or null when there are none. */
  rate: number | null;
}

export interface LifecycleScanRunSummary {
  job: "lifecycle-scan";
  scanned: number;
  updated: number;
  byStage: Record<string, number>;
  errors: number;
  truncated: boolean;
}

export interface LifecycleDispatchRunSummary {
  job: "lifecycle-dispatch";
  enabled: boolean;
  dryRun: boolean;
  paused: boolean;
  controlReadFailed: boolean;
  journeysScanned: number;
  candidates: number;
  sent: number;
  wouldSend: number;
  failed: number;
  deferred: number;
  skipped: number;
  notAllowlisted: number;
  templateDisabled: number;
  staleReaped: number;
  errors: number;
  skippedByReason: Record<string, number>;
}

export type LifecycleRunSummary =
  | LifecycleScanRunSummary
  | LifecycleDispatchRunSummary;

export interface LifecycleRunRecord {
  jobName: "lifecycle-scan" | "lifecycle-dispatch";
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  summary: LifecycleRunSummary | null;
}

export interface LifecycleRunTelemetry {
  /** False when telemetry could not be read; distinct from never-run (null). */
  readOk: boolean;
  scan: LifecycleRunRecord | null;
  dispatch: LifecycleRunRecord | null;
}

export interface LifecycleMetrics {
  generatedAt: string;
  sends: {
    total: number;
    byStatus: Record<LifecycleSendStatus, number>;
    byTemplate: Record<string, number>;
    byChannel: Record<LifecycleChannel, number>;
    sent: number;
    failed: number;
    /** FAILED / (SENT + FAILED), or null when no terminal sends exist. */
    failureRate: number | null;
  };
  staleSending: {
    count: number;
    thresholdMinutes: number;
    cutoff: string;
  };
  optOut: {
    eligibleMembers: number;
    lifecycleMuted: LifecycleCountRate;
    emailBroadcastOptOut: LifecycleCountRate;
  };
  runs: LifecycleRunTelemetry;
}

export interface FeeConfiguration {
  freelancerFeeRate: number;
  clientFeeRate: number;
  providerFeeRate: number;
  withholdingEnabled: boolean;
  partialSplitEnabled?: boolean;
}

export interface DisputeSplitPreview {
  disputedAmountMinor: number;
  outcome: DisputeOutcome;
  freelancerSharePct: number | null;
  freelancerGrossMinor: number;
  clientRefundMinor: number;
  platformFeeMinor: number;
  providerFeeMinor: number;
  totalFeeMinor: number;
  withholdingTaxMinor: number;
  freelancerNetMinor: number;
  freelancerFeeRate: number;
  providerFeeRate: number;
}

export interface Payout {
  id: string;
  user: {
    displayName: string;
    email: string;
    id?: string;
    kycTier?: string | null;
    kycStatus?: KycState | null;
  };
  acct: string;
  provider: Rail;
  ref: string | null;
  gross?: number;
  fee?: number;
  net: number;
  status: PayoutStatus;
  err: string | null;
  created?: string;
}

export interface Payment {
  id: string;
  txId: string;
  job: string;
  milestoneTitle?: string;
  contractId?: string;
  client: string;
  clientEmail?: string;
  freelancer?: string;
  provider: Rail;
  status: PaymentStatus;
  amount: number;
  rawWebhookPayload?: unknown;
  created: string;
}

export interface Milestone {
  id?: string;
  t: string;
  s: MilestoneState;
  a: number;
}
export interface Contract {
  id: string;
  title: string;
  cat: string;
  client: string;
  clientEmail: string;
  clientKycStatus?: KycState | null;
  clientKycTier?: string | null;
  fl: string;
  flEmail: string;
  flKycStatus?: KycState | null;
  flKycTier?: string | null;
  status: ContractStatus;
  ms: number;
  created: string;
  escrowHeld: number;
  feeConfiguration?: FeeConfiguration;
  milestones: Milestone[];
  pays: {
    p: Rail;
    s: PaymentStatus;
    a: number;
    c: string;
    txId?: string;
    milestoneTitle?: string;
  }[];
  disputes: { cat: string; stage: DisputeStage }[];
}

export interface Escrow {
  id: string;
  title: string;
  amt: number;
  state: MilestoneState;
  job: string;
  contractId?: string;
  client?: string;
  clientEmail?: string;
  fl: string;
  flEmail?: string;
  /** Provider rail that funded this escrow. null when it was funded from the
      client's wallet or has not been funded yet — never a placeholder. */
  rail: string | null;
  txId?: string;
  hasPaymentTx?: boolean;
  /** True when escrow was funded by a wallet debit rather than an inbound
      provider payment. */
  fundedFromWallet?: boolean;
  /** When escrow was actually funded (provider success or escrow journal).
      Distinct from `created`, which is when the milestone row was created. */
  fundedAt?: string | null;
  deliverableUrl?: string | null;
  created: string;
  held: boolean;
  holdReason?: string | null;
}

export interface UserActivity {
  jobs: number;
  props: number;
  cClient: number;
  cFree: number;
  gigs: number;
  orders: number;
}
export interface User {
  id: string;
  ucid: string;
  email: string;
  phone: string;
  name: string;
  role: UserRole;
  staffRole?: StaffRole | null;
  kyc: KycState;
  created: string;
  suspended: boolean;
  /** 0–100, only known once the detail summary has loaded. */
  completeness: number;
  wallet: number;
  act: UserActivity;
}

export interface StaffMember {
  id: string;
  email: string;
  ucid: string;
  /** Platform role of the underlying user account. */
  userRole: UserRole;
  /** Staff role granting console access, or null for a plain user. */
  staffRole: StaffRole | null;
  suspended: boolean;
}

export interface Account {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  bal: number;
  c: string; // accent colour
}
export interface JournalLeg {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  dr: number;
  cr: number;
}
export interface JournalEntry {
  id: string;
  desc: string;
  ref: string;
  refId?: string | null;
  idempotencyKey?: string | null;
  dr: number;
  cr: number;
  posted: string;
  entries?: JournalLeg[];
}
export interface LedgerBundle {
  accounts: Account[];
  journal: JournalEntry[];
  integrity: { dr: number; cr: number; bal: boolean; entries: number; journals: number };
}

export type ReconReason = "PAID_NOT_HELD" | "AMOUNT_VARIANCE" | "PENDING_OVERDUE";

export interface ReconRow {
  id: string;
  txId: string;
  provider: Rail;
  amt: number;
  expectedMinor?: number | null;
  rec: ReconStatus;
  diff: number | null;
  reasons?: ReconReason[];
  isException?: boolean;
  esc: MilestoneState;
  created?: string;
}

export interface ReconSummary {
  totalCount: number;
  matchedCount: number;
  mismatchCount: number;
  pendingCount: number;
  failedCount: number;
  exceptionCount: number;
  totalAbsoluteVarianceMinor: number;
  exceptions: ReconRow[];
  staleThresholdHours: number;
  computedAt: string;
}

export interface RiskFlag {
  id: string;
  type: string;
  status: RiskStatus;
  created: string;
  /** Rule-specific payload (STRUCTURING counts, VELOCITY windows, …). */
  details: Record<string, unknown>;
  reviewNotes?: string | null;
  strRef: string | null;
  user: {
    id: string;
    email: string;
    phone?: string;
    ucid: string;
    kycTier: string | null;
    kycStatus: string | null;
    walletMinor: number | null;
    flagCount: number;
  };
}
export const RISK_LEVEL: Record<string, RiskLevel> = {
  STRUCTURING: "HIGH",
  VELOCITY: "HIGH",
  ROUND_AMOUNTS: "MEDIUM",
  PASS_THROUGH: "HIGH",
  WALLET_MISMATCH: "CRITICAL",
  STAFF_FLAGGED: "MEDIUM",
  VAT_THRESHOLD_REACHED: "LOW",
};

export interface ReportsBundle {
  financial: {
    vol: number;
    walletTopUps?: number;
    released: number;
    refunded: number;
    payouts: number;
    fees: number;
    disbursementFees?: number;
    wh: number;
    failPay: number;
    failPo: number;
  };
  marketplace: {
    clients: number;
    freelancers: number;
    totalContracts: number;
    byStatus: Record<string, number>;
    disputes: number;
    flags: number;
  };
  feeConfiguration?: FeeConfiguration;
  reconSummary?: ReconSummary;
  series: {
    volume12: Series;
    railMonthly: { labels: string[]; telebirr: number[]; cbe: number[]; mpesa: number[]; legacy?: number[] };
    categoryDone: { label: string; value: number; volumeMinor?: number; color: string }[];
  };
}

/** Chart series — money series carry integer minor units (cents). */
export interface Series {
  labels: string[];
  values: number[];
}

/* ── Review queues ── */
export interface KycDoc {
  /** KycDocument id — exchanged for a signed URL by the evidence viewer. */
  id: string;
  t: string;
  k: "id-front" | "id-back" | "tin" | "license" | "selfie";
}
/**
 * A document the viewer can open. Either `id` (a KycDocument, resolved to a
 * short-lived signed URL) or `url` (a direct link such as a milestone
 * deliverable) must be present.
 */
export interface ViewerDoc {
  id?: string;
  url?: string;
  t: string;
  k: "id-front" | "id-back" | "tin" | "license" | "selfie" | "deliverable" | "receipt";
  name?: string;
  accountName?: string;
  doc?: string;
  dob?: string | null;
  tin?: string;
  scope?: string;
  contractId?: string;
  status?: string;
  createdAt?: string;
  clientName?: string;
  clientEmail?: string;
  freelancerName?: string;
  freelancerEmail?: string;
  milestones?: Array<{
    id?: string;
    title: string;
    state: string;
    amount: string;
    net: string;
  }>;
  artifactFiles?: Array<{
    path: string;
    size: string;
    status: string;
  }>;
  extraRows?: Array<{ label: string; value: string }>;
}
export interface KycHistory {
  d: string;
  by: string;
  at: string;
  reason?: string;
}
export interface KycItem {
  id: string;
  email: string;
  ucid: string;
  tier: "TIER_1" | "TIER_2" | "TIER_3";
  tin: string | null;
  biz: string | null;
  pep: boolean;
  faydaA: boolean;
  faydaS: boolean;
  dup: boolean;
  /** Why the record was routed to a human, when the backend supplied a
   *  machine-readable reason (Fayda unavailable / not found / duplicate
   *  identity). Null when the case is awaiting a first decision. */
  flag: string | null;
  name: string;
  accountName?: string;
  phone?: string | null;
  dob?: string | null;
  doc: string;
  status: KycState;
  updated: string;
  docs: KycDoc[];
  history: KycHistory[];
}
export type KycDecision = "VERIFIED" | "REJECTED" | "CLEARER";

export interface EvidenceMsg {
  side: "client" | "freelancer" | "mediator";
  roleLabel?: string;
  internal?: boolean;
  s: string;
  at: string;
}
export interface DisputeItem {
  id: string;
  cat: string;
  stage: DisputeStage;
  job: string;
  clientId: string;
  clientEmail?: string;
  freelancerEmail?: string;
  scope: string;
  ms: string;
  amt: number;
  hasDel: boolean;
  /** Direct link to the submitted deliverable, when one exists. */
  deliverableUrl: string | null;
  slaH: number; // negative = breached
  /** Server-computed SLA state, when the API returned it. */
  sla?: {
    firstResponse: { dueAt: string; metAt: string | null; breached: boolean; remainingMinutes: number };
    resolution: { dueAt: string; metAt: string | null; breached: boolean; remainingMinutes: number };
    breached: boolean;
  } | null;
  created: string;
  ev: EvidenceMsg[];
}
export type DisputeOutcome =
  | "RELEASE_TO_FREELANCER"
  | "PARTIAL_SPLIT"
  | "REFUND_TO_CLIENT";

export type ReportReason =
  | "OFF_PLATFORM_CONTACT"
  | "IMPERSONATION"
  | "SPAM"
  | "ABUSIVE_LANGUAGE"
  | "FRAUD";
export type ReportResolution =
  | "RESOLVED_NO_ACTION"
  | "RESOLVED_PROFILE_HIDDEN"
  | "RESOLVED_PROFILE_BANNED";
export interface ProfileReport {
  id: string;
  reported: string;
  reportedUserId: string;
  reportedEmail: string;
  reportedUcid: string;
  reportedRole: UserRole;
  reportedKycTier: "TIER_1" | "TIER_2" | "TIER_3";
  reportedKycStatus: KycState;
  reporter: string;
  reporterEmail: string;
  reporterUcid: string;
  reporterRole: UserRole;
  reason: ReportReason;
  severity: RiskLevel;
  sourceContext: string;
  details: string;
  flaggedExcerpt: string;
  priorReportsCount: number;
  priorWarningsCount: number;
  activeContractsCount: number;
  escrowExposureMinor: number;
  checks: {
    regexFlagged: boolean;
    repeatOffender: boolean;
    escrowAtRisk: boolean;
    faydaVerified: boolean;
  };
  evidence: KycDoc[];
  history: KycHistory[];
  staffNotes: string | null;
  created: string;
  status: "OPEN" | ReportResolution;
}

/* ── Aggregates ── */
export interface OverviewBundle {
  metrics: Metrics;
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
  ledgerRestricted?: boolean;
  feeConfiguration?: FeeConfiguration;
  collectedFeesMinor?: number;
  disbursementFeesMinor?: number;
  reconSummary?: ReconSummary | null;
  activity: ActivityEvent[];
  health: HealthState;
  escrows: Escrow[];
  payments: Payment[];
  recon: ReconRow[];
  riskFlags: RiskFlag[];
  queues: {
    kyc: KycItem[];
    disputes: DisputeItem[];
    reports: ProfileReport[];
    payouts: Payout[];
  };
  series: {
    volume14: Series;
    payoutsWeekly: { labels: string[]; payouts: number[]; refunds: number[] };
    /**
     * Optional 12-point trend traces for the stat-card sparklines. The backend
     * exposes aggregate totals only — no time-series endpoint — so these are
     * omitted unless real per-period history is available.
     */
    sparks: Partial<Record<string, number[]>>;
  };
}

export interface OpsBadges {
  payouts: number;
  kyc: number;
  disputes: number;
  reports: number;
  risk: number;
  recon: number;
  monitoring: number;
  /** Open support conversations awaiting a reply. */
  tickets: number;
  /** Wallet top-ups pending receipt review. */
  receipts: number;
}

/* ── Telegram broadcasts ─────────────────────────────────────────────── */

export type BroadcastAudience =
  | "ALL"
  | "CLIENTS"
  | "FREELANCERS"
  | "STAFF"
  | "KYC_VERIFIED";

export type BroadcastStatus =
  | "DRAFT"
  | "SENDING"
  | "SENT"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export interface BroadcastAudienceOption {
  audience: BroadcastAudience;
  label: string;
  description: string;
  /** Reachable members right now: linked chat, active, not a guest. */
  recipients: number;
  /** Reachable by email: verified address, active, not a guest, not opted out. */
  emailRecipients: number;
}

export interface BroadcastChannels {
 /** PUBLISHING_ENABLED on the API. */
 publishingEnabled: boolean;
 /** Allow-listed targets the bot may post to. */
 channels: Array<{ id: string; label: string }>;
 /** Whether SMTP or the Brevo API can actually deliver mail. */
 emailConfigured: boolean;
}

export type BroadcastPresetCategory = "PRODUCT" | "LEGAL" | "OPERATIONS" | "SECURITY";

export interface BroadcastPreset {
  key: string;
  label: string;
  description: string;
  category: BroadcastPresetCategory;
  name: string;
  heading: string;
  body: string;
  emailSubject: string;
  linkLabel: string | null;
  linkUrl: string | null;
  audience: BroadcastAudience;
  placeholders: string[];
}

export interface BroadcastPresetsResponse {
  presets: BroadcastPreset[];
}

export interface BroadcastAuthor {
  id: string;
  email: string;
  displayName: string | null;
}

export interface BroadcastDeliveryRow {
  id: string;
  userId: string;
  chatId: string;
  status: "SENT" | "FAILED";
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  user?: { id: string; email: string; displayName: string | null } | null;
}

export interface BroadcastEmailDeliveryRow {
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

export interface BroadcastSummary {
  id: string;
  name: string;
  heading: string | null;
  body: string;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
 /** Whether direct messages go to the audience as well. */
 sendToUsers: boolean;
 /** Configured channel target, when this broadcast also posts there. */
 channelTarget: string | null;
 channelStatus: "SENT" | "FAILED" | null;
 channelMessageId: string | null;
 channelError: string | null;
 channelSentAt: string | null;
 /** Whether this broadcast also goes out by email. */
 sendToEmail: boolean;
 emailSubject: string | null;
 emailRecipientCount: number;
 emailDeliveredCount: number;
 emailFailedCount: number;
 emailError: string | null;
 emailSentAt: string | null;
  audience: BroadcastAudience;
  status: BroadcastStatus;
  recipientCount: number;
  deliveredCount: number;
  failedCount: number;
  lastError: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: BroadcastAuthor;
  sentBy: BroadcastAuthor | null;
}

export interface BroadcastDetail extends BroadcastSummary {
  deliveries: BroadcastDeliveryRow[];
  /** Total failures, even beyond the 100 delivery rows carried above. */
  failureCount: number;
  emailDeliveries: BroadcastEmailDeliveryRow[];
  emailFailureCount: number;
}

export interface BroadcastList {
  items: BroadcastSummary[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

