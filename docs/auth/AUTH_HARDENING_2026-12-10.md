# Authentication hardening — 2026-12-10

**Scope:** sign-up, sign-in, OAuth/Telegram provisioning, credential linking and
account recovery. This pass was executable — probes against the real test
database and service calls, not a source review — and every confirmed issue is
fixed in the same change.

Related: `docs/auth/PHASE0_AUTH_AUDIT.md` (the design this implements against),
`docs/SYSTEM_DESIGN.md` §3.1, `docs/API.md` (Authentication sections).

## Method

1. Map every auth entry point (`auth.routes.ts`, `oauth.service.ts`,
   `telegram.service.ts`, `telegram-code.service.ts`,
   `email-verification.routes.ts`, `middleware/auth.ts`).
2. Probe the live services against `marketplace_test`: measure login latency for
   an existing vs. missing account, race two first-ever OAuth sign-ins, create a
   Telegram-only account and inspect its post-signup state.
3. Turn each confirmed finding into a regression test that fails on the old
   behaviour, then fix the code.
4. Re-run the auth suites plus the full pre-completion check list.

## Findings and fixes

| # | Severity | Finding | Evidence (before) | Fix |
|---|---|---|---|---|
| A-1 | Medium | **Login timing oracle.** `loginUser` only ran Argon2 when a row matched, so a missing account answered far faster than a wrong password. The body was generic; the clock was not. | Local probe: existing-account median **37.7 ms**, missing-account **20.6 ms**. | `burnPasswordVerification()` verifies a cached hash of a random secret on the miss path. `tests/auth-login-signup-hardening.test.ts` asserts the missing path is at least half the existing path and above 5 ms. |
| A-2 | Medium | **Concurrent first social sign-in returned 500.** Two requests both observed "no account", both inserted, and the loser surfaced a raw Prisma `P2002` on `email`. | Probe: one of two concurrent `loginWithOAuthProfile` calls rejected with `Unique constraint failed on the fields: (email)`. | The provider id is written in the same insert as the email (`provisionOAuthAccount`), and the loser of a unique race re-reads the winner's row and signs in. Test: both promises fulfil and exactly one row exists. |
| A-3 | Medium | **A provider-asserted address was trusted as a merge key.** `loginWithOAuthProfile` treated "Google" as proof of a verified address and stamped `emailVerified: true` on any account it merged into. Apple's `email_verified` claim was ignored entirely. | Source + probe: an Apple profile with `email_verified: false` still merged into a federated account and marked its address verified. | `OAuthProfile.emailVerified` is now required. Google sets it from the signed `email_verified === true`; Apple's verifier refuses an unverified mailbox (`email_verified === true \|\| "true"`); Facebook's Graph response only exposes the confirmed primary address. The merge guard requires **both** `user.emailVerified` and `profile.emailVerified`, and provisioning writes `emailVerified` from the claim instead of `true`. |
| A-4 | High (usability → security) | **A federated account could never acquire a strong factor.** Telegram/OAuth rows hold a sentinel hash and `passwordSetAt = NULL`; `change-password` needs the current password and `reset-password` needs a mailbox. The account was permanently refused by every `requireFreshAuth` route (withdrawals, role switch, unlinking its only credential). | Service call: `registerTelegramUser` → `passwordSetAt: null`; `changePassword` throws `NoPasswordSetError`. | `POST /auth/password/set` + `setInitialPassword()`, gated on `requireRecentAuth(300)` (fresh session, not a strong factor — demanding one is the deadlock). Stamps `passwordSetAt`, bumps `sessionVersion`, returns a `["pwd"]` pair. `409 PASSWORD_ALREADY_SET` when a password exists, so a stolen session cannot replace a known password. |
| A-5 | High (usability → security) | **A federated account could never replace its placeholder address.** `telegram+<id>@yekis.local` cannot receive mail, so email verification 503'd, password reset was impossible, and Google linking was impossible (`linkGoogleToUser` requires the provider address to equal the account address). | Probe: `isDeliverableEmailShape("telegram+1@yekis.local") === true`, so the `EMAIL_NOT_USABLE` branch was unreachable and the route failed at delivery. | Added `isReservedEmailAddress()` (RFC 6761 `.local`/`.invalid`) and `POST /auth/email/address/start` + `/check`: prove a NEW address by OTP, bound to the account, then write it. `409 EMAIL_IN_USE` instead of a merge, plus a security notice to the old address. |
| A-6 | Low | **The last-credential guard lived only in the route.** Any other caller of `unlinkTelegramFromUser` could strip a Telegram-only account's only way in. | Service call on a Telegram-only row unlinked successfully. | Guard moved into the service (same rule as the route): refuses when `passwordSetAt` is NULL and the address is unverified. |
| A-7 | Low | **The Telegram deep-link handshake accepted a stale session,** bypassing the fresh-session requirement on the direct `POST /telegram/link` path. Binding an attacker's chat to a stolen long-lived session is a durable login. | Source: `/telegram/link/start` mounted only `requireAuth`. | `requireRecentAuth(300)` on the start call. `requireFreshAuth` is deliberately not used: a passwordless account has no strong factor and would deadlock. |
| A-8 | Low | **Telegram double-submit returned 500.** Two bot updates for the same new contact both inserted; the loser surfaced `P2002`. | Source + race behaviour. | `registerTelegramUser` catches a unique violation, re-reads the winning row and returns its session. A persistent collision on `telegramUserId` becomes `TELEGRAM_ALREADY_REGISTERED` (409), not 500. |
| A-9 | Low | **`withPlaceholderPhone` retried every unique violation** with a new random number, including `email`/`telegramUserId` collisions, then surfaced the raw Prisma error. | Source. | `uniqueConstraintTargets()` inspects the constraint; only a `phone` collision is retried. |
| A-10 | Informational | **Password reset request latency.** The route awaited token creation and mail delivery before answering, so a registered address took measurably longer than an unknown one. | Source. | The response is returned immediately and the work runs detached; delivery failures are logged exactly as before, and an undelivered token is still deleted by the service. |
| A-11 | Low | **The password policy disagreed with itself.** `changePassword` accepted 8 characters in both its route schema and its service check, while registration, reset and `/password/set` require 10 — so an account could be downgraded below the stated policy. | Source + a probe with an 8-character replacement. | All four paths and the Settings card now require 10. |
| A-12 | Low | **The Mini App login used the verifier's one-hour default.** `/telegram` read `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` (default 900s) but `/telegram/miniapp` passed no window, so the default 3600s applied. | Source. | `/telegram/miniapp` now reads the configured window; registration stays at the tighter 600s cap. |

