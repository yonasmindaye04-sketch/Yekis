# Engagement & Retention

> **Implementation status (2026-12-17): Phases A, B, C and E plus the Step 5/6
> operational rails and delivery visibility.** Behavioural event collection,
> lifecycle derivation, retention and privacy handling are live in code; so are
> the behaviour-triggered reminder, the member's preference for it, the delivery
> log, the platform's own proof statistics, the staff-only funnel/retention
> metrics, the audited runtime controls and the staff-only lifecycle ops metrics.
> **The reminder master switch ships off** (`LIFECYCLE_MESSAGING_ENABLED=false`),
> so no lifecycle message is sent yet, and the proof statistics publish only
> when they clear their own thresholds - on a platform without the activity
> behind them, nothing is shown at all. The funnel/retention and lifecycle ops
> metrics are **staff-only** and the funnel figures are withheld below their own
> thresholds as well. Enabling the switch requires the signed gates in
> `docs/LAUNCH_CHECKLIST_LIFECYCLE.md`. Step 7 adds the member-scoped milestone
> ledger panel and the freelancer first-win checklist. Freelancer levels,
> referral tracking and A/B experiments remain deferred;
> `docs/FREELANCER_LEVELS_DRAFT.md` contains unsourced calibration values for
> later real-data review, not live thresholds.

This document records the boundaries that the implementation must preserve.
`SYSTEM_DESIGN.md` §3.23 is the canonical module description; `DATABASE.md`
contains the schema and migration.

## Phase A — events and lifecycle (implemented)

- `track()` is called **after** the business transaction commits. It is
  fire-and-forget and never changes the business response.
- `EngagementEvent.eventName` is a closed TypeScript union. Metadata is
  allowlisted by shape, capped and scrubbed of likely personal-data fields.
- Staff, seeded/demo, automated test, guest, suspended and erased accounts are
  never tracked or scanned. The same eligibility rules must be used by any
  later aggregate.
- Lifecycle state is one row per `(userId, role)`. A `BOTH` account has client
  and freelancer journeys; client history must not silently activate its
  freelancer journey.
- `User.lastActiveAt` is mirrored through a Redis NX throttle (15 minutes by
  default) and only for an **activity** event (see below). The event log
  remains the fallback recency signal.
- Raw events are exported and erased with the account and are retained for 13
  months by default. Derived lifecycle rows are exported and erased too, but
  are not removed by the raw-event age sweep.

Phase A exposes no new routes and displays no new member-facing claim.

### Activity: what counts, and what does not

**Activity means the member did something.** One vocabulary decides it
(`ACTIVITY_EVENT_NAMES` in `lib/engagement/eventNames.ts`), and three surfaces
read it: the `User.lastActiveAt` mirror, the retention cohorts and the
lifecycle stage.

- **Counted** — the member's own action: `auth.login`, `session.active`,
  `email.verified`, `phone.verified`, `profile.updated`, `kyc.started`,
  `kyc.submitted`, `kyc.verified`, `job.posted`, `proposal.submitted`,
  `proposal.accepted`, `contract.executed`, `milestone.funded`,
  `milestone.submitted`, `milestone.accepted`, `dispute.raised`,
  `gig.created`, `gig.ordered`, `gig.delivered`, `review.submitted`,
  `wallet.topup`, `wallet.withdrawal`.
- **Not counted** — something that happened *to* the member: `proposal.received`
  (the client did not apply), `contract.created` (the other side signed),
  `gig.accepted` (the other side accepted), `dispute.resolved` (staff
  resolved it). These events are still recorded — the journey logic needs them
  — but they never move the activity clock.
- **Not counted** — `account.registered`: registration is the start of the
  journey, not activity within it. Counting it would make every cohort look
  fully retained in its first month.

**The heartbeat.** A member who opens the app, browses and leaves produces no
tracked event. Without a heartbeat their account looks dormant, the lifecycle
scan files them as DORMANT and the win-back sequence mails someone who was
there yesterday. The authenticated middleware therefore records a
`session.active` event — at most **one per member per day**, gated by a Redis
`SET NX PX` key. A Redis outage means **no write**: without the gate the only
safe fallback would be one event per request, which is the flood the gate
exists to prevent. The heartbeat never blocks a request.

**The activity clock never moves backwards.** The mirror is written with a
comparison (`lastActiveAt IS NULL OR lastActiveAt < occurredAt`), so a
late-arriving event cannot make an active member look dormant.

### Eligibility: one rule, two answers

`isEligibleMember()` (the pure predicate) and `eligibleMemberWhere()` (the
Prisma filter) must classify every account the same way. They are two answers
to one question, and `tests/eligibility-parity.test.ts` runs both over every
shape of account against a real Postgres.

- Staff, guest contacts and suspended accounts are never members.
- The seeded demo identities and the protected administrator are never
  members — **case-insensitively**, in both answers.
