---
id: notifications
title: Notifications
audience: member
source: apps/backend/src/modules/notifications/notification.service.ts; apps/backend/src/modules/notifications/push.service.ts
last_reviewed: 2026-12-25
questions:
  - "How do I get notified?"
  - "Can I turn off email notifications?"
  - "What are push notifications?"
  - "Can I get notifications on Telegram?"
  - "turn off notifications"
  - "notification preferences"
---
# Notifications

**Notifications** tell you about activity on Yekis. They arrive in four channels: the in-app bell, email, browser push, and Telegram (if you have connected it).

**In-app bell.** The bell always carries everything. Every event is recorded in-app, even if you turn off other channels.

**Email.** You can switch email notifications off on their own in Settings. Account email — sign-in codes, password changes, receipts, and security notices — cannot be unsubscribed from while your account exists.

**Browser push.** Push delivers a notification to your device even when the Yekis tab is closed. It is opt-in per browser and needs HTTPS. Where push is not available, the setting says so instead of pretending it works.

**Telegram.** Connecting Telegram adds a fourth channel for the same events. It is a notification and convenience channel — it never replaces a password or withdrawal confirmation.

**Broadcast announcements.** Announcement emails carry their own one-click unsubscribe link. Stopping announcement emails does not affect account email such as sign-in codes, receipts, or security notices.

**What cannot be done.** You cannot turn off the in-app bell — it always records everything. You cannot unsubscribe from account-critical emails while your account exists.
