---
id: gigs-order
title: Ordering a gig
audience: member
source: apps/backend/src/modules/gigs/gig.service.ts; apps/frontend/src/GigOrders.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I order a gig?"
  - "Who can order a gig?"
  - "When is a gig order paid?"
  - "Can I order a gig without being verified?"
  - "order gig package"
  - "gig order escrow"
---
# Ordering a gig

**Ordering a gig** is how a client buys a freelancer's listed package. Choosing a package creates an order that is funded from the buyer's wallet into escrow before the work starts.

**Who can order.** A client account (`CLIENT` or `BOTH`) that is identity-verified. Verification is required before money-related actions such as ordering a gig.

**What happens.** The order is created in `PENDING_PAYMENT`, then funded so the escrow state moves to `ESCROW_HELD`. The seller delivers against the order, and the buyer can request a revision (up to the number included in the package) before accepting.

**Acceptance.** Accepting the delivery releases the escrow to the seller less the platform fee. If the buyer does not respond, the order may release automatically after the same review window a contract milestone uses.

**What cannot be done.** You cannot order on a gig that is not ACTIVE, and you cannot order without identity verification.
