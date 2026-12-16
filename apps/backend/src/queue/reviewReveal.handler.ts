// === IMPORTS ===
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { recalculateUserRating } from "../modules/reviews/review.service.js";
import { recalculateGigRating } from "../modules/gigs/gig.service.js";

/**
 * The review-reveal sweep body, extracted from `reviewReveal.worker.ts` so
 * tests can invoke the 14-day reveal path without instantiating a live Redis
 * worker consumer.
 */
export async function handleReviewRevealSweep() {
  const fourteenDaysAgo = new Date();
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const now = new Date();

  // 1. Contract reviews older than 14 days still marked blind
  const reviewsToReveal = await prisma.review.findMany({
    where: {
      isBlind: true,
      createdAt: { lt: fourteenDaysAgo },
      revealedAt: null,
    },
    select: { id: true, contractId: true, targetUserId: true },
  });

  const targetUserIds = new Set<string>();

  if (reviewsToReveal.length > 0) {
    const reviewIds = reviewsToReveal.map((r) => r.id);
    // A contract carries one review per party. When the window closes, the
    // pair is revealed together — leaving the counterparty's row blind would
    // show a one-sided conversation on the contract card.
    const contractIds = [
      ...new Set(reviewsToReveal.map((r) => r.contractId)),
    ];

    await prisma.review.updateMany({
      where: {
        OR: [
          { id: { in: reviewIds } },
          { contractId: { in: contractIds }, isBlind: true },
        ],
      },
      data: {
        isBlind: false,
        revealedAt: now,
      },
    });

    const revealedPairs = await prisma.review.findMany({
      where: { contractId: { in: contractIds } },
      select: { targetUserId: true },
    });
    for (const r of revealedPairs) {
      targetUserIds.add(r.targetUserId);
    }
  }

  // 2. Any legacy blind gig reviews older than 14 days
  const gigReviewsToReveal = await prisma.gigReview.findMany({
    where: {
      isBlind: true,
      createdAt: { lt: fourteenDaysAgo },
      revealedAt: null,
    },
    select: {
      id: true,
      targetUserId: true,
      order: { select: { gigId: true } },
    },
  });

  if (gigReviewsToReveal.length > 0) {
    const gigReviewIds = gigReviewsToReveal.map((r) => r.id);
    await prisma.gigReview.updateMany({
      where: { id: { in: gigReviewIds } },
      data: { isBlind: false, revealedAt: now },
    });

    const gigIds = [
      ...new Set(gigReviewsToReveal.map((r) => r.order.gigId)),
    ];
    for (const gigId of gigIds) {
      await recalculateGigRating(gigId);
    }
    for (const r of gigReviewsToReveal) {
      targetUserIds.add(r.targetUserId);
    }
  }

  if (targetUserIds.size === 0) {
    logger.info("reviewRevealWorker: No reviews to reveal.");
    return { contractReviews: 0, gigReviews: 0, usersUpdated: 0 };
  }

  for (const userId of targetUserIds) {
    await recalculateUserRating(userId);
  }

  logger.info(
    `reviewRevealWorker: Revealed ${reviewsToReveal.length} contract reviews and ${gigReviewsToReveal.length} gig reviews; updated ratings for ${targetUserIds.size} users.`,
  );

  return {
    contractReviews: reviewsToReveal.length,
    gigReviews: gigReviewsToReveal.length,
    usersUpdated: targetUserIds.size,
  };
}
