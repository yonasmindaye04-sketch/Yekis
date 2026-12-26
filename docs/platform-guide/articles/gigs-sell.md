---
id: gigs-sell
title: Publishing and selling a gig
audience: member
source: apps/backend/src/modules/gigs/gig.service.ts; apps/frontend/src/GigSellerDashboard.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I create a gig?"
  - "Who can publish a gig?"
  - "Is a new gig live right away?"
  - "Who approves a gig for publication?"
  - "publish gig freelancer"
  - "gig moderation draft"
---
# Publishing and selling a gig

**Publishing a gig** is how a freelancer lists a ready-made service package for clients to order. A freelancer creates the gig with one to three packages, each with a price in ETB, delivery days, and included revisions.

**Who can sell.** Only freelancer accounts (`FREELANCER` or `BOTH`) who are identity-verified.

**Draft first.** A new gig starts as `DRAFT` and is not live. Only a staff member with gig-moderation permission can publish it (set it to `ACTIVE`). A submitted gig is not yet public until staff approve it.

**Editing a published gig.** Editing an ACTIVE gig creates a moderation event for the changed content. A gig that is edited after an order does not change that order.

**Statuses.** A gig can be ACTIVE (public), DRAFT (not live), REJECTED (not approved; the freelancer can edit and publish again), PAUSED, or ARCHIVED.

**What cannot be done.** A freelancer cannot self-publish — a gig stays in DRAFT until staff approve it. Only ACTIVE gigs can be ordered by clients.
