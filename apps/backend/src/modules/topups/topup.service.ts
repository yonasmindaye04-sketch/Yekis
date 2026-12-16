// === IMPORTS ===
import type { PaymentProvider } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { notifyStaffOfEvent } from "../../lib/staffAlerts.js";
import {
  uploadTopUpReceipt,
  getSignedObjectUrl,
} from "../../lib/objectStore.js";
import {
  notifyTopUpCredited,
  notifyTopUpRejected,
  notifyTopUpFailed,
  notifyTopUpSettled,
} from "../notifications/moneyNotices.js";
import { recordWalletTopUpLedger } from "../finance/ledger.service.js";
import { logger } from "../../lib/logger.js";
import { env } from "../../config/env.js";
import {
  telebirrClient,
  isTelebirrInstantLive,
} from "../escrow/providers/telebirr.client.js";
import { cbeClient } from "../escrow/providers/cbe.client.js";
import { mpesaClient } from "../escrow/providers/mpesa.client.js";
import type { PaymentProviderClient } from "../escrow/providers/paymentProvider.interface.js";

// === MAIN FUNCTIONS ===
export class TopUpNotFoundError extends Error {}
export class TopUpAlreadyResolvedError extends Error {}
/**
 * Raised when the staff member trying to clear or dismiss a top-up flag is the
 * one who raised it. Two-person review is the point of the flag: a single
 * officer deciding their own suspicion was unfounded turns the TMS queue into
 * a formality, and the audit trail cannot tell the difference afterwards.
 */
export class SelfReviewForbiddenError extends Error {
  constructor() {
    super("The staff member who raised this flag cannot clear it.");
  }
}

/** No open WALLET_MISMATCH flag is waiting on this top-up. */
export class NoOpenMismatchFlagError extends Error {}

/** The staff resolution request does not match the top-up's state. */
export class TopUpStateConflictError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class TopUpDuplicateReferenceError extends Error {
  constructor(referenceNumber: string) {
    super(
      `Reference ${referenceNumber} is already attached to a top-up that is awaiting review or was approved. Open Wallet -> Recent top-ups to check its status; attach the receipt there instead of creating a second request.`,
    );
  }
}

/**
 * A REJECTED reference is deliberately reusable: a receipt can be rejected for
 * a bad photograph while the transfer itself was real, and that user must be
 * able to resubmit with a better image and the same provider reference.
 */

/**
 * A provider reference identifies one real transfer. Admitting the same one
 * twice creates two independently approvable rows, so two staff clicks can
 * credit one bank transfer twice. The comparison trims and lowercases because
 * users retype the reference from a receipt: "ft-123" and " FT-123 " are the
 * same money.
 *
 * The lookup is platform-wide, not per account. Scoping it to the submitter
 * would let two accounts each hold a row backed by the same deposit — the exact
 * double credit this guard exists to prevent, only spread across two people.
 * The rows come back with their owner so that a cross-account claim can be
 * escalated to compliance instead of looking like a forgetful client.
 *
 * Raw SQL rather than the Prisma filter: `btrim` has to run on the column, not
 * only on the incoming value, so a row written before this guard existed with
 * trailing whitespace is still matched.
 */
async function findActiveTopUpByReference(
  db: Pick<typeof prisma, "$queryRaw">,
  params: { referenceNumber: string; exceptTopUpId?: string },
) {
  const rows = await db.$queryRaw<Array<{ id: string; userId: string }>>`
    SELECT id, "userId" FROM "WalletTopUp"
    WHERE lower(btrim("referenceNumber")) = lower(btrim(${params.referenceNumber}))
      AND status::text IN ('PENDING', 'CHECKOUT_PENDING', 'APPROVED', 'FLAGGED')
    LIMIT 3
  `;
  return rows.find((row) => row.id !== params.exceptTopUpId) ?? null;
}

/**
 * Throws when the reference is already attached to a live top-up.
 *
 * Takes also the submitter's id only to decide whether the conflict is worth a
 * compliance alert — the refusal itself is identical either way, so a stranger
 * learns nothing beyond "this reference is in use".
 */
async function assertReferenceIsUnused(
  db: Pick<typeof prisma, "$queryRaw">,
  params: { userId: string; referenceNumber: string; exceptTopUpId?: string; alertOnForeignClaim?: boolean },
) {
  const conflict = await findActiveTopUpByReference(db, params);
  if (!conflict) return;
  if (params.alertOnForeignClaim && conflict.userId !== params.userId) {
    // Two accounts presenting one deposit is a compliance signal, not a typo.
    // Only raised from the pre-check, never from inside a transaction.
    await notifyStaffOfEvent({
      eventType: "topup-reference-preauthored",
      message: `Reference ${params.referenceNumber} was submitted by a second account while already pending on another client.`,
      metadata: { topUpId: conflict.id, targetUserId: params.userId },
    });
  }
  throw new TopUpDuplicateReferenceError(params.referenceNumber);
}

