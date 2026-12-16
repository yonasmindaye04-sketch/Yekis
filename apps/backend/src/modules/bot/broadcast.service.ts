// === IMPORTS ===
import { InlineKeyboard } from "grammy";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { getBot } from "./bot.service.js";
import type { BotContext } from "./types.js";
import type { Bot } from "grammy";
import type { Prisma } from "@prisma/client";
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
  hasTelegramDestination,
  parseChannelTargets,
  resolveBroadcastStatus,
  resolveDestinationOutcome,
  retryAfterSeconds,
  smsAudienceWhere,
  type BroadcastAudience,
  type BroadcastContent,
} from "./broadcast.message.js";
import {
  broadcastEmailSubject,
  broadcastUnsubscribeUrl,
  renderBroadcastEmail,
} from "./broadcast.email.js";
import {
  broadcastSmsUnsubscribeUrl,
  describeSmsProviderFailure,
  fitsSmsLimits,
  renderBroadcastSms,
  SMS_CANCELLED_PREFIX,
  SMS_COMPLIANCE_SKIP_PREFIX,
  SMS_PROVIDER_UNAVAILABLE_ERROR,
  SMS_UNCONFIRMED_PREFIX,
} from "./broadcast.sms.js";
import { getSmsConfig, sendSms } from "../notifications/sms.client.js";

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
/** SMS providers can throttle aggressively; keep each fan-out small. */
const SMS_BATCH_SIZE = 5;
const SMS_BATCH_DELAY_MS = 750;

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
 /** Deliver one SMS per eligible member (default false). */
 sendToSms?: boolean;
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
 /** True when one of the supported SMS providers can carry a message. */
 smsConfigured: boolean;
 /** The configured SMS provider id, or null when SMS is unavailable. */
 smsProvider: string | null;
}