## Not changed (and why)

* **Refresh-token reuse detection.** Refresh tokens rotate but are not recorded
  in a session registry, so a leaked *old* refresh token stays valid for its
  remaining lifetime. `sessionVersion` covers revocation (password change,
  reset, staff action). A per-token registry is the one open item from
  `PHASE0_AUTH_AUDIT.md` §7.7 and needs a schema plus a migration; it is
  documented as a known limitation rather than half-built. A naive
  Redis-only "spent token" marker was considered and rejected for this pass:
  two tabs refreshing the same token within milliseconds is normal, and
  without a grace window that recognises the immediately-preceding token the
  detector would log honest members out — a worse failure than the gap it
  closes. Doing it properly means a family id shared across rotations and a
  short replacement cache, i.e. the `AuthSession` design already written down.
* **Automatic account merging.** Never. Two accounts are two accounts. The
  product instead makes the collision recoverable: the address-change route
  answers `EMAIL_IN_USE` with guidance, and the Telegram deep link can release a
  provably empty bot shell. A shell that has gained a password or any activity
  is refused, because moving its identity would be a silent merge.
* **tokens in `localStorage`.** Deliberate and documented; mitigated by the
  tighter CSP and per-device revocation.

## Journey walkthrough (the messy one)

1. **Google sign-in with no prior account** → provisions a CLIENT row with
   `emailVerified` from Google's claim, a PENDING KYC record and an empty
   wallet. No 500 under concurrency.
2. **Leave.** Nothing is guessed; no shell is left in a half-linked state.
3. **Telegram login** → provisions a separate row (Telegram id is the
   credential). This is a second account by design.
4. **Set a password on the Telegram row** → `/auth/password/set` succeeds on the
   fresh session and returns `["pwd"]` tokens. The account can now step up.
5. **Try to link Google on the Telegram row** → the address is the internal
   placeholder, so `linkGoogleToUser` answers `EMAIL_MISMATCH` with guidance or,
   after adding the Google address, `EMAIL_IN_USE` because the Google-created
   account owns it. There is no silent merge.
6. **Return to the Google account** → set a password there too (it was
   passwordless), then connect Telegram from Settings. The deep link starts on
   the recent session and the bot binds the chat. The empty Telegram shell is
   released **only** if it never gained a password, activity or KYC — which is
   exactly the rule that keeps step 4 safe.

## Regression tests

`apps/backend/tests/auth-login-signup-hardening.test.ts` (14 tests) covers
A-1…A-6 and A-8. `tests/critical-fixes.test.ts` and `tests/telegram-auth.test.ts`
were updated to pin the new invariants:

* the merge guard sits inside `mergeIntoExistingAccount`, before the provider-id
  write;
* the only way past it requires both sides to have verified the address;
* no existing account is reachable on `!profile.emailVerified`;
* the last-credential guard is enforced by the service.
