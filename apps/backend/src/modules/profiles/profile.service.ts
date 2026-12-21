// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { sanitizeContactInfo } from "../../middleware/circumvention.middleware.js";
import { UpdateProfileInput } from "./profile.validation.js";
import {
  buildFullName,
  resolveUserDisplayName,
} from "../../lib/userDisplayName.js";
import * as avatarService from "./avatar.service.js";
import * as studioService from "./studio.service.js";
import { sendToUser } from "../../lib/socket.js";
import { track } from "../../lib/engagement/events.js";
import { invalidateFeaturedCarouselCache } from "../featured/featured.service.js";

// === MAIN FUNCTIONS ===

export async function getPublicProfile(
  targetUserId: string,
  viewerId?: string,
) {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    include: {
      skills: {
        include: { skill: true },
      },
      portfolioItems: {
        where: { isActive: true },
      },
      kyc: true,
      reviewsReceived: {
        where: {
          isEligible: true,
          isBlind: false,
          revealedAt: { not: null },
        },
      },
      gigReceived: {
        where: {
          isBlind: false,
          revealedAt: { not: null },
        },
      },
    },
  });

  if (!user) {
    const err = new Error("User not found");
    (err as any).statusCode = 404;
    throw err;
  }

  const isOwnProfile = viewerId === targetUserId;
  let viewerIsStaff = false;

  if (viewerId && !isOwnProfile) {
    const viewer = await prisma.user.findUnique({
      where: { id: viewerId },
      select: { staffRole: true },
    });
    viewerIsStaff = !!viewer?.staffRole;
  }

  // Privacy rules
  if (user.profileVisibility === "PRIVATE" && !isOwnProfile && !viewerIsStaff) {
    const err = new Error("Profile is private");
    (err as any).statusCode = 403;
    throw err;
  }

  if (
    user.profileVisibility === "PROPOSERS" &&
    !isOwnProfile &&
    !viewerIsStaff &&
    viewerId
  ) {
    const hasContractOrProposal = await prisma.contract.findFirst({
      where: {
        OR: [
          { clientId: viewerId, freelancerId: targetUserId },
          { clientId: targetUserId, freelancerId: viewerId },
        ],
      },
    });

    if (!hasContractOrProposal) {
      // Return limited profile
      return {
        id: user.id,
        displayName: resolveUserDisplayName(user) ?? "",
        avatarUrl: user.avatarUrl,
        primarySkillId: user.primarySkillId,
        skills: user.skills.map((s: any) => s.skill),
        // Restricted viewers see the default frame, never the member's
        // published or draft customization.
        profileStudio: null,
        isOwnProfile: false,
        canViewFullProfile: false,
      };
    }
  }

  if (user.profileVisibility === "PROPOSERS" && !viewerId) {
    return {
      id: user.id,
      displayName: resolveUserDisplayName(user) ?? "",
      avatarUrl: user.avatarUrl,
      primarySkillId: user.primarySkillId,
      skills: user.skills.map((s: any) => s.skill),
      // Restricted viewers see the default frame, never the member's
      // published or draft customization.
      profileStudio: null,
      isOwnProfile: false,
      canViewFullProfile: false,
    };
  }

  let ratingCount = 0;
  let totalRating = 0;
  const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  const allReceived = [...user.reviewsReceived, ...user.gigReceived];
  allReceived.forEach((review: { rating: number }) => {
    ratingCount++;
    totalRating += review.rating;
    distribution[review.rating] = (distribution[review.rating] || 0) + 1;
  });

  const ratingAverage =
    ratingCount > 0 ? Number((totalRating / ratingCount).toFixed(1)) : null;
  const earnedRange = await computeEarnedRange(targetUserId);

  const studio = await studioService.getPublicStudioDraft(user.id, user.bio);

  return {
    id: user.id,
    displayName: resolveUserDisplayName(user) ?? "",
    firstName: user.firstName,
    lastName: user.lastName,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    profileCompleteness: user.profileCompleteness,
    isAvailableForWork: user.isAvailableForWork,
    // Surfaced so the owner's own profile editor can show the current
    // setting. It already governs what other viewers receive above.
    profileVisibility: user.profileVisibility,
    primarySkillId: user.primarySkillId,
    skills: user.skills.map((s: any) => s.skill),
    portfolio: user.portfolioItems,
    // The published snapshot only. Drafts and revisions are never exposed to
    // visitors; `isDefault` tells the renderer this member has not published.
    profileStudio: {
      draft: studio.draft,
      revision: studio.revision,
      publishedAt: studio.publishedAt,
      isDefault: studio.isDefault,
    },
    kyc: user.kyc
      ? {
          tier: user.kyc.tier,
          status: user.kyc.status,
          badgeType:
            user.kyc.tier >= "TIER_2"
              ? "shield"
              : user.kyc.tier >= "TIER_1"
                ? "checkmark"
                : null,
        }
      : null,
    stats: {
      jobsCompleted: user.totalJobsCompleted,
      jobsPosted: user.totalJobsPosted,
      rating: {
        average: ratingAverage,
        count: ratingCount,
        distribution,
      },
      earnedRange,
      memberSince: user.createdAt,
    },
    isOwnProfile,
    canViewFullProfile: true,
  };
}

