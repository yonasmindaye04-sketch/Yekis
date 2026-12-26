---
id: staff-roles-permissions
title: Staff roles and permissions
audience: staff
source: apps/backend/src/modules/admin/permissions.ts
last_reviewed: 2026-12-25
questions:
  - "What staff roles exist on Yekis?"
  - "What permissions does each staff role have?"
  - "Can a staff member change their own role?"
  - "How are staff permissions checked?"
  - "Who creates staff accounts?"
  - "staff role permission matrix"
  - "can support suspend a user"
---
# Staff roles and permissions

**Staff roles** determine what an operations team member can see and do in the operations console. Permissions are granted by role, and the console hides any screen the role cannot open.

**Roles.** Seven roles exist: SUPER_ADMIN, ADMIN (legacy, full access), OPERATIONS_ADMIN, FINANCE_ADMIN, DISPUTE_MEDIATOR, COMPLIANCE_ADMIN, COMPLIANCE_OFFICER (legacy, same surface as COMPLIANCE_ADMIN), and SUPPORT (limited to the support desk).

**Permission model.** Permissions are `domain.action` keys (for example, `kyc.review`, `disputes.mediate`, `payouts.settle`, `audit.view`). They follow a fixed ladder — VIEW, CREATE, EDIT, APPROVE, EXECUTE, MANAGE. A permission grants nothing unless it is assigned to at least one role in the role-to-permission matrix.

**Role highlights.**
- **SUPPORT**: dashboard, user view, user messaging, support ticket handling only.
- **DISPUTE_MEDIATOR**: dashboard, user view, contracts, dispute view, mediation, dispute resolution.
- **FINANCE_ADMIN**: dashboard, user view, payments, escrow, payouts (view and settle), ledger, reconciliation, reports, receipts, audit. Finance sees money state everywhere but cannot release escrow or suspend accounts.
- **OPERATIONS_ADMIN**: dashboard, users, messaging, contracts, escrow, payments, payouts (view and settle), disputes, support, monitoring, receipts.
- **COMPLIANCE_ADMIN / COMPLIANCE_OFFICER**: dashboard, users, messaging, KYC review, profile moderation, transaction monitoring, disputes view/mediate, monitoring, audit, top-up review, incidents.
- **SUPER_ADMIN / ADMIN**: all permissions.

**How permissions are enforced.** The guard re-reads the staff role from the database on every request — it never trusts a possibly-stale JWT. A refused request returns 403 PERMISSION_DENied with the required permission key.

**Staff accounts.** Staff accounts are created by the startup bootstrap, never through a public route. There is no public staff sign-up.

**What cannot be done.** A member cannot hold a staff role on their member account, and staff permissions cannot be self-assigned. Finance cannot suspend users or release escrow; support cannot moderate profiles or publish gigs.