- `@example.com` (the RFC 2606 documentation domain) is never a member.
- `@guest.invalid` (the support widget) and `@erased.invalid` (the erasure
  tombstone) are never members.
- **`@yekis.local` IS a member.** A Telegram sign-up has no mailbox, so the
  platform stores `telegram+<id>@yekis.local`. The account behind it bids,
  holds escrow and is paid out; excluding it silently dropped real people from
  the event log, the retention cohorts and the proof figures. What it is not
  is reachable **by email** — that is a channel question, answered by the
  messaging rules (`EMAIL` is unavailable for a placeholder address), not a
  question about whether the person counts.
- A member with **no address at all** is a member. `User.email` is a NOT NULL
  column today (the parity test asserts the constraint), and the predicate is
  null-safe regardless, so the day the column becomes nullable the in-code
  answer is already right.

**What the lists actually contain** (printed, so nobody has to read the code
to know what a rule does):

| List | Contents | Question it answers |
| --- | --- | --- |
| `SEEDED_DEMO_EMAILS` | `compliance@`, `support@`, `seller@`, `client@`, `freelancer@`, `newbie@yekis.et` | "Is this one of the accounts `prisma/seed.ts` creates?" |
| `PROTECTED_EMAILS` | `admin@yekis.et` | "Is this the administrator, who must never be deleted or counted?" |
| `NEVER_TARGET_SUFFIXES` | `@guest.invalid`, `@erased.invalid`, `@yekis.local` | **Cleanup only** — "may the demo sweeper delete accounts in this domain?" It is not a membership rule. |

**How a sign-up without a mailbox is stored.** `User.email` is `NOT NULL` and
`User.phone` is `NOT NULL` (schema.prisma:210-211), and the two "missing"
facts are therefore stored as sentinels rather than as NULL:

- **Telegram-only**: `email = telegram+<telegramId>@yekis.local`
  (`modules/auth/telegram.service.ts:104-106`). The phone is a reserved
  `+2510…` placeholder when the person has no number
  (`modules/auth/identity.ts:36-57`).
- **Phone-only**: there is no phone-only *registration*. `registerUser` takes
  an email (`modules/auth/auth.service.ts:225-262`); the login form accepts a
  phone number as an identifier for an account that already has one
  (`normalizeLoginIdentifier`). The email column is never null, so the
  `NOT (email LIKE …)` null trap cannot fire today — and the predicate is
  null-safe anyway, for the day the column changes.

### Proposal (not implemented): a stored `memberKind` column

Every rule above is a pattern match on an address. That is fragile by
construction: a demo address that does not end in a known suffix counts as a
member, a placeholder that does is treated as one, and the rules can only
change by changing code that runs on every request path.

**Proposal.** Add `User.memberKind` (an enum: `MEMBER`, `STAFF`, `DEMO`,
`GUEST_CONTACT`, `ERASED`, `TEST`) and decide it **once**, at the moment the
account is created or changes state:

- a sign-up through any real flow writes `MEMBER`;
- the seeded demo world and the RFC 2606 test accounts write `DEMO` / `TEST`;
- the support widget writes `GUEST_CONTACT`;
- erasure writes `ERASED` and keeps the row for the AML join keys;
- staff promotion/demotion writes `STAFF` / `MEMBER`.

**Backfill.** `UPDATE "User" SET "memberKind" = ...` derived from the current
rules, with the address patterns evaluated in the same order the predicate
uses today — the backfill is the *current* rules, so it changes no figure. It
runs as a separate, additive migration with the rule table in the migration
comment, never as an edit to an applied migration.

**Rollout.** Write the column, backfill it, keep reading the address rules,
and compare the two answers in the parity test until they agree for every
account. Only then switch the predicate and the filter to the column, in one
change, and drop the address rules from the read path (the cleanup rule keeps
its own list, which is a different question).

**Why it is not done in this step.** The column changes the schema, the
backfill has to run on every environment, and the switch has to be proven
against live data. It is worth doing before the platform has real members:
after that, the backfill has to run over accounts that were counted the
other way.

## Phase B — behaviour-triggered lifecycle messaging (implemented, switch off)

- **What may be sent, and why it is not marketing.** Only three things, and
  only when the member's own behaviour produced the state that makes them
  relevant:
  - **Onboarding nudge (SERVICE)** — the member started a step they have not
    finished (profile or identity verification). It is a completion nudge
    about something already started. The step is an **account-level** fact
    (one profile, one verification), so a dual-role account gets one onboarding
    note rather than two near-identical ones.
  - **Dormant note + follow-up (PROMOTIONAL)** — the member has been silent for
    30 days, then 45.
  - **Lapsed note (PROMOTIONAL)** — the member has been silent for 60 days. It
    is the last note of the sequence.
