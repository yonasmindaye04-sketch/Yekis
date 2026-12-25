---
id: password-reset
title: Resetting a forgotten password
audience: member
source: apps/frontend/src/FullPlatformApp.tsx; SYSTEM_DESIGN.md section 3.1
last_reviewed: 2026-12-25
questions:
  - "I forgot my password. How do I reset it?"
  - "How does the password reset link work?"
  - "Does resetting my password log out other devices?"
  - "Can support reset my password for me?"
  - "forgot password reset"
  - "reset link expired"
  - "support reset password"
---
# Resetting a forgotten password

**Password reset** starts from the sign-in screen. The platform sends a one-time code to the verified address on your account, and you use that code to set a new password. The reset link/code expires after a set time.

**Sessions are revoked.** Resetting your password revokes every existing session, so any device that was signed in has to sign in again.

**Support never handles passwords.** Support staff never ask for your password and never reset one by hand. Never share your password or a verification code with anyone, including someone claiming to be support.

**What cannot be done.** You cannot reset a password without access to the verified email address on the account. If you signed up with a federated provider (Telegram, Google, Apple) and have no password yet, you set a first password from Settings instead of using reset.
