// === ENGAGEMENT EVENT TRACKING ============================================
//
// One append-only row per thing a member actually did. This module is
// deliberately boring and non-blocking:
//
//   * `track()` returns void and NEVER throws. It is called from request
//     handlers after their transaction has committed; a failed analytics write
//     must not turn a successful proposal into a 500.
//   * It MUST be called AFTER the business transaction commits. Writing
//     inside a transaction both holds the transaction open on a second
//     database round trip and can record an event for work that rolled back.
//   * Writes are for real members only. Staff, guest contacts, suspended and
//     demo/test accounts are skipped (see eligibility.ts).
//   * The lastActiveAt mirror on User is throttled through Redis, so a member
//     clicking around does not produce a write per click.
//
// Event names are a closed union. Adding one is a code change, which is the
// point: an unknown free-text event name makes every later aggregate
// uncountable.
//
// TWO AXES, NOT ONE
//
// * ROLE: whether the event happened under the client side, the freelancer
//   side, or neither. A role-specific event MUST name the side it happened
//   under. An event stored as "BOTH" counts for both journeys, which is
//   wrong for anything that only one side can do.
// * ACTIVITY: whether the event was caused by the member's own action.
//   A proposal RECEIVED by a client is something that happened to them; it is
//   not activity, and it must not keep their retention clock running.
// ==========================================================================