/** Configured destinations, exposed so the composer can offer them. */
export function listDestinations(): BroadcastDestinations {
 const allowed = env.PUBLISHING_ENABLED
 ? parseChannelTargets(env.PUBLISHING_ALLOWED_CHANNELS)
 : [];
 const sms = getSmsConfig();
 return {
 publishingEnabled: env.PUBLISHING_ENABLED,
 channels: allowed.map((id) => ({ id, label: id })),
 emailConfigured: isEmailTransportConfigured(),
 smsConfigured: sms.provider !== null,
 smsProvider: sms.provider,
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

  const sendToUsers = input.sendToUsers ?? true;
  const sendToEmail = input.sendToEmail ?? false;
  const sendToSms = input.sendToSms ?? false;
  if (sendToSms) {
    const smsLimits = fitsSmsLimits({ heading, body, linkUrl, linkLabel });
    if (!smsLimits.ok) {
      throw new BroadcastValidationError(smsLimits.reason ?? "The SMS copy is too long.");
    }
  }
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
 if (hasTelegramDestination({ sendToUsers, channelTarget })) {
    const limits = fitsTelegramLimits({ heading, body, imageUrl });
    if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");
  }

  if (!sendToUsers && !channelTarget && !sendToEmail && !sendToSms) {
 throw new BroadcastValidationError(
 "Choose at least one destination: bot users, a channel, email, or SMS."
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
 sendToSms,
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
  /** Members reachable by SMS, after phone verification and opt-out checks. */
  smsRecipients: number;
}

/** Recipient counts for every audience, so the composer shows real reach. */
export async function listAudiences(): Promise<AudienceOption[]> {
  const audiences = Object.keys(AUDIENCE_COPY) as BroadcastAudience[];
  const [counts, emailCounts, smsCounts] = await Promise.all([
    Promise.all(audiences.map((audience) => prisma.user.count({ where: audienceWhere(audience) }))),
    Promise.all(
      audiences.map((audience) => prisma.user.count({ where: emailAudienceWhere(audience) })),
    ),
    Promise.all(
      audiences.map((audience) => prisma.user.count({ where: smsAudienceWhere(audience) })),
    ),
  ]);
  return audiences.map((audience, i) => ({
    audience,
    label: AUDIENCE_COPY[audience].label,
    description: AUDIENCE_COPY[audience].description,
    recipients: counts[i] ?? 0,
    emailRecipients: emailCounts[i] ?? 0,
    smsRecipients: smsCounts[i] ?? 0,
  }));
}

export function countAudience(audience: BroadcastAudience): Promise<number> {
  return prisma.user.count({ where: audienceWhere(audience) });
}

export function countEmailAudience(audience: BroadcastAudience): Promise<number> {
  return prisma.user.count({ where: emailAudienceWhere(audience) });
}

export function countSmsAudience(audience: BroadcastAudience): Promise<number> {
  return prisma.user.count({ where: smsAudienceWhere(audience) });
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
    },
  });
  if (!broadcast) throw new BroadcastNotFoundError("Broadcast not found.");

  // Failed rows are loaded separately and placed first. Reading only the first
  // 100 chronological rows would hide every failure whenever a successful
  // batch appeared earlier in a large broadcast.
  const [
    failedDeliveries,
    sentDeliveries,
    failedEmailDeliveries,
    sentEmailDeliveries,
    failedSmsDeliveries,
    sentSmsDeliveries,
    failures,
    emailFailures,
    smsFailures,
  ] = await Promise.all([
    prisma.telegramBroadcastDelivery.findMany({
      where: { broadcastId: id, status: "FAILED" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, email: true, displayName: true } } },
    }),
    prisma.telegramBroadcastDelivery.findMany({
      where: { broadcastId: id, status: "SENT" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, email: true, displayName: true } } },
    }),
    prisma.broadcastEmailDelivery.findMany({
      where: { broadcastId: id, status: "FAILED" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    }),
    prisma.broadcastEmailDelivery.findMany({
      where: { broadcastId: id, status: "SENT" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    }),
    prisma.broadcastSmsDelivery.findMany({
      where: { broadcastId: id, status: "FAILED" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    }),
    prisma.broadcastSmsDelivery.findMany({
      where: { broadcastId: id, status: "SENT" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    }),
    prisma.telegramBroadcastDelivery.count({
      where: { broadcastId: id, status: "FAILED" },
    }),
    prisma.broadcastEmailDelivery.count({
      where: { broadcastId: id, status: "FAILED" },
    }),
    prisma.broadcastSmsDelivery.count({
      where: { broadcastId: id, status: "FAILED" },
    }),
  ]);

  return {
    ...broadcast,
    deliveries: [...failedDeliveries, ...sentDeliveries].slice(0, 100),
    emailDeliveries: [...failedEmailDeliveries, ...sentEmailDeliveries].slice(0, 100),
    smsDeliveries: [...failedSmsDeliveries, ...sentSmsDeliveries].slice(0, 100),
    failureCount: failures,
    emailFailureCount: emailFailures,
    smsFailureCount: smsFailures,
  };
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
 sendToSms: broadcast.sendToSms,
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
 sendToSms: existing.sendToSms,
 },
    newState: {
 name: data.name,
 audience: input.audience,
 sendToUsers: data.sendToUsers,
 channelTarget: data.channelTarget,
 sendToEmail: data.sendToEmail,
 sendToSms: data.sendToSms,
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
      sendToSms: source.sendToSms,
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

interface SmsDeliveryOutcome {
  userId: string;
  phone: string;
  status: "SENT" | "FAILED";
  provider: string | null;
  error: string | null;
}

/** Re-reads the member's current SMS eligibility and verified destination. */
async function currentSmsRecipient(
  audience: BroadcastAudience,
  recipient: { userId: string; phone: string },
): Promise<{ phone: string; skipReason: string | null }> {
  const current = await prisma.user.findFirst({
    where: {
      id: recipient.userId,
      ...smsAudienceWhere(audience),
    },
    select: { id: true, phone: true, phoneVerifiedAt: true },
  });

  if (!current) {
    return {
      phone: recipient.phone,
      skipReason: `${SMS_COMPLIANCE_SKIP_PREFIX} the member is no longer eligible for SMS broadcasts.`,
    };
  }
  if (current.phone !== recipient.phone) {
    return {
      phone: recipient.phone,
      skipReason: `${SMS_COMPLIANCE_SKIP_PREFIX} the verified phone changed after the broadcast was queued.`,
    };
  }
  return { phone: current.phone, skipReason: null };
}

/**
 * Delivers one personalized SMS after a final eligibility check.
 *
 * The audience query at dispatch is only a snapshot. A member can opt out,
 * be suspended, or replace the verified phone while the queue is waiting, so
 * the current user row is read immediately before every send. A changed phone
 * is skipped as well: the queued destination is no longer the destination the
 * member currently verifies.
 */
async function deliverSmsOne(
  broadcast: {
    audience: BroadcastAudience;
    heading: string | null;
    body: string;
    linkUrl: string | null;
    linkLabel: string | null;
  },
  recipient: { userId: string; phone: string },
): Promise<SmsDeliveryOutcome> {
  const current = await currentSmsRecipient(broadcast.audience, recipient);
  if (current.skipReason) {
    return {
      userId: recipient.userId,
      phone: current.phone,
      status: "FAILED",
      provider: null,
      error: current.skipReason,
    };
  }

  try {
    const rendered = renderBroadcastSms(
      {
        heading: broadcast.heading,
        body: broadcast.body,
        linkUrl: broadcast.linkUrl,
        linkLabel: broadcast.linkLabel,
      },
      { unsubscribeUrl: broadcastSmsUnsubscribeUrl(recipient.userId) },
    );
    const result = await sendSms({ phone: current.phone, message: rendered });
    if (!result.sent) {
      return {
        userId: recipient.userId,
        phone: current.phone,
        status: "FAILED",
        provider: result.provider ?? null,
        error: describeSmsProviderFailure(result.reason),
      };
    }
    return {
      userId: recipient.userId,
      phone: current.phone,
      status: "SENT",
      provider: result.provider ?? null,
      error: null,
    };
  } catch (error) {
    return {
      userId: recipient.userId,
      phone: current.phone,
      status: "FAILED",
      provider: null,
      error: describeSendError(error),
    };
  }
}

/** Claims durable SMS snapshot rows before a provider request can start. */
async function claimSmsRecipients(
  broadcastId: string,
  recipients: Array<{ userId: string; phone: string }>,
): Promise<Array<{ userId: string; phone: string }>> {
  const claimed = await Promise.all(
    recipients.map(async (recipient) => {
      const result = await prisma.broadcastSmsDelivery.updateMany({
        where: {
          broadcastId,
          userId: recipient.userId,
          status: "PENDING",
        },
        data: { status: "SENDING" },
      });
      return result.count === 1 ? recipient : null;
    }),
  );
  return claimed.filter(
    (recipient): recipient is { userId: string; phone: string } => recipient !== null,
  );
}

/** Finalises claimed SMS rows. The SENDING guard prevents a duplicate write. */
async function recordSmsOutcomes(
  broadcastId: string,
  outcomes: SmsDeliveryOutcome[],
): Promise<void> {
  if (outcomes.length === 0) return;
  await Promise.all(
    outcomes.map((outcome) =>
      prisma.broadcastSmsDelivery.updateMany({
        where: {
          broadcastId,
          userId: outcome.userId,
          status: "SENDING",
        },
        data: {
          status: outcome.status,
          provider: outcome.provider,
          error: outcome.error,
          sentAt: outcome.status === "SENT" ? new Date() : null,
        },
      }),
    ),
  );
}

type SmsEvidenceClient = Pick<Prisma.TransactionClient, "broadcastSmsDelivery">;

/** Reads the durable SMS counters back from evidence after every batch. */
async function smsEvidenceCounts(
  broadcastId: string,
  client: SmsEvidenceClient = prisma,
): Promise<{
  delivered: number;
  failed: number;
  skipped: number;
  unconfirmed: number;
  cancelled: number;
  pending: number;
  sending: number;
  total: number;
}> {
  const [delivered, failed, skipped, unconfirmed, cancelled, pending, sending] =
    await Promise.all([
      client.broadcastSmsDelivery.count({ where: { broadcastId, status: "SENT" } }),
      client.broadcastSmsDelivery.count({ where: { broadcastId, status: "FAILED" } }),
      client.broadcastSmsDelivery.count({
        where: { broadcastId, status: "FAILED", error: { startsWith: SMS_COMPLIANCE_SKIP_PREFIX } },
      }),
      client.broadcastSmsDelivery.count({
        where: { broadcastId, status: "FAILED", error: { startsWith: SMS_UNCONFIRMED_PREFIX } },
      }),
      client.broadcastSmsDelivery.count({
        where: { broadcastId, status: "FAILED", error: { startsWith: SMS_CANCELLED_PREFIX } },
      }),
      client.broadcastSmsDelivery.count({ where: { broadcastId, status: "PENDING" } }),
      client.broadcastSmsDelivery.count({ where: { broadcastId, status: "SENDING" } }),
    ]);
  return {
    delivered,
    failed,
    skipped,
    unconfirmed,
    cancelled,
    pending,
    sending,
    // Total is the durable queue-time snapshot, including rows that have not
    // reached a terminal state yet. It must never shrink to the number of
    // evidence rows processed by the current worker attempt.
    total: delivered + failed + pending + sending,
  };
}

/** Closes unresolved SMS rows without inventing recipients from live state. */
async function failUnresolvedSms(broadcastId: string, error: string): Promise<void> {
  await prisma.broadcastSmsDelivery.updateMany({
    where: { broadcastId, status: { in: ["PENDING", "SENDING"] } },
    data: { status: "FAILED", error, sentAt: null },
  });
}

/**
 * Closes SMS work left after cancellation, preserving terminal outcomes.
 *
 * PENDING rows never reached a provider and are recorded as cancelled. A
 * SENDING row may already have an in-flight provider request whose result is
 * unknown, so it is recorded as unconfirmed rather than claiming it was never
 * attempted. Must run in the same transaction that transitions the broadcast
 * to CANCELLED so a worker cannot race the closing evidence.
 */
async function closeSmsForCancellation(
  client: SmsEvidenceClient,
  broadcastId: string,
) {
  await client.broadcastSmsDelivery.updateMany({
    where: { broadcastId, status: "PENDING" },
    data: {
      status: "FAILED",
      error: `${SMS_CANCELLED_PREFIX} the broadcast was cancelled before this recipient was processed.`,
      sentAt: null,
    },
  });
  await client.broadcastSmsDelivery.updateMany({
    where: { broadcastId, status: "SENDING" },
    data: {
      status: "FAILED",
      error: `${SMS_UNCONFIRMED_PREFIX} after cancellation; the provider outcome was not recorded.`,
      sentAt: null,
    },
  });
  return smsEvidenceCounts(broadcastId, client);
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

  // A previous worker may have claimed a recipient and stopped before it
  // could record the provider result. Never send that claim again: close it
  // as unconfirmed and let only untouched PENDING snapshot rows proceed.
  if (broadcast.sendToSms) {
    await prisma.broadcastSmsDelivery.updateMany({
      where: { broadcastId, status: "SENDING" },
      data: {
        status: "FAILED",
        error: `${SMS_UNCONFIRMED_PREFIX} before this SMS delivery could be confirmed.`,
        sentAt: null,
      },
    });
  }

  const smsRecipients = broadcast.sendToSms
    ? await prisma.broadcastSmsDelivery.findMany({
        where: { broadcastId, status: "PENDING" },
        select: { userId: true, phone: true },
      })
    : [];

  const started = await prisma.telegramBroadcast.updateMany({
    where: { id: broadcastId, status: "SENDING" },
    data: {
      recipientCount: reachable.length,
      emailRecipientCount: emailRecipients.length,
      startedAt: new Date(),
    },
  });
  if (started.count === 0) {
    logger.info({ broadcastId }, "Broadcast was cancelled before the worker started");
    return;
  }

  const smsSnapshotCount = broadcast.sendToSms ? broadcast.smsRecipientCount : 0;
  if (
    reachable.length === 0 &&
    emailRecipients.length === 0 &&
    smsSnapshotCount === 0 &&
    !broadcast.channelTarget
  ) {
    const reason =
      broadcast.sendToSms && !broadcast.sendToUsers && !broadcast.sendToEmail
        ? "Nobody in this audience has a verified, subscribed phone number, so nothing was sent."
        : broadcast.sendToEmail && !broadcast.sendToUsers && !broadcast.sendToSms
          ? "Nobody in this audience has a verified, subscribed email address, so nothing was sent."
          : "Nobody in this audience is reachable on the selected destinations any more, so nothing was sent.";
    await finishBroadcast(broadcastId, 0, 0, reason);
    return;
  }

  let delivered = 0;
  let failed = 0;
  let emailDelivered = 0;
  let emailFailed = 0;
  let smsDelivered = 0;
  let smsFailed = 0;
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

  if (broadcast.sendToSms && smsRecipients.length > 0 && !cancelled) {
    if (getSmsConfig().provider === null) {
      // A provider outage is still a delivery outcome for every selected
      // recipient. Record one failed row each so the evidence and counters do
      // not claim that an unavailable SMS leg simply had no failures.
      const outcomes: SmsDeliveryOutcome[] = [];
      for (let offset = 0; offset < smsRecipients.length; offset += SMS_BATCH_SIZE) {
        const current = await prisma.telegramBroadcast.findUnique({
          where: { id: broadcastId },
          select: { status: true },
        });
        if (!current || current.status !== "SENDING") {
          cancelled = true;
          break;
        }

        const batch = smsRecipients.slice(offset, offset + SMS_BATCH_SIZE);
        const claimed = await claimSmsRecipients(broadcastId, batch);
        const checked = await Promise.all(
          claimed.map(async (recipient) => {
            const current = await currentSmsRecipient(broadcast.audience, recipient);
            return {
              userId: recipient.userId,
              phone: current.phone,
              status: "FAILED" as const,
              provider: null,
              error: current.skipReason ?? SMS_PROVIDER_UNAVAILABLE_ERROR,
            };
          }),
        );
        outcomes.push(...checked);
      }
      await recordSmsOutcomes(broadcastId, outcomes);
      const counts = await smsEvidenceCounts(broadcastId);
      smsDelivered = counts.delivered;
      smsFailed = counts.failed;
      const progress = await prisma.telegramBroadcast.updateMany({
        where: { id: broadcastId, status: "SENDING" },
        data: {
          smsDeliveredCount: counts.delivered,
          smsFailedCount: counts.failed,
          smsError: SMS_PROVIDER_UNAVAILABLE_ERROR,
        },
      });
      if (progress.count === 0) cancelled = true;
    } else {
      for (let offset = 0; offset < smsRecipients.length; offset += SMS_BATCH_SIZE) {
        const current = await prisma.telegramBroadcast.findUnique({
          where: { id: broadcastId },
          select: { status: true },
        });
        if (!current || current.status !== "SENDING") {
          cancelled = true;
          break;
        }

        const batch = smsRecipients.slice(offset, offset + SMS_BATCH_SIZE);
        const claimed = await claimSmsRecipients(broadcastId, batch);
        const outcomes = await Promise.all(
          claimed.map((recipient) => deliverSmsOne(broadcast, recipient)),
        );

        await recordSmsOutcomes(broadcastId, outcomes);
        const counts = await smsEvidenceCounts(broadcastId);
        smsDelivered = counts.delivered;
        smsFailed = counts.failed;
        const progress = await prisma.telegramBroadcast.updateMany({
          where: { id: broadcastId, status: "SENDING" },
          data: {
            smsDeliveredCount: counts.delivered,
            smsFailedCount: counts.failed,
          },
        });
        if (progress.count === 0) {
          cancelled = true;
          break;
        }

        if (offset + SMS_BATCH_SIZE < smsRecipients.length) {
          await sleep(SMS_BATCH_DELAY_MS);
        }
      }

      if (!cancelled) {
        const marked = await prisma.telegramBroadcast.updateMany({
          where: { id: broadcastId, status: "SENDING" },
          data: { smsSentAt: new Date() },
        });
        if (marked.count === 0) cancelled = true;
      }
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
    // cancelBroadcast() atomically closed the CANCELLED row, the SMS snapshot
    // rows and wrote the closing audit event. The worker only stops; it must
    // not write counters or a second closing audit into the cancelled run.
    logger.info(
      { broadcastId, delivered, failed, emailDelivered, emailFailed, smsDelivered, smsFailed },
      "Broadcast cancelled mid-run",
    );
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
      status: true,
      sendToUsers: true,
      sendToEmail: true,
      sendToSms: true,
      channelTarget: true,
      channelStatus: true,
      channelError: true,
      recipientCount: true,
      emailRecipientCount: true,
      emailDeliveredCount: true,
      emailFailedCount: true,
      emailError: true,
      smsRecipientCount: true,
      smsDeliveredCount: true,
      smsFailedCount: true,
      smsError: true,
    },
  });
  // A late worker must not mutate delivery evidence after cancellation or
  // another terminal transition.
  if (!state || state.status !== "SENDING") return;

  // Never finish with unresolved snapshot rows hidden from the counters. This
  // is also the recovery path for a worker that stopped between a claim and
  // its outcome write.
  if (state.sendToSms) {
    await failUnresolvedSms(
      broadcastId,
      `${SMS_UNCONFIRMED_PREFIX} before this SMS delivery could be confirmed.`,
    );
  }
  const smsCounts = await smsEvidenceCounts(broadcastId);

  // The queue-time aggregate is authoritative. Evidence counters describe
  // outcomes; they must not shrink the audience merely because a worker has
  // processed only part of the snapshot (or privacy erasure removed rows).
  const smsRecipientCount = state?.sendToSms ? state.smsRecipientCount : 0;
  const status = resolveBroadcastStatus({
    sendToUsers: state?.sendToUsers ?? false,
    delivered,
    failed,
    channelTarget: state?.channelTarget ?? null,
    channelStatus: state?.channelStatus ?? null,
    sendToEmail: state?.sendToEmail ?? false,
    emailDelivered: state?.emailDeliveredCount ?? 0,
    emailFailed: state?.emailFailedCount ?? 0,
    sendToSms: state?.sendToSms ?? false,
    smsDelivered: smsCounts.delivered,
    smsFailed: smsCounts.failed,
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

  const smsProviderFailed = Math.max(
    0,
    smsCounts.failed - smsCounts.skipped - smsCounts.unconfirmed - smsCounts.cancelled,
  );
  const smsFailureDetails: string[] = [];
  if (smsProviderFailed > 0) {
    smsFailureDetails.push(`${smsProviderFailed} failed at the SMS provider`);
  }
  if (smsCounts.skipped > 0) {
    smsFailureDetails.push(
      `${smsCounts.skipped} skipped by the final eligibility/phone check`,
    );
  }
  if (smsCounts.unconfirmed > 0) {
    smsFailureDetails.push(
      `${smsCounts.unconfirmed} unconfirmed because the worker stopped`,
    );
  }
  if (smsCounts.cancelled > 0) {
    smsFailureDetails.push(`${smsCounts.cancelled} cancelled before processing`);
  }
  const smsFailureSummary =
    smsCounts.failed > 0
      ? `${smsCounts.failed} of ${smsCounts.total} SMS messages were not confirmed as accepted${
          smsFailureDetails.length > 0 ? ` (${smsFailureDetails.join("; ")})` : ""
        }. See the SMS log.`
      : null;
  const smsErrorParts = [state?.sendToSms ? state.smsError : null, smsFailureSummary].filter(
    (part): part is string => Boolean(part),
  );
  const smsError = smsErrorParts.length > 0 ? smsErrorParts.join(" ") : null;
  if (smsError) reasons.push(smsError);
  if (state?.sendToSms && smsRecipientCount === 0) {
    reasons.push("No verified, subscribed phone number matched the selected audience, so no SMS was sent.");
  }
  if (state?.sendToUsers && state.recipientCount === 0 && (state.channelTarget || state.sendToEmail || state.sendToSms)) {
    reasons.push("No linked member matched the selected audience, so only the other destinations received this broadcast.");
  }
  if (state?.sendToUsers && failed > 0 && delivered === 0) {
    reasons.push("Telegram refused every direct message in this broadcast.");
  } else if (state?.sendToUsers && failed > 0) {
    reasons.push(`${failed} of ${total} direct messages failed. See the per-recipient log.`);
  }
  const reason = reasons.length > 0 ? reasons.join(" ") : null;

  // Cancellation is terminal. A worker that finishes after the admin cancels
  // must not replace CANCELLED with SENT/PARTIAL/FAILED.
  const terminal = await prisma.telegramBroadcast.updateMany({
    where: { id: broadcastId, status: "SENDING" },
    data: {
      status,
      sentAt: new Date(),
      deliveredCount: delivered,
      failedCount: failed,
      lastError: reason,
      ...(state?.sendToEmail
        ? {
            emailDeliveredCount: state.emailDeliveredCount,
            emailFailedCount: state.emailFailedCount,
          }
        : {}),
      ...(state?.sendToSms
        ? {
            smsRecipientCount,
            smsDeliveredCount: smsCounts.delivered,
            smsFailedCount: smsCounts.failed,
            smsError,
          }
        : {}),
    },
  });
  if (terminal.count === 0) {
    const current = await prisma.telegramBroadcast.findUnique({
      where: { id: broadcastId },
      select: { status: true },
    });
    logger.info(
      { broadcastId, status: current?.status, attemptedStatus: status },
      "Broadcast terminal update skipped because the broadcast is no longer sending",
    );
    return;
  }

  const row = await prisma.telegramBroadcast.findUnique({
    where: { id: broadcastId },
    select: {
      name: true,
      audience: true,
      sentById: true,
      createdById: true,
      sendToUsers: true,
      sendToEmail: true,
      sendToSms: true,
      channelTarget: true,
      channelStatus: true,
      recipientCount: true,
      emailRecipientCount: true,
      emailDeliveredCount: true,
      emailFailedCount: true,
      smsRecipientCount: true,
      smsDeliveredCount: true,
      smsFailedCount: true,
      smsError: true,
    },
  });
  const emailOutcome = row?.sendToEmail
    ? resolveDestinationOutcome({
        recipients: row.emailRecipientCount ?? 0,
        delivered: row.emailDeliveredCount ?? 0,
        failed: row.emailFailedCount ?? 0,
      })
    : "NOT_SELECTED";
  const smsOutcome = row?.sendToSms
    ? resolveDestinationOutcome({
        recipients: row.smsRecipientCount ?? 0,
        delivered: row.smsDeliveredCount ?? 0,
        failed: row.smsFailedCount ?? 0,
      })
    : "NOT_SELECTED";

  await recordAuditEvent({
    userId: row?.sentById ?? row?.createdById,
    eventType:
      status === "SENT"
        ? "broadcast.completed"
        : status === "PARTIAL"
          ? "broadcast.partial"
          : "broadcast.failed",
    entityType: "TelegramBroadcast",
    entityId: broadcastId,
    metadata: {
      name: row?.name,
      audience: row?.audience,
      sendToUsers: row?.sendToUsers,
      sendToEmail: row?.sendToEmail,
      sendToSms: row?.sendToSms,
      channelTarget: row?.channelTarget,
      channelStatus: row?.channelStatus,
      recipients: row?.recipientCount ?? 0,
      telegramRecipients: row?.recipientCount ?? 0,
      emailRecipients: row?.emailRecipientCount ?? 0,
      smsRecipients: row?.smsRecipientCount ?? 0,
      delivered,
      failed,
      emailDelivered: row?.emailDeliveredCount,
      emailFailed: row?.emailFailedCount,
      emailOutcome,
      smsDelivered: row?.smsDeliveredCount,
      smsFailed: row?.smsFailedCount,
      smsOutcome,
      smsProviderFailed,
      smsSkipped: smsCounts.skipped,
      smsUnconfirmed: smsCounts.unconfirmed,
      smsCancelled: smsCounts.cancelled,
      smsError: row?.smsError,
      status,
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
      smsDelivered: row?.smsDeliveredCount,
      smsFailed: row?.smsFailedCount,
      smsOutcome,
    },
    "Broadcast finished",
  );
}

/**
 * Reconstructs the SMS leg after the worker dies.
 *
 * The queue-time snapshot is the only source of recipients and phone numbers.
 * Terminal rows already written by the worker are kept; unresolved PENDING or
 * SENDING rows from that snapshot become explicit unconfirmed failures so the
 * terminal counters and per-recipient log describe the same outcome without
 * re-resolving live users. Repeated recovery is idempotent because only
 * unresolved rows are updated.
 */
async function recoverSmsState(
  broadcastId: string,
  message: string,
): Promise<{
  delivered: number;
  failed: number;
  error: string | null;
}> {
  // The queue-time rows are the complete recipient and phone snapshot. Do not
  // resolve the live audience here: that could add new members, omit members
  // who opted out after queueing, or replace the phone that was actually
  // targeted. Only unresolved rows from that snapshot need recovery.
  const unresolved = await prisma.broadcastSmsDelivery.findMany({
    where: { broadcastId, status: { in: ["PENDING", "SENDING"] } },
    select: { userId: true },
  });
  if (unresolved.length > 0) {
    const recoveryError = `${SMS_UNCONFIRMED_PREFIX} before this SMS delivery could be confirmed: ${message}`;
    await prisma.broadcastSmsDelivery.updateMany({
      where: { broadcastId, status: { in: ["PENDING", "SENDING"] } },
      data: {
        status: "FAILED",
        provider: null,
        error: recoveryError,
        sentAt: null,
      },
    });
  }

  const counts = await smsEvidenceCounts(broadcastId);
  return {
    delivered: counts.delivered,
    failed: counts.failed,
    error:
      unresolved.length > 0
        ? `${SMS_UNCONFIRMED_PREFIX} before this SMS delivery could be confirmed.`
        : null,
  };
}

/** Marks a broadcast FAILED when its worker job dies outside runBroadcast. */
export async function markBroadcastFailure(broadcastId: string, error: unknown): Promise<void> {
  const message = describeSendError(error);
  const existing = await prisma.telegramBroadcast.findUnique({
    where: { id: broadcastId },
    select: {
      status: true,
      audience: true,
      sendToSms: true,
      smsRecipientCount: true,
      smsError: true,
    },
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
  const sms = existing.sendToSms
    ? await recoverSmsState(broadcastId, message)
    : {
        delivered: 0,
        failed: 0,
        error: null,
      };
  const updated = await prisma.telegramBroadcast.updateMany({
    where: { id: broadcastId, status: "SENDING" },
    data: {
      emailDeliveredCount: emailDelivered,
      emailFailedCount: emailFailed,
      ...(existing.sendToSms
        ? {
            smsRecipientCount: existing.smsRecipientCount,
            smsDeliveredCount: sms.delivered,
            smsFailedCount: sms.failed,
            smsError: sms.error ?? existing.smsError,
          }
        : {}),
    },
  });
  if (updated.count === 0) return;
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
  const telegramRequested = broadcast.sendToUsers || Boolean(broadcast.channelTarget);
  if (telegramRequested) {
    const limits = fitsTelegramLimits({
      heading: broadcast.heading,
      body: broadcast.body,
      imageUrl: broadcast.imageUrl,
    });
    if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");
  }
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
  if (broadcast.sendToSms && getSmsConfig().provider === null) {
    throw new BroadcastValidationError(
      "SMS delivery is not configured on this server. Add SMS_ETHIOPIA_API_KEY, TEXTBEE_API_KEY/TEXTBEE_GATEWAY_ID, SMSGATE_USERNAME/SMSGATE_PASSWORD or HTTPSMS_API_KEY/HTTPSMS_FROM, then ask a developer to restart the API.",
    );
  }
  if (broadcast.sendToSms) {
    const smsLimits = fitsSmsLimits({
      heading: broadcast.heading,
      body: broadcast.body,
      linkUrl: broadcast.linkUrl,
      linkLabel: broadcast.linkLabel,
    });
    if (!smsLimits.ok) {
      throw new BroadcastValidationError(smsLimits.reason ?? "The SMS copy is too long.");
    }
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
  // Resolve and persist the SMS audience before the job is visible to a
  // worker. The rows are the immutable recipient/phone snapshot for this run;
  // the live audience is never used to replenish it during recovery.
  // Conditional claim: two admins pressing Send at once must produce one run.
  // The broadcast transition and its SMS snapshot commit together. The live
  // audience is resolved inside the same transaction so no worker can observe
  // a running broadcast with a partial recipient list, and if the snapshot
  // cannot be written the draft remains sendable.
  const claimed = await prisma.$transaction(async (tx) => {
    const smsRecipientSnapshot = broadcast.sendToSms
      ? await tx.user.findMany({
          where: smsAudienceWhere(broadcast.audience),
          select: { id: true, phone: true },
          orderBy: { id: "asc" },
        })
      : [];
    const smsRecipients = smsRecipientSnapshot.length;
    if (
      recipients === 0 &&
      emailRecipients === 0 &&
      smsRecipients === 0 &&
      !broadcast.channelTarget
    ) {
      if (broadcast.sendToSms && !broadcast.sendToUsers && !broadcast.sendToEmail) {
        throw new BroadcastAudienceEmptyError(
          "Nobody in this audience has a verified phone number that is still subscribed, so there is nothing to text.",
        );
      }
      if (broadcast.sendToEmail && !broadcast.sendToUsers && !broadcast.sendToSms) {
        throw new BroadcastAudienceEmptyError(
          "Nobody in this audience has a verified email address that is still subscribed, so there is nothing to email.",
        );
      }
      throw new BroadcastAudienceEmptyError(
        "Nobody matches this audience on the selected destinations right now, so there is nothing to send.",
      );
    }

    const transition = await tx.telegramBroadcast.updateMany({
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
        smsRecipientCount: smsRecipients,
        smsDeliveredCount: 0,
        smsFailedCount: 0,
        smsError: null,
        smsSentAt: null,
        lastError: null,
      },
    });
    if (transition.count === 0) return { transition, smsRecipients };

    if (smsRecipientSnapshot.length > 0) {
      await tx.broadcastSmsDelivery.createMany({
        data: smsRecipientSnapshot.map((recipient) => ({
          broadcastId: id,
          userId: recipient.id,
          phone: recipient.phone,
          status: "PENDING" as const,
          provider: null,
          error: null,
          sentAt: null,
        })),
        skipDuplicates: true,
      });
    }
    return { transition, smsRecipients };
  });
  if (claimed.transition.count === 0) {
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
 sendToSms: broadcast.sendToSms,
 recipients,
 emailRecipients,
 smsRecipients: claimed.smsRecipients,
 },
  });

  try {
    await telegramBroadcastQueue.add(
      "send",
      { broadcastId: id },
      { jobId: `broadcast-${id}`, removeOnComplete: 100, removeOnFail: 200, attempts: 1 },
    );
  } catch (error) {
    // Redis rejected the job: put the row back to DRAFT and remove the
    // queue-time SMS snapshot so the admin can retry with a fresh snapshot
    // instead of leaving either side stuck.
    await prisma.$transaction(async (tx) => {
      const restored = await tx.telegramBroadcast.updateMany({
        where: { id, status: "SENDING" },
        data: {
          status: "DRAFT",
          queuedAt: null,
          sentById: null,
          recipientCount: 0,
          deliveredCount: 0,
          failedCount: 0,
          emailRecipientCount: 0,
          emailDeliveredCount: 0,
          emailFailedCount: 0,
          emailSentAt: null,
          smsRecipientCount: 0,
          smsDeliveredCount: 0,
          smsFailedCount: 0,
          smsError: null,
          smsSentAt: null,
          lastError: null,
        },
      });
      if (restored.count > 0) {
        await tx.broadcastSmsDelivery.deleteMany({ where: { broadcastId: id } });
      }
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

  // The status transition, SMS closure and both audit events commit together.
  // If the worker has already finished, the conditional transition matches
  // zero rows and rolls the closure back, so exactly one writer records
  // cancellation and exactly one closing event is written.
  await prisma.$transaction(async (tx) => {
    const cancelled = await tx.telegramBroadcast.updateMany({
      where: { id, status: "SENDING" },
      data: { status: "CANCELLED" },
    });
    if (cancelled.count === 0) {
      throw new BroadcastNotSendableError("The broadcast had already finished.");
    }

    let smsCounts: Awaited<ReturnType<typeof closeSmsForCancellation>> | null = null;
    if (broadcast.sendToSms) {
      smsCounts = await closeSmsForCancellation(tx, id);
      await tx.telegramBroadcast.update({
        where: { id },
        data: {
          smsDeliveredCount: smsCounts.delivered,
          smsFailedCount: smsCounts.failed,
          smsError:
            smsCounts.failed > 0
              ? `${smsCounts.failed} of ${broadcast.smsRecipientCount} SMS messages were not confirmed as accepted before cancellation.`
              : null,
        },
      });
    }

    await recordAuditEvent({
      userId: actorId,
      eventType: "broadcast.cancel_requested",
      entityType: "TelegramBroadcast",
      entityId: id,
      metadata: { name: broadcast.name },
      tx,
    });

    await recordAuditEvent({
      userId: actorId,
      eventType: "broadcast.cancelled",
      entityType: "TelegramBroadcast",
      entityId: id,
      metadata: {
        name: broadcast.name,
        audience: broadcast.audience,
        delivered: broadcast.deliveredCount,
        failed: broadcast.failedCount,
        emailDelivered: broadcast.emailDeliveredCount,
        emailFailed: broadcast.emailFailedCount,
        smsDelivered: smsCounts?.delivered ?? broadcast.smsDeliveredCount,
        smsFailed: smsCounts?.failed ?? broadcast.smsFailedCount,
        recipients: broadcast.recipientCount,
        telegramRecipients: broadcast.recipientCount,
        emailRecipients: broadcast.emailRecipientCount,
        smsRecipients: broadcast.smsRecipientCount,
        ...(smsCounts
          ? {
              smsPending: smsCounts.pending,
              smsSending: smsCounts.sending,
              smsCancelled: smsCounts.cancelled,
              smsUnconfirmed: smsCounts.unconfirmed,
            }
          : {}),
      },
      tx,
    });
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

  const wantsEmail = broadcast.sendToEmail;
  const wantsSms = broadcast.sendToSms;
  // A channel-only draft has no member destination to preview; the old
  // behaviour of sending the copy to the author is still the useful test.
  const wantsTelegram = broadcast.sendToUsers || (!wantsEmail && !wantsSms);
  const telegramSelected = hasTelegramDestination({
    sendToUsers: broadcast.sendToUsers,
    channelTarget: broadcast.channelTarget,
  });
  if (telegramSelected || wantsTelegram) {
    const limits = fitsTelegramLimits({
      heading: broadcast.heading,
      body: broadcast.body,
      imageUrl: broadcast.imageUrl,
    });
    if (!limits.ok) throw new BroadcastValidationError(limits.reason ?? "Message is too long.");
  }
  if (wantsSms) {
    const smsLimits = fitsSmsLimits({
      heading: broadcast.heading,
      body: broadcast.body,
      linkUrl: broadcast.linkUrl,
      linkLabel: broadcast.linkLabel,
    });
    if (!smsLimits.ok) {
      throw new BroadcastValidationError(smsLimits.reason ?? "The SMS copy is too long.");
    }
  }
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: {
      telegramChatId: true,
      email: true,
      emailVerified: true,
      phone: true,
      phoneVerifiedAt: true,
      smsBroadcastOptOutAt: true,
    },
  });
  if (!actor) throw new BroadcastValidationError("Your account could not be loaded for the test.");

  const errors: string[] = [];
  let telegramSent = false;
  let emailSent = false;
  let smsSent = false;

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
      try {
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
      } catch (error) {
        errors.push(`The email test could not be sent: ${describeSendError(error)}`);
      }
    }
  }

  if (wantsSms) {
    if (getSmsConfig().provider === null) {
      errors.push(SMS_PROVIDER_UNAVAILABLE_ERROR);
    } else if (!actor.phoneVerifiedAt) {
      errors.push(
        "Your account phone is not verified, so it is not a safe SMS test destination.",
      );
    } else if (actor.smsBroadcastOptOutAt) {
      errors.push("Your account has opted out of SMS broadcasts.");
    } else if (!actor.phone) {
      errors.push("Your account has no phone number.");
    } else {
      try {
        const rendered = renderBroadcastSms(
          {
            heading: broadcast.heading,
            body: broadcast.body,
            linkUrl: broadcast.linkUrl,
            linkLabel: broadcast.linkLabel,
          },
          { test: true },
        );
        const result = await sendSms({ phone: actor.phone, message: rendered });
        if (!result.sent) {
          errors.push(`The SMS test was not sent: ${describeSmsProviderFailure(result.reason)}`);
        } else {
          smsSent = true;
        }
      } catch (error) {
        errors.push(`The SMS test could not be sent: ${describeSendError(error)}`);
      }
    }
  }

  const testMetadata = {
    name: broadcast.name,
    telegramSent,
    emailSent,
    smsSent,
    warnings: errors,
  };

  if (!telegramSent && !emailSent && !smsSent) {
    await recordAuditEvent({
      userId: actorId,
      eventType: "broadcast.test_failed",
      entityType: "TelegramBroadcast",
      entityId: id,
      metadata: testMetadata,
    });
    // Preserve the specific error for the original Telegram-only case; a mixed
    // draft can fail on any destination, so its message lists every reason.
    // An SMS-only draft must never be reported as a missing Telegram chat.
    if (wantsTelegram && !wantsEmail && !wantsSms && !actor.telegramChatId) {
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
    metadata: testMetadata,
  });
  return { sent: true, telegramSent, emailSent, smsSent, warnings: errors };
}

/** Exposed for the worker: the bot used by a run (null when not started). */
export function broadcastBot(): Bot<BotContext> | null {
  return getBot();
}
