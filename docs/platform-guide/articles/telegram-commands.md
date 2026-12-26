---
id: telegram-commands
title: Telegram bot commands
audience: member
source: apps/backend/src/modules/bot/handlers/commands.ts
last_reviewed: 2026-12-25
questions:
  - "What commands does the Telegram bot have?"
  - "What can the Telegram bot do?"
  - "How do I use the /jobs command?"
  - "How do I check my wallet on Telegram?"
  - "telegram bot menu commands"
  - "bot /start /login /link"
---
# Telegram bot commands

**Telegram bot commands** let you interact with Yekis from inside Telegram. Each reply links back into the web app at the right screen.

**Member commands.** The bot answers: /start (sign in and welcome), /login (mint a web sign-in code), /link (show the Mini App URL), /menu (main menu), /help, /language, /jobs (browse jobs), /wallet (check your balance), /kyc (verification status), /contracts (view contracts), /proposals (view proposals), /disputes (view disputes), /notifications (notification settings), /account (your account details), and /settings.

**Staff commands exist but are not for members.** Commands such as /staff and /broadcast check staff permission before answering — members cannot use them.

**One-time codes.** /login and /link produce a one-time code that connects your Telegram account to your Yekis account, so you can sign in on the web.

**What cannot be done.** The bot cannot move money, approve KYC, or close disputes. It is a notification and navigation channel — it points you at the right screen in the app.
