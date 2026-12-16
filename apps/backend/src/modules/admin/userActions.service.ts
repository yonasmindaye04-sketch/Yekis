import { createHmac } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { notificationQueue } from "../../queue/queues.js";
import {
  ErasureBlockedError,
  ErasureStateChangedError,
  ErasureStorageError,
  eraseUserData,
  findErasureBlockers,
  isErasedUserEmail,
  type ErasureBlocker,
  type ErasureResult,
} from "../privacy/privacy.service.js";

/** A targeted message sent by an administrator to one member. */
export const AdminUserMessageInput = z
  .object({
    subject: z.string().trim().max(120).optional(),
    message: z.string().trim().min(1).max(4000),
  })
  .strict();

/**
 * A compliant account-deletion request.
 *
 * The reason is deliberately longer than a suspension reason: it is the
 * permanent administrative explanation for closing an account, so a generic
 * one-word reason is not enough.
 */
export const AdminUserDeleteInput = z
  .object({
    reason: z.string().trim().min(20).max(1000),
  })
  .strict();

export interface AdminActionActor {
  userId: string;
  role: string | null;
  requestId: string;
  ipAddress: string | null;
}

export class AdminUserActionError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "ACCOUNT_ALREADY_CLOSED"
      | "CANNOT_DELETE_STAFF"
      | "ERASURE_BLOCKED"
      | "ERASURE_STORAGE_FAILED"
      | "ERASURE_STATE_CHANGED",
    message: string,
    readonly blockers: readonly ErasureBlocker[] = [],
  ) {
    super(message);
    this.name = "AdminUserActionError";
  }
}

/**
 * Sends one platform message to one user.
 *
 * The message goes through the normal notification queue, so it is persisted
 * in the recipient's in-app inbox and fanned out through the configured
 * Telegram, email and Web Push channels. The message body is deliberately not
 * copied into the long-lived audit trail; the audit records who sent it, to
 * whom, the subject and the message length instead.
 */
