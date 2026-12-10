# Security remediation — client/freelancer test findings (2026-12-09)

_Status: all eleven findings fixed in code and covered by the checks listed at the end._

Scope: the client/freelancer-facing surface — chat attachments, job proposals, escrow and
wallet writes, disputes, portfolio, and signup. The historical audit reports in this
directory (`AUDIT_JOBS_CHAT_BOT.md`, `AUDIT_FINANCE_WORKERS.md`,
`AUDIT_ADMIN_RBAC_GIGS_DISPUTES.md`, `AUDIT_FRONTEND_WIRING.md`) remain as the
point-in-time evidence that produced these findings; this file records what changed.

## Summary

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Critical | Chat attachment path traversal → arbitrary file read | Canonical key validation + single decode + containment |
| 2 | High | Dispute raise/revision can rewrite a settled row → double payout | Conditional claims in one transaction |
| 3 | High | Proposal withdraw/reject races acceptance | Conditional `updateMany` on expected status |
| 4 | Medium | Money-moving routes lacked step-up authentication | `requireFreshAuth(300)` on funding, submission, acceptance, dispute withdrawal |
| 5 | Medium | Withdrawal OTP could be replayed in a race | Approval consumed inside the payout transaction |
| 6 | Medium | `/chat/direct` enumerated accounts and leaked emails | User ID only; email removed from member user cards |
| 7 | Medium | Portfolio ignored profile `PRIVATE` / `PROPOSERS` visibility | Portfolio follows profile rules |
| 8 | Medium | Applicant email shown to job posters | Email removed from the proposal list projection |
| 9 | Low | Registration revealed whether an email/phone exists | Duplicate signups return the same `202` body |
| 10 | Low | Proposal upload accepted files from any account | Tier 1 KYC + freelancer role + not-the-job's-client |
| 11 | Low | SPA CSP allowed inline scripts | `script-src` no longer contains `'unsafe-inline'` |

## 1 — Chat attachment file read (Critical)

**Before.** `GET /api/v1/chat/attachments/:key(*)` decoded the route parameter a second
time and passed the result to a local-disk fallback that resolved it against
`process.cwd()/uploads`. `chat-attachments/%252e%252e/%252e%252e/%252e%252e/.env`
decoded once by Express and once by the route became `../../../.env`, so any registered
account could read the server's environment file.

**After.**

- `apps/backend/src/lib/chatAttachmentKey.ts` defines the only accepted shape —
  `chat-attachments/<2 hex>/<uuid>-<sanitised name>` — and
  `isChatAttachmentKey` / `canonicalChatAttachmentUrl`.
- `chat.routes.ts` uses Express's already-decoded `req.params.key`; the second decode is
  gone.
- `authorizeAttachmentAccess` refuses anything that is not a canonical key before the
  message lookup, and `sendMessage` canonicalises a client-supplied reference before it is
  persisted.
- `getChatAttachmentStream` re-checks the key and requires the local fallback path to stay
  under `uploads/chat-attachments`.

**Regression tests.** `tests/chat-attachment-key.unit.test.ts` (12 cases, including the
double-encoded payload and Windows/absolute paths) and the new traversal case in
`tests/attachment-authorization.test.ts`.

## 2 — Dispute race → double payout (High)

**Before.** `raiseDispute` created the `Dispute` row and rewrote the milestone to
`DISPUTED` with an unconditional update. The read could see `SUBMITTED_FOR_REVIEW`, a
release could flip the milestone to `RELEASED`, and the update then rewrote it back to
`DISPUTED`; a resolver would pay the milestone a second time. `raiseGigDispute`,
`requestGigRevision`, and the gig auto-release path had the same class of unconditional
write.

**After.**

- `raiseDispute` / `raiseGigDispute` claim the milestone/order with
  `updateMany({ where: { id, escrowState: { in: [three disputable states] } } })` inside
  the transaction that creates the dispute row, and throw when `count` is 0.
- `requestGigRevision` claims `SUBMITTED_FOR_REVIEW` (and the revision cap) conditionally.
- `releaseMilestoneFunds` now takes an entry-state allow-list. Explicit accept and the
  auto-release worker pass `["SUBMITTED_FOR_REVIEW"]`; only dispute resolution may claim
  from `DISPUTED`. A dispute raised while the timer fires therefore freezes the money
  instead of racing it.

## 3 — Proposal decision race (High)

**Before.** `withdrawProposal` and the non-accept branch of `decideProposal` wrote the
status unconditionally. A reject or withdrawal could overwrite a concurrent `ACCEPTED`,
leaving a contract and an `IN_PROGRESS` job whose proposal said something else.

**After.** Both paths use
`updateMany({ where: { id, status: { in: ["SUBMITTED", "SHORTLISTED"] } } })` and throw
`InvalidJobStateError` on `count === 0`, matching the accept branch that already did this.

## 4 — Missing step-up authentication on money routes (Medium)

**After.** `requireFreshAuth(300)` now guards `POST /escrow/fund`,
`POST /escrow/fund-from-wallet`, `POST /escrow/milestones/:id/submit`,
`POST /escrow/milestones/:id/accept`, and `POST /disputes/:disputeId/withdraw`
(`/wallet/withdraw` already had it). A stale session receives `REAUTH_REQUIRED` /
`STEP_UP_REQUIRED` instead of moving money.

