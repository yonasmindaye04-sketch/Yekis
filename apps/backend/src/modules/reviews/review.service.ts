// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { track } from "../../lib/engagement/events.js";
import { sanitizeContactInfo } from "../../middleware/circumvention.middleware.js";
import { resolveUserDisplayName } from "../../lib/userDisplayName.js";
import { invalidateFeaturedCarouselCache } from "../featured/featured.service.js";

// === MAIN FUNCTIONS ===
export async function submitReview(
  authorId: string,
  contractId: string,
  rating: number,
  comment?: string,
) {
  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    include: {
      milestones: true,
      // A contract holds one review per party, so "has this author already
      // reviewed?" is a filter over the set, not a single nullable relation.
      reviews: { select: { authorId: true } },
    },
  });

  if (!contract) {
    throw new Error("NOT_FOUND: Contract not found");
  }

  if (contract.clientId !== authorId && contract.freelancerId !== authorId) {
    throw new Error("FORBIDDEN: User not part of this contract");
  }

  const hasReleasedOrAcceptedMilestone = contract.milestones.some(
    (m: any) => m.escrowState === "RELEASED",
  );

  if (!hasReleasedOrAcceptedMilestone) {
    throw new Error("BAD_REQUEST: Contract has no eligible milestones");
  }

  const alreadyReviewed = contract.reviews.some(
    (existing: any) => existing.authorId === authorId,
  );

  if (alreadyReviewed) {
    throw new Error("BAD_REQUEST: Review already submitted");
  }

  const targetUserId =
    authorId === contract.clientId ? contract.freelancerId : contract.clientId;
  const sanitizedComment = comment
    ? sanitizeContactInfo(comment).sanitized
    : undefined;

  const review = await prisma.review.create({
    data: {
      contractId,
      authorId,
      targetUserId,
      rating,
      comment: sanitizedComment,
      isEligible: true,
      isBlind: true,
    },
  });

  await recordAuditEvent({
    eventType: "REVIEW_SUBMITTED",
    entityType: "Review",
    entityId: review.id,
    userId: authorId,
    metadata: { contractId, reviewId: review.id },
  });

  // Both sides have now reviewed (this submission plus whatever the contract
  // already carried) — lift the blind and score both parties.
  const authors = new Set<string>([
    ...contract.reviews.map((existing: any) => existing.authorId),
    authorId,
  ]);
  const bothPartiesReviewed =
    authors.has(contract.clientId) && authors.has(contract.freelancerId);

  if (bothPartiesReviewed) {
    await prisma.review.updateMany({
      where: { contractId },
      data: { isBlind: false, revealedAt: new Date() },
    });

    await recalculateUserRating(contract.clientId);
    await recalculateUserRating(contract.freelancerId);
  }

  track({
    userId: authorId,
    // The side that wrote the review is the side the event belongs to.
    // Without it the event was stored under the account's own role, so a
    // dual-role account's review counted for both journeys.
    role: contract.clientId === authorId ? "CLIENT" : "FREELANCER",
    eventName: "review.submitted",
    metadata: { reviewId: review.id, contractId, rating },
  });

  return review;
}

export async function recalculateUserRating(userId: string) {
  const [contractReviews, gigReviews] = await Promise.all([
    prisma.review.findMany({
      where: { targetUserId: userId, isEligible: true, isBlind: false },
      select: { rating: true },
    }),
    prisma.gigReview.findMany({
      where: { targetUserId: userId, isBlind: false },
      select: { rating: true },
    }),
  ]);

  const allRatings = [...contractReviews, ...gigReviews];
  const v = allRatings.length;

  if (v === 0) {
    await prisma.user.update({
      where: { id: userId },
      data: {
        ratingAverage: 0,
        ratingCount: 0,
        ratingBayesianScore: 0,
      },
    });
    await invalidateFeaturedCarouselCache();
    return;
  }

  const totalScore = allRatings.reduce(
    (sum: number, r: { rating: number }) => sum + r.rating,
    0,
  );
  const R = totalScore / v;

  // Global metrics approximation
  const m = 3;
  const C = 3.0; // Global average

  const bayesianScore = (v / (v + m)) * R + (m / (v + m)) * C;

  await prisma.user.update({
    where: { id: userId },
    data: {
      ratingAverage: R,
      ratingCount: v,
      ratingBayesianScore: bayesianScore,
    },
  });

  await invalidateFeaturedCarouselCache();
}

export async function getReviewsForUser(
  targetUserId: string,
  page = 1,
  limit = 10,
) {
  const skip = (page - 1) * limit;

  const [contractReviews, gigReviews] = await Promise.all([
    prisma.review.findMany({
      where: { targetUserId, isEligible: true, isBlind: false },
      orderBy: { createdAt: "desc" },
      include: {
        author: {
          select: {
            firstName: true,
            lastName: true,
            displayName: true,
            kyc: { select: { fullName: true } },
          },
        },
        contract: {
          select: {
            id: true,
            job: { select: { title: true } },
          },
        },
      },
    }),
    prisma.gigReview.findMany({
      where: { targetUserId, isBlind: false },
      orderBy: { createdAt: "desc" },
      include: {
        author: {
          select: {
            firstName: true,
            lastName: true,
            displayName: true,
            kyc: { select: { fullName: true } },
          },
        },
        order: {
          select: {
            id: true,
            gig: { select: { title: true } },
          },
        },
      },
    }),
  ]);

  const formatAuthorName = (author?: {
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
    kyc?: { fullName?: string | null } | null;
  } | null) =>
    resolveUserDisplayName({
      displayName: author?.displayName,
      firstName: author?.firstName,
      lastName: author?.lastName,
      kycFullName: author?.kyc?.fullName,
    }) || "Anonymous";

  const combined = [
    ...contractReviews.map((r) => {
      const authorName = formatAuthorName(r.author);
      return {
        ...r,
        author: { displayName: authorName },
        authorName,
        source: "CONTRACT" as const,
        projectTitle: r.contract?.job?.title ?? null,
      };
    }),
    ...gigReviews.map((r) => {
      const authorName = formatAuthorName(r.author);
      return {
        ...r,
        author: { displayName: authorName },
        authorName,
        source: "GIG" as const,
        projectTitle: r.order?.gig?.title ?? null,
      };
    }),
  ].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return combined.slice(skip, skip + limit);
}

export async function respondToReview(
  targetUserId: string,
  reviewId: string,
  response: string,
) {
  const review = await prisma.review.findUnique({ where: { id: reviewId } });

  if (!review) throw new Error("NOT_FOUND: Review not found");
  if (review.targetUserId !== targetUserId)
    throw new Error("FORBIDDEN: Not your review");
  if (review.response) throw new Error("BAD_REQUEST: Already responded");

  const sanitizedResponse = sanitizeContactInfo(response).sanitized;

  return prisma.review.update({
    where: { id: reviewId },
    data: {
      response: sanitizedResponse,
      respondedAt: new Date(),
    },
  });
}

export async function disputeReview(
  userId: string,
  reviewId: string,
  reason: string,
) {
  const review = await prisma.review.findUnique({ where: { id: reviewId } });

  if (!review) throw new Error("NOT_FOUND: Review not found");
  if (review.targetUserId !== userId)
    throw new Error("FORBIDDEN: Not your review");

  return prisma.review.update({
    where: { id: reviewId },
    data: {
      isDisputed: true,
      disputeReason: reason,
    },
  });
}
