// === LIFECYCLE SERVICE ====================================================
//
// Recomputes the derived lifecycle state for real members and stores it on
// UserLifecycle, one row per (user, role).
//
// WHY A DAILY SCAN RATHER THAN A WRITE ON EVERY EVENT
// A stage is a function of "how long has it been", so it changes with the
// clock even when nothing happens. Deriving it on read would put a scan in a
// request path; deriving it in a daily worker keeps the request path cheap and
// gives the messaging worker a small, indexed table to walk.
//
// This file deliberately contains no messaging. Phase B reads the rows this
// service writes and decides whether to send.
// ==========================================================================

import { Prisma, type UserRole } from "@prisma/client";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { eligibleMemberWhere, lifecycleRolesFor, type LifecycleRole } from "./eligibility.js";
import {
  type LifecycleStageName,
  type LifecycleThresholds,
  deriveLifecycleStage,
  daysBetween,
  hasMarketplaceValueFacts,
  isActiveStage,
  shouldSunset,
} from "./lifecycle.js";
import { isActivityEvent } from "./events.js";

/** Events that mean onboarding has been started. */
const ONBOARDING_EVENTS: ReadonlySet<string> = new Set([
  "email.verified",
  "phone.verified",
  "profile.updated",
  "kyc.started",
  "kyc.submitted",
]);

// Value is counted per journey, not per account. A BOTH account that has
// posted three jobs has a working client side and a freelancer side that has
// never earned anything; telling it "you already know how this works" on the
// freelancer journey would be wrong, and silencing the nudge that would help
// it start is the same mistake in reverse.
const CLIENT_VALUE_EVENTS: ReadonlySet<string> = new Set([
  "job.posted",
  "milestone.funded",
  "gig.ordered",
]);

const FREELANCER_VALUE_EVENTS: ReadonlySet<string> = new Set([
  "proposal.submitted",
  "gig.created",
]);

// Once a contract exists, both sides have transacted. Written with each party's
// own role, so it only reaches the journey it belongs to.
const SHARED_VALUE_EVENTS: ReadonlySet<string> = new Set([
  "contract.created",
  "contract.executed",
  "milestone.submitted",
  "milestone.accepted",
  "gig.delivered",
  "gig.accepted",
  "dispute.raised",
  "dispute.resolved",
]);

/** Whether this journey has produced or consumed real value. */
function hasRoleValue(
  role: LifecycleRole,
  user: LifecycleUserRow,
  roleEvents: readonly LifecycleEventRow[],
): boolean {
  if (roleEvents.some((event) => SHARED_VALUE_EVENTS.has(event.eventName))) {
    return true;
  }

  if (role === "CLIENT") {
    if (roleEvents.some((event) => CLIENT_VALUE_EVENTS.has(event.eventName))) {
      return true;
    }
  } else if (roleEvents.some((event) => FREELANCER_VALUE_EVENTS.has(event.eventName))) {
    return true;
  }

  // The recorded marketplace facts use the SAME predicate the staff retention
  // metrics use, so the console cannot report a funnel the platform does not
  // believe. See `hasMarketplaceValueFacts` in lifecycle.ts.
  return hasMarketplaceValueFacts(role, {
    totalJobsPosted: user.totalJobsPosted,
    totalJobsCompleted: user.totalJobsCompleted,
    proposalCount: user._count.proposals,
    gigCount: user._count.gigsOwned,
  });
}

export interface LifecycleUserRow {
  id: string;
  role: UserRole;
  createdAt: Date;
  lastActiveAt: Date | null;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  profileCompleteness: number;
  totalJobsPosted: number;
  totalJobsCompleted: number;
  _count: { proposals: number; gigsOwned: number };
}

export interface LifecycleEventRow {
  userId: string;
  role: UserRole;
  eventName: string;
  occurredAt: Date;
}

export interface LifecycleRefreshSummary {
  scanned: number;
  updated: number;
  byStage: Record<LifecycleStageName, number>;
  errors: number;
  /** True when the page cap stopped the scan with members still unread. */
  truncated: boolean;
}

const USER_SELECT = {
  id: true,
  role: true,
  createdAt: true,
  lastActiveAt: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  profileCompleteness: true,
  totalJobsPosted: true,
  totalJobsCompleted: true,
  _count: { select: { proposals: true, gigsOwned: true } },
} satisfies Prisma.UserSelect;

