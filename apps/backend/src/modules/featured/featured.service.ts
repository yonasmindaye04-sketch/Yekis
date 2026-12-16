// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { resolveUserDisplayName } from "../../lib/userDisplayName.js";

const FEATURED_CAROUSEL_KEY = "featured:carousel";

const FEATURED_USER_INCLUDE = {
  primarySkill: true,
  skills: { include: { skill: true } },
  kyc: true,
  reviewsReceived: {
    where: {
      isEligible: true,
      isBlind: false,
      revealedAt: { not: null },
    },
    orderBy: { createdAt: "desc" as const },
    take: 5,
    include: {
      author: {
        select: {
          firstName: true,
          lastName: true,
          displayName: true,
          kyc: { select: { fullName: true } },
        },
      },
    },
  },
  gigReceived: {
    where: {
      isBlind: false,
      revealedAt: { not: null },
    },
    orderBy: { createdAt: "desc" as const },
    take: 5,
    include: {
      author: {
        select: {
          firstName: true,
          lastName: true,
          displayName: true,
          kyc: { select: { fullName: true } },
        },
      },
    },
  },
} as const;

export async function invalidateFeaturedCarouselCache(): Promise<void> {
  try {
    await redis.del(FEATURED_CAROUSEL_KEY);
  } catch (err) {
    logger.warn({ err }, "Failed to invalidate featured:carousel cache");
  }
}

// === MAIN FUNCTIONS ===
export async function getFeaturedTalent() {
  const cached = await redis.get(FEATURED_CAROUSEL_KEY);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {
      logger.error({ err: e }, "Failed to parse cached featured talent");
    }
  }

  return refreshFeaturedCarousel();
}

export async function refreshFeaturedCarousel() {
  try {
    const featuredUsers = new Map();
    const result: any[] = [];

    // 1. Staff-pinned (up to 3)
    const staffPinnedLogs = await prisma.featuredLog.findMany({
      where: { reason: "STAFF_PINNED" },
      orderBy: { featuredAt: "desc" },
      take: 10,
      include: {
        user: {
          include: FEATURED_USER_INCLUDE,
        },
      },
    });

    for (const log of staffPinnedLogs) {
      if (result.length >= 3) break;
      const user = log.user;
      if (!user || featuredUsers.has(user.id)) continue;
      if (user.role === "CLIENT" || user.isSuspended) continue;

      featuredUsers.set(user.id, true);
      result.push(buildFeaturedCard(user, "STAFF_PINNED"));
    }

    // 2. Top-rated (up to 4)
    const topRated = await prisma.user.findMany({
      where: {
        ratingBayesianScore: { gt: 0 },
        role: { in: ["FREELANCER", "BOTH"] },
        profileVisibility: "PUBLIC",
        isSuspended: false,
        kyc: {
          status: "VERIFIED",
        },
      },
      orderBy: { ratingBayesianScore: "desc" },
      take: 10,
      include: FEATURED_USER_INCLUDE,
    });

    let topRatedCount = 0;
    for (const user of topRated) {
      if (topRatedCount >= 4) break;
      if (featuredUsers.has(user.id)) continue;

      featuredUsers.set(user.id, true);
      result.push(buildFeaturedCard(user, "TOP_RATED"));
      topRatedCount++;
    }

    // 3. Recently verified (up to 3)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const recentlyVerified = await prisma.user.findMany({
      where: {
        role: { in: ["FREELANCER", "BOTH"] },
        profileVisibility: "PUBLIC",
        isSuspended: false,
        kyc: {
          status: "VERIFIED",
          lastVerifiedAt: { gte: thirtyDaysAgo },
        },
      },
      orderBy: {
        kyc: {
          lastVerifiedAt: "desc",
        },
      },
      take: 10,
      include: FEATURED_USER_INCLUDE,
    });

    let verifiedCount = 0;
    for (const user of recentlyVerified) {
      if (verifiedCount >= 3) break;
      if (featuredUsers.has(user.id)) continue;

      featuredUsers.set(user.id, true);
      result.push(buildFeaturedCard(user, "RECENTLY_VERIFIED"));
      verifiedCount++;
    }

    // 4. Category balancing (up to 2)
    const existingCategoryIds = result
      .map((u) => u.primarySkill?.id)
      .filter(Boolean);
    const categoryBalancing = await prisma.user.findMany({
      where: {
        role: { in: ["FREELANCER", "BOTH"] },
        profileVisibility: "PUBLIC",
        isSuspended: false,
        kyc: {
          status: "VERIFIED",
        },
        primarySkillId: { notIn: existingCategoryIds },
      },
      orderBy: { ratingBayesianScore: "desc" },
      take: 5,
      include: FEATURED_USER_INCLUDE,
    });

    let categoryCount = 0;
    for (const user of categoryBalancing) {
      if (categoryCount >= 2) break;
      if (featuredUsers.has(user.id)) continue;

      featuredUsers.set(user.id, true);
      result.push(buildFeaturedCard(user, "CATEGORY_BALANCING"));
      categoryCount++;
    }

    // Rank non-pinned cards by proven track record (completed jobs desc, rating desc)
    result.sort((a, b) => {
      const aPinned = a.reason === "STAFF_PINNED" ? 1 : 0;
      const bPinned = b.reason === "STAFF_PINNED" ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const jobsDiff = (b.totalJobsCompleted ?? 0) - (a.totalJobsCompleted ?? 0);
      if (jobsDiff !== 0) return jobsDiff;
      return (b.ratingAverage ?? 0) - (a.ratingAverage ?? 0);
    });

    // Update lastFeaturedAt and create FeaturedLog for newly featured
    const userIds = result.map((r) => r.id);

    if (userIds.length > 0) {
      await prisma.$transaction([
        prisma.user.updateMany({
          where: { id: { in: userIds } },
          data: { lastFeaturedAt: new Date() },
        }),
        prisma.featuredLog.createMany({
          data: result.map((r) => ({
            userId: r.id,
            reason: r.reason as any,
            category: (r.primarySkill?.category || "OTHER") as any,
            featuredAt: new Date(),
          })),
        }),
      ]);
    }

    await redis.set(FEATURED_CAROUSEL_KEY, JSON.stringify(result), "EX", 3600);
    logger.info(`Refreshed featured carousel with ${result.length} users`);

    return result;
  } catch (error) {
    logger.error({ err: error }, "Error refreshing featured carousel");
    throw new Error("Failed to refresh featured carousel");
  }
}

