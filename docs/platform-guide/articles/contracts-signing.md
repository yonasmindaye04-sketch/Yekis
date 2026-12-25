---
id: contracts-signing
title: Signing the contract
audience: member
source: apps/backend/src/modules/contracts/contracts.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I sign a contract?"
  - "Who must sign before work starts?"
  - "What is the Service Agreement?"
  - "Can I fund a milestone before signing?"
  - "sign contract agreement"
  - "contract fully executed"
---
# Signing the contract

**Signing the contract** is the mutual acceptance of the Service Agreement created from the accepted proposal. Both the client and the freelancer must accept before escrow funding can begin.

**How it works.** When a proposal is accepted, a contract is created with a Service Agreement (a PDF generated from the accepted proposal's scope, price, and milestones). Each party independently accepts — the client records `clientAcceptedAt`, the freelancer records `freelancerAcceptedAt`. The contract is fully executed only when both timestamps are present.

**Why both must sign.** The escrow module checks that both parties have accepted before allowing a milestone to be funded. A client cannot fund a milestone, and a freelancer should not start work, until the contract is fully executed.

**The agreement document.** The Service Agreement PDF is stored against the contract. If the first upload fails, the document is regenerated on download, so a missing PDF never makes the contract invisible.

**What cannot be done.** Neither party can unilaterally consider the contract signed — each acceptance is recorded separately. Work should not start, and escrow should not be funded, before both sides have accepted.
