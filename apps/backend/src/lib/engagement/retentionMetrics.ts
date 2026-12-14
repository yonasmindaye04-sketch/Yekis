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
//     withheld entirely rather than rounded into existence.
//
// THE RULES THIS SERVICE ENFORCES
//   * ONE source. This file is the only code that may produce a funnel or a
//     retention figure. There is no second code path that can produce a
//     different version of the same metric.
//   * REAL MEMBERS ONLY. The same eligibility filter as the event log and the
//     proof statistics: staff, guest contacts, suspended accounts, seeded/demo
//     identities and automated test addresses are excluded before counting.
//   * AGGREGATE ONLY. No member id, name, email or transaction reference
//     leaves this module.
//   * THRESHOLD PER FIGURE. A population below the minimum is withheld and the
//     surface explains why, instead of presenting a handful of accounts as if
//     they were a trend.
//   * HONEST COVERAGE. A month that the event log did not cover, or whose
//     records have passed the retention window, is marked as not measurable
//     rather than reported as zero.
//   * DATED. Every figure carries the moment it was computed.
//
// See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
// ==========================================================================

import type { UserRole } from "@prisma/client";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { eligibleMemberWhere, lifecycleRolesFor, type LifecycleRole } from "./eligibility.js";
import { ACTIVITY_EVENT_NAMES } from "./events.js";
import { hasMarketplaceValueFacts } from "./lifecycle.js";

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
 *                     or published a gig (freelancer)
 *   TRANSACTED        the member signed a contract with a real counterparty
 *   COMPLETED         a milestone of that contract was released and paid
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
  COMPLETED: "Milestone completed",
};

const JOURNEY_LABELS: Record<LifecycleRole, string> = {
  CLIENT: "Client journey",
  FREELANCER: "Freelancer journey",
};

// === PURE HELPERS ========================================================

/** The UTC calendar month a timestamp belongs to, as "YYYY-MM". */
export function monthKeyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The first instant of a "YYYY-MM" month. */
export function monthStartOf(monthKey: string): Date {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, 1));
}

/** The first instant of the month `offset` months after `monthKey`. */
export function addMonths(monthKey: string, offset: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 + offset, 1));
  return monthKeyOf(shifted);
}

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
}

/**
 * Applies the publication threshold to a ladder.
 *
 * Either the whole ladder is published or none of it is: a ladder that shows
 * "registered" but hides "contract signed" because the second number was
 * small would invite the reader to draw the missing conclusion themselves.
 */
export function publishFunnel(
  counts: FunnelCounts,
  minBase: number,
): { steps: RetentionFunnelStep[]; published: boolean; base: number } {
  const base = counts.REGISTERED;
  const published = passesBaseThreshold(base, minBase);

  const steps = FUNNEL_STEPS.map((key) => ({
    key,
    label: FUNNEL_STEP_LABELS[key],
    members: published ? counts[key] : null,
    rate: published ? publishableRate(counts[key], base) : null,
  }));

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
  thresholds: {
    /** Minimum population before a funnel ladder is published. */
    minBase: number;
    /** Minimum members in a registration month before its cohort is published. */
    minCohort: number;
  };
  coverage: {
    /** The first tracked activity on record, or null when there is none. */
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
  /** The member signed a contract as the client, with a real counterparty. */
  contractClient: boolean;
  /** The member signed a contract as the freelancer, with a real counterparty. */
  contractFreelancer: boolean;
  /** A milestone of the member's client contract was released. */
  completedClient: boolean;
  /** A milestone of the member's freelancer contract was released. */
  completedFreelancer: boolean;
  jobsPosted: number;
  proposalsToRealClients: number;
  gigs: number;
  jobsCompleted: number;
}

const MEMBER_SELECT = {
  id: true,
  role: true,
  createdAt: true,
  emailVerifiedAt: true,
  emailVerified: true,
  phoneVerifiedAt: true,
  cachedKycStatus: true,
  totalJobsPosted: true,
  totalJobsCompleted: true,
  _count: { select: { proposals: true, gigsOwned: true, jobsPosted: true } },
} as const;

/**
 * The facts about one member, used by both the funnel and the cohorts.
 *
 * The counterpart-sensitive facts (a proposal to a real client's job, a
 * contract with a real counterparty) are resolved in the database rather than
 * from cached counters, for the same reason the proof statistics require both
 * parties of a milestone to be real members: a false positive puts a test
 * transaction into a published figure.
 *
 * The member set is read once, in one query, and every figure is derived from
 * it in memory. A grouped count per step would mean a dozen round trips and
 * a dozen chances for two queries to disagree.
 */
async function loadMemberFacts(): Promise<MemberFacts[]> {
  const [members, proposalFreelancers, contractClients, contractFreelancers, releasedContracts] =
    await Promise.all([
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
      prisma.contract.groupBy({
        by: ["clientId"],
        where: {
          client: eligibleMemberWhere(),
          freelancer: eligibleMemberWhere(),
        },
      }),
      prisma.contract.groupBy({
        by: ["freelancerId"],
        where: {
          client: eligibleMemberWhere(),
          freelancer: eligibleMemberWhere(),
        },
      }),
      prisma.milestone.groupBy({
        by: ["contractId"],
        where: {
          escrowState: "RELEASED",
          contract: {
            client: eligibleMemberWhere(),
            freelancer: eligibleMemberWhere(),
          },
        },
      }),
    ]);

  const proposalSet = new Set(proposalFreelancers.map((row) => row.freelancerId));
  const contractClientSet = new Set(contractClients.map((row) => row.clientId));
  const contractFreelancerSet = new Set(contractFreelancers.map((row) => row.freelancerId));

  const completedContracts = releasedContracts.length
    ? await prisma.contract.findMany({
        where: { id: { in: releasedContracts.map((row) => row.contractId) } },
        select: { clientId: true, freelancerId: true },
      })
    : [];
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
    jobsPosted: Math.max(member.totalJobsPosted, member._count.jobsPosted),
    proposalsToRealClients: proposalSet.has(member.id) ? 1 : 0,
    gigs: member._count.gigsOwned,
    jobsCompleted: member.totalJobsCompleted,
  }));
}