- **Consent split.** SERVICE traffic does not need marketing consent, because
  it is about something the member already started. PROMOTIONAL traffic
  additionally requires the existing `marketing_communications` consent and
  honours `emailBroadcastOptOutAt`. **Legal must confirm this split under the
  PDPP before the master switch is turned on.**
- **One mute, three doors.** The email footer, the Telegram inline button and
  the settings screen all write the same two fields
  (`NotificationPreference.lifecycleMutedAt` and `lifecycleChannel`), so
  stopping the reminders on one channel stops them everywhere. The email footer
  uses a **separate** lifecycle-scoped HMAC token: a broadcast token cannot
  mute the reminders and a lifecycle token cannot opt out of broadcasts. Both
  token types now carry an issue time and **expire after 90 days** (undated
  v1 tokens are no longer accepted), and the public rate limit is keyed on
  the **token hash plus the client address**, so a shared NAT cannot spend
  everyone's allowance and an address rotation cannot spend one link's. The
  public route `POST /api/v1/email/unsubscribe` was **extended** with a
  `scope` field rather than duplicated; the two new lifecycle-preference
  routes are authenticated.
- **Gates, in order.** dedupe key → mute/preference → channel priority →
  cap/sunset → quiet hours. An explicit channel choice is honoured **without
  fallback**: a member who chose Telegram and has no linked chat gets nothing
  rather than being quietly rerouted to email.
- **Allowances.** At most one lifecycle message per member per 24 hours
  **across both journeys** of a dual-role account, and at most three per lapse
  before the journey is sunset. Only PROMOTIONAL messages spend the lapse
  budget; a SERVICE nudge never retires a member.
- **A second lapse is not a silence.** `UserLifecycle.lapseEpisode` is
  incremented when a lapsed or sunset member returns, and the win-back dedupe
  keys carry it from episode 1 (`dormant:e1`, `dormant-followup:e1`,
  `lapsed:e1`). Episode 0 keeps the **original** key, so a member who already
  received the first note is not sent it again after this ships. The member
  who lapses again can be win-back messaged again. Onboarding keys stay
  lifetime-unique on purpose: **one nudge per step, ever**.
- **No starvation, no insert-per-tick.** SERVICE (onboarding) and PROMOTIONAL
  (win-back) candidates are selected in separate queries, and the mute and
  marketing-consent filters are pushed into SQL, so a permanently rejected
  row cannot occupy a batch slot. A rotating `lastEvaluatedAt` cursor moves
  every evaluated row to the back, and the `(stage, sunsetAt, stageChangedAt)`
  index supports the walk.
- **Recency is checked at dispatch, not only by the daily scan.** The fresher
  of `User.lastActiveAt` and the lifecycle mirror wins, and a DORMANT/LAPSED
  candidate must still satisfy its idle threshold. A member active today
  produces **zero** candidates. Onboarding candidates additionally require at
  least 24 hours of quiet: a member who acted today is not stuck.
- **The KYC nudge knows its states.** `cachedKycStatus` is one of `PENDING`,
  `UNDER_REVIEW`, `VERIFIED`, `REJECTED` (or null). `UNDER_REVIEW` is **not**
  nudged - the member already submitted and is waiting on a person.
  `REJECTED` gets its own SERVICE template (`onboarding.kyc.rejected`) asking
  the member to review and resubmit, not to "finish" anything.
- **Consent means the LATEST record.** `ConsentRecord` is append-only, so
  "any granted row" would still match a member who withdrew. The dispatch
  query takes the latest record per `(userId, purpose)` in SQL (row number
  over `grantedAt`, id) and requires it to be granted. Grant-then-withdraw
  means no promotional send.
- **A bounded retry, never a daily failed insert.** Previous sends are loaded
  by the candidates' dedupe keys (any status, any age) and re-read inside a
  per-member lock. `SENT` and `SENDING` are duplicates. A `FAILED` row is
  retried only when `attemptCount < 3` **and** its last attempt is at least
  24 hours old; otherwise it is left alone. The unique constraint is now only
  a race safety net, not the dedupe mechanism.
- **One in-flight send per member.** A Redis NX lock per user (60-second TTL,
  token release) stops two overlapping ticks delivering two different
  messages to one person, and the 24-hour cap is re-checked **inside** the
  lock. `sentAt` is the real delivery-completion time, and the in-memory
  counters and suppression sets advance only after the database write
  succeeds. A row-local error is logged and counted without breaking the
  tick.
- **Quiet hours.** 21:00–07:00 in the member's own `User.timezone`. A message
  inside the window is **deferred, not sent**: no `MessageSend` row, no budget
  spent, no 24-hour allowance consumed. It is reconsidered on the next tick.
- **Idempotency and logging.** The `MessageSend` row is written **before** the
  channel is called and its `dedupeKey` is unique, so two workers - or a crash
  between the send and the bookkeeping - cannot produce two deliveries. Every
  attempt ends as `SENT` or `FAILED` with the provider reference or the
  failure reason and an incremented `attemptCount`.
