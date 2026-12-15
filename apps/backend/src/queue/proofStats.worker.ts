// === PROOF STAT WORKER ===================================================
//
// The daily snapshot job.
//
// It computes the publishable statistics from the double-entry ledger and
// writes one dated row per statistic. Running it more than once on the same
// day updates that day's rows rather than adding a second set, so a retry,
// a manual re-run and the scheduled run all agree.
//
// FAILURE IS VISIBLE
// `runProofStatsSnapshotJob` throws when the ledger fails closed (a negative
// holder balance or an unreconciled escrow pool) or when the database
// cannot be read. BullMQ therefore marks the job failed, its retry/alerting
// applies, and the last-success timestamp keeps its previous value.
// ==========================================================================

import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { env } from "../config/env.js";
import { proofStatsQueue } from "./queues.js";
import { runProofStatsSnapshotJob } from "../lib/proof/snapshotJob.js";

export { runProofStatsSnapshotJob } from "../lib/proof/snapshotJob.js";

export const proofStatsWorker = new Worker(
  proofStatsQueue.name,
  async () => runProofStatsSnapshotJob(),
  { connection: redis },
);

proofStatsWorker.on("failed", (job, err) => {
  logger.error(
    { err, jobId: job?.id, jobName: job?.name, alert: "proof-stats-job-failed" },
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
