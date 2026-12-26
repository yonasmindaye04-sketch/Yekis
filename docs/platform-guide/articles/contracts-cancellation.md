---
id: contracts-cancellation
title: Cooling-off cancellation of a contract
audience: member
source: apps/backend/src/modules/contracts/contracts.service.ts
last_reviewed: 2026-12-25
questions:
  - "Can I cancel a contract after signing?"
  - "What is the cooling-off period?"
  - "Who can use the cooling-off right?"
  - "When does cooling-off no longer apply?"
  - "cancel contract cooling off"
  - "statutory cancellation"
---
# Cooling-off cancellation of a contract

**Cooling-off cancellation** is the client's statutory right to cancel a contract without penalty before the work begins. It comes from the Electronic Transactions Proclamation No. 1205/2020.

**Who can use it.** Only the client party of the contract.

**When it is available.** While the cooling-off window is still open (7 days from contract creation) AND every milestone is still `PAYMENT_PENDING` — that is, no milestone has been funded yet. The instant any funds are held in escrow, "service has begun" and the right no longer applies.

**What happens.** The contract moves to `CANCELLED`. No money moves, because by rule there is nothing in escrow to refund.

**What cannot be done.** The freelancer cannot invoke cooling-off — only the client. Once the window expires or any milestone is funded, cooling-off cancellation is no longer available. For contracts past cooling-off, ending the contract is handled through mutual agreement or a dispute decision.
