---
id: wallet-balance
title: Wallet balance
audience: member
source: SYSTEM_DESIGN.md sections 2.1 and 3.5
last_reviewed: 2026-12-25
questions:
  - "What is my wallet balance?"
  - "Where does the wallet balance come from?"
  - "Why does my balance look wrong?"
  - "Is the wallet a bank account?"
  - "wallet balance"
  - "balance came from top up or release"
---
# Wallet balance

**Wallet balance** is the money in your Yekis wallet that you can spend on escrow or withdraw. It is shown in Ethiopian Birr (ETB).

**Where it comes from.** A wallet balance changes only through the platform ledger. Money arrives from a verified top-up or from a released escrow milestone. It leaves through a withdrawal, a platform fee, or a dispute resolution.

**Why a balance can look wrong.** A balance that looks wrong is usually one of: a top-up still waiting for staff verification, a milestone that has been submitted but not yet released, or a fee already itemised on a release. A movement that is still pending is not yet money in the wallet.

**What the wallet is not.** The wallet is a marketplace balance, not a bank account, and it does not earn interest.

**What cannot be done.** You cannot spend money that is still pending, and you cannot withdraw funds that are locked in escrow until they are released.
