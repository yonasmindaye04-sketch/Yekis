// === PUSH REMINDER WORKER ===
//
// A notification gets one immediate push from notification.worker.ts. This
// worker is the "again" half of the feature: it revisits unread rows after a
// cooldown and sends ONE digest per user, not one push per row. The caps live
// in env (PUSH_REMINDER_MAX_COUNT / PUSH_REMINDER_COOLDOWN_MINUTES) so an
// operator can turn reminders off (max=0) without redeploying code.
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { pushRemindersQueue } from "./queues.js";
import {
  isPushConfigured,
  pushUrlFor,
  sendPushToUser,
} from "../modules/notifications/push.service.js";

const MIN_AGE_MINUTES = 10;
const MAX_NOTIFICATIONS_PER_SCAN = 200;

export async function sendDuePushReminders(): Promise<{ users: number; sent: number }> {
  if (env.PUSH_REMINDER_MAX_COUNT === 0) return { users: 0, sent: 0 };
  // Without a VAPID pair every attempt would no-op after fetching 200 rows,
  // and those same rows would be fetched again on every scan.
  if (!isPushConfigured()) return { users: 0, sent: 0 };

  const now = Date.now();
  const cutoff = new Date(now - env.PUSH_REMINDER_COOLDOWN_MINUTES * 60_000);
  const minimumAge = new Date(now - MIN_AGE_MINUTES * 60_000);

  const rows = await prisma.notification.findMany({
    where: {
      isRead: false,
      createdAt: { lte: minimumAge },
      // A user with no registered browser can never receive a digest. Leaving
      // those rows in the candidate set lets 200 stale rows starve every newer
      // reminder, forever, because the scan is oldest-first.
      user: { pushSubscriptions: { some: {} } },
      // A row with `pushSentAt: null` is one the immediate worker could not
      // deliver (VAPID was not configured yet, or the device had no
      // subscription at that moment). Re-test it once the cooldown has passed
      // so enabling push does not only help future events.
      OR: [
        { pushSentAt: { not: null, lte: cutoff } },
        { pushSentAt: null, createdAt: { lte: cutoff } },
      ],
      pushReminderCount: { lt: env.PUSH_REMINDER_MAX_COUNT },
    },
    orderBy: { createdAt: "asc" },
    take: MAX_NOTIFICATIONS_PER_SCAN,
    select: { id: true, userId: true, type: true, message: true, metadata: true },
  });
  if (rows.length === 0) return { users: 0, sent: 0 };

  const byUser = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = byUser.get(row.userId);
    if (group) group.push(row);
    else byUser.set(row.userId, [row]);
  }

  let users = 0;
  let sent = 0;
  for (const [userId, group] of byUser) {
    const newest = group[group.length - 1];
    if (!newest) continue;
    const metadata =
      newest.metadata && typeof newest.metadata === "object"
        ? (newest.metadata as Record<string, unknown>)
        : null;
    const result = await sendPushToUser(
      userId,
      {
        title: `${group.length} unread ${group.length === 1 ? "update" : "updates"} on Yekis`,
        body:
          group.length === 1
            ? newest.message
            : `${newest.message}${group.length > 1 ? ` (+${group.length - 1} more)` : ""}`,
        url: pushUrlFor(newest.type, metadata),
        tag: "yk-unread-digest",
        urgency: "low",
        data: { digest: true, count: group.length },
      },
      "unread-digest",
    );
    users += 1;
    if (result.sent > 0) {
      sent += result.sent;
      await prisma.notification.updateMany({
        where: { id: { in: group.map((row) => row.id) } },
        data: {
          pushReminderCount: { increment: 1 },
          pushSentAt: new Date(),
        },
      });
    }
  }

  logger.info({ users, sent }, "Push reminder digest scan complete");
  return { users, sent };
}

export const pushRemindersWorker = new Worker(
  pushRemindersQueue.name,
  async () => sendDuePushReminders(),
  { connection: redis },
);

pushRemindersWorker.on("failed", (job, err) => {
  logger.error({ err, jobId: job?.id }, "Push reminder job failed");
});

/** BullMQ deduplicates by jobId, so running this on every boot is safe. */
export async function schedulePushRemindersJob() {
  await pushRemindersQueue.add(
    "unread-digest",
    {},
    {
      repeat: { pattern: "*/10 * * * *" },
      jobId: "push-reminders-periodic",
      removeOnComplete: 50,
      removeOnFail: 50,
    },
  );
}
