---
id: staff-kyc-queue
title: Staff KYC verification queue
audience: staff
source: apps/backend/src/modules/kyc/kyc.service.ts
last_reviewed: 2026-12-25
questions:
  - "What is the KYC queue?"
  - "Who can review KYC records?"
  - "Which records appear in the KYC queue?"
  - "What happens when KYC is rejected?"
  - "Can a rejected member resubmit?"
  - "What is Tier 2 verification?"
  - "kyc queue staff review"
---
# Staff KYC verification queue

**The KYC queue** is where compliance staff review identity verification records that require a manual decision. Staff with the `kyc.review` permission work this queue.

**Who can review.** Staff with the `kyc.review` permission — COMPLIANCE_ADMIN, COMPLIANCE_OFFICER (legacy), and any role whose matrix includes it.

**What appears in the queue.** Only records with actual evidence: status `UNDER_REVIEW`, or one or more uploaded documents, or a document number, full name, TIN, business registration number, eSignet verification, or a Fayda verification attempt. Empty `PENDING` shells created at registration (no documents, no Fayda number, no name) are deliberately excluded — they are not pending work.

**Making a decision.** Staff decide `VERIFIED` or `REJECTED`, recording a rejection reason on rejection. On rejection, the member's tier reverts to the last tier that actually passed verification (`highestVerifiedTier`); a first-time reviewer with no prior standing genuinely has nothing to fall back to. Every decision writes an immutable `KycReviewEvent`.

**Resubmission.** A rejected member can correct the problem and submit again; the resubmission goes back into the same queue. A rejected verification does not delete the account, and nothing is charged for a review.

**Tier 2.** Requires Tier 1 already `VERIFIED`. Always routes through manual review: TIN and business registration are captured, and PEP (sanctions) screening is run. A PEP match forces Tier 3 enhanced review rather than silent approval. If the PEP provider is unavailable, the request routes to manual review instead of failing.

**What cannot be done.** Staff cannot auto-verify a record when Fayda is unavailable or returns no match — those go to manual review. Staff cannot verify a record with no evidence submitted.