interface MemberWithJourney extends MemberFacts {}

/** The ladder counts for one journey role. */
function buildJourney(role: LifecycleRole, members: MemberWithJourney[]): RetentionJourney {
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

  const minBase = env.RETENTION_METRICS_MIN_BASE;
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

  const retentionCutoff = new Date(now);
  retentionCutoff.setUTCMonth(
    retentionCutoff.getUTCMonth() - Math.max(1, params.eventRetentionMonths),
  );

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

      if (!eventLogFrom || eventLogFrom >= monthStart) {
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

      const nextMonthStart = monthStartOf(addMonths(month, 1));
      if (nextMonthStart <= retentionCutoff) {
        months.push({
          offset,
          month,
          active: null,
          rate: null,
          reason: "Activity records for this month are past the retention window.",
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

// === THE SERVICE =========================================================

/**
 * Computes the staff funnel and retention metrics.
 *
 * This is the only entry point. The route calls it; nothing else computes a
 * funnel or a retention figure anywhere in the codebase.
 *
 * The cost is one scan of the eligible member set plus four grouped counts,
 * and it happens on demand rather than on a schedule: there is no snapshot
 * table for these figures, so there is nothing that can fall out of step with
 * the source rows it was computed from.
 */
export async function computeRetentionMetrics(
  now: Date = new Date(),
): Promise<RetentionMetricsResult> {
  const minBase = env.RETENTION_METRICS_MIN_BASE;
  const minCohort = env.RETENTION_METRICS_MIN_COHORT;
  const cohortMonths = env.RETENTION_METRICS_COHORT_MONTHS;
  const retentionMonths = env.RETENTION_METRICS_RETENTION_MONTHS;

  const members: MemberWithJourney[] = await loadMemberFacts();

  const journeys: RetentionJourney[] = [
    buildJourney("CLIENT", members),
    buildJourney("FREELANCER", members),
  ];

  const plans = cohortMonthPlan(now, cohortMonths, members);

  const earliestMonth = plans[0]?.cohortMonth;
  const earliestStart = earliestMonth ? monthStartOf(earliestMonth) : now;

  const [eventLogFrom, events] = await Promise.all([
    prisma.engagementEvent.aggregate({
      _min: { occurredAt: true },
    }),
    prisma.engagementEvent.findMany({
      where: {
        userId: { in: plans.flatMap((plan) => plan.memberIds) },
        occurredAt: { gte: earliestStart, lt: now },
        // Activity is what the MEMBER did. An event that happened to them (a
        // proposal they received, a contract the other side signed, a dispute
        // staff resolved) is not activity and must not keep their retention
        // clock running - and registration is not "coming back" either, it is
        // the start of the journey.
        eventName: { in: [...ACTIVITY_EVENT_NAMES] },
      },
      select: { userId: true, occurredAt: true },
    }),
  ]);

  const activeByMonth = new Map<string, Set<string>>();
  for (const event of events) {
    const month = monthKeyOf(event.occurredAt);
    const bucket = activeByMonth.get(month);
    if (bucket) bucket.add(event.userId);
    else activeByMonth.set(month, new Set([event.userId]));
  }

  const { cohorts, suppressed, notes } = buildCohorts({
    plans,
    activeByMonth,
    now,
    minCohort,
    retentionMonths,
    eventLogFrom: eventLogFrom._min.occurredAt ?? null,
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

  return {
    asOf: now.toISOString(),
    thresholds: { minBase, minCohort },
    coverage: {
      eventLogFrom: eventLogFrom._min.occurredAt?.toISOString() ?? null,
      cohortMonths,
      retentionMonths,
    },
    journeys,
    cohorts,
    suppressedCohorts: suppressed,
    notes: allNotes,
  };
}