## 5 — Withdrawal OTP replay race (Medium)

**Before.** `assertWithdrawalApproved` checked for a live approval, the payout debited and
called the provider, and only then deleted the approval. Two concurrent requests carrying
the same verified code both passed the check and both disbursed.

**After.** `consumeWithdrawalApproval(userId, { tx })` deletes the live approval with
`deleteMany` **inside the same transaction as the wallet debit and payout row**, and
returns the count. Zero means another request already spent it, and the transaction aborts
before any money moves. A later failure rolls the deletion back, so a legitimate retry can
still use the approval. The post-disbursement delete was removed.

**Regression test.** `tests/payout-atomicity.test.ts` → “spends the approval exactly once
when two withdrawals race” (exactly one payout, one debit, no approval left).

## 6 — Direct-chat enumeration and email leak (Medium)

**After.**

- `createDirectConversation` resolves `recipientId` by `id` only. Email, phone and UCID
  lookups were removed because each answered “does this person have an account?”.
- `USER_CARD_SELECT` no longer includes `email`, so the other party in a conversation and
  the direct-chat lookup cannot read a member's login identifier.
- `listMessages` adds `sender.email` only when the viewer is staff (support needs it);
  members do not receive it.
- The chat UI asks for a “User ID” and treats `otherParticipant.email` as optional.

## 7 — Portfolio ignored profile visibility (Medium)

**Before.** `GET /api/v1/users/:userId/portfolio` was unauthenticated and returned every
active item for any id, even when `GET /profiles/:id` correctly answered `403`.

**After.** `listPortfolioItems({ targetUserId, viewerId })` mirrors
`profile.service.ts`: `PRIVATE` → `403` (owner and staff excepted); `PROPOSERS` → owner,
staff, or a signed-in member with a contract; otherwise an empty list. The route uses
`optionalAuth`, so public portfolios remain public. Covered by
`tests/portfolio-visibility.test.ts`.

## 8 — Applicant email exposed to the job poster (Medium)

**After.** `listProposalsForJob` no longer selects `freelancer.email`. The client receives
name, UCID, avatar, rating and bid data, not the freelancer's login identifier.

## 9 — Registration account enumeration (Low)

**Before.** A duplicate address returned `409 EMAIL_IN_USE` and a duplicate phone returned
`409 PHONE_IN_USE`, so an anonymous caller could probe which addresses and numbers have
accounts.

**After.** Both collisions return the same `202` body as a new registration. The errors are
still raised internally and logged for operators; the caller only learns “sign in to
continue”. The password hash is computed before the uniqueness lookups, keeping timing
close to the new-account path.

The same oracle existed one step earlier: the unauthenticated
`POST /api/v1/auth/email/code` answered `409 EMAIL_IN_USE` for a registered address even
though its own documentation said the answer was never returned. It now issues a challenge
for a registered address exactly like a fresh one; the address owner receives the code, but
`registerUser` still refuses the duplicate, so no second account can be created and an
anonymous caller learns nothing.

## 10 — Proposal upload had no party/KYC gate (Low)

**After.** `POST /jobs/:id/proposals/upload` now requires `requireKycVerified("TIER_1")`,
a `FREELANCER` or `BOTH` role, and rejects the job's own client. Guests and clients can no
longer park bytes in the proposal prefix.

## 11 — SPA CSP allowed inline scripts (Low)

**After.** The production `script-src` in `apps/frontend/vite.config.ts` no longer contains
`'unsafe-inline'`. The built `index.html` contains only external module scripts (Vite
emits `src="/assets/…"`); Telegram's SDK is a static external tag and Analytics injects an
external `gtag.js`. `style-src 'unsafe-inline'` remains because React and Google Identity
use inline `style` attributes. The built `dist/index.html` was regenerated and checked.
Tokens in `localStorage` remain a defence-in-depth item; removing inline script is what
stops an HTML-injection bug from becoming session theft.

## Verification run

- `pnpm --filter backend type-check`
- `pnpm --filter backend route-audit:check`
- `pnpm --filter backend test:unit` — 47 files, 383 tests
- `pnpm --filter backend test` (Postgres + Redis running) — 115 files, 1108 tests
- `pnpm --filter frontend build`
- `node scripts/check-doc-parity.mjs`
- `node scripts/check-lockfile-parity.mjs`
- `node scripts/scan-secrets.js`

Two suite-stability changes were needed to get a trustworthy full run, and they are part
of this change rather than incidental:

- `apps/backend/vitest.config.ts` and `vitest.unit.config.ts` cap the fork pool at **two**
  (it was derived from the CPU count and could reach four on a developer machine). Four
  forks each build a Prisma client and supertest listeners; the result was
  `Can't reach database server` and `Transaction already closed: timeout 5000 ms` in
  whichever money suite was unlucky, while every one of those files passed alone. Two is
  what a two-core CI runner provides and leaves the connection budget to the app.
- The D.2 end-to-end ledger snapshot in `tests/ledger-completeness-delta.test.ts` walks
  seven money paths in sequence; it gets a 90s timeout because ~7s in isolation exceeded
  the 30s default under a full-suite load.

With those in place the full suite passed in one run, not on a retry.

No live exploit was run against a deployed host. Findings 1–3 were confirmed by static
review and path arithmetic; the fixes are pinned by the regression tests above.