/**
 * Serialises submissions that carry the same reference for the same user.
 * The pre-check and the insert are separate statements; without this lock two
 * concurrent POSTs both see "no duplicate" and both insert.
 */
async function lockReference(
  tx: Pick<typeof prisma, "$executeRaw">,
  referenceNumber: string,
) {
  const key = `topup-ref:${referenceNumber.toLowerCase()}`;
  // $executeRaw, not $queryRaw: pg_advisory_xact_lock returns void, which
  // Prisma cannot deserialize as a column.
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtext(${key}), hashtext('wallet-topup'))
  `;
}

/**
 * The database's own answer to "is this reference taken?".
 *
 * `assertReferenceIsUnused` is a SELECT-then-INSERT check under an advisory
 * lock, and the lock only serialises callers of THIS code path. The partial
 * unique index (`WalletTopUp_live_reference_unique`) is what makes the rule
 * true for every writer, so its violation is translated back into the same
 * error the caller already knows how to explain to the user.
 */
function isLiveReferenceViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as { code?: unknown; meta?: { target?: unknown } };
  if (candidate.code !== "P2002") return false;
  const target = String(candidate.meta?.target ?? "");
  return target.includes("referenceNumber") || target.includes("WalletTopUp_live_reference_unique");
}

export async function submitTopUp(params: {
  userId: string;
  provider: PaymentProvider;
  amountMinor: number;
  referenceNumber: string;
  fileBuffer: Buffer;
  contentType: string;
}) {
  const referenceNumber = params.referenceNumber.trim();

  const wallet = await prisma.wallet.findUniqueOrThrow({
    where: { userId: params.userId },
  });

  // Before the upload: rejecting here leaves no orphaned receipt object.
  await assertReferenceIsUnused(prisma, {
    userId: params.userId,
    referenceNumber,
    alertOnForeignClaim: true,
  });

  const receiptPath = await uploadTopUpReceipt({
    userId: params.userId,
    fileBuffer: params.fileBuffer,
    contentType: params.contentType,
  });

  let topUp;
  try {
    topUp = await prisma.$transaction(async (tx) => {
      await lockReference(tx, referenceNumber);
      // Re-check inside the lock: the pre-check above may have raced.
      await assertReferenceIsUnused(tx, {
        userId: params.userId,
        referenceNumber,
      });
      return tx.walletTopUp.create({
        data: {
          userId: params.userId,
          walletId: wallet.id,
          provider: params.provider,
          amountMinor: params.amountMinor,
          referenceNumber,
          receiptImagePath: receiptPath,
        },
      });
    });
  } catch (err) {
    if (isLiveReferenceViolation(err)) {
      throw new TopUpDuplicateReferenceError(referenceNumber);
    }
    throw err;
  }

  await recordAuditEvent({
    userId: params.userId,
    eventType: "TOPUP_SUBMITTED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: { provider: params.provider, amountMinor: params.amountMinor },
  });

  await notifyStaffOfEvent({
    eventType: "topup-pending-review",
    message: `New wallet top-up request awaiting receipt verification (${params.provider}).`,
    metadata: { topUpId: topUp.id, targetUserId: params.userId },
  });

  return topUp;
}

/**
 * Compliance/ops queue â€” includes each user's prior top-up track record
 * (count and total approved) directly on every row, so a reviewer can see
 * at a glance whether this is a first-time submission or an established
 * pattern, without a separate lookup per item.
 */
export async function getTopUpQueue(params?: {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
}) {
  const page = Math.max(1, params?.page || 1);
  const limit = Math.max(1, Math.min(100, params?.pageSize || 20));

  const where: any = {};
  if (params?.status) {
    if (params.status === "ALL") {
      // Explicit "ALL" returns every status for staff queue filtering.
    } else if (params.status === "PENDING_REVIEW") {
      where.status = "PENDING";
    } else {
      where.status = params.status;
    }
  } else {
    where.status = "PENDING";
  }

  if (params?.search) {
    where.user = {
      OR: [
        { email: { contains: params.search, mode: "insensitive" } },
        { phone: { contains: params.search } },
      ],
    };
  }

  const [total, pending] = await Promise.all([
    prisma.walletTopUp.count({ where }),
    prisma.walletTopUp.findMany({
      where,
      include: {
        user: { select: { id: true, email: true, phone: true, ucid: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const withHistory = await Promise.all(
    pending.map(async (topUp) => {
      const [approvedCount, approvedTotal, rejectedCount] = await Promise.all([
        prisma.walletTopUp.count({
          where: { userId: topUp.userId, status: "APPROVED" },
        }),
        prisma.walletTopUp.aggregate({
          where: { userId: topUp.userId, status: "APPROVED" },
          _sum: { amountMinor: true },
        }),
        prisma.walletTopUp.count({
          where: { userId: topUp.userId, status: "REJECTED" },
        }),
      ]);
      return {
        ...topUp,
        userHistory: {
          approvedCount,
          approvedTotalMinor: approvedTotal._sum.amountMinor ?? 0,
          rejectedCount,
        },
      };
    }),
  );

  return { items: withHistory, total, page, pageSize: limit };
}

/** Powers the EvidenceViewer for the receipt photo â€” same short-lived-URL pattern as KYC documents. */
export async function getReceiptViewUrl(
  topUpId: string,
  viewerUserId: string,
  canReviewReceipts: boolean,
) {
  const topUp = await prisma.walletTopUp.findFirst({
    where: {
      id: topUpId,
      ...(canReviewReceipts ? {} : { userId: viewerUserId }),
    },
  });
  if (!topUp) throw new TopUpNotFoundError();

  // Automatic Telebirr checkout top-ups (providerTransactionId set) have no
  // manual receipt photo, so there is nothing to sign a URL for.
  if (!topUp.receiptImagePath) {
    throw new TopUpNotFoundError(
      "This top-up has no receipt image (automatic checkout).",
    );
  }

  const url = await getSignedObjectUrl(topUp.receiptImagePath);
  return { url, expiresInSeconds: 300 };
}

export async function approveTopUp(params: {
  staffUserId: string;
  topUpId: string;
}) {
  const topUp = await prisma.walletTopUp.findUnique({
    where: { id: params.topUpId },
  });
  if (!topUp) throw new TopUpNotFoundError();
  // FLAGGED is a hold, not a verdict: a compliance officer who clears a
  // false-positive flag must be able to credit the transfer. Leaving the
  // decision endpoints on PENDING made "flag" a permanent freeze with no way
  // out, for a transfer that was never in doubt.
  if (topUp.status !== "PENDING" && topUp.status !== "FLAGGED") {
    throw new TopUpAlreadyResolvedError();
  }

  if (topUp.status === "FLAGGED") {
    await assertFlagNotOwnedBy(params.topUpId, params.staffUserId);
  }

  // Staff manual approval credits from an attached receipt rather than a
  // provider callback, so a mock id is legitimate for a locally-created row
  // outside production. In production the guard still applies: an approval must
  // not mint money out of a simulated transaction.
  assertTopUpIsCreditable({ providerTransactionId: topUp.providerTransactionId });

  // Claim-then-credit, not an unconditional write: two staff members clicking
  // approve at the same time must not both credit the wallet. The status
  // predicate makes exactly one of them the winner. Callback form (rather than
  // the array form) because the journal must be in the SAME transaction as the
  // balance â€” posted separately it can fail after the money is already spent.
  const claimed = await prisma.$transaction(async (tx) => {
    const claim = await tx.walletTopUp.updateMany({
      where: { id: topUp.id, status: { in: ["PENDING", "FLAGGED"] } },
      data: {
        status: "APPROVED",
        reviewedByStaffId: params.staffUserId,
        reviewedAt: new Date(),
      },
    });
    if (claim.count === 0) return false;

    await tx.wallet.update({
      where: { id: topUp.walletId },
      data: { balanceMinor: { increment: topUp.amountMinor } },
    });

    await recordWalletTopUpLedger(tx, {
      userId: topUp.userId,
      topUpId: topUp.id,
      amountMinor: topUp.amountMinor,
      provider: topUp.provider,
    });

    return true;
  });
  if (!claimed) throw new TopUpAlreadyResolvedError();

  await recordAuditEvent({
    userId: params.staffUserId,
    eventType: "TOPUP_APPROVED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    // previousStatus distinguishes a routine approval from a compliance
    // clearance of a flag, which matters if the flag later becomes disputed.
    metadata: {
      amountMinor: topUp.amountMinor,
      creditedTo: topUp.userId,
      previousStatus: topUp.status,
    },
  });

  await notifyTopUpCredited({
    userId: topUp.userId,
    topUpId: topUp.id,
    message: "Your top-up has been approved and credited to your wallet.",
  });

  logger.info({ topUpId: topUp.id }, "Top-up approved and wallet credited");

  return prisma.walletTopUp.findUniqueOrThrow({ where: { id: topUp.id } });
}

export async function rejectTopUp(params: {
  staffUserId: string;
  topUpId: string;
  rejectionReason: string;
}) {
  const topUp = await prisma.walletTopUp.findUnique({
    where: { id: params.topUpId },
  });
  if (!topUp) throw new TopUpNotFoundError();
  // A dismissed flag is a rejection (compliance dismissal); a cleared flag is
  // an approval. Both directions have to be reachable from FLAGGED or the flag
  // is a dead end.
  if (topUp.status !== "PENDING" && topUp.status !== "FLAGGED") {
    throw new TopUpAlreadyResolvedError();
  }

  if (topUp.status === "FLAGGED") {
    await assertFlagNotOwnedBy(params.topUpId, params.staffUserId);
  }

  // Claim on the status, so a flag raised or cleared between the read above and
  // this write cannot be silently overwritten.
  const claim = await prisma.walletTopUp.updateMany({
    where: { id: topUp.id, status: { in: ["PENDING", "FLAGGED"] } },
    data: {
      status: "REJECTED",
      reviewedByStaffId: params.staffUserId,
      reviewedAt: new Date(),
      rejectionReason: params.rejectionReason,
    },
  });
  if (claim.count === 0) throw new TopUpAlreadyResolvedError();
  const updated = await prisma.walletTopUp.findUniqueOrThrow({
    where: { id: topUp.id },
  });

  await recordAuditEvent({
    userId: params.staffUserId,
    eventType: "TOPUP_REJECTED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: { reason: params.rejectionReason, previousStatus: topUp.status },
  });

  await notifyTopUpRejected({
    userId: topUp.userId,
    topUpId: topUp.id,
    message: `Your top-up could not be verified: ${params.rejectionReason}`,
  });

  return updated;
}

/**
 * Distinct from a plain rejection â€” this is for a receipt that looks like
 * it might be fraudulent or manipulated, not just unclear/mismatched. Marks
 * the top-up FLAGGED (not APPROVED or REJECTED, so it doesn't silently
 * disappear from view as merely "handled") and creates a TransactionFlag
 * so it enters the same TMS compliance queue as automated AML rules.
 */
/**
 * Refuses to let the officer who raised a flag be the one who clears it.
 *
 * Two-person review is the whole reason a suspicious receipt is flagged instead
 * of rejected: if the flagger can clear their own flag, the second pair of eyes
 * never existed, and nothing in the row would show it. The lookup is by
 * relatedEntityId because a top-up holds at most one live flag at a time.
 */
async function assertFlagNotOwnedBy(topUpId: string, staffUserId: string) {
  const flag = await prisma.transactionFlag.findFirst({
    where: {
      relatedEntityId: topUpId,
      status: { in: ["PENDING_REVIEW", "STR_FILED"] },
    },
    select: { id: true, flaggedByStaffId: true },
  });
  if (flag?.flaggedByStaffId && flag.flaggedByStaffId === staffUserId) {
    throw new SelfReviewForbiddenError();
  }
}

/**
 * Resolves a provider payment that arrived after the top-up was rejected.
 *
 * This is the staff half of the late-callback path in
 * `recordUncreditedProviderSuccess`: the provider says the client paid, the
 * platform refused to credit automatically, and a human now decides. CREDIT
 * moves the row REJECTED -> APPROVED, adds the balance and posts the same
 * WALLET_TOPUP journal a normal approval posts (same idempotency key), in one
 * transaction, so the ledger and the wallet can never disagree. DISMISS closes
 * the flag without money.
 *
 * The flag is claimed by status before anything is written, so two officers
 * clicking at once cannot both credit.
 */
export async function resolveUncreditedProviderPayment(params: {
  staffUserId: string;
  topUpId: string;
  decision: "CREDIT" | "DISMISS";
  note: string;
}) {
  const topUp = await prisma.walletTopUp.findUnique({
    where: { id: params.topUpId },
  });
  if (!topUp) throw new TopUpNotFoundError();

  const flag = await prisma.transactionFlag.findFirst({
    where: {
      relatedEntityId: topUp.id,
      type: "WALLET_MISMATCH",
      status: "PENDING_REVIEW",
    },
  });
  if (!flag) throw new NoOpenMismatchFlagError();
  if (flag.flaggedByStaffId && flag.flaggedByStaffId === params.staffUserId) {
    throw new SelfReviewForbiddenError();
  }
  if (topUp.status !== "REJECTED" && topUp.status !== "FLAGGED") {
    throw new TopUpStateConflictError(
      "A late provider payment can only be resolved on a rejected or flagged top-up.",
    );
  }

  if (params.decision === "CREDIT") {
    // A simulated id must never be credited, exactly as on the normal approval
    // path; the late callback is not an exemption from that rule.
    assertTopUpIsCreditable({ providerTransactionId: topUp.providerTransactionId });
  }

  const resolved = await prisma.$transaction(async (tx) => {
    const flagClaim = await tx.transactionFlag.updateMany({
      where: { id: flag.id, status: "PENDING_REVIEW" },
      data: {
        status: "DISMISSED",
        reviewedByStaffId: params.staffUserId,
        reviewNotes: params.note,
      },
    });
    if (flagClaim.count === 0) return false;

    if (params.decision === "CREDIT") {
      const topUpClaim = await tx.walletTopUp.updateMany({
        where: { id: topUp.id, status: { in: ["REJECTED", "FLAGGED"] } },
        data: {
          status: "APPROVED",
          reviewedByStaffId: params.staffUserId,
          reviewedAt: new Date(),
        },
      });
      if (topUpClaim.count === 0) return false;

      await tx.wallet.update({
        where: { id: topUp.walletId },
        data: { balanceMinor: { increment: topUp.amountMinor } },
      });

      await recordWalletTopUpLedger(tx, {
        userId: topUp.userId,
        topUpId: topUp.id,
        amountMinor: topUp.amountMinor,
        provider: topUp.provider,
      });
    }
    return true;
  });

  if (!resolved) throw new TopUpAlreadyResolvedError();

  await recordAuditEvent({
    userId: params.staffUserId,
    eventType:
      params.decision === "CREDIT"
        ? "TOPUP_LATE_PAYMENT_CREDITED"
        : "TOPUP_LATE_PAYMENT_DISMISSED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: {
      flagId: flag.id,
      decision: params.decision,
      amountMinor: topUp.amountMinor,
      note: params.note,
      previousStatus: topUp.status,
    },
  });

  if (params.decision === "CREDIT") {
    await notifyTopUpCredited({
      userId: topUp.userId,
      topUpId: topUp.id,
      message:
        "A payment we had not been able to match has been verified and credited to your wallet.",
    });
    logger.info(
      { topUpId: topUp.id, flagId: flag.id },
      "Late provider payment credited after staff resolution",
    );
  }

  return {
    topUp: await prisma.walletTopUp.findUniqueOrThrow({
      where: { id: topUp.id },
    }),
    flag: await prisma.transactionFlag.findUniqueOrThrow({
      where: { id: flag.id },
    }),
  };
}

export async function flagTopUpSuspicious(params: {
  staffUserId: string;
  topUpId: string;
  reason: string;
}) {
  const topUp = await prisma.walletTopUp.findUnique({
    where: { id: params.topUpId },
  });
  if (!topUp) throw new TopUpNotFoundError();
  if (topUp.status !== "PENDING") throw new TopUpAlreadyResolvedError();

  const [updated] = await prisma.$transaction([
    prisma.walletTopUp.update({
      where: { id: topUp.id },
      data: {
        status: "FLAGGED",
        reviewedByStaffId: params.staffUserId,
        reviewedAt: new Date(),
      },
    }),
    prisma.transactionFlag.create({
      data: {
        userId: topUp.userId,
        type: "STAFF_FLAGGED",
        // Who raised it is part of the flag, not of the audit log alone: the
        // clearance guard has to answer "is this my own flag?" on every
        // decision, without re-deriving it from a join.
        flagActorKind: "STAFF",
        flaggedByStaffId: params.staffUserId,
        details: {
          source: "wallet_topup",
          topUpId: topUp.id,
          reason: params.reason,
        },
        relatedEntityId: topUp.id,
      },
    }),
  ]);

  await recordAuditEvent({
    userId: params.staffUserId,
    eventType: "TOPUP_FLAGGED_SUSPICIOUS",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: { reason: params.reason },
  });

  logger.warn(
    { topUpId: topUp.id },
    "Top-up flagged as suspicious â€” routed to compliance queue",
  );

  return updated;
}

export async function getUserTopUps(userId: string) {
  return await prisma.walletTopUp.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}

// ---------- Automatic & Manual Multi-Provider Checkout Top-Up ----------

export class TopUpCheckoutError extends Error {}

/**
 * Payment rails that automated checkout is wired up for.
 *
 * CBE Birr and M-Pesa have no approved merchant API, so their clients always
 * throw PaymentProviderUnavailableError. Accepting them at the route and
 * answering 503 described a misconfiguration; it is a product decision that
 * the rail does not exist yet. Each rail can be enabled explicitly via its
 * own env flag once an integration is genuinely live.
 */
export const ENABLED_CHECKOUT_PROVIDERS: ReadonlySet<PaymentProvider> = new Set(
  [
    "TELEBIRR",
    ...(env.CBE_BIRR_CHECKOUT_ENABLED === true ? (["CBE_BIRR"] as const) : []),
    ...(env.MPESA_CHECKOUT_ENABLED === true ? (["M_PESA"] as const) : []),
  ] as PaymentProvider[],
);

/** True when this rail may start an automated checkout. */
export function isCheckoutProviderEnabled(provider: string): boolean {
  return ENABLED_CHECKOUT_PROVIDERS.has(provider as PaymentProvider);
}

export interface TopUpMethodAvailability {
  telebirrInstantLive: boolean;
  defaultMethod: "INSTANT" | "MANUAL";
  instantProviders: Array<{
    provider: "TELEBIRR" | "CBE_BIRR" | "M_PESA";
    enabled: boolean;
    live: boolean;
  }>;
  manualProviders: Array<{
    provider: "TELEBIRR" | "CBE_BIRR" | "M_PESA" | "CHAPA";
    enabled: boolean;
  }>;
}

/** Reports which deposit rails and instant checkout integrations are live. */
export function getTopUpMethods(): TopUpMethodAvailability {
  const telebirrInstantLive = isTelebirrInstantLive();
  return {
    telebirrInstantLive,
    defaultMethod: telebirrInstantLive ? "INSTANT" : "MANUAL",
    instantProviders: [
      {
        provider: "TELEBIRR",
        enabled: isCheckoutProviderEnabled("TELEBIRR"),
        live: telebirrInstantLive,
      },
      {
        provider: "CBE_BIRR",
        enabled: isCheckoutProviderEnabled("CBE_BIRR"),
        live: false,
      },
      {
        provider: "M_PESA",
        enabled: isCheckoutProviderEnabled("M_PESA"),
        live: false,
      },
    ],
    manualProviders: [
      { provider: "TELEBIRR", enabled: true },
      { provider: "CBE_BIRR", enabled: true },
      { provider: "M_PESA", enabled: true },
      { provider: "CHAPA", enabled: true },
    ],
  };
}

/**
 * A provider transaction id that this service invented rather than received
 * from a payment provider.
 *
 * Only the unconfigured-provider path mints one: `mock-telebirr-<uuid>` from
 * telebirr.client's hasCredentials()===false branch. Such an id proves nothing
 * about money movement and must never credit a wallet in production.
 */
export function isSimulatedProviderTransactionId(
  providerTransactionId: string | null | undefined,
): boolean {
  if (!providerTransactionId) return false;
  return /^mock[-_]/i.test(providerTransactionId.trim());
}

export class SimulatedProviderTransactionError extends Error {}

/**
 * Single gate every top-up crediting path must call before crediting.
 *
 * In production a simulated transaction id is refused outright: there is no
 * verified payment behind it. Outside production it is allowed, because the
 * whole point of the mock path is local development.
 */
export function assertTopUpIsCreditable(params: {
  providerTransactionId: string | null | undefined;
  nodeEnv?: string;
}): void {
  const nodeEnv = params.nodeEnv ?? env.NODE_ENV;
  if (nodeEnv !== "production") return;
  if (isSimulatedProviderTransactionId(params.providerTransactionId)) {
    throw new SimulatedProviderTransactionError(
      "Refusing to credit a wallet from a simulated provider transaction in production. " +
        "A mock-* transaction id is minted locally and is not evidence of a payment.",
    );
  }
}

const CHECKOUT_CLIENTS: Record<PaymentProvider, PaymentProviderClient> = {
  TELEBIRR: telebirrClient,
  CBE_BIRR: cbeClient,
  M_PESA: mpesaClient,
};

/**
 * Initiates an automatic Web / Mobile Checkout for a wallet top-up using Telebirr, CBE Birr, or M-Pesa.
 * Returns a redirect URL that the frontend should send the user to.
 */
export async function initiateCheckoutTopUp(params: {
  userId: string;
  amountMinor: number;
  provider: PaymentProvider;
}) {
  const wallet = await prisma.wallet.findUniqueOrThrow({
    where: { userId: params.userId },
  });

  const client = CHECKOUT_CLIENTS[params.provider];
  if (!client) {
    throw new TopUpCheckoutError(
      `Provider ${params.provider} is not supported for checkout`,
    );
  }

  // Use the corresponding payment engine (Telebirr, CBE, or M-Pesa)
  const initiated = await client.initiatePayment({
    amountMinor: params.amountMinor,
    currency: "ETB",
    reference: `Wallet Top-up ${params.provider}`,
  });

  // Create a WalletTopUp record to track this checkout
  const topUp = await prisma.walletTopUp.create({
    data: {
      userId: params.userId,
      walletId: wallet.id,
      provider: params.provider,
      amountMinor: params.amountMinor,
      providerTransactionId: initiated.providerTransactionId,
      status: "CHECKOUT_PENDING",
    },
  });

  await recordAuditEvent({
    userId: params.userId,
    eventType: "TOPUP_CHECKOUT_INITIATED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: {
      provider: params.provider,
      amountMinor: params.amountMinor,
      providerTransactionId: initiated.providerTransactionId,
    },
  });

  logger.info(
    { topUpId: topUp.id, providerTransactionId: initiated.providerTransactionId, provider: params.provider },
    `${params.provider} checkout top-up initiated`,
  );

  // SECURITY: never fabricate a successful payment. When the provider has no
  // live hosted checkout (mock/sandbox mode â€” null redirectUrl), the top-up
  // MUST stay CHECKOUT_PENDING until money movement is verified, either by
  //   (a) a signature-verified provider webhook, or
  //   (b) the user attaching a receipt and staff approving it in the manual
  //       review queue (attachReceiptToTopUp below).
  // CBE Birr and M-Pesa currently have NO live verification path, so their
  // top-ups always follow that verified-only manual path â€” auto-approving
  // them would credit unbacked money to the wallet.
  //
  // The ONLY exception is the local Telebirr dev sandbox, and only when the
  // operator explicitly opted in (ALLOW_MOCK_PAYMENT_AUTO_APPROVAL=true) AND
  // the process is not running in production mode.
  if (!initiated.redirectUrl) {
    const mockAutoApproveAllowed =
      params.provider === "TELEBIRR" &&
      env.NODE_ENV !== "production" &&
      env.ALLOW_MOCK_PAYMENT_AUTO_APPROVAL;

    if (mockAutoApproveAllowed) {
      setTimeout(async () => {
        try {
          await handleTopUpWebhook({
            providerTransactionId: initiated.providerTransactionId,
            status: "SUCCESS",
            rawPayload: { mock: true, provider: params.provider },
          });
        } catch (mockErr) {
          logger.error({ err: mockErr }, "Mock top-up auto-approval failed");
        }
      }, 1200);
    } else {
      logger.info(
        { topUpId: topUp.id, provider: params.provider },
        "No live checkout for provider â€” top-up stays CHECKOUT_PENDING until a verified webhook or manual receipt review confirms payment.",
      );
    }
  }

  return {
    topUpId: topUp.id,
    redirectUrl: initiated.redirectUrl,
    providerTransactionId: initiated.providerTransactionId,
  };
}

/**
 * Manual verification fallback: when an automated checkout API fails, or if a user
 * initiated a top-up but the payment gateway failed to confirm via webhook, the user
 * can attach a receipt photo and reference number to transition the top-up into PENDING
 * manual staff review.
 */
export async function attachReceiptToTopUp(params: {
  userId: string;
  topUpId: string;
  referenceNumber: string;
  fileBuffer: Buffer;
  contentType: string;
}) {
  const topUp = await prisma.walletTopUp.findUnique({
    where: { id: params.topUpId },
  });
  if (!topUp || topUp.userId !== params.userId) {
    throw new TopUpNotFoundError();
  }
  if (topUp.status !== "CHECKOUT_PENDING" && topUp.status !== "PENDING") {
    throw new TopUpAlreadyResolvedError();
  }

  const referenceNumber = params.referenceNumber.trim();

  // A checkout row starts with no reference. Attaching one that belongs to a
  // different request would put the same bank transfer in the review queue
  // twice, which is the same double-credit path as submitting it twice.
  await assertReferenceIsUnused(prisma, {
    userId: params.userId,
    referenceNumber,
    exceptTopUpId: topUp.id,
  });

  const receiptPath = await uploadTopUpReceipt({
    userId: params.userId,
    fileBuffer: params.fileBuffer,
    contentType: params.contentType,
  });

  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      await lockReference(tx, referenceNumber);
      await assertReferenceIsUnused(tx, {
        userId: params.userId,
        referenceNumber,
        exceptTopUpId: topUp.id,
      });
      return tx.walletTopUp.update({
        where: { id: topUp.id },
        data: {
          receiptImagePath: receiptPath,
          referenceNumber,
          status: "PENDING",
        },
      });
    });
  } catch (err) {
    if (isLiveReferenceViolation(err)) {
      throw new TopUpDuplicateReferenceError(referenceNumber);
    }
    throw err;
  }

  await recordAuditEvent({
    userId: params.userId,
    eventType: "TOPUP_RECEIPT_ATTACHED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: { referenceNumber, provider: topUp.provider },
  });

  await notifyStaffOfEvent({
    eventType: "topup-pending-review",
    message: `Top-up converted to manual receipt review (${updated.provider} - ETB ${(updated.amountMinor / 100).toLocaleString()}).`,
    metadata: { topUpId: topUp.id, targetUserId: params.userId },
  });

  logger.info(
    { topUpId: topUp.id, provider: topUp.provider },
    "Top-up converted to manual receipt review via fallback",
  );

  return updated;
}

/**
 * Records a provider SUCCESS that arrived for a top-up which can no longer be
 * credited.
 *
 * The money is real — the provider says so — but the platform has already
 * written the row off as REJECTED. Neither crediting automatically (that is a
 * second money path around staff review) nor ignoring it (that is how a client
 * pays and gets nothing) is acceptable, so the transfer becomes a
 * WALLET_MISMATCH flag in the compliance queue with the provider transaction
 * id attached, plus an audit event. One flag per top-up: providers retry
 * callbacks, and a queue of identical flags hides the ones that matter.
 */
async function recordUncreditedProviderSuccess(
  topUp: { id: string; userId: string; amountMinor: number; provider: string },
  providerTransactionId: string,
) {
  const existing = await prisma.transactionFlag.findFirst({
    where: { relatedEntityId: topUp.id, type: "WALLET_MISMATCH" },
    select: { id: true },
  });
  if (existing) {
    logger.info(
      { topUpId: topUp.id, flagId: existing.id },
      "Late provider success already flagged — no duplicate created.",
    );
    return;
  }

  await prisma.transactionFlag.create({
    data: {
      userId: topUp.userId,
      type: "WALLET_MISMATCH",
      // No staff member raised this one; the provider callback did. The
      // self-clearance guard keys off flaggedByStaffId, so null is meaningful.
      flagActorKind: "SYSTEM",
      details: {
        source: "topup_late_success",
        topUpId: topUp.id,
        provider: topUp.provider,
        providerTransactionId,
        amountMinor: topUp.amountMinor,
        note: "Provider confirmed payment after this top-up was rejected. The client paid and the wallet was not credited.",
      },
      relatedEntityId: topUp.id,
    },
  });

  await recordAuditEvent({
    actorRole: "SYSTEM",
    eventType: "TOPUP_PAID_AFTER_REJECTION",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: {
      targetUserId: topUp.userId,
      amountMinor: topUp.amountMinor,
      providerTransactionId,
    },
  });

  await notifyStaffOfEvent({
    eventType: "topup-paid-after-rejection",
    message: `${topUp.provider} confirmed ETB ${(topUp.amountMinor / 100).toLocaleString()} for a top-up that was already rejected — reconcile by hand.`,
    metadata: { topUpId: topUp.id, targetUserId: topUp.userId },
  });

  logger.error(
    { topUpId: topUp.id, providerTransactionId },
    "Provider confirmed a payment for a rejected top-up — flagged for compliance.",
  );
}

/**
 * Handles the Telebirr webhook callback for a wallet top-up.
 * Atomically credits the wallet on success.
 */
export async function handleTopUpWebhook(params: {
  providerTransactionId: string;
  status: "SUCCESS" | "FAILED" | "PENDING";
  rawPayload: unknown;
}) {
  const topUp = await prisma.walletTopUp.findFirst({
    where: { providerTransactionId: params.providerTransactionId },
  });

  if (!topUp) {
    logger.warn(
      { providerTransactionId: params.providerTransactionId },
      "Top-up webhook received for unknown transaction â€” ignoring.",
    );
    return;
  }

  if (topUp.status !== "CHECKOUT_PENDING") {
    // A SUCCESS for a row that can no longer be credited is not noise: the
    // provider is telling us it took the client's money. Crediting here would
    // open a second money path around staff review, so the discrepancy is
    // recorded for compliance instead of vanishing into a log line. REJECTED is
    // the case that matters — a transient FAILED callback that the provider
    // retried as success, or a rejection that landed before confirmation.
    if (params.status === "SUCCESS" && topUp.status === "REJECTED") {
      await recordUncreditedProviderSuccess(topUp, params.providerTransactionId);
      return;
    }
    logger.info(
      { topUpId: topUp.id, status: topUp.status },
      "Top-up webhook for already-settled top-up â€” ignoring.",
    );
    return;
  }

  if (params.status === "PENDING") {
    logger.info({ topUpId: topUp.id }, "Top-up still pending â€” no action.");
    return;
  }

  if (params.status === "FAILED") {
    const rejected = await prisma.walletTopUp.updateMany({
      where: { id: topUp.id, status: "CHECKOUT_PENDING" },
      data: { status: "REJECTED", rejectionReason: "Payment failed at provider" },
    });
    if (rejected.count === 0) return;

    await recordAuditEvent({
      actorRole: "SYSTEM",
      eventType: "TOPUP_CHECKOUT_FAILED",
      entityType: "WalletTopUp",
      entityId: topUp.id,
      metadata: {
        targetUserId: topUp.userId,
        providerTransactionId: params.providerTransactionId,
      },
    });

    await notifyTopUpFailed({
      userId: topUp.userId,
      topUpId: topUp.id,
      message: `Your wallet top-up of ETB ${(topUp.amountMinor / 100).toFixed(2)} was not successful. Please try again.`,
    });

    return;
  }

  // A simulated transaction id is minted locally by the unconfigured-provider
  // path and is not evidence that money moved. Refuse it before any credit.
  // This is the single gate for every auto-credit path: the Telebirr webhook,
  // the CBE webhook, and the reconciliation sweep all reach this function.
  assertTopUpIsCreditable({ providerTransactionId: params.providerTransactionId });

  // SUCCESS â€” atomically claim the pending top-up and credit exactly once.
  // Duplicate callbacks can arrive concurrently; the status predicate makes
  // only one delivery the winner.
  const credited = await prisma.$transaction(async (tx) => {
    const claim = await tx.walletTopUp.updateMany({
      where: { id: topUp.id, status: "CHECKOUT_PENDING" },
      data: { status: "APPROVED", reviewedAt: new Date() },
    });
    if (claim.count === 0) return false;
    await tx.wallet.update({
      where: { id: topUp.walletId },
      data: { balanceMinor: { increment: topUp.amountMinor } },
    });
    // Without this journal the cash arrives into the settlement account with
    // no matching credit to the user's liability, so the settlement asset
    // balance only ever falls (payouts) and the DB CHECK that forbids a
    // negative asset aborts the first disbursement. auditLedgerIntegrity()
    // still reported "balanced" because it only compares total debits to
    // total credits â€” a whole missing flow is invisible to it.
    await recordWalletTopUpLedger(tx, {
      userId: topUp.userId,
      topUpId: topUp.id,
      amountMinor: topUp.amountMinor,
      provider: topUp.provider,
    });
    return true;
  });
  if (!credited) return;

  await recordAuditEvent({
    actorRole: "SYSTEM",
    eventType: "TOPUP_AUTO_APPROVED",
    entityType: "WalletTopUp",
    entityId: topUp.id,
    metadata: {
      targetUserId: topUp.userId,
      amountMinor: topUp.amountMinor,
      providerTransactionId: params.providerTransactionId,
    },
  });

  await notifyTopUpSettled({
    userId: topUp.userId,
    topUpId: topUp.id,
    message: `Your wallet has been credited with ETB ${(topUp.amountMinor / 100).toFixed(2)}. Funds are ready to use!`,
  });

  logger.info(
    { topUpId: topUp.id, amountMinor: topUp.amountMinor },
    "Telebirr checkout top-up auto-approved â€” wallet credited.",
  );
}
