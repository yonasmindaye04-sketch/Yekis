// === IMPORTS ===
import { Router } from "express";
import { env, isDevCodeDisclosureAllowed } from "../../config/env.js";
import { FundEscrowInput, PaymentProvider, WithdrawInput } from "../../schemas";
import { z } from "zod";
import { requireAuth, requireFreshAuth, type AuthedRequest } from "../../middleware/auth.js";
import { requireKycVerified } from "../../middleware/hardBlock.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import {
  fundMilestone,
  fundMilestoneFromWallet,
  submitMilestone,
  acceptMilestone,
  withdrawFromWallet,
  getUserTransactionMovements,
  listMilestonesForUser,
  MilestoneNotFoundError,
  NotContractPartyError,
  InvalidEscrowStateError,
  ContractNotFullyExecutedError,
  InsufficientBalanceError,
  ActiveContractWithdrawalBlockedError,
  WithdrawalComplianceHoldError,
  EscrowAdminHoldError,
  PhoneNotVerifiedError,
  PayoutRailUnavailableError,
  PayoutRailRejectedError,
} from "./escrow.service.js";
import { getEscrowFeeConfig } from "./fees.js";
import { resolveMoneyStampsForUser } from "../finance/moneyMovements.js";
import { formatReceiptNumber } from "../finance/receiptNumber.js";
import { WithdrawalHeldForReviewError } from "../tms/tms.service.js";
import {
  requestWithdrawalOtp,
  WithdrawalOtpInvalidError,
  WithdrawalOtpRequiredError,
  WithdrawalPhoneMissingError,
} from "./withdrawalOtp.service.js";
import {
  PhoneCodeRateLimitedError,
  PhoneCodeDeliveryFailedError,
} from "../auth/phone-verification.service.js";

export const escrowRouter = Router();

