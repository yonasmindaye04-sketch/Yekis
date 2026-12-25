---
id: privacy-erasure
title: Erasing your data
audience: member
source: apps/backend/src/modules/privacy/privacy.service.ts
last_reviewed: 2026-12-25
questions:
  - "How do I delete my account?"
  - "What happens when I erase my data?"
  - "Can I erase my data if I have money in my wallet?"
  - "What is kept after erasure?"
  - "delete account erase data"
  - "account closure blockers"
---
# Erasing your data

**Data erasure** closes your account and destroys your personal content on Yekis. You can request it from your account settings.

**What is erased.** Your name, display name, bio, avatar, email (replaced with a placeholder), password, OAuth IDs, Telegram ID, notification preferences, chat and direct-message content, attachments, portfolio items, skills, jobs, proposals, gigs, and reviews you wrote are destroyed or scrubbed.

**What is kept.** Ethiopian law requires Yekis to keep certain records for ten years. These are retained: your UCID, date of birth, Fayda biometric ID, and phone number (as identity evidence); KYC records and documents; wallet, top-ups, withdrawals, and payment transactions; ledger journals; audit log; transaction flags; consent history; contracts, milestones, disputes, and evidence; gig order transactions; profile reports; and reviews written about you by other people.

**Your account is closed.** Erasure suspends your account and revokes all sessions so it can no longer be used. The user row is kept as a pseudonymized reference so financial and AML records remain usable.

**When erasure is blocked.** You cannot erase your account while you have a wallet balance, a pending payout or top-up, an active contract, an open dispute, or an active gig order. You must resolve those first.

**What cannot be done.** You cannot erase another person's data, and you cannot undo an erasure — once your account is closed and personal data destroyed, it cannot be recovered.
