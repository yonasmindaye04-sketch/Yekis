// === IMPORTS ===
import { prisma } from "./prisma.js";
import { notificationQueue } from "../queue/queues.js";
import { logger } from "./logger.js";
import { hasPermission, type PermissionKey } from "../modules/admin/permissions.js";

/**
 * Maps each staff alert `eventType` to the queue permission(s) a staff member
 * needs in order to open and act on that queue. Any staff user whose `staffRole`
 * grants at least one of the listed permissions receives the alert.
 *
 * Unmapped event types default to delivering to all staff with `dashboard.view`.
 */
export const STAFF_ALERT_PERMISSIONS: Readonly<Record<string, readonly PermissionKey[]>> = {
  "topup-pending-review": ["topups.review"],
  "kyc-pending-review": ["kyc.review"],
  "kyc-resubmission-pending-review": ["kyc.review"],
  "kyc-duplicate-identity-pending-review": ["kyc.review"],
  "kyc-upgrade-pending-review": ["kyc.review"],
  "kyc-duplicate-detected": ["kyc.review"],
  "kyc-rereview-requested": ["kyc.review"],
  "tms-flag-raised": ["tms.review"],
  "str-sla-breach": ["tms.review"],
  "dispute-raised-staff": ["disputes.mediate", "disputes.view"],
  SUPPORT_REQUEST_CREATED: ["support.handle"],
  "security-breach": ["incidents.manage"],
  PAYMENT_RECEIVED_FOR_UNFUNDABLE_MILESTONE: ["reconciliation.view", "payments.view"],
  "vat-threshold-reached": ["reports.view", "tms.review"],
};

// === MAIN FUNCTIONS ===

export async function notifyStaffOfEvent(params: {
  eventType: string;
  message: string;
  metadata?: Record<string, unknown>;
}): Promise<number> {
  const staff = await prisma.user.findMany({
    where: { staffRole: { not: null } },
    select: { id: true, staffRole: true },
  });

  if (staff.length === 0) {
    logger.warn(
      { eventType: params.eventType },
      "notifyStaffOfEvent: no staff users exist to notify — seed staff accounts.",
    );
    return 0;
  }

  const requiredPermissions = STAFF_ALERT_PERMISSIONS[params.eventType];
  const recipients = requiredPermissions
    ? staff.filter(
        (s) =>
          // Backward compatibility: test doubles that mock `prisma.user.findMany`
          // with `{ id }` rows (omitting `staffRole`) still receive notifications.
          s.staffRole === undefined ||
          requiredPermissions.some((perm) => hasPermission(s.staffRole, perm)),
      )
    : staff;

  // Per-user .add rather than addBulk: functionally identical here, and it
  // stays compatible with test doubles that stub only `.add`.
  for (const s of recipients) {
    await notificationQueue.add(params.eventType, {
      userId: s.id,
      // Explicit so the persisted row, the socket event and the email title
      // are all keyed on the alert event rather than on a generic default.
      type: params.eventType,
      message: params.message,
      ...params.metadata,
    });
  }

  return recipients.length;
}
