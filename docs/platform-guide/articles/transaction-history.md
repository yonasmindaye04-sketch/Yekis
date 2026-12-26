---
id: transaction-history
title: Wallet history and statement
audience: member
source: SYSTEM_DESIGN.md section 2.1
last_reviewed: 2026-12-25
questions:
  - "Where can I see my wallet history?"
  - "What information does each wallet movement show?"
  - "Is the wallet history the source of truth for a payment?"
  - "transaction history statement"
  - "wallet activity feed reference number"
  - "pending movement not yet paid"
---
# Wallet history and statement

**Wallet history** (the activity feed) lists every wallet movement with its type, amount, status, and a reference number: top-ups, escrow funding, milestone releases, payouts, and refunds.

**The history is the source of truth.** If you have a question about a payment, check the history first. A support ticket that quotes the reference number is resolved faster.

**Pending is not yet paid.** A movement that is pending has not settled yet and is not yet money in the wallet.

**What cannot be done.** You cannot edit or delete a movement — every movement is a permanent ledger entry. If something looks wrong, contact support with the reference number rather than trying to change it yourself.
