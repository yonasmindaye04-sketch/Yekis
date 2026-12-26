---
id: identity-verification
title: Identity verification
audience: member
source: apps/backend/src/modules/kyc/kyc.service.ts; apps/backend/src/modules/kyc/fayda.client.ts; apps/backend/src/modules/kyc/esignet.client.ts
last_reviewed: 2026-12-25
questions:
  - "How do I verify my identity?"
  - "What is Fayda verification?"
  - "What documents do I need to verify?"
  - "Why is my verification under review?"
  - "Why was my verification rejected?"
  - "Can I resubmit after rejection?"
  - "What is periodic re-verification?"
  - "kyc verify identity"
  - "verification rejected resubmit"
---
# Identity verification

**Identity verification** proves who you are so you can take money-related actions on Yekis: posting jobs, sending proposals, ordering gigs, funding escrow, and withdrawing. You can browse and edit your profile before verifying, but verification is the hard gate for anything involving money.

**How to verify.** You verify through Fayda, Ethiopia's national ID system (eSignet), or by uploading an identity document. Accepted document files are PDF, JPG, PNG, and WEBP. The document must be readable, unexpired, and match the name on your account.

**What happens after you submit.** Your record moves to **Under review**. A staff compliance officer reviews it. Until it is reviewed, you cannot take money-related actions. You will be notified once it has been reviewed.

**If verification is rejected.** A rejection carries the reason the reviewer recorded — for example, an unreadable document, an expired identity, or a name that does not match your account. You can correct the problem and submit again; a resubmission goes back into the same review queue. A rejected verification does not delete your account, and nothing is charged for a review.

**If Fayda is unavailable or returns no match.** Your record goes to manual review rather than being auto-approved or silently left pending. A human decides.

**Periodic re-verification.** A verified account can be selected for periodic review, which asks for your identity document again. The review is flagged on your account while it is open, but your account keeps working while it is pending unless the review finds a problem. Reviews are triggered by risk rules, not by anything you did wrong.

**What cannot be done.** You cannot verify someone else's identity on your account. A duplicate Fayda biometric ID already linked to another account is flagged for manual review rather than silently locking you out. You cannot bypass verification — it is required before money actions.
