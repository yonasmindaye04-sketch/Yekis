# Lifecycle Messaging Launch Checklist

This is the gate between "the lifecycle code is complete" and "the first real
member receives a lifecycle message". It is a checklist, not a claim that the
human sign-offs below have already happened. Every unchecked box is a blocker.

`LIFECYCLE_MESSAGING_ENABLED` stays `false` (the default) until every
mandatory item is checked, dated, named and linked to evidence. The switch is
read per dispatch tick; pausing through the staff controls is immediate and
does not require a redeploy.

Source of truth for behaviour: `docs/ENGAGEMENT_RETENTION.md` and
`docs/API.md` (lifecycle controls and metrics). Implementation:
`apps/backend/src/lib/engagement/lifecycle.messaging.ts`,
`lifecycle.controls.ts`, `lifecycleMetrics.ts`, `lifecycle.runTelemetry.ts`.

## Template map (SERVICE vs PROMOTIONAL)

The template catalogue is `LIFECYCLE_TEMPLATES` in
`apps/backend/src/lib/engagement/lifecycle.copy.ts`.

| Template key | Stage | Category | First enablement |
|---|---|---|---|
| `onboarding.client` | ONBOARDING | SERVICE | Allowed |
| `onboarding.freelancer` | ONBOARDING | SERVICE | Allowed |
| `onboarding.account` | ONBOARDING | SERVICE | Allowed |
| `onboarding.kyc.rejected` | ONBOARDING | SERVICE | Allowed |
| `dormant.client` | DORMANT | PROMOTIONAL | Disabled |
| `dormant.freelancer` | DORMANT | PROMOTIONAL | Disabled |
| `dormant.followup.client` | DORMANT | PROMOTIONAL | Disabled |
| `dormant.followup.freelancer` | DORMANT | PROMOTIONAL | Disabled |
| `lapsed.client` | LAPSED | PROMOTIONAL | Disabled |
| `lapsed.freelancer` | LAPSED | PROMOTIONAL | Disabled |

First enablement is **SERVICE onboarding nudges only**. Promotional templates
stay disabled through `LifecycleControl` template rows until a separate
written legal sign-off and a later launch decision.

## 1. Written legal sign-off on the SERVICE vs PROMOTIONAL split (PDPP)

- [ ] Written legal sign-off is on file confirming that, under the PDPP, the
      four SERVICE onboarding templates above are completion nudges for a step
      the member already started and do not require marketing consent, while
      every dormant/lapsed template is PROMOTIONAL and requires the existing
      `marketing_communications` consent plus lifecycle preference.
- [ ] Sign-off confirms first enablement is SERVICE onboarding nudges only,
      and that promotional traffic waits for a separate written approval.
- [ ] Sign-off confirms the member-facing unsubscribe/mute mechanism
      (email link and one-click `List-Unsubscribe`, Telegram mute button,
      Settings) and the 24-hour cap / quiet-hours / sunset rules are acceptable
      for the first enablement.

Evidence to attach: signed document reference or URL.

| Field | Value |
|---|---|
| Signed by (name, role) | |
| Date | |
| Document reference / URL | |
| Legal conditions or caveats | |

## 2. Native Amharic review

- [ ] A native Amharic reviewer has read every `lifecycle_*` string in
      `apps/backend/src/modules/bot/locales/am.json`: all subjects and bodies,
      `lifecycle_step_profile`, `lifecycle_step_kyc`, `lifecycle_cta_button`,
      `lifecycle_mute_button`, `lifecycle_mute_confirm`,
      `lifecycle_unsubscribe_link` and `lifecycle_email_footer`.
- [ ] Review covers email subject/body/CTA/footer, Telegram body and buttons,
      and the agreement to ship English and Amharic together. Oromo and
      Tigrinya deliberately fall back to English and are recorded as
      `localeFallback = true` on `MessageSend`.
- [ ] Review confirms no literal digits outside `{{variable}}` placeholders,
      no urgency/scarcity/shame, and no unsupported claim.
