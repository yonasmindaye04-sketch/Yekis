import type { KycDocumentType, KycStatus, KycTier } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { notifyStaffOfEvent } from "../../lib/staffAlerts.js";
import { uploadKycDocument, getKycDocumentUrl, getKycDocumentStream } from "../../lib/objectStore.js";
import { verifyWithFayda } from "./fayda.client.js";
import {
  screenForPep,
  PepProviderUnavailableError,
} from "./pep.client.js";
import { logger } from "../../lib/logger.js";
import { randomBytes } from "node:crypto";
import { redis } from "../../lib/redis.js";
import { track } from "../../lib/engagement/events.js";
import * as esignet from "./esignet.client.js";
import { env } from "../../config/env.js";

export class DuplicateIdentityError extends Error {}
export class KycNotFoundError extends Error {}
export class InvalidTierTransitionError extends Error {}
export class InvalidKycReviewStateError extends Error {}

/**
 * Only non-guest records with an actual submission belong in the Ops review
 * queue. Empty `PENDING` shells created on registration (`documents = 0`, no
 * Fayda number, no full name, no TIN/business reg, no eSignet verification,
 * `faydaVerificationAttempted = false`) must never surface as pending work.
 */
const SUBMITTED_KYC_WHERE = {
  user: { isGuestContact: false },
  OR: [
    { status: "UNDER_REVIEW" as const },
    { documents: { some: {} } },
    { documentNumber: { not: null } },
    { fullName: { not: null } },
    { tin: { not: null } },
    { businessRegNumber: { not: null } },
    { esignetVerifiedAt: { not: null } },
    { faydaVerificationAttempted: true },
  ],
};

const REVIEW_CYCLE_MONTHS = 12; // periodic refresh cadence for Tier 2/3 â€” confirm exact cadence with counsel

function monthsFromNow(months: number): Date {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d;
}

/**
 * Cache values to write when a record enters manual review.
 *
 * A user with prior verified standing keeps their public badge while a *new*
 * application waits for a Compliance Officer â€” the cache tracks their actual
 * standing, not the newest request. Only a first-time applicant (no
 * highestVerifiedTier) genuinely has nothing to show, so only they regress.
 */
function cacheDataForPendingReview(kyc: { highestVerifiedTier: KycTier | null }) {
  return kyc.highestVerifiedTier
    ? {}
    : { cachedKycStatus: "UNDER_REVIEW" as const };
}

/**
 * Step 1: a user submits a KYC document (ID, passport, selfie, etc).
 *
 * Tier 1 policy: auto-verify only when Fayda actually answers affirmatively
 * and the resulting biometric ID isn't already attached to another account.
 * Everything else routes to manual review and alerts staff:
 *
 *  - Fayda UNAVAILABLE (down / timeout / 5xx) â†’ UNDER_REVIEW. No evidence was
 *    returned, so neither approving nor denying is defensible.
 *  - Fayda REJECTED / NOT_FOUND â†’ UNDER_REVIEW. A definitive non-match is not
 *    ours to adjudicate; a Compliance Officer sees the reason.
 *  - Dedup hit â†’ UNDER_REVIEW, flagged. A stale or reused biometric ID must
 *    not silently lock out a legitimate user.
 *  - Resubmission after a prior rejection â†’ reopened to UNDER_REVIEW.
 *
 * Every one of these paths calls notifyStaffOfEvent, which is what makes the
 * case actually surface in the Ops console queue.
 */
