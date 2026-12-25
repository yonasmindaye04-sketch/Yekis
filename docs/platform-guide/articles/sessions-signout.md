---
id: sessions-signout
title: Sessions and signing out
audience: member
source: SYSTEM_DESIGN.md section 3.1; apps/frontend/src/App.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I sign out of Yekis?"
  - "Can I sign out of all devices at once?"
  - "What is a session?"
  - "What if my account is compromised?"
  - "sign out session"
  - "sign out everywhere"
  - "compromised account"
---
# Sessions and signing out

**Signing in** creates a session with a short-lived access token and a refresh token. Settings shows your active sessions and can sign you out of all of them at once, which invalidates every token issued before that moment.

**Signing out.** Signing out clears your session and returns you to the sign-in screen.

**If your account is compromised.** Change your password and sign out of everywhere. That ends the intruder's access.

**What cannot be done.** Support cannot sign you out of a device for you, and you cannot see another person's sessions. Sessions belong to your account only.
