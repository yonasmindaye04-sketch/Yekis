// === CHAT EMAIL REMINDERS ===
//
// WHY THIS EXISTS
// Chat used to email the recipient once per message: every message queued a
// `new-message` notification, and every notification sent a platform-movement
// email. A normal back-and-forth therefore produced a letter per line, which is
// what makes people stop reading email altogether — including the receipts and
// dispute notices that genuinely matter.
//
// Chat no longer emails per message (see EMAIL_EXEMPT_NOTIFICATION_TYPES in
// modules/notifications/notification.service.ts). It emails ONCE, in a batch,
// after a conversation has been left unanswered for
// CHAT_EMAIL_REMINDER_AFTER_MINUTES — the nudge the user actually asked for:
// "remind them if they wait 30 minutes or an hour without replying".
//
// WHAT COUNTS AS UNANSWERED
// The newest public (origin INTERNAL) message in a conversation, sent by
// somebody else, that this participant has not read: their lastReadAt is older
// than that message. Someone who replied, or who opened the thread, is not
// waiting for anything and is not reminded. A staff-internal note is excluded —
// it is not a message the client can answer, and its text must never appear in
// a client's email.
//
// WHY THE BOOKKEEPING IS IN THE DATABASE
// A reminder must be sent at most CHAT_EMAIL_REMINDER_MAX_COUNT times per
// unanswered conversation, with CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES between
// attempts. That is state the worker cannot keep in memory (it may restart
// between scans, and a second API instance runs the same cron), so each
// (conversation, member) reminder is a row in ChatEmailReminder. Reading the
// thread deletes it, which starts a fresh streak for the next message.

// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { sendChatReminderEmail } from "../../lib/email/email.service.js";

// === CONSTANTS ===

/**
 * Only conversations with activity inside this window are considered. A message
 * nobody answered two months ago is history; emailing about it now is the noise
 * this feature exists to remove.
 */
const REMINDER_LOOKBACK_DAYS = 7;

/**
 * Conversations read per scan. Newest activity first, so a busy platform never
 * starves the conversations that are actually active.
 */
const MAX_CONVERSATIONS_PER_SCAN = 200;

/** Email sends per scan. Each one is a network round-trip to the mail host. */
const MAX_EMAILS_PER_SCAN = 100;

/** Conversations listed in one email. The subject still names the total. */
const MAX_CONVERSATIONS_PER_EMAIL = 3;

const MINUTE_MS = 60_000;

// === TYPES ===

export interface ChatReminderCandidate {
  conversationId: string;
  userId: string;
  email: string;
  recipientName?: string;
  senderName: string;
  subject: string | null;
  preview: string;
  latestMessageId: string;
  latestMessageAt: Date;
}

export interface ChatReminderRecord {
  lastNotifiedMessageId: string;
  reminderCount: number;
  lastSentAt: Date;
}

export type ChatReminderDecision =
  | { send: true }
  | {
      send: false;
      reason: "not-due" | "already-sent" | "max-reached" | "cooling-down";
    };

// === DECISION RULES ===

/**
 * Whether a conversation has been left unanswered long enough to remind the
 * recipient. Purely a clock comparison, exported so the rule can be tested
 * without a database.
 */
export function chatReminderDue(params: {
  now: Date;
  latestMessageAt: Date;
  afterMinutes: number;
}): boolean {
  const waitedMs = params.now.getTime() - params.latestMessageAt.getTime();
  return waitedMs >= params.afterMinutes * MINUTE_MS;
}

/**
 * The full reminder rule for one (conversation, member) pair.
 *
 * Order matters: the delay gate comes first (nothing is due during the grace
 * period), then the high-water mark (the exact same message is never emailed
 * twice), then the cap and the cooldown for follow-ups.
 */
export function chatReminderDecision(params: {
  now: Date;
  latestMessageId: string;
  latestMessageAt: Date;
  afterMinutes: number;
  cooldownMinutes: number;
  maxCount: number;
  previous: ChatReminderRecord | null;
}): ChatReminderDecision {
  if (params.maxCount <= 0) return { send: false, reason: "max-reached" };
  if (
    !chatReminderDue({
      now: params.now,
      latestMessageAt: params.latestMessageAt,
      afterMinutes: params.afterMinutes,
    })
  ) {
    return { send: false, reason: "not-due" };
  }
  if (!params.previous) return { send: true };
  if (params.previous.lastNotifiedMessageId === params.latestMessageId) {
    return { send: false, reason: "already-sent" };
  }
  if (params.previous.reminderCount >= params.maxCount) {
    return { send: false, reason: "max-reached" };
  }
  const sinceLastMs =
    params.now.getTime() - params.previous.lastSentAt.getTime();
  if (sinceLastMs < params.cooldownMinutes * MINUTE_MS) {
    return { send: false, reason: "cooling-down" };
  }
  return { send: true };
}