- **Metadata is an allowlist, not a denylist.** Each event declares the only
  keys it may carry (`EVENT_METADATA_ALLOWED_KEYS`); anything unlisted is
  dropped, whatever it is called. The old PII-pattern denylist dropped useful
  keys like `statusCode` and never inspected values. The KYC events declare
  no keys at all, so no document type reaches the behavioural log.
- **The scan says when it could not finish.** Events are aggregated in SQL to
  one row per (member, role, event name) carrying the latest occurrence, the
  lifecycle upserts are written in batches of 100, and hitting the page cap
  logs an **error** with `truncated: true` instead of stopping silently.
- **Copy.** English and Amharic ship together; Amharic is a **draft pending
  native review**. Oromo and Tigrinya explicitly fall back to English and the
  fallback is logged on the `MessageSend` row (`localeFallback = true`).
  Lifecycle templates may not contain a literal digit outside a
  `{{variable}}` — enforced by a CI test over all four locale files.
- **Channel choice.** Telegram → email → in-app by default. SMS is never
  chosen automatically and is not offered as a choice. Transactional
  notifications are not gated by the lifecycle switch and do not read the
  lifecycle mute.
- **Privacy.** `MessageSend` and `NotificationPreference` are included in the
  PDPP export and explicitly deleted during erasure. Erasure also clears
  `User.lastActiveAt`, deletes the cached `engagement:eligible:{userId}` and
  last-active Redis keys, and sweeps the engagement tables a **second** time
  after the erased address is in place, because a delayed `track()` could
  have written during the window. `recordEvent` re-reads the erased marker
  directly before every write, so a stale cached "eligible" answer cannot
  create a new row either.

## Phase C — proof statistics (implemented)

- **One service, one source.** `lib/proof/proofStats.ts` is the only code that
  may produce a publishable number about the platform. It reads the
  double-entry ledger, so every figure has an auditable source and two code
  paths cannot disagree about the same statistic.
- **What may be published.** Exactly three things: `escrow_held` (money
  currently held in escrow), `refunds_processed` (money returned to clients
  after a dispute) and `milestones_completed` (milestones completed and paid
  out). There is **no member count, no earnings figure, no success rate, no
  testimonial, no satisfaction score and no "money saved" claim**. "Saved from
  non-payers" is not a claim the platform makes anywhere: there is no evidence
  for it and no way to produce it.
- **Real accounts only.** The same eligibility filter as the event log
  excludes staff, demo/seed accounts, automated test addresses, guest
  contacts and suspended accounts. A milestone is counted only when **both**
  of its parties are real members.
- **Every figure has a written definition.** The catalogue is the only place
  the definition lives, and the read API returns it beside the figure. The
  definitions state the population, the direction of the money and what is
  excluded:
  - `escrow_held` — money currently held in escrow for milestones whose
    client and freelancer are both members in good standing. Milestones
    involving staff, demo, test, guest or suspended accounts are excluded.
  - `refunds_processed` — money returned to clients after a dispute, for
    milestones between members in good standing.
  - `milestones_completed` — milestones **fully released** to the freelancer:
    the released amount equals the funded amount and no part was refunded. A
    partial release is not a completed milestone. (The old rule treated any
    release debit as completion and counted a 2M release on a 6M milestone.)
- **Fail closed.** A negative per-holder held or refunded balance, an
  escrow-pool journal whose reference type the service does not know, an
  escrow journal that names no existing milestone **or gig order**, or a
  per-holder total that does not equal the pool balance all **refuse the
  whole day's snapshot**. The pool is shared by milestones and gig orders, so
  reconciliation sums both; the published figures stay milestone-only. No row
  is written, the previous snapshot stays published, the job throws so the
  queue marks it failed, and the structured log carries
  `alert: "proof-stats-anomaly"`. A `Math.max(0, …)` clamp is not used: hiding
  a negative balance would publish a figure the ledger does not support.
- **Aggregate only.** A `ProofStatSnapshot` row has no member id, no name and
  no transaction reference, and the table has no foreign key to `User`.
- **Threshold per statistic.** Below its threshold a statistic is **not
  published**: the snapshot stores `value = NULL` (not `0`, because
  "withheld" and "zero" are different statements), the web hides it entirely
  and the message surfaces fall back to describing the mechanism. A statistic
  is never rounded into existence and never partially shown.
- **Coarse buckets.** An ETB amount is rounded **down** to a bucket (default
  50,000 ETB) before it is published, so a published figure cannot be used to
  reconstruct one person's payment. The exact value stays server-side in
  `rawValue` for audit.
- **One consistent read.** The pool balance, the milestone ids and the chunked
  journal reads all happen inside one `REPEATABLE READ` transaction, and the
  snapshot writes happen in that same transaction. Chunking (500 milestone ids
  per query) no longer means the chunks can straddle a posting.
