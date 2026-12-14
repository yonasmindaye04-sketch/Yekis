// === SESSION HEARTBEAT ====================================================
//
// WHY THIS EXISTS
//
// The event log only knows what a member DID: posted a job, submitted a
// proposal, signed a contract. A member who opens the app, browses their
// inbox, reads a contract and leaves produces none of those. Before this
// heartbeat their account looked dormant, so the lifecycle scan filed them as
// DORMANT and the win-back sequence mailed someone who had been there
// yesterday.
//
// The heartbeat is the opposite of the tracked events: it says "this person
// is present", nothing more.
//
// THREE RULES
//
//   1. AT MOST ONE EVENT PER MEMBER PER DAY. The Redis key is the gate
//      (SET NX PX). One row per member per day is a signal; one row per
//      request is noise that would grow the table without bound.
//   2. A REDIS OUTAGE MEANS NO WRITE. Without the gate the only way to
//      "stay safe" would be to write on every request, which is exactly the
//      flood the gate exists to prevent. Skipping is the conservative
//      choice: the member looks slightly less active than they are.
//   3. IT NEVER BLOCKS A REQUEST. The caller fires it and forgets; the
//      request does not wait for Redis or Postgres.
// ==========================================================================

import { redis } from "../redis.js";
import { logger } from "../logger.js";
import { recordEvent } from "./events.js";

/** One heartbeat per member per day. */
export const SESSION_HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function sessionHeartbeatKey(userId: string): string {
  return `engagement:session-heartbeat:${userId}`;
}

/**
 * Records that the member is present, at most once a day.
 *
 * Returns true when an event was written.
 */
export async function recordSessionHeartbeat(userId: string): Promise<boolean> {
  if (!userId) return false;

  try {
    const won = await redis.set(
      sessionHeartbeatKey(userId),
      "1",
      "PX",
      SESSION_HEARTBEAT_INTERVAL_MS,
      "NX",
    );
    if (won !== "OK") return false;
  } catch {
    // A Redis outage must never turn into an unthrottled write.
    return false;
  }

  try {
    return await recordEvent({ userId, eventName: "session.active" });
  } catch (error) {
    // recordEvent does not throw; this is belt and braces.
    logger.debug({ err: error, userId }, "Session heartbeat was not recorded");
    return false;
  }
}
