---
id: pipeline-board
title: Pipeline Board view
audience: member
source: DASHBOARD_CONTENTS_REFERENCE.md section 5.2
last_reviewed: 2026-12-25
questions:
  - "What is the Board in Pipeline?"
  - "What are the Board columns?"
  - "Can I show overdue milestones only?"
  - "board view kanban pipeline"
  - "pipeline board stages"
  - "milestone board columns"
---
# Pipeline Board view

**Board** groups your milestones by stage, like a kanban board. The columns are:

1. **Payment pending** — awaiting payment
2. **Escrow held** — funded and protected
3. **In progress** — work underway
4. **Ready for review** — delivery submitted
5. **Paid** — released to the freelancer
6. **In dispute / Refunded** — paused or returned — shown separately whenever disputed or refunded milestones exist, so disputed items never sit under awaiting payment.

**Controls.** Search, counterparty and contract dropdowns, an urgency filter, an **Overdue only** toggle, column-collapse rails, mobile stage tabs (small screens), and horizontal scroll controls. Opening a milestone shows a native inspector dialog.

**Empty state.** If you have no milestones, Board shows a single empty-state card with one primary action (**Post a job** for clients, **View your contracts** otherwise) and hides the columns, filters, and scroll hints.

**What cannot be done.** You cannot move a milestone between columns by dragging it; the stage changes only when you or the platform acts on the milestone (fund, submit, release, dispute).
