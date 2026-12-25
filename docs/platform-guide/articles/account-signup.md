---
id: account-signup
title: Creating a Yekis account
audience: member
source: apps/frontend/src/App.tsx; SYSTEM_DESIGN.md section 3.1
last_reviewed: 2026-12-25
questions:
  - "How do I create a Yekis account?"
  - "What do I need to sign up?"
  - "Can I sign up with an email address?"
  - "Is there an age requirement?"
  - "signup create account"
  - "sign up with email only"
  - "age 18 requirement"
---
# Creating a Yekis account

**Sign-up** creates your Yekis account. You choose a role — client ("I need work done"), freelancer ("I want to work"), or both — and provide an email address or a phone number plus a password.

**Proving your address.** Before the account exists, you prove control of the email address with a one-time six-digit code sent to that address. The code expires. This prevents sign-up from being used to check whether someone else has an account — a new registration and an existing account give the same generic response.

**Age requirement.** You must be at least 18 years old to contract on the platform; your date of birth is collected at sign-up.

**One account per person.** An address is stored lower-cased, so signing up again with the same mailbox in different capitals is treated as a duplicate rather than creating a second account.

**Phone number.** A phone number is the payout destination and is needed for KYC and withdrawals, but it is optional at registration. If you sign up from an email address alone (or through Google, Apple, or Facebook which hand out no number), the account gets a reserved placeholder number — never a made-up subscriber's number. You can use the platform, but you cannot receive a payout until a real number is claimed for you, and that is a KYC step, not a sign-up step.

**What cannot be done at sign-up.** You cannot add a real phone number during sign-up; claiming one happens later through verification. You cannot create two accounts for the same address or phone number.