export async function updateProfile(userId: string, data: UpdateProfileInput) {
  if (data.bio) {
    data.bio = sanitizeContactInfo(data.bio).sanitized;
  }

  // A URL this platform issued must belong to the caller. Without this, a
  // member could paste somebody else's avatar id into their own profile and
  // present that person's photo as theirs. External provider URLs (Google,
  // Telegram) are not ours to verify and were written by the auth services.
  if (data.avatarUrl) {
    await avatarService.assertOwnedAvatarUrl(userId, data.avatarUrl);
  }

  // Remember what the profile pointed at before the update, so a photo that
  // is being replaced or removed does not stay in the database unread.
  const previousAvatarUrl =
    data.avatarUrl === undefined
      ? null
      : ((
          await prisma.user.findUnique({
            where: { id: userId },
            select: { avatarUrl: true },
          })
        )?.avatarUrl ?? null);

  if (data.skillIds && data.skillIds.length > 0) {
    const skills = await prisma.skill.findMany({
      where: { id: { in: data.skillIds }, isActive: true },
    });
    if (skills.length !== data.skillIds.length) {
      const err = new Error("One or more skills are invalid or inactive");
      (err as any).statusCode = 400;
      throw err;
    }
  }

  if (
    data.primarySkillId &&
    data.skillIds &&
    !data.skillIds.includes(data.primarySkillId)
  ) {
    const err = new Error("Primary skill must be included in skillIds");
    (err as any).statusCode = 400;
    throw err;
  }

  await prisma.$transaction(async (tx: any) => {
    const userUpdateData: any = {};
    if (data.firstName !== undefined) userUpdateData.firstName = data.firstName.trim();
    if (data.lastName !== undefined) userUpdateData.lastName = data.lastName.trim();
    if (data.firstName !== undefined || data.lastName !== undefined) {
      const existingNames = await tx.user.findUnique({
        where: { id: userId },
        select: { firstName: true, lastName: true },
      });
      const computedDisplayName = buildFullName(
        data.firstName !== undefined ? data.firstName : existingNames?.firstName,
        data.lastName !== undefined ? data.lastName : existingNames?.lastName,
      );
      if (computedDisplayName) {
        userUpdateData.displayName = computedDisplayName;
      }
    }
    if (data.bio !== undefined) userUpdateData.bio = data.bio;
    if (data.primarySkillId !== undefined)
      userUpdateData.primarySkillId = data.primarySkillId;
    if (data.isAvailableForWork !== undefined)
      userUpdateData.isAvailableForWork = data.isAvailableForWork;
    if (data.profileVisibility !== undefined)
      userUpdateData.profileVisibility = data.profileVisibility;
    if (data.languagePreference !== undefined)
      userUpdateData.languagePreference = data.languagePreference;
    if (data.timezone !== undefined)
      userUpdateData.timezone = data.timezone;
    if (data.avatarUrl !== undefined)
      userUpdateData.avatarUrl = data.avatarUrl || null;

    const updatedUser = await tx.user.update({
      where: { id: userId },
      data: userUpdateData,
    });

    if (data.bio !== undefined) {
      // If the member has never customized their profile, the default studio
      // About section mirrors the basic bio so the two editors don't diverge.
      const studio = await tx.profileStudio.findUnique({
        where: { userId },
        select: { draft: true, publishedRevision: true },
      });
      if (studio) {
        const current =
          studio.draft && typeof studio.draft === "object"
            ? (studio.draft as { content?: { about?: unknown } })
            : null;
        const about = current?.content?.about;
        if (about === undefined || about === "") {
          await tx.profileStudio.update({
            where: { userId },
            data: {
              draft: {
                ...(studio.draft as object),
                content: {
                  ...(current?.content ?? {}),
                  about: data.bio,
                },
              },
            },
          });
        }
      }
    }

    if (data.skillIds) {
      await tx.userSkill.deleteMany({
        where: { userId },
      });

      if (data.skillIds.length > 0) {
        await tx.userSkill.createMany({
          data: data.skillIds.map((skillId) => ({
            userId,
            skillId,
          })),
        });
      }
    }

    return updatedUser;
  });

  const completeness = await computeProfileCompleteness(userId);
  await prisma.user.update({
    where: { id: userId },
    data: { profileCompleteness: completeness },
  });

  if (
    data.avatarUrl !== undefined &&
    previousAvatarUrl &&
    previousAvatarUrl !== (data.avatarUrl || null)
  ) {
    await avatarService.deleteAvatarForUrl(userId, previousAvatarUrl);
  }

  const profile = await getPublicProfile(userId, userId);
  await notifyProfileUpdated(userId);

  track({
    userId,
    eventName: "profile.updated",
    metadata: { profileCompleteness: completeness },
  });

  return profile;
}

