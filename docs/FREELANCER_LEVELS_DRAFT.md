# Freelancer Levels and Unlock Criteria - INTERNAL DRAFT

Status: **DEFERRED**. Date recorded: 2026-12-17.

This document is a calibration worksheet, not a product specification or a
launch announcement. No freelancer level system is implemented. There is no
level schema, API, badge, member-facing threshold, reward, search ranking
change, fee change, referral program or A/B experiment associated with this
document.

KYC tiers are compliance verification tiers. They are not freelancer reputation
levels and must not be renamed or reused as such.

## Why no threshold is live

Yekis does not yet have a reviewed production distribution for completed
contracts, eligible reviews, on-time delivery or repeat clients. A number chosen
without that distribution could reward a small or unrepresentative group and
could punish new freelancers for missing history. The numbers below are
therefore **unsourced DRAFT calibration values only**. They exist so a later
data review has concrete questions to accept, reject or replace. They must not
be copied into application code, member-facing copy, marketing, staff decisions
or automated enforcement.

## Proposed definitions before any measurement

- **First proposal:** a proposal row owned by the freelancer. Sending more
  proposals is not an advancement criterion; that would reward bidding volume
  rather than successful work.
- **First contract:** a contract where the freelancer is a party and both
  `clientAcceptedAt` and `freelancerAcceptedAt` are present. `CANCELLED` and
  `TERMINATED` contracts do not qualify. This is the same first-win outcome the
  dashboard checklist watches for.
- **Completed contract:** `Contract.status = COMPLETED` and every milestone is
  `RELEASED`. A `PARTIAL_REFUND` or `REFUNDED` milestone is not completion.
- **Eligible review:** a review with `isEligible = true`, after the existing
  blind-review reveal rules. The rating uses the existing Bayesian score on a
  1-to-5 scale, not a raw average from a handful of reviews.
- **On-time milestone:** a milestone with a non-null `submittedAt` and
  `submittedAt <= dueDate`. Records without both timestamps are not measurable,
  not failures. Any future implementation must separately handle approved
  schedule changes and client-caused delay before using this rate.
- **Repeat client:** a distinct client with at least two completed contracts
  with the same freelancer. The repeat-client criterion counts clients, not
  contracts.
- **Account standing:** Tier 1 KYC or higher is verified, the account is not
  suspended, and no unresolved integrity hold applies. An open dispute by itself
  is never an integrity failure and must not lower a level automatically.

## DRAFT calibration table - not implemented and not promised

Every numeric value in this table is unsourced and requires replacement or
explicit approval after the real-data review below. `N/A` means the criterion
is not used at that draft level.

| Criterion | Level 1: First win (DRAFT) | Level 2: Established (DRAFT) | Level 3: Trusted (DRAFT) |
|---|---:|---:|---:|
| Lifetime sent proposals | 1 | N/A | N/A |
| Lifetime fully executed contracts | 1 | N/A | N/A |
| Lifetime completed contracts | N/A | 3 | 10 |
| Minimum eligible reviews | N/A | 3 | 8 |
| Minimum Bayesian rating, out of 5 | N/A | 4.0 | 4.5 |
| Minimum on-time milestone rate | N/A | 80% | 90% |
| Rate observation window | N/A | 180 days | 365 days |
| Minimum distinct repeat clients | N/A | N/A | 2 |
| Verified KYC and good account standing | Required | Required | Required |

The level names are placeholders too. No benefit is attached to any row. Fee
discounts, withdrawal priority, search boosts, badges, referral eligibility and
other rewards all require separate product, legal and abuse review; none is
approved here.

## Required real-data review before implementation

1. Produce aggregate, staff-only distributions of completed contracts, eligible
   review counts, Bayesian ratings, measurable on-time rates and repeat-client
   counts for eligible freelancers. Apply the existing minimum-cohort and
   small-count suppression rules; do not inspect or publish a league table of
   identifiable members.
2. Report the measurable denominator beside every rate. Separate insufficient
   history from poor performance, and test the effect of legacy null timestamps,
   cancelled work, partial refunds, disputes and client-caused delays.
3. Compare the DRAFT values with observed percentiles and with first-win
   completion. Replace values that make a level effectively automatic,
   unreachable or dependent on proposal spam. Record the reviewed source query,
   cohort date, sample size and decision beside any approved value.
4. Review disparate impact, gaming risks, accessibility, all four locales,
   member explanation and appeal handling. A member must be able to learn which
   measurable fact is missing and contest an incorrect record.
5. Decide separately whether levels have any benefit at all. This document does
   not approve a badge, ranking effect, financial benefit or enforcement action.

Until those gates are complete, the only shipped first-win guidance is the
three-step checklist: verify identity, send a first proposal and win a first
contract. It reads the signed-in member's own records and makes no claim about
platform-wide performance.

## Referral constraints - still on hold

No referral code, attribution event, reward or referral UI is approved. If a
referral design is proposed later, duplicate-account checks may use only:

- the existing normalized phone number;
- `faydaPsut`; and
- the existing KYC identity duplicate checks.

Device fingerprinting is prohibited. Do not add hardware identifiers,
advertising identifiers, browser/device fingerprint scores or a substitute
fingerprint built from device attributes. Any future design must also establish
purpose, retention, consent/notice, reward abuse review and PDPP compliance
before implementation; this paragraph does not authorize collection of new
identity data.

## Experiment constraints - still on hold

No A/B assignment, experiment event, level rollout or referral experiment is
approved. There is no measured retention uplift, conversion uplift or referral
performance figure to claim. A later experiment requires a real baseline, an
approved hypothesis, minimum sample analysis, privacy review and a stop/rollback
rule before it can be considered.
