import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";

/** Oldest timestamp that is still retained for the given number of days. */
export function aiTelemetryRetentionCutoff(
  now = new Date(),
  retentionDays = env.AI_TELEMETRY_RETENTION_DAYS,
): Date {
  return new Date(now.getTime() - retentionDays * 86_400_000);
}

/**
 * Delete AI invocation telemetry older than the retention window.
 *
 * The rows can carry a question/answer excerpt, so they are treated as
 * member-adjacent data rather than permanent analytics. Aggregates already
 * written to dashboards/eval tables are unaffected.
 */
export async function purgeExpiredAiTelemetry(
  now = new Date(),
): Promise<{ cutoff: Date; deleted: number }> {
  const cutoff = aiTelemetryRetentionCutoff(now);
  const result = await prisma.aiInvocation.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return { cutoff, deleted: result.count };
}
