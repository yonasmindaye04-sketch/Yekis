import { z } from "zod";
import { getKycStatus } from "../../kyc/kycStatus.service.js";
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
