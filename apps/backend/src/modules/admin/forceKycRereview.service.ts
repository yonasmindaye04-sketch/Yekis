import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { sendKycRereviewEmail } from "../../lib/email/email.service.js";
import { isErasedUserEmail } from "../privacy/privacy.service.js";

/** The staff member who requested the re-review. */
export interface ForceKycRereviewActor {
  userId: string;
  role: string | null;
  requestId: string;
  ipAddress: string | null;
}

/**
 * Stable machine-readable outcomes for the member notification.
 *
 * These values are written to the audit trail. Keep them stable: operational
 * reporting and incident review use them to distinguish an ineligible
 * recipient from a transport failure.
 */
export type ForceKycRereviewEmailReasonCode =
  | "TRANSPORT_ACCEPTED"
  | "TRANSPORT_FAILED"
  | "TRANSPORT_ERROR"
  | "RECIPIENT_READ_FAILED"
  | "RECIPIENT_NOT_FOUND"
  | "EMAIL_MISSING"
  | "EMAIL_ERASED"
  | "EMAIL_NOT_VERIFIED";

/** The member-facing part of the response, kept separate from the KYC update. */
export interface ForceKycRereviewEmailResult {
  /** Whether the email transport was invoked. */
  attempted: boolean;
  /**
   * Whether the transport accepted the message. This is NOT proof that the
   * message reached the member's inbox.
   */
  delivered: boolean;
  /** A staff-facing reason or transport error. */
  error: string | null;
  /** Stable outcome code, also recorded in the audit metadata. */
  reasonCode: ForceKycRereviewEmailReasonCode;
}

interface ForceKycRereviewRecipient {
  id: string;
  email: string;
  emailVerifiedAt: Date | null;
  displayName: string | null;
  firstName: string | null;
}

export class ForceKycRereviewNotFoundError extends Error {
  constructor() {
    super("KYC record not found.");
    this.name = "ForceKycRereviewNotFoundError";
  }
}

/**
 * Saves a forced KYC re-review and then notifies the affected member.
 *
 * The KycRecord marker and its request-audit row are committed in one
 * transaction before any transport is called. If that audit cannot be written,
 * the marker is rolled back and no email is attempted. Once that transaction
 * commits, a transport failure is reported without reverting the re-review.
 */
export async function requestForceKycRereview(params: {
  targetUserId: string;
  actor: ForceKycRereviewActor;
}): Promise<{
  kycRecordId: string;
  periodicReviewPending: boolean;
  nextReviewDueAt: Date | null;
  email: ForceKycRereviewEmailResult;
}> {
  const kyc = await prisma.kycRecord.findUnique({
    where: { userId: params.targetUserId },
    select: { id: true },
  });
  if (!kyc) throw new ForceKycRereviewNotFoundError();

  // The administrative decision and its request evidence are one unit. The
  // request audit deliberately has no catch here: throwing from the
  // transaction rolls the KycRecord marker back and prevents the email call.
  const updated = await prisma.$transaction(async (tx) => {
    const record = await tx.kycRecord.update({
      where: { userId: params.targetUserId },
      data: {
        periodicReviewPending: true,
        nextReviewDueAt: new Date(),
      },
      select: {
        id: true,
        periodicReviewPending: true,
        nextReviewDueAt: true,
      },
    });

    await recordAuditEvent({
      userId: params.actor.userId,
      eventType: "KYC_FORCED_REREVIEW",
      entityType: "KycRecord",
      entityId: kyc.id,
      metadata: {
        targetUserId: params.targetUserId,
        memberEmailNotificationRequested: true,
        notificationScope: "TRANSACTIONAL",
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
      tx,
    });

    return record;
  });

  const email = await notifyForcedKycRereview({
    kycRecordId: kyc.id,
    targetUserId: params.targetUserId,
    actor: params.actor,
  });

  return {
    kycRecordId: updated.id,
    periodicReviewPending: updated.periodicReviewPending,
    nextReviewDueAt: updated.nextReviewDueAt,
    email,
  };
}

async function notifyForcedKycRereview(params: {
  kycRecordId: string;
  targetUserId: string;
  actor: ForceKycRereviewActor;
}): Promise<ForceKycRereviewEmailResult> {
  // Re-read the recipient immediately before the transport attempt. The
  // address or verification state may have changed while the request audit
  // transaction was running. Broadcast opt-out is deliberately not consulted:
  // this is a transactional account notice that asks the member to act.
  let recipient: ForceKycRereviewRecipient | null;
  try {
    recipient = await prisma.user.findUnique({
      where: { id: params.targetUserId },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        firstName: true,
      },
    });
  } catch (error) {
    logger.error(
      { err: error, kycRecordId: params.kycRecordId, targetUserId: params.targetUserId },
      "Forced KYC re-review recipient could not be revalidated",
    );
    const reason =
      "The member's email address could not be revalidated, so the notification was not attempted.";
    await auditEmailOutcome({
      ...params,
      attempted: false,
      delivered: false,
      reasonCode: "RECIPIENT_READ_FAILED",
      error: reason,
    });
    return {
      attempted: false,
      delivered: false,
      error: reason,
      reasonCode: "RECIPIENT_READ_FAILED",
    };
  }

  const eligibility = classifyRecipient(recipient);
  if (!eligibility.eligible) {
    await auditEmailOutcome({
      ...params,
      attempted: false,
      delivered: false,
      reasonCode: eligibility.reasonCode,
      error: eligibility.error,
    });
    return {
      attempted: false,
      delivered: false,
      error: eligibility.error,
      reasonCode: eligibility.reasonCode,
    };
  }

  const deliverableRecipient = eligibility.recipient;
  try {
    const result = await sendKycRereviewEmail({
      email: deliverableRecipient.email,
      recipientName:
        deliverableRecipient.displayName?.trim() ||
        deliverableRecipient.firstName?.trim() ||
        undefined,
    });
    if (!result.success) {
      const error = "The email transport did not accept the member notification.";
      await auditEmailOutcome({
        ...params,
        attempted: true,
        delivered: false,
        reasonCode: "TRANSPORT_FAILED",
        error,
      });
      return {
        attempted: true,
        delivered: false,
        error,
        reasonCode: "TRANSPORT_FAILED",
      };
    }

    await auditEmailOutcome({
      ...params,
      attempted: true,
      delivered: true,
      reasonCode: "TRANSPORT_ACCEPTED",
      error: null,
    });
    return {
      attempted: true,
      delivered: true,
      error: null,
      reasonCode: "TRANSPORT_ACCEPTED",
    };
  } catch (error) {
    logger.error(
      {
        err: error,
        kycRecordId: params.kycRecordId,
        targetUserId: params.targetUserId,
      },
      "Forced KYC re-review email delivery threw an error",
    );
    const deliveryError =
      "The email transport threw an error while sending the member notification.";
    await auditEmailOutcome({
      ...params,
      attempted: true,
      delivered: false,
      reasonCode: "TRANSPORT_ERROR",
      error: deliveryError,
    });
    return {
      attempted: true,
      delivered: false,
      error: deliveryError,
      reasonCode: "TRANSPORT_ERROR",
    };
  }
}

