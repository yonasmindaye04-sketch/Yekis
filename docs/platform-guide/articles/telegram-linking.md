---
id: telegram-linking
title: Connecting Telegram
audience: member
source: apps/backend/src/modules/auth/telegram-code.service.ts; apps/backend/src/modules/bot/handlers/commands.ts
last_reviewed: 2026-12-25
questions:
  - "How do I connect Telegram to Yekis?"
  - "What does connecting Telegram do?"
  - "Can I sign in with Telegram?"
  - "link telegram account"
  - "connect telegram settings"
  - "telegram one-time link"
---
# Connecting Telegram

**Connecting Telegram** links your Telegram account to your Yekis account so the bot can deliver notifications and open the web app for you.

**How to connect.** You connect Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can send you notifications and open the web app at the right screen.

**One-time link.** The link is disposable — it exists for minutes and is consumed once. The session lives in temporary storage, not in your permanent account record.

**What it does not do.** Telegram is a notification and convenience channel. It never replaces a password or a withdrawal confirmation. Connecting Telegram does not merge two accounts — it adds a way in to your existing account.

**Sign-in.** The Telegram Mini App can sign you in from inside Telegram without retyping a password, using a one-time code.

**What cannot be done.** You cannot link another person's Telegram to your account, and you cannot link two Yekis accounts to one Telegram identity.