/**
 * Tells everyone who already has a conversation with this member that their
 * name or photo changed. The chat UI caches the peer's display fields in each
 * conversation row, so without this event an avatar upload only appeared after
 * a full reload — and the avatar was the thing being updated.
 *
 * Delivery is per user, not per conversation channel: the conversation list
 * shows rows for threads that are not currently open, and those clients are
 * not subscribed to that conversation's channel.
 */
export async function notifyProfileUpdated(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      displayName: true,
      avatarUrl: true,
      role: true,
    },
  });
  if (!user) return;

  const memberships = await prisma.conversationParticipant.findMany({
    where: { userId },
    select: { conversationId: true },
  });
  if (memberships.length === 0) return;

  const peers = await prisma.conversationParticipant.findMany({
    where: {
      conversationId: { in: memberships.map((m) => m.conversationId) },
      userId: { not: userId },
    },
    select: { userId: true },
    distinct: ["userId"],
  });

  const payload = {
    userId: user.id,
    displayName: resolveUserDisplayName(user),
    fullName: buildFullName(user.firstName, user.lastName),
    avatarUrl: user.avatarUrl,
    role: user.role,
  };

  for (const peer of peers) {
    try {
      sendToUser(peer.userId, "profile:updated", payload);
    } catch (err) {
      logger.warn({ err, userId, peerId: peer.userId }, "Profile update socket fan-out failed");
    }
  }
}

export async function computeProfileCompleteness(
  userId: string,
): Promise<number> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      skills: true,
      portfolioItems: { where: { isActive: true } },
      kyc: true,
    },
  });

  if (!user) return 0;

  let score = 0;

  if (user.avatarUrl) score += 15;
  if (user.firstName && user.lastName) score += 10;
  if (user.bio && user.bio.trim().length >= 50) score += 20;
  if (user.primarySkillId) score += 10;
  if (user.skills.length >= 3) score += 15;
  if (user.portfolioItems.length >= 1) score += 15;
  if (user.kyc && user.kyc.status === "VERIFIED") score += 15;

  return score;
}

export async function computeEarnedRange(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { totalEarnedNetMinor: true },
  });

  const totalEarnedMinor = user?.totalEarnedNetMinor || 0;
  const totalEarnedETB = totalEarnedMinor / 100;

  if (totalEarnedETB === 0) return "0 ETB";
  if (totalEarnedETB < 10000) return "1K+ ETB";
  if (totalEarnedETB < 50000) return "10K+ ETB";
  if (totalEarnedETB < 100000) return "50K+ ETB";
  if (totalEarnedETB < 500000) return "100K+ ETB";
  return "500K+ ETB";
}

export async function recordProfileView(
  targetUserId: string,
  viewerId?: string,
  source?: string,
) {
  if (viewerId === targetUserId) return;

  await prisma.profileView.create({
    data: {
      targetUserId,
      viewerId,
      source,
    },
  });

  await prisma.user.update({
    where: { id: targetUserId },
    data: { profileViewCount: { increment: 1 } },
  });
}

export async function reportProfile(
  reporterId: string,
  targetUserId: string,
  reason: any,
  details?: string,
) {
  const report = await prisma.profileReport.create({
    data: {
      reporterId,
      reportedUserId: targetUserId,
      reason,
      details,
    },
  });
  return report;
}

export async function recalculateUserStats(userId: string) {
  const [contracts, completedGigOrders, jobsPostedCount] = await Promise.all([
    prisma.contract.findMany({
      where: { freelancerId: userId },
      include: { milestones: { select: { escrowState: true } } },
    }),
    prisma.gigOrder.count({
      where: {
        gig: { freelancerId: userId },
        status: "COMPLETED",
        escrowState: "RELEASED",
      },
    }),
    prisma.job.count({
      where: { clientId: userId },
    }),
  ]);

  const completedContractsCount = contracts.filter(
    (c) =>
      c.milestones.length > 0 &&
      c.milestones.every((m) => m.escrowState === "RELEASED"),
  ).length;

  await prisma.user.update({
    where: { id: userId },
    data: {
      totalJobsCompleted: completedContractsCount + completedGigOrders,
      totalJobsPosted: jobsPostedCount,
    },
  });

  await invalidateFeaturedCarouselCache();
}
