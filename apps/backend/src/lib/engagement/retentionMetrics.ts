// === RETENTION METRICS =====================================================
//
// Phase E of the engagement system — the STAFF-ONLY funnel and retention
// metrics.
//
// WHAT THIS IS
// An honest picture of how real members move through the marketplace and how
// many of them come back. It is computed from the same event log and the same
// marketplace records the rest of the platform already writes, so every figure
// can be traced back to a row.
//
// WHAT THIS IS NOT
//   * It is NOT a public marketing surface. The route is staff-only and the
//     page lives in the Operations Console. Nothing here is served to an
//     anonymous visitor, and no member-facing surface reads it.
//   * It is NOT a claim about earnings, satisfaction, success rates,
//     testimonials or money saved. Those stay unsourced — see the
//     unsourceable-numbers list in docs/ENGAGEMENT_RETENTION.md.
//   * It never identifies anybody. Every figure is an aggregate over a
//     population of real members, and a population below the threshold is
//     withheld entirely rather than rounded into existence. A step count of
//     one to four people is shown as "<5" for the same reason.
//
// THE RULES THIS SERVICE ENFORCES
//   * ONE source. This file is the only code that may produce a funnel or a
//     retention figure. There is no second code path that can produce a
//     different version of the same metric.
//   * REAL MEMBERS ONLY. The same eligibility filter as the event log and the
//     proof statistics: staff, guest contacts, suspended accounts, seeded/demo
//     identities and automated test addresses are excluded before counting.
//   * FACTS FROM THE DATABASE. A signed contract, a completed contract, a
//     posted job and a published gig are read from their tables, never from a
//     cached counter on the member row.
//   * AGGREGATE ONLY. No member id, name, email or transaction reference
//     leaves this module.
//   * THRESHOLD PER FIGURE. A population below the minimum is withheld and the
//     surface explains why, instead of presenting a handful of accounts as if
//     they were a trend.
//   * HONEST COVERAGE. A month that the event log did not cover, or whose
//     records have passed (or straddle) the retention window, is marked as not
//     measurable rather than reported as zero.
//   * DATED. Every figure carries the moment it was computed, and the answer
//     is cached briefly so a console refresh is not a full member scan.
//
// See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
// ==========================================================================

import { Prisma, type UserRole } from "@prisma/client";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { redis } from "../redis.js";
import { env } from "../../config/env.js";
import { eligibleMemberWhere, lifecycleRolesFor, type LifecycleRole } from "./eligibility.js";
import { ACTIVITY_EVENT_NAMES } from "./events.js";
import { hasMarketplaceValueFacts } from "./lifecycle.js";
import { monthKeyOf, monthStartOf, addMonths, monthsAgo } from "./calendar.js";

export { monthKeyOf, monthStartOf, addMonths } from "./calendar.js";

// === THE CATALOGUE =======================================================

/**
 * The funnel ladder, in order.
 *
 * The ladder is NESTED: a member is counted at a step only when they also
 * satisfy every earlier step. That is what makes it a funnel rather than four
 * unrelated counts, and it guarantees the numbers can never run backwards.
 *
 * The steps are deliberately restricted to facts the platform can prove:
 *
 *   REGISTERED        the account exists and is a real member of this journey
 *   CONTACT_VERIFIED  the member proved control of an email address or phone
 *   IDENTITY_VERIFIED KYC was approved for the account
 *   MARKETPLACE_VALUE the member posted a job (client) or submitted a proposal
 *                     or published a gig or completed a contract (freelancer)
 *   TRANSACTED        a contract BOTH sides accepted, not cancelled or
 *                     terminated, with a real counterparty
 *   COMPLETED         that contract is COMPLETED and every one of its
 *                     milestones is RELEASED. A PARTIAL_REFUND or REFUNDED
 *                     milestone means the contract was not paid out in full,
 *                     so it is not completed: the member was refunded, not
 *                     paid. "One milestone released" is not completion.
 *
 * "Profile started" is intentionally NOT a step: a member may transact
 * without ever completing a profile, so including it would make the ladder
 * report a step that the marketplace does not actually require.
 */
export const FUNNEL_STEPS = [
  "REGISTERED",
  "CONTACT_VERIFIED",
  "IDENTITY_VERIFIED",
  "MARKETPLACE_VALUE",
  "TRANSACTED",
  "COMPLETED",
] as const;

