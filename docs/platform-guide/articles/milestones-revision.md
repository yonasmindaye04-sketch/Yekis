---
id: milestones-revision
title: Requesting a revision on a milestone
audience: member
source: apps/backend/src/modules/escrow/escrow.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I request a revision?"
  - "Who can ask for a revision?"
  - "What happens to the milestone when a revision is requested?"
  - "Can the client release funds and ask for changes at the same time?"
  - "request revision milestone"
  - "revision request delivery"
---
# Requesting a revision on a milestone

**Requesting a revision** is how the client asks the freelancer to rework a submitted delivery instead of accepting and releasing it. The milestone stays in escrow and is not released.

**Who can request.** Only the client party of the contract, on a milestone that is `SUBMITTED_FOR_REVIEW`.

**What happens.** Rather than accepting, the client sends a revision request with the changes needed. The freelancer resubmits the deliverable, and the milestone returns to review. The client can then accept it, request another revision, or raise a dispute.

**What changes.** A revision keeps the money in escrow — it is not paid out while a revision is open. The deliverable is replaced with the resubmitted version.

**What cannot be done.** The freelancer cannot request a revision — only the client. A client cannot both release funds and request changes on the same submission; they must choose to accept (release) or ask for revisions.
