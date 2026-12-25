---
id: staff-risk-fraud
title: Staff risk and fraud queue
audience: staff
source: apps/backend/src/modules/admin/permissions.ts; apps/backend/src/modules/tms/tms.service.ts
last_reviewed: 2026-12-25
questions:
  - "What is the risk and fraud queue?"
  - "Who can review transaction flags?"
  - "What flag types exist?"
  - "What are the flag statuses?"
  - "What is the TMS filing window?"
  - "risk fraud staff queue"
  - "transaction monitoring staff"
---
# Staff risk and fraud queue

**The risk and fraud queue** is where staff review transaction-monitoring flags raised by automated rules. Staff with the `tms.review` permission work this queue, and `monitoring.view` covers system health and monitoring screens.

**Who can review.** Staff with the `tms.review` permission — COMPLIANCE_ADMIN / COMPLIANCE_OFFICER by default, and any role whose matrix includes it.

**Flag types.** Transaction flags are typed: STRUCTURING, VELOCITY, PASS_THROUGH, WALLET_MISMATCH, and STAFF_FLAGGED.

**Flag statuses.** PENDING_REVIEW, STR_FILED (suspicious-transaction report filed), and DISMISSED.

**Filing window.** Transaction monitoring flags carry a 24-hour filing window (configurable via `TMS_STR_FILING_SLA_HOURS`). Staff review and either file or dismiss each flag.

**What staff see.** Flag details, the related entity, and review notes. Reviewing a flag writes an audit entry recording the actor, action, and outcome.

**What cannot be done.** A member cannot see or influence the risk queue. Staff cannot dismiss a flag without recording a decision, and every flag decision is audited.
