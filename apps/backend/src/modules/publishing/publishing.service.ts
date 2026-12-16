// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { env } from "../../config/env.js";
import { getBot } from "../bot/bot.service.js";
import {
  findChannelTarget,
  isChannelTarget,
  parseChannelTargets,
  retryAfterSeconds,
} from "../bot/broadcast.message.js";
import { publishingQueue } from "../../queue/queues.js";
import {
  announcementTargets,
  formatJobAnnouncement,
  resolveAnnouncementTargets,
  type PublishableJob,
} from "../bot/publishing.announcement.js";

/**
 * The publish pipeline for job briefs.
 *
 * A client posting a brief makes it public immediately (the job is created as
 * OPEN), and that is the moment the marketplace channels need a post. The
 * posting path does not send anything itself: it enqueues one job here, and the
 * `publishing` worker does the delivery.
 *
 * Splitting it that way keeps the post off the client's HTTP request (a slow
 * api.telegram.org must not delay "Post a job"), gives the announcement its own
 * retry budget, and keeps one rendering and one set of targets.
 *
 * Scope: briefs only. Gig moderation does not trigger this pipeline.
 */

// === TARGETS ===
/** Where announcements go right now, honouring the runtime kill switch. */
export function currentAnnouncementTargets() {
  return resolveAnnouncementTargets({
    enabled: env.PUBLISH_CHANNEL_ANNOUNCEMENTS === true,
    allowedChannels: env.PUBLISHING_ALLOWED_CHANNELS,
    jobChatId: env.PUBLISHING_JOB_CHAT_ID,
    parseChannels: parseChannelTargets,
    isChannelTarget,
    findChannelTarget,
  });
}

/** True when the pipeline would post somewhere. Used by the enqueue. */
export function hasAnnouncementTarget(): boolean {
  return announcementTargets(currentAnnouncementTargets()).length > 0;
}

// === ENQUEUE ===
/**
 * Queues one announcement for a brief that was just posted.
 *
 * Called from `createJob()` AFTER the row was written, never inside its
 * transaction: the worker re-reads the row, and a worker racing an uncommitted
 * transaction would see nothing to announce. Best-effort by design — a queue
 * that is down must not fail the brief the client already posted, so the error
 * is logged and swallowed: the job is public either way and only the
 * announcement is lost.
 *
 * `jobId` is deterministic (`publish-job-<id>`): a retried request or a double
 * submit that reaches the same row re-adds the same id and BullMQ keeps one job
 * instead of posting the same brief twice.
 */
export async function enqueueJobAnnouncement(jobId: string): Promise<boolean> {
  if (!hasAnnouncementTarget()) return false;

  try {
    await publishingQueue.add(
      "job-published",
      { jobId },
      {
        jobId: `publish-job-${jobId}`,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    return true;
  } catch (error) {
    logger.error(
      { jobId, err: error instanceof Error ? error.message : String(error) },
      "Could not queue a channel announcement for a published brief",
    );
    return false;
  }
}

// === LOADING ===
/** Reads just the fields the announcement prints, so nothing else leaves the API. */
export async function loadPublishableJob(jobId: string): Promise<PublishableJob | null> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      status: true,
      budgetMinMinor: true,
      budgetMaxMinor: true,
      deadline: true,
    },
  });
  if (!job) return null;
  // The queue is asynchronous, so the brief may have been cancelled (or already
  // moved on to a contract) between the client posting it and the worker
  // running. Announcing something that is not open any more would be worse than
  // silence.
  if (job.status !== "OPEN") return null;

  return {
    id: job.id,
    title: job.title,
    description: job.description,
    category: job.category,
    budgetMinMinor: job.budgetMinMinor,
    budgetMaxMinor: job.budgetMaxMinor,
    deadline: job.deadline,
  };
}

// === DELIVERY ===
export interface AnnouncementOutcome {
  chatId: string;
  status: "SENT" | "FAILED" | "SKIPPED";
  messageId: string | null;
  error: string | null;
}

/** A short, single-line reason, bounded so a log line stays a log line. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const trimmed = message.replace(/\s+/g, " ").trim();
  return trimmed.length > 300 ? `${trimmed.slice(0, 297)}...` : trimmed;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Posts one announcement in one chat, retrying once when Telegram asks us to
 * slow down (HTTP 429) and never for any other failure — a wrong chat id will
 * fail the same way every time.
 */
async function postOnce(
  chatId: string,
  text: string,
  keyboard: { text: string; url: string } | null,
): Promise<AnnouncementOutcome> {
  const bot = getBot();
  if (!bot) {
    return {
      chatId,
      status: "SKIPPED",
      messageId: null,
      error: "The Telegram bot is not running (TELEGRAM_BOT_TOKEN is unset or the bot failed to start).",
    };
  }

  for (let tries = 0; ; tries += 1) {
    try {
      const message = await bot.api.sendMessage(chatId, text, {
        parse_mode: "HTML",
        // Telegram validates every button URL and rejects the WHOLE message
        // when one is unusable, so the button is only attached when it passes.
        reply_markup: keyboard
          ? { inline_keyboard: [[{ text: keyboard.text, url: keyboard.url }]] }
          : undefined,
        // Preview generation is a network fetch Telegram does on its side and
        // it has failed the send before; the link is a button, not a preview.
        link_preview_options: { is_disabled: true },
      });
      return { chatId, status: "SENT", messageId: String(message.message_id), error: null };
    } catch (error) {
      const retry = retryAfterSeconds(error);
      if (retry !== null && tries < 1) {
        await sleep(retry * 1_000);
        continue;
      }
      return { chatId, status: "FAILED", messageId: null, error: describeError(error) };
    }
  }
}

/**
 * Runs one queued announcement to completion.
 *
 * Never throws: the queue marks a job failed only when this rejects, and a
 * failure here would simply be retried against the same chat id. The outcome is
 * written to the log instead, one line per target.
 */
export async function announcePublishedJob(
  jobId: string,
): Promise<{ posted: number; failed: number; skipped: number }> {
  const result = { posted: 0, failed: 0, skipped: 0 };

  if (!env.PUBLISH_CHANNEL_ANNOUNCEMENTS) {
    logger.info(
      { jobId },
      "Publish pipeline is off (PUBLISH_CHANNEL_ANNOUNCEMENTS); announcement skipped",
    );
    return result;
  }

  const job = await loadPublishableJob(jobId);
  if (!job) {
    logger.info({ jobId }, "Brief is gone or no longer open; announcement skipped");
    return result;
  }

  const chats = announcementTargets(currentAnnouncementTargets());
  if (chats.length === 0) {
    logger.info({ jobId }, "No announcement target configured; nothing to post");
    return result;
  }

  const rendered = formatJobAnnouncement(job);
  const keyboard =
    rendered.linkUrl && rendered.linkLabel
      ? { url: rendered.linkUrl, text: rendered.linkLabel }
      : null;

  const outcomes: AnnouncementOutcome[] = [];
  for (const chatId of chats) {
    outcomes.push(await postOnce(chatId, rendered.text, keyboard));
  }

  for (const outcome of outcomes) {
    if (outcome.status === "SENT") result.posted += 1;
    else if (outcome.status === "FAILED") result.failed += 1;
    else result.skipped += 1;

    if (outcome.status !== "SENT") {
      logger.warn(
        { jobId, chatId: outcome.chatId, err: outcome.error },
        outcome.status === "FAILED"
          ? "Channel announcement failed"
          : "Channel announcement skipped: the bot is not running",
      );
    }
  }

  logger.info({ jobId, ...result }, "Publish pipeline announcement finished");
  return result;
}
