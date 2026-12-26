---
id: staff-profile-reports
title: Staff profile reports queue
audience: staff
source: apps/backend/src/modules/profiles/profile.service.ts
last_reviewed: 2026-12-25
questions:
  - "What is the profile reports queue?"
  - "Who can review profile reports?"
  - "What reasons can a profile be reported for?"
  - "What are the report statuses?"
  - "Can the reporter see the outcome?"
  - "profile report staff moderation"
---
# Staff profile reports queue

**The profile reports queue** is where staff review reports that a profile breaks the acceptable-use rules. Staff with the `profiles.moderate` permission work this queue.

**Who can review.** Staff with the `profiles.moderate` permission — COMPLIANCE_ADMIN / COMPLIANCE_OFFICER by default, and any role whose matrix includes it.

**Report reasons.** A profile can be reported for: FAKE_IDENTITY, OFFENSIVE_CONTENT, OFF_PLATFORM_CONTACT, MISLEADING_SKILLS, SPAM, or OTHER. The reporter provides details explaining the problem.

**Report statuses.** PENDING, UNDER_REVIEW, RESOLVED_NO_ACTION, RESOLVED_PROFILE_HIDDEN, RESOLVED_PROFILE_BANNED. Staff record a decision and staff notes for each report.

**Reporter visibility.** The member who made the report cannot see the report's status or outcome. Reports are reviewed internally by staff.

**What cannot be done.** A member cannot see another member's reports, cannot force a particular outcome by reporting repeatedly, and cannot view staff moderation notes.
