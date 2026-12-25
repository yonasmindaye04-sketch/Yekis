---
id: proposals-withdraw
title: Withdrawing a proposal
audience: member
source: apps/backend/src/modules/jobs/proposals.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I withdraw a proposal?"
  - "Can I take back a proposal I sent?"
  - "When can I no longer withdraw a proposal?"
  - "withdraw proposal bid"
  - "proposal withdrawn"
  - "withdraw shortlisted proposal"
---
# Withdrawing a proposal

**Withdrawing a proposal** lets a freelancer take back a bid they have not yet been decided on. Only the freelancer who sent the proposal can withdraw it.

**When it is allowed.** A proposal can be withdrawn while it is still `SUBMITTED` or `SHORTLISTED`. Once the client has accepted or rejected it, it can no longer be withdrawn.

**What changes after withdrawing.** The proposal moves to `WITHDRAWN`. The job remains open and the client can still accept another proposal. A withdrawn proposal cannot be revived.

**What cannot be done.** You cannot withdraw a proposal that has already been accepted or rejected, and you cannot withdraw someone else's proposal.
