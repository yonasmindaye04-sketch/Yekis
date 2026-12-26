---
id: jobs-posting
title: Posting a job
audience: member
source: apps/backend/src/modules/jobs/jobs.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I post a job?"
  - "Who can post a job?"
  - "Do I need to be verified to post a job?"
  - "What goes in a job brief?"
  - "Can I edit a job after posting it?"
  - "post a job brief"
  - "job posting locked"
---
# Posting a job

**Posting a job** creates an open brief that freelancers can see and bid on. It is the main way a client hires on Yekis.

**Who can post.** Only client accounts (role `CLIENT` or `BOTH`) can post jobs. A freelancer-only account cannot post. The member must be identity-verified before money-related actions such as posting a job.

**What a brief contains.** A title, a description, a category, a budget range in ETB, a deadline, and an optional suggested milestone plan. The suggested milestone plan must add up to an amount inside the advertised budget range, and no milestone due date may fall after the brief deadline.

**Where it appears.** A published brief is public the instant it is created and shows in the open-jobs feed. The client who posted it can edit it while it is still open, and can cancel it while no proposal has been accepted.

**What changes after posting.** Once a proposal is accepted, the job moves to `IN_PROGRESS` and its scope is part of a signed contract — it can no longer be edited from the job form. Changes after that belong in a formal change order, not an edit to the brief.

**What cannot be done.** A freelancer-only account cannot post. A job that already has an accepted proposal cannot be cancelled or edited. Editing is only possible while the job is `OPEN`.