export type FunnelStepKey = (typeof FUNNEL_STEPS)[number];

const FUNNEL_STEP_LABELS: Record<FunnelStepKey, string> = {
  REGISTERED: "Registered",
  CONTACT_VERIFIED: "Contact verified",
  IDENTITY_VERIFIED: "Identity verified",
  MARKETPLACE_VALUE: "First marketplace action",
  TRANSACTED: "Contract signed",
  COMPLETED: "Contract completed",
};

const JOURNEY_LABELS: Record<LifecycleRole, string> = {
  CLIENT: "Client journey",
  FREELANCER: "Freelancer journey",
};

// === PURE HELPERS ========================================================

/**
 * Whether a population is large enough to publish a figure about.
 *
 * A funnel computed over a handful of accounts is not a trend; it is a list of
 * individuals with the names removed. Below the minimum the figure is withheld
 * and the surface says why.
 */
export function passesBaseThreshold(base: number, minBase: number): boolean {
  return Number.isFinite(base) && base >= minBase;
}

/**
 * The share of a population, as a fraction between 0 and 1.
 *
 * `null` when there is no population to divide by — a rate of zero out of
 * zero is not a finding.
 */
export function publishableRate(count: number, base: number): number | null {
  if (!Number.isFinite(count) || !Number.isFinite(base) || base <= 0) return null;
  return Math.min(1, Math.max(0, count / base));
}

/** The counts of a ladder, before the threshold is applied. */
export type FunnelCounts = Record<FunnelStepKey, number>;

export interface RetentionFunnelStep {
  key: FunnelStepKey;
  label: string;
  /** Members who reached this step, or null when the figure is withheld. */
  members: number | null;
  /** Share of the registered population, or null when withheld. */
  rate: number | null;
  /**
   * What the surface may print. An exact count of one to four people is
   * replaced by "<5": once the base is large enough to publish, a tiny later
   * step would otherwise point at identifiable individuals. `members` and
   * `rate` are null for those steps, so the exact small count never leaves
   * the service either.
   */
  displayMembers: string | null;
}

/**
 * Applies the publication threshold to a ladder.
 *
 * Either the whole ladder is published or none of it is: a ladder that shows
 * "registered" but hides "contract signed" because the second number was
 * small would invite the reader to draw the missing conclusion themselves.
 *
 * Within a published ladder, a step with one to four members is masked as
 * "<5" (an exact zero stays zero, and the registered base is already large
 * enough by definition).
 */
export function publishFunnel(
  counts: FunnelCounts,
  minBase: number,
): { steps: RetentionFunnelStep[]; published: boolean; base: number } {
  const base = counts.REGISTERED;
  const published = passesBaseThreshold(base, minBase);

  const steps = FUNNEL_STEPS.map((key) => {
    const count = counts[key];
    const masked = published && key !== "REGISTERED" && count > 0 && count < 5;
    return {
      key,
      label: FUNNEL_STEP_LABELS[key],
      members: published && !masked ? count : null,
      rate: published && !masked ? publishableRate(count, base) : null,
      displayMembers: published ? (masked ? "<5" : String(count)) : null,
    };
  });

  return { steps, published, base };
}

// === THE PUBLISHED SHAPE =================================================

export interface RetentionJourney {
  role: LifecycleRole;
  label: string;
  /** False when the population is below the publication threshold. */
  published: boolean;
  /** The registered population, or null when the figure is withheld. */
  members: number | null;
  steps: RetentionFunnelStep[];
  /** Why nothing is shown, in plain words. null when the ladder is published. */
  suppressionReason: string | null;
}

export interface RetentionCohortMonth {
  /** 0 is the month the cohort registered in. */
  offset: number;
  month: string;
  /** Members with tracked activity in that month, or null when not measurable. */
  active: number | null;
  /** Share of the cohort, or null when not measurable. */
  rate: number | null;
  /** Why the figure is missing, in plain words. null when it is measurable. */
  reason: string | null;
}

export interface RetentionCohort {
  /** The registration month, as "YYYY-MM". */
  cohortMonth: string;
  members: number;
  months: RetentionCohortMonth[];
}

