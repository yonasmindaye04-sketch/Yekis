---
id: milestones-release
title: Accepting and releasing a milestone
audience: member
source: apps/backend/src/modules/escrow/escrow.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
blocked: true
questions:
  - "How do I release a milestone payment?"
  - "Who can accept a delivery and release funds?"
  - "What happens if the client does not respond?"
  - "Does raising a dispute stop the release?"
  - "release milestone payment"
  - "accept delivery release funds"
---
# Accepting and releasing a milestone

**Releasing a milestone** pays the freelancer from escrow after the client accepts the delivery. It is the step that moves money from escrow to the freelancer's wallet, less the platform fee and provider fee.

**Who can release.** Only the client party, and only when the milestone is `SUBMITTED_FOR_REVIEW`. The client confirms acceptance in an "Accept Delivery & Release Funds" step showing the release amount before confirming.

**What happens.** On explicit acceptance, the milestone moves to `RELEASED`, the freelancer's wallet is credited, and any scheduled automatic-release timer is cancelled.

**Automatic release.** If the client takes no action after the delivery is submitted, the milestone may release automatically once a window elapses — unless a dispute is raised first, which stops the automatic-release clock. A hold placed by staff also blocks release.

**Blocked — timing under review.** This article does not state how long the automatic-release window is. The code and the Terms say one period; the FAQ and the service-agreement template say a different one (120-hour / 5-business-day). Until the sources agree, the auto-release period is not published here, and this article is blocked from publishing that timing.

**What cannot be done.** The freelancer cannot release their own milestone, and a milestone on an active administrative escrow hold cannot be released until the hold is lifted.
