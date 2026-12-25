---
id: gigs-delivery-revision
title: Gig delivery and revisions
audience: member
source: apps/backend/src/modules/gigs/gig.service.ts; apps/frontend/src/SellerGigOrders.tsx
last_reviewed: 2026-12-25
questions:
  - "How does a seller deliver a gig order?"
  - "How many revisions does a gig package include?"
  - "Can the buyer request changes after delivery?"
  - "What happens when a gig order is accepted?"
  - "gig delivery revision"
  - "complete gig order"
---
# Gig delivery and revisions

**Gig delivery** is how the seller submits the completed work for a gig order. It moves the order toward review, and the buyer can accept it to release the escrow to the seller.

**Revisions.** Each package states how many revisions are included. The buyer may request a revision while the included revisions have not been used up. Every revision request is kept on the order so both sides can see what was asked.

**Acceptance.** Accepting the delivery releases the escrow to the seller less the platform fee, and the order moves to `COMPLETED`. If the buyer does not respond, the order may release automatically after the same review window a contract milestone uses.

**Cancellation.** Cancelling an order before the seller starts returns the money; after work has started, a cancellation is handled as a dispute and a mediator decides what is fair.

**Blocked — timing under review.** This article does not state how long the automatic-release window is for a gig order. The code and the Terms say one period; the FAQ says a different one (120-hour / 5-business-day). Until the sources agree, the auto-release period is not published here.

**What cannot be done.** The buyer cannot request more revisions than the package includes, and an order that is already released, disputed, or refunded cannot be re-delivered.
