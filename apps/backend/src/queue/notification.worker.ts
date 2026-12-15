// === IMPORTS ===
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { processNotification } from "../modules/notifications/notification.service.js";
import { sendToUser } from "../lib/socket.js";
import { prisma } from "../lib/prisma.js";
import { sendPushForNotification } from "../modules/notifications/push.service.js";

/**
 * Every notificationQueue.add(type, { userId, message, ...metadata }) call
 * across the codebase lands here. job.name carries the event type
 * ("dispute-raised", "escrow-funded", etc.) — see notification.service.ts's
 * CRITICAL_NOTIFICATION_TYPES for which of these also trigger SMS.
 *
 * Current call sites, for reference when adding a new one:
 *   auto-release.worker.ts   -> "auto-release-warning", "escrow-released"
 *   escrow.service.ts        -> "escrow-funded", "milestone-submitted"
 *   dispute.service.ts       -> "dispute-raised", "dispute-resolved"
 *   gig.service.ts           -> "gig-approved", "gig-rejected", gig order events
 *   proposals.service.ts     -> "proposal-received", "proposal-accepted"
 */
export const notificationWorker = new Worker(
  "notifications",
  async (job) => {
    const { userId, message, type: _eventType, metadata: nested, ...rest } =
      job.data as {
        userId: string;
        message: string;
        type?: string;
        metadata?: Record<string, unknown>;
        [k: string]: unknown;
      };

    const isPlainObject = (value: unknown): value is Record<string, unknown> =>
      typeof value === "object" && value !== null && !Array.isArray(value);

    // Call sites attach the ids the client navigates with inside a nested
    // `metadata` object, while the client's notification targets look for
    // those ids (proposalId, contractId, gigId, ...) at the TOP level of
    // the stored record. Flattening here is what makes a notification open
    // the record it is about, not just the page it belongs to.
    const metadata: Record<string, unknown> = isPlainObject(nested)
      ? { ...rest, ...nested }
      : { ...rest };

    // Persist first so a client that immediately refreshes after the socket
    // event can always find the notification in GET /notifications.
    //
    // `job.name` is the canonical event type, but a producer that puts `type`
    // in the payload is doing so deliberately — `notifyStaffOfEvent` and the
    // breach alert both do. Honouring it instead of silently dropping it means
    // an alert cannot be filed under the default title while its own payload
    // names a more specific type.
    const type = _eventType ?? job.name;
    const notification = await processNotification({ userId, type, message, metadata });

    // Real-time push immediately after persistence. External delivery (SMS,
    // email and Telegram) is handled by processNotification without blocking
    // this WebSocket path.
    try {
      sendToUser(userId, `notify:${type}`, {
        type,
        message,
        notificationId: notification?.id,
        createdAt: notification?.createdAt,
        ...metadata,
      });
    } catch (err) {
      logger.warn({ err, jobName: job.name }, "Real-time socket push failed");
    }

    // Web Push is the channel that reaches a closed tab. It is best-effort by
    // design: if VAPID is unconfigured or the device is gone, the in-app bell
    // above is already written and the job must not fail.
    if (notification) {
      try {
        const result = await sendPushForNotification(userId, notification);
        if (result.sent > 0) {
          await prisma.notification.update({
            where: { id: notification.id },
            data: { pushSentAt: new Date() },
          });
        }
      } catch (err) {
        logger.warn(
          { err, jobName: job.name, notificationId: notification.id },
          "Web push delivery failed",
        );
      }
    }
  },
  // Socket delivery is emitted before the network push, but one slow or
  // unreachable endpoint must not serialise every later notification behind
  // it. Five concurrent jobs keep the bell prompt while push stays off-path.
  { connection: redis, concurrency: 5 },
);

notificationWorker.on("failed", (job, err) => {
  logger.error(
    { jobId: job?.id, jobName: job?.name, err },
    "Notification job failed",
  );
});
