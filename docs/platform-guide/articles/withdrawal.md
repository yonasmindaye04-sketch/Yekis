---
id: withdrawal
title: Withdrawing from the wallet
audience: member
source: SYSTEM_DESIGN.md section 3.5
last_reviewed: 2026-12-25
questions:
  - "How do I withdraw money from my wallet?"
  - "What do I need to withdraw?"
  - "How long does a withdrawal take?"
  - "My payout failed. What happens to the money?"
  - "withdraw payout cashout"
  - "payout status pending confirmed failed"
---
# Withdrawing from the wallet

**Withdrawal** sends money from your Yekis wallet to a supported payout rail (Telebirr, CBE Birr, or M-Pesa).

**Requirements.** You need a verified KYC tier and a step-up confirmation (a confirmation code, such as an SMS code) before the payout is created. The destination must belong to you or be one you are legally authorised to use.

**Payout status.** The status in your wallet is the source of truth until the payout settles: PENDING means it has not settled, CONFIRMED means the rail accepted it, and FAILED means it did not go out and the money is back in your wallet.

**Not instant.** A withdrawal is not an instant bank transfer. It is recorded as a payout and settles through the chosen rail.

**Failed payout.** A failed payout is retried from the wallet rather than by creating a second withdrawal.

**What cannot be done.** You cannot withdraw money that is still in escrow or still pending, and you cannot send a payout to someone else's account.
