import { z } from "zod";
import { getKycStatus } from "../../kyc/kycStatus.service.js";
import { prisma } from "../../../lib/prisma.js";
import { defineTool } from "../define.js";
import { evidenceDraftSchema } from "../schemas.js";

/**
 * Self-scoped verification status. It returns tier/status/document *types* and
 * review metadata only — never document images, numbers or verification data.
 */
export const verificationStatusTool = defineTool({
  name: "account.verification_status",
  displayName: "Read verification status",
  category: "Account",
  description:
    "Read the signed-in member's own KYC tier, review status, submitted document types, next review date and any rejection reason.",
  scope: "account:kyc:read",
  readOnly: true,
  inputSchema: z.object({}).strict(),
  outputSchema: z.object({
    tier: z.string(),
    status: z.string(),
    nextReviewDueAt: z.string().nullable(),
    rejectionReason: z.string().nullable(),
    documentsSubmitted: z.array(z.string()),
    periodicReviewPending: z.boolean(),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(_input, actor) {
    const status = await getKycStatus(actor.userId);
    const asOf = new Date().toISOString();
    const facts = {
      tier: status.tier,
      status: status.status,
      nextReviewDueAt: status.nextReviewDueAt,
      rejectionReason: status.rejectionReason,
      documentsSubmitted: status.documentsSubmitted,
      periodicReviewPending: status.periodicReviewPending,
    };
    return {
      ...facts,
      asOf,
      evidence: [
        {
          type: "account" as const,
          key: "account:verification.status",
          title: "Verification status",
          facts,
          asOf,
        },
      ],
    };
  },
});

/**
 * Minimal self-only profile facts for the member's own question. No email,
 * phone, address, identity numbers or documents are selected or returned.
 */
export const profileSummaryTool = defineTool({
  name: "account.profile_summary",
  displayName: "Read profile summary",
  category: "Account",
  description:
    "Read the signed-in member's own profile completeness, availability, visibility, primary skill, rating and job counts. Never returns contact details or identity documents.",
  scope: "account:profile:read",
  readOnly: true,
  inputSchema: z.object({}).strict(),
  outputSchema: z.object({
    role: z.string(),
    primarySkill: z.string().nullable(),
    languagePreference: z.string(),
    timezone: z.string(),
    profileVisibility: z.string(),
    profileCompleteness: z.number().int(),
    isAvailableForWork: z.boolean(),
    totalJobsCompleted: z.number().int(),
    totalJobsPosted: z.number().int(),
    ratingAverage: z.number().nullable(),
    ratingCount: z.number().int(),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(_input, actor) {
    const user = await prisma.user.findUnique({
      where: { id: actor.userId },
      select: {
        role: true,
        languagePreference: true,
        timezone: true,
        profileVisibility: true,
        profileCompleteness: true,
        isAvailableForWork: true,
        totalJobsCompleted: true,
        totalJobsPosted: true,
        ratingAverage: true,
        ratingCount: true,
        primarySkill: { select: { nameEn: true } },
      },
    });
    if (!user) throw new Error("User not found");
    const asOf = new Date().toISOString();
    const facts = {
      role: user.role,
      primarySkill: user.primarySkill?.nameEn ?? null,
      languagePreference: user.languagePreference,
      timezone: user.timezone,
      profileVisibility: user.profileVisibility,
      profileCompleteness: user.profileCompleteness,
      isAvailableForWork: user.isAvailableForWork,
      totalJobsCompleted: user.totalJobsCompleted,
      totalJobsPosted: user.totalJobsPosted,
      ratingAverage: user.ratingAverage,
      ratingCount: user.ratingCount,
    };
    return {
      ...facts,
      asOf,
      evidence: [
        {
          type: "account" as const,
          key: "account:profile.summary",
          title: "Profile summary",
          facts,
          asOf,
        },
      ],
    };
  },
});
