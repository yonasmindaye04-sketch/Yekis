---
id: account-signin
title: Signing in
audience: member
source: apps/frontend/src/App.tsx; SYSTEM_DESIGN.md section 3.1
last_reviewed: 2026-12-25
questions:
  - "How do I sign in to Yekis?"
  - "Can I sign in with a phone number?"
  - "Can I sign in with Telegram?"
  - "What happens after too many failed sign-in attempts?"
  - "sign in login"
  - "sign in with phone or email"
  - "too many failed attempts"
---
# Signing in

**Sign-in** accepts an email address or a phone number plus your password. The sign-in field takes either, so you can type `0911223344`, `251911223344`, or `+251911223344` and reach the same account. Passwords must be at least 10 characters.

**Failed-attempt limit.** Sign-in is capped at 10 requests per 15 minutes per IP address. Only wrong passwords count against the limit; a successful sign-in refunds the attempt. If you exceed it, you are told there were too many failed attempts and must wait for the window to expire before trying again.

**Telegram.** If you opened the Telegram Mini App and the server can verify Telegram, you can sign in with **Telegram Login** without retyping a password. If the server cannot verify Telegram here, you are offered the phone/email and password path instead.

**Federated sign-in.** Google, Apple, and Facebook sign in through an existing password account. If the address already has a password, the provider must be linked from Settings by someone already signed in — a provider sign-in never takes over a password account.

After you sign in, a session is created. If you are new, you are sent to complete your profile and verification.
