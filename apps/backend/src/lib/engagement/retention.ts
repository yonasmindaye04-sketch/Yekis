// === ENGAGEMENT RETENTION =================================================
//
// Raw behavioural events are kept for ENGAGEMENT_EVENT_RETENTION_MONTHS
// (default 13: one full year so a twelve-month comparison is possible, plus a
// month of slack). After that the rows go.
//
// The lifecycle state is NOT deleted by this sweep: it is a small derived
// record, not a behavioural history, and it is what the messaging worker reads.
// Proof statistics are aggregates over the ledger and escrow, not over this
// table, so deleting events cannot change a published number.
//
// TWO RULES THE SWEEP OBEYS
//   * The cutoff is UTC and day-clamped (lib/engagement/calendar.ts). A
//     local-time setMonth() overflow used to move the cutoff days too far and
//     delete activity that was still inside the window.
//   * The delete is BATCHED. One unbounded deleteMany over a year's events
//     holds its locks for the whole sweep; bounded batches let other work
//     interleave.
// ==========================================================================

import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { monthsAgo } from "./calendar.js";

/** How many expired events one DELETE statement removes. */
export const ENGAGEMENT_PURGE_BATCH_SIZE = 5_000;

/**
 * The two delegate calls the batch loop needs. Keeping the surface this small
 * is what lets the batching rule be tested without a database: the fake only
 * has to answer these two calls.
 */
export interface ExpiredEventBatchDb {
  findMany(args: {
    where: { occurredAt: { lt: Date } };
    select: { id: true };
    orderBy: { id: "asc" };
    take: number;
  }): Promise<Array<{ id: string }>>;
  deleteMany(args: { where: { id: { in: string[] } } }): Promise<{ count: number }>;
}

/** Deletes every event older than `cutoff` in bounded batches. */
export async function deleteExpiredEventsInBatches(
  db: ExpiredEventBatchDb,
  cutoff: Date,
  batchSize: number,
): Promise<number> {
  const size = Math.max(1, Math.trunc(batchSize));
  let deleted = 0;

  for (;;) {
    // Deleting changes the result set, so each batch re-reads the oldest
    // remaining expired rows rather than paging a cursor past them.
    const batch = await db.findMany({
      where: { occurredAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: "asc" },
      take: size,
    });
    if (batch.length === 0) break;

    const result = await db.deleteMany({
      where: { id: { in: batch.map((row) => row.id) } },
    });
    deleted += result.count;

    // A concurrent sweep (or an erasure) may remove rows between the read and
    // the delete. Nothing left of this batch means there is nothing to retry;
    // looping on the same ids would never terminate.
    if (result.count === 0) break;
    if (batch.length < size) break;
  }

  return deleted;
}

export async function purgeExpiredEngagementEvents(
  now: Date = new Date(),
  batchSize: number = ENGAGEMENT_PURGE_BATCH_SIZE,
): Promise<{ deleted: number; cutoff: string }> {
  const cutoff = monthsAgo(now, Math.max(1, env.ENGAGEMENT_EVENT_RETENTION_MONTHS));
  const deleted = await deleteExpiredEventsInBatches(
    // The delegate satisfies the narrow surface above; the cast documents
    // that the loop uses nothing beyond those two calls.
    prisma.engagementEvent as unknown as ExpiredEventBatchDb,
    cutoff,
    batchSize,
  );

  logger.info(
    { deleted, cutoff: cutoff.toISOString() },
    "Engagement event retention sweep complete",
  );

  return { deleted, cutoff: cutoff.toISOString() };
}
