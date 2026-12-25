---
id: wallet-topup
title: Topping up the wallet
audience: member
source: SYSTEM_DESIGN.md section 3.6
last_reviewed: 2026-12-25
questions:
  - "How do I add money to my wallet?"
  - "How long does a top-up take to clear?"
  - "What do I need to submit for a top-up?"
  - "Can I top up with CBE Birr or M-Pesa?"
  - "top up wallet deposit"
  - "top up staff verify receipt"
---
# Topping up the wallet

**Top-up** puts money into your wallet so you can fund escrow milestones. There are two ways:

**Manual top-up.** You pay through a supported rail (Telebirr, CBE Birr, or M-Pesa) and submit the payment reference number plus a receipt image. Staff verify the receipt before the wallet is credited. Until staff approve it, the top-up shows as pending and the money is not yet in your wallet.

**Telebirr checkout.** Telebirr checkout settles through its webhook, so it can be confirmed automatically once the payment arrives.

**CBE Birr and M-Pesa top-ups are not auto-approved.** There is no live verification path for them, so they rely on the manual receipt process and staff review.

**What cannot be done.** You cannot credit your wallet yourself — staff must verify the reference or receipt first. A top-up that is pending is not yet spendable.