export async function submitKycDocument(params: {
  userId: string;
  documentType: KycDocumentType;
  fileBuffer: Buffer;
  contentType: string;
  fullName: string;
  dateOfBirth: string;
  documentNumber: string;
}) {
  let kyc = await prisma.kycRecord.findUnique({
    where: { userId: params.userId },
  });
  if (!kyc) {
    const user = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { id: true },
    });
    if (!user) throw new KycNotFoundError();
    kyc = await prisma.kycRecord.create({
      data: { userId: params.userId, tier: "TIER_1", status: "PENDING" },
    });
  }

  const storageKey = await uploadKycDocument({
    userId: params.userId,
    documentType: params.documentType,
    fileBuffer: params.fileBuffer,
    contentType: params.contentType,
  });

  await prisma.kycDocument.create({
    data: {
      kycRecordId: kyc.id,
      documentType: params.documentType,
      storagePath: storageKey,
    },
  });

  await recordAuditEvent({
    userId: params.userId,
    eventType: "KYC_DOCUMENT_SUBMITTED",
    entityType: "KycRecord",
    entityId: kyc.id,
    metadata: {
      documentType: params.documentType,
      submittedFullName: params.fullName.trim(),
      submittedDocumentNumber: params.documentNumber.trim(),
      submittedDateOfBirth: params.dateOfBirth.trim(),
    },
  });

  track({
    userId: params.userId,
    eventName: "kyc.submitted",
    metadata: { documentType: params.documentType },
  });

  // Persist the declared identity alongside the document. These two fields are
  // what the review queue shows a Compliance Officer (name, Fayda number) and
  // what Tier 2 PEP screening matches against; without this the queue renders
  // a blank applicant name and screening has no legal name to check.
  const trimmedFullName = params.fullName.trim();
  const trimmedDocumentNumber = params.documentNumber.trim();
  await prisma.kycRecord.update({
    where: { id: kyc.id },
    data: {
      fullName: trimmedFullName,
      documentNumber: trimmedDocumentNumber,
    },
  });

  // A forced or periodic re-review of an already-verified member is always
  // adjudicated manually. Fresh evidence moves the live record to manual
  // review, while highestVerifiedTier and the public cache keep the member's
  // prior verified standing until compliance makes the final decision.
  if (kyc.periodicReviewPending && kyc.status === "VERIFIED") {
    const [pendingReview] = await prisma.$transaction([
      prisma.kycRecord.update({
        where: { id: kyc.id },
        data: {
          status: "UNDER_REVIEW",
          periodicReviewPending: true,
          rejectionReason: null,
        },
      }),
      prisma.user.update({
        where: { id: params.userId },
        data: cacheDataForPendingReview(kyc),
      }),
    ]);

    try {
      await notifyStaffOfEvent({
        eventType: "kyc-pending-review",
        message:
          `User ${params.userId} submitted fresh evidence for a forced KYC re-review ` +
          `— manual review required.`,
        metadata: {
          kycRecordId: kyc.id,
          targetUserId: params.userId,
          periodicReviewPending: true,
        },
      });
    } catch (error) {
      // The review has already entered the queue. A staff-alert outage must
      // not make the member's successful submission look like a failure.
      logger.error(
        { err: error, kycRecordId: kyc.id, targetUserId: params.userId },
        "Forced KYC re-review evidence submitted but its staff alert could not be sent",
      );
    }

    return pendingReview;
  }

  // Only attempt Fayda verification once per record (on first meaningful
  // document), not on every subsequent document upload â€” a re-upload is fresh
  // evidence for a human, not a fresh API call.
  //
  // Both REJECTED and PENDING records must enter UNDER_REVIEW and alert staff
  // so no uploaded evidence can stay invisible as PENDING.
  if (kyc.faydaVerificationAttempted) {
    if (kyc.status === "VERIFIED") {
      return prisma.kycRecord.findUniqueOrThrow({ where: { id: kyc.id } });
    }

    if (kyc.status === "UNDER_REVIEW") {
      await notifyStaffOfEvent({
        eventType: "kyc-pending-review",
        message: `User ${params.userId} added supporting KYC evidence while under review.`,
        metadata: { kycRecordId: kyc.id, targetUserId: params.userId },
      });
      return prisma.kycRecord.findUniqueOrThrow({ where: { id: kyc.id } });
    }

    const [reopened] = await prisma.$transaction([
      prisma.kycRecord.update({
        where: { id: kyc.id },
        data: { status: "UNDER_REVIEW", rejectionReason: null },
      }),
      prisma.user.update({
        where: { id: params.userId },
        data: cacheDataForPendingReview(kyc),
      }),
    ]);

    const wasRejected = kyc.status === "REJECTED";
    await recordAuditEvent({
      userId: params.userId,
      eventType: wasRejected
        ? "KYC_DOCUMENT_RESUBMITTED"
        : "KYC_DOCUMENT_SUBMITTED",
      entityType: "KycRecord",
      entityId: kyc.id,
      metadata: { documentType: params.documentType, previousStatus: kyc.status },
    });

    await notifyStaffOfEvent({
      eventType: wasRejected
        ? "kyc-resubmission-pending-review"
        : "kyc-pending-review",
      message: wasRejected
        ? `User ${params.userId} resubmitted KYC evidence after rejection — manual review required.`
        : `KYC Tier 1 submission from user ${params.userId} awaits manual review.`,
      metadata: { kycRecordId: kyc.id, targetUserId: params.userId },
    });

    return reopened;
  }

  const faydaResult = await verifyWithFayda({
    documentNumber: trimmedDocumentNumber,
    fullName: trimmedFullName,
    dateOfBirth: params.dateOfBirth,
  });

  await recordAuditEvent({
    userId: params.userId,
    eventType: "FAYDA_VERIFICATION_ATTEMPTED",
    entityType: "KycRecord",
    entityId: kyc.id,
    metadata: {
      success: faydaResult.success,
      failureReason: faydaResult.failureReason,
      failureKind: faydaResult.failureKind,
    },
  });

  if (!faydaResult.success) {
    // Manual review fallback. An unavailable Fayda says nothing about this
    // person, and a definitive non-match is not ours to adjudicate â€” neither
    // auto-approving (no evidence was returned) nor leaving the record
    // PENDING (nobody would be alerted that work is waiting). A human decides.
    const failureKind = faydaResult.failureKind ?? "UNAVAILABLE";

    await prisma.$transaction([
      prisma.kycRecord.update({
        where: { id: kyc.id },
        data: {
          status: "UNDER_REVIEW",
          faydaVerificationAttempted: true,
          faydaVerificationSucceeded: false,
          rejectionReason: `FAYDA_${failureKind}: ${faydaResult.failureReason ?? "UNKNOWN"}`,
        },
      }),
      prisma.user.update({
        where: { id: params.userId },
        data: cacheDataForPendingReview(kyc),
      }),
    ]);

    await notifyStaffOfEvent({
      eventType: "kyc-pending-review",
      message:
        `KYC Tier 1 submission from user ${params.userId} needs manual review` +
        ` â€” Fayda ${failureKind === "UNAVAILABLE" ? "service unavailable" : `returned ${failureKind}`}.`,
      metadata: {
        kycRecordId: kyc.id,
        targetUserId: params.userId,
        failureKind,
        failureReason: faydaResult.failureReason,
      },
    });

    return prisma.kycRecord.findUniqueOrThrow({ where: { id: kyc.id } });
  }

  // Fayda succeeded â€” check for duplicate accounts BEFORE auto-verifying.
  const existingWithSameBiometric = await prisma.user.findFirst({
    where: {
      faydaPsut: faydaResult.biometricId,
      id: { not: params.userId },
    },
  });

  if (existingWithSameBiometric) {
    await recordAuditEvent({
      userId: params.userId,
      eventType: "KYC_DUPLICATE_IDENTITY_DETECTED",
      entityType: "KycRecord",
      entityId: kyc.id,
      metadata: { conflictingUserId: existingWithSameBiometric.id },
    });

    // Route to manual review rather than auto-rejecting â€” a false positive
    // here (e.g. Fayda API returning a stale/reused ID) shouldn't silently
    // lock out a legitimate user.
    const [flagged] = await prisma.$transaction([
      prisma.kycRecord.update({
        where: { id: kyc.id },
        data: {
          status: "UNDER_REVIEW",
          faydaVerificationAttempted: true,
          rejectionReason: "DUPLICATE_IDENTITY_FLAGGED_FOR_REVIEW",
        },
      }),
      prisma.user.update({
        where: { id: params.userId },
        data: cacheDataForPendingReview(kyc),
      }),
    ]);

    await notifyStaffOfEvent({
      eventType: "kyc-duplicate-identity-pending-review",
      message:
        `User ${params.userId} submitted a Fayda identity already linked to user ` +
        `${existingWithSameBiometric.id} â€” manual review required.`,
      metadata: {
        kycRecordId: kyc.id,
        targetUserId: params.userId,
        conflictingUserId: existingWithSameBiometric.id,
      },
    });

    return flagged;
  }

  // Clean success path: auto-verify Tier 1.
  const [updatedKyc] = await prisma.$transaction([
    prisma.kycRecord.update({
      where: { id: kyc.id },
      data: {
        status: "VERIFIED",
        tier: "TIER_1",
        highestVerifiedTier: "TIER_1",
        faydaVerificationAttempted: true,
        faydaVerificationSucceeded: true,
        lastVerifiedAt: new Date(),
        nextReviewDueAt: monthsFromNow(REVIEW_CYCLE_MONTHS),
      },
    }),
    prisma.user.update({
      where: { id: params.userId },
      data: {
        faydaPsut: faydaResult.biometricId,
        cachedKycTier: "TIER_1",
        cachedKycStatus: "VERIFIED",
      },
    }),
  ]);

  await recordAuditEvent({
    userId: params.userId,
    eventType: "KYC_TIER1_AUTO_VERIFIED",
    entityType: "KycRecord",
    entityId: kyc.id,
  });

  return updatedKyc;
}