export function lifecycleThresholds(): LifecycleThresholds {
  return {
    dormantAfterDays: env.LIFECYCLE_DORMANT_AFTER_DAYS,
    lapsedAfterDays: env.LIFECYCLE_LAPSED_AFTER_DAYS,
    sunsetAfterDays: env.LIFECYCLE_SUNSET_AFTER_DAYS,
  };
}

function emptyStageCounts(): Record<LifecycleStageName, number> {
  return {
    SIGNED_UP: 0,
    ONBOARDING: 0,
    ACTIVE: 0,
    DORMANT: 0,
    LAPSED: 0,
    SUNSET: 0,
  };
}

/** True when an event belongs to a journey: its own role, or shared ("BOTH"). */
function eventBelongsToRole(eventRole: UserRole, role: LifecycleRole): boolean {
  return eventRole === role || eventRole === "BOTH";
}

interface ComputedLifecycle {
  role: LifecycleRole;
  stage: LifecycleStageName;
  stageChangedAt: Date;
  lastActiveAt: Date | null;
  lapseMessageCount: number;
  /** Which lapse this journey is in; a return starts the next one. */
  lapseEpisode: number;
  sunsetAt: Date | null;
}

/**
 * Derives the row for one (user, role) without touching the database. The
 * caller supplies the events it already loaded.
 */
export function computeLifecycle(params: {
  user: LifecycleUserRow;
  role: LifecycleRole;
  events: readonly LifecycleEventRow[];
  previous?: {
    stage: LifecycleStageName;
    stageChangedAt: Date;
    lapseMessageCount: number;
    lapseEpisode: number;
    sunsetAt: Date | null;
  } | null;
  now: Date;
  thresholds?: LifecycleThresholds;
  maxMessagesPerLapse?: number;
}): ComputedLifecycle {
  const thresholds = params.thresholds ?? lifecycleThresholds();
  const maxMessages =
    params.maxMessagesPerLapse ?? env.LIFECYCLE_MAX_MESSAGES_PER_LAPSE;
  const now = params.now;

  const roleEvents = params.events.filter((event) =>
    eventBelongsToRole(event.role, params.role),
  );

  // "Last seen" means the member did something, not that something happened
  // to them. A proposal they received or a contract the other side signed is
  // recorded (the value checks below need it) but must not keep a member who
  // has not shown up looking active - that is what drives dormancy, the
  // win-back sequence and the sunset decision.
  const activityEvents = roleEvents.filter((event) =>
    isActivityEvent(event.eventName),
  );

  // The mirrored column survives the event log's retention sweep, so it is the
  // only recency signal an older account still has once its raw events age out.
  const lastEventAt = activityEvents.reduce<Date | null>((latest, event) => {
    if (!latest || event.occurredAt > latest) return event.occurredAt;
    return latest;
  }, null);
  const lastSeenAt =
    lastEventAt && params.user.lastActiveAt
      ? new Date(Math.max(lastEventAt.getTime(), params.user.lastActiveAt.getTime()))
      : (lastEventAt ?? params.user.lastActiveAt);

  // Facts that predate the event log. Without these an existing member with
  // no post-deploy activity would be filed as "signed up but never started",
  // and Phase B would mail a veteran a welcome-back-for-beginners letter.
  const hasProfile = params.user.profileCompleteness > 0;
  const hasVerifiedContact =
    params.user.emailVerifiedAt !== null || params.user.phoneVerifiedAt !== null;

  const onboardingStarted =
    hasProfile ||
    hasVerifiedContact ||
    roleEvents.some((event) => ONBOARDING_EVENTS.has(event.eventName));

  const firstValue = hasRoleValue(params.role, params.user, roleEvents);

  const stage = deriveLifecycleStage(
    {
      createdAt: params.user.createdAt,
      lastActiveAt: lastSeenAt,
      onboardingStarted,
      firstValue,
      sunsetAt: params.previous?.sunsetAt ?? null,
    },
    now,
    thresholds,
  );

  const lastActivity = lastSeenAt ?? params.user.createdAt;
  const idleDays = daysBetween(lastActivity, now);

  // A return resets the budget and lifts the sunset. A person who comes back
  // and lapses again deserves the same short sequence, not an immediate
  // "we already gave up on you".
  const returned =
    params.previous != null &&
    !isActiveStage(params.previous.stage) &&
    isActiveStage(stage);

  let lapseMessageCount = returned
    ? 0
    : (params.previous?.lapseMessageCount ?? 0);
  let sunsetAt = returned ? null : (params.previous?.sunsetAt ?? null);

  // A return also opens a NEW LAPSE EPISODE. The win-back dedupe keys carry
  // the episode, so the member who lapses a second time is not silenced by
  // the sends of the first lapse. Onboarding keys deliberately have no
  // episode: they stay one nudge per step, ever.
  const lapseEpisode =
    (params.previous?.lapseEpisode ?? 0) + (returned ? 1 : 0);

  if (
    shouldSunset({
      stage,
      idleDays,
      lapseMessageCount,
      maxMessagesPerLapse: maxMessages,
      sunsetAfterDays: thresholds.sunsetAfterDays,
    })
  ) {
    sunsetAt = sunsetAt ?? now;
  }

  const finalStage: LifecycleStageName = sunsetAt ? "SUNSET" : stage;
  const stageChanged =
    params.previous == null || params.previous.stage !== finalStage;

  return {
    role: params.role,
    stage: finalStage,
    stageChangedAt: stageChanged ? now : params.previous!.stageChangedAt,
    lastActiveAt: lastSeenAt,
    lapseMessageCount,
    lapseEpisode,
    sunsetAt,
  };
}

