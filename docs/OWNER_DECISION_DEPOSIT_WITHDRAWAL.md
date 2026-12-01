# Owner Policy Decision Memo: Wallet Top-Up Limits, Client Withdrawals & Pass-Through Exposure

**Date:** 2026-12-01  
**Related Tickets:** [BACKEND_PRIORITY_TICKET.md §8 & §9](./BACKEND_PRIORITY_TICKET.md#8-top-ups-have-no-amount-floorcap-or-kyc-gate-owner-decision-required)  
**Status:** **Awaiting Product & Legal/Compliance Decision** (read-only analysis; no code implemented)

---

## 1. Combined Problem Summary

Independently, Tickets #8 and #9 look like isolated product choices. Together, they create a live **pass-through money pattern**:

1. **Unrestricted Deposits (Ticket #8):** `POST /api/v1/wallet/topups` and `POST /api/v1/wallet/topups/checkout` ([`topup.routes.ts`](../apps/backend/src/modules/topups/topup.routes.ts)) enforce only `requireAuth` and `AmountMinor.positive()` (`0.01 ETB` up to `21,474,836.47 ETB`). There is no `requireKycVerified(...)` check, no per-transaction/daily/tier deposit ceiling, and no minimum deposit floor.
2. **Role-Agnostic Withdrawal API (Ticket #9):** Although [`BrowserWallet.tsx`](../apps/frontend/src/BrowserWallet.tsx) hides the withdrawal panel when `role === "CLIENT"`, `POST /api/v1/escrow/wallet/withdraw` and `/withdraw/otp` ([`escrow.routes.ts`](../apps/backend/src/modules/escrow/escrow.routes.ts), [`withdrawFromWallet`](../apps/backend/src/modules/escrow/escrow.service.ts)) do not check `user.role` and do not require any completed or funded contract activity.
3. **Why Current Controls Do Not Prevent It:** [`runPassThroughCheck()`](../apps/backend/src/modules/tms/tms.service.ts) inspects recent **released milestones** (`escrowState: "RELEASED"`) before withdrawal — it does **not** check wallet top-ups followed immediately by withdrawal. Nor does `withdrawFromWallet()` check whether a `CLIENT`-only account has ever participated in a funded contract. Any verified (`TIER_1` / `TIER_2`, phone-verified) account can deposit via Telebirr and invoke `/escrow/wallet/withdraw` directly to push funds out to a payout destination without ever funding a milestone.

*(Note: Applicable National Bank of Ethiopia payment/AML directives and Yekis Terms of Service should be checked by counsel before locking policy.)*

---

## 2. Neutral Policy Options

These options are non-exclusive and may be combined (for example, limits by verification tier paired with a settled-milestone rule or holding period).

| Option | How It Works | Pros | Cons |
|---|---|---|---|
| **A. Settled-milestone requirement (or role restriction)** | Permit automated withdrawals only from earnings produced by a settled/released milestone (or restrict `/escrow/wallet/withdraw` to `FREELANCER`/`BOTH` accounts with released milestone balances), routing unspent client top-ups to a separate support-reviewed refund workflow. | Completely closes wallet top-up -> instant withdrawal pass-through; cleanly separates marketplace earnings payouts from client prepayments. | Genuine clients who over-top-up, suffer a contract cancellation in cooling-off, or receive a dispute refund cannot self-withdraw unused balance without raising a refund request. |
| **B. Deposit holding period (aging window)** | Lock newly credited top-up funds from withdrawal for a fixed window (e.g., *N* hours/days after top-up settlement, while still allowing them to fund escrow immediately). | Allows legitimate clients to withdraw leftover/refunded balances after cooling off without blocking immediate escrow funding; slows automated pass-through velocity. | Does not stop determined pass-through across the holding window; requires tracking top-up aging vs. spent/refunded portions in the wallet balance ledger (`Wallet.balanceMinor` is currently a single pooled integer). |
| **C. Refund to original payment source only** | Restrict non-earnings wallet credits (top-ups, unspent deposits, cooling-off cancellations) so money can only return to the exact originating rail/account via an explicit refund path, never to a general payout destination. | Strongest AML / source-of-funds binding; prevents using Yekis to convert or move funds between accounts/rails and minimizes unauthorized payout redirection. | Operational & provider complexity (Telebirr/CBE/M-Pesa refund APIs vs. manual staff reverse transfers, partial top-up tracking across multiple sessions, and manual receipts have no structured sender identifier stored on `WalletTopUp`). |
| **D. Verification-level (KYC tier) & velocity limits** | Enforce `requireKycVerified` plus per-transaction, daily, and rolling deposit/withdrawal caps keyed to `TIER_0`/`TIER_1`/`TIER_2`/`TIER_3` (plus AML transaction monitoring over `WALLET_TOPUP -> WITHDRAWAL`). | Scales friction proportionally to transaction size and identity assurance; lets small verified usage flow smoothly while capping unverified/low-tier exposure. | Still allows pass-through up to the configured tier cap unless combined with Option A or C; adds threshold maintenance and user-facing tier upgrade prompts in wallet UI. |

---

## 3. Decisions Needed Before Production Launch

1. **Client withdrawals:** Should client-only (`CLIENT`) accounts and top-up balances be blocked from `/escrow/wallet/withdraw` altogether (Option A), restricted to original-source refunds (Option C), or permitted after a holding period (Option B)?
2. **Deposit gating & caps:** Should unverified (`TIER_0`) accounts be blocked from top-ups (`requireKycVerified`), and what minimum ETB floor and per-tier / daily deposit limits should apply (Option D)?
3. **Dispute refunds & cooling-off cancellations:** Regardless of policy for fresh top-ups, confirm how clients reclaim balance returned from a dispute refund (`REFUND_TO_CLIENT`) or deposited prior to a cooling-off cancellation.
