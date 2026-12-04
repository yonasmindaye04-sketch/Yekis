// === IMPORTS ===
import { InlineKeyboard } from "grammy";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { getBot } from "./bot.service.js";
import type { BotContext } from "./types.js";
import type { Bot } from "grammy";
import { isPublishableWebUrl } from "./utils/deepLink.js";
import { telegramBroadcastQueue } from "../../queue/queues.js";
import { env } from "../../config/env.js";
import {
  isEmailTransportConfigured,
  sendEmail,
} from "../../lib/email/email.service.js";
import {
  AUDIENCE_COPY,
  audienceWhere,
  composeBroadcastHtml,
  describeSendError,
  emailAudienceWhere,
  fitsTelegramLimits,
  findChannelTarget,
  parseChannelTargets,
  resolveBroadcastStatus,
  retryAfterSeconds,
  type BroadcastAudience,
  type BroadcastContent,
} from "./broadcast.message.js";
import {
  broadcastEmailSubject,
  broadcastUnsubscribeUrl,
  renderBroadcastEmail,
} from "./broadcast.email.js";

// === TYPES ===
/** How many recipients one round of sends covers before a pause. */
const SEND_BATCH_SIZE = 20;
/** Pause between rounds. Telegram accepts roughly 30 messages/second. */
const SEND_BATCH_DELAY_MS = 1_000;
/** Bounded so a permanently blocked chat cannot stall a run forever. */
const MAX_RETRIES_PER_RECIPIENT = 1;
/** Email transports are slower and stricter than Telegram; fan out gently. */
const EMAIL_BATCH_SIZE = 8;
const EMAIL_BATCH_DELAY_MS = 750;

export interface BroadcastInput {
  name: string;
  heading?: string | null;
  body: string;
  imageUrl?: string | null;
  linkUrl?: string | null;
  linkLabel?: string | null;
  audience: BroadcastAudience;
 /** Deliver direct messages to the selected audience (default true). */
 sendToUsers?: boolean;
 /** One allow-listed channel target, or null for a members-only send. */
 channelTarget?: string | null;
 /** Deliver one email per eligible member (default false). */
 sendToEmail?: boolean;
 /** Subject line for the email leg; falls back to the heading when blank. */
 emailSubject?: string | null;
}

// === ERRORS ===
export class BroadcastNotFoundError extends Error {}
export class BroadcastNotEditableError extends Error {}
export class BroadcastNotSendableError extends Error {}
export class BroadcastValidationError extends Error {}
export class BroadcastAudienceEmptyError extends Error {}
export class BroadcastBotUnavailableError extends Error {}
export class BroadcastQueueUnavailableError extends Error {}
export class BroadcastRecipientNotLinkedError extends Error {}

// === DESTINATIONS ===
export interface ChannelTarget {
 id: string;
 label: string;
}

export interface BroadcastDestinations {
 publishingEnabled: boolean;
 channels: ChannelTarget[];
 /** True when SMTP or the Brevo API can actually carry an email. */
 emailConfigured: boolean;
}

/** Configured destinations, exposed so the composer can offer them. */
export function listDestinations(): BroadcastDestinations {
 const allowed = env.PUBLISHING_ENABLED
 ? parseChannelTargets(env.PUBLISHING_ALLOWED_CHANNELS)
 : [];
 return {
 publishingEnabled: env.PUBLISHING_ENABLED,
 channels: allowed.map((id) => ({ id, label: id })),
 emailConfigured: isEmailTransportConfigured(),
 };
}

// === CONTENT ===
function normalise(input: BroadcastInput) {
  const name = input.name.trim();
  const body = input.body.trim();
  const heading = input.heading?.trim() || null;
  const imageUrl = input.imageUrl?.trim() || null;
  const linkUrl = input.linkUrl?.trim() || null;
  const linkLabel = linkUrl ? input.linkLabel?.trim() || "Open" : null;

  if (!name) throw new BroadcastValidationError("Give the broadcast an internal name.");
  if (!body) throw new BroadcastValidationError("The message body cannot be empty.");
  if (linkUrl && !isPublishableWebUrl(linkUrl)) {
    throw new BroadcastValidationError(
      "The button URL must be a public https address. Telegram rejects anything else and refuses the whole message with it.",
    );
  }
  if (imageUrl && !isPublishableWebUrl(imageUrl)) {
    throw new BroadcastValidationError(
      "The image URL must be a public https address Telegram can download.",
    );
  }

  const limits = fitsTelegramLimits({ heading, body, imageUrl });
  if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");

  const sendToUsers = input.sendToUsers ?? true;
  const sendToEmail = input.sendToEmail ?? false;
  const emailSubject = sendToEmail
    ? broadcastEmailSubject({ emailSubject: input.emailSubject, heading, name })
    : null;
 const requestedChannel = input.channelTarget?.trim() || null;
 let channelTarget: string | null = null;
 if (requestedChannel) {
 const allowed = env.PUBLISHING_ENABLED
 ? parseChannelTargets(env.PUBLISHING_ALLOWED_CHANNELS)
 : [];
 channelTarget = findChannelTarget(requestedChannel, allowed);
 if (!channelTarget) {
 throw new BroadcastValidationError(
 env.PUBLISHING_ENABLED
 ? "That channel is not in PUBLISHING_ALLOWED_CHANNELS. Add it to the server allow-list before selecting it."
 : "Channel posting is not enabled on this server (PUBLISHING_ENABLED)."
 );
 }
 }
 if (!sendToUsers && !channelTarget && !sendToEmail) {
 throw new BroadcastValidationError(
 "Choose at least one destination: bot users, a channel, or email."
 );
 }

 return {
 name,
 body,
 heading,
 imageUrl,
 linkUrl,
 linkLabel,
 sendToUsers,
 channelTarget,
 sendToEmail,
 emailSubject,
 };
}

