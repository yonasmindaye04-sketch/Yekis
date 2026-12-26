---
id: messaging
title: Messaging, attachments, and anti-circumvention
audience: member
source: apps/backend/src/modules/chat/chat.service.ts
last_reviewed: 2026-12-25
questions:
  - "Can I send files in chat?"
  - "Are chat attachments private?"
  - "Can I share my phone number in chat?"
  - "What happens if I try to move a deal off-platform?"
  - "send attachment chat"
  - "phone number blocked chat"
---
# Messaging, attachments, and anti-circumvention

**Messaging** lets you talk to the other party on a contract or job, and to staff on support tickets. Direct threads are private to the two participants, plus staff handling a support ticket.

**Attachments.** You can attach files to messages. Attachments are authorization-checked on every read and are not publicly cacheable — only the people in the conversation can open them.

**Anti-circumvention.** The platform blocks attempts to move a deal off-platform. Phone numbers, Telegram handles, and external payment prompts are filtered out of chat. A deal outside Yekis has no escrow protection, so keeping the conversation on the platform keeps the evidence in one place if a dispute follows.

**Circumvention alerts.** Attempts to share contact details or move deals off-platform are tracked. Repeated circumvention can lead to account action.

**What cannot be done.** You cannot send a phone number, Telegram handle, or external payment link in chat — it will be blocked. You cannot start a direct thread with someone who is not a party to a contract or job (except through Support).
