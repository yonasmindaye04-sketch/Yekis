// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { sendSms } from "./sms.client.js";
import { sendTelegramPush } from "./telegram.client.js";
import { logger } from "../../lib/logger.js";

// === MAIN FUNCTIONS ===
export class NotificationNotFoundError extends Error {}
export class NotNotificationOwnerError extends Error {}

/**
 * Event types considered critical enough to also push via SMS, per the
 * roadmap ("SMS for critical events: escrow funded, dispute raised, payout
 * sent"). Everything else is in-app (and Telegram, once the bot exists)
 * only. Keep this list in sync with the job names actually used across
 * notificationQueue.add(...) call sites — see notification.worker.ts's
 * comment for the current full list.
 */
const CRITICAL_NOTIFICATION_TYPES = new Set([
  "escrow-funded",
  "escrow-released",
  "dispute-raised",
  "dispute-resolved",
  "auto-release-warning",
  "proposal-received",
  "proposal-accepted",
  "contract-executed",
  // Security incidents must reach the person whether or not they have the app
  // open — the ECA clock is running and a breach that only shows up in an
  // in-app inbox is a breach nobody acts on.
  "security-breach",
  // An erasure notice has to reach the data subject by SMS: their email
  // address has just been replaced, so email is no longer a channel that
  // reaches them.
  "account-erased",
]);

import { sendPlatformMovementEmail } from "../../lib/email/email.service.js";

/**
 * Notification types that must NOT produce a per-event email.
 *
 * Chat is the one that made email feel like spam: every message queued a
 * notification and every notification emailed the recipient, so an ordinary
 * back-and-forth delivered one letter per line. Chat email is now batched —
 * one "waiting for your reply" reminder per member per scan, and only after
 * CHAT_EMAIL_REMINDER_AFTER_MINUTES of silence (see
 * modules/chat/chatReminder.service.ts). A type added here is still persisted
 * in the inbox, still reaches an open socket, and still pushes; it simply does
 * not write an email.
 *
 * The rule is deliberately an explicit list rather than "everything except
 * critical": a new money, dispute or security event must email without anyone
 * remembering to add it here.
 */
const EMAIL_EXEMPT_NOTIFICATION_TYPES: ReadonlySet<string> = new Set([
  "new-message",
]);

/** Whether a notification type is worth an email on its own. */
export function emailsForNotificationType(type: string): boolean {
  return !EMAIL_EXEMPT_NOTIFICATION_TYPES.has(type);
}

function formatNotificationTitle(type: string): string {
  switch (type) {
    case "escrow-funded":
      return "Escrow Milestone Funded";
    case "escrow-released":
      return "Payment Released to Wallet";
    case "milestone-submitted":
      return "Milestone Work Delivered";
    case "dispute-raised":
      return "Dispute Opened on Milestone";
    case "dispute-resolved":
      return "Dispute Resolution Reached";
    case "auto-release-warning":
      return "Escrow Review Window Reminder";
    case "kyc-verified":
      return "Identity Verification Approved";
    case "proposal-received":
      return "New Job Proposal Received";
    case "proposal-accepted":
      return "Proposal Accepted!";
    case "proposal-rejected":
      return "Proposal Update";
    case "contract-executed":
      return "Contract Fully Executed";
    case "new-message":
      return "New Chat Message";
    case "security-breach":
      return "Security Notice";
    case "SUPPORT_REQUEST_CREATED":
      return "New Support Request";
    case "topup-pending-review":
      return "Top-up Awaiting Review";
    case "kyc-pending-review":
    case "kyc-resubmission-pending-review":
    case "kyc-duplicate-identity-pending-review":
    case "kyc-upgrade-pending-review":
    case "kyc-rereview-requested":
      return "KYC Awaiting Review";
    case "kyc-duplicate-detected":
      return "Duplicate Identity Detected";
    case "tms-flag-raised":
      return "Transaction Monitoring Flag";
    case "str-sla-breach":
      return "STR Reporting Deadline Approaching";
    case "dispute-raised-staff":
      return "Dispute Awaiting Mediation";
    case "PAYMENT_RECEIVED_FOR_UNFUNDABLE_MILESTONE":
      return "Payment Without a Fundable Milestone";
    case "vat-threshold-reached":
      return "VAT Threshold Reached";
    case "account-erased":
      return "Your Data Has Been Erased";
    case "dispute-mutual-withdrawal-proposed":
      return "Dispute Withdrawal Proposed";
    case "dispute-mutual-withdrawal-confirmed":
      return "Dispute Withdrawal Confirmed";
    case "kyc-periodic-review-due":
      return "Identity Review Due";
    case "gig-approved":
      return "Your Gig Is Live";
    case "gig-rejected":
      return "Gig Review Update";
    case "gig-order-funded":
      return "Gig Order Funded";
    case "gig-delivery-submitted":
      return "Gig Delivery Submitted";
    case "gig-revision-requested":
      return "Revision Requested";
    case "gig-order-completed":
      return "Gig Order Completed";
    case "job-updated":
      return "Job Update";
    case "payment-debited":
      return "Payment Sent";
    case "payout-completed":
      return "Payout Completed";
    case "payout-failed":
      return "Payout Needs Attention";
    case "topup-approved":
      return "Top-up Approved";
    case "topup-success":
      return "Top-up Added to Your Wallet";
    case "topup-rejected":
      return "Top-up Rejected";
    case "topup-failed":
      return "Top-up Failed";
    default:
      return "Account Movement Update";
  }
}