function contentOf(broadcast: BroadcastContent): BroadcastContent {
  return { heading: broadcast.heading, body: broadcast.body };
}

/** The inline button, or nothing when the stored URL cannot be published. */
function replyMarkup(broadcast: {
  linkUrl: string | null;
  linkLabel: string | null;
}): InlineKeyboard | undefined {
  if (!broadcast.linkUrl || !isPublishableWebUrl(broadcast.linkUrl)) return undefined;
  return new InlineKeyboard().url(broadcast.linkLabel?.trim() || "Open", broadcast.linkUrl);
}

// === AUDIENCE ===
export interface AudienceOption {
  audience: BroadcastAudience;
  label: string;
  description: string;
  /** Members reachable by a Telegram DM. */
  recipients: number;
  /** Members reachable by email, after verification and opt-out checks. */
  emailRecipients: number;
}

/** Recipient counts for every audience, so the composer shows real reach. */
export async function listAudiences(): Promise<AudienceOption[]> {
  const audiences = Object.keys(AUDIENCE_COPY) as BroadcastAudience[];
  const [counts, emailCounts] = await Promise.all([
    Promise.all(audiences.map((audience) => prisma.user.count({ where: audienceWhere(audience) }))),
    Promise.all(
      audiences.map((audience) => prisma.user.count({ where: emailAudienceWhere(audience) })),
    ),
  ]);
  return audiences.map((audience, i) => ({
    audience,
    label: AUDIENCE_COPY[audience].label,
    description: AUDIENCE_COPY[audience].description,
    recipients: counts[i] ?? 0,
    emailRecipients: emailCounts[i] ?? 0,
  }));
}

export function countAudience(audience: BroadcastAudience): Promise<number> {
  return prisma.user.count({ where: audienceWhere(audience) });
}

export function countEmailAudience(audience: BroadcastAudience): Promise<number> {
  return prisma.user.count({ where: emailAudienceWhere(audience) });
}

// === CONTENT LIBRARY ===
const AUTHOR_SELECT = { id: true, email: true, displayName: true } as const;

export interface BroadcastListParams {
  page?: number;
  limit?: number;
  status?: string;
  q?: string;
}

export async function listBroadcasts(params: BroadcastListParams = {}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const where: Prisma.TelegramBroadcastWhereInput = {};
  if (params.status) where.status = params.status as Prisma.TelegramBroadcastWhereInput["status"];
  if (params.q?.trim()) {
    const q = params.q.trim();
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { body: { contains: q, mode: "insensitive" } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.telegramBroadcast.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        createdBy: { select: AUTHOR_SELECT },
        sentBy: { select: AUTHOR_SELECT },
      },
    }),
    prisma.telegramBroadcast.count({ where }),
  ]);

  return { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

export async function getBroadcast(id: string) {
  const broadcast = await prisma.telegramBroadcast.findUnique({
    where: { id },
    include: {
      createdBy: { select: AUTHOR_SELECT },
      sentBy: { select: AUTHOR_SELECT },
      deliveries: {
        orderBy: { createdAt: "asc" },
        take: 100,
        include: { user: { select: { id: true, email: true, displayName: true } } },
      },
      emailDeliveries: {
        orderBy: { createdAt: "asc" },
        take: 100,
        include: { user: { select: { id: true, displayName: true } } },
      },
    },
  });
  if (!broadcast) throw new BroadcastNotFoundError("Broadcast not found.");

  const [failures, emailFailures] = await Promise.all([
    prisma.telegramBroadcastDelivery.count({
      where: { broadcastId: id, status: "FAILED" },
    }),
    prisma.broadcastEmailDelivery.count({
      where: { broadcastId: id, status: "FAILED" },
    }),
  ]);

  return { ...broadcast, failureCount: failures, emailFailureCount: emailFailures };
}

export async function createBroadcast(actorId: string, input: BroadcastInput) {
  const data = normalise(input);
  const broadcast = await prisma.telegramBroadcast.create({
    data: { ...data, audience: input.audience, createdById: actorId },
  });
  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.created",
    entityType: "TelegramBroadcast",
    entityId: broadcast.id,
    metadata: {
 name: broadcast.name,
 audience: broadcast.audience,
 sendToUsers: broadcast.sendToUsers,
 channelTarget: broadcast.channelTarget,
 sendToEmail: broadcast.sendToEmail,
 },
  });
  return getBroadcast(broadcast.id);
}