/**
 * Step 2: upgrade to Tier 2 (required for withdrawal). Requires Tier 1
 * already VERIFIED. Always routes through manual review â€” TIN/business-reg
 * verification and PEP screening both need a human in the loop, even
 * though the screening call itself is automated.
 */
export async function upgradeToTier2(params: {
  userId: string;
  fullName: string;
  tin?: string;
  businessRegNumber?: string;
}) {
  let kyc = await prisma.kycRecord.findUnique({
    where: { userId: params.userId },
  });
  if (!kyc) {
    const user = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { id: true },
    });
    if (!user) throw new KycNotFoundError();
    kyc = await prisma.kycRecord.create({
      data: { userId: params.userId, tier: "TIER_1", status: "PENDING" },
    });
  }

  if (kyc.status !== "VERIFIED" || kyc.tier !== "TIER_1") {
    throw new InvalidTierTransitionError(
      "Tier 1 must be VERIFIED before requesting Tier 2.",
    );
  }

  // The screening provider throws rather than returning a clean result when it is
  // not configured in production. Left unhandled that would surface as a 500 and
  // tell the applicant nothing. It must land in manual review instead: the TIN
  // is still captured, the record is not advanced, and a Compliance Officer
  // decides. pepScreenedAt is deliberately left null -- nobody was screened.
  let pepResult: { isMatch: boolean };
  try {
    pepResult = await screenForPep(params.fullName);
  } catch (err) {
    if (!(err instanceof PepProviderUnavailableError)) throw err;
    logger.error(
      { userId: params.userId },
      "PEP screening unavailable; routing Tier 2 request to manual review",
    );
    const pending = await prisma.kycRecord.update({
      where: { id: kyc.id },
      data: {
        tin: params.tin,
        businessRegNumber: params.businessRegNumber,
        status: "UNDER_REVIEW",
      },
    });
    await recordAuditEvent({
      userId: params.userId,
      eventType: "KYC_TIER_UPGRADE_REQUESTED",
      entityType: "KycRecord",
      entityId: kyc.id,
      metadata: { tier: "TIER_2", pepScreening: "UNAVAILABLE" },
    });
    return pending;
  }

  await recordAuditEvent({
    userId: params.userId,
    eventType: "PEP_SCREENING_PERFORMED",
    entityType: "KycRecord",
    entityId: kyc.id,
    metadata: { isMatch: pepResult.isMatch },
  });

  const updated = await prisma.kycRecord.update({
    where: { id: kyc.id },
    data: {
      tin: params.tin,
      businessRegNumber: params.businessRegNumber,
      isPepMatch: pepResult.isMatch,
      pepScreenedAt: new Date(),
      // A PEP match forces Tier 3 enhanced review instead of a standard
    // Tier 2 review â€” never silently approve a flagged user.
    tier: pepResult.isMatch ? "TIER_3" : "TIER_2",
    status: "UNDER_REVIEW",
    },
  });

  // Deliberately NOT touching User.cachedKycTier/cachedKycStatus here.
  // The user is still in good standing at their highestVerifiedTier
  // (TIER_1) while this upgrade is pending â€” their public badge should
  // keep showing that, not flicker to "under review" or an unverified
  // higher tier, while a Compliance Officer decides. The cache only
  // changes on a final decision â€” see reviewKycRecord below.

  await recordAuditEvent({
    userId: params.userId,
    eventType: "KYC_TIER_UPGRADE_REQUESTED",
    entityType: "KycRecord",
    entityId: kyc.id,
    metadata: { requestedTier: updated.tier },
  });

  await notifyStaffOfEvent({
    eventType: "kyc-upgrade-pending-review",
    message: `KYC Tier upgrade requested by user ${params.userId}${pepResult.isMatch ? " - PEP MATCH, enhanced review required" : ""}.`,
    metadata: {
      kycRecordId: kyc.id,
      targetUserId: params.userId,
      isPepMatch: pepResult.isMatch,
    },
  });

  return updated;
}