export interface RetentionMetricsResult {
  /** When the figures were computed. */
  asOf: string;
  /** Same instant, named for the reader: this is a cached, dated answer. */
  computedAt: string;
  thresholds: {
    /** Minimum population before a funnel ladder is published. */
    minBase: number;
    /** Minimum members in a registration month before its cohort is published. */
    minCohort: number;
  };
  coverage: {
    /** The moment activity tracking can speak from, or null when there is none. */
    eventLogFrom: string | null;
    /** How many registration months are examined. */
    cohortMonths: number;
    /** How many months after registration are reported. */
    retentionMonths: number;
  };
  journeys: RetentionJourney[];
  cohorts: RetentionCohort[];
  /** Registration months withheld because they were too small. */
  suppressedCohorts: number;
  /** Plain-language notes explaining anything that is not shown. */
  notes: string[];
}

// === THE READS ===========================================================

interface MemberFacts {
  id: string;
  role: UserRole;
  createdAt: Date;
  contactVerified: boolean;
  identityVerified: boolean;
  /** The member co-signed a contract as the client, with a real counterparty. */
  contractClient: boolean;
  /** The member co-signed a contract as the freelancer, with a real counterparty. */
  contractFreelancer: boolean;
  /** A client contract of the member completed with every milestone released. */
  completedClient: boolean;
  /** A freelancer contract of the member completed with every milestone released. */
  completedFreelancer: boolean;
  jobsPosted: number;
  proposalsToRealClients: number;
  gigs: number;
  jobsCompleted: number;
}

/**
 * Only the member row itself is read here. Every marketplace fact below comes
 * from its own table — never from `User.totalJobsPosted`,
 * `User.totalJobsCompleted` or an unfiltered relation count, because a cached
 * counter can disagree with the rows it summarises and an unfiltered count
 * includes drafts.
 */
const MEMBER_SELECT = {
  id: true,
  role: true,
  createdAt: true,
  emailVerifiedAt: true,
  emailVerified: true,
  phoneVerifiedAt: true,
  cachedKycStatus: true,
} as const;

/**
 * A signed contract: BOTH sides accepted, and it was not cancelled or
 * terminated. A contract row on its own is only an offer that was converted;
 * without both acceptances it is not an agreement the member is bound by.
 */
const SIGNED_CONTRACT_WHERE: Prisma.ContractWhereInput = {
  clientAcceptedAt: { not: null },
  freelancerAcceptedAt: { not: null },
  status: { notIn: ["CANCELLED", "TERMINATED"] },
  client: eligibleMemberWhere(),
  freelancer: eligibleMemberWhere(),
};

/**
 * A completed contract: status COMPLETED and EVERY milestone RELEASED.
 * `some: {}` excludes a contract with no milestones at all, which `every`
 * would otherwise vacuously accept. A PARTIAL_REFUND or REFUNDED milestone
 * means money went back to the client, so the contract was not paid out.
 */
const COMPLETED_CONTRACT_WHERE: Prisma.ContractWhereInput = {
  status: "COMPLETED",
  client: eligibleMemberWhere(),
  freelancer: eligibleMemberWhere(),
  milestones: { some: {}, every: { escrowState: "RELEASED" } },
};

/**
 * The facts about the eligible members, used by both the funnel and the
 * cohorts.
 *
 * The counterpart-sensitive facts (a proposal to a real client's job, a
 * contract with a real counterparty) are resolved in the database rather than
 * from cached counters, for the same reason the proof statistics require both
 * parties of a milestone to be real members: a false positive puts a test
 * transaction into a published figure.
 *
 * Exported so the real-database tests can scope the ladder to the members
 * they created instead of the whole shared member base.
 */