export async function updateBroadcast(actorId: string, id: string, input: BroadcastInput) {
  const existing = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!existing) throw new BroadcastNotFoundError("Broadcast not found.");
  if (existing.status !== "DRAFT") {
    throw new BroadcastNotEditableError(
      "Only a draft can be edited. Duplicate this broadcast to prepare a new version.",
    );
  }

  const data = normalise(input);
  await prisma.telegramBroadcast.update({
    where: { id },
    data: { ...data, audience: input.audience },
  });
  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.updated",
    entityType: "TelegramBroadcast",
    entityId: id,
    previousState: {
 name: existing.name,
 audience: existing.audience,
 sendToUsers: existing.sendToUsers,
 channelTarget: existing.channelTarget,
 sendToEmail: existing.sendToEmail,
 },
    newState: {
 name: data.name,
 audience: input.audience,
 sendToUsers: data.sendToUsers,
 channelTarget: data.channelTarget,
 sendToEmail: data.sendToEmail,
 },
  });
  return getBroadcast(id);
}

export async function duplicateBroadcast(actorId: string, id: string) {
  const source = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!source) throw new BroadcastNotFoundError("Broadcast not found.");

  const copy = await prisma.telegramBroadcast.create({
    data: {
      name: `${source.name} (copy)`.slice(0, 120),
      heading: source.heading,
      body: source.body,
      imageUrl: source.imageUrl,
      linkUrl: source.linkUrl,
      linkLabel: source.linkLabel,
      audience: source.audience,
 sendToUsers: source.sendToUsers,
 channelTarget: source.channelTarget,
      sendToEmail: source.sendToEmail,
      emailSubject: source.emailSubject,
      createdById: actorId,
    },
  });
  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.duplicated",
    entityType: "TelegramBroadcast",
    entityId: copy.id,
    metadata: { sourceId: id },
  });
  return getBroadcast(copy.id);
}

export async function deleteBroadcast(actorId: string, id: string) {
  const existing = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!existing) throw new BroadcastNotFoundError("Broadcast not found.");
  if (existing.status === "SENDING") {
    throw new BroadcastNotEditableError("Cancel the broadcast before deleting it.");
  }
  if (existing.status === "SENT" || existing.status === "PARTIAL") {
    throw new BroadcastNotEditableError(
      "A delivered broadcast is kept as delivery evidence. Cancel and duplicate it instead of deleting.",
    );
  }

  await prisma.telegramBroadcast.delete({ where: { id } });
  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.deleted",
    entityType: "TelegramBroadcast",
    entityId: id,
    metadata: { name: existing.name, status: existing.status },
  });
  return { deleted: true };
}