/**
 * The single entry point the BullMQ worker calls for every job on the
 * "notifications" queue — persists the in-app record, then fans out to
 * SMS (if critical), Email (except for the types in
 * EMAIL_EXEMPT_NOTIFICATION_TYPES), and Telegram without letting any single
 * delivery channel's failure block the others or the in-app record itself.
 */
export async function processNotification(params: {
  userId: string;
  type: string;
  message: string;
  metadata?: Record<string, unknown>;
}) {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) {
    logger.warn(
      { userId: params.userId },
      "Notification for unknown user — dropping.",
    );
    return;
  }

  const notification = await prisma.notification.create({
    data: {
      userId: params.userId,
      type: params.type,
      message: params.message,
      metadata: params.metadata as never,
    },
  });

  const isCritical = CRITICAL_NOTIFICATION_TYPES.has(params.type);
  // Exempt types (chat) reach the inbox, the socket and Web Push above and
  // below; only the email leg is skipped, and a batched reminder covers it.
  const shouldEmail =
    emailsForNotificationType(params.type) &&
    Boolean(user.email) &&
    !user.email.endsWith("@yekis.local");

  void Promise.allSettled([
    isCritical
      ? sendSms({ phone: user.phone, message: params.message })
      : Promise.resolve({ sent: false }),
    sendTelegramPush({ userId: params.userId, message: params.message }),
    shouldEmail
      ? sendPlatformMovementEmail({
          email: user.email!,
          recipientName: user.displayName || user.firstName || undefined,
          title: formatNotificationTitle(params.type),
          message: params.message,
          eventType: params.type,
        })
      : Promise.resolve({ success: true }),
  ]).then(async (results) => {
    if (
      isCritical &&
      results[0].status === "fulfilled" &&
      (results[0].value as { sent?: boolean })?.sent
    ) {
      await prisma.notification.update({
        where: { id: notification.id },
        data: { smsSentAt: new Date() },
      });
    }

    for (const result of results) {
      if (result.status === "rejected") {
        logger.error(
          { reason: result.reason, notificationId: notification.id },
          "Notification delivery channel failed",
        );
      }
    }
  }).catch((err) => {
    logger.error({ err, notificationId: notification.id }, "Notification delivery processing failed");
  });

  return notification;
}

export async function listNotifications(
  userId: string,
  opts: { unreadOnly?: boolean } = {},
) {
  return prisma.notification.findMany({
    where: { userId, ...(opts.unreadOnly ? { isRead: false } : {}) },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

export async function markAsRead(userId: string, notificationId: string) {
  const notification = await prisma.notification.findUnique({
    where: { id: notificationId },
  });
  if (!notification) throw new NotificationNotFoundError();
  if (notification.userId !== userId) throw new NotNotificationOwnerError();

  return prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true },
  });
}

export async function markAllAsRead(userId: string) {
  return prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });
}