- **Dated and daily.** Every figure carries the moment the ledger was true,
  and there is at most one snapshot per statistic per day. A Redis
  single-flight lock (`proof:stats:snapshot-lock:<day>`, six-hour TTL) stops
  two workers computing the same day at once; a worker that loses the race
  skips without writing. A snapshot older than **three days** is not
  presented as current: the read hides it rather than showing a stale figure.
  The read is cached for 60 seconds and a successful snapshot invalidates the
  cache.
- **The date travels with the figure.** The lifecycle proof line quotes the
  amount only together with its as-of date (`proof_escrow_as_of_line`). An
  amount without a date falls back to the mechanism sentence, so an undated
  number is never presented as current.
- **Authenticated only.** `GET /api/v1/proof/stats` requires a session; there
  is no public route, and the demo/mock store is deliberately not allowed to
  answer it.
- **Escrow is labelled as escrow.** The copy says "currently held in escrow"
  — the money is held, not earned, and the figure never says otherwise.
- **Refunds come from the ledger.** A refund is counted only when its journal
  exists. A milestone row that says "refunded" without a ledger entry behind
  it contributes nothing.

## Phase E — staff-only funnel and retention metrics (implemented)

- **One service, one source.** `lib/engagement/retentionMetrics.ts` is the only
  code that may produce a funnel or a retention figure. It reads the same
  `EngagementEvent` log and the same marketplace records the rest of the
  platform writes, so every figure traces back to a row.
- **Staff only.** The route is `GET /api/v1/admin/engagement/metrics`, gated on
  the dedicated **`engagement.view`** permission (no longer the financial
  `reports.view`), and is read by one Operations Console page
  (`Member Retention`). **No public marketing surface exposes these figures**,
  and no member-facing surface reads them.
- **Real accounts only.** The same eligibility filter as the event log and the
  proof statistics excludes staff, demo/seed accounts, automated test
  addresses, guest contacts and suspended accounts. A contract counts only
  when **both** parties are real members, and a proposal counts only when the
  job's client is a real member.
- **Facts from the database, not from cached counters.** A posted job is a row
  in `Job`, a published gig is a `Gig` with status `ACTIVE` (a DRAFT, PAUSED,
  REJECTED or ARCHIVED gig is not an offer), and a completed job is a
  completed contract. `User.totalJobsPosted`, `User.totalJobsCompleted` and an
  unfiltered relation count are never read.
- **Signed means both sides accepted.** `TRANSACTED` requires
  `clientAcceptedAt` **and** `freelancerAcceptedAt`, and excludes
  `CANCELLED`/`TERMINATED`. A contract row on its own is only an offer.
- **Completed means fully paid out.** `COMPLETED` requires
  `Contract.status = COMPLETED` **and every milestone `RELEASED`**. A
  `PARTIAL_REFUND` or `REFUNDED` milestone means the client was refunded, so
  the contract is not completed; one released milestone is not completion.
  The step is labelled "Contract completed".
- **Aggregate only.** No member id, name, email or transaction reference
  appears in the response.
- **Threshold per figure, and "<5" for a small step.** A journey population
  below `RETENTION_METRICS_MIN_BASE` publishes **nothing** - not a partial
  ladder, not a zero. A registration month below
  `RETENTION_METRICS_MIN_COHORT` is withheld entirely and the console says how
  many months were withheld. Inside a published ladder, a step with one to
  four members is shown as **`<5`**, with `members` and `rate` returned as
  `null` so the exact small count cannot leak either. An exact zero stays
  zero.
- **A nested ladder.** Each step of the funnel requires every earlier step, so
  the counts can never run backwards: `Registered → Contact verified →
  Identity verified → First marketplace action → Contract signed → Contract
  completed`. The ladder deliberately excludes "profile started", because a
  member may transact without completing a profile.
- **Activity aggregated in SQL.** Cohort activity is grouped per member and
  UTC month in one query that joins a cohort CTE instead of shipping every
  event to the app, and it runs under a `statement_timeout`.
- **Honest coverage.** A month that has not finished, a month the event log
  did not cover, and a month whose records have passed **or straddle** the
  retention window are all reported as **not measurable** - never as zero.
  Tracking that began exactly at a month's first instant covered the whole
  month (`>` not `>=`). Coverage is measured from the fixed tracking-start
  constant `ENGAGEMENT_TRACKING_START`, so purging old events cannot move the
  start forward. "Not measurable" and "nobody came back" are different facts.
- **A UTC, batched event sweep.** The retention cutoff is computed by the
  shared `lib/engagement/calendar.ts` helper, which clamps the day to the end
  of the target month (2026-03-31 minus 13 months is 2025-02-28, not the
  2025-03-03 that `setMonth()` overflow produced). Expired events are deleted
  in batches of 5,000 instead of one unbounded `deleteMany`.
