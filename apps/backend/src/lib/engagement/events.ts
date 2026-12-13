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
// ==========================================================================

import type { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../prisma.js";
import { redis } from "../redis.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { type MembershipFacts, isEligibleMember } from "./eligibility.js";

export const ENGAGEMENT_EVENT_NAMES = [
  // Account and onboarding
  "account.registered",
  "auth.login",
  "email.verified",
  "phone.verified",
  "profile.updated",
  "kyc.started",
  "kyc.submitted",
  "kyc.verified",
  // Marketplace demand side
  "job.posted",
  "proposal.received",
  "proposal.accepted",
  "contract.created",
  "contract.executed",
  "milestone.funded",
  "milestone.submitted",
  "milestone.accepted",
  "dispute.raised",
  "dispute.resolved",
  // Marketplace supply side
  "proposal.submitted",
  "gig.created",
  "gig.ordered",
  "gig.delivered",
  "gig.accepted",
  "review.submitted",
  // Money
  "wallet.topup",
  "wallet.withdrawal",
] as const;

export type EngagementEventName = (typeof ENGAGEMENT_EVENT_NAMES)[number];

const EVENT_NAME_SET: ReadonlySet<string> = new Set(ENGAGEMENT_EVENT_NAMES);

export function isEngagementEventName(
  value: string,
): value is EngagementEventName {
  return EVENT_NAME_SET.has(value);
}

export interface TrackInput {
  userId: string;
  /**
   * The role the action happened under. A BOTH account passes the acting side.
   * Omit it for events that are not role-specific (an email verification);
   * the account's stored role is read once.
   */
  role?: UserRole;
  eventName: EngagementEventName;
  /**
   * Small, non-PII context (ids, enums). Keys that look like personal data are
   * dropped before the write; see `sanitizeMetadata`.
   */
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

const ELIGIBILITY_CACHE_TTL_SECONDS = 60 * 60;
const METADATA_KEY_LIMIT = 20;
const METADATA_STRING_LIMIT = 200;
const PII_KEY_PATTERN =
  /(email|phone|token|password|secret|fullname|firstname|lastname|displayname|bio|address|document|otp|code)/i;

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
    if (!(await isTrackable(input.userId))) return false;

    const role =
      input.role ??
      (
        await prisma.user.findUnique({
          where: { id: input.userId },
          select: { role: true },
        })
      )?.role;
    if (!role) return false;

    const occurredAt = input.occurredAt ?? new Date();

    await prisma.engagementEvent.create({
      data: {
        userId: input.userId,
        role,
        eventName: input.eventName,
        metadata: sanitizeMetadata(input.metadata) as Prisma.InputJsonValue,
        occurredAt,
      },
    });

    await touchLastActive(input.userId, occurredAt);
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
 * Drops anything that could smuggle personal data into the analytics table and
 * caps the remaining values so a caller cannot store a whole document.
 */
export function sanitizeMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;

  const out: Record<string, unknown> = {};
  let kept = 0;

  for (const [key, value] of Object.entries(metadata)) {
    if (kept >= METADATA_KEY_LIMIT) break;
    if (PII_KEY_PATTERN.test(key)) continue;

    if (value === null || value === undefined) continue;

    if (typeof value === "string") {
      out[key] = value.slice(0, METADATA_STRING_LIMIT);
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .filter(
          (item) =>
            typeof item === "string" ||
            typeof item === "number" ||
            typeof item === "boolean",
        )
        .slice(0, 20)
        .map((item) =>
          typeof item === "string" ? item.slice(0, METADATA_STRING_LIMIT) : item,
        );
    } else {
      // Nested objects are deliberately not stored: they are where a caller
      // would accidentally pass a whole Prisma row.
      continue;
    }
    kept += 1;
  }

  return Object.keys(out).length > 0 ? out : undefined;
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
    await prisma.user.update({
      where: { id: userId },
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