/**
 * Recomputes a page of users. Events and existing lifecycle rows are loaded in
 * one query each, so the scan is O(pages) rather than O(users) queries.
 */
export async function refreshLifecyclesForUsers(
  users: readonly LifecycleUserRow[],
  now: Date = new Date(),
): Promise<{ updated: number; byStage: Record<LifecycleStageName, number>; errors: number }> {
  const byStage = emptyStageCounts();
  if (users.length === 0) return { updated: 0, byStage, errors: 0 };

  const userIds = users.map((user) => user.id);

  // The event log is aggregated IN SQL: one row per (member, role, event
  // name) carrying the latest occurrence, instead of every event the member
  // ever wrote. `computeLifecycle` only ever asks "did this event happen"
  // and "when was the most recent activity", so the grouped rows answer both
  // with a fraction of the transfer.
  const [events, existing] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        userId: string;
        role: UserRole;
        eventName: string;
        occurredAt: Date | string;
      }>
    >(Prisma.sql`
      SELECT e."userId" AS "userId", e."role" AS "role",
             e."eventName" AS "eventName", MAX(e."occurredAt") AS "occurredAt"
      FROM "EngagementEvent" e
      WHERE e."userId" IN (${Prisma.join(userIds)})
      GROUP BY e."userId", e."role", e."eventName"
    `),
    prisma.userLifecycle.findMany({ where: { userId: { in: userIds } } }),
  ]);

  const eventsByUser = new Map<string, LifecycleEventRow[]>();
  for (const event of events) {
    const row: LifecycleEventRow = {
      userId: event.userId,
      role: event.role,
      eventName: event.eventName,
      occurredAt: new Date(event.occurredAt),
    };
    const list = eventsByUser.get(event.userId);
    if (list) list.push(row);
    else eventsByUser.set(event.userId, [row]);
  }

  const existingByKey = new Map<string, (typeof existing)[number]>();
  for (const row of existing) {
    existingByKey.set(`${row.userId}:${row.role}`, row);
  }

  const thresholds = lifecycleThresholds();
  let updated = 0;
  let errors = 0;

  // Compute first, write second. The writes are batched into short
  // transactions rather than one upsert per (user, role) round trip.
  const writes: Array<{
    userId: string;
    role: LifecycleRole;
    computed: ComputedLifecycle;
  }> = [];

  for (const user of users) {
    for (const role of lifecycleRolesFor(user.role)) {
      try {
        const previousRow = existingByKey.get(`${user.id}:${role}`);
        const computed = computeLifecycle({
          user,
          role,
          events: eventsByUser.get(user.id) ?? [],
          previous: previousRow
            ? {
                stage: previousRow.stage as LifecycleStageName,
                stageChangedAt: previousRow.stageChangedAt,
                lapseMessageCount: previousRow.lapseMessageCount,
                lapseEpisode: previousRow.lapseEpisode,
                sunsetAt: previousRow.sunsetAt,
              }
            : null,
          now,
          thresholds,
        });
        writes.push({ userId: user.id, role, computed });
      } catch (error) {
        errors += 1;
        logger.error(
          { err: error, userId: user.id, role },
          "Lifecycle refresh failed for one (user, role)",
        );
      }
    }
  }

  for (let offset = 0; offset < writes.length; offset += UPSERT_BATCH_SIZE) {
    const chunk = writes.slice(offset, offset + UPSERT_BATCH_SIZE);
    try {
      await prisma.$transaction(
        chunk.map(({ userId, role, computed }) =>
          prisma.userLifecycle.upsert({
            where: { userId_role: { userId, role } },
            create: {
              userId,
              role,
              stage: computed.stage,
              stageChangedAt: computed.stageChangedAt,
              lastActiveAt: computed.lastActiveAt,
              lapseMessageCount: computed.lapseMessageCount,
              lapseEpisode: computed.lapseEpisode,
              sunsetAt: computed.sunsetAt,
            },
            update: {
              stage: computed.stage,
              stageChangedAt: computed.stageChangedAt,
              lastActiveAt: computed.lastActiveAt,
              lapseMessageCount: computed.lapseMessageCount,
              lapseEpisode: computed.lapseEpisode,
              sunsetAt: computed.sunsetAt,
              // lastEvaluatedAt is the DISPATCH cursor, not scan state: the
              // scan deliberately leaves it alone.
            },
          }),
        ),
      );
      for (const { computed } of chunk) {
        byStage[computed.stage] += 1;
        updated += 1;
      }
    } catch (error) {
      errors += chunk.length;
      logger.error(
        { err: error, batchSize: chunk.length },
        "Lifecycle refresh batch could not be written",
      );
    }
  }

  return { updated, byStage, errors };
}

