// === IMPORTS ===
import { Router } from "express";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import {
  getContract,
  getContractDocumentUrl,
  acceptContract,
  cancelDuringCoolingOff,
  ensureContractsForAcceptedProposals,
  ContractNotFoundError,
  NotContractPartyError,
  AlreadyAcceptedError,
  CoolingOffExpiredError,
  ContractWorkAlreadyStartedError,
  ContractDocumentUnavailableError,
} from "./contracts.service.js";
import { InsufficientBalanceError } from "../escrow/escrow.service.js";

export const contractsRouter = Router();

// === MAIN FUNCTIONS ===
function handleKnownErrors(
  err: unknown,
  res: import("express").Response,
): boolean {
  if (err instanceof NotContractPartyError) {
    res.status(403).json({ error: "FORBIDDEN", message: err.message });
    return true;
  }
  if (err instanceof ContractNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND" });
    return true;
  }
  if (err instanceof AlreadyAcceptedError) {
    res.status(409).json({ error: "CONFLICT", message: err.message });
    return true;
  }
  if (err instanceof CoolingOffExpiredError) {
    res
      .status(409)
      .json({ error: "COOLING_OFF_EXPIRED", message: err.message });
    return true;
  }
  if (err instanceof ContractWorkAlreadyStartedError) {
    res
      .status(409)
      .json({ error: "WORK_ALREADY_STARTED", message: err.message });
    return true;
  }
  if (err instanceof ContractDocumentUnavailableError) {
    // The contract exists and is signable; only the PDF bytes are missing.
    // 503 is honest about that: retrying the same request is the fix.
    res
      .status(503)
      .json({ error: "DOCUMENT_UNAVAILABLE", message: err.message });
    return true;
  }
  if (err instanceof InsufficientBalanceError) {
    // Contract was signed but auto-funding failed — the signature stands;
    // this message tells the client they need to top up to start the work.
    res
      .status(402)
      .json({ error: "INSUFFICIENT_WALLET_BALANCE", message: err.message });
    return true;
  }
  return false;
}

type ContractReviewRow = {
  id: string;
  authorId: string;
  rating: number;
  comment: string | null;
  isBlind: boolean;
  response: string | null;
  createdAt: Date;
};

/**
 * Blind contract reviews must not leak through the contract list. A member sees
 * their own review in full and the counterparty's only after the reveal — which
 * happens when both parties submit, or 14 days after the first review
 * (reviewReveal.worker.ts). Until then the other side is reported as pending.
 */
function reviewStateFor(viewerId: string, reviews: ContractReviewRow[]) {
  const mine = reviews.find((review) => review.authorId === viewerId) ?? null;
  const theirs = reviews.find((review) => review.authorId !== viewerId) ?? null;
  const counterpartyRevealed = Boolean(theirs && !theirs.isBlind);

  return {
    myReview: mine
      ? {
          id: mine.id,
          rating: mine.rating,
          comment: mine.comment,
          createdAt: mine.createdAt,
        }
      : null,
    counterpartyReview:
      theirs && counterpartyRevealed
        ? {
            id: theirs.id,
            rating: theirs.rating,
            comment: theirs.comment,
            response: theirs.response,
            createdAt: theirs.createdAt,
          }
        : null,
    counterpartyReviewPending: Boolean(theirs && theirs.isBlind),
  };
}

contractsRouter.get("/", requireAuth, async (req: AuthedRequest, res) => {
  // Repair first: an accepted proposal whose contract was never written is
  // invisible on this page — the list is Contract rows. Awaiting it means the
  // recovered agreement is in the response the member is looking at.
  await ensureContractsForAcceptedProposals({ userId: req.user!.id }).catch(
    (err) => {
      logger.error(
        { err },
        "Could not reconcile accepted proposals with contracts",
      );
    },
  );

  const contracts = await prisma.contract.findMany({
    where: { OR: [{ clientId: req.user!.id }, { freelancerId: req.user!.id }] },
    include: {
      job: { select: { id: true, title: true, status: true } },
      milestones: { orderBy: { dueDate: "asc" } },
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      freelancer: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      reviews: {
        select: {
          id: true,
          authorId: true,
          rating: true,
          comment: true,
          isBlind: true,
          response: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json(
    contracts.map(({ reviews, ...contract }) => ({
      ...contract,
      fullyExecuted:
        !!contract.clientAcceptedAt && !!contract.freelancerAcceptedAt,
      // Reviews unlock once money has actually moved: a released milestone is
      // the definition the review service enforces.
      reviewEligible: contract.milestones.some(
        (milestone) => milestone.escrowState === "RELEASED",
      ),
      ...reviewStateFor(req.user!.id, reviews),
    })),
  );
});

contractsRouter.get(
  "/:contractId",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const contract = await getContract(
        req.user!.id,
        req.params.contractId as string,
      );
      return res.json(contract);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to fetch contract");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

contractsRouter.get(
  "/:contractId/document",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      return res.json(
        await getContractDocumentUrl({
          userId: req.user!.id,
          contractId: req.params.contractId as string,
        }),
      );
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to create contract document URL");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

contractsRouter.post(
  "/:contractId/accept",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const result = await acceptContract(
        req.user!.id,
        req.params.contractId as string,
      );
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Contract acceptance failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// T2-E: Client exercises the statutory 7-day cooling-off cancellation right
// (ECA Proclamation No. 1205/2020). Only valid before any milestone funding.
contractsRouter.post(
  "/:contractId/cancel-cooling-off",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const result = await cancelDuringCoolingOff({
        userId: req.user!.id,
        contractId: req.params.contractId as string,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Cooling-off cancellation failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

