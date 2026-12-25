---
id: contracts-review
title: Reviewing a completed contract
audience: member
source: apps/backend/src/modules/reviews/review.service.ts; apps/backend/prisma/schema.prisma
last_reviewed: 2026-12-25
questions:
  - "Can I review a contract after it ends?"
  - "Who can leave a contract review?"
  - "Can both the client and freelancer review the same contract?"
  - "When does a review become visible?"
  - "rate a contract review"
  - "contract review visible"
---
# Reviewing a completed contract

**Contract review** is how each party rates the other after a contract's milestones are released. A review carries a 1–5 star rating and an optional comment.

**Who can review.** Either party to the contract — the client reviews the freelancer, and the freelancer reviews the client. A review can only be written once a milestone has been released, and each party can submit one review of the other.

**When it becomes visible.** Reviews are double-blind: each party sees their own review immediately, and the counterparty's review only after both sides have submitted (or after the reveal window passes).

**What cannot be done.** A member cannot review a contract they are not a party to, cannot review the same contract twice, and cannot review a contract whose milestones have not been released.