- **Dated and briefly cached.** Every response carries `asOf` and
  `computedAt`, and the answer is cached for five minutes so a console
  refresh is not a full member scan. A cache failure recomputes; it never
  fabricates.

## Step 5 - safety rails (implemented 2026-12-16)

Lifecycle delivery now has the operational rails required before it can be
switched on for real members. `LIFECYCLE_MESSAGING_ENABLED` is still `false`
by default, and none of these rails touches transactional mail.

- **Dry run (`LIFECYCLE_DRY_RUN`, default `false`).** The dispatch tick runs the
  full pipeline - runtime controls, candidate selection, allowlist, gates,
  quiet hours, rendering, per-member lock and the in-lock cap re-check - but
  delivers nothing. A message that would have been sent is written as
  `SKIPPED` with `skipReason = "dry_run"` under a separate **`dryrun:`**
  dedupe namespace, so a dry run can never block the later real send. It does
  not advance `lastMessageAt`, the lapse counter or the real 24-hour
  allowance; the tick summary reports these as `wouldSend`, not `sent`.
- **Rollout allowlist (`LIFECYCLE_ALLOWLIST_USER_IDS`, default empty =
  everyone).** A comma-separated set of member ids is checked **before the
  gates**. An unlisted candidate is counted (`notAllowlisted`) but gets no
  `MessageSend` row, no gate reason and no allowance spent. Rollout order:
  dry run, then a staff allowlist for 7 days, then everyone.
- **Audited runtime pause in Postgres.** `LifecycleControl` holds `global`
  (pause everything) and `template:<templateKey>` (disable one template)
  rows. Staff change them through `GET`/`PUT
  /api/v1/admin/lifecycle/controls...` (`engagement.view` to read,
  `settings.manage` to mutate); every change requires a 3-300 character
  reason and writes an `AuditLog` row with who/when/why in the same
  transaction. The tick reads the table every run through a 5-second cache,
  and a write invalidates that cache. **If the pause state cannot be read,
  lifecycle does not send** (`controlReadFailed`, alert
  `lifecycle-control-read-failed`); a failed read is never cached. The env
  var remains the default-off fallback, not a runtime toggle.
- **Stale-SENDING reaper.** Every tick, even with the env switch off, rows
  still `SENDING` after 30 minutes become `FAILED` with `failureReason =
  "stale"`. A non-zero count logs `alert: "lifecycle-stale-sending"` and
  notifies staff with `engagement.view`. A reaper failure is logged and
  counted without aborting the rest of the tick.

The dispatch summary now also reports `dryRun`, `wouldSend`, `notAllowlisted`,
`templateDisabled`, `staleReaped`, `paused` and `controlReadFailed` alongside
the existing counters, so an operations log line says exactly why nothing went
out. Regression coverage includes a **transactional password-reset email still
going out while lifecycle is paused**, a dry-run row not blocking the real
send, an allowlisted/unlisted pair proving the allowlist runs before the
gates, fail-closed behaviour with the control table renamed away, and the
30-minute reaper boundary.

## Step 6 - delivery, visibility and launch checklist (implemented 2026-12-17)

Lifecycle delivery and staff visibility were completed without changing the
default-off master switch or touching transactional mail.
`LIFECYCLE_MESSAGING_ENABLED` remains `false`.

- **Email is clickable, one-click compliant and honest about its language.**
  The lifecycle HTML email now renders the call-to-action as a real `<a href>`
  button and the footer unsubscribe URL as a real `<a href>` link, escaping all
  surrounding prose rather than the URL itself; the plain-text alternative keeps
  the raw URLs. `<html lang>` is the locale actually rendered (`en` or `am`), not
  hardcoded `en`. Delivery adds `List-Unsubscribe: <api unsubscribe URL>` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers; the API URL is
  built from `API_PUBLIC_URL` (with `FRONTEND_URL` only as the local fallback).
- **One-click unsubscribe accepts both clients.** `POST /api/v1/email/unsubscribe`
  reads `token`/`scope` from a JSON body or from the query string, so an RFC
  8058 one-click form POST from a mail client and the existing web unsubscribe
  call both work. The limiter keys on the body-or-query token hash plus client
  IP, and the audit row records `email_unsubscribe_link` for a body token or
  `list_unsubscribe_one_click` for a query token.
- **Telegram carries a CTA as well as the mute.** The Telegram message now has a
  URL button labelled from the locale (`lifecycle_cta_button`) on its own row
  above the existing `lifecycle:mute` callback button; the raw action URL is
  removed from the message text. The new locale keys `lifecycle_cta_button` and
  `lifecycle_unsubscribe_link` exist in all four bot locale files (English and
  Amharic written; Oromo and Tigrinya fall back to English with
  `localeFallback` recorded as before).
