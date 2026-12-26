---
id: linked-accounts
title: Linked accounts (email and Telegram)
audience: member
source: SYSTEM_DESIGN.md section 3.1; apps/frontend/src/SettingsWorkspace.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I connect my email to my account?"
  - "How do I link Telegram to Yekis?"
  - "Can I link two accounts together?"
  - "linked accounts telegram email"
  - "connect telegram settings"
  - "verify email address account"
---
# Linked accounts (email and Telegram)

**Linked accounts** are extra ways to prove you own your account and to sign in, managed from Settings.

**Email.** You can prove the email address already on your account with a one-time six-digit code sent to it. This is separate from sign-up: the address comes from your signed-in account, never from a request you type in, so you cannot request a code for someone else's inbox. Once verified, the address receives receipts, reset links, and security notices.

**Telegram.** You connect Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can deliver notifications and open the web app. Telegram is a notification and convenience channel — it never replaces a password or a withdrawal confirmation.

**No merging.** Linking adds a way in; it never merges two accounts into one. Two accounts are never combined, and an account with activity cannot be claimed through a link.
