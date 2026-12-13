// === LIFECYCLE DERIVATION =================================================
//
// Pure functions. The database scan lives in lifecycle.service.ts; everything
// that decides WHICH stage a person is in is here, so it can be tested with a
// clock and nothing else.
//
// THE STAGES
//   SIGNED_UP   registered, has not started onboarding
//   ONBOARDING  started a step (verified an address, began KYC, edited profile)
//   ACTIVE      has produced or consumed real marketplace value
//   DORMANT     no tracked activity for LIFECYCLE_DORMANT_AFTER_DAYS
//   LAPSED      no tracked activity for LIFECYCLE_LAPSED_AFTER_DAYS
//   SUNSET      the lapse sequence is over; no more lifecycle mail
//
// DORMANT and LAPSED are about RECENCY, not about value: a freelancer with ten
// completed contracts who has not opened the app in three months is exactly
// the person a win-back message is for.
// ==========================================================================

import type { LifecycleRole } from "./eligibility.js";

export const LIFECYCLE_STAGES = [
  "SIGNED_UP",
  "ONBOARDING",
  "ACTIVE",
  "DORMANT",
  "LAPSED",
  "SUNSET",
] as const;

export type LifecycleStageName = (typeof LIFECYCLE_STAGES)[number];

/** Stages in which the person is still around; a return from these resets the budget. */
export const ACTIVE_STAGES: ReadonlySet<LifecycleStageName> = new Set([
  "SIGNED_UP",
  "ONBOARDING",
  "ACTIVE",
]);

export interface LifecycleThresholds {
  dormantAfterDays: number;
  lapsedAfterDays: number;
  sunsetAfterDays: number;
}

export interface LifecycleSignals {
  createdAt: Date;
  lastActiveAt: Date | null;
  /** At least one step of onboarding has been started. */
  onboardingStarted: boolean;
  /** At least one real marketplace action has happened. */
  firstValue: boolean;
  /** Set once the lapse sequence has been spent. */
  sunsetAt: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / DAY_MS;
}

/**
 * The stage implied by the facts, at `now`.
 *
 * `sunsetAt` is terminal for messaging even if the account later becomes
 * active: the stage still reports ACTIVE so the product can greet them, but
 * the caller keeps the sunset flag and does not buy them another sequence
 * unless they take a real action (see lifecycle.service.ts).
 */
export function deriveLifecycleStage(
  signals: LifecycleSignals,
  now: Date,
  thresholds: LifecycleThresholds,
): LifecycleStageName {
  const lastActivity = signals.lastActiveAt ?? signals.createdAt;
  const idleDays = daysBetween(lastActivity, now);

  if (signals.sunsetAt && idleDays >= thresholds.dormantAfterDays) {
    return "SUNSET";
  }
  if (idleDays >= thresholds.lapsedAfterDays) return "LAPSED";
  if (idleDays >= thresholds.dormantAfterDays) return "DORMANT";
  if (signals.firstValue) return "ACTIVE";
  if (signals.onboardingStarted) return "ONBOARDING";
  return "SIGNED_UP";
}

/** Whether a stage means the person is currently present. */
export function isActiveStage(stage: LifecycleStageName): boolean {
  return ACTIVE_STAGES.has(stage);
}

/**
 * The marketplace facts (no event log) that mean this journey produced or
 * consumed real value.
 *
 * ONE DEFINITION, TWO CALLERS. The lifecycle scan uses it to decide whether a
 * member is ACTIVE, and the staff retention metrics use it to decide whether a
 * member reached the "marketplace action" step of the funnel. If the two
 * disagreed, the console would report a funnel the platform does not believe.
 *
 * The facts are role-aware: posting a job does not make a freelancer's side
 * active, and finishing a job does not make a client's side active.
 */
export interface MarketplaceValueFacts {
  totalJobsPosted: number;
  totalJobsCompleted: number;
  proposalCount: number;
  gigCount: number;
}

export function hasMarketplaceValueFacts(
  role: LifecycleRole,
  facts: MarketplaceValueFacts,
): boolean {
  if (role === "CLIENT") {
    return facts.totalJobsPosted > 0;
  }
  return (
    facts.totalJobsCompleted > 0 ||
    facts.proposalCount > 0 ||
    facts.gigCount > 0
  );
}

/**
 * Whether a lapse sequence has run its course.
 *
 * Two independent ceilings, because either alone is a bad rule:
 *   - the message budget, so a member is never mailed forever; and
 *   - a hard age, so a member who never triggers the sequence (already
 *     dormant when the feature shipped) still gets retired eventually.
 */
export function shouldSunset(params: {
  stage: LifecycleStageName;
  idleDays: number;
  lapseMessageCount: number;
  maxMessagesPerLapse: number;
  sunsetAfterDays: number;
}): boolean {
  if (params.stage === "SUNSET") return true;
  if (params.idleDays >= params.sunsetAfterDays) return true;
  return params.lapseMessageCount >= params.maxMessagesPerLapse;
}

/** Safe conversion for a stage read back from the database as a string. */
export function toLifecycleStage(value: string): LifecycleStageName {
  return (LIFECYCLE_STAGES as readonly string[]).includes(value)
    ? (value as LifecycleStageName)
    : "SIGNED_UP";
}
