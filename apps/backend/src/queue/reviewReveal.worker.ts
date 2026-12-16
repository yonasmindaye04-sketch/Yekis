// === IMPORTS ===
import { Worker, Job } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { reviewRevealQueue } from "./queues.js";
import { handleReviewRevealSweep } from "./reviewReveal.handler.js";

// === MAIN WORKER ===
export const reviewRevealWorker = new Worker(
  reviewRevealQueue.name,
  async (_job: Job) => {
    try {
      await handleReviewRevealSweep();
    } catch (error) {
      logger.error(
        { err: error },
        "reviewRevealWorker: Error revealing reviews",
      );
      throw error;
    }
  },
  { connection: redis },
);

reviewRevealWorker.on("failed", (job, err) => {
  logger.error({ err }, `Job ${job?.id} failed in reviewRevealWorker`);
});

/** Call once at startup - BullMQ deduplicates by jobId, safe on every boot. */
export async function scheduleReviewRevealJob() {
  await reviewRevealQueue.add(
    "reveal-sweep",
    {},
    { repeat: { pattern: "0 4 * * *" }, jobId: "review-reveal-daily" }, // 04:00 daily
  );
}
