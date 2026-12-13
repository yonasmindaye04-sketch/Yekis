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
// ==========================================================================

import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";

export async function purgeExpiredEngagementEvents(
  now: Date = new Date(),
): Promise<{ deleted: number; cutoff: string }> {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - env.ENGAGEMENT_EVENT_RETENTION_MONTHS);

  const result = await prisma.engagementEvent.deleteMany({
    where: { occurredAt: { lt: cutoff } },
  });

  logger.info(
    { deleted: result.count, cutoff: cutoff.toISOString() },
    "Engagement event retention sweep complete",
  );

  return { deleted: result.count, cutoff: cutoff.toISOString() };
}
