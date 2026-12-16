// === PROOF STAT WORKER ===================================================
//
// The daily snapshot job.
//
// It computes the publishable statistics from the double-entry ledger and
// writes one dated row per statistic. Running it more than once on the same
// day updates that day's rows rather than adding a second set, so a retry,
// a manual re-run and the scheduled run all agree.
//
// The worker publishes nothing by itself: it only records what was true at a
// moment. The read side applies the thresholds.
// ==========================================================================

import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { env } from "../config/env.js";
import { proofStatsQueue } from "./queues.js";
import { snapshotProofStats } from "../lib/proof/proofStats.js";

export const proofStatsWorker = new Worker(
  proofStatsQueue.name,
  async () => snapshotProofStats(),
  { connection: redis },
);

proofStatsWorker.on("failed", (job, err) => {
  logger.error(
    { err, jobId: job?.id, jobName: job?.name },
    "Proof stat job failed",
  );
});

/** BullMQ deduplicates by jobId, so running this on every boot is safe. */
export async function scheduleProofStatsJob() {
  await proofStatsQueue.add(
    "proof-stats-snapshot",
    {},
    {
      repeat: { pattern: env.PROOF_STATS_SNAPSHOT_CRON },
      jobId: "proof-stats-snapshot-periodic",
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );
}