export async function loadMemberFacts(): Promise<MemberFacts[]> {
  const [
    members,
    proposalFreelancers,
    jobClients,
    publishedGigOwners,
    contractClients,
    contractFreelancers,
    completedContracts,
  ] = await Promise.all([
    prisma.user.findMany({
      where: eligibleMemberWhere(),
      select: MEMBER_SELECT,
    }),
    prisma.proposal.groupBy({
      by: ["freelancerId"],
      where: {
        freelancer: eligibleMemberWhere(),
        job: { client: eligibleMemberWhere() },
      },
    }),
    // A posted job is a row in Job, not the cached totalJobsPosted counter.
    prisma.job.groupBy({
      by: ["clientId"],
      where: { client: eligibleMemberWhere() },
    }),
    // Only a PUBLISHED gig counts. A DRAFT, PAUSED, REJECTED or ARCHIVED gig
    // is not an offer a client can buy.
    prisma.gig.groupBy({
      by: ["freelancerId"],
      where: { status: "ACTIVE", freelancer: eligibleMemberWhere() },
    }),
    prisma.contract.groupBy({
      by: ["clientId"],
      where: SIGNED_CONTRACT_WHERE,
    }),
    prisma.contract.groupBy({
      by: ["freelancerId"],
      where: SIGNED_CONTRACT_WHERE,
    }),
    prisma.contract.findMany({
      where: COMPLETED_CONTRACT_WHERE,
      select: { clientId: true, freelancerId: true },
    }),
  ]);

  const proposalSet = new Set(proposalFreelancers.map((row) => row.freelancerId));
  const jobClientSet = new Set(jobClients.map((row) => row.clientId));
  const publishedGigSet = new Set(publishedGigOwners.map((row) => row.freelancerId));
  const contractClientSet = new Set(contractClients.map((row) => row.clientId));
  const contractFreelancerSet = new Set(contractFreelancers.map((row) => row.freelancerId));
  const completedClientSet = new Set(completedContracts.map((row) => row.clientId));
  const completedFreelancerSet = new Set(completedContracts.map((row) => row.freelancerId));

  return members.map((member) => ({
    id: member.id,
    role: member.role,
    createdAt: member.createdAt,
    contactVerified:
      member.emailVerifiedAt !== null ||
      member.emailVerified ||
      member.phoneVerifiedAt !== null,
    identityVerified: member.cachedKycStatus === "VERIFIED",
    contractClient: contractClientSet.has(member.id),
    contractFreelancer: contractFreelancerSet.has(member.id),
    completedClient: completedClientSet.has(member.id),
    completedFreelancer: completedFreelancerSet.has(member.id),
    jobsPosted: jobClientSet.has(member.id) ? 1 : 0,
    proposalsToRealClients: proposalSet.has(member.id) ? 1 : 0,
    gigs: publishedGigSet.has(member.id) ? 1 : 0,
    jobsCompleted: completedFreelancerSet.has(member.id) ? 1 : 0,
  }));
}

export interface MemberWithJourney extends MemberFacts {}

/** The raw ladder counts for one journey role, before any threshold or mask. */
export function countFunnel(
  role: LifecycleRole,
  members: MemberWithJourney[],
): FunnelCounts {
  const counts: FunnelCounts = {
    REGISTERED: 0,
    CONTACT_VERIFIED: 0,
    IDENTITY_VERIFIED: 0,
    MARKETPLACE_VALUE: 0,
    TRANSACTED: 0,
    COMPLETED: 0,
  };

  for (const member of members) {
    if (!lifecycleRolesFor(member.role).includes(role)) continue;

    // NESTED LADDER. Each step requires every earlier step, so the counts can
    // never run backwards and the funnel describes one population shrinking.
    counts.REGISTERED += 1;
    if (!member.contactVerified) continue;
    counts.CONTACT_VERIFIED += 1;
    if (!member.identityVerified) continue;
    counts.IDENTITY_VERIFIED += 1;

    const value = hasMarketplaceValueFacts(role, {
      totalJobsPosted: member.jobsPosted,
      totalJobsCompleted: member.jobsCompleted,
      proposalCount: member.proposalsToRealClients,
      gigCount: member.gigs,
    });
    if (!value) continue;
    counts.MARKETPLACE_VALUE += 1;

    const transacted =
      role === "CLIENT" ? member.contractClient : member.contractFreelancer;
    if (!transacted) continue;
    counts.TRANSACTED += 1;

    const completed =
      role === "CLIENT" ? member.completedClient : member.completedFreelancer;
    if (completed) counts.COMPLETED += 1;
  }

  return counts;
}

/** The ladder counts for one journey role, with the publication rule applied. */
export function buildJourney(
  role: LifecycleRole,
  members: MemberWithJourney[],
  minBase: number = env.RETENTION_METRICS_MIN_BASE,
): RetentionJourney {
  const counts = countFunnel(role, members);
  const { steps, published, base } = publishFunnel(counts, minBase);

  return {
    role,
    label: JOURNEY_LABELS[role],
    published,
    members: published ? base : null,
    steps,
    suppressionReason: published
      ? null
      : `The ${JOURNEY_LABELS[role].toLowerCase()} has ${base} eligible member${
          base === 1 ? "" : "s"
        }, below the ${minBase}-member minimum.`,
  };
}