- [ ] Any changes from review are made in all four locale files and the
      locale-parity gate (`pnpm check:doc-parity`) passes.

Evidence to attach: reviewer name, date, commit/PR reviewed.

| Field | Value |
|---|---|
| Reviewed by (native Amharic reviewer) | |
| Date | |
| Version / commit reviewed | |

## 3. Dry run reviewed by the owner

Dry run sends nothing. It requires `LIFECYCLE_MESSAGING_ENABLED=true` with
`LIFECYCLE_DRY_RUN=true`; the pipeline runs end to end and writes `SKIPPED`
rows with `skipReason = "dry_run"` under the separate `dryrun:` dedupe
namespace. It does not advance `lastMessageAt`, the lapse budget or the real
24-hour allowance, and a dry-run row cannot block the later real send.

- [ ] Staff disable every PROMOTIONAL template through the audited control
      route (with a reason), leaving only the four SERVICE templates active.
- [ ] Run with `LIFECYCLE_MESSAGING_ENABLED=true`, `LIFECYCLE_DRY_RUN=true`
      and an empty allowlist (or a small explicit list) for at least one full
      dispatch cycle.
- [ ] Owner reviews the dry-run output: `MessageSend` rows are `SKIPPED` with
      `skipReason = "dry_run"`, dispatch summary reports `wouldSend` rather
      than `sent`, and the staff panel (`GET /api/v1/admin/lifecycle/metrics`)
      shows the counts, templates and run telemetry.
- [ ] Confirm only SERVICE onboarding templates appear, quiet hours defer
      rather than send, and no real delivery (email, Telegram, in-app) happens.

Review evidence: metrics snapshot (`generatedAt`, sends by status/template/
channel, `runs` telemetry), representative `MessageSend` rows, and the
owner's written approval to proceed to the allowlist run.

| Field | Value |
|---|---|
| Reviewed by (owner) | |
| Date | |
| Dry-run window | |
| Evidence reference | |

## 4. Seven-day staff allowlist run

Staff accounts are excluded from lifecycle eligibility. "Staff allowlist"
means a small, staff-chosen set of real consenting test/owner-approved member
ids in `LIFECYCLE_ALLOWLIST_USER_IDS`; everyone else is counted as
`notAllowlisted` and gets no `MessageSend` row and spends no allowance.

- [ ] Dry run is turned off (`LIFECYCLE_DRY_RUN=false`) and the allowlist is
      set to the approved member ids. PROMOTIONAL templates remain disabled.
- [ ] Run continuously for **7 consecutive days** with the allowlist in place.
- [ ] Each day, record `GET /api/v1/admin/lifecycle/metrics` (or the Member
      Retention page lifecycle panel): sends by status/template/channel,
      failure rate, stale SENDING count, lifecycle mute and email broadcast
      opt-out counts/rates, and last scan/dispatch runs (`ok`, timestamps,
      summary counters).
- [ ] Confirm unlisted members produce no `MessageSend` rows (only
      `notAllowlisted` counter movement).
- [ ] Confirm email delivers a real CTA link and a real unsubscribe link,
      and that `List-Unsubscribe` and `List-Unsubscribe-Post:
      List-Unsubscribe=One-Click` headers are present and one-click POST
      succeeds (audit source `list_unsubscribe_one_click`).
- [ ] Confirm Telegram delivery carries a URL CTA button on its own row and
      the mute button; muting stops all lifecycle channels for that member.
- [ ] Confirm stale SENDING reaping and failure handling behave during the
      week (any stale count > 0 is investigated and recorded), and that no
      transactional email (e.g. password reset) is blocked or muted.

Evidence: seven daily metrics snapshots and the operator's sign-off.

| Field | Value |
|---|---|
| Allowlist member ids (or reference) | |
| Start date | |
| End date (7 days) | |
| Operator / owner sign-off | |
| Daily snapshots reference | |

## 5. Pause tested