/**
 * Compliance Officer / Admin action â€” the human decision point for anything
 * that didn't auto-verify: Fayda failures, duplicate-identity flags, and
 * every Tier 2/3 upgrade.
 */
export async function reviewKycRecord(params: {
  staffUserId: string;
  staffRole?: string | null;
  targetUserId: string;
  decision: "VERIFIED" | "REJECTED";
  rejectionReason?: string;
  verifiedFullName?: string;
  verifiedDocumentNumber?: string;
}) {
  const kyc = await prisma.kycRecord.findUnique({
    where: { userId: params.targetUserId },
    include: {
      user: { select: { isGuestContact: true } },
      _count: { select: { documents: true } },
    },
  });
  if (!kyc) throw new KycNotFoundError();
  if (kyc.user.isGuestContact) {
    throw new InvalidKycReviewStateError(
      "Guest contact records cannot be reviewed for KYC.",
    );
  }
  const hasEvidence =
    kyc._count.documents > 0 ||
    Boolean(kyc.documentNumber?.trim()) ||
    Boolean(kyc.fullName?.trim()) ||
    Boolean(kyc.tin?.trim()) ||
    Boolean(kyc.businessRegNumber?.trim()) ||
    Boolean(kyc.esignetVerifiedAt) ||
    kyc.faydaVerificationAttempted;
  if (kyc.status === "PENDING" || (kyc.status !== "UNDER_REVIEW" && !hasEvidence)) {
    throw new InvalidKycReviewStateError(
      "Cannot review an unsubmitted KYC record. The applicant must submit identity verification first.",
    );
  }
  const actorRole =
    params.staffRole ||
    (
      await prisma.user.findUnique({
        where: { id: params.staffUserId },
        select: { staffRole: true },
      })
    )?.staffRole ||
    null;

  // On rejection, `tier` reverts to the last tier that actually passed â€”
  // NOT left sitting at the rejected, never-verified tier. If this is a
  // first-time review (no prior verified tier at all), there's nothing to
  // revert to, so it stays as requested but the status makes clear it
  // isn't usable.
  const revertedTier = kyc.highestVerifiedTier ?? kyc.tier;
  const trimmedVerifiedName = params.verifiedFullName?.trim();
  const trimmedVerifiedDoc = params.verifiedDocumentNumber?.trim();

  const updated = await prisma.kycRecord.update({
    where: { id: kyc.id },
    data: {
      status: params.decision,
      tier: params.decision === "REJECTED" ? revertedTier : kyc.tier,
      highestVerifiedTier:
        params.decision === "VERIFIED" ? kyc.tier : kyc.highestVerifiedTier,
      ...(params.decision === "VERIFIED" && trimmedVerifiedName
        ? { fullName: trimmedVerifiedName }
        : {}),
      ...(params.decision === "VERIFIED" && trimmedVerifiedDoc
        ? { documentNumber: trimmedVerifiedDoc }
        : {}),
      reviewedByStaffId: params.staffUserId,
      rejectionReason:
        params.decision === "REJECTED" ? params.rejectionReason : null,
      lastVerifiedAt:
        params.decision === "VERIFIED" ? new Date() : kyc.lastVerifiedAt,
      nextReviewDueAt:
        params.decision === "VERIFIED"
          ? monthsFromNow(REVIEW_CYCLE_MONTHS)
          : kyc.nextReviewDueAt,
      // A compliance decision closes the outstanding periodic/forced review.
      // The next-review date above follows the existing decision policy.
      periodicReviewPending: false,
    },
  });

  // Sync the public-facing cache to the user's ACTUAL current standing,
  // which is not always identical to the raw decision above:
  //  - VERIFIED -> cache shows the newly verified tier.
  //  - REJECTED but they had prior verified standing (a Tier 2/3 upgrade
  //    that didn't pan out) -> cache keeps showing that prior tier as
  //    VERIFIED. Their badge must not regress just because a *higher*
  //    tier request was declined.
  //  - REJECTED with no prior standing at all -> cache genuinely shows
  //    REJECTED; there's nothing to fall back to.
  const hadPriorStanding = !!kyc.highestVerifiedTier;
  await prisma.user.update({
    where: { id: params.targetUserId },
    data: {
      cachedKycStatus:
        params.decision === "VERIFIED" || hadPriorStanding
          ? "VERIFIED"
          : "REJECTED",
      cachedKycTier:
        params.decision === "VERIFIED" ? kyc.tier : kyc.highestVerifiedTier,
    },
  });

  if (params.decision === "VERIFIED") {
    track({ userId: params.targetUserId, eventName: "kyc.verified" });
  }

  // Preserved permanently â€” the KycRecord row above only ever holds the
  // LATEST decision, so a reviewer looking at a resubmission after a prior
  // rejection has no way to see that history without this table.
  await prisma.kycReviewEvent.create({
    data: {
      kycRecordId: kyc.id,
      staffUserId: params.staffUserId,
      decision: params.decision,
      tierAtDecision: kyc.tier,
      reason: params.rejectionReason,
    },
  });

  await recordAuditEvent({
    userId: params.staffUserId,
    actorRole,
    eventType:
      params.decision === "VERIFIED" ? "KYC_MANUALLY_VERIFIED" : "KYC_REJECTED",
    action: params.decision === "VERIFIED" ? "kyc.verify" : "kyc.reject",
    entityType: "KycRecord",
    entityId: kyc.id,
    previousState: {
      status: kyc.status,
      tier: kyc.tier,
      fullName: kyc.fullName,
      documentNumber: kyc.documentNumber,
    },
    newState: {
      status: updated.status,
      tier: updated.tier,
      fullName: updated.fullName,
      documentNumber: updated.documentNumber,
    },
    metadata: {
      targetUserId: params.targetUserId,
      reviewedBy: params.staffUserId,
      reason: params.rejectionReason,
      revertedTier: params.decision === "REJECTED" ? revertedTier : undefined,
      correctedByReviewer:
        params.decision === "VERIFIED" &&
        ((trimmedVerifiedName && trimmedVerifiedName !== kyc.fullName) ||
          (trimmedVerifiedDoc && trimmedVerifiedDoc !== kyc.documentNumber))
          ? true
          : undefined,
    },
  });

  logger.info(
    { kycId: kyc.id, decision: params.decision },
    "KYC manual review decision recorded",
  );

  return updated;
}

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

