---
id: staff-audit-log
title: Staff audit log
audience: staff
source: apps/backend/src/modules/admin/permissions.ts
last_reviewed: 2026-12-25
questions:
  - "What is the audit log?"
  - "Who can view the audit log?"
  - "What does an audit entry record?"
  - "How long are audit entries retained?"
  - "Can an audit entry be edited or deleted?"
  - "audit log staff compliance"
---
# Staff audit log

**The audit log** is the append-only record of every staff decision and every money movement on Yekis. Staff with the `audit.view` permission can read it.

**Who can view.** Staff with the `audit.view` permission — FINANCE_ADMIN and COMPLIANCE_ADMIN / COMPLIANCE_OFFICER by default, and any role whose matrix includes it.

**What an entry records.** Each audit entry records the actor, the action, the previous and new state, the amount (where there is one), the request id, and the address the request came from. Permission re-checks copy the actual authorized role onto the request so an audit entry cannot claim a different role from the one that passed the guard.

**Retention.** Audit rows are retained for ten years and are purged only by a controlled routine, so an approval can still be explained years later.

**Immutability.** Audit entries are append-only. They are not edited or deleted, and resolving a reconciliation exception or any other action writes its own entry rather than altering an earlier one.

**What cannot be done.** A member cannot see the audit log. Staff cannot edit or remove an existing audit entry.
