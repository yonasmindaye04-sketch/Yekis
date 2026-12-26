---
id: staff-finance-payouts
title: Staff finance, payouts, and reconciliation
audience: staff
source: apps/backend/src/modules/admin/financeAdmin.service.ts; apps/backend/src/modules/admin/operational.service.ts
last_reviewed: 2026-12-25
questions:
  - "What can finance staff see?"
  - "Who can settle payouts?"
  - "What is reconciliation?"
  - "What reconciliation exceptions exist?"
  - "What payout statuses are there?"
  - "finance payouts reconciliation staff"
  - "can finance release escrow"
---
# Staff finance, payouts, and reconciliation

**Staff finance screens** let finance and operations staff review payments, payouts, escrow, and the ledger, and reconcile provider records against internal escrow state.

**Who can do what.** FINANCE_ADMIN sees money state everywhere (payments, payouts, escrow, ledger, reconciliation, reports, receipts, audit) but cannot release escrow or suspend accounts. OPERATIONS_ADMIN can settle payouts (`payouts.settle`) in addition to viewing payments and escrow.

**Payouts.** Payout statuses are PENDING, PROCESSING, CONFIRMED, FAILED, and REVERSED. Staff see pending payouts (PENDING + PROCESSING) in the queue and can settle them.

**Reconciliation.** Reconciliation compares `PaymentTransaction` records (provider-funded escrow) against internal escrow and ledger state. Exceptions are raised when: a successful payment is not held in escrow (PAID_NOT_HELD), the amount differs from expected (AMOUNT_VARIANCE), or a pending payment is past the stale threshold (PENDING_OVERDUE, configured via `PENDING_PAYMENT_STALE_HOURS`). Each exception is reviewed and resolved by finance, and resolving one writes an audit entry.

**Ledger.** Money is posted as double-entry journals; every journal must balance before it is accepted. Wallet balances, escrow balances, and platform revenue are derived from the same records.

**What cannot be done.** Finance staff cannot release escrow or suspend users (those require operations or compliance permissions). A member cannot see the finance or reconciliation screens.
