---
id: staff-support-desk
title: Staff support desk
audience: staff
source: apps/backend/src/modules/chat/chat.service.ts; apps/backend/src/modules/sla/sla.service.ts
last_reviewed: 2026-12-25
questions:
  - "What is the support desk?"
  - "Who can handle support tickets?"
  - "How are support tickets assigned?"
  - "What are the support SLA targets?"
  - "Can guests open support tickets?"
  - "support desk staff role"
  - "support ticket SLA breach"
---
# Staff support desk

**The support desk** is where staff handle support conversations opened by members and guests. Staff with the `support.handle` permission open and resolve these tickets.

**Who can handle tickets.** Only staff with the `support.handle` permission — the SUPPORT role by default, and any role whose permission matrix includes it.

**Assignment.** Support tickets are assigned to the least-loaded available staff member. Staff see open support conversations (type `SUPPORT`, status `OPEN`) in their queue.

**SLA targets.** Two clocks run on each support conversation: first response (stops when staff first reply) and resolution (stops when the conversation is closed). Configured defaults are 24 hours for first response and 72 hours for resolution; staff see SLA clocks and breach status in the ops console.

**Guest tickets.** A guest can open a support ticket without an account. The guest thread carries a scoped token rather than a session, and the visitor's email address is contact information only — it is never used to look up or create a member account.

**Escalation to disputes.** If an issue is about work quality, money, or contract performance, it belongs in the dispute flow on the contract or milestone, not in general support. Support staff do not make binding financial or dispute decisions.

**What cannot be done.** Support staff cannot move money, release escrow, approve or reject KYC, close a dispute, suspend an account, or change a payment. Support staff never ask for a member's password.
