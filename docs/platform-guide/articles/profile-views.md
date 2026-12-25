---
id: profile-views
title: Profile views
audience: member
source: apps/backend/src/modules/profiles/profile.service.ts
last_reviewed: 2026-12-25
questions:
  - "Can I see who viewed my profile?"
  - "How many times has my profile been viewed?"
  - "Do profile views show my name to the viewer?"
  - "profile view count"
  - "who viewed my profile"
  - "profile views last 30 days"
---
# Profile views

**Profile views** track how many times your profile has been opened. A freelancer can see how many times their profile was opened in the last thirty days.

**What is recorded.** A view records the profile owner, the viewer (if signed in), and the source of the view. If you view your own profile, it is not counted as a view.

**Anonymous viewing.** A viewer who is not signed in does not have a user ID recorded — the view still counts toward your total but has no viewer attached.

**What cannot be done.** You cannot see the names of anonymous viewers, and you cannot see a full list of individual viewers — only the count and, where available, the source.