Use the audited runtime controls (`PUT /api/v1/admin/lifecycle/controls/...`,
`settings.manage`, 3-300 character reason). Every change writes a
`LifecycleControl` row and an `AuditLog` row in the same transaction.

- [ ] Global pause tested: set `paused: true` with a reason, verify the next
      dispatch tick sends nothing, the run summary reports `paused: true`, the
      audit row is `LIFECYCLE_CONTROL_DISABLED`, and transactional email
      still delivers.
- [ ] Resume tested: set `paused: false` with a reason, verify sends resume
      (within the allowlist) and the audit row is `LIFECYCLE_CONTROL_ENABLED`.
- [ ] Template disable/re-enable tested on one SERVICE template; verify no
      row is created for a disabled template and the summary counts it under
      `templateDisabled`.
- [ ] Fail-closed read tested: confirm an unreadable `LifecycleControl` table
      produces no lifecycle send (`controlReadFailed` and log alert
      `lifecycle-control-read-failed`); the automated coverage is
      `tests/lifecycle-safety-rails.test.ts`. Record the staging drill or test
      evidence.
- [ ] After the drill the system is returned to the intended state for the
      rollout stage (paused or allowlisted), and the state is recorded here.

| Field | Value |
|---|---|
| Pause test date / operator | |
| Resume test date / operator | |
| Evidence (audit log ids / screenshots) | |

## 6. Staleness and reconciliation alerts live

- [ ] Confirm the stale-SENDING alert path is live in the target environment:
      the dispatch tick always runs the reaper (even while messaging is off);
      rows `SENDING` longer than 30 minutes become `FAILED` with
      `failureReason = "stale"`, a non-zero count logs
      `alert: "lifecycle-stale-sending"` and sends a staff notification routed
      to `engagement.view` through `notifyStaffOfEvent`. Confirm the
      monitoring/on-call route receives that log alert, and that
      `lifecycle-control-read-failed`, `lifecycle-stale-reaper-failed` and
      `lifecycle-stale-alert-failed` are routed too.
- [ ] Confirm the staff lifecycle ops panel shows stale SENDING count, failure
      rate and last run telemetry, and that an unreadable Redis telemetry read
      is shown as "Run telemetry unavailable", not as "never ran".
- [ ] Confirm the existing reconciliation alerts remain live and routed:
      reconciliation mismatch visibility in the Operations Console and staff
      notification `PAYMENT_RECEIVED_FOR_UNFUNDABLE_MILESTONE`
      (`reconciliation.view` / `payments.view`), plus the proof-statistics
      anomaly log alert (`proof-stats-anomaly`). Lifecycle messaging never
      writes ledger entries and must not change those paths; confirm no
      lifecycle code path moved money.
- [ ] Run one end-to-end alert test for each path (or attach the staging
      drill evidence) and record where the alert landed.

| Field | Value |
|---|---|
| Alert route confirmed by | |
| Date | |
| Staleness alert test evidence | |
| Reconciliation alert test evidence | |

## Final enablement record

All of the following must be true before removing the allowlist and enabling
lifecycle messages for all eligible members:

- [ ] Legal sign-off recorded (section 1).
- [ ] Native Amharic review recorded (section 2).
- [ ] Owner dry-run approval recorded (section 3).
- [ ] Seven-day allowlist run completed without unresolved failure or
      complaint (section 4).
- [ ] Pause and template-disable tested with audit evidence (section 5).
- [ ] Staleness and reconciliation alert routes confirmed live (section 6).
- [ ] Promotional templates remain disabled unless a separate written legal
      sign-off covers them.
- [ ] Rollback plan understood: set `paused: true` through the audited control
      route (immediate on the next tick) or set
      `LIFECYCLE_MESSAGING_ENABLED=false` and restart the worker; both stop
      lifecycle sends only, and transactional mail is unaffected.

| Field | Value |
|---|---|
| Final enablement approved by | |
| Date | |
| Environment / commit | |