- **Staff-only lifecycle ops metrics.** `GET /api/v1/admin/lifecycle/metrics`
  (`engagement.view`, same staff audience as the retention metrics) returns
  aggregate counts only: sends by status (`SENDING`/`SENT`/`FAILED`/`SKIPPED`,
  pre-zeroed), template and channel (pre-zeroed), terminal failure rate
  `FAILED / (SENT + FAILED)` (`null` when there are no terminal sends, never a
  fabricated 0%), separate lifecycle-mute and broadcast-opt-out counts/rates over
  the eligible-member population (`null` when that population is zero), the
  stale-SENDING count using the reaper's exact predicate (`SENDING` with
  `updatedAt` older than 30 minutes, plus the cutoff), and last scan/dispatch
  run telemetry (`{ readOk, scan, dispatch }`). Run telemetry is written to
  Redis under `lifecycle:run:v1:scan` and `lifecycle:run:v1:dispatch` by a
  runner wrapper around both jobs: a clean return (including "switch off" or
  "paused") records `ok: true` with aggregate counters, a thrown failure records
  `ok: false, summary: null` and rethrows for BullMQ, and an unreadable Redis
  reports `readOk: false` rather than "never ran". A failed metrics query returns
  `503 LIFECYCLE_METRICS_UNAVAILABLE`.
- **Operations Console panel.** The `Member Retention` page now mounts a
  separate `LifecycleOpsPanel` with its own loading/error/refresh state. It
  shows the aggregate-only sends tables, failure rate, opt-out tiles, stale
  SENDING card and last scan/dispatch cards, using a dash for null rates and
  distinguishing "Never recorded" from "Run telemetry unavailable".
- **Launch checklist.** `docs/LAUNCH_CHECKLIST_LIFECYCLE.md` records the gates
  that must be completed and signed before the master switch is enabled: written
  legal sign-off on the SERVICE vs PROMOTIONAL split under the PDPP (first
  enablement is SERVICE onboarding nudges only; promotional templates stay
  disabled), native Amharic review, owner-reviewed dry run, seven-day staff
  allowlist run, tested pause/template controls, and live staleness and
  reconciliation alert routes.
- **Verification:** `tests/lifecycle-delivery.test.ts` (3 real-DB tests: real
  CTA/unsubscribe anchors and headers, locale-aware `<html lang>`, Telegram URL
  CTA button), `tests/lifecycle-unsubscribe-one-click.test.ts` (2 tests: RFC
  8058 query-string form POST and the original JSON-body contract),
  `tests/email-transport.test.ts` (11 tests, including forwarding
  `List-Unsubscribe` headers through Brevo), `tests/lifecycle-metrics.unit.test.ts`
  (2 tests: null rate on zero population, terminal-only failure rate),
  `tests/lifecycle-metrics.test.ts` (5 real-Postgres/HTTP tests: permission
  matrix, aggregate counts and no per-member data, stale predicate, 503 on
  failure, never-run vs unreadable telemetry and run recording) and
  `apps/frontend/tests/retention-metrics-page.test.tsx` (13 tests, including the
  lifecycle panel, null-rate dashes, telemetry states and independent errors).

## Step 7 - in-app escrow transparency and freelancer first win (2026-12-17)

Step 7 changes read projections and in-app guidance only. It does not change
escrow funding, release, refund or withdrawal behavior, and it adds no schema,
migration or runtime configuration. `LIFECYCLE_MESSAGING_ENABLED` remains
`false`.

- **Milestone-level escrow transparency.** `GET /api/v1/escrow/milestones`
  returns `ledgerEntries` for each of the caller's own milestones. The service
  selects only `ESCROW_FUND`, `MILESTONE_RELEASE` and `DISPUTE_REFUND` journals
  whose `referenceId` is that milestone, ordered by `postedAt` then journal id.
  It projects the journal to the viewer: the gross escrow movement, the
  caller's own charge/net credit/refund where applicable, and only the caller's
  platform fee, provider fee and withholding. Internal account codes,
  counterparty amounts and platform revenue details are not returned.
  Non-applicable amount fields are `null`, not a misleading zero. The Escrow
  Center joins these entries to its contract rows and shows them behind an
  accessible per-milestone ledger toggle with explicit loading, error and empty
  states. Exact personal amounts are intentional; this is an authenticated
  member record, not an aggregate proof statistic.
- **Freelancer first-win path.** The freelancer dashboard mirrors the client
  checklist with three ordered steps: verify identity, send the first proposal,
  and win the first contract. Proposal guidance stays locked until KYC is
  verified, matching the existing Tier 1 proposal-submission gate; pending and
  rejected verification have distinct honest states. Completion comes from
  `GET /api/v1/jobs/proposals/mine` and the caller's own contract records, not
  demo counts. The checklist disappears after the freelancer has a contract,
  and the existing per-member show/hide preference controls it otherwise. It
  adds no percentage, earning estimate, urgency or platform performance claim.
