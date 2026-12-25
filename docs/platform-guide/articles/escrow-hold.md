---
id: escrow-hold
title: Administrative hold on escrow
audience: member
source: apps/backend/src/modules/escrow/escrow.service.ts
last_reviewed: 2026-12-25
questions:
  - "Why is my escrow on hold?"
  - "Who can place an escrow hold?"
  - "Does a hold take the money?"
  - "Can I release a milestone while it is on hold?"
  - "escrow hold frozen"
  - "administrative hold escrow"
---
# Administrative hold on escrow

**An escrow hold** is a staff action that freezes a milestone's release while a risk or compliance question is open. It is not something a member can place or lift.

**What it does.** A hold stops the release of the milestone but does not take the money — it stays in escrow until the hold is lifted or a dispute decides the outcome. Both placing and lifting a hold are recorded in the audit trail.

**Who can place it.** Staff with the appropriate compliance permission only. A member cannot request or remove a hold directly.

**Effect on release.** While a hold is active, the milestone cannot be released to the freelancer, even if the client would otherwise accept it. The hold must be lifted first.

**What cannot be done.** A member cannot place, lift, or appeal an escrow hold through the app. A hold is a staff-level compliance action, not a payment cancellation.
