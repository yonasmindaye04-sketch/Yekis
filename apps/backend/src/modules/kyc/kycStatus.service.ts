import { prisma } from "../../lib/prisma.js";
import type { KycDocumentType } from "../../schemas";

export class KycNotFoundError extends Error {}

/**
 * Self-scoped KYC status read shared by the `/api/v1/kyc/status` route and the
 * read-only agent tool. Deliberately has no dependency on the upload, Fayda or
 * PEP clients; it returns only status fields and document *types*, never
 * document contents or verification secrets.
 */
export async function getKycStatus(userId: string) {
  const kyc = await prisma.kycRecord.findUnique({
    where: { userId },
    include: { documents: true },
  });
  if (!kyc) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new KycNotFoundError();
    return {
      tier: "TIER_1" as const,
      status: "PENDING" as const,
      nextReviewDueAt: null,
      rejectionReason: null,
      documentsSubmitted: [] as KycDocumentType[],
      periodicReviewPending: false,
    };
  }

  return {
    tier: kyc.tier,
    status: kyc.status,
    nextReviewDueAt: kyc.nextReviewDueAt?.toISOString() ?? null,
    rejectionReason: kyc.rejectionReason,
    documentsSubmitted: kyc.documents.map((d) => d.documentType),
    periodicReviewPending: kyc.periodicReviewPending,
  };
}
