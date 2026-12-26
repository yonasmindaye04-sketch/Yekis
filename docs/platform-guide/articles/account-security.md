---
id: account-security
title: Account security
audience: member
source: apps/backend/src/modules/auth/auth.service.ts; apps/backend/src/modules/escrow/withdrawalOtp.service.ts
last_reviewed: 2026-12-25
questions:
  - "How do I keep my account secure?"
  - "What is step-up confirmation?"
  - "Do I need to confirm before withdrawing?"
  - "What if my account is compromised?"
  - "step-up confirmation withdrawal"
  - "account compromised secure"
---
# Account security

**Account security** protects your money and personal data on Yekis. Your account has a password, an email address, and a verified phone number.

**Passwords.** Your password must be at least 10 characters. A password reset is sent by email, and the reset link expires after a set time. Resetting your password revokes every existing session, so any signed-in device must sign in again.

**Step-up confirmation.** Sensitive actions — withdrawing money, changing a payout rail, changing your email or phone number — ask for a step-up confirmation first. This is an additional confirmation (such as an SMS code) before the action is created.

**Never share credentials.** Never share your password or verification codes with anyone, including someone claiming to be support. Support staff never ask for your password and never reset one by hand.

**If your account is compromised.** Change your password and sign out of everywhere. That ends the intruder's access.

**What cannot be done.** Support cannot sign you out of a device for you, and you cannot see another person's sessions. You cannot withdraw money without step-up confirmation, and you cannot send a payout to someone else's account.