export async function getReviewQueue(filters?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
}) {
  const andClauses: Record<string, unknown>[] = [SUBMITTED_KYC_WHERE];
  if (filters?.status) {
    andClauses.push({ status: filters.status });
  }
  const page = Math.max(1, filters?.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters?.limit ?? 25));

  if (filters?.search) {
    const q = filters.search.trim();
    if (q) {
      andClauses.push({
        OR: [
          { fullName: { contains: q, mode: "insensitive" } },
          { documentNumber: { contains: q, mode: "insensitive" } },
          { user: { email: { contains: q, mode: "insensitive" } } },
          { user: { phone: { contains: q } } },
          { user: { ucid: { contains: q, mode: "insensitive" } } },
          { user: { firstName: { contains: q, mode: "insensitive" } } },
          { user: { lastName: { contains: q, mode: "insensitive" } } },
          { user: { displayName: { contains: q, mode: "insensitive" } } },
        ],
      });
    }
  }

  const where = { AND: andClauses };

  const [total, items, byStatus] = await Promise.all([
    prisma.kycRecord.count({ where }),
    prisma.kycRecord.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            ucid: true,
            firstName: true,
            lastName: true,
            displayName: true,
            dateOfBirth: true,
          },
        },
        documents: true,
      },
      orderBy: { updatedAt: "asc" }, // oldest-waiting-first
      take: limit,
      skip: (page - 1) * limit,
    }),
    prisma.kycRecord.groupBy({
      by: ["status"],
      where: {
        AND: [
          SUBMITTED_KYC_WHERE,
          { status: { in: ["PENDING", "UNDER_REVIEW"] } },
        ],
      },
      _count: { _all: true },
    }),
  ]);

  const kycIds = items.map((item) => item.id);
  const submittedLogs = kycIds.length
    ? await prisma.auditLog.findMany({
        where: {
          entityType: "KycRecord",
          eventType: "KYC_DOCUMENT_SUBMITTED",
          entityId: { in: kycIds },
        },
        orderBy: { createdAt: "desc" },
        select: { entityId: true, metadata: true },
      })
    : [];

  const dobByKycId = new Map<string, string>();
  for (const log of submittedLogs) {
    if (!log.entityId || dobByKycId.has(log.entityId)) continue;
    const meta = log.metadata as { submittedDateOfBirth?: unknown } | null;
    if (meta && typeof meta.submittedDateOfBirth === "string" && meta.submittedDateOfBirth.trim()) {
      dobByKycId.set(log.entityId, meta.submittedDateOfBirth.trim());
    }
  }

  const enrichedItems = items.map((item) => ({
    ...item,
    submittedDateOfBirth:
      dobByKycId.get(item.id) ??
      item.esignetVerifiedDob ??
      (item.user.dateOfBirth ? item.user.dateOfBirth.toISOString().slice(0, 10) : null),
  }));

  const count = (status: KycStatus) =>
    byStatus.find((g) => g.status === status)?._count._all ?? 0;

  return {
    items: enrichedItems,
    total,
    page,
    limit,
    counts: { underReview: count("UNDER_REVIEW"), pending: count("PENDING") },
  };
}