export class FeaturedTargetNotFoundError extends Error {}

export async function pinUser(
  staffId: string,
  userIdentifier: string,
  category: string,
  notes?: string,
) {
  const trimmed = userIdentifier.trim();
  const target = await prisma.user.findFirst({
    where: { OR: [{ id: trimmed }, { ucid: trimmed }] },
    select: { id: true },
  });
  if (!target) {
    throw new FeaturedTargetNotFoundError("User not found for id or UCID");
  }

  try {
    await prisma.featuredLog.create({
      data: {
        userId: target.id,
        reason: "STAFF_PINNED",
        pinnedByStaffId: staffId,
        category: category as any,
        notes,
      },
    });

    await invalidateFeaturedCarouselCache();

    await recordAuditEvent({
      eventType: "PIN_FEATURED_USER",
      entityType: "User",
      entityId: target.id,
      userId: staffId,
      metadata: { category, notes },
    });

    return { success: true };
  } catch (error) {
    logger.error({ err: error }, "Error pinning user");
    throw new Error("Failed to pin user");
  }
}

export async function getSavedTalentIdsForUser(userId: string): Promise<string[]> {
  const rows = await prisma.savedTalent.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { talentId: true },
  });
  return rows.map((r) => r.talentId);
}

export async function saveTalentsForUser(
  userId: string,
  candidateIds: string[],
): Promise<string[]> {
  const uniqueIds = Array.from(
    new Set(candidateIds.map((id) => id.trim()).filter((id) => id && id !== userId)),
  );
  if (uniqueIds.length > 0) {
    const validTargets = await prisma.user.findMany({
      where: {
        id: { in: uniqueIds },
        isSuspended: false,
      },
      select: { id: true },
    });
    if (validTargets.length > 0) {
      await prisma.savedTalent.createMany({
        data: validTargets.map((t) => ({
          userId,
          talentId: t.id,
        })),
        skipDuplicates: true,
      });
    }
  }
  return getSavedTalentIdsForUser(userId);
}

export async function removeSavedTalentForUser(
  userId: string,
  talentId: string,
): Promise<string[]> {
  await prisma.savedTalent.deleteMany({
    where: { userId, talentId },
  });
  return getSavedTalentIdsForUser(userId);
}

// === HELPERS ===
function buildFeaturedCard(user: any, reason: string) {
  const resolvedDisplayName =
    resolveUserDisplayName({
      displayName: user.displayName,
      firstName: user.firstName,
      lastName: user.lastName,
      kycFullName: user.kyc?.fullName,
    }) ||
    (user.email ? user.email.split("@")[0] : null) ||
    "Verified Freelancer";

  const skillNames: string[] = Array.isArray(user.skills)
    ? user.skills
        .map((s: any) => s.skill?.nameEn || s.skill?.nameAm || s.skill?.id)
        .filter(Boolean)
    : [];

  const combinedReviews = [
    ...(Array.isArray(user.reviewsReceived) ? user.reviewsReceived : []),
    ...(Array.isArray(user.gigReceived) ? user.gigReceived : []),
  ]
    .sort(
      (a: any, b: any) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    .slice(0, 5)
    .map((r: any) => ({
      id: r.id,
      name:
        resolveUserDisplayName({
          displayName: r.author?.displayName,
          firstName: r.author?.firstName,
          lastName: r.author?.lastName,
          kycFullName: r.author?.kyc?.fullName,
        }) || "Anonymous",
      stars: r.rating,
      date:
        r.createdAt instanceof Date
          ? r.createdAt.toISOString()
          : String(r.createdAt),
      text: r.comment || "",
    }));

  const ratingCount = typeof user.ratingCount === "number" ? user.ratingCount : 0;

  return {
    id: user.id,
    ucid: user.ucid,
    displayName: resolvedDisplayName,
    avatarUrl: user.avatarUrl,
    bio: user.bio || null,
    skills: skillNames,
    primarySkill: user.primarySkill
      ? {
          id: user.primarySkill.id,
          nameEn: user.primarySkill.nameEn,
          nameAm: user.primarySkill.nameAm,
          category: user.primarySkill.category,
        }
      : null,
    ratingAverage: ratingCount > 0 ? user.ratingAverage : null,
    ratingCount,
    totalJobsCompleted: user.totalJobsCompleted ?? 0,
    reviews: combinedReviews,
    kycBadge: user.kyc?.status === "VERIFIED" ? "shield" : null,
    kycTier:
      user.kyc?.tier === "TIER_3"
        ? 3
        : user.kyc?.tier === "TIER_2"
          ? 2
          : 1,
    isAvailableForWork: user.isAvailableForWork,
    reason,
  };
}
