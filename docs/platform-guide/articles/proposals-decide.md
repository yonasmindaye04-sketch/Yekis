---
id: proposals-decide
title: Deciding on a proposal (shortlist, accept, reject)
audience: member
source: apps/backend/src/modules/jobs/proposals.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I accept a proposal?"
  - "What is shortlisting a proposal?"
  - "Can I reject a proposal?"
  - "What happens when I accept a proposal?"
  - "accept reject shortlist proposal"
  - "proposal decision"
---
# Deciding on a proposal (shortlist, accept, reject)

**Deciding on a proposal** is the posting client's choice on each bid: shortlist, accept, or reject. Only the client who posted the job can decide.

**Shortlist.** Marks a proposal as `SHORTLISTED` as a candidate. A freelancer can be shortlisted on multiple jobs; shortlisting does not close the job or the other proposals.

**Accept.** Marks the proposal `ACCEPTED`, rejects every other `SUBMITTED` or `SHORTLISTED` proposal on the job, and moves the job to `IN_PROGRESS`. A contract is then created for both parties to sign. Accepting twice is safe: a retry returns the existing contract rather than creating a duplicate.

**Reject.** Marks the proposal `REJECTED`. The freelancer is notified that the proposal was declined.

**What changes after accepting.** The job becomes `IN_PROGRESS` and its scope is locked into a contract. Work and escrow funding begin only after both parties sign the contract.

**What cannot be done.** Only the posting client can decide. A proposal that is already `ACCEPTED` or `REJECTED` cannot be decided again, and a withdrawn proposal cannot be revived.