import type { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../prisma.js";
import { redis } from "../redis.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { type MembershipFacts, isEligibleMember } from "./eligibility.js";

// The vocabulary itself lives in a dependency-free module so that tests and
// the call-site guard can read it without opening a database connection.
export {
  ACTIVITY_EVENTS,
  ACTIVITY_EVENT_NAMES,
  ENGAGEMENT_EVENT_NAMES,
  ROLE_SPECIFIC_EVENT_NAMES,
  ROLE_SPECIFIC_EVENT_ROLES,
  SHARED_EVENT_NAMES,
  isActivityEvent,
  isEngagementEventName,
} from "./eventNames.js";
export type {
  EngagementEventName,
  EventRole,
  RoleSpecificEventName,
  SharedEventName,
} from "./eventNames.js";

import {
  ROLE_SPECIFIC_EVENT_ROLES,
  isActivityEvent,
  isEngagementEventName,
  type EngagementEventName,
  type EventRole,
  type RoleSpecificEventName,
  type SharedEventName,
} from "./eventNames.js";

interface TrackInputBase {
  userId: string;
  /**
   * Small, non-PII context (ids, enums). Keys that look like personal data are
   * dropped before the write; see `sanitizeMetadata`.
   */
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

/**
 * The role-specific events name the side they happened under; the shared
 * events may carry the account's role (including "BOTH") or none at all.
 */
export type TrackInput =
  | (TrackInputBase & {
      eventName: RoleSpecificEventName;
      role: EventRole;
    })
  | (TrackInputBase & {
      eventName: SharedEventName;
      role?: UserRole;
    });

const ELIGIBILITY_CACHE_TTL_SECONDS = 60 * 60;
const METADATA_KEY_LIMIT = 20;
const METADATA_STRING_LIMIT = 200;

/**
 * The only metadata keys an event may carry.
 *
 * An ALLOWLIST per event, not a denylist of PII-looking words. The old
 * pattern dropped useful, harmless keys (`statusCode`, `documentType`) while
 * letting anything else through unchecked, including values it never
 * inspected. Naming the permitted keys per event means an unlisted key is
 * never written at all, whatever it is called and whatever it contains.
 *
 * An event with no entry stores NO metadata. That is deliberate for the
 * identity events: a KYC submission does not need to record the document
 * type in the behavioural log.
 */
export const EVENT_METADATA_ALLOWED_KEYS: Readonly<Record<string, readonly string[]>> = {
  "contract.created": ["contractId", "jobId"],
  "contract.executed": ["contractId"],
  "dispute.raised": ["disputeId", "milestoneId", "category"],
  "dispute.resolved": ["disputeId", "outcome"],
  "milestone.funded": ["milestoneId", "contractId"],
  "milestone.submitted": ["milestoneId"],
  "milestone.accepted": ["milestoneId", "freelancerId"],
  "gig.created": ["gigId", "category"],
  "gig.ordered": ["gigOrderId", "gigId"],
  "gig.delivered": ["gigOrderId"],
  "gig.accepted": ["gigOrderId"],
  "job.posted": ["jobId", "category"],
  "proposal.submitted": ["jobId", "proposalId"],
  "proposal.received": ["jobId", "proposalId"],
  "proposal.accepted": ["jobId", "proposalId", "contractId"],
  "profile.updated": ["profileCompleteness"],
  "review.submitted": ["reviewId", "contractId", "rating"],
  "kyc.started": [],
  "kyc.submitted": [],
  "kyc.verified": [],
};

/** The domain an erased account's address is rewritten into. */
const ERASED_EMAIL_SUFFIX = "@erased.invalid";

/** Counter keys read by the ops console and by alerts. */
export const ENGAGEMENT_COUNTERS = {
  trackableCheckFailed: "engagement:counter:trackable-check-failed",
  roleRejected: "engagement:counter:role-rejected",
} as const;

const COUNTER_TTL_SECONDS = 24 * 60 * 60;

/**
 * Counts a failure that would otherwise disappear.
 *
 * The counter is a Redis key so the number can be read without a log search;
 * the log line is the record that survives when Redis is the thing that is
 * broken.
 */
async function incrementCounter(key: string): Promise<void> {
  try {
    const total = await redis.incr(key);
    if (total === 1) await redis.expire(key, COUNTER_TTL_SECONDS);
  } catch {
    // Best effort: the log line below is the fallback record.
  }
}

/**
 * Fire-and-forget entry point. Safe to call from any handler; the promise is
 * consumed here and every failure is logged at debug level.
 */
export function track(input: TrackInput): void {
  void recordEvent(input).catch((error) => {
    logger.debug(
      { err: error, eventName: input.eventName },
      "Engagement event was not recorded",
    );
  });
}

/**
 * Awaitable variant, for tests and for the rare worker that wants to know the
 * write happened. Still never rejects: it returns false instead.
 */
export async function recordEvent(input: TrackInput): Promise<boolean> {
  try {
    if (!input.userId || !isEngagementEventName(input.eventName)) return false;

    let trackable: boolean;
    try {
      trackable = await isTrackable(input.userId);
    } catch (error) {
      // The eligibility read threw. The event is dropped, but the failure is
      // counted and logged: it used to vanish into the catch-all below, so a
      // systematically broken eligibility check looked exactly like "no
      // activity" - a crash in isEligibleMember (a null address, for
      // instance) silently dropped every event for that account.
      await incrementCounter(ENGAGEMENT_COUNTERS.trackableCheckFailed);
      logger.warn(
        { err: error, userId: input.userId, eventName: input.eventName },
        "Engagement trackable check failed",
      );
      return false;
    }
    if (!trackable) return false;

    // The eligibility answer is cached for up to an hour; erasure is not. An
    // account erased inside that window must not gain one more behavioural
    // row, so the erased marker is re-read directly before EVERY write. It is
    // a primary-key lookup, not another eligibility evaluation.
    if (await isErasedAccount(input.userId)) return false;

    const resolved = await resolveEventRole(input);
    if (!resolved.ok) {
      await incrementCounter(ENGAGEMENT_COUNTERS.roleRejected);
      logger.warn(
        {
          userId: input.userId,
          eventName: input.eventName,
          role: input.role ?? null,
          reason: resolved.reason,
        },
        "Engagement event refused: the role does not match the event",
      );
      return false;
    }
    const role = resolved.role;

    const occurredAt = input.occurredAt ?? new Date();

    await prisma.engagementEvent.create({
      data: {
        userId: input.userId,
        role,
        eventName: input.eventName,
        metadata: sanitizeMetadata(input.metadata, input.eventName) as Prisma.InputJsonValue,
        occurredAt,
      },
    });

    // Only the member's own actions move the activity clock. A passive event
    // is still recorded (the journey logic needs it), but it must not keep a
    // member who has not shown up looking active.
    if (isActivityEvent(input.eventName)) {
      await touchLastActive(input.userId, occurredAt);
    }
    return true;
  } catch (error) {
    logger.warn(
      { err: error, eventName: input.eventName, userId: input.userId },
      "Engagement event write failed",
    );
    return false;
  }
}

/**
 * Decides which role the event is stored under.
 *
 * A role-specific event MUST name the side it happened under. "BOTH" is
 * refused: an event that belongs to one side and is stored as "BOTH" counts
 * for both journeys, which is how a client's hire shows up in the
 * freelancer funnel.
 */
async function resolveEventRole(
  input: TrackInput,
): Promise<{ ok: true; role: UserRole } | { ok: false; reason: string }> {
  const spec = (ROLE_SPECIFIC_EVENT_ROLES as Record<string, readonly EventRole[]>)[
    input.eventName
  ];

  if (spec) {
    const role = input.role;
    if (!role) return { ok: false, reason: "role_missing" };
    if (role === "BOTH") return { ok: false, reason: "role_both" };
    if (!spec.includes(role)) return { ok: false, reason: "role_wrong_side" };
    return { ok: true, role };
  }

  if (input.role) return { ok: true, role: input.role };

  // A shared event without an explicit role is stored under the account's
  // own role, which may be "BOTH".
  const stored = (
    await prisma.user.findUnique({
      where: { id: input.userId },
      select: { role: true },
    })
  )?.role;

  return stored ? { ok: true, role: stored } : { ok: false, reason: "account_unknown" };
}

/**
 * Keeps only the keys this event is allowed to carry, and caps the remaining
 * values so a caller cannot store a whole document.
 */
export function sanitizeMetadata(
  metadata: Record<string, unknown> | undefined,
  eventName?: string,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;

  const allowed = new Set(
    (eventName ? EVENT_METADATA_ALLOWED_KEYS[eventName] : undefined) ?? [],
  );
  const out: Record<string, unknown> = {};
  let kept = 0;

  for (const [key, value] of Object.entries(metadata)) {
    if (kept >= METADATA_KEY_LIMIT) break;
    if (!allowed.has(key)) continue;

    if (value === null || value === undefined) continue;

    if (typeof value === "string") {
      out[key] = value.slice(0, METADATA_STRING_LIMIT);
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .filter((item) =>
          typeof item === "string" ||
          typeof item === "number" ||
          typeof item === "boolean",
        )
        .slice(0, 20)
        .map((item) =>
          typeof item === "string" ? item.slice(0, METADATA_STRING_LIMIT) : item,
        );
    } else {
      // Nested objects are deliberately not stored: that is where a caller
      // would accidentally pass a whole Prisma row.
      continue;
    }
    kept += 1;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Whether the account has already been erased.
 *
 * Uncached by design: the whole point is to catch an erasure that happened
 * after the eligibility answer was cached.
 */
async function isErasedAccount(userId: string): Promise<boolean> {
  const erased = await prisma.user.findFirst({
    where: { id: userId, email: { endsWith: ERASED_EMAIL_SUFFIX } },
    select: { id: true },
  });
  return erased !== null;
}

/** Whether tracking is allowed for this account, cached for an hour. */
async function isTrackable(userId: string): Promise<boolean> {
  const cacheKey = `engagement:eligible:${userId}`;

  try {
    const cached = await redis.get(cacheKey);
    if (cached === "1") return true;
    if (cached === "0") return false;
  } catch {
    // A Redis outage must not stop the event log; fall through to Postgres.
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      staffRole: true,
      isGuestContact: true,
      isSuspended: true,
    },
  });

  const eligible = user
    ? isEligibleMember({
        email: user.email,
        staffRole: user.staffRole ?? null,
        isGuestContact: user.isGuestContact,
        isSuspended: user.isSuspended,
      })
    : false;

  try {
    await redis.set(
      cacheKey,
      eligible ? "1" : "0",
      "EX",
      ELIGIBILITY_CACHE_TTL_SECONDS,
    );
  } catch {
    // Cache is best effort.
  }

  return eligible;
}

/**
 * Mirrors the newest activity onto User.lastActiveAt at most once per
 * ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES per user.
 *
 * Redis is the lock. When it is unavailable the write is skipped rather than
 * performed unthrottled: a Procrustean fix that turns a cache outage into an
 * UPDATE per click is worse than a slightly stale timestamp, and the lifecycle
 * scan also reads the event log directly.
 *
 * The stamp never moves BACKWARDS. A late-arriving event (a delayed write, an
 * import) must not make an active member look dormant; the update therefore
 * only fires when the stored value is older than the event.
 */
async function touchLastActive(userId: string, occurredAt: Date): Promise<void> {
  const throttleMs =
    Math.max(1, env.ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES) * 60_000;

  try {
    const won = await redis.set(
      `engagement:last-active:${userId}`,
      "1",
      "PX",
      throttleMs,
      "NX",
    );
    if (won !== "OK") return;
  } catch {
    return;
  }

  try {
    await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: occurredAt } }],
      },
      data: { lastActiveAt: occurredAt },
    });
  } catch (error) {
    logger.debug({ err: error, userId }, "lastActiveAt mirror was not written");
  }
}

/** Exported for tests that need the same facts without hitting Redis. */
export function isEligibleFacts(facts: MembershipFacts): boolean {
  return isEligibleMember(facts);
}
