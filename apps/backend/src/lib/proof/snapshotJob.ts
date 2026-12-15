// === PROOF STAT SNAPSHOT JOB POLICY ======================================
//
// `snapshotProofStats` reports a refused/failed ledger with ok:false. That
// must not look like a successful job, or BullMQ would mark the day green
// while nothing was written. This module turns the result into the queue's
// pass/fail verdict; it has no BullMQ dependency so the policy can be tested
// on its own.
// ==========================================================================

import { logger } from "../logger.js";
import { snapshotProofStats } from "./proofStats.js";

/**
 * Runs one snapshot and throws when the ledger was not publishable.
 * The previous snapshot keeps publishing; the last-success timestamp does not
 * advance.
 */
export async function runProofStatsSnapshotJob() {
  const result = await snapshotProofStats();

  if (!result.ok) {
    logger.error(
      {
        alert: "proof-stats-snapshot-failed",
        snapshotDate: result.snapshotDate,
        errors: result.errors,
        anomalies: result.anomalies,
        lastSuccessAt: result.lastSuccessAt,
      },
      "Proof stat snapshot job failed; the previous snapshot remains published",
    );
    throw new Error(
      `Proof stat snapshot failed for ${result.snapshotDate} (${result.errors} error(s))`,
    );
  }

  return result;
}