/**
 * Staff-only. Generates a short-lived signed URL for one submitted document
 * so a reviewer's browser can actually render the image â€” the raw
 * storagePath is an internal object-store key, never a URL a browser can
 * load directly.
 */
export async function getDocumentViewUrl(documentId: string) {
  const document = await prisma.kycDocument.findUnique({
    where: { id: documentId },
  });
  if (!document) throw new KycNotFoundError();

  const url = await getKycDocumentUrl(document.storagePath);
  return { url, documentType: document.documentType, expiresInSeconds: 300 };
}

/**
 * Staff-only. Streams the raw KYC document directly through the API with
 * its real Content-Type so the admin console can preview it via a same-origin
 * authenticated blob URL without exposing bucket endpoints or relying on
 * filename extensions.
 */
export async function getDocumentStream(documentId: string) {
  const document = await prisma.kycDocument.findUnique({
    where: { id: documentId },
  });
  if (!document) throw new KycNotFoundError();

  const file = await getKycDocumentStream(document.storagePath);
  return { ...file, documentType: document.documentType };
}

/**
 * Full decision history for a user's KYC record â€” what Prompt 2's detail
 * pane needs to show "this user was rejected before, here's why" instead
 * of a reviewer starting blind on a resubmission.
 */
export async function getReviewHistory(targetUserId: string) {
  const kyc = await prisma.kycRecord.findUnique({
    where: { userId: targetUserId },
  });
  if (!kyc) throw new KycNotFoundError();

  return prisma.kycReviewEvent.findMany({
    where: { kycRecordId: kyc.id },
    orderBy: { createdAt: "desc" },
  });
}