// Canonical wallet read used by the Mini App and browser wallet. The previous
// frontend call had no matching route, so its error path silently displayed
// the initial zero value instead of the account balance.
escrowRouter.get("/wallet", requireAuth, async (req: AuthedRequest, res) => {
  const wallet = await prisma.wallet.findUnique({
    where: { userId: req.user!.id },
    select: { balanceMinor: true },
  });
  if (!wallet) return res.status(404).json({ error: "WALLET_NOT_FOUND" });

  const [pendingTopUps, pendingPayouts] = await Promise.all([
    prisma.walletTopUp.aggregate({
      where: {
        userId: req.user!.id,
        status: { in: ["PENDING", "CHECKOUT_PENDING"] },
      },
      _sum: { amountMinor: true },
    }),
    prisma.payoutTransaction.aggregate({
      where: {
        userId: req.user!.id,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      _sum: { amountMinor: true },
    }),
  ]);

  const pendingMinor =
    (pendingTopUps._sum.amountMinor ?? 0) +
    (pendingPayouts._sum.amountMinor ?? 0);
  return res.json({
    balanceMinor: wallet.balanceMinor,
    pendingMinor,
    availableMinor: Math.max(0, wallet.balanceMinor - (pendingPayouts._sum.amountMinor ?? 0)),
  });
});

// === MAIN FUNCTIONS ===
function handleKnownErrors(
  err: unknown,
  res: import("express").Response,
): boolean {
  if (err instanceof NotContractPartyError) {
    res.status(403).json({ error: "FORBIDDEN", message: err.message });
    return true;
  }
  if (err instanceof MilestoneNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND" });
    return true;
  }
  if (
    err instanceof InvalidEscrowStateError ||
    err instanceof ContractNotFullyExecutedError
  ) {
    res.status(409).json({ error: "INVALID_STATE", message: err.message });
    return true;
  }
  if (err instanceof InsufficientBalanceError) {
    res
      .status(422)
      .json({ error: "INSUFFICIENT_BALANCE", message: err.message });
    return true;
  }
  if (err instanceof ActiveContractWithdrawalBlockedError) {
    res.status(409).json({
      error: "ACTIVE_CONTRACT_BLOCKS_WITHDRAWAL",
      message: err.message,
    });
    return true;
  }
  if (err instanceof WithdrawalComplianceHoldError) {
    res.status(409).json({
      error: "ACCOUNT_COMPLIANCE_HOLD",
      message: err.message,
    });
    return true;
  }
  if (err instanceof EscrowAdminHoldError) {
    res.status(423).json({ error: "ESCROW_ADMIN_HOLD", message: err.message });
    return true;
  }
  if (err instanceof PhoneNotVerifiedError) {
    // 403, not 422: nothing about the request is malformed, the account is
    // simply not yet allowed to move money to a destination it has not proven.
    res.status(403).json({
      error: "PHONE_NOT_VERIFIED",
      message: err.message,
      // Where the client sends the user to fix it.
      verifyAt: "/api/v1/auth/phone/code",
    });
    return true;
  }
  if (err instanceof WithdrawalHeldForReviewError) {
    res.status(202).json({ error: "HELD_FOR_REVIEW", message: err.message });
    return true;
  }
  if (err instanceof PayoutRailUnavailableError) {
    res.status(503).json({
      error: "PAYOUT_RAIL_UNAVAILABLE",
      message: err.message,
    });
    return true;
  }
  if (err instanceof PayoutRailRejectedError) {
    res.status(502).json({
      error: "PAYOUT_RAIL_REJECTED",
      message: err.message,
    });
    return true;
  }
  return false;
}

// The milestone routes below were removed in Phase 0 ("baseline repair") while
// the frontend calls for them were left in place, which left the escrow
// lifecycle unreachable over HTTP: a contract could be signed, but no money
// could enter escrow, no delivery could be submitted and no payment could be
// released. acceptContract only records signatures and then tells the client
// escrow funding "is now available" -- to an endpoint that did not exist.
//
// The service functions were left imported and unused, so they are re-exposed
// here rather than rewritten. Auth is still delegated entirely to the service:
// every one of them re-reads the milestone and checks the caller's party
// position before touching money, and these handlers never make an
// authorisation decision of their own.

// Client funds a milestone with a payment provider (Telebirr / CBE / M-Pesa).
//
// The service function existed but the route did not: the frontend client
// calls POST /api/v1/escrow/fund and got a 404, so the only way money could
// enter escrow was the wallet path. Funding through a provider is what a
// client without wallet balance uses, so without this route that flow was
// unreachable over HTTP.
//
// Auth is delegated to the service: it re-reads the milestone and checks the
// caller's party position before initiating a payment.
escrowRouter.post(
  "/fund",
  requireAuth,
  requireFreshAuth(300),
  async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        milestoneId: z.string().min(1),
        contractId: z.string().min(1).optional(),
        provider: z.enum(["TELEBIRR", "CBE_BIRR", "M_PESA"]),
      })
      .safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await fundMilestone({
        clientId: req.user!.id,
        milestoneId: parsed.data.milestoneId,
        provider: parsed.data.provider,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to fund milestone via provider");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Client funds a milestone. Requires at least Tier 1 (already required to
// have a contract at all) â€” funding itself doesn't need Tier 2, only
// withdrawal does.
escrowRouter.post(
  "/fund-from-wallet",
  requireAuth,
  requireFreshAuth(300),
  async (req: AuthedRequest, res) => {
    const parsed = z
      .object({ milestoneId: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const milestone = await fundMilestoneFromWallet({
        clientId: req.user!.id,
        milestoneId: parsed.data.milestoneId,
      });
      return res.json(milestone);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to fund milestone from wallet");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Freelancer submits the delivery for a funded milestone.
escrowRouter.post(
  "/milestones/:milestoneId/submit",
  requireAuth,
  requireFreshAuth(300),
  async (req: AuthedRequest, res) => {
    try {
      const milestone = await submitMilestone({
        freelancerId: req.user!.id,
        milestoneId: String(req.params.milestoneId),
      });
      return res.json(milestone);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to submit milestone delivery");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Client accepts the delivery, which releases the funds to the freelancer.
escrowRouter.post(
  "/milestones/:milestoneId/accept",
  requireAuth,
  requireFreshAuth(300),
  async (req: AuthedRequest, res) => {
    try {
      const milestone = await acceptMilestone({
        clientId: req.user!.id,
        milestoneId: String(req.params.milestoneId),
      });
      return res.json(milestone);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to accept milestone delivery");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

escrowRouter.get(
  "/fee-config",
  requireAuth,
  (_req: AuthedRequest, res) => {
    return res.json(getEscrowFeeConfig());
  },
);

// Milestones belonging to the caller, across every contract they are party to.
//
// The response carries the counterparty, the contract title and the payment
// rail alongside the milestone itself. The workspace ledger used to invent
// those three on the client, which is how a fresh account found an empty
// account showing someone else's counterparty names and settlement history.
escrowRouter.get(
  "/milestones",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const milestones = await listMilestonesForUser(req.user!.id);
      return res.json(milestones);
    } catch (err) {
      logger.error({ err }, "Failed to list milestones");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// The caller's own payout history.
//
// PayoutTransaction rows have always existed and are written on every
// withdrawal, but there was no route that returned them to the user -- only the
// staff console could see them. A freelancer who asked "did my money arrive?"
// had no way to find out short of asking support, and the data they need for a
// tax record was invisible.
//
// Strictly scoped to req.user.id: this is not the admin listing, which is a
// separate route behind payouts.view.
escrowRouter.get(
  "/payouts",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const page = Math.max(1, parseInt(String(req.query.page)) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit)) || 20));

    const [total, items] = await Promise.all([
      prisma.payoutTransaction.count({ where: { userId: req.user!.id } }),
      prisma.payoutTransaction.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          amountMinor: true,
          feeMinor: true,
          netAmountMinor: true,
          provider: true,
          status: true,
          payoutAccountIdentifier: true,
          errorMessage: true,
          createdAt: true,
          settledAt: true,
        },
      }),
    ]);

    return res.json({
      items,
      total,
      page,
      pageSize: limit,
    });
  },
);

// User transaction movements and ledger statement feed
escrowRouter.get(
  "/wallet/transactions",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const movements = await getUserTransactionMovements(req.user!.id);
      return res.json({ movements, total: movements.length });
    } catch (err) {
      logger.error({ err }, "Failed to fetch user transaction movements");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

/**
 * The receipt for one money movement, as the wallet lists it.
 *
 * `movementId` is the id `GET /wallet/transactions` already returns
 * (`ledger-<entryId>`, `topup-<id>` or `payout-<id>`), so a member never has
 * to know which ledger table their movement lives in.
 *
 * The receipt number is derived, not stored (`finance/receiptNumber.ts`), so
 * this route and the receipt email describe the same movement with the same
 * identifier. Ownership is checked twice: the membership below decides which
 * movements exist for this member, and a milestone stamp is only issued to the
 * party whose wallet actually moved.
 */
escrowRouter.get(
  "/wallet/receipt",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const movementId =
      typeof req.query.movementId === "string" ? req.query.movementId : "";
    if (!movementId) {
      return res.status(400).json({ error: "VALIDATION_ERROR", field: "movementId" });
    }
    try {
      const stamps = await resolveMoneyStampsForUser({
        userId: req.user!.id,
        walletMovementId: movementId,
      });
      const stamp = stamps[0];
      if (!stamp) return res.status(404).json({ error: "RECEIPT_NOT_FOUND" });

      // The list already knows this movement; reuse it so the receipt's title,
      // category and direction are worded exactly as the row the member found.
      const movements = await getUserTransactionMovements(req.user!.id);
      const listed = movements.find((m) => m.id === movementId);

      // A milestone has two sides: the client funded it, the freelancer was
      // paid by it. The side this member's wallet was on decides the wording.
      const isFunding = stamp.reference.startsWith("escrow-fund-");
      const category = listed?.category ??
        (stamp.subject === "WalletTopUp"
          ? "TOP_UP"
          : stamp.subject === "PayoutTransaction"
            ? "PAYOUT"
            : isFunding
              ? "ESCROW_LOCK"
              : "MILESTONE_RELEASE");

      return res.json({
        receiptNumber: formatReceiptNumber({
          category,
          issuedAt: stamp.recordedAt,
          reference: stamp.reference,
        }),
        movementId,
        title:
          listed?.title ??
          (stamp.subject === "WalletTopUp"
            ? "Wallet top-up"
            : stamp.subject === "PayoutTransaction"
              ? "Withdrawal payout"
              : isFunding
                ? "Escrow funding"
                : "Milestone release"),
        description: listed?.description ?? "",
        category,
        direction: listed?.direction ?? (isFunding ? "OUT" : "IN"),
        status: listed?.status ?? "COMPLETED",
        statusLabel: stamp.statusLabel,
        issuedAtIso: stamp.recordedAt.toISOString(),
        amountMinor: stamp.amountMinor,
        feeMinor: stamp.feeMinor ?? 0,
        netAmountMinor: stamp.netMinor ?? stamp.amountMinor,
        currency: "ETB",
        paymentRail: stamp.rail ?? null,
        providerReference: stamp.providerReference ?? null,
        contractId: stamp.contractId ?? null,
        contractTitle: stamp.contractTitle ?? null,
        milestoneTitle: stamp.milestoneTitle ?? null,
        counterpartyName: stamp.counterpartyName ?? null,
        counterpartyRole: stamp.counterpartyRole ?? null,
        /** The member's own uploaded proof, reopenable through the top-up route. */
        receiptTopUpId: stamp.receiptTopUpId ?? null,
      });
    } catch (err) {
      logger.error({ err, movementId }, "Failed to build a wallet receipt");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

escrowRouter.get(
  "/transactions",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const movements = await getUserTransactionMovements(req.user!.id);
      return res.json({ movements, total: movements.length });
    } catch (err) {
      logger.error({ err }, "Failed to fetch user transaction movements");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

escrowRouter.post(
    "/wallet/withdraw",
    requireAuth,
    requireFreshAuth(300),
    requireKycVerified(env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1"),
    async (req: AuthedRequest, res) => {
    const parsed = WithdrawInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      // The SMS approval is verified inside the service, immediately before
      // the wallet is debited. Doing it there rather than here means a user
      // whose contract or balance blocks the withdrawal is told that without
      // first being sent an SMS for a payout that was never going to happen,
      // and it means no other path to the money can skip the check.
      const result = await withdrawFromWallet({
        userId: req.user!.id,
        amountMinor: parsed.data.amountMinor,
        provider: parsed.data.provider,
        payoutAccountIdentifier: parsed.data.payoutAccountIdentifier,
        otpCode: parsed.data.otpCode,
      });
      return res.json(result);
    } catch (err) {
      if (err instanceof WithdrawalOtpInvalidError) {
        return res.status(400).json({
          error: "WITHDRAWAL_CODE_INVALID",
          message: err.message,
        });
      }
      if (err instanceof WithdrawalOtpRequiredError) {
        return res.status(403).json({
          error: "WITHDRAWAL_CODE_REQUIRED",
          message: err.message,
        });
      }
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Withdrawal failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

/**
 * Requests the SMS code that approves a payout.
 *
 * Separate from the withdrawal itself so the client can send the code and
 * let the user read it before they confirm the amount and destination — the
 * point of a second factor is that it is checked against something the user
 * is looking at, not pre-emptively collected.
 */
escrowRouter.post(
  "/wallet/withdraw/otp",
  requireAuth,
  requireKycVerified(env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1"),
  async (req: AuthedRequest, res) => {
    try {
      const challenge = await requestWithdrawalOtp(req.user!.id);
      return res.json({
        expiresAt: challenge.expiresAt,
        retryAfterSec: challenge.retryAfterSec,
        // Never on a reachable host. The local dev client cannot read an SMS,
        // and a development build that refuses to work is a development build
        // nobody tests - but that affordance must not exist on the public
        // staging deployment, where this code approves a payout. See
        // `isDevCodeDisclosureAllowed` in config/env.ts.
        ...(challenge.devCode && isDevCodeDisclosureAllowed()
          ? { devCode: challenge.devCode }
          : {}),
      });
    } catch (err) {
      if (err instanceof WithdrawalPhoneMissingError) {
        return res.status(409).json({
          error: "PHONE_NOT_VERIFIED",
          message: err.message,
        });
      }
      // The SMS provider is unavailable or the number is being spammed. Both
      // are the caller's problem to retry, not an internal fault — answering
      // 500 here tells the user the platform broke when the SMS gateway did.
      if (err instanceof PhoneCodeRateLimitedError) {
        return res.status(429).json({ error: "RATE_LIMITED", message: err.message });
      }
      if (err instanceof PhoneCodeDeliveryFailedError) {
        return res.status(503).json({ error: "SMS_UNAVAILABLE", message: err.message });
      }
      if (err instanceof WithdrawalOtpRequiredError) {
        return res.status(400).json({ error: "INVALID_REQUEST", message: err.message });
      }
      logger.error({ err }, "Failed to issue withdrawal approval code");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);