// === DELIVERY ===
interface DeliveryOutcome {
  userId: string;
  chatId: string;
  status: "SENT" | "FAILED";
  error: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends one message, retrying once when Telegram asks us to slow down.
 *
 * A photo message that Telegram cannot fetch falls back to the text: the
 * announcement matters more than the picture, and a broken image URL must not
 * silently cost every member the message.
 */
async function deliverOne(
  bot: Bot<BotContext>,
  broadcast: {
    heading: string | null;
    body: string;
    imageUrl: string | null;
    linkUrl: string | null;
    linkLabel: string | null;
  },
  recipient: { userId: string; chatId: string },
): Promise<DeliveryOutcome> {
  const text = composeBroadcastHtml(contentOf(broadcast));
  const keyboard = replyMarkup(broadcast);
  const base = { userId: recipient.userId, chatId: recipient.chatId };

  const attempt = async (): Promise<void> => {
    if (broadcast.imageUrl) {
      try {
        await bot.api.sendPhoto(recipient.chatId, broadcast.imageUrl, {
          caption: text,
          parse_mode: "HTML",
          reply_markup: keyboard,
        });
        return;
      } catch (error) {
        const retry = retryAfterSeconds(error);
        if (retry !== null) throw error;
        logger.warn(
          { chatId: recipient.chatId, err: describeSendError(error) },
          "Broadcast photo failed; falling back to a text message",
        );
      }
    }
    await bot.api.sendMessage(recipient.chatId, text, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  };

  for (let tries = 0; ; tries += 1) {
    try {
      await attempt();
      return { ...base, status: "SENT", error: null };
    } catch (error) {
      const retry = retryAfterSeconds(error);
      if (retry !== null && tries < MAX_RETRIES_PER_RECIPIENT) {
        await sleep(retry * 1_000);
        continue;
      }
      return { ...base, status: "FAILED", error: describeSendError(error) };
    }
  }
}

/**
 * Posts one message to the selected channel and records its message id.
 *
 * Uses the same rendering and photo-to-text fallback as the member send, so
 * the channel and the direct messages cannot drift apart.
 */
async function deliverToChannel(
 bot: Bot<BotContext>,
 broadcast: {
 heading: string | null;
 body: string;
 imageUrl: string | null;
 linkUrl: string | null;
 linkLabel: string | null;
 },
 chatId: string,
): Promise<{ status: "SENT" | "FAILED"; messageId: string | null; error: string | null }> {
 const text = composeBroadcastHtml(contentOf(broadcast));
 const keyboard = replyMarkup(broadcast);

 const send = async (): Promise<number> => {
 if (broadcast.imageUrl) {
 try {
 const message = await bot.api.sendPhoto(chatId, broadcast.imageUrl, {
 caption: text,
 parse_mode: "HTML",
 reply_markup: keyboard,
 });
 return message.message_id;
 } catch (error) {
 if (retryAfterSeconds(error) !== null) throw error;
 logger.warn(
 { chatId, err: describeSendError(error) },
 "Channel photo failed; falling back to a text post",
 );
 }
 }
 const message = await bot.api.sendMessage(chatId, text, {
 parse_mode: "HTML",
 reply_markup: keyboard,
 });
 return message.message_id;
 };

 for (let tries = 0; ; tries += 1) {
 try {
 const messageId = await send();
 return { status: "SENT", messageId: String(messageId), error: null };
 } catch (error) {
 const retry = retryAfterSeconds(error);
 if (retry !== null && tries < MAX_RETRIES_PER_RECIPIENT) {
 await sleep(retry * 1_000);
 continue;
 }
 return { status: "FAILED", messageId: null, error: describeSendError(error) };
 }
 }
}

/** Delivers one personalized email and records transport errors as a failed row. */
async function deliverEmailOne(
  broadcast: {
    name: string;
    heading: string | null;
    body: string;
    imageUrl: string | null;
    linkUrl: string | null;
    linkLabel: string | null;
    emailSubject: string | null;
  },
  recipient: { userId: string; email: string },
): Promise<{
  userId: string;
  email: string;
  status: "SENT" | "FAILED";
  messageId: string | null;
  error: string | null;
}> {
  try {
    const rendered = renderBroadcastEmail(
      {
        name: broadcast.name,
        heading: broadcast.heading,
        body: broadcast.body,
        imageUrl: broadcast.imageUrl,
        linkUrl: broadcast.linkUrl,
        linkLabel: broadcast.linkLabel,
        emailSubject: broadcast.emailSubject,
      },
      { unsubscribeUrl: broadcastUnsubscribeUrl(recipient.userId) },
    );
    const result = await sendEmail({
      to: recipient.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    if (!result.success) {
      return {
        userId: recipient.userId,
        email: recipient.email,
        status: "FAILED",
        messageId: null,
        error: "The email transport refused this message.",
      };
    }
    return {
      userId: recipient.userId,
      email: recipient.email,
      status: "SENT",
      messageId: result.messageId ? result.messageId.slice(0, 64) : null,
      error: null,
    };
  } catch (error) {
    return {
      userId: recipient.userId,
      email: recipient.email,
      status: "FAILED",
      messageId: null,
      error: describeSendError(error),
    };
  }
}

/**
 * Runs a queued broadcast to completion.
 *
 * Called by the queue worker. Deliberately tolerant: a broadcast that cannot
 * finish is marked FAILED/PARTIAL and recorded, because an exception here would
 * only retry the same failing run and leave the row stuck in SENDING.
 */
export async function runBroadcast(broadcastId: string): Promise<void> {
  const broadcast = await prisma.telegramBroadcast.findUnique({ where: { id: broadcastId } });
  if (!broadcast) {
    logger.warn({ broadcastId }, "Queued broadcast no longer exists");
    return;
  }
  if (broadcast.status !== "SENDING") {
    logger.info(
      { broadcastId, status: broadcast.status },
      "Broadcast is no longer queued for sending; skipping",
    );
    return;
  }

  const telegramRequested = broadcast.sendToUsers || Boolean(broadcast.channelTarget);
  const bot = telegramRequested ? getBot() : null;
  const botError =
    telegramRequested && !bot
      ? "The Telegram bot is not running, so the Telegram side of this broadcast could not be delivered."
      : null;

  const recipients = broadcast.sendToUsers
    ? await prisma.user.findMany({
        where: audienceWhere(broadcast.audience),
        select: { id: true, telegramChatId: true },
      })
    : [];
  const reachable = recipients.flatMap((user) =>
    user.telegramChatId ? [{ userId: user.id, chatId: user.telegramChatId }] : [],
  );

  const emailRecipients = broadcast.sendToEmail
    ? await prisma.user.findMany({
        where: emailAudienceWhere(broadcast.audience),
        select: { id: true, email: true },
      })
    : [];

  await prisma.telegramBroadcast.update({
    where: { id: broadcastId },
    data: {
      recipientCount: reachable.length,
      emailRecipientCount: emailRecipients.length,
      startedAt: new Date(),
    },
  });

  if (reachable.length === 0 && emailRecipients.length === 0 && !broadcast.channelTarget) {
    const reason =
      broadcast.sendToEmail && !broadcast.sendToUsers
        ? "Nobody in this audience has a verified, subscribed email address, so nothing was sent."
        : "Nobody in this audience is reachable on the selected destinations any more, so nothing was sent.";
    await finishBroadcast(broadcastId, 0, 0, reason);
    return;
  }

  let delivered = 0;
  let failed = 0;
  let emailDelivered = 0;
  let emailFailed = 0;
  let cancelled = false;

  if (bot && broadcast.sendToUsers) {
    for (let offset = 0; offset < reachable.length; offset += SEND_BATCH_SIZE) {
      // Cancellation is checked between rounds, which is the finest granularity
      // that does not put a database read in front of every single message.
      const current = await prisma.telegramBroadcast.findUnique({
        where: { id: broadcastId },
        select: { status: true },
      });
      if (!current || current.status !== "SENDING") {
        cancelled = true;
        break;
      }

      const batch = reachable.slice(offset, offset + SEND_BATCH_SIZE);
      const outcomes = await Promise.all(batch.map((recipient) => deliverOne(bot, broadcast, recipient)));

      for (const outcome of outcomes) {
        if (outcome.status === "SENT") delivered += 1;
        else failed += 1;
      }

      await prisma.telegramBroadcastDelivery.createMany({
        data: outcomes.map((outcome) => ({
          broadcastId,
          userId: outcome.userId,
          chatId: outcome.chatId,
          status: outcome.status,
          error: outcome.error,
          sentAt: outcome.status === "SENT" ? new Date() : null,
        })),
        skipDuplicates: true,
      });

      await prisma.telegramBroadcast.update({
        where: { id: broadcastId },
        data: { deliveredCount: delivered, failedCount: failed },
      });

      if (offset + SEND_BATCH_SIZE < reachable.length) {
        await sleep(SEND_BATCH_DELAY_MS);
      }
    }
  }

  if (broadcast.sendToEmail && emailRecipients.length > 0 && !cancelled) {
    if (!isEmailTransportConfigured()) {
      await prisma.telegramBroadcast.update({
        where: { id: broadcastId },
        data: {
          sendToEmail: true,
          emailError:
            "Email delivery is not configured on this server (SMTP_* or BREVO_API_KEY), so no email was sent.",
        },
      });
    } else {
      for (let offset = 0; offset < emailRecipients.length; offset += EMAIL_BATCH_SIZE) {
        const current = await prisma.telegramBroadcast.findUnique({
          where: { id: broadcastId },
          select: { status: true },
        });
        if (!current || current.status !== "SENDING") {
          cancelled = true;
          break;
        }

        const batch = emailRecipients.slice(offset, offset + EMAIL_BATCH_SIZE);
        const outcomes = await Promise.all(
          batch.map((recipient) =>
            deliverEmailOne(broadcast, { userId: recipient.id, email: recipient.email }),
          ),
        );

        for (const outcome of outcomes) {
          if (outcome.status === "SENT") emailDelivered += 1;
          else emailFailed += 1;
        }

        await prisma.broadcastEmailDelivery.createMany({
          data: outcomes.map((outcome) => ({
            broadcastId,
            userId: outcome.userId,
            email: outcome.email,
            status: outcome.status,
            messageId: outcome.messageId,
            error: outcome.error,
            sentAt: outcome.status === "SENT" ? new Date() : null,
          })),
          skipDuplicates: true,
        });

        await prisma.telegramBroadcast.update({
          where: { id: broadcastId },
          data: { emailDeliveredCount: emailDelivered, emailFailedCount: emailFailed },
        });

        if (offset + EMAIL_BATCH_SIZE < emailRecipients.length) {
          await sleep(EMAIL_BATCH_DELAY_MS);
        }
      }

      await prisma.telegramBroadcast.update({
        where: { id: broadcastId },
        data: { emailSentAt: new Date() },
      });
    }
  }

  if (broadcast.channelTarget) {
    const latest = await prisma.telegramBroadcast.findUnique({
      where: { id: broadcastId },
      select: { status: true },
    });
    if (!latest || latest.status !== "SENDING") {
      cancelled = true;
    } else if (!bot) {
      await prisma.telegramBroadcast.update({
        where: { id: broadcastId },
        data: {
          channelStatus: "FAILED",
          channelError: botError ?? "The Telegram bot is not running.",
        },
      });
    } else {
      const outcome = await deliverToChannel(bot, broadcast, broadcast.channelTarget);
      await prisma.telegramBroadcast.update({
        where: { id: broadcastId },
        data: {
          channelStatus: outcome.status,
          channelMessageId: outcome.messageId,
          channelError: outcome.error,
          channelSentAt: outcome.status === "SENT" ? new Date() : null,
        },
      });
    }
  }

  if (cancelled) {
    logger.info({ broadcastId, delivered, failed, emailDelivered, emailFailed }, "Broadcast cancelled mid-run");
    await recordAuditEvent({
      userId: broadcast.sentById ?? broadcast.createdById,
      eventType: "broadcast.cancelled",
      entityType: "TelegramBroadcast",
      entityId: broadcastId,
      metadata: { delivered, failed, emailDelivered, emailFailed, recipients: reachable.length },
    });
    return;
  }

  await finishBroadcast(broadcastId, delivered, failed, botError ?? undefined);
}

/** Writes the terminal state and the closing audit row. */
async function finishBroadcast(
  broadcastId: string,
  delivered: number,
  failed: number,
  error?: string,
): Promise<void> {
  const state = await prisma.telegramBroadcast.findUnique({
    where: { id: broadcastId },
    select: {
      sendToUsers: true,
      sendToEmail: true,
      channelTarget: true,
      channelStatus: true,
      channelError: true,
      recipientCount: true,
      emailRecipientCount: true,
      emailDeliveredCount: true,
      emailFailedCount: true,
      emailError: true,
    },
  });
  const status = resolveBroadcastStatus({
    sendToUsers: state?.sendToUsers ?? true,
    delivered,
    failed,
    channelTarget: state?.channelTarget ?? null,
    channelStatus: state?.channelStatus ?? null,
    sendToEmail: state?.sendToEmail ?? false,
    emailDelivered: state?.emailDeliveredCount ?? 0,
    emailFailed: state?.emailFailedCount ?? 0,
  });
  const total = delivered + failed;
  const reasons: string[] = [];
  if (error) reasons.push(error);
  if (state?.channelStatus === "FAILED" && state.channelError) {
    reasons.push(`Channel post failed: ${state.channelError}`);
  }
  if (state?.sendToEmail && state.emailError) {
    reasons.push(state.emailError);
  }
  if (state?.sendToEmail && state.emailRecipientCount === 0) {
    reasons.push("No verified, subscribed email address matched the selected audience, so no email was sent.");
  }
  if (state?.sendToEmail && (state.emailFailedCount ?? 0) > 0) {
    reasons.push(
      `${state.emailFailedCount} of ${state.emailRecipientCount} emails failed. See the email log.`,
    );
  }
  if (state?.sendToUsers && state.recipientCount === 0 && (state.channelTarget || state.sendToEmail)) {
    reasons.push("No linked member matched the selected audience, so only the other destinations received this broadcast.");
  }
  if (state?.sendToUsers && failed > 0 && delivered === 0) {
    reasons.push("Telegram refused every direct message in this broadcast.");
  } else if (state?.sendToUsers && failed > 0) {
    reasons.push(`${failed} of ${total} direct messages failed. See the per-recipient log.`);
  }
  const reason = reasons.length > 0 ? reasons.join(" ") : null;

  await prisma.telegramBroadcast.update({
    where: { id: broadcastId },
    data: {
      status,
      sentAt: new Date(),
      deliveredCount: delivered,
      failedCount: failed,
      lastError: reason,
    },
  });

  const row = await prisma.telegramBroadcast.findUnique({
    where: { id: broadcastId },
    select: {
      name: true,
      audience: true,
      sentById: true,
      createdById: true,
      sendToUsers: true,
      sendToEmail: true,
      channelTarget: true,
      channelStatus: true,
      emailDeliveredCount: true,
      emailFailedCount: true,
    },
  });

  await recordAuditEvent({
    userId: row?.sentById ?? row?.createdById,
    eventType: status === "SENT" ? "broadcast.completed" : "broadcast.failed",
    entityType: "TelegramBroadcast",
    entityId: broadcastId,
    metadata: {
      name: row?.name,
      audience: row?.audience,
      sendToUsers: row?.sendToUsers,
      sendToEmail: row?.sendToEmail,
      channelTarget: row?.channelTarget,
      channelStatus: row?.channelStatus,
      emailDelivered: row?.emailDeliveredCount,
      emailFailed: row?.emailFailedCount,
      status,
      delivered,
      failed,
      error: reason,
    },
  });

  logger.info(
    {
      broadcastId,
      status,
      delivered,
      failed,
      emailDelivered: row?.emailDeliveredCount,
      emailFailed: row?.emailFailedCount,
    },
    "Broadcast finished",
  );
}

/** Marks a broadcast FAILED when its worker job dies outside runBroadcast. */
export async function markBroadcastFailure(broadcastId: string, error: unknown): Promise<void> {
  const message = describeSendError(error);
  const existing = await prisma.telegramBroadcast.findUnique({
    where: { id: broadcastId },
    select: { status: true },
  });
  if (!existing || existing.status !== "SENDING") return;

  // The job may have died after recording some deliveries. Count what is on
  // disk so the run is not reported as "0 delivered" while the log shows rows.
  const [delivered, failed, emailDelivered, emailFailed] = await Promise.all([
    prisma.telegramBroadcastDelivery.count({ where: { broadcastId, status: "SENT" } }),
    prisma.telegramBroadcastDelivery.count({ where: { broadcastId, status: "FAILED" } }),
    prisma.broadcastEmailDelivery.count({ where: { broadcastId, status: "SENT" } }),
    prisma.broadcastEmailDelivery.count({ where: { broadcastId, status: "FAILED" } }),
  ]);
  await prisma.telegramBroadcast.update({
    where: { id: broadcastId },
    data: { emailDeliveredCount: emailDelivered, emailFailedCount: emailFailed },
  });
  await finishBroadcast(broadcastId, delivered, failed, message);
}

// === DISPATCH ===
export async function queueBroadcast(actorId: string, id: string) {
  const broadcast = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!broadcast) throw new BroadcastNotFoundError("Broadcast not found.");
  if (broadcast.status !== "DRAFT") {
    throw new BroadcastNotSendableError(
      `Only a draft can be sent. This broadcast is ${broadcast.status}.`
    );
  }
  const limits = fitsTelegramLimits({
    heading: broadcast.heading,
    body: broadcast.body,
    imageUrl: broadcast.imageUrl,
  });
  if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");
  const telegramRequested = broadcast.sendToUsers || Boolean(broadcast.channelTarget);
  if (telegramRequested && !getBot()) {
    throw new BroadcastBotUnavailableError(
      "The Telegram bot is not running, so the Telegram part of this broadcast cannot be delivered. Check the bot status on this page and TELEGRAM_BOT_TOKEN.",
    );
  }
  if (broadcast.sendToEmail && !isEmailTransportConfigured()) {
    throw new BroadcastValidationError(
      "Email delivery is not configured on this server. Add SMTP_HOST/SMTP_USER/SMTP_PASS or BREVO_API_KEY, then ask a developer to restart the API.",
    );
  }

  if (broadcast.channelTarget) {
 const allowed = parseChannelTargets(env.PUBLISHING_ALLOWED_CHANNELS);
 if (!env.PUBLISHING_ENABLED || !findChannelTarget(broadcast.channelTarget, allowed)) {
 throw new BroadcastValidationError(
 "The selected channel is no longer in this server's allow-list. Edit the draft and choose a configured channel."
 );
 }
 }
 const recipients = broadcast.sendToUsers ? await countAudience(broadcast.audience) : 0;
  const emailRecipients = broadcast.sendToEmail
    ? await countEmailAudience(broadcast.audience)
    : 0;
  if (recipients === 0 && emailRecipients === 0 && !broadcast.channelTarget) {
    if (broadcast.sendToEmail && !broadcast.sendToUsers) {
      throw new BroadcastAudienceEmptyError(
        "Nobody in this audience has a verified email address that is still subscribed, so there is nothing to email.",
      );
    }
    throw new BroadcastAudienceEmptyError(
      "Nobody matches this audience on the selected destinations right now, so there is nothing to send.",
    );
  }

  // Conditional claim: two admins pressing Send at once must produce one run.
  const claimed = await prisma.telegramBroadcast.updateMany({
    where: { id, status: "DRAFT" },
    data: {
      status: "SENDING",
      sentById: actorId,
      queuedAt: new Date(),
      recipientCount: recipients,
      deliveredCount: 0,
      failedCount: 0,
      emailRecipientCount: emailRecipients,
      emailDeliveredCount: 0,
      emailFailedCount: 0,
      emailError: null,
      emailSentAt: null,
      lastError: null,
    },
  });
  if (claimed.count === 0) {
    throw new BroadcastNotSendableError("This broadcast was already queued by another action.");
  }

  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.queued",
    entityType: "TelegramBroadcast",
    entityId: id,
    metadata: {
 name: broadcast.name,
 audience: broadcast.audience,
 sendToUsers: broadcast.sendToUsers,
 channelTarget: broadcast.channelTarget,
 sendToEmail: broadcast.sendToEmail,
 recipients,
 emailRecipients,
 },
  });

  try {
    await telegramBroadcastQueue.add(
      "send",
      { broadcastId: id },
      { jobId: `broadcast-${id}`, removeOnComplete: 100, removeOnFail: 200, attempts: 1 },
    );
  } catch (error) {
    // Redis rejected the job: put the row back to DRAFT so the admin can retry
    // instead of leaving it stuck in SENDING with nothing processing it.
    await prisma.telegramBroadcast.update({
      where: { id },
      data: {
        status: "DRAFT",
        queuedAt: null,
        sentById: null,
        recipientCount: 0,
        emailRecipientCount: 0,
        emailDeliveredCount: 0,
        emailFailedCount: 0,
        emailSentAt: null,
      },
    });
    logger.error({ err: describeSendError(error), broadcastId: id }, "Could not queue broadcast");
    throw new BroadcastQueueUnavailableError(
      "The delivery queue is unavailable (Redis). The broadcast was not sent; try again once Redis is reachable.",
    );
  }

  return getBroadcast(id);
}

export async function cancelBroadcast(actorId: string, id: string) {
  const broadcast = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!broadcast) throw new BroadcastNotFoundError("Broadcast not found.");
  if (broadcast.status !== "SENDING") {
    throw new BroadcastNotSendableError("Only a broadcast in progress can be cancelled.");
  }

