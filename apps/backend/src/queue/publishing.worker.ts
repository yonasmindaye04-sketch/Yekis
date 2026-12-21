// === IMPORTS ===
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { announcePublishedJob } from "../modules/publishing/publishing.service.js";

interface PublishableJobData {
  /** The `Job` row that was just posted. */
  jobId: string;
}

/**
 * Announcements for newly posted job briefs.
 *
 * One job per brief, enqueued by `jobs/jobs.service.ts` when a client posts it.
 * Serial on purpose: a burst of channel posts is the fastest way to trip
 * Telegram's 429 limit, and the announcements are not time-critical.
 *
 * The job never rejects on a delivery failure (`announcePublishedJob` logs and
 * counts it), so a bad channel id retried by BullMQ would only repeat the same
 * result.
 */
export const publishingWorker = new Worker<PublishableJobData>(
  "publishing",
  async (job) => {
    await announcePublishedJob(job.data.jobId);
  },
  { connection: redis, concurrency: 1 },
);

publishingWorker.on("failed", (job, err) => {
  logger.error(
    { jobId: job?.id, briefId: job?.data?.jobId, err: err.message },
    "Publish pipeline job failed",
  );
});

publishingWorker.on("error", (err) => {
  logger.error({ err: err.message }, "Publish pipeline worker error");
});
