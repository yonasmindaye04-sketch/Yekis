// === IMPORTS ===
import { notificationQueue } from "../../queue/queues.js";

/**
 * Money notices — the notification a member gets when their balance moves.
 *
 * WHY THIS EXISTS
 * A money event has to do two things at once: reach the bell/socket loudly,
 * and arrive in the inbox as a receipt with the amount, the status and the
 * receipt number on it. The receipt email reads the movement back from the
 * database (`finance/moneyMovements.ts`), so this module's only job is to
 * guarantee that the notification names the movement it is about and that the
 * sentence is money, not a generic "update".
 *
 * Everything here is fire-and-forget at the call site's pace: the producers
 * are inside money-critical transactions or immediately after them, and a
 * Redis hiccup must not fail an approval that already committed.
 */

export type MoneyNoticeParams = {
  userId: string;
  message: string;
};

/**
 * A manual top-up was approved and the wallet credited.
 * The top-up row's own status is APPROVED, so the receipt reads its amount.
 */
export async function notifyTopUpCredited(params: MoneyNoticeParams & { topUpId: string }) {
  await notificationQueue.add("topup-approved", {
    userId: params.userId,
    topUpId: params.topUpId,
    message: params.message,
  });
}

/** A manual top-up was rejected; the receipt states the reviewer's reason. */
export async function notifyTopUpRejected(params: MoneyNoticeParams & { topUpId: string }) {
  await notificationQueue.add("topup-rejected", {
    userId: params.userId,
    topUpId: params.topUpId,
    message: params.message,
  });
}

/** Telebirr checkout settled and the wallet was credited automatically. */
export async function notifyTopUpSettled(params: MoneyNoticeParams & { topUpId: string }) {
  await notificationQueue.add("topup-success", {
    userId: params.userId,
    topUpId: params.topUpId,
    message: params.message,
  });
}

/** A checkout never completed; nothing was credited. */
export async function notifyTopUpFailed(params: MoneyNoticeParams & { topUpId: string }) {
  await notificationQueue.add("topup-failed", {
    userId: params.userId,
    topUpId: params.topUpId,
    message: params.message,
  });
}

/**
 * A client funded a milestone into escrow. Two events, because two people
 * with two different receipts care: the freelancer learns work can start, the
 * client gets the copy of what left their wallet.
 */
export async function notifyMilestoneFunded(params: {
  clientId: string;
  freelancerId: string;
  milestoneId: string;
  milestoneTitle: string;
  amountMinor: number;
}) {
  const amount = `ETB ${(params.amountMinor / 100).toLocaleString()}`;
  await notificationQueue.add("escrow-funded", {
    userId: params.freelancerId,
    milestoneId: params.milestoneId,
    message: `Escrow funded for "${params.milestoneTitle}" (${amount}). You can begin work.`,
  });
  await notificationQueue.add("payment-debited", {
    userId: params.clientId,
    milestoneId: params.milestoneId,
    message: `${amount} for "${params.milestoneTitle}" was deducted from your wallet and is held in escrow.`,
  });
}

/** A milestone's money was released to the freelancer's wallet. */
export async function notifyMilestoneReleased(params: {
  freelancerId: string;
  milestoneId: string;
  milestoneTitle: string;
  netAmountMinor: number;
}) {
  await notificationQueue.add("escrow-released", {
    userId: params.freelancerId,
    milestoneId: params.milestoneId,
    message: `ETB ${(params.netAmountMinor / 100).toLocaleString()} for "${params.milestoneTitle}" has been released to your wallet.`,
  });
}

/**
 * A payout was settled or failed. Both carry the payout id so the receipt
 * names the exact disbursement, including the rail and the reference.
 */
export async function notifyPayoutSettled(params: {
  userId: string;
  payoutId: string;
  netAmountMinor: number;
  provider: string;
}) {
  await notificationQueue.add("payout-completed", {
    userId: params.userId,
    payoutId: params.payoutId,
    message: `Your withdrawal of ETB ${(params.netAmountMinor / 100).toLocaleString()} was sent via ${params.provider}.`,
  });
}

export async function notifyPayoutFailed(params: {
  userId: string;
  payoutId: string;
  amountMinor: number;
  reason?: string;
}) {
  await notificationQueue.add("payout-failed", {
    userId: params.userId,
    payoutId: params.payoutId,
    message: `Your withdrawal of ETB ${(params.amountMinor / 100).toLocaleString()} could not be completed${
      params.reason ? ` (${params.reason})` : ""
    }. The amount is back in your wallet.`,
  });
}

/**
 * A gig order was funded into escrow or released. The gig order id is a
 * milestone id in the ledger, so the receipt is the same document as any
 * other escrow movement, titled with the gig order.
 */
export async function notifyGigOrderEmitted(params: {
  event: "gig-order-funded" | "gig-order-completed";
  userId: string;
  gigOrderId: string;
  message: string;
}) {
  await notificationQueue.add(params.event, {
    userId: params.userId,
    milestoneId: params.gigOrderId,
    gigOrderId: params.gigOrderId,
    message: params.message,
  });
}