- **Levels, referrals and experiments stay deferred.**
  `docs/FREELANCER_LEVELS_DRAFT.md` records internal DRAFT calibration values
  and the definitions/data review needed before any level threshold can be
  approved. None is implemented or member-visible. Referral and A/B work stays
  on hold. Any later referral design is limited to normalized phone,
  `faydaPsut` and existing KYC duplicate checks; device fingerprinting is
  prohibited.
- **Verification:** `apps/backend/tests/escrow-milestone-ledger-transparency.test.ts`
  (4 real-Postgres/HTTP tests: unfunded empty history, client funding,
  freelancer release deductions, client refund and non-party exclusion),
  `apps/frontend/tests/milestone-ledger-panel.test.tsx` (6 tests: exact amounts,
  null-field omission, loading/error, locale parity and the real API-joined row
  toggle), and `apps/frontend/tests/first-win-checklist.test.tsx` (7 tests:
  ordered steps, KYC lock/review states, honest progress, contract completion,
  role scoping and four-locale parity).

## Approved rules for later phases

These are implementation constraints, not claims that the behaviour already
exists:

1. Lifecycle messaging is disabled by default and can never gate transactional
   notifications. Sends are idempotent and logged, at most one per 24 hours per
   user, at most three per lapse before sunset, and deferred out of the
   21:00–07:00 Africa/Addis_Ababa quiet window. Deferral does not consume the
   24-hour allowance.
2. Gate order is dedupe key → mute/preference → channel priority → cap/sunset →
   quiet hours. Channel and locale come from the existing user/notification
   settings; no duplicate locale or timezone columns.
3. Service messages include transactional notices and nudges to finish an
   onboarding step the member already started. Dormant win-backs and new-job
   digests are promotional and require the existing broadcast/marketing
   consent in addition to lifecycle preference. Legal must confirm this split
   under the PDPP before lifecycle messaging is enabled.
4. English and Amharic copy must ship together; Amharic is a draft pending
   native review. Oromo and Tigrinya explicitly fall back to English and the
   fallback is logged on `MessageSend`. Lifecycle templates must not contain
   literal digits outside variables.
5. Every proof number must be computed by one shared service from real
   production ledger/escrow data, excluding staff/test/demo/seed accounts.
   Stats are aggregate-only, threshold-gated per statistic, timestamped, and
   snapshotted at most daily. ETB amounts are rounded down to coarse buckets.
   Below threshold, web hides the stat and message surfaces use an honest
   mechanism explanation. A ledger that does not reconcile refuses the
   snapshot instead of being clamped or published as zero, and a snapshot
   older than three days is hidden. No public landing-page numbers, invented
   urgency, testimonials, user counts, earnings or “saved from non-payers”
   claims.
6. Freelancer levels, referral work and A/B experiments are on hold. Numeric
   level criteria in `docs/FREELANCER_LEVELS_DRAFT.md` are unsourced internal
   DRAFT calibration values, never live thresholds or member-facing claims; real
   cohort evidence must replace or explicitly approve them before implementation.
   A later referral design may use only normalized phone, `faydaPsut` and the
   existing KYC duplicate checks, never device fingerprinting.

## Unsourceable numbers

The following must remain unclaimed until a real, reviewed data source and
minimum cohort exist. **Steps 0-7 add no source for any of them** - Phase C
publishes escrow held, money refunded and milestones completed, all read from
the ledger. The Step 6 lifecycle ops metrics are staff-only operational counts
and rates; they are not marketing claims. Step 7 shows a member their own exact
milestone records and checklist state, not a platform aggregate. The level
counts, rating floors, rates, observation windows and repeat-client minimum in
`docs/FREELANCER_LEVELS_DRAFT.md` are explicitly unsourced DRAFT calibration
values, not evidence or launched thresholds. None of these steps publishes a
member count, an earnings figure, a rate or a testimonial:

- total members, active freelancers, clients or completed sign-ups presented as
  marketing proof;
- total freelancer earnings, average earnings, income growth or "money saved";
- payment success rate, escrow protection rate, dispute rate or resolution time
  presented publicly;
- testimonial counts, satisfaction scores, retention uplift, conversion uplift
  or referral performance;
- freelancer level thresholds, rating floors, on-time-rate targets, observation
  windows or repeat-client minima presented as approved product rules; every
  such value in `FREELANCER_LEVELS_DRAFT.md` is an unsourced DRAFT placeholder;
- any cohort retention/funnel percentage, lifecycle send/failure/opt-out rate
  or stale-send count **outside the staff-only metrics surfaces**. Phase E
  builds the funnel/retention surface and Step 6 adds the lifecycle ops panel,
  but both are staff-only: funnel figures are threshold-gated and published only
  once the cohort is large enough to mean something, and none of these figures
  is ever copied onto a public or member-facing surface.

Existing real records may support carefully scoped internal calculations later;
their presence is not permission to turn them into public advertising copy.
