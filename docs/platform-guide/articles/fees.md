---
id: fees
title: Platform and payment fees
audience: member
source: apps/backend/src/modules/escrow/fees.ts; terms-of-service.md
last_reviewed: 2026-12-25
questions:
  - "What are the fees?"
  - "How much does Yekis take?"
  - "Is there a fee for clients?"
  - "fee percentage 7% 0.5%"
  - "7.5 percent all in fee"
  - "client deposit surcharge"
---
# Platform and payment fees

**Fees** are deducted from the freelancer's released milestone amount. The Terms of Service state a **7% platform commission plus a 0.5% payment-provider fee — a single 7.5% all-in fee**, and the freelancer therefore receives 92.5% of the released milestone amount. Clients pay no deposit surcharge.

The code charges the same defaults: a 7% platform fee from the freelancer (`PLATFORM_FEE_RATE_FREELANCER = 0.07`), a 0.5% payment-provider fee (`PAYMENT_PROVIDER_FEE_RATE = 0.005`), and a 0% client fee (`PLATFORM_FEE_RATE_CLIENT = 0`). No production override for these fee rates appears in `.env.example` or `.env.production.example`; a deployed host would only change them by setting its own env values.

**Which fee applies.** The fee shown before a transaction is the one that applies to it. Fee changes do not apply to milestones that have already been funded.

**Payment providers.** Payment providers may charge their own fee, which is shown where it applies.

**Tax.** Legal deductions such as tax may also apply, and you remain responsible for your own taxes. See the withholding-tax article for the Ethiopian withholding rules.

**What cannot be done.** The assistant cannot promise a fee amount or waive a fee — the rate shown in the app at the time of the release is the authoritative one.