  const cancelled = await prisma.telegramBroadcast.updateMany({
    where: { id, status: "SENDING" },
    data: { status: "CANCELLED" },
  });
  if (cancelled.count === 0) {
    throw new BroadcastNotSendableError("The broadcast had already finished.");
  }

  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.cancel_requested",
    entityType: "TelegramBroadcast",
    entityId: id,
    metadata: { name: broadcast.name },
  });
  return getBroadcast(id);
}

/**
 * Delivers the broadcast to the caller's own Telegram chat.
 *
 * The step between writing and sending to everybody: it proves the copy, the
 * formatting, the image and the button on a real client before thousands of
 * members see a typo.
 */
export async function sendBroadcastTest(actorId: string, id: string) {
  const broadcast = await prisma.telegramBroadcast.findUnique({ where: { id } });
  if (!broadcast) throw new BroadcastNotFoundError("Broadcast not found.");

  const limits = fitsTelegramLimits({
    heading: broadcast.heading,
    body: broadcast.body,
    imageUrl: broadcast.imageUrl,
  });
  if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");

  const wantsEmail = broadcast.sendToEmail;
  // A channel-only draft has no member destination to preview; the old
  // behaviour of sending the copy to the author is still the useful test.
  const wantsTelegram = broadcast.sendToUsers || !wantsEmail;
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { telegramChatId: true, email: true, emailVerified: true },
  });
  if (!actor) throw new BroadcastValidationError("Your account could not be loaded for the test.");

  const errors: string[] = [];
  let telegramSent = false;
  let emailSent = false;

  if (wantsTelegram) {
    const bot = getBot();
    if (!bot) {
      errors.push("The Telegram bot is not running.");
    } else if (!actor.telegramChatId) {
      errors.push(
        "Your own account has no linked Telegram chat, so there is nowhere to send the Telegram test.",
      );
    } else {
      const outcome = await deliverOne(bot, broadcast, {
        userId: actorId,
        chatId: actor.telegramChatId,
      });
      if (outcome.status === "FAILED") {
        errors.push(`Telegram refused the test message: ${outcome.error ?? "unknown error"}`);
      } else {
        telegramSent = true;
      }
    }
  }

  if (wantsEmail) {
    if (!isEmailTransportConfigured()) {
      errors.push("Email delivery is not configured on this server.");
    } else if (!actor.email) {
      errors.push("Your account has no email address.");
    } else if (!actor.emailVerified) {
      errors.push("Your account email is not verified, so it is not a safe test destination.");
    } else {
      const rendered = renderBroadcastEmail(
        {
          name: broadcast.name,
          heading: broadcast.heading,
          body: broadcast.body,
          imageUrl: broadcast.imageUrl,
          linkUrl: broadcast.linkUrl,
          linkLabel: broadcast.linkLabel,
          emailSubject: broadcast.emailSubject,
        },
        { test: true },
      );
      const result = await sendEmail({
        to: actor.email,
        subject: `[Test] ${rendered.subject}`.slice(0, 160),
        html: rendered.html,
        text: rendered.text,
      });
      if (!result.success) {
        errors.push("The email transport refused the test message.");
      } else {
        emailSent = true;
      }
    }
  }

  if (!telegramSent && !emailSent) {
    // Preserve the specific error for the original Telegram-only case; a mixed
    // draft can fail on either destination, so its message lists every reason.
    if (wantsTelegram && !wantsEmail && !actor.telegramChatId) {
      throw new BroadcastRecipientNotLinkedError(
        "Your account has no linked Telegram chat, so there is nowhere to send the test."
      );
    }
    throw new BroadcastValidationError(`Test not sent: ${errors.join(" ")}`);
  }

  await recordAuditEvent({
    userId: actorId,
    eventType: "broadcast.test_sent",
    entityType: "TelegramBroadcast",
    entityId: id,
    metadata: { name: broadcast.name, telegramSent, emailSent, warnings: errors },
  });
  return { sent: true, telegramSent, emailSent, warnings: errors };
}

/** Exposed for the worker: the bot used by a run (null when not started). */
export function broadcastBot(): Bot<BotContext> | null {
  return getBot();
}
