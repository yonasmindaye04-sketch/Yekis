// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { sendSms } from "./sms.client.js";
import { sendTelegramPush } from "./telegram.client.js";
import { logger } from "../../lib/logger.js";
import { STAFF_ALERT_PERMISSIONS } from "../../lib/staffAlerts.js";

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

import { sendPlatformMovementEmail, sendMoneyReceiptEmail } from "../../lib/email/email.service.js";
import { formatReceiptNumber, type ReceiptCategory } from "../finance/receiptNumber.js";
import { pushUrlFor } from "./push.service.js";
import type { MoneyStamp } from "../finance/moneyMovements.js";
import { resolveMoneyStamps } from "../finance/moneyMovements.js";
import { isErasedUserEmail } from "../privacy/privacy.service.js";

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
  // The erasure notice is queued after the login email has already been
  // replaced with a non-routable @erased.invalid address. Attempting email
  // delivery would send to a deliberately invalid destination; the retained
  // phone can still receive the SMS notice.
  "account-erased",
  // Staff-facing queue alerts (lib/staffAlerts.ts). They are about other
  // members' money, so they are not the addressee's receipt; a reviewer works
  // in the operations console, not in an inbox. The member those alerts are
  // *about* still receives their own receipt below.
  //
  // `security-breach` is deliberately excluded: the same string is a staff
  // queue event AND the member-facing breach notice in
  // CRITICAL_NOTIFICATION_TYPES. The person whose account was breached has to
  // be emailed — it is the one notice they cannot be left to discover in the
  // app — so exempting the key wholesale silenced them too.
  ...Object.keys(STAFF_ALERT_PERMISSIONS).filter(
    (eventType) => eventType !== "security-breach",
  ),
]);

/**
 * Every money event that emails a receipt, and how that receipt reads in the
 * member's inbox.
 *
 * The receipt number comes from the movement itself (`finance/receiptNumber.ts`),
 * so the letter and the wallet render the same identifier for the same money.
 * `email` decides whether the receipt is also sent by mail: a top-up awaiting
 * staff verification has not moved money yet, so it only gets an inbox record.
 */
const MONEY_RECEIPT_EVENTS: Record<
  string,
  {
    title: string;
    category: ReceiptCategory;
    /** Recorded money moved. A "false" event is still a receipt in the app. */
    email: boolean;
  }
> = {
  "topup-success": { title: "Wallet top-up credited", category: "TOP_UP", email: true },
  "topup-approved": { title: "Wallet top-up credited", category: "TOP_UP", email: true },
  "topup-rejected": { title: "Wallet top-up rejected", category: "TOP_UP", email: true },
  "topup-failed": { title: "TeleBirr checkout did not complete", category: "TOP_UP", email: true },
  "escrow-funded": { title: "Escrow funded", category: "ESCROW_LOCK", email: true },
  "payment-debited": { title: "Payment debited from your wallet", category: "ESCROW_LOCK", email: true },
  "escrow-released": { title: "Milestone released", category: "MILESTONE_RELEASE", email: true },
  "gig-order-funded": { title: "Gig order funded into escrow", category: "ESCROW_LOCK", email: true },
  "gig-order-completed": { title: "Gig order released", category: "MILESTONE_RELEASE", email: true },
  "payout-completed": { title: "Withdrawal paid out", category: "PAYOUT", email: true },
  "payout-failed": { title: "Withdrawal failed and refunded", category: "PAYOUT", email: true },
};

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
    case "admin-message":
      return "Message from Yekis";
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
 * The money movements a notification is about.
 *
 * The resolvers live in `finance/moneyMovements.ts` beside the receipt rules,
 * so the movement an email describes and the movement the wallet's receipt
 * endpoint returns are read by the same code. The addressee is a party to the
 * movement either way; the receipt endpoint additionally checks whose wallet
 * actually moved.
 */
async function resolveNotificationStamps(
  type: string,
  userId: string,
  metadata: Record<string, unknown> | undefined,
): Promise<MoneyStamp[]> {
  try {
    const stamps = await resolveMoneyStamps({ type, metadata });
    // `escrow-funded` is addressed to the freelancer but stamps the client's
    // funded milestone; the escrow-released event stamps the release. Pick the
    // one this member's own wallet is on the right side of.
    if (type === "escrow-released") {
      return stamps.filter((s) => s.reference.startsWith("escrow-release-"));
    }
    if (type === "escrow-funded" || type === "payment-debited") {
      return stamps.filter((s) => s.reference.startsWith("escrow-fund-"));
    }
    if (type === "dispute-resolved") return stamps;
    return stamps.filter((s) => s.subject !== "Milestone");
  } catch (err) {
    logger.warn({ err, type, userId }, "Could not resolve the money movement behind a notification");
    return [];
  }
}