// === COHORTS =============================================================

interface CohortMonthPlan {
  cohortMonth: string;
  memberIds: string[];
}

/** The registration months that are complete enough to report on. */
function cohortMonthPlan(
  now: Date,
  cohortMonths: number,
  members: MemberWithJourney[],
): CohortMonthPlan[] {
  const currentMonth = monthKeyOf(now);
  const wanted: string[] = [];
  for (let back = cohortMonths; back >= 1; back -= 1) {
    wanted.push(addMonths(currentMonth, -back));
  }

  const plans = new Map<string, string[]>(wanted.map((month) => [month, []]));
  for (const member of members) {
    const key = monthKeyOf(member.createdAt);
    const bucket = plans.get(key);
    if (bucket) bucket.push(member.id);
  }

  return wanted.map((cohortMonth) => ({
    cohortMonth,
    memberIds: plans.get(cohortMonth) ?? [],
  }));
}

/**
 * The cohorts, with every figure that cannot be trusted marked as such.
 *
 * A month is reported only when the event log covered the whole of it and its
 * records are still inside the retention window. "Not measurable" and "zero
 * active members" are different facts and the difference is preserved.
 *
 * `activeByMonth` holds every tracked-active user for each calendar month, so
 * it necessarily mixes cohorts: a member registered in March is also active
 * in April, and April is a target month for both the March and the April
 * cohort. The count is therefore intersected with the cohort's own members —
 * without that, a cohort's retention would be inflated by the members of the
 * cohorts that registered later.
 */
export function buildCohorts(params: {
  plans: CohortMonthPlan[];
  activeByMonth: Map<string, Set<string>>;
  now: Date;
  minCohort: number;
  retentionMonths: number;
  eventLogFrom: Date | null;
  eventRetentionMonths: number;
}): { cohorts: RetentionCohort[]; suppressed: number; notes: string[] } {
  const { plans, activeByMonth, now, minCohort, retentionMonths, eventLogFrom } = params;
  const currentMonth = monthKeyOf(now);

  // UTC and day-clamped: a local-time setMonth() overflow moved this cutoff
  // days too far and changed which months were measurable.
  const retentionCutoff = monthsAgo(now, Math.max(1, params.eventRetentionMonths));

  const cohorts: RetentionCohort[] = [];
  let suppressed = 0;
  const notes: string[] = [];

  for (const plan of plans) {
    if (plan.memberIds.length < minCohort) {
      suppressed += 1;
      continue;
    }

    const memberSet = new Set(plan.memberIds);

    const months: RetentionCohortMonth[] = [];
    for (let offset = 0; offset <= retentionMonths; offset += 1) {
      const month = addMonths(plan.cohortMonth, offset);
      const monthStart = monthStartOf(month);

      if (month >= currentMonth) {
        months.push({
          offset,
          month,
          active: null,
          rate: null,
          reason: "This month has not finished yet.",
        });
        continue;
      }

      // Strictly greater: tracking that began AT the first instant of the
      // month covered the whole month. Only a start inside the month makes it
      // partially covered.
      if (!eventLogFrom || eventLogFrom > monthStart) {
        months.push({
          offset,
          month,
          active: null,
          rate: null,
          reason: eventLogFrom
            ? "Activity tracking began part-way through this month."
            : "No tracked activity has been recorded yet.",
        });
        continue;
      }

      // A month that STARTS before the cutoff is not measurable, including
      // one that merely straddles it: the surviving events would describe
      // only the part of the month that has not been purged yet.
      if (monthStart < retentionCutoff) {
        const nextMonthStart = monthStartOf(addMonths(month, 1));
        months.push({
          offset,
          month,
          active: null,
          rate: null,
          reason:
            nextMonthStart <= retentionCutoff
              ? "Activity records for this month are past the retention window."
              : "Activity records for part of this month are past the retention window, so the survivors would describe only part of it.",
        });
        continue;
      }

      const activeIds = activeByMonth.get(month);
      let active = 0;
      if (activeIds) {
        for (const id of activeIds) {
          if (memberSet.has(id)) active += 1;
        }
      }

      months.push({
        offset,
        month,
        active,
        rate: publishableRate(active, plan.memberIds.length),
        reason: null,
      });
    }

    cohorts.push({
      cohortMonth: plan.cohortMonth,
      members: plan.memberIds.length,
      months,
    });
  }

  if (suppressed > 0) {
    notes.push(
      `${suppressed} registration month${suppressed === 1 ? " is" : "s are"} withheld below the ${minCohort}-member cohort minimum.`,
    );
  }

  return { cohorts, suppressed, notes };
}

