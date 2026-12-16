// === ENGAGEMENT RETENTION WORKER =========================================
//
// Deletes raw engagement events past ENGAGEMENT_EVENT_RETENTION_MONTHS. Runs
// once a day, at 04:30, between the audit purge (05:00) and the lifecycle scan
// (01:15) so the three table walks never overlap.
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { engagementRetentionQueue } from "./queues.js";
import { purgeExpiredEngagementEvents } from "../lib/engagement/retention.js";

export const engagementRetentionWorker = new Worker(
  engagementRetentionQueue.name,
  async () => purgeExpiredEngagementEvents(),
  { connection: redis },
);

engagementRetentionWorker.on("failed", (job, err) => {
  logger.error({ err, jobId: job?.id }, "Engagement retention job failed");
});

/** BullMQ deduplicates by jobId, so running this on every boot is safe. */
export async function scheduleEngagementRetentionJob() {
  await engagementRetentionQueue.add(
    "retention-sweep",
    {},
    {
      repeat: { pattern: "30 4 * * *" },
      jobId: "engagement-retention-daily",
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );
}
