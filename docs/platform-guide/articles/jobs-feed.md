---
id: jobs-feed
title: Finding open jobs in the feed
audience: member
source: apps/backend/src/modules/jobs/jobs.service.ts; apps/frontend/src/WorkflowWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "Where do I find open jobs?"
  - "How do I get work?"
  - "Can I filter jobs by category, budget or deadline?"
  - "Why do I only see jobs that match my skills?"
  - "Can I still see a job I already proposed on?"
  - "job feed open jobs"
  - "filter jobs category budget"
---
# Finding open jobs in the feed

**The job feed** lists open briefs that freelancers can browse and bid on. Newest briefs appear first.

**Who can see it.** Freelancer accounts (`FREELANCER` or `BOTH`). Clients see their own posted jobs separately under "Your open jobs".

**Filters.** The feed can be narrowed by category, budget, and deadline, and searched by keyword. Only `OPEN` briefs appear; a closed, awarded, or cancelled brief leaves the feed.

**Skill matching.** Briefs whose category matches the freelancer's skills are ranked first. A freelancer with high profile completeness (80% or more) also sees the remaining open briefs below the matches. A freelancer with no skills added yet gets the plain recent list and is prompted to add skills.

**Already proposed.** If a freelancer has already proposed on a brief, they still see it, marked with the status of their proposal.

**What cannot be done.** You cannot apply to a job that is no longer open, and you cannot see another member's private job postings.
