import { Worker, Job } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { recordAuditEvent } from "../lib/audit.js";
import { env } from "../config/env.js";
import { aiTelemetryRetentionQueue } from "./queues.js";
import { purgeExpiredAiTelemetry } from "../modules/ai-support/telemetryRetention.js";

/**
 * Daily purge of rounded AI invocation telemetry past its retention window.
 * Unlike AuditLog, AiInvocation is ordinary analytics data, so Prisma's
 * deleteMany is the right tool. The run itself is audited with counts only.
 */
export const aiTelemetryRetentionWorker = new Worker(
  aiTelemetryRetentionQueue.name,
  async (_job: Job) => {
    const startedAt = new Date();
    try {
      const { cutoff, deleted } = await purgeExpiredAiTelemetry(startedAt);
      if (deleted > 0) {
        await recordAuditEvent({
          eventType: "AI_TELEMETRY_PURGED",
          entityType: "AiInvocation",
          entityId: `purge-${startedAt.toISOString()}`,
          metadata: {
            rowsDeleted: deleted,
            retentionDays: env.AI_TELEMETRY_RETENTION_DAYS,
            cutoff: cutoff.toISOString(),
            finishedAt: new Date().toISOString(),
          },
        });
        logger.info(
          { rowsDeleted: deleted, cutoff: cutoff.toISOString() },
          "aiTelemetryRetentionWorker: purged expired AI invocations",
        );
      }
      return { rowsDeleted: deleted, cutoff: cutoff.toISOString() };
    } catch (error) {
      logger.error(
        { err: error },
        "aiTelemetryRetentionWorker: failed to purge expired AI telemetry",
      );
      throw error;
    }
  },
  { connection: redis },
);

aiTelemetryRetentionWorker.on("failed", (job, err) => {
  logger.error({ err }, `Job ${job?.id} failed in aiTelemetryRetentionWorker`);
});

/** Call once at startup; BullMQ deduplicates by jobId. */
export async function scheduleAiTelemetryRetentionJob() {
  await aiTelemetryRetentionQueue.add(
    "retention-sweep",
    {},
    { repeat: { pattern: "45 4 * * *" }, jobId: "ai-telemetry-retention-daily" },
  );
}