// === ACTIVITY COVERAGE ===================================================

/**
 * The day behavioural tracking shipped (commit 654d232). Coverage is measured
 * from a fixed start, not only from `min(occurredAt)`: that minimum moves
 * forward every time the retention sweep deletes the oldest events, which
 * would silently shrink what the log claims to cover.
 */
export const ENGAGEMENT_TRACKING_START = new Date("2026-12-12T00:00:00.000Z");

/**
 * The moment the event log can speak from.
 *
 * The fixed tracking start wins over a LATER first event, so purging old rows
 * cannot move coverage forward. An EARLIER first event (a backfilled history)
 * is honoured, because the log genuinely covers it. `null` means no tracked
 * activity exists at all.
 */
export function resolveEventLogFrom(firstOccurredAt: Date | null): Date | null {
  if (!firstOccurredAt) return null;
  return firstOccurredAt < ENGAGEMENT_TRACKING_START
    ? firstOccurredAt
    : ENGAGEMENT_TRACKING_START;
}

/** Bound on the activity aggregation, so a huge cohort cannot run forever. */
const RETENTION_QUERY_TIMEOUT_MS = 15_000;

/**
 * The tracked-active members of the planned cohorts, grouped by UTC month.
 *
 * The aggregation happens IN SQL: one row per (member, month) comes back,
 * instead of every event for every cohort member being shipped to the app and
 * bucketed in memory. The cohort is a CTE of member ids, so the events table
 * is joined against it rather than filtered by a giant IN list, and the query
 * runs under a statement_timeout inside its transaction.
 */
export async function loadActiveActivityByMonth(
  plans: CohortMonthPlan[],
  earliestStart: Date,
  now: Date,
): Promise<Map<string, Set<string>>> {
  const memberIds = [...new Set(plans.flatMap((plan) => plan.memberIds))];
  const activeByMonth = new Map<string, Set<string>>();
  if (memberIds.length === 0) return activeByMonth;

  const rows = await prisma.$transaction(async (tx) => {
    // SET LOCAL through set_config(): a parameter cannot be used in a SET
    // statement, and `true` scopes the setting to this transaction only.
    await tx.$queryRaw(
      Prisma.sql`SELECT set_config('statement_timeout', ${String(RETENTION_QUERY_TIMEOUT_MS)}, true)`,
    );
    return tx.$queryRaw<Array<{ userId: string; monthStart: Date | string }>>(
      Prisma.sql`
        WITH cohort(user_id) AS (
          VALUES ${Prisma.join(memberIds.map((id) => Prisma.sql`(${id}::text)`))}
        )
        SELECT DISTINCT
          e."userId" AS "userId",
          date_trunc('month', e."occurredAt") AS "monthStart"
        FROM cohort c
        JOIN "EngagementEvent" e ON e."userId" = c.user_id
        WHERE e."occurredAt" >= ${earliestStart}
          AND e."occurredAt" < ${now}
          AND e."eventName" IN (${Prisma.join([...ACTIVITY_EVENT_NAMES])})
      `,
    );
  });

  for (const row of rows) {
    // Prisma stores occurredAt as a UTC timestamp, so date_trunc('month') is
    // already the UTC month; there is no session-timezone conversion here.
    const month = monthKeyOf(new Date(row.monthStart));
    const bucket = activeByMonth.get(month);
    if (bucket) bucket.add(row.userId);
    else activeByMonth.set(month, new Set([row.userId]));
  }

  return activeByMonth;
}

// === THE SERVICE =========================================================

export const RETENTION_METRICS_CACHE_KEY = "retention:metrics:v1";
export const RETENTION_METRICS_CACHE_TTL_SECONDS = 300;