// === eSignet OIDC Flow (Tier 1 KYC) ===

export async function initiateFaydaVerification(userId: string) {
  let kyc = await prisma.kycRecord.findUnique({ where: { userId } });

  if (!kyc) {
    kyc = await prisma.kycRecord.create({
      data: { userId, status: "PENDING", tier: "TIER_1" },
    });
  }

  if (kyc.status === "VERIFIED" && kyc.faydaVerificationSucceeded) {
    throw new InvalidTierTransitionError("User is already Fayda verified");
  }

  const state = randomBytes(16).toString("hex");
  const nonce = randomBytes(16).toString("hex");

  // Store state and nonce in Redis linked to the user's session (10 min TTL)
  await redis.setex(
    `kyc:oidc:${userId}`,
    600,
    JSON.stringify({ state, nonce }),
  );

  if (env.ESIGNET_CLIENT_ID) {
    // Real eSignet flow
    const { authorizeUrl, requestUri } = await esignet.initiatePar({
      state,
      nonce,
    });
    // clientId is returned because a Pushed Authorization Request is a two-step
    // redirect: the browser has to send the user to
    //   authorizeUrl?request_uri=<requestUri>&client_id=<clientId>
    // Without it the frontend cannot build the redirect, and the flow simply
    // was not callable from a browser. It is a public identifier.
    return { authorizeUrl, requestUri, state, clientId: env.ESIGNET_CLIENT_ID };
  } else {
    // Mock fallback for local dev when eSignet is not configured
    return {
      authorizeUrl: "http://localhost:3000/mock-fayda-consent",
      requestUri: "mock_request_uri",
      state,
    };
  }
}