/** The emails one notification call is expected to write. */
interface PendingEmail {
  kind: "receipt" | "movement";
  receipt?: MoneyStamp;
  email: string;
  recipientName?: string;
  title: string;
  message: string;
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

  // An account-erased job is the one notice that must still be written after
  // closure. Every other queued message belongs to the pre-closure lifecycle:
  // processing it now would recreate personal content that the erasure just
  // removed and could send it through email, Telegram, SMS or Web Push after
  // the account was closed.
  if (params.type !== "account-erased" && isErasedUserEmail(user.email)) {
    logger.warn(
      { userId: params.userId, type: params.type },
      "Notification for an erased account — dropping.",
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
  // Exempt types (chat, staff queue alerts) reach the inbox, the socket and
  // Web Push above and below; only the email leg is skipped.
  const shouldEmail =
    emailsForNotificationType(params.type) &&
    Boolean(user.email) &&
    !user.email.endsWith("@yekis.local");

  const recipientName = user.displayName || user.firstName || undefined;

  // Money events email a receipt per movement; everything else keeps the
  // movement-alert letter. Both are transactional and cannot be unsubscribed.
  const receiptCopy = MONEY_RECEIPT_EVENTS[params.type];
  const emails: PendingEmail[] = [];
  if (shouldEmail) {
    if (receiptCopy) {
      const stamps = await resolveNotificationStamps(params.type, params.userId, params.metadata);
      if (stamps.length > 0) {
        for (const stamp of stamps) {
          emails.push({
            kind: "receipt",
            receipt: stamp,
            email: user.email!,
            recipientName,
            title: receiptCopy.title,
            message: params.message,
          });
        }
      } else if (receiptCopy.email) {
        // The movement could not be read back (deleted row, a producer that
        // named no movement). Still answer on the same event, honestly.
        logger.warn(
          { type: params.type, userId: params.userId },
          "Money event has no readable movement — falling back to a movement alert",
        );
        emails.push({
          kind: "movement",
          email: user.email!,
          recipientName,
          title: formatNotificationTitle(params.type),
          message: params.message,
        });
      }
    } else {
      emails.push({
        kind: "movement",
        email: user.email!,
        recipientName,
        title: formatNotificationTitle(params.type),
        message: params.message,
      });
    }
  }

  void Promise.allSettled([
    isCritical
      ? sendSms({ phone: user.phone, message: params.message })
      : Promise.resolve({ sent: false }),
    sendTelegramPush({ userId: params.userId, message: params.message }),
    Promise.all(
      emails.map((pending) =>
        pending.kind === "receipt" && pending.receipt
          ? sendMoneyReceiptEmail({
              email: pending.email,
              recipientName: pending.recipientName,
              receiptNumber: formatReceiptNumber({
                category: receiptCopy!.category,
                issuedAt: pending.receipt.recordedAt,
                reference: pending.receipt.reference,
              }),
              title: pending.title,
              description: pending.message,
              amountEtb: pending.receipt.amountMinor / 100,
              feeEtb:
                pending.receipt.feeMinor !== undefined
                  ? pending.receipt.feeMinor / 100
                  : undefined,
              netEtb:
                pending.receipt.netMinor !== undefined
                  ? pending.receipt.netMinor / 100
                  : undefined,
              contractTitle: pending.receipt.contractTitle ?? undefined,
              milestoneTitle: pending.receipt.milestoneTitle ?? undefined,
              rail: pending.receipt.rail ?? undefined,
              providerReference: pending.receipt.providerReference ?? undefined,
              statusLabel: pending.receipt.statusLabel,
              issuedAt: pending.receipt.recordedAt,
              // Keyed on the notification type, not the word "wallet":
              // `pushUrlFor` looks the view up from the type's own route
              // (a gig order belongs on the order receipt, everything else on
              // the wallet). The movement id then expands that exact row.
              receiptUrl: pushUrlFor(params.type, {
                walletMovementId: pending.receipt.walletMovementId,
                milestoneId: pending.receipt.subjectId,
                gigOrderId: pending.receipt.subjectId,
              }),
            })
          : sendPlatformMovementEmail({
              email: pending.email,
              recipientName: pending.recipientName,
              title: pending.title,
              message: pending.message,
              eventType: params.type,
            }),
      ),
    ),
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
