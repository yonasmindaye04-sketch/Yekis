/**
 * Backfills User.totalJobsCompleted, User.totalJobsPosted, User.ratingAverage,
 * User.ratingCount, User.ratingBayesianScore, Gig.ratingAverage, Gig.ratingCount,
 * and Contract.status = "COMPLETED" for historical records, then invalidates the
 * Featured Talent Redis cache.
 *
 * Defaults to a dry-run report. Pass `--apply` to persist updates, and
 * `--allow-remote` if intentionally targeting a non-local database.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { parseDatabaseTarget } from "./_dbGuard.js";
import { recalculateUserStats } from "../src/modules/profiles/profile.service.js";
import { recalculateUserRating } from "../src/modules/reviews/review.service.js";
import { recalculateGigRating } from "../src/modules/gigs/gig.service.js";
import { invalidateFeaturedCarouselCache } from "../src/modules/featured/featured.service.js";

const TERMINAL_ESCROW_STATES = new Set([
  "RELEASED",
  "REFUNDED",
  "PARTIAL_REFUND",
]);

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has("--apply");
  const allowRemote = args.has("--allow-remote");

  const target = parseDatabaseTarget(process.env.DATABASE_URL);
  if (!target.isLocalHost && !allowRemote) {
    throw new Error(
      `Refusing to run against non-local host "${target.host}" without --allow-remote.`,
    );
  }

  console.log(
    `[backfill] target=${target.host}/${target.databaseName} mode=${apply ? "APPLY" : "DRY-RUN"}`,
  );

  // 1. Contracts whose milestones are all terminal but status is not COMPLETED
  const activeContracts = await prisma.contract.findMany({
    where: { status: { not: "COMPLETED" } },
    include: { milestones: { select: { escrowState: true } } },
  });
  const contractsToComplete = activeContracts.filter(
    (c) =>
      c.milestones.length > 0 &&
      c.milestones.every((m) => TERMINAL_ESCROW_STATES.has(m.escrowState)),
  );

  // 2. Blind one-sided GigReviews
  const blindGigReviews = await prisma.gigReview.findMany({
    where: { isBlind: true },
    select: { id: true, targetUserId: true, order: { select: { gigId: true } } },
  });

  // 3. Users needing stats/rating sync
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { contractsAsFreelancer: { some: {} } },
        { contractsAsClient: { some: {} } },
        { jobsPosted: { some: {} } },
        { gigsOwned: { some: {} } },
        { reviewsReceived: { some: {} } },
        { gigReceived: { some: {} } },
      ],
    },
    select: { id: true, email: true, totalJobsCompleted: true, ratingCount: true },
  });

  console.log(
    `[backfill] contractsToComplete=${contractsToComplete.length} blindGigReviews=${blindGigReviews.length} candidateUsers=${users.length}`,
  );

  if (!apply) {
    console.log("[backfill] Dry-run complete. Re-run with --apply to write changes.");
    return;
  }

  if (contractsToComplete.length > 0) {
    await prisma.contract.updateMany({
      where: { id: { in: contractsToComplete.map((c) => c.id) } },
      data: { status: "COMPLETED" },
    });
  }

  if (blindGigReviews.length > 0) {
    await prisma.gigReview.updateMany({
      where: { id: { in: blindGigReviews.map((r) => r.id) } },
      data: { isBlind: false, revealedAt: new Date() },
    });
    const gigIds = [...new Set(blindGigReviews.map((r) => r.order.gigId))];
    for (const gigId of gigIds) {
      await recalculateGigRating(gigId);
    }
  }

  for (const user of users) {
    await recalculateUserStats(user.id);
    await recalculateUserRating(user.id);
  }

  await invalidateFeaturedCarouselCache();
  console.log("[backfill] Applied all updates and invalidated featured:carousel.");
}

main()
  .catch((err) => {
    console.error("[backfill] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