export async function completeFaydaCallback(params: {
  userId: string;
  code: string;
  state: string;
}) {
  const { userId, code, state } = params;

  // 1. Validate State against Redis
  const redisKey = `kyc:oidc:${userId}`;
  const cachedDataStr = await redis.get(redisKey);
  if (!cachedDataStr) {
    throw new Error("KYC session expired or invalid");
  }

  const cachedData = JSON.parse(cachedDataStr);
  if (cachedData.state !== state) {
    throw new Error("Invalid state parameter (CSRF protection)");
  }

  // Consume the state (single-use)
  await redis.del(redisKey);

  let esignetSub = "";
  let verifiedName = "";
  let verifiedDob = "";

  if (env.ESIGNET_CLIENT_ID) {
    // 2. Exchange code for tokens
    const { accessToken } = await esignet.exchangeCodeForTokens(code);

    // 3. Fetch and decrypt nested claims
    const claims = await esignet.fetchAndDecryptUserInfo(accessToken);

    esignetSub = claims.sub;
    verifiedName = claims.name || "";
    verifiedDob = claims.birthdate || "";
  } else if (env.NODE_ENV === "production") {
    /**
     * Refuse rather than fall through to the mock.
     *
     * The mock branch below fabricated a PSUT and a date of birth and then set
     * the record to VERIFIED. ESIGNET_CLIENT_ID is optional and, unlike
     * PEP_PROVIDER, had no production boot guard -- so a production deploy that
     * simply omitted it exposed POST /kyc/fayda/callback to anyone who sent a
     * valid `state` and an arbitrary `code`. The `code` was never validated on
     * this path; only the state was.
     *
     * That is a self-service KYC bypass, and it is the same class of failure
     * already fixed for the Fayda document lookup.
     */
    logger.error(
      { userId },
      "ESIGNET_CLIENT_ID is not configured; refusing to mark a production identity verified",
    );
    throw new Error(
      "Fayda verification is not configured on this server. Escalate to Compliance rather than verifying automatically.",
    );
  } else {
    // Mock fallback, development only.
    esignetSub = `mock-psut-${userId}`;
    verifiedName = "Mock User";
    verifiedDob = "1990-01-01";
  }

  // 4. Dedup check (using PSUT)
  const duplicate = await prisma.user.findFirst({
    where: { faydaPsut: esignetSub, id: { not: userId } },
  });

  if (duplicate) {
    await prisma.kycRecord.update({
      where: { userId },
      data: {
        faydaVerificationAttempted: true,
        faydaVerificationSucceeded: false,
        status: "UNDER_REVIEW",
      },
    });

    await recordAuditEvent({
      userId,
      eventType: "KYC_DUPLICATE_IDENTITY_FLAGGED",
      entityType: "KycRecord",
      entityId: userId,
      metadata: { duplicateOfUserId: duplicate.id },
    });

    await notifyStaffOfEvent({
      eventType: "kyc-duplicate-detected",
      message: `User ${userId} submitted a Fayda identity that is already linked to user ${duplicate.id}.`,
    });

    return { tier: "TIER_1", status: "UNDER_REVIEW" };
  }

  // 5. Clean pass -> Auto-verify Tier 1
  const kyc = await prisma.kycRecord.update({
    where: { userId },
    data: {
      faydaVerificationAttempted: true,
      faydaVerificationSucceeded: true,
      status: "VERIFIED",
      fullName: verifiedName,
      esignetSub: esignetSub,
      esignetVerifiedName: verifiedName,
      esignetVerifiedDob: verifiedDob,
      esignetVerifiedAt: new Date(),
    },
  });

  await prisma.user.update({
    where: { id: userId },
    data: {
      faydaPsut: esignetSub,
      dateOfBirth: verifiedDob ? new Date(verifiedDob) : undefined,
    },
  });

  await recordAuditEvent({
    userId,
    eventType: "KYC_ESIGNET_VERIFIED",
    entityType: "KycRecord",
    entityId: kyc.id,
    metadata: { esignetSub, verifiedName },
  });

  return { tier: kyc.tier, status: kyc.status };
}
