---
id: gigs-browse
title: Browsing gigs and packages
audience: member
source: apps/backend/src/modules/gigs/gig.service.ts; apps/frontend/src/GigMarketplace.tsx
last_reviewed: 2026-12-25
questions:
  - "What is a gig?"
  - "Where do I find gigs to buy?"
  - "Can I see draft gigs?"
  - "How are gigs priced?"
  - "browse gigs marketplace"
  - "gig package tiers"
---
# Browsing gigs and packages

**Browsing gigs** is how a client finds ready-made service packages a freelancer has listed. A gig is sold as one to three packages, each with a price in ETB, a delivery time, and a number of included revisions.

**What appears.** Only `ACTIVE` gigs show in the public marketplace. Draft, rejected, paused, or archived gigs do not appear to buyers. A freelancer's own drafts are visible only to that freelancer.

**Packages.** Each package states its tier, price, delivery days, and revisions included. The buyer chooses a package before ordering, and the price shown on the order is the price charged.

**Search and filters.** Gigs can be found through the marketplace search and narrowed by category and rating. Only published gigs and verified-visible freelancer profiles appear in public search.

**What cannot be done.** A client cannot order a package on a gig that is not ACTIVE, and a buyer cannot negotiate a gig's package price outside the listed options.