export async function sendAdminUserMessage(params: {
  targetUserId: string;
  actor: AdminActionActor;
  subject?: string;
  message: string;
}) {
  const target = await prisma.user.findUnique({
    where: { id: params.targetUserId },
    select: {
      id: true,
      email: true,
      isSuspended: true,
      staffRole: true,
    },
  });
  if (!target) {
    throw new AdminUserActionError("NOT_FOUND", "User not found.");
  }
  if (isErasedUserEmail(target.email)) {
    throw new AdminUserActionError(
      "ACCOUNT_ALREADY_CLOSED",
      "This account is already closed and its personal data has been erased.",
    );
  }

  const subject = params.subject?.trim() || undefined;
  const message = params.message.trim();
  const deliveredMessage = subject ? `${subject}\n\n${message}` : message;
  // A plain SHA-256 digest of a short, template-shaped message can be
  // reversed by dictionary enumeration, and the audit row is retained for the
  // legal audit period. A keyed HMAC still proves that two audit rows refer
  // to the same content, but it cannot be attacked without the server key.
  const messageFingerprint = createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update("yekis:admin-message-audit:v1")
    .update("\0")
    .update(deliveredMessage)
    .digest("hex");

  // Write the intent before enqueueing. If Redis is unavailable, the request
  // fails without sending anything, but the attempted staff action and its
  // recipient remain visible in the audit trail.
  await recordAuditEvent({
    userId: params.actor.userId,
    eventType: "ADMIN_MESSAGE_REQUESTED",
    entityType: "User",
    entityId: target.id,
    metadata: {
      targetUserId: target.id,
      subject: subject ?? null,
      messageLength: message.length,
      messageFingerprint,
      deliveryChannel: "NOTIFICATION_QUEUE",
    },
    actorRole: params.actor.role,
    requestId: params.actor.requestId,
    ipAddress: params.actor.ipAddress,
  });

  await notificationQueue.add("admin-message", {
    userId: target.id,
    message: deliveredMessage,
    metadata: {
      targetUserId: target.id,
      subject: subject ?? null,
      sentByStaffId: params.actor.userId,
    },
  });

  try {
    await recordAuditEvent({
      userId: params.actor.userId,
      eventType: "ADMIN_MESSAGE_SENT",
      entityType: "User",
      entityId: target.id,
      metadata: {
        targetUserId: target.id,
        subject: subject ?? null,
        messageLength: message.length,
        messageFingerprint,
        deliveryChannel: "NOTIFICATION_QUEUE",
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
    });
  } catch (err) {
    // The request event above is already durable. Do not tell the operator
    // that a delivered message failed and invite a duplicate send because a
    // secondary audit insert had a transient problem.
    logger.error(
      { err, targetUserId: target.id, actorUserId: params.actor.userId },
      "Admin message was queued but its completion audit row could not be written",
    );
  }

  return {
    id: target.id,
    targetUserId: target.id,
    queued: true,
    type: "admin-message" as const,
  };
}

/**
 * Closes an administrator-selected account and erases its personal content.
 *
 * "Delete" here is the platform's compliant account deletion: personal data
 * and credentials are destroyed, sessions are revoked, and the account is
 * closed. Financial, KYC, ledger and audit records survive because Ethiopian
 * law requires the platform to retain them. The mandatory administrator
 * reason is written before any mutation and again on the completed erasure
 * event, so even a partially completed operation leaves accountable evidence.
 */
export async function deleteAdminUser(params: {
  targetUserId: string;
  actor: AdminActionActor;
  reason: string;
}) {
  const target = await prisma.user.findUnique({
    where: { id: params.targetUserId },
    select: {
      id: true,
      ucid: true,
      email: true,
      isSuspended: true,
      staffRole: true,
    },
  });
  if (!target) {
    throw new AdminUserActionError("NOT_FOUND", "User not found.");
  }

  const reason = params.reason.trim();

  if (target.staffRole) {
    // Staff lifecycle belongs to Staff & Roles. Record the refused attempt
    // with its mandatory reason so a high-impact administrative request is
    // never invisible in the audit trail, but do not mutate the staff row.
    await recordAuditEvent({
      userId: params.actor.userId,
      eventType: "ADMIN_USER_DELETION_BLOCKED",
      entityType: "User",
      entityId: target.id,
      metadata: {
        targetUserId: target.id,
        reason,
        blockers: [
          {
            code: "STAFF_ACCOUNT",
            message:
              "Staff accounts must be managed through Staff & Roles and cannot be erased here.",
          },
        ],
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
      previousState: { isSuspended: target.isSuspended, accountClosed: false },
      newState: { isSuspended: target.isSuspended, accountClosed: false },
    });
    throw new AdminUserActionError(
      "CANNOT_DELETE_STAFF",
      "Staff accounts must be managed through Staff & Roles.",
    );
  }
  if (isErasedUserEmail(target.email)) {
    throw new AdminUserActionError(
      "ACCOUNT_ALREADY_CLOSED",
      "This account is already closed and its personal data has been erased.",
    );
  }

  // This row is written before the first mutation. It is the permanent record
  // of who asked for the deletion, which account was affected and why.
  await recordAuditEvent({
    userId: params.actor.userId,
    eventType: "ADMIN_USER_DELETION_REQUESTED",
    entityType: "User",
    entityId: target.id,
    metadata: { targetUserId: target.id, reason },
    actorRole: params.actor.role,
    requestId: params.actor.requestId,
    ipAddress: params.actor.ipAddress,
    previousState: { isSuspended: target.isSuspended, accountClosed: false },
  });

  const blockers = await findErasureBlockers(target.id, "admin");
  if (blockers.length > 0) {
    await recordAuditEvent({
      userId: params.actor.userId,
      eventType: "ADMIN_USER_DELETION_BLOCKED",
      entityType: "User",
      entityId: target.id,
      metadata: {
        targetUserId: target.id,
        reason,
        blockers: blockers.map((blocker) => ({
          code: blocker.code,
          message: blocker.message,
        })),
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
      previousState: { isSuspended: target.isSuspended, accountClosed: false },
      newState: { isSuspended: target.isSuspended, accountClosed: false },
    });
    throw new AdminUserActionError(
      "ERASURE_BLOCKED",
      "Resolve the outstanding account items before deleting this user.",
      blockers,
    );
  }

  let result: ErasureResult;
  try {
    result = await eraseUserData(target.id, {
      initiatedBy: "ADMIN",
      actorUserId: params.actor.userId,
      actorRole: params.actor.role,
      reason,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
    });
  } catch (err) {
    if (err instanceof ErasureBlockedError) {
      // The authoritative check runs again inside eraseUserData. If money or a
      // dispute changed state between the preflight and that check, surface the
      // same structured blocker response instead of turning a safety refusal
      // into an HTTP 500.
      const currentBlockers = await findErasureBlockers(target.id, "admin");
      await recordAuditEvent({
        userId: params.actor.userId,
        eventType: "ADMIN_USER_DELETION_BLOCKED",
        entityType: "User",
        entityId: target.id,
        metadata: {
          targetUserId: target.id,
          reason,
          blockers: currentBlockers.map((blocker) => ({
            code: blocker.code,
            message: blocker.message,
          })),
        },
        actorRole: params.actor.role,
        requestId: params.actor.requestId,
        ipAddress: params.actor.ipAddress,
        previousState: { isSuspended: target.isSuspended, accountClosed: false },
        newState: { isSuspended: target.isSuspended, accountClosed: false },
      });
      throw new AdminUserActionError(
        "ERASURE_BLOCKED",
        "Resolve the outstanding account items before deleting this user.",
        currentBlockers,
      );
    }

    const failureCode =
      err instanceof ErasureStorageError
        ? "ERASURE_STORAGE_FAILED"
        : err instanceof ErasureStateChangedError
          ? "ERASURE_STATE_CHANGED"
          : "ERASURE_FAILED";
    const failureMetadata: Record<string, unknown> = {
      targetUserId: target.id,
      reason,
      failureCode,
      failureStage:
        err instanceof ErasureStorageError
          ? "ATTACHMENT_STORAGE"
          : err instanceof ErasureStateChangedError
            ? "FINAL_STATE_RECHECK"
            : "ERASURE",
    };
    if (err instanceof ErasureStorageError) {
      failureMetadata.pendingAttachmentCount = err.pendingAttachmentCount;
      failureMetadata.failureReasons = err.failureReasons;
    }

    // The request event alone says that someone tried; this event says that
    // the attempt did not complete. Keep the failure evidence best-effort so
    // an audit-storage problem cannot hide the original operational error.
    try {
      await recordAuditEvent({
        userId: params.actor.userId,
        eventType: "ADMIN_USER_DELETION_FAILED",
        entityType: "User",
        entityId: target.id,
        metadata: failureMetadata,
        actorRole: params.actor.role,
        requestId: params.actor.requestId,
        ipAddress: params.actor.ipAddress,
        previousState: { isSuspended: target.isSuspended, accountClosed: false },
        newState: { isSuspended: target.isSuspended, accountClosed: false },
      });
    } catch (auditError) {
      logger.error(
        { auditError, targetUserId: target.id, actorUserId: params.actor.userId },
        "Admin account deletion failed and its failure audit row could not be written",
      );
    }

    if (err instanceof ErasureStorageError) {
      throw new AdminUserActionError(
        "ERASURE_STORAGE_FAILED",
        "Some uploaded files could not be erased. The account was left open so the cleanup can be retried.",
      );
    }
    if (err instanceof ErasureStateChangedError) {
      throw new AdminUserActionError(
        "ERASURE_STATE_CHANGED",
        "The account or administrator changed while the erasure was running. Review the current state before retrying.",
      );
    }
    throw err;
  }

  try {
    await recordAuditEvent({
      userId: params.actor.userId,
      eventType: "ADMIN_USER_DELETED",
      entityType: "User",
      entityId: target.id,
      metadata: {
        targetUserId: target.id,
        reason,
        performedAt: result.performedAt,
        retainedCategories: result.retained,
      },
      actorRole: params.actor.role,
      requestId: params.actor.requestId,
      ipAddress: params.actor.ipAddress,
      previousState: { isSuspended: target.isSuspended, accountClosed: false },
      newState: {
        isSuspended: true,
        accountClosed: true,
        personalDataErased: true,
      },
    });
  } catch (err) {
    // PRIVACY_DATA_ERASED was written by the erasure service immediately
    // before this event and carries the same reason and actor. Keep the
    // successful account closure successful if only the convenience event
    // could not be appended.
    logger.error(
      { err, targetUserId: target.id, actorUserId: params.actor.userId },
      "Admin account deletion completed but its completion audit row could not be written",
    );
  }

  return {
    id: target.id,
    accountClosed: true,
    performedAt: result.performedAt,
    retained: result.retained,
  };
}