function classifyRecipient(
  recipient: ForceKycRereviewRecipient | null,
):
  | { eligible: true; recipient: ForceKycRereviewRecipient }
  | {
      eligible: false;
      reasonCode:
        | "RECIPIENT_NOT_FOUND"
        | "EMAIL_MISSING"
        | "EMAIL_ERASED"
        | "EMAIL_NOT_VERIFIED";
      error: string;
    } {
  if (!recipient) {
    return {
      eligible: false,
      reasonCode: "RECIPIENT_NOT_FOUND",
      error: "The member could not be found, so the notification was not attempted.",
    };
  }

  const email = recipient.email.trim();
  if (email.length === 0) {
    return {
      eligible: false,
      reasonCode: "EMAIL_MISSING",
      error: "The member has no email address, so the notification was not attempted.",
    };
  }

  if (isErasedUserEmail(email)) {
    return {
      eligible: false,
      reasonCode: "EMAIL_ERASED",
      error:
        "The member's email address belongs to an erased account, so the notification was not attempted.",
    };
  }

  // Product decision: notification eligibility is based on a non-null
  // emailVerifiedAt. Broadcast preferences do not participate in this check.
  if (recipient.emailVerifiedAt === null) {
    return {
      eligible: false,
      reasonCode: "EMAIL_NOT_VERIFIED",
      error:
        "The member's email address is not verified, so the notification was not attempted.",
    };
  }

  return {
    eligible: true,
    recipient: { ...recipient, email },
  };
}

async function auditEmailOutcome(params: {
  kycRecordId: string;
  targetUserId: string;
  actor: ForceKycRereviewActor;
  attempted: boolean;
  delivered: boolean;
  reasonCode: ForceKycRereviewEmailReasonCode;
  error: string | null;
}): Promise<void> {
  const eventType = !params.attempted
    ? "KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED"
    : params.delivered
      ? "KYC_FORCED_REREVIEW_EMAIL_SENT"
      : "KYC_FORCED_REREVIEW_EMAIL_FAILED";

  try {
    await recordAuditEvent({
      userId: params.actor.userId,
      eventType,
      entityType: "KycRecord",
      entityId: params.kycRecordId,
      metadata: {
        targetUserId: params.targetUserId,
        attempted: params.attempted,
        delivered: params.delivered,
        reasonCode: params.reasonCode,
        error: params.attempted ? params.error : null,
        reason: params.error,
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
    });
  } catch (error) {
    // The request and its marker are already committed, and a transport may
    // already have been attempted. An outcome-audit outage must not undo or
    // misreport either outcome.
    logger.error(
      { err: error, kycRecordId: params.kycRecordId },
      "Could not audit a forced KYC re-review email outcome",
    );
  }
}
