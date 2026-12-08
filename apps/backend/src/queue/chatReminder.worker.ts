// === CHAT REMINDER WORKER ===
//
// Chat email is a batch, not a stream. The scan lives in
// modules/chat/chatReminder.service.ts; this file only schedules it and
// keeps its failures out of the notification queue. Interval and caps come
// from CHAT_EMAIL_REMINDER_* (see config/env.ts), so an operator can move the
// nudge to one hour, or turn chat email off entirely (MAX_COUNT=0), without a
// deploy.
import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { chatReminderQueue } from "./queues.js";
import { sendDueChatReminders } from "../modules/chat/chatReminder.service.js";

export const chatReminderWorker = new Worker(
  chatReminderQueue.name,
  async () => sendDueChatReminders(),
  { connection: redis },
);

chatReminderWorker.on("failed", (job, err) => {
  logger.error({ err, jobId: job?.id }, "Chat reminder job failed");
});

/** BullMQ deduplicates by jobId, so running this on every boot is safe. */
export async function scheduleChatReminderJob() {
  await chatReminderQueue.add(
    "chat-reminders",
    {},
    {
      // Five minutes: with the default 30-minute wait the reminder lands
      // 30–35 minutes after the unanswered message — close enough to the
      // moment the member stopped replying that it still reads as a nudge,
      // and cheap enough to keep running for every open conversation.
      repeat: { pattern: "*/5 * * * *" },
      jobId: "chat-reminders-periodic",
      removeOnComplete: 50,
      removeOnFail: 50,
    },
  );
}
