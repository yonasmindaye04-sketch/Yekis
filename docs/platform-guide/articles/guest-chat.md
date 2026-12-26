---
id: guest-chat
title: Guest chat
audience: member
source: apps/backend/src/modules/chat/chat.service.ts
last_reviewed: 2026-12-25
questions:
  - "Can I contact support without an account?"
  - "What is guest chat?"
  - "Does a guest chat create an account?"
  - "signed out visitor support"
  - "contact support without signing in"
  - "guest support email"
---
# Guest chat

**Guest chat** lets a signed-out visitor contact Yekis support without creating an account. It is for people who need help before they sign up or sign in.

**No account lookup.** The email address a visitor types is contact information, not an account key. The platform never looks up or creates a user account from that address — it is stored on the conversation and read by staff only.

**Scoped token.** A guest thread carries a scoped token rather than a session, so the visitor can continue the conversation without signing in.

**What cannot be done.** A guest cannot access member-only screens (wallet, contracts, milestones) and cannot take money-related actions. If you need to do anything with your account or your money, you must sign in first.