/** "about 40 minutes", "about 3 hours", "about 2 days" — for the email body. */
export function describeWait(waitedMs: number): string {
  const minutes = Math.max(1, Math.round(waitedMs / MINUTE_MS));
  if (minutes < 90) {
    const rounded = Math.round(minutes / 5) * 5;
    return `about ${Math.max(rounded, 1)} minutes`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `about ${hours} hours`;
  return `about ${Math.round(hours / 24)} days`;
}

function displayNameFor(user: {
  displayName?: string | null;
  firstName?: string | null;
}): string {
  return user.displayName?.trim() || user.firstName?.trim() || "A member";
}

function previewOf(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 140 ? `${flat.slice(0, 137)}...` : flat;
}

function conversationUrl(conversationId: string): string {
  const origin = env.FRONTEND_URL.replace(/\/+$/, "");
  const query = new URLSearchParams({ conversationId }).toString();
  return `${origin}/#/chat?${query}`;
}

// === SCAN ===

/**
 * Sends at most one email per member per scan, covering every conversation
 * they have left unanswered. Returns counters for the worker log.
 */
export async function sendDueChatReminders(): Promise<{
  users: number;
  sent: number;
  conversations: number;
}> {
  if (env.CHAT_EMAIL_REMINDER_MAX_COUNT === 0) {
    return { users: 0, sent: 0, conversations: 0 };
  }

  const now = new Date();
  const lookback = new Date(now.getTime() - REMINDER_LOOKBACK_DAYS * 86_400_000);

  const conversations = await prisma.conversation.findMany({
    where: {
      // A closed support ticket is not waiting for anyone.
      status: "OPEN",
      updatedAt: { gte: lookback },
      messages: { some: { origin: "INTERNAL" } },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_CONVERSATIONS_PER_SCAN,
    select: {
      id: true,
      type: true,
      subject: true,
      participants: {
        select: {
          userId: true,
          lastReadAt: true,
          user: {
            select: {
              email: true,
              displayName: true,
              firstName: true,
            },
          },
        },
      },
      messages: {
        // Staff-internal notes are not a message the client can answer, and
        // their text must never reach a client's inbox.
        where: { origin: "INTERNAL" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          body: true,
          createdAt: true,
          senderId: true,
          sender: { select: { displayName: true, firstName: true } },
        },
      },
    },
  });

  const candidates: ChatReminderCandidate[] = [];
  for (const conversation of conversations) {
    const latest = conversation.messages[0];
    if (!latest) continue;
    for (const participant of conversation.participants) {
      if (participant.userId === latest.senderId) continue;
      const email = participant.user.email;
      // The same guard the notification service uses: a seeded or
      // address-less account has nowhere to send mail.
      if (!email || email.endsWith("@yekis.local")) continue;
      if (participant.lastReadAt && participant.lastReadAt >= latest.createdAt) {
        continue;
      }
      candidates.push({
        conversationId: conversation.id,
        userId: participant.userId,
        email,
        recipientName:
          participant.user.displayName?.trim() ||
          participant.user.firstName?.trim() ||
          undefined,
        senderName: displayNameFor(latest.sender),
        subject: conversation.type === "SUPPORT" ? conversation.subject : null,
        preview: previewOf(latest.body),
        latestMessageId: latest.id,
        latestMessageAt: latest.createdAt,
      });
    }
  }
  if (candidates.length === 0) return { users: 0, sent: 0, conversations: 0 };

  // One query for every previous reminder of every member in play, keyed by
  // conversation so the decision per pair is a map lookup.
  const userIds = [...new Set(candidates.map((candidate) => candidate.userId))];
  const previousRows = await prisma.chatEmailReminder.findMany({
    where: { userId: { in: userIds } },
    select: {
      conversationId: true,
      userId: true,
      lastNotifiedMessageId: true,
      reminderCount: true,
      lastSentAt: true,
    },
  });
  const previousByPair = new Map<string, ChatReminderRecord>();
  for (const row of previousRows) {
    previousByPair.set(`${row.conversationId}:${row.userId}`, {
      lastNotifiedMessageId: row.lastNotifiedMessageId,
      reminderCount: row.reminderCount,
      lastSentAt: row.lastSentAt,
    });
  }

  const dueByUser = new Map<string, ChatReminderCandidate[]>();
  for (const candidate of candidates) {
    const decision = chatReminderDecision({
      now,
      latestMessageId: candidate.latestMessageId,
      latestMessageAt: candidate.latestMessageAt,
      afterMinutes: env.CHAT_EMAIL_REMINDER_AFTER_MINUTES,
      cooldownMinutes: env.CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES,
      maxCount: env.CHAT_EMAIL_REMINDER_MAX_COUNT,
      previous:
        previousByPair.get(`${candidate.conversationId}:${candidate.userId}`) ??
        null,
    });
    if (!decision.send) continue;
    const group = dueByUser.get(candidate.userId);
    if (group) group.push(candidate);
    else dueByUser.set(candidate.userId, [candidate]);
  }
  if (dueByUser.size === 0) return { users: 0, sent: 0, conversations: 0 };

  let users = 0;
  let sent = 0;
  let conversationsReminded = 0;

  for (const [userId, group] of dueByUser) {
    if (sent >= MAX_EMAILS_PER_SCAN) break;
    const ordered = [...group].sort(
      (a, b) => b.latestMessageAt.getTime() - a.latestMessageAt.getTime(),
    );
    const first = ordered[0];
    if (!first) continue;

    let result: { success: boolean };
    try {
      result = await sendChatReminderEmail({
        email: first.email,
        recipientName: first.recipientName,
        total: ordered.length,
        conversations: ordered
          .slice(0, MAX_CONVERSATIONS_PER_EMAIL)
          .map((item) => ({
            senderName: item.senderName,
            subject: item.subject,
            preview: item.preview,
            waitingFor: describeWait(now.getTime() - item.latestMessageAt.getTime()),
            url: conversationUrl(item.conversationId),
          })),
      });
    } catch (err) {
      // One member's failed send must not stop the rest of the batch, and must
      // not record a delivery that never happened.
      logger.error({ err, userId }, "Chat reminder email failed");
      continue;
    }
    if (!result.success) continue;

    // Record the delivery per conversation, so the same unanswered message is
    // never emailed twice. A failure to record leaves the row absent and the
    // next scan re-sends — at-least-once, which is the right side to err on.
    await Promise.all(
      ordered.map((item) =>
        prisma.chatEmailReminder
          .upsert({
            where: {
              conversationId_userId: {
                conversationId: item.conversationId,
                userId: item.userId,
              },
            },
            create: {
              conversationId: item.conversationId,
              userId: item.userId,
              lastNotifiedMessageId: item.latestMessageId,
              reminderCount: 1,
              lastSentAt: now,
            },
            update: {
              lastNotifiedMessageId: item.latestMessageId,
              reminderCount: { increment: 1 },
              lastSentAt: now,
            },
          })
          .catch((err: unknown) =>
            logger.warn(
              { err, conversationId: item.conversationId, userId: item.userId },
              "Chat reminder bookkeeping failed",
            ),
          ),
      ),
    );

    users += 1;
    sent += 1;
    conversationsReminded += ordered.length;
  }

  logger.info(
    { users, sent, conversations: conversationsReminded },
    "Chat reminder email scan complete",
  );
  return { users, sent, conversations: conversationsReminded };
}

/**
 * Deletes the reminder streak for one member's conversation. Called when they
 * read the thread or reply to it: the next message deserves its own reminder
 * instead of being absorbed by the previous one's cap.
 *
 * Best-effort on purpose — bookkeeping must never fail a read or a send.
 */
export async function clearChatReminder(params: {
  conversationId: string;
  userId: string;
}): Promise<void> {
  try {
    await prisma.chatEmailReminder.deleteMany({
      where: { conversationId: params.conversationId, userId: params.userId },
    });
  } catch (err) {
    logger.warn(
      { err, conversationId: params.conversationId, userId: params.userId },
      "Could not clear the chat reminder streak",
    );
  }
}
