// === IMPORTS ===
import type { NextFunction, Response } from "express";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";

// === PERMISSION KEYS ===
/**
 * Granular admin permissions. Keys are `domain.action` strings.
 *
 * Action verbs follow a fixed ladder — VIEW < CREATE < EDIT < APPROVE < EXECUTE < MANAGE.
 * Adding a new key requires adding it to at least one role in ROLE_PERMISSIONS below,
 * otherwise nothing grants it.
 */
export const PERMISSIONS = [
  "dashboard.view",
  "users.view",
  "users.suspend",
  // Targeted, auditable communication with one member. This is deliberately
  // separate from broadcast publishing: it cannot fan out to an audience.
  "users.message",
  // Compliant account erasure/closure. Held only by full-access roles because
  // it closes an account and changes its legal retention state.
  "users.delete",
  "profiles.moderate",
  "gigs.moderate",
  "featured.manage",
  "bot.manage",
  "kyc.review",
  "topups.review",
  "tms.review",
  "support.handle",
  "disputes.view",
  "disputes.mediate",
  "disputes.resolve",
  // Declared ahead of Phase 2+ so the matrix is complete from day one:
  "contracts.view",
  "escrow.view",
  "escrow.freeze",
  "escrow.release",
  "payments.view",
  "payouts.view",
  "payouts.settle",
  "ledger.view",
  "reconciliation.view",
  "reports.view",
  "receipts.view",
  "monitoring.view",
  "audit.view",
  "admins.manage",
  "settings.manage",
  // Opening a data-breach incident revokes live sessions and starts the
  // PDPP 72-hour ECA notification clock. Compliance roles own it.
  "incidents.manage",
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number];

export type AdminRole =
  | "SUPER_ADMIN"
  | "ADMIN" // legacy super-equivalent — kept for backward compatibility
  | "OPERATIONS_ADMIN"
  | "FINANCE_ADMIN"
  | "DISPUTE_MEDIATOR"
  | "COMPLIANCE_ADMIN"
  | "COMPLIANCE_OFFICER" // legacy — mapped to the same compliance surface
  | "SUPPORT";

const ALL = PERMISSIONS.slice();

const SUPPORT_SET: readonly PermissionKey[] = [
  "dashboard.view",
  "users.view",
  "users.message",
  "support.handle",
];

const COMPLIANCE_SET: readonly PermissionKey[] = [
  "dashboard.view",
  "users.view",
  "users.message",
  "kyc.review",
  "profiles.moderate",
  "tms.review",
  "support.handle",
  "disputes.view",
  "disputes.mediate",
  "monitoring.view",
  // Preserved from the legacy guard: compliance staff previously read audit
  // logs via requireStaffRole("ADMIN", "COMPLIANCE_OFFICER").
  "audit.view",
  // Compliance officers review manual top-up receipts today (requireStaffRole
  // ("COMPLIANCE_OFFICER", "ADMIN") in topup.routes.ts) — keep that power.
  "topups.review",
  // Opening a breach incident: containment, staff/user notification and the
  // ECA notification clock all start from here.
  "incidents.manage",
];

// === ROLE → PERMISSION MATRIX ===
export const ROLE_PERMISSIONS: Record<AdminRole, readonly PermissionKey[]> = {
  SUPER_ADMIN: ALL,
  // Legacy full-access accounts keep working until migrated to SUPER_ADMIN.
  ADMIN: ALL,
  OPERATIONS_ADMIN: [
    "dashboard.view",
    "users.view",
    "users.suspend",
    "users.message",
    "contracts.view",
    "escrow.view",
    "payments.view",
    "payouts.view",
    "payouts.settle",
    "disputes.view",
    "support.handle",
    "monitoring.view",
    "receipts.view",
  ],
  // Finance sees money state everywhere but cannot release or suspend.
  FINANCE_ADMIN: [
    "dashboard.view",
    "users.view",
    "payments.view",
    "escrow.view",
    "payouts.view",
    "payouts.settle",
    "ledger.view",
    "reconciliation.view",
    "reports.view",
    "receipts.view",
    "audit.view",
  ],
  // Mediator decides disputes; financial release approval stays with
  // OPERATIONS_ADMIN/SUPER_ADMIN in later phases.
  DISPUTE_MEDIATOR: [
    "dashboard.view",
    "users.view",
    "contracts.view",
    "disputes.view",
    "disputes.mediate",
    "disputes.resolve",
  ],
  COMPLIANCE_ADMIN: COMPLIANCE_SET,
  COMPLIANCE_OFFICER: COMPLIANCE_SET,
  SUPPORT: SUPPORT_SET,
};

// === HELPERS ===
export function hasPermission(
  staffRole: string | null | undefined,
  key: PermissionKey,
): boolean {
  if (!staffRole) return false;
  const set = ROLE_PERMISSIONS[staffRole as AdminRole];
  return set ? set.includes(key) : false;
}

// === MIDDLEWARE ===
/**
 * Permission-scoped guard. Re-reads staffRole from the database on every
 * request (never trusts the JWT, which can be stale after a role change) and
 * refuses with 403 PERMISSION_DENIED when the role lacks the permission key.
 *
 * Use requireStaffRole() for coarse "any staff" gating and requirePermission()
 * for sensitive surfaces (financials, admin management, audits).
 */
export function requirePermission(key: PermissionKey) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Unauthenticated" });

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { staffRole: true },
    });

    if (!user || !hasPermission(user.staffRole, key)) {
      return res
        .status(403)
        .json({ error: "PERMISSION_DENIED", required: key });
    }

    // The authorization decision and the audit attribution must describe the
    // same role. The session check already refreshed the role, but a role
    // change can land between that read and this one; copy the role that was
    // actually authorised onto the request so a deletion audit cannot claim
    // a different role from the one that passed the guard.
    req.user.staffRole = user.staffRole;
    next();
  };
}

/** All staff roles — used for validation of role-change inputs. */
export const STAFF_ROLES: readonly string[] = Object.keys(ROLE_PERMISSIONS);
