---
id: proposals-submit
title: Submitting a proposal
audience: member
source: apps/backend/src/modules/jobs/proposals.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I send a proposal on a job?"
  - "Who can submit a proposal?"
  - "What goes in a proposal?"
  - "Can I attach files to a proposal?"
  - "Can I propose twice on the same job?"
  - "submit proposal bid"
  - "proposal attachment"
---
# Submitting a proposal

**Submitting a proposal** is how a freelancer bids on an open job. It carries a cover letter, a quoted amount in ETB, an estimated number of days, and optional attachments such as a CV or work samples.

**Who can submit.** Only freelancer accounts (`FREELANCER` or `BOTH`) who are identity-verified. A freelancer cannot bid on their own job posting, and can only propose while the job is `OPEN`.

**Attachments.** Proposal attachments are uploaded first and attached by storage path. Only the freelancer who sent the proposal and the client who posted the job can open them; the bytes stream through the app after an authorization check.

**One proposal per freelancer per job.** The platform rejects a second proposal on the same job ("You already have an active proposal on this job."). A proposal can be withdrawn while it is still `SUBMITTED` or `SHORTLISTED`.

**What happens after submitting.** The posting client is notified. The proposal sits as `SUBMITTED` until the client shortlists, accepts, or rejects it. Accepting it closes the other proposals, moves the job to `IN_PROGRESS`, and creates a contract.

**What cannot be done.** A client cannot submit a proposal on their own job, and a freelancer cannot propose on a job that is no longer open.
