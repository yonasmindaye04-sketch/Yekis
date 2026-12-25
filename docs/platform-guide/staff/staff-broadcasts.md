---
id: staff-broadcasts
title: Staff broadcasts and announcements
audience: staff
source: apps/backend/src/modules/admin/permissions.ts; apps/backend/src/modules/bot/broadcast.service.ts
last_reviewed: 2026-12-25
questions:
  - "What are broadcasts?"
  - "Who can send broadcasts?"
  - "What channels can broadcasts use?"
  - "Are broadcasts previewed before sending?"
  - "Can members unsubscribe from broadcasts?"
  - "staff broadcast announcement"
---
# Staff broadcasts and announcements

**Broadcasts** are announcements staff send to a chosen audience of members. Staff with the `bot.manage` permission send them from the broadcast center.

**Who can send.** Staff with the `bot.manage` permission. Staff-only bot commands such as `/staff` and `/broadcast` check staff permission before answering — members cannot use them.

**Channels.** A broadcast can go through Telegram, email, SMS, a channel, or a combination of them. Every broadcast is previewed and confirmed before it is sent.

**Unsubscribe.** Email and SMS announcements carry their own one-click unsubscribe link. Stopping announcement emails or texts does not affect account email or text — sign-in codes, receipts, verification messages, and security notices are always sent.

**Partial sends.** A broadcast run that reaches only some recipients is reported as partial rather than sent, so staff know the true reach.

**What cannot be done.** A member cannot send broadcasts, and an announcement cannot include account-critical notices such as sign-in codes or security alerts.