export interface RetentionMetricsOptions {
  /** Tests and one-off audits bypass the shared cache with `false`. */
  useCache?: boolean;
}

/** Drops the cached answer (after a fixture change, or a manual recompute). */
export async function invalidateRetentionMetricsCache(): Promise<void> {
  try {
    await redis.del(RETENTION_METRICS_CACHE_KEY);
  } catch (error) {
    logger.warn({ err: error }, "Retention metrics cache could not be invalidated");
  }
}

/**
 * Computes the staff funnel and retention metrics.
 *
 * This is the only entry point. The route calls it; nothing else computes a
 * funnel or a retention figure anywhere in the codebase.
 *
 * The answer is cached for five minutes and always carries `computedAt`, so
 * the console can say when the figures were true instead of implying they are
 * live. A cache or Redis failure degrades to computing directly; it never
 * turns into an empty or invented figure.
 */
export async function computeRetentionMetrics(
  now: Date = new Date(),
  options: RetentionMetricsOptions = {},
): Promise<RetentionMetricsResult> {
  const useCache = options.useCache ?? true;

  if (useCache) {
    try {
      const cached = await redis.get(RETENTION_METRICS_CACHE_KEY);
      if (cached) return JSON.parse(cached) as RetentionMetricsResult;
    } catch (error) {
      logger.warn({ err: error }, "Retention metrics cache unavailable; computing directly");
    }
  }

  const minBase = env.RETENTION_METRICS_MIN_BASE;
  const minCohort = env.RETENTION_METRICS_MIN_COHORT;
  const cohortMonths = env.RETENTION_METRICS_COHORT_MONTHS;
  const retentionMonths = env.RETENTION_METRICS_RETENTION_MONTHS;

  const members: MemberWithJourney[] = await loadMemberFacts();

  const journeys: RetentionJourney[] = [
    buildJourney("CLIENT", members, minBase),
    buildJourney("FREELANCER", members, minBase),
  ];

  const plans = cohortMonthPlan(now, cohortMonths, members);

  const earliestMonth = plans[0]?.cohortMonth;
  const earliestStart = earliestMonth ? monthStartOf(earliestMonth) : now;

  const [eventLogFrom, activeByMonth] = await Promise.all([
    prisma.engagementEvent.aggregate({
      _min: { occurredAt: true },
    }),
    loadActiveActivityByMonth(plans, earliestStart, now),
  ]);

  const { cohorts, suppressed, notes } = buildCohorts({
    plans,
    activeByMonth,
    now,
    minCohort,
    retentionMonths,
    eventLogFrom: resolveEventLogFrom(eventLogFrom._min.occurredAt ?? null),
    eventRetentionMonths: env.ENGAGEMENT_EVENT_RETENTION_MONTHS,
  });

  const allNotes = [...notes];
  for (const journey of journeys) {
    if (journey.suppressionReason) allNotes.push(journey.suppressionReason);
  }
  if (journeys.every((journey) => !journey.published) && cohorts.length === 0) {
    allNotes.push(
      "No funnel or retention figure is published yet. These metrics need a real-member cohort; they are never estimated, and nothing here is shown on the public site.",
    );
  }

  logger.info(
    {
      asOf: now.toISOString(),
      journeys: journeys.map((journey) => ({
        role: journey.role,
        published: journey.published,
        members: journey.members,
      })),
      cohorts: cohorts.length,
      suppressedCohorts: suppressed,
    },
    "Retention metrics computed",
  );

  const result: RetentionMetricsResult = {
    asOf: now.toISOString(),
    computedAt: now.toISOString(),
    thresholds: { minBase, minCohort },
    coverage: {
      eventLogFrom: eventLogFrom._min.occurredAt
        ? resolveEventLogFrom(eventLogFrom._min.occurredAt)?.toISOString() ?? null
        : null,
      cohortMonths,
      retentionMonths,
    },
    journeys,
    cohorts,
    suppressedCohorts: suppressed,
    notes: allNotes,
  };

  if (useCache) {
    try {
      await redis.set(
        RETENTION_METRICS_CACHE_KEY,
        JSON.stringify(result),
        "EX",
        RETENTION_METRICS_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      logger.warn({ err: error }, "Retention metrics cache could not be stored");
    }
  }

  return result;
}
