---
id: milestones-delivery
title: Submitting a milestone delivery
audience: member
source: apps/backend/src/modules/escrow/escrow.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
blocked: true
questions:
  - "How do I submit a delivery?"
  - "Who can submit a milestone deliverable?"
  - "What happens after I submit my delivery?"
  - "Can I submit a delivery before the milestone is funded?"
  - "submit delivery milestone"
  - "deliver work milestone"
---
# Submitting a milestone delivery

**Submitting a delivery** is how the freelancer marks work as done for a funded milestone. It moves the milestone from `ESCROW_HELD` (or `WORK_IN_PROGRESS`) to `SUBMITTED_FOR_REVIEW` and notifies the client to review it.

**Who can submit.** Only the freelancer party of the contract. The milestone must be funded (`ESCROW_HELD`) or in progress; a milestone that has not been funded cannot receive a delivery.

**What happens.** The freelancer attaches the deliverable (a file link and/or content). The client is notified that a milestone is ready for review. From there, the client can accept it and release funds, or raise a dispute.

**Blocked — timing under review.** This article does not state how long the client has to review before automatic release. The code and the Terms say one period; the FAQ and the service-agreement template say a different one (120-hour / 5-business-day). Until the sources agree, the review-window length is not published here, and this article is blocked from publishing that timing.

**What cannot be done.** The client cannot submit a delivery on the freelancer's behalf, and a delivery cannot be submitted for a milestone that is not funded or is already released, disputed, or refunded.
