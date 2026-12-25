---
id: milestones-funding
title: Funding a milestone
audience: member
source: apps/backend/src/modules/escrow/escrow.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I fund a milestone?"
  - "Who can fund a milestone?"
  - "When does money go into escrow?"
  - "Can I fund a milestone before the contract is signed?"
  - "fund milestone escrow"
  - "milestone funding wallet"
---
# Funding a milestone

**Funding a milestone** moves the milestone's amount from the client's wallet into escrow, where it is held and protected until the work is delivered and accepted. It is not paid to the freelancer just because it was funded.

**Who can fund.** Only the client party of the contract. The contract must be fully executed — both parties must have accepted it — before any milestone can be funded.

**What happens.** The client's wallet is debited (including any platform fee and provider fee shown before the transaction), and the milestone moves to `ESCROW_HELD`. The money stays in escrow; the freelancer is credited only after delivery and acceptance (or the auto-release window).

**Before funding.** A confirmation shows the gross escrow amount, the client fee, and the total wallet debit before the client confirms. If the wallet lacks sufficient balance, the funding is rejected and no escrow is created.

**What cannot be done.** A freelancer cannot fund a milestone. A milestone that is already in a non-pending state (held, in progress, submitted, released, disputed, refunded) cannot be funded again, and funding is blocked while the milestone is on an administrative escrow hold.
