---
id: reviews
title: Reviews
audience: member
source: apps/backend/src/modules/reviews/review.service.ts; apps/backend/prisma/schema.prisma
last_reviewed: 2026-12-25
questions:
  - "Can I review a contract after it ends?"
  - "Who can leave a contract review?"
  - "Can both parties review the same contract?"
  - "When does a review become visible?"
  - "rate a contract review"
  - "contract review visible"
---
# Reviews

**Contract review** is how each party rates the other after a contract's milestones are released. A review carries a 1–5 star rating and an optional comment.

**Who can review.** Either party to the contract — the client reviews the freelancer, and the freelancer reviews the client. You can leave a review on a contract once a milestone has been released, and each party can submit one review of the other. Gig buyers can also review a completed gig order.

**When it becomes visible.** Reviews are double-blind: each party sees their own review immediately, and the counterparty's review only after both sides have submitted — or after fourteen days pass, when the daily reveal sweep publishes it.

**What cannot be done.** A member cannot review a contract they are not a party to, cannot review the same contract twice, and cannot review a contract whose milestones have not been released.

**Responding to a review.** Review responses exist in the data model, but there is no member-facing screen to submit a response through the web or Telegram app. If you need to respond to a review, contact Support.

**Review disputes.** A review can be disputed, but the dispute process is handled by staff — there is no self-service dispute button for members.