/** How many lifecycle upserts share one short transaction. */
const UPSERT_BATCH_SIZE = 100;

/** Recomputes one account (both journeys when the account is BOTH). */
export async function refreshLifecycleForUser(
  userId: string,
  now: Date = new Date(),
): Promise<{ updated: number; byStage: Record<LifecycleStageName, number>; errors: number }> {
  const user = await prisma.user.findFirst({
    where: { id: userId, ...eligibleMemberWhere() },
    select: USER_SELECT,
  });
  if (!user) {
    return { updated: 0, byStage: emptyStageCounts(), errors: 0 };
  }
  return refreshLifecyclesForUsers([user], now);
}

const DEFAULT_PAGE_SIZE = 500;
const MAX_PAGES = 200;

/**
 * The daily scan. Returns a summary for the worker log.
 *
 * Paging is by cuid cursor, not OFFSET: rows are updated while the scan runs,
 * and OFFSET would silently skip a user whose position shifted.
 */
export async function refreshAllLifecycles(options: {
  now?: Date;
  pageSize?: number;
  /** Test hook for the truncation alarm; production uses MAX_PAGES. */
  maxPages?: number;
} = {}): Promise<LifecycleRefreshSummary> {
  const now = options.now ?? new Date();
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const maxPages = options.maxPages ?? MAX_PAGES;
  const baseWhere = eligibleMemberWhere();

  const summary: LifecycleRefreshSummary = {
    scanned: 0,
    updated: 0,
    byStage: emptyStageCounts(),
    errors: 0,
    truncated: false,
  };

  let cursor: string | undefined;
  let pages = 0;

  for (;;) {
    const users = await prisma.user.findMany({
      where: baseWhere,
      select: USER_SELECT,
      orderBy: { id: "asc" },
      take: pageSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    if (users.length === 0) break;

    const result = await refreshLifecyclesForUsers(users, now);
    summary.scanned += users.length;
    summary.updated += result.updated;
    summary.errors += result.errors;
    for (const stage of Object.keys(result.byStage) as LifecycleStageName[]) {
      summary.byStage[stage] += result.byStage[stage];
    }

    cursor = users[users.length - 1]?.id;
    pages += 1;
    if (users.length < pageSize) break;
    if (pages >= maxPages) {
      // Stopping here is NOT a complete scan. Say so, loudly: the members
      // past this page keep their old stages until the next run, and a silent
      // cap would read exactly like "everyone was recomputed".
      summary.truncated = true;
      logger.error(
        { pages, pageSize, scanned: summary.scanned, maxPages },
        "Lifecycle scan truncated at the page cap; the remaining members were not recomputed",
      );
      break;
    }
  }

  logger.info(summary, "Lifecycle scan complete");
  return summary;
}
