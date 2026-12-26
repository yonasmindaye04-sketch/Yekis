---
id: staff-dispute-queue
title: Staff dispute queue
audience: staff
source: apps/backend/src/modules/disputes/dispute.service.ts; apps/backend/src/modules/sla/sla.service.ts
last_reviewed: 2026-12-25
questions:
  - "What is the dispute queue?"
  - "Who can work the dispute queue?"
  - "What are the dispute stages?"
  - "What are the dispute SLA targets?"
  - "What are the possible dispute outcomes?"
  - "Can staff see internal notes?"
  - "dispute queue staff mediation"
---
# Staff dispute queue

**The dispute queue** is where staff manage contested milestones and gig orders. Staff with dispute permissions view, mediate, and resolve disputes.

**Who can work the queue.** `disputes.view` to see disputes, `disputes.mediate` to mediate, and `disputes.resolve` to record a final resolution. The DISPUTE_MEDIATOR role holds these by default.

**Stages.** A dispute moves: STAGE_1_NEGOTIATION (parties settle directly), STAGE_2_EVIDENCE (both sides submit statements and evidence), STAGE_3_MEDIATION (staff mediator reviews and decides), STAGE_4_ARBITRATION (staff award), RESOLVED. A member cannot skip stages or force arbitration directly.

**SLA targets.** Dispute first response (mediator recommendation) defaults to 3 business days; resolution defaults to 7 business days. Business days run Monday to Saturday. Staff see SLA clocks and breach status in the ops console.

**Outcomes.** The recorded resolution is one of: release to the freelancer, refund to the client, or partial split. Partial split settlement is disabled by default and only available when operations has enabled it (`PARTIAL_SPLIT_ENABLED`).

**Evidence and holds.** Either party can add evidence at any stage. Raising a dispute freezes the automatic-release clock on the milestone or order, so the money stays in escrow until the dispute is decided. Staff internal notes are not shown to the parties.

**What cannot be done.** Staff cannot release funds before the dispute stage is settled, and a resolved dispute cannot be re-opened through the app.
