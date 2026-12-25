---
id: jobs-detail
title: Job detail view
audience: member
source: apps/backend/src/modules/jobs/jobs.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I open a job's details?"
  - "What does the job detail page show?"
  - "Can I see who else has proposed on a job?"
  - "job detail page"
  - "view a job posting"
  - "can I see a closed job"
---
# Job detail view

**Job detail** shows the full brief for one open job: its title, description, category, budget range, deadline, and suggested milestones. A freelancer opens it to decide whether to submit a proposal.

**Who can see it.** Any signed-in member can view an open job's details. Proposals on the job are visible only to the posting client (who can see all proposals, sorted by profile completeness) and to the freelancer who submitted each one (who can see their own).

**Proposal actions.** From the job detail, the freelancer can submit a proposal; the posting client can shortlist, accept, or reject proposals, or withdraw the job while it is still open.

**What changes after accepting.** When the client accepts a proposal, every other proposal on the job is rejected, the job moves to `IN_PROGRESS`, and a contract is created for both parties to sign.

**What cannot be done.** A member cannot see proposals submitted by other freelancers on a job they did not post, and a closed or cancelled job leaves the feed so its detail is no longer reachable through browsing.
