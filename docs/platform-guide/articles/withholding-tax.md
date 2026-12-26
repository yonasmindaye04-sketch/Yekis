---
id: withholding-tax
title: Withholding tax and the TIN
audience: member
source: apps/backend/src/modules/escrow/fees.ts
last_reviewed: 2026-12-25
questions:
  - "Is tax withheld from my earnings?"
  - "What is the withholding rate with a TIN?"
  - "What is the withholding rate without a TIN?"
  - "Do I need to add my TIN?"
  - "withholding tax TIN"
  - "tax not deducted yet"
---
# Withholding tax and the TIN

**Withholding tax** is tax the platform is required to deduct from freelancer earnings under Ethiopian law. The statutory rates are **3% when the freelancer's TIN (tax ID) is on file** and **30% when it is not**, applied on payouts at or above a configured threshold. The deduction is shown separately on the release.

**Current status.** The withholding block is held at 0 — it is configured but not yet applied to payouts. The filing channel, form numbers, filing frequency, and responsible party are still being confirmed with the platform's accountant, so no withholding is deducted until that confirmation. You add your TIN in Settings so that the statutory rate is ready to apply when withholding is switched on.

**What this means today.** Because withholding is held at 0, the freelancer currently sees the full release less the platform fee and provider fee, with no separate tax deduction.

**What cannot be done.** The assistant cannot give tax advice or confirm your personal tax obligations — describe what the platform does and let you decide; consult a tax adviser for your own situation.
