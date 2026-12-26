# API Reference

Last updated: 2026-08-15

Base URL: `http://127.0.0.1:4000`

Versioned routes use `/api/v1`. Except for registration, login, Telegram authentication, guest support, health, and signed provider webhooks, routes require:

```http
Authorization: Bearer <access-token>
Content-Type: application/json
```

Shared payloads are defined in `packages/schemas`; some multipart and route-local payloads are validated in the route module.

## Health

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness + build identity: `{ "status": "ok", "version": "0.1.0", "commit": "abc123…" \| null, "builtAt": "2026-12-10T…" \| null, "uptimeSec": 42 }`. `version` is read from the packaged `package.json` at start-up; `commit`/`builtAt` come from `GIT_COMMIT_SHA`/`BUILD_ID` and `BUILD_TIME` when the image sets them, and are `null` otherwise, so a deploy can be identified (or shown to be the old image) from outside |

## Authentication

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Register with age gate, role, password (minimum **10 characters**), and consents. `phone` is **optional** — an account created from an address alone gets the reserved `+2510…` placeholder number the federated sign-ins use. Returns `202` for new accounts **and** for an address or number that is already registered (deliberately indistinguishable, so signup cannot enumerate accounts), `403 AGE_RESTRICTED`, `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/auth/email/code` | Public | Issue a 6-digit email OTP for the onboarding step. The code is proven **before** the account exists, so the route is unauthenticated. Returns the same challenge whether or not the address already has an account (refusing it would reveal which addresses are registered), `429` when throttled, `503` when mail cannot be delivered. **The code itself is never in the response** — only on a developer machine or in the test suite (`NODE_ENV=development` / `test`); on a reachable host the response carries only `sent`, `expiresAt` and `retryAfterSec` |
| `POST` | `/api/v1/auth/email/verify` | Public | Check a 6-digit email OTP. `400 INVALID_CODE` for both "no such code" and "wrong code", `410 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS` |
| `POST` | `/api/v1/auth/phone/code` | Public (optional Auth) | Issue a 6-digit SMS OTP (`optionalAuth` associates signed-in users). Same shape as the email route; used for the payout number and for withdrawal approval. **The code itself is never in the response** outside a developer machine or the test suite; on a reachable host the response carries only `sent`, `expiresAt`, `retryAfterSec` and the `channel` it was delivered through |
| `POST` | `/api/v1/auth/phone/verify` | Public (optional Auth) | Check a 6-digit SMS OTP. Returns `{ verified, accountUpdated }`; `accountUpdated` is `true` only when the conditional `User.updateMany` matched, i.e. the session's account actually records this number. A code issued inside a session that arrives without one answers `401 REAUTH_REQUIRED`; a code for a different number than the account holds answers `409 PHONE_MISMATCH`. Neither returns `verified:true` |
| `POST` | `/api/v1/auth/phone/change/start` | Auth | Start a phone-number change for the signed-in account: validates a real Ethiopian mobile (`+251[79]XXXXXXXX`), refuses a number another account already holds (`409 PHONE_IN_USE`), sends the code to the **new** number and returns `{sent, expiresAt, retryAfterSec, channel}`. Federated sign-ups whose `phone` is still the reserved `+2510…` placeholder use this route to attach a real number |
| `POST` | `/api/v1/auth/phone/change/confirm` | Auth | Check the code against the new number, re-check that no other account claimed it meanwhile, move `User.phone` and stamp `phoneVerifiedAt`. Returns `{verified, phone}`. Until this succeeds the number is **not** verified, and the payout gate (`PHONE_NOT_VERIFIED`) stays shut |
| `GET` | `/api/v1/auth/verification/channels` | Public (optional Auth) | Capability discovery: which verification channels can actually deliver on this host (`email.available`, `phone.available`). The booleans are derived from the **configuration** — the mail transport, an SMS transport, the caller's own Telegram chat link — and never from the environment name. The Telegram fallback counts only for a caller whose account has a linked chat, because the bot cannot reach anyone else; a configured bot token alone used to make every production host advertise a phone channel it could not deliver on. `phone.label` names the provider that would carry the code, and `phone` also reports `smsConfigured`, `telegramReachable` and `devDelivery` so the UI can say why it is unavailable |
| `POST` | `/api/v1/auth/login` | Public | Return access/refresh JWTs and user. The identifier may be an **address or a number**: `identifier`, `email` and `phone` are all accepted, and a number is normalised to `+251…` first, so `0911223344`, `251911223344` and `+251911223344` reach the same account. Rate-limited per IP to 10 **failed** attempts per 15 minutes (`429 TOO_MANY_LOGIN_ATTEMPTS`); a successful sign-in does not spend the budget. A missing account and a wrong password do the **same Argon2 work**, so latency does not reveal whether an address is registered |
| `POST` | `/api/v1/auth/reauth` | Bearer JWT (`requireAuth`) | Verify current password (`{ password }`) for a signed-in user and mint fresh access/refresh tokens (`authMethods: ["pwd"]`) without clearing active session state or form input (`401 INVALID_CREDENTIALS`, `403 STEP_UP_REQUIRED` when no password is set). Shares the login limiter, so only failed attempts count toward the 10-per-15-minute per-IP budget. |
| `POST` | `/api/v1/auth/refresh` | Public (valid refresh token) | Exchange a valid refresh token for a new access+refresh pair. Suspended accounts are refused here too â€” a suspension takes effect at the next silent refresh. |
| `POST` | `/api/v1/auth/telegram` | Public | Verify Telegram Mini App `initData` and authenticate/upsert. `503 TELEGRAM_NOT_CONFIGURED` when the host has no bot token — the signature cannot be checked without it |

Registration body:

```json
{
  "email": "client@example.com",
  "phone": "+251911223344",
  "password": "SecureP@ss1",
  "role": "CLIENT",
  "languagePreference": "en",
  "dateOfBirth": "1990-01-01",
  "consents": {
    "kycDataProcessing": true,
    "marketingCommunications": false,
    "analytics": false
  }
}
```

Marketplace roles are `CLIENT`, `FREELANCER`, and `BOTH`.

### Registration response

Registration deliberately does not disclose whether the email or phone was already
registered. A new account and a duplicate account both return:

```http
HTTP/1.1 202 Accepted
```

```json
{
  "ok": true,
  "message": "If these details are valid, you can sign in to continue."
}
```

The client completes registration by signing in. The remaining statuses are
unambiguous and safe to distinguish:

| Status | Body | Meaning |
|---|---|---|
| `202` | `{ "ok": true, "message": "..." }` | Accepted — sign in to continue (new **or** existing account) |
| `400` | `{ "error": "VALIDATION_ERROR", "details": { ... } }` | The body failed input validation |
| `403` | `{ "error": "AGE_RESTRICTED", "message": "..." }` | Below the minimum contracting age |
| `500` | `{ "error": "INTERNAL_ERROR" }` | Unexpected server error (no stack trace is returned) |

> **Breaking change (2026-11-09):** the endpoint previously returned `201` with
> `{ "id", "ucid" }` for a new account and `409 DUPLICATE_USER` for an existing one.
> Clients that read `id`/`ucid` from the response must be updated to sign in
> instead.

## KYC

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/kyc/documents` | Authenticated | Upload one KYC document and trigger verification/review |
| `GET` | `/api/v1/kyc/status` | Authenticated | Return tier, status, review metadata, and submitted documents |
| `POST` | `/api/v1/kyc/upgrade-tier2` | Authenticated Tier 1 user | Submit optional TIN/business registration for Tier 2 review (held/optional for MVP) |
| `GET` | `/api/v1/kyc/review-queue` | Staff (`kyc.review`) | Paginated submitted KYC records (excludes guest contacts and unsubmitted empty `PENDING` shells). Omit `status` for all submitted records; pass `status=UNDER_REVIEW` for the actionable queue. Supports `search` across name, Fayda number, email, phone, and UCID, and returns `submittedDateOfBirth` alongside applicant fields. Response also carries `counts: { underReview, pending }` |
| `POST` | `/api/v1/kyc/:targetUserId/review` | Staff (`kyc.review`) | Verify or reject a submitted KYC application (`409 KYC_NOT_SUBMITTED` on unsubmitted `PENDING` or guest records); optional `verifiedFullName` / `verifiedDocumentNumber` on `VERIFIED` updates the KYC record to match the inspected ID card and records the before/after diff in `AuditLog` |

`POST /documents` is `multipart/form-data` with `file`, `documentType`, `fullName`, `dateOfBirth`, and `documentNumber`. Maximum file size is 10 MB (`400 FILE_TOO_LARGE` when exceeded). In `development`, `staging`, and `production`, manual document submissions fail closed in `verifyWithFayda()` (`UNAVAILABLE`) and route to `UNDER_REVIEW` for compliance review.

Tier 2 body:

```json
{ "tin": "1234567890", "businessRegNumber": "optional" }
```

Review body:

```json
{ "decision": "VERIFIED", "rejectionReason": null }
```

Staff means `COMPLIANCE_OFFICER` or `ADMIN`.

## Jobs And Proposals

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/jobs` | Authenticated | Search/list jobs using `category`, `q`, `page`, `pageSize` |
| `GET` | `/api/v1/jobs/feed` | Authenticated | Personalised open-brief feed for the signed-in freelancer, using `page` and `pageSize` |
| `GET` | `/api/v1/jobs/mine` | Authenticated | List jobs posted by the current user |
| `GET` | `/api/v1/jobs/:jobId` | Authenticated | Get job details |
| `POST` | `/api/v1/jobs` | Client/Both, Tier 1 verified | Create a job |
| `PATCH` | `/api/v1/jobs/:jobId` | Posting client, while `OPEN` | Edit an open brief (any subset of title, category, description, budgets, deadline, suggested milestones) |
| `POST` | `/api/v1/jobs/:jobId/cancel` | Posting client | Cancel an open job |
| `GET` | `/api/v1/jobs/proposals/mine` | Authenticated | List current freelancer's proposals (each carries its `attachments` metadata) |
| `POST` | `/api/v1/jobs/:jobId/proposals` | Freelancer/Both, Tier 1 verified | Submit one proposal for a job |
| `GET` | `/api/v1/jobs/:jobId/proposals` | Posting client | List proposals for that job (each carries its `attachments` metadata) |
| `POST` | `/api/v1/jobs/proposals/:proposalId/decision` | Posting client | `SHORTLISTED`, `ACCEPTED`, or `REJECTED` |
| `POST` | `/api/v1/jobs/proposals/:proposalId/withdraw` | Proposal owner | Withdraw submitted/shortlisted proposal |
| `GET` | `/api/v1/jobs/proposals/:proposalId/attachments/:attachmentIndex` | Proposal owner or the job's client | Stream one attachment of a proposal (private object storage, streamed through the API) |

### `GET /api/v1/jobs/feed` response

The freelancer's personalised feed of open briefs. Ranking, in order:
briefs whose category matches the freelancer's skills come first (the primary
skill's category counts double, and the skill strength is capped at 10 per
brief), then profile completeness, then recency over a ten-day window.
A freelancer whose profile completeness is **80 or above** also sees the
remaining open briefs after the matches; a freelancer with no skills at all
sees the plain recent list.

```json
{
  "items": [
    {
      "id": "…",
      "title": "Build an inventory dashboard",
      "category": "WEB_APP_DEVELOPMENT",
      "matchScore": 128,
      "matchedSkills": true
    }
  ],
  "total": 37,
  "page": 1,
  "pageSize": 20,
  "matchingAvailable": true
}
```

`matchingAvailable` is `false` when the account has no skills recorded, which
is the signal for the UI to prompt the member to add them — the feed is then
the plain recent list, not a personalised one. The ranking is computed over
the **200 most recent open briefs** and then paginated, so `total` is the
size of that ranked set, not the size of the whole jobs table.

Create job body:

```json
{
  "title": "Build an inventory dashboard",
  "category": "WEB_APP_DEVELOPMENT",
  "description": "Detailed project scope...",
  "budgetMin": { "amountMinor": 500000, "currency": "ETB" },
  "budgetMax": { "amountMinor": 900000, "currency": "ETB" },
  "deadline": "2026-09-30",
  "proposedMilestones": [
    {
      "title": "Working delivery",
      "amount": { "amountMinor": 900000, "currency": "ETB" },
      "dueDate": "2026-09-20"
    }
  ]
}
```

`proposedMilestones` is the client's suggested breakdown, not a single
mandatory delivery. It may contain any number of rows; every row needs a
`title`, an `amount`, and a `dueDate` on or before `deadline`. The rows must
add up to an amount **inside** `[budgetMin, budgetMax]` — the same rule is
enforced again in the service so legacy rows cannot be edited into an
inconsistent plan. `PATCH /api/v1/jobs/:jobId` accepts any subset of the create
body. It is owner-only and `OPEN`-only: once a proposal is accepted the brief is
part of a signed contract, so a later change must use a change order rather
than silently rewriting the agreed scope. An edit reindexes the brief,
broadcasts `jobs:updated` on the `jobs` socket channel, and notifies freelancers
with a `SUBMITTED`/`SHORTLISTED` proposal.

Submit proposal body:

```json
{
  "coverLetter": "Detailed delivery approach...",
  "quotedAmount": { "amountMinor": 850000, "currency": "ETB" },
  "estimatedDays": 21,
  "milestoneBreakdown": [
    {
      "title": "Working delivery",
      "amount": { "amountMinor": 850000, "currency": "ETB" },
      "dueDate": "2026-09-20"
    }
  ],
  "attachmentPaths": ["proposal-attachments/<jobId>/<freelancerId>/<uuid>/cv.pdf"]
}
```

`attachmentPaths` are the `path` values returned by the upload endpoint. Every path must
have been uploaded **by this freelancer for this job** — a path that belongs to anybody
else is refused with `400 VALIDATION_ERROR`, so a client cannot attach another person's
CV to its own proposal.

`milestoneBreakdown` is the freelancer's own plan. It may differ from the
client's suggestion, but it must contain at least one row and its amounts must
add up to `quotedAmount.amountMinor` exactly (`400 VALIDATION_ERROR` otherwise).
That accepted breakdown is what the contract and its escrow milestones are
created from.

Accepting a proposal rejects competing proposals, moves the job to `IN_PROGRESS`, generates the contract/PDF, and is protected against concurrent winners. Accepting the
same proposal twice is **not** an error: the second call returns the contract that
exists (and creates it if the first attempt failed before the contract was generated),
so a client that lost the response to a timeout can retry instead of being stuck behind
"Proposal is already ACCEPTED". The response carries `{ proposal, contract }`.

## Contracts

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/contracts` | Authenticated party | List current user's contracts and milestones. Before reading, creates the contract for any of this member's `ACCEPTED` proposals that has none (repairs an acceptance stranded by a failed creation). Each row also carries the viewer's review state — `reviewEligible`, `myReview`, `counterpartyReview`, `counterpartyReviewPending` (see Reviews below) |
| `GET` | `/api/v1/contracts/:contractId` | Contract party | Get contract details |
| `GET` | `/api/v1/contracts/:contractId/document` | Contract party | Temporary signed URL for the Service Agreement PDF. The object is checked first; a missing PDF is re-rendered and uploaded, and the request fails with `503 DOCUMENT_UNAVAILABLE` if that is not possible |
| `POST` | `/api/v1/contracts/:contractId/accept` | Contract party | Record that party's independent signature timestamp |
| `POST` | `/api/v1/contracts/:contractId/cancel-cooling-off` | Client party | Exercise statutory 7-day cooling-off cancellation before work begins (ECA Proclamation No. 1205/2020) |

Creating the contract never depends on the PDF: the row is written first-class and the
document is produced (and, if necessary, reproduced) around it. A `503
DOCUMENT_UNAVAILABLE` on the document route therefore means the contract exists and
can be signed, but the object store could not accept the PDF — retrying the same
request re-renders it.

Funding is unavailable until both `clientAcceptedAt` and `freelancerAcceptedAt` are set.
The 7-day cooling-off cancellation right may only be exercised by the client while all contract milestones remain in `PAYMENT_PENDING` (no escrow funds held).


## Escrow And Wallet

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/escrow/fund` | Contract client, Tier 1 verified, fresh auth (5 min) | (Deprecated) Old external-provider funding path |
| `POST` | `/api/v1/escrow/fund-from-wallet` | Contract client, Tier 1 verified, fresh auth (5 min) | Initiate milestone funding from client wallet |
| `GET` | `/api/v1/escrow/fee-config` | Authenticated | Return active server fee rates (`clientPlatformFeeRate`, `freelancerPlatformFeeRate`, `paymentProviderFeeRate`) so clients/freelancers display live server truth without hardcoded rates |
| `GET` | `/api/v1/escrow/milestones` | Authenticated party | List milestones across current user's contracts with contract title, `contract.fullyExecuted`, counterparty, payment rail, funding timestamp, and server-computed `platformFeeMinor`, `providerFeeMinor`, `clientFeeMinor`, `clientTotalChargeMinor`, `netPayoutMinor` |
| `POST` | `/api/v1/escrow/milestones/:milestoneId/submit` | Contract freelancer, fresh auth (5 min) | Mark funded work delivered and schedule auto-release |
| `POST` | `/api/v1/escrow/milestones/:milestoneId/accept` | Contract client, fresh auth (5 min) | Accept delivery and release funds |
| `GET` | `/api/v1/escrow/wallet` | Authenticated | Return `balanceMinor` |
| `POST` | `/api/v1/escrow/wallet/withdraw/otp` | Tier 1 verified (Tier 2 if TIN enabled) | Send the SMS code that approves one payout. `503 SMS_UNAVAILABLE` when no provider can deliver it. **The code itself is never in the response** outside a developer machine or the test suite — on a reachable host the payout approval code is only ever sent over SMS or Telegram |
| `POST` | `/api/v1/escrow/wallet/withdraw` | Tier 1 verified (Tier 2 if TIN enabled) | Request payout to provider account. Requires `otpCode`. Returns `502 PAYOUT_RAIL_REJECTED` or `503 PAYOUT_RAIL_UNAVAILABLE` (with wallet rollback) when the payout rail rejects or is unavailable |
| `GET` | `/api/v1/escrow/wallet/transactions` | Authenticated | Return user transaction movements & double-entry ledger history |
| `GET` | `/api/v1/escrow/wallet/receipt` | Authenticated | The receipt for one movement: `?movementId=<id the transactions list returned>` (`ledger-<entryId>`, `topup-<id>` or `payout-<id>`). Returns `receiptNumber`, the amounts, the status, the contract/milestone and the rail. `400 VALIDATION_ERROR` without `movementId`, `404 RECEIPT_NOT_FOUND` when the movement is not this member's |
| `GET` | `/api/v1/escrow/transactions` | Authenticated | Alias for wallet transactions |

Receipt response (`GET /api/v1/escrow/wallet/receipt`):

```json
{
  "receiptNumber": "YK-MR-20261216-XJBMBKZH",
  "movementId": "ledger-<entryId>",
  "title": "Milestone Earnings · Logo design",
  "description": "Approved delivery release for \"Rebrand\"",
  "category": "MILESTONE_RELEASE",
  "direction": "IN",
  "status": "COMPLETED",
  "statusLabel": "RELEASED",
  "issuedAtIso": "2026-12-16T09:00:00.000Z",
  "amountMinor": 7500000,
  "feeMinor": 562500,
  "netAmountMinor": 6937500,
  "currency": "ETB",
  "paymentRail": "INTERNAL_WALLET",
  "providerReference": null,
  "contractId": "…",
  "contractTitle": "Rebrand",
  "milestoneTitle": "Logo design",
  "counterpartyName": "Hanna T.",
  "counterpartyRole": "CLIENT",
  "receiptTopUpId": null
}
```

`receiptNumber` is **derived, never stored**: `YK-<TU|EF|MR|PY|RF|TX>-<YYYYMMDD>-<8 chars>` where the date is the Addis Ababa (UTC+3) business day of the movement and the tail comes from the ledger reference. Re-rendering the same movement — on the receipt sheet, in a re-sent email, in a printed PDF — always produces the same number, so an integrator must not cache or re-derive it from the movement's `date`.

The same document is **emailed automatically** to the account address for `topup-success`, `topup-approved`, `topup-rejected`, `topup-failed`, `escrow-funded`, `payment-debited`, `escrow-released`, `gig-order-funded`, `gig-order-completed`, `payout-completed` and `payout-failed`, with the receipt number as the first token of the subject line and a link to `movementId`. These are transactional notices about the member's own money: they are not marketing, so no unsubscribe preference suppresses them (see *Notifications*).

Withdrawal body:

```json
{
  "provider": "TELEBIRR",
  "amountMinor": 250000,
  "payoutAccountIdentifier": "+251911000000",
  "otpCode": "123456"
}
```

**Two-factor approval is mandatory for withdrawals.** `otpCode` is the code
sent by `POST /api/v1/escrow/wallet/withdraw/otp`; it approves **one** payout
and is consumed by the same transaction that debits the wallet, so a second
request holding the same code cannot pay out again. A withdrawal without a valid
code is refused with `403 WITHDRAWAL_CODE_REQUIRED` or `400
WITHDRAWAL_CODE_INVALID`, and no money moves. Business-rule refusals (an
active contract, an open dispute, a non-zero wallet balance) are reported
before the code is needed, so a blocked withdrawal never sends an SMS for a
payout that was never going to happen.

Funding body (wallet-first):

```json
{
  "milestoneId": "milestone-id"
}
```

Funding response (`200 OK`): returns the updated milestone object with `escrowState: "ESCROW_HELD"`.

The wallet is the **source** of the money, not a shortcut around escrow. Funding from the wallet places the milestone in exactly the same state as an externally-paid milestone: the freelancer still has to deliver, the client still has to accept (or let the 7-day deemed-acceptance window expire), the 24-hour warning and the auto-release timer are still scheduled on submission, and either party can still raise a dispute. The freelancer's wallet is credited only at release. *(Restored 2026-11-09 under ESC-003; see `docs/DECISIONS.md`.)*

*(Note: The old `/fund` route expecting `provider` is deprecated. Contract acceptance only records party signatures and does not auto-fund milestones; clients fund each milestone explicitly from Wallet/Escrow via `/fund-from-wallet` or Escrow Center.)*

When `provider` is `TELEBIRR`, `initiatePayment` creates a preOrder via the Telebirr Merchant API, utilizes a Redis-cached Fabric token, and returns a real `redirectUrl` for web checkout. In mock mode (when Telebirr credentials are not configured), it falls back to returning a mock transaction ID and `redirectUrl: null`.

Withdrawal body:

```json
{
  "amountMinor": 500000,
  "provider": "TELEBIRR",
  "payoutAccountIdentifier": "+251911223344"
}
```

Providers are `TELEBIRR`, `CBE_BIRR`, and `M_PESA`. Wallet mismatch returns `202` with `HELD_FOR_REVIEW` and does not debit the wallet. A passing request creates a `PayoutTransaction`, initiates automated B2C disbursement via the provider (with deterministic sandbox simulation when credentials are not configured), posts double-entry ledger entries upon confirmation, and rolls back the wallet balance if the provider rejects the payout.

### `GET /api/v1/escrow/fee-config`

Authenticated endpoint returning the platform's active server fee rates from
`getEscrowFeeConfig()` (`clientPlatformFeeRate`, `freelancerPlatformFeeRate`,
and `paymentProviderFeeRate`) so dashboard views render accurate
zero-client-fee vs. freelancer-deduction breakdowns without hardcoding percentages.

### `GET /api/v1/escrow/milestones` response

Every row describes one milestone of the caller's own contract. The response
carries the facts the workspace ledger renders, so the client never has to
invent a counterparty, a contract name or a payment rail:

```json
{
  "id": "clx...",
  "contractId": "ctr...",
  "title": "Phase 1: Telebirr H5 Checkout",
  "amountMinor": 6500000,
  "platformFeeMinor": 650000,
  "providerFeeMinor": 130000,
  "clientFeeMinor": 0,
  "clientTotalChargeMinor": 6500000,
  "netPayoutMinor": 5720000,
  "dueDate": "2026-10-24T00:00:00.000Z",
  "escrowState": "WORK_IN_PROGRESS",
  "deliverableUrl": null,
  "submittedAt": null,
  "autoReleaseAt": null,
  "releasedAt": null,
  "contract": {
    "id": "ctr...",
    "jobId": "job...",
    "status": "ACTIVE",
    "title": "Telebirr SuperApp Mini-Program",
    "category": "WEB_APP_DEVELOPMENT",
    "clientName": "Dawit Mekonnen",
    "freelancerName": "Hanna Tadesse",
    "clientAcceptedAt": "2026-10-18T10:00:00.000Z",
    "freelancerAcceptedAt": "2026-10-18T11:30:00.000Z",
    "fullyExecuted": true
  },
  "counterparty": {
    "id": "usr...",
    "role": "FREELANCER",
    "name": "Hanna Tadesse",
    "email": "hanna@example.et"
  },
  "paymentRail": "TELEBIRR",
  "fundedAt": "2026-10-18T09:12:00.000Z"
}
```

- `counterparty` is the **other** party on the contract: `role` is
  `FREELANCER` when the caller is the client and `CLIENT` when the caller is
  the freelancer.
- `paymentRail` is the rail the money actually travelled on. It is `null`
  when the milestone was funded from the caller's own wallet balance — that
  is an internal transfer, not a payment rail — and `null` while the milestone
  is still unfunded.
- `fundedAt` is when the escrow was funded: the successful payment
  transaction's timestamp for a rail payment, otherwise the escrow-funding
  ledger journal's `postedAt` for a wallet-funded milestone. It is `null`
  until the milestone is funded.

Withdrawal response (`200 OK`):

```json
{
  "payoutId": "payout-cuid",
  "status": "CONFIRMED",
  "amountMinor": 500000,
  "netAmountMinor": 497500,
  "feeMinor": 2500,
  "balanceMinor": 1500000
}
```

## Top-Ups And Manual Fallback

The mounted base path is `/api/v1/escrow/topups` (with wallet shortcuts at `/api/v1/wallet/topups`).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/escrow/topups/manual` | Authenticated | Upload receipt and create manual review request |
| `GET` | `/api/v1/escrow/topups` | Authenticated | List own top-ups |
| `GET` | `/api/v1/escrow/topups/:topUpId` | Owner | Get one top-up |
| `GET` | `/api/v1/escrow/topups/admin/queue` | Staff | List pending top-ups |
| `POST` | `/api/v1/escrow/topups/admin/:topUpId/review` | Staff | Approve/reject; approval credits wallet |
| `POST` | `/api/v1/wallet/topups/checkout` | Authenticated | Initiate automated checkout (`TELEBIRR`, `CBE_BIRR`, `M_PESA`) |
| `POST` | `/api/v1/wallet/topups/:topUpId/attach-receipt` | Owner | Attach manual transfer receipt to unconfirmed/stalled checkout request |
| `GET` | `/api/v1/wallet/topups/:topUpId/receipt-url` | Owner, or staff with receipt-review permission | Generate a 300-second signed URL for the uploaded receipt; members can access only their own top-up evidence |
| `GET` | `/api/v1/wallet/topups/methods` | Authenticated | Report whether Telebirr instant checkout is genuinely live (`telebirrInstantLive`) and recommended default rail (`INSTANT` vs `MANUAL`) |

Manual top-up is `multipart/form-data` with `receipt`, `amountMinor`, `provider`, and `referenceNumber`. Supported rails are `TELEBIRR`, `CBE_BIRR`, and `M_PESA`; maximum receipt size is 8 MB.

The receipt itself is checked twice, because a client controls both its own file name and its own `Content-Type` header. Receipt bytes are exposed only through a 300-second signed URL after an owner check for members or a current staff permission check for staff. The staff-only URL is not included in member movement-list payloads. The declared type must be `image/jpeg`, `image/png`, `image/webp` or `application/pdf` (`400 UNSUPPORTED_RECEIPT_TYPE` otherwise), and the first bytes must actually be that format — JPEG `FF D8 FF`, PNG `89 50 4E 47…`, `RIFF….WEBP` or `%PDF-` — else `400 RECEIPT_CONTENT_MISMATCH`. The stored content type is the **detected** one, never the declared one. An empty part answers `400 EMPTY_RECEIPT_FILE`; a file over 8 MB answers `413 {"error":"FILE_TOO_LARGE","maxBytes":8388608}` rather than a generic 500; a malformed multipart body answers `400 INVALID_UPLOAD`. The reason this matters is the reviewer's signed URL: without the content check any member could store an HTML or SVG document and have it rendered from the object store's origin.

`referenceNumber` is trimmed before validation (3–100 characters) and is unique **platform-wide** across top-ups that are still in flight: submitting, or attaching a receipt to a checkout with, a reference already attached to any account's `PENDING`, `CHECKOUT_PENDING`, `APPROVED` or `FLAGGED` top-up answers **409 `{"error":"DUPLICATE_REFERENCE"}`** and creates nothing. The check is not scoped to the caller because one bank transfer claimed by two accounts would still produce two approvable rows and therefore two credits; the identical refusal is returned either way, so the second account learns nothing about the first, and a cross-account claim additionally raises a `topup-reference-preauthored` staff alert. The body is code-only, like the rest of this router: the wallet form renders the explanation from the code. The match is case-insensitive and ignores surrounding whitespace, so `ft26081` and `  FT26081 ` are the same transfer. A `REJECTED` reference can be resubmitted (a receipt may be rejected for image quality while the transfer was real). The money effect is one wallet credit per reference: one bank transfer can never be approved twice.

Automatic top-up accepts `{ amountMinor, provider: "TELEBIRR" | "CBE_BIRR" | "M_PESA" }` and returns `{ redirectUrl, topUpId, providerTransactionId }` (where `redirectUrl` is `null` in uncredentialed local mock mode; CBE Birr and M-Pesa checkout initiation is rejected with `400 PROVIDER_NOT_AVAILABLE` until merchant APIs are enabled). In `BrowserWallet.tsx`, initiating checkout opens a native `<dialog>` instructions modal that polls `GET /api/v1/wallet/topups/:topUpId` for confirmation, offers `Simulate Instant Payment (Sandbox)` in `import.meta.env.DEV`, and links directly to `POST /api/v1/wallet/topups/:topUpId/attach-receipt` (the **Manual Verification Fallback**) so users can transfer funds directly and submit the transfer reference and receipt for immediate staff queue review without losing transaction context.

## Signed Payment Webhooks

| Method | Path | Signature Location | Algorithm / Header |
|---|---|---|---|
| `POST` | `/api/v1/webhooks/telebirr` | Body (`sign` field) | RSA-PSS (`SHA256withRSAandMGF1`) |
| `POST` | `/api/v1/webhooks/cbe` | Header | `x-cbe-signature` (HMAC-SHA256, secret `CBE_WEBHOOK_SECRET`) |

PAY-002: the Chapa webhook route and client adapter were removed on 2026-08-26; Chapa is no longer an approved payment rail.

These public provider callbacks accept a raw body, enforce a dedicated rate limit (`120 req/min`), verify signatures, normalize provider status, and process provider transaction IDs idempotently.

### Telebirr Webhook (`POST /api/v1/webhooks/telebirr`)

Telebirr embeds the signature directly in the JSON payload body (`sign` field) rather than in an HTTP header, and uses RSA-PSS verification against `TELEBIRR_PUBLIC_KEY`.

**Webhook Payload Shape:**

```json
{
  "merch_order_id": "YKS-1723720000000-ABC123",
  "trade_status": "Completed",
  "total_amount": "5000.00",
  "sign": "i8+X...<base64-rsa-pss-signature>",
  "sign_type": "SHA256WithRSA"
}
```

**Webhook Response:**

```json
{
  "code": 0,
  "msg": "success"
}
```

If the signature is invalid or JSON parsing fails, the endpoint returns `{ "code": -1, "msg": "INVALID_SIGNATURE" }` (`401`) or `{ "code": -1, "msg": "INVALID_JSON" }` (`400`).

Status mappings:
- `Completed`, `Success` -> `SUCCESS` (milestone moves to `ESCROW_HELD`)
- `Fail`, `Failed`, `Closed`, `Cancelled` -> `FAILED`
- Other -> `PENDING`

## Disputes

The secured mounted API uses these paths; legacy `/raise`, `/contract/:id`, and `/advance-stage` routes are not mounted.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/disputes` | Authenticated | List disputes for current user's contracts (`isInternal: true` staff notes omitted) |
| `POST` | `/api/v1/disputes` | Contract party | Raise a dispute for a submitted milestone |
| `GET` | `/api/v1/disputes/:disputeId` | Dispute party or staff (`disputes.view`) | Get dispute and evidence (`isInternal: true` staff notes hidden from parties; each item includes `submittedByRole` and `isInternal`) |
| `POST` | `/api/v1/disputes/:disputeId/escalate` | Dispute party or staff (`disputes.mediate`) | Move `STAGE_1_NEGOTIATION` to `STAGE_2_EVIDENCE` |
| `POST` | `/api/v1/disputes/:disputeId/evidence` | Dispute party (Stage 1–2) or staff (`disputes.mediate`, Stage 1–3) | Add evidence statement or optional staff-only `{ isInternal: true }` note with `submittedByRole` and audit attribution |
| `POST` | `/api/v1/disputes/:disputeId/arbitration` | Dispute party or staff (`disputes.mediate`) | Escalate `STAGE_3_MEDIATION` to `STAGE_4_ARBITRATION` |
| `GET` | `/api/v1/disputes/staff/queue` | Staff | List mediation/arbitration queue. Each row carries `disputedAmountMinor`, `disputedMilestone`, and an `sla` object (all computed server-side); response includes `partialSplitEnabled` |
| `POST` | `/api/v1/disputes/:disputeId/resolve` | Staff | Release, refund, or partially split (when `PARTIAL_SPLIT_ENABLED=true`, accepts unambiguous `freelancerSharePct` or `freelancerShareMinor`) |

Raise body:

```json
{
  "contractId": "contract-id",
  "milestoneId": "milestone-id",
  "category": "QUALITY_ISSUE",
  "description": "The delivery does not match the agreed scope."
}
```

Resolve body:

```json
{
  "outcome": "PARTIAL_SPLIT",
  "recommendation": "Recorded mediation rationale...",
  "freelancerShareMinor": 300000
}
```

Outcomes are `RELEASE_TO_FREELANCER`, `REFUND_TO_CLIENT`, and `PARTIAL_SPLIT`.

## Profiles And Reputation

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/users/:userId/profile` | Public/Authenticated | Get user profile and portfolio. Full-view responses include `profileStudio: { draft, revision, publishedAt, isDefault }`, which is the member's **published** Profile Studio snapshot only (a synthesized default frame with `isDefault: true` before the first publish or while moderation-hidden); restricted `PROPOSERS` views return `profileStudio: null` |
| `GET` | `/api/v1/users/:userId/portfolio` | Public/Authenticated | List the user's active portfolio items. Visibility follows the profile: `PRIVATE` returns `403`, and `PROPOSERS` returns items only to the owner, staff, or a signed-in member with a contract with that user; other viewers get an empty list |
| `PATCH` | `/api/v1/users/me/profile` | Authenticated | Update name (and sync `User.displayName` from `firstName` + `lastName`), bio, skills, availability, visibility and `avatarUrl` (a short URL only — max 500 characters; `data:` values are rejected with `400`) |
| `POST` | `/api/v1/users/me/avatar` | Authenticated | Upload a profile photo as multipart `file` (JPEG/PNG/WebP, ≤2 MB). Stores the bytes in `UserAvatar`, points `User.avatarUrl` at the returned `/api/v1/users/avatars/<id>`, and returns `{ avatarUrl, contentType, sizeBytes }`. A replacement deletes the previous photo |
| `GET` | `/api/v1/users/avatars/:avatarId` | Public | Serve an uploaded profile photo with `Cache-Control: public, max-age=31536000, immutable` and `X-Content-Type-Options: nosniff`. Unknown or malformed ids return `404` |
| `GET` | `/api/v1/users/me/profile-studio` | Authenticated | Load the member's Profile Studio workspace: validation-safe working `draft`, optimistic `revision`, `publishedRevision`/`publishedAt`, `profileVisibility`, moderation hold state, and uploaded media metadata. Drafts and moderation details are owner-only |
| `PUT` | `/api/v1/users/me/profile-studio/draft` | Authenticated | Save a bounded Profile Studio draft with optimistic concurrency (`baseRevision`, `x-yekis-revision` header or query; stale writes return `409 REVISION_CONFLICT`). Server sanitizes off-platform contact text, validates media URLs and ownership, and keeps reviews visible |
| `POST` | `/api/v1/users/me/profile-studio/publish` | Authenticated | Freeze the current draft (matching `revision`, optional `note` ≤200) into an immutable `ProfileStudioRevision` snapshot and point public profile reads at it. Clears a prior moderation hold. Returns the snapshot revision and publish time |
| `GET` | `/api/v1/users/me/profile-studio/revisions` | Authenticated | List up to the newest 20 immutable published revisions (draft, revision number, note, publish time) for history/restore UI |
| `POST` | `/api/v1/users/me/profile-studio/revisions/:revisionId/restore` | Authenticated | Restore one of the caller's published revisions as both the working draft and the live public snapshot in one transaction; bumps the draft revision token and returns `restoredFromRevision` |
| `POST` | `/api/v1/users/me/profile-studio/media` | Authenticated | Upload a Profile Studio image as multipart `file` (JPEG/PNG/WebP, ≤10 MB, magic-byte checked, per-user quota 40 images / 60 MB). Stores bytes in `ProfileStudioMedia` and returns a same-origin immutable URL `/api/v1/users/studio/media/<id>` |
| `DELETE` | `/api/v1/users/me/profile-studio/media/:mediaId` | Authenticated | Delete an owned studio image when it is not referenced by the current draft; referenced media returns `409 MEDIA_IN_USE`, unknown/foreign ids return `404` |
| `GET` | `/api/v1/users/studio/media/:mediaId` | Public | Serve stored Profile Studio image bytes with `Cache-Control: public, max-age=31536000, immutable` and `X-Content-Type-Options: nosniff`; unknown or malformed ids return `404` |
| `GET` | `/api/v1/users/me/profile/completeness` | Authenticated | Get profile completeness score |
| `POST` | `/api/v1/users/me/profile/views` | Authenticated | Record profile view |
| `GET` | `/api/v1/users/me/guide-progress` | Authenticated | Get persisted per-user Yekis Guide onboarding and tour progress (`completedTours`, `skippedTours`, `dismissedPrompts`, `lastActiveStepByModule`) |
| `PATCH` | `/api/v1/users/me/guide-progress` | Authenticated | Atomically record completed/skipped/reset tour, prompt dismissal, or last step index for the signed-in user |
| `DELETE` | `/api/v1/users/me/guide-progress` | Authenticated | Reset all Yekis Guide onboarding and tour progress for the signed-in user |
| `GET` | `/api/v1/users/me/export` | Authenticated | Export the complete PDPP data-subject archive as JSON — account, profile (including email/SMS broadcast opt-out state, Profile Studio draft/revision snapshots and studio media metadata), verification, financials, marketplace activity, communications (consents, notifications, chat, DMs, broadcast email/SMS delivery evidence) and the compliance records the platform holds |
| `GET` | `/api/v1/users/me/erasure/blockers` | Authenticated | Check whether the account has any outstanding obligations (open disputes, active contracts, wallet balance, pending payouts/topups) that block deactivation/erasure under statutory retention rules |
| `POST` | `/api/v1/users/me/erasure` | Authenticated + fresh auth (5 min) | Erase personal data under PDPP Art. 15. Destroys profile, Profile Studio draft/revisions/media bytes, chat, DMs, portfolio, Telegram/broadcast email/SMS delivery evidence and preferences, the phone verification stamp, marketing and analytics data and the credentials; retains the identity, financial and AML records the law requires (including the account phone used as the AML join key); closes the account. The final serializable transaction clears `phoneVerifiedAt` and re-deletes late delivery evidence. Returns `409 ERASURE_BLOCKED` with the outstanding items when money is still in flight |
| `GET` | `/api/v1/skills` | Public | List available skills |
| `POST` | `/api/v1/contracts/:id/review` | Contract party | Submit double-blind review for contract |
| `GET` | `/api/v1/users/:userId/reviews` | Public/Authenticated | List user's published reviews |
| `GET` | `/api/v1/featured` | Public | List featured talent carousel |
| `POST` | `/api/v1/portfolio` | Authenticated Freelancer | Add portfolio item |
| `GET` | `/api/v1/staff/reports` | Staff | List and manage profile reports |
| `GET` | `/api/v1/staff/reports/:reportId/studio` | Staff (`profiles.moderate`) | Staff-only inspection of the reported member's **published** Profile Studio snapshot (never the unpublished draft), with sanitized/masked off-platform contact or external-media issue previews, publication pointer and moderation hold state |

## Gigs (Fiverr-style Service Packages)

See `GIG_MODEL_PLAN.md` for the full design. Amounts are integer minor units (ETB cents).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/gigs/search` | Public | Faceted gig search (`category`, `q`, `page`, `pageSize`) |
| `GET` | `/api/v1/gigs/:gigId` | Public | Gig detail incl. packages and freelancer |
| `POST` | `/api/v1/gigs` | Freelancer/Both, Tier 1 verified | Create a gig with packages |
| `GET` | `/api/v1/gigs/mine` | Authenticated Freelancer | List own gigs (each carries `moderationNote` / `moderatedAt`) |
| `PATCH` | `/api/v1/gigs/:gigId` | Owner, Tier 1 verified | Update a gig |
| `POST` | `/api/v1/gigs/:gigId/status` | Owner | Set `ACTIVE` / `PAUSED` / `ARCHIVED` / `REJECTED` |
| `POST` | `/api/v1/gigs/orders` | Client, Tier 1 verified | Create a package order (`PENDING_PAYMENT`) |
| `GET` | `/api/v1/gigs/orders` | Authenticated | **List the caller's own gig orders** as their client side — `?status=<GigOrderStatus>&limit=1..100` (default 50); returns `{ items, total }`, newest first |
| `GET` | `/api/v1/gigs/mine/orders` | Authenticated | **List orders placed on the caller's own gigs** — same query and response shape; scoped through `gig.freelancerId`, so a seller never sees a caller-supplied owner id |
| `GET` | `/api/v1/gigs/orders/:orderId` | Party | The order record with its canonical relations (`gig` incl. `freelancerId`, `client`, `package`, `review`), so a receipt renders from a list row or this fetch. `404` when absent, `403` when the caller is neither the client nor the gig's freelancer |
| `POST` | `/api/v1/gigs/orders/:orderId/fund` | Client, Tier 1 verified | Fund order from wallet (escrow held) |
| `POST` | `/api/v1/gigs/orders/:orderId/dispute` | Party | Raise a dispute on the order (`{category, description}`); `403 NotGigDisputePartyError` for a non-party, `404 GigDisputeNotFoundError` when the order is unknown |
| `POST` | `/api/v1/gigs/orders/:orderId/submit` | Freelancer | Submit delivery (schedules auto-release) |
| `POST` | `/api/v1/gigs/orders/:orderId/revision` | Client | Request a revision |
| `POST` | `/api/v1/gigs/orders/:orderId/accept` | Client | Accept and release funds |
| `POST` | `/api/v1/gigs/orders/:orderId/review` | Client | Submit category-rated gig review; recomputes `Gig.ratingAverage` / `ratingCount` |

Gig orders reuse the existing `EscrowState` machine, `calculateFees`, `PlatformFeeCredit`, and a dedicated BullMQ auto-release worker (`gig-auto-release`).

Both order lists and `GET /api/v1/gigs/orders/:orderId` include the same canonical relations (`gig` with `id`, `title`, `freelancerId`, `maxRevisions`, and `freelancer`; `client` with `id`, `displayName`, `avatarUrl`; `package`; `review`), so a client or seller can render an actionable receipt straight from either a list row or a single-order fetch. `total` is the count before `limit` is applied. Each list is scoped server-side to the caller — the client list by `clientId`, the seller list by `gig.freelancerId` — and neither accepts a caller-supplied owner id. An unknown `status` value is rejected with `400 VALIDATION_ERROR`.

### Gig order disputes

Gig disputes share the milestone `Dispute` machine (polymorphic subject â€” migration `20260829233000_gig_disputes_polymorphic`).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/gigs/orders/:orderId/dispute` | Order party | Raise a dispute (funded/working/submitted orders only; cancels auto-release) |
| `POST` | `/api/v1/gigs/disputes/:disputeId/evidence` | Dispute party | Submit an evidence statement |
| `POST` | `/api/v1/gigs/disputes/:disputeId/resolve` | Staff (mediator/compliance/admin) | Release / refund / partial-split resolution with fee-aware ledger + audit |

## TMS

All TMS routes require staff access.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/tms/queue` | List flags. Query: `page`, `pageSize`, `search` (email/phone/UCID), `status` (`PENDING_REVIEW` by default; `ALL` for every status), `flagType`, `overdue=true` (pending flags past `strDeadlineAt`) and `flagId` (one exact flag, bypassing the queue filters). Returns `{ items, total, page, pageSize, stats }`; `stats` has `awaitingReview`, `criticalAlerts`, `strOverdue` and `strFiled`, each `{ count, change }`, computed over the whole queue independent of search/filters/page (`change` = this week minus last week) |
| `POST` | `/api/v1/tms/:flagId/file-str` | Record external STR reference and notes; optional `suspendAccount` (Master Design Â§11.4) suspends the user |
| `POST` | `/api/v1/tms/:flagId/dismiss` | Dismiss false positive with notes |

The API records a filing performed by a human; it does not submit to the FIC. A periodic BullMQ scan (`tms-scan`, every 15 minutes) re-runs the structuring / round-amounts / velocity rules and raises one-time `STR_SLA_BREACH` alerts for flags past their 24-hour deadline.

## Notifications

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/notifications?unreadOnly=true` | Authenticated | List notifications |
| `POST` | `/api/v1/notifications/:notificationId/read` | Owner | Mark one read |
| `POST` | `/api/v1/notifications/read-all` | Authenticated | Mark all own notifications read |
| `GET` | `/api/v1/notifications/push/config` | Authenticated | `{ enabled, publicKey, deviceCount }`; `enabled` is false when VAPID is unconfigured, in which case clients must not ask for OS permission |
| `POST` | `/api/v1/notifications/push/subscribe` | Authenticated | Upsert one browser subscription (`endpoint` + `keys.p256dh` / `keys.auth`), keyed by endpoint |
| `DELETE` | `/api/v1/notifications/push/subscribe` | Authenticated | Remove the caller's subscription for an `endpoint` |
| `POST` | `/api/v1/notifications/push/test` | Authenticated | Send a test push to every registered device; returns the delivery counts |
| `GET` | `/api/v1/notifications/lifecycle-preferences` | Authenticated | The caller's lifecycle (reminder) preferences: `{ muted, channel, updatedAt }`. `channel` is `null` when the platform default order is in use |
| `PATCH` | `/api/v1/notifications/lifecycle-preferences` | Authenticated | Update the caller's lifecycle preferences. Body: `{ muted?: boolean, channel?: "TELEGRAM" \| "EMAIL" \| "IN_APP" \| null }`. `channel: null` restores the platform default order (Telegram, then email, then in-app). **SMS is not an offered lifecycle channel** and is rejected. This is the only authenticated way to change these settings; the email footer and the Telegram button write the same two fields, so there is never more than one mute. Transactional mail does not read them |

**Email is the channel that got quieter.** Every event still writes the `Notification` row and still pushes; email is sent per event except for the types in `EMAIL_EXEMPT_NOTIFICATION_TYPES`. That list is currently just `new-message`: a chat message used to email the recipient once per message, so five lines produced five letters. Chat email is now a single batched reminder — see Support Chat below — and no other event lost its email.

## Proof statistics (`/api/v1/proof`)

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/proof/stats` | Authenticated | The platform's own publishable figures. Returns `{ stats: [{ key, unit, value, displayValue, asOf }], asOf }` |

The statistics are computed by **one** backend service from the double-entry ledger, so a figure cannot be produced by two code paths and disagree. The rules are enforced on the server, not asked of the client:

- **Authenticated only.** These describe how the platform behaves for the people inside it. There is no public route, and the demo/mock store is deliberately not allowed to answer this endpoint — a fabricated platform figure is exactly what the feature exists to prevent.
- **Real accounts only.** Staff, demo/seed accounts, automated test addresses, guest contacts and suspended accounts are excluded before anything is counted. A milestone counts only when both of its parties are real members.
- **Aggregate only.** No member id, no name, no transaction reference.
- **Threshold per statistic.** A statistic below its threshold is **not returned at all**. The list is simply shorter; there is no `null` entry, no zero and no partial figure to explain.
- **Coarse buckets.** An ETB amount is rounded **down** to a bucket (`PROOF_STATS_ETB_BUCKET_ETB`, default 50,000 ETB), so a published figure cannot be used to reconstruct one person's payment. The exact value stays server-side for audit and is never returned.
- **Dated.** Every figure carries the moment the ledger was true, and the daily snapshot writes at most one row per statistic per day.

`503 PROOF_STATS_UNAVAILABLE` is returned when the ledger cannot be read. The client treats that exactly like an empty list — the surface hides itself — and nothing is shown in its place.

The catalogue is deliberately short: `escrow_held` (money currently held in escrow), `refunds_processed` (money returned to clients after a dispute) and `milestones_completed` (milestones completed and paid out). There is **no member count, no earnings figure, no success rate, no testimonial and no "money saved" claim** — those stay unsourced, and the unsourceable-numbers list in `docs/ENGAGEMENT_RETENTION.md` is the record of that.

## Engagement funnel & retention metrics (`/api/v1/admin`)

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/admin/engagement/metrics` | Staff (`reports.view`) | The staff-only funnel and cohort-retention metrics. Returns `{ asOf, thresholds, coverage, journeys, cohorts, suppressedCohorts, notes }` |

**This surface is staff-only.** There is no public marketing page, landing page or member-facing surface that reads these figures, and the Operations Console is their only reader. The response is aggregate-only: no member id, name, email or transaction reference.

The rules are enforced on the server:

- **Real accounts only.** The same eligibility filter as the event log and the proof statistics excludes staff, demo/seed accounts, automated test addresses, guest contacts and suspended accounts. A contract counts only when both of its parties are real members.
- **Threshold per figure.** A journey population below `RETENTION_METRICS_MIN_BASE` publishes nothing at all — not a partial ladder and not a zero. A registration month below `RETENTION_METRICS_MIN_COHORT` is withheld entirely, and `notes` says how many months were withheld.
- **The population is still reported.** `journeys[].eligible` is always the eligible population, even while the ladder is withheld (`members` stays `null` and `steps` stays empty). The console uses it to show progress toward publication — "N of MIN eligible members" — instead of an unexplained blank card. It is an aggregate count, never a member list.
- **A nested ladder.** Each step of `journeys[].steps` requires every earlier step, so the counts can never run backwards.
- **Not measurable is not zero.** A month that has not finished, one the event log did not cover, and one whose records have passed the retention window all arrive with `active: null` and a `reason` — the console renders a dash and the explanation, never a fabricated zero.
- **Dated.** `asOf` is the moment the figures were computed, and `coverage.eventLogFrom` is the first tracked activity on record.

`503 RETENTION_METRICS_UNAVAILABLE` is returned when the query fails. The console renders that as an error rather than as an empty console, so a broken query can never be mistaken for "no members".

**Push is a delivery channel, not a second inbox.** Every event still writes the `Notification` row first, then `notify:*` reaches an open socket, then `web-push` attempts the OS notification. A row pushed once is retried as a single unread digest after `PUSH_REMINDER_COOLDOWN_MINUTES` and at most `PUSH_REMINDER_MAX_COUNT` times; both defaults (60 minutes, 2) are operator-configurable and `0` disables reminders without disabling the immediate push. Stale endpoints are deleted on a `404`/`410` response. Push requires HTTPS (or `localhost`), a configured VAPID key pair and a root-scoped `/sw.js`.

## Support Chat

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/chat/guest` | Public | Create guest support conversation |
| `GET` | `/api/v1/chat/conversations` | Authenticated | List own conversations (with `otherParticipant` details) |
| `POST` | `/api/v1/chat/conversations` | Authenticated | Create support conversation |
| `POST` | `/api/v1/chat/direct` | Authenticated | Create/fetch a direct 2-party conversation with a client/freelancer by `recipientId` (a user id). Email, phone and UCID are deliberately not accepted, so the endpoint cannot be used to discover who has an account |
| `GET` | `/api/v1/chat/conversations/:conversationId/messages` | Participant | List messages in thread |
| `POST` | `/api/v1/chat/conversations/:conversationId/messages` | Participant | Send message (broadcasts real-time to channel & recipient) |
| `POST` | `/api/v1/chat/conversations/:conversationId/read` | Participant | Update read marker. Also ends the conversation's "waiting for your reply" email streak |
| `POST` | `/api/v1/chat/conversations/:conversationId/assistant/suggest-replies` | Participant / Staff | YekisBot reply suggestions. Grounded only when `AI_PROVIDER` is configured **and** `AI_ALLOW_THREAD_CONTENT=true`; deterministic otherwise. Responses may carry `sources` |
| `POST` | `/api/v1/chat/conversations/:conversationId/assistant/summarize` | Participant / Staff | YekisBot thread digest (topic, key points, budget, timeline, next step). Same fallback and thread-content gate |
| `POST` | `/api/v1/chat/conversations/:conversationId/assistant/extract-deal` | Participant / Staff | YekisBot draft milestone terms (title, budget ETB, days, confidence). Same fallback and thread-content gate; unstated terms are `null` |
| `GET` | `/api/v1/chat/admin/conversations` | Staff | List `type: "SUPPORT"` queue (excludes private `DIRECT` member chats; scoped by `assignedStaffId` for non-admins). Each row carries a server-computed `sla` object |
| `POST` | `/api/v1/chat/admin/conversations/:id/claim` | Staff | Claim an unassigned `SUPPORT` conversation (`403 FORBIDDEN` on `DIRECT` chats) |
| `GET` | `/api/v1/chat/admin/users/:userId/thread` | Staff | The member's newest `SUPPORT` thread plus its visible messages (`conversation` is `null` when they have never written in). Case workspaces use it to read the existing exchange before asking the member to confirm a detail |
| `POST` | `/api/v1/chat/admin/conversations/message-user` | Staff | Start or continue a `SUPPORT` conversation with one staff message (`{ userId, subject, body, flagId? }`). Reuses the newest thread so the exchange stays in one place (an existing assignee is kept; the officer is added as a participant and only an unassigned ticket is handed to them); a new thread is created when the member has none. The body goes through `sendMessage`, so participants, read cursors, the socket frame, the notification job and the first-response SLA are all stamped as usual. `reused` reports which happened |
| `POST` | `/api/v1/chat/support` | Authenticated | Open a support ticket and notify the support desk immediately |

### Guest support access

A visitor who messages support from the marketing site has no account and no
session, so `requireAuth` would reject them. Without a way in, the widget could
create a ticket but never read a reply or send a follow-up.

`POST /api/v1/chat/guest` therefore returns an extra `accessToken`: a signed JWT
carrying `typ: "guest_support"` and a single `conversationId`. It is deliberately
not a login token — no refresh token, no `role`/`staffRole` claims, 12h TTL.

The token is accepted by `GET/POST /api/v1/chat/conversations/:conversationId/messages`
and `POST /api/v1/chat/conversations/:conversationId/read` via
`requireGuestChatAccess`, which pins it to exactly that conversation. Presenting it
for any other `conversationId` returns `403 TOKEN_SCOPE_MISMATCH` rather than
falling through to a weaker check. The WebSocket handshake accepts it too (forced
to non-staff), so replies arrive live.

### YekisBot assistant behaviour

The three `assistant/*` routes are participant-scoped (staff may use them on a
`SUPPORT` thread they are allowed to see). With `AI_PROVIDER=none` — the default —
they return the deterministic implementations that predate the AI module: no
outbound call is made and no key is needed. A configured provider is not enough:
these routes carry conversation and contract context, so they stay deterministic
unless `AI_ALLOW_THREAD_CONTENT=true` records the privacy approval for that
surface. With both, they build a bounded context from rows the caller is already
authorised to read, retrieve knowledge-base articles, and validate the model reply
against a Zod schema.
On timeout, HTTP error, malformed JSON, schema failure or a fabricated citation,
the route falls back to the deterministic answer rather than returning an error.

Responses may include `sources: string[]` — the knowledge-base article ids the
answer was grounded in. The assistant performs **no writes**: it cannot move
escrow, approve KYC or resolve a dispute. See `docs/AI_AGENTS_PLAN.md` and
`docs/SYSTEM_DESIGN.md` §3.22.

## The platform-wide assistant (`/api/v1/ai`)

YekisBot is not only a chat feature. It is also a helper that answers a member's
question about the platform **from any screen**, which is why it has its own
router rather than living under `/chat`: it is not scoped to a conversation,
it reads no conversation and no personal record.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/ai/ask` | Authenticated | Ask a question about Yekis. Rate limited to 40 per 15 minutes per IP |
| `POST` | `/api/v1/ai/feedback` | Authenticated | Record whether an answer helped (the eval flywheel) |
| `GET` | `/api/v1/ai/status` | Authenticated | Whether answers are generated (`ai`) or quoted (`knowledge`), the corpus size, which external surfaces are allowed, and the requested/effective retrieval mode with any `blockedReason` |

**`POST /api/v1/ai/ask`** takes `{ question: string (3–600 chars), view?: string, conversationId?: string }`
and always returns an answer — there is no "assistant unavailable" state:

```json
{
  "answer": "The platform charges a 7% freelancer commission on a released milestone plus a 0.5% payment-provider fee…",
  "steps": ["Open the release to see the itemised fee."],
  "relatedQuestions": ["What happens to a milestone I release?"],
  "confidence": "HIGH",
  "grounded": true,
  "unsupportedClaims": [],
  "sources": ["fees"],
  "citations": [{ "id": "fees", "title": "Platform and payment fees" }],
  "intent": "FEES",
  "actionRequest": false,
  "actionTypes": ["OPEN_ESCROW", "OPEN_WALLET"],
  "answeredBy": "ai"
}
```

* `grounded` is `false` when a number in the answer could not be traced to a
  retrieved article **or** to the member's own question; `unsupportedClaims`
  lists those numbers and the confidence drops with them.
* `citations` are the articles the answer actually used — not every article
  that was retrieved.
* The knowledge pack's retrieval rules are enforced: at most **three** articles
  are passed to a model prompt; a best match below the relevance floor returns
  no article and an answer that says the corpus does not cover the question
  and points to Support; common words such as work/platform cannot choose an
  article alone; a broad "how does the platform work?" question routes to
  `how-yekis-works`; and a request for another member's contact details
  returns no article. With no model configured, the deterministic answer shows
  and cites **one** best article (title + policy text), never several joined.
  `HIGH` confidence requires the top match to clear the tested relevance
  threshold; otherwise it is `MEDIUM` (or `LOW` with no match).
* `actionRequest` is `true` when the member asked the assistant to *do*
  something. The answer then refuses and names what the platform does.
* `answeredBy` is `knowledge` when no provider is configured (or the provider
  failed): the platform quotes its own policy articles instead of silence.
* Before a hosted call, emails, Ethiopian phone numbers and long digit
  references are redacted from the question; sender names and identifiers are
  removed from model-bound thread prompts. A generated answer that contains
  such PII is discarded and replaced by the deterministic policy answer.
* Hosted calls consume a per-user minute/day budget and (when a
  `conversationId` is supplied) a per-conversation hourly budget. Exceeding a
  budget returns `429 { "error": "AI_BUDGET_EXCEEDED", "code":
  "AI_BUDGET_EXCEEDED", "scope": "user" | "conversation", "window":
  "minute" | "day" | "hour", "retryAfterSec": n }` with a `Retry-After`
  header. The deterministic answer is still available once the window resets.
* One 429 from the provider is retried once honoring `Retry-After` (capped at
  5s). After `AI_CIRCUIT_FAILURE_THRESHOLD` consecutive transient failures the
  generation circuit opens for `AI_CIRCUIT_COOLDOWN_MS` and the request uses
  the deterministic answer instead of waiting on the provider.

`GET /api/v1/ai/status` returns, in addition to `enabled`, `mode` and `articles`:

```json
{
  "surfaces": { "policyAnswer": true, "threadContent": false, "queryEmbeddings": false },
  "retrieval": { "requested": "hybrid", "effective": "lexical", "blockedReason": "query embeddings are blocked from external AI until an approved privacy decision; lexical retrieval remains available" },
  "provider": { "circuit": { "open": false, "openUntil": null } }
}
```

`surfaces.policyAnswer` is the only surface allowed by default. The two `false`
values require the server-side flags `AI_ALLOW_THREAD_CONTENT=true` and
`AI_ALLOW_QUERY_EMBEDDINGS=true` respectively, after the privacy decision is
recorded. A request for hybrid/vector without the latter, or with embeddings
unconfigured, runs lexical and reports the reason (`effective` is the real
mode, not the requested one). `provider.circuit.open` is true while transient
provider failures have opened the breaker; `openUntil` is its ISO expiry.

## Yekis AI Agent (`/api/v1/agent`)

The first bounded, tool-using agent surface (PR-3; expanded with contract and
verification reads and wired into the website panel in PR-4). It is separate
from the existing `/api/v1/ai/ask`; the old endpoint remains as the grounded
policy fallback.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/agent/tools` | Authenticated | List the read-only tools declared in backend code: `account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`. A database row cannot add a tool |
| `POST` | `/api/v1/agent/turn` | Authenticated | Run one bounded agent turn (`{ question: string (3–600), view?: string, conversationId?: string, sessionId?: uuid }`); returns the `sessionId` used |
| `POST` | `/api/v1/agent/session/reset` | Authenticated | Clear the caller's short-lived session (`{ sessionId: uuid }`); the key includes the authenticated user id, so another member's session id clears nothing |
| `POST` | `/api/v1/agent/tickets/preview` | Authenticated | Build/refresh an editable support-ticket preview and issue a one-time confirmation (`{ question?, subject?, body?, category?, sessionId? }`); does not create a ticket |
| `POST` | `/api/v1/agent/tickets/confirm` | Authenticated | Consume the exact-preview confirmation and create the support ticket (`{ confirmationId, subject, body, category }`); replay returns the same ticket |

`POST /api/v1/agent/turn` uses a deterministic router and consumes the same per-user/per-conversation AI budget as `/ai/ask` (429 `AI_BUDGET_EXCEEDED` with `Retry-After`). A first turn without `sessionId` gets a server-generated UUID in the response; sending it back continues a short-lived Redis session (sliding `AGENT_SESSION_TTL_MINUTES`, default 30). The session is keyed by the authenticated user id plus the session UUID and stores only the last six text turns (500 chars each), the last intent and a pending-clarification marker — no tool results, raw records or evidence facts. A fee question without an amount leaves a pending `fee_amount` marker; the next turn answering with an amount (for example `10,000` or `10,000 ETB`) completes that fee calculation even without repeating “fees”. After a fee calculation, the session’s `lastIntent` lets a follow-up such as `what about 20,000?` run the same calculation for the new amount. `POST /api/v1/agent/session/reset` (the panel's **New chat**) deletes the session. In this release:

* profile-summary wording (`my profile completeness/status/summary`, `am I available for work`) calls the self-only `account.profile_summary` tool and returns completeness, availability, visibility, primary skill, rating and job counts — no contact details or identity documents;
* wallet-balance wording calls the self-only `finance.wallet_summary` tool and returns a deterministic answer built from integer ETB minor units;
* a fee question with an ETB amount calls the pure `finance.fees.calculate` tool (the same `calculateFees()` engine as real funding/release) plus `knowledge.search` for policy evidence; a fee question without an amount returns a clarification instead of guessing;
* contract/milestone-status wording calls the self-only `marketplace.contracts` tool (party-scoped, minimal projection — no counterparty names or free-text contract content) and lists recent contracts with milestone amounts, escrow states and due dates;
* gig wording (`my gigs`, `my gig listings`) calls the self-only `marketplace.gigs` tool and lists the member's recent gigs with status, category, package prices and order count — never descriptions, requirements or uploads;
* gig-order wording (`my gig orders`, `my orders`, `orders on my gigs`) calls the self-only `marketplace.job_orders` tool in both directions (buyer and seller) and returns status, escrow state, total, dates and revision state — never counterparty names, requirement answers or deliverable links;
* job-posting wording (`my jobs`, `my job postings`, `jobs I posted`) calls the self-only `marketplace.jobs` tool and returns status, budget range, deadline, proposal count and whether a contract exists — never descriptions or screening questions;
* proposal wording (`my proposals`, `proposals I submitted`) calls the self-only `marketplace.proposals` tool and returns status, quoted amount, estimated days, job status and whether a contract exists — never cover letters, milestone breakdowns or attachments;
* dispute wording (`my dispute`, `dispute status`, `do I have any disputes`) calls the self-only `support.dispute_status` tool and returns stage, category, deadlines, outcome and whether a mediator is assigned — never evidence files, statements or mediator notes;
* verification/KYC-status wording calls the self-only `account.verification_status` tool (`getKycStatus()`), returning tier, status, document types and review metadata, never document contents;
* support-ticket wording (e.g. “open a support ticket about…”, excluding how-to questions) calls the pure `support.ticket.prepare` tool and returns `status: "confirmation_required"` with an editable `ticket.preview` (`subject`, `body`, `category`, `urgency`) plus a one-time `confirmationId`; nothing is created at this point;
* wallet-transaction wording (e.g. “show my recent transactions”) calls the self-only `finance.transactions` tool and returns a minimal projection: date, direction, amount, category/status and related contract/milestone titles — no counterparties, references, account identifiers or free-text descriptions;
* high-risk policy questions (missing money, failed payout, locked/suspended account, active dispute, fraud/unauthorised access, self-harm, repeated failed troubleshooting, or an explicit request for a privileged action) still receive the grounded policy answer but also attach a one-time support-ticket preview; the member must confirm it to create a ticket;
* all other questions delegate to the existing grounded policy answer, inheriting its data-policy gate, PII redaction and output checks.

Tool arguments never include a `userId`; the executor injects the session actor. Tool results are not sent to a hosted model in this release — wallet, fee, contract, gig, order, job, proposal, dispute and verification answers are deterministic server-side templates. The website YekisBot panel calls `POST /api/v1/agent/turn` first and falls back to the legacy `/api/v1/ai/ask` when the agent endpoint is unavailable (an agent 429 is surfaced instead of retried). For a prepared ticket it renders an editable card (subject, details, category) and **Confirm and create ticket** / **Cancel** buttons. The response shape is:

```json
{
  "status": "answered",
  "answer": "Your wallet balance is ETB 1,250.50. ...",
  "steps": ["Open Wallet to review your balance or request a payout."],
  "relatedQuestions": ["..."],
  "confidence": "HIGH",
  "grounded": true,
  "answeredBy": "deterministic",
  "intent": "WALLET_SUMMARY",
  "evidence": [{ "ref": "E1", "type": "account", "key": "account:wallet.summary", "title": "Wallet summary", "facts": { "balanceMinor": 125050, "pendingMinor": 3000, "availableMinor": 123050 }, "asOf": "..." }],
  "sources": [],
  "toolsUsed": ["finance.wallet_summary"],
  "actionTypes": ["OPEN_WALLET"],
  "limitations": ["The assistant can explain your wallet but cannot withdraw, transfer or move money."],
  "asOf": "...",
  "sessionId": "11111111-1111-4111-8111-111111111111"
}
```

`status` is one of `answered`, `clarification`, `confirmation_required`, `limited`, `refused`; `answeredBy` is `ai`, `knowledge` or `deterministic`. `evidence[].type` is one of `policy`, `account`, `calculation`, `contract`, `finance`. Policy citations/evidence for database-backed/uploaded articles also carry `sourceType`, `sourceRef`, `version` (first 16 chars of `contentHash`) and `updatedAt`; legacy built-in articles carry none. Stale/archived documents are excluded before citation validation. A tool failure returns `status: "limited"` with a safe message and no fabricated facts. `GET /api/v1/agent/tools` returns descriptors (`name`, `displayName`, `category`, `description`, `scope`, `readOnly`). The panel renders evidence titles under “Grounded in”, shows per-answer limitations, handles deterministic answers with the “Answered from your Yekis records” mode label, preserves the prior response contract for policy-only answers, keeps the returned `sessionId` in per-tab `sessionStorage`, offers **New chat** (calling the reset endpoint and clearing the in-memory conversation), and renders the ticket confirmation card.

### Confirmed support-ticket creation

`support.ticket.create` is the only write the agent can perform, and it is **not** in the read-only tool registry or reachable from `/turn`. The member must confirm the exact preview through two authenticated endpoints:

1. `POST /api/v1/agent/tickets/preview` builds/normalizes the preview (or accepts the edited subject/body/category) and stores a one-time Redis confirmation bound to the authenticated user, optional session, tool name and a SHA-256 hash of the exact subject/body/category. It returns `{ confirmationId, expiresAt, preview }`; TTL is `AGENT_TICKET_CONFIRMATION_TTL_MINUTES` (default 10). No conversation or message is created.
2. `POST /api/v1/agent/tickets/confirm` loads and atomically deletes that record only when the user and preview hash match. A changed preview returns `409 PREVIEW_CHANGED` without consuming the original confirmation; an expired/used/missing confirmation returns `409 EXPIRED`; Redis unavailability returns `503 UNAVAILABLE` (fail closed — no ticket). On success it calls the existing `createConversation()` and `sendMessage()` services: the new `SUPPORT` conversation goes through normal staff assignment, participants, notification, sockets and audit; the first message is the member's approved text prefixed “AI-prepared summary — confirmed by the member:” with `origin: "AI_PREPARED_CONFIRMED"`, and the `AiConversationMeta` row is tagged `ai-prepared` with the preview summary. Audit events: `AI_AGENT_CONFIRMATION_ISSUED`, `AI_AGENT_CONFIRMATION_CONSUMED`, `AI_SUPPORT_TICKET_CREATED` (plus the existing support-conversation audit). It responds `201` with `{ ticketId, conversationId, messageId, subject, category, urgency, createdAt, alreadyConfirmed: false }`.
3. A successful confirmation is remembered for 24 hours under a user-scoped idempotency key: replaying the same `confirmationId` and exact preview returns `200` with `alreadyConfirmed: true` and the same ticket, never a second conversation. A failed creation after the record is consumed does not reuse that confirmation; the member must preview/confirm again.

**`POST /api/v1/ai/feedback`** takes `{ kind, helpful, comment?, prompt?, answerExcerpt?, sources?, conversationId? }`
and writes one `AiAssistantFeedback` row plus one `AI_ASSISTANT_FEEDBACK` audit
entry. It stores the question and the answer the member saw — never the
conversation they came from.


|---|---|
| `200` | Successful read or transition |
| `201` | Resource created |
| `202` | Accepted for asynchronous processing |
| `400` | Validation or malformed input |
| `401` | Missing/invalid authentication or webhook signature |
| `403` | Role, ownership, party, staff, or permission denied |
| `404` | Resource not found |
| `409` | Current state does not permit the transition |
| `422` | Insufficient wallet balance |
| `429` | Rate limit exceeded |
| `500` | Unexpected server failure |

## AI Support Center control plane (`/api/v1/ai-support`)

The staff control plane behind the full-screen **AI Support Center** window (`apps/frontend/src/features/ai-support/`). Every route is mounted under `/api/v1/ai-support` with router-level `requireAuth`, lazy idempotent default seeding (`ensureAiSupportDefaults()`) and `requirePermission("support.handle")`. Every write additionally requires `settings.manage`. Errors use the standard envelope `{ error: "VALIDATION_ERROR" | "NOT_FOUND" | "FORBIDDEN", message }`; nothing is fabricated from a sample dataset.

**Stored configuration is not automatically runtime capability.** Only the agent config fields the AI runtime actually reads are live. The control plane's workflows are dry-run definitions, memory records are not consulted by the assistant, and approvals/service accounts do not gate any AI action yet. The tool list is code-registry backed (`account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`, all read-only); legacy `AiToolSetting` rows are ignored and there is no create/update/delete tool endpoint. Do not read a control-plane row as proof that an agent can act.

**Knowledge settings are live for retrieval.** `scopeRules` (stale collections out of scope by default; >180 days since the newest document), explicit `collectionScopes` overrides and bounded `collectionWeights` are read by `modules/ai/retrieval.ts` for uploaded/curated documents on every lexical, hybrid and vector query. Archived `KnowledgeDocument` ids are filtered from lexical candidates and the vector SQL. Uploaded documents are embedded best-effort after upload/reindex when an embedding provider is configured (`indexKnowledgeDocumentById`); when no provider is configured they remain lexically searchable and are still included in all modes. `POST /knowledge/retrieval-test` reports `uploadedHits` and `uploadedLexicalOnly` (true while returned uploads have no completed embedding).

**Shell, overview and analytics**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/shell` | Sidebar nav badges, unread notifications, current agent name/version/provider/model |
| `GET` | `/overview?range=24h\|7d\|30d\|90d` | KPI cards, volume, resolution split, topic mix, agent performance, knowledge health, escalation queue, recent activity |
| `GET` | `/analytics?period=24h\|7d\|30d\|90d` | Analytics screen data from the ledger, conversations and AI telemetry |
| `GET` | `/analytics/export?period=...` | CSV export payload for the analytics screen |

**Question insights**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/insights?range=24h\|7d\|30d\|90d&limit=` | What members ask: the recorded `AiInvocation` answer turns grouped by normalised question (asks, distinct members, covered vs not-covered turns, grounded turns, lowest confidence, cited articles, attached `AiAssistantFeedback` ratings), plus the summary rates, the top intents by coverage, the questions no article answered and the answers members rated unhelpful. Read-only; question text, comments and answer excerpts are PII-redacted before they leave the server, and the window is capped at 5,000 turns (`truncated` says so) |
| `GET` | `/insights/export?range=...` | CSV export of the same summary, question, uncovered and unhelpful lists |

**Conversations and human handoff**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/conversations/meta` | Assignable support team, statuses, priorities and channels |
| `GET` | `/conversations?status=&q=&assignment=&sort=&page=&limit=` | Filtered paginated `SUPPORT` conversation list with counts and SLA |
| `GET` | `/conversations/:id` | Thread messages, assignees, tools and SLA |
| `POST` | `/conversations/:id/messages` | Send a public reply or internal note (`{ body, internal? }`) |
| `PATCH` | `/conversations/:id/status` | Set `open` / `pending` / `escalated` / `resolved` (optional reason) |
| `PATCH` | `/conversations/:id/assign` | Assign or unassign a staff member |
| `PATCH` | `/conversations/:id/meta` | Priority, tags, topic, channel, AI-enabled flag and summary |
| `GET` | `/handoff?tab=&q=` | Escalation queue, counts, stats and support team |
| `POST` | `/handoff/claim-next` | Claim the next unassigned escalated conversation |
| `GET` | `/handoff/:id` | One escalation item with timeline |
| `POST` | `/handoff/:id/assign` | Assign the escalation to a team member |
| `POST` | `/handoff/:id/resolve` | Resolve the escalation with an optional note |
| `POST` | `/handoff/:id/notes` | Add an internal note to the escalation |

**Agent, knowledge, workflows and memory**

| Method | Path | Purpose |
|---|---|---|
| `GET` / `PUT` | `/agent-config` | Read or save the active `AiAgentConfig` (write creates a version snapshot) |
| `GET` | `/agent-config/versions` | Configuration version history |
| `POST` | `/agent-config/versions/:id/restore` | Restore a snapshot as a new version |
| `GET` | `/agent-tools` | List code-registered read-only tools (`account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`) with live execution metrics; the arbitrary tool create/update/delete routes were removed. New agent turns are at `/api/v1/agent/turn` |
| `GET` | `/knowledge` | Knowledge documents with collection filters and diagnostics summary |
| `GET` / `PUT` | `/knowledge/settings` | Retrieval, chunking and collection settings; `scopeRules`, `collectionScopes` and `collectionWeights` are enforced by retrieval |
| `GET` | `/knowledge/diagnostics` | Corpus/index health |
| `POST` | `/knowledge/upload` | Upload a knowledge document (`title`, `content`, collection/meta); after commit it starts a best-effort embedding pass when an embedding provider is configured |
| `POST` | `/knowledge/reindex` | Reindex the corpus; `POST /knowledge/reindex/:id` reindexes one document. Both also start best-effort embedding of the rechunked document(s) |
| `POST` | `/knowledge/retrieval-test` | Run a retrieval query against the corpus; result includes `mode`, `used`, `lexicalHits`, `vectorHits`, `uploadedHits`, `uploadedLexicalOnly` and per-hit `sourceType` |
| `GET` / `DELETE` | `/knowledge/docs/:id` | Read a document (with its chunks and full text) or archive it. There is no content-edit route: edit by uploading a new document, or publish a draft |
| `POST` | `/knowledge/draft/preview` | Build a draft article body from recorded member questions (`{ questionKeys?, question?, title?, collection?, notes? }`) **without saving it**. Returns `title`, `collection`, plain-text `content`, the `sourceQuestions` it was drafted from, `suggestedKeywords`, `covered` and `asks` (`support.handle`) |
| `POST` | `/knowledge/draft` | Save that draft as a `KnowledgeDocument` with `status: "DRAFT"`, `sourceType: "draft"` and `sourceRef: "ai-support:insights"` — no chunks, therefore **not retrievable** — and optionally publish it in the same call with `{ publish: true }`. Accepts staff-edited `title`/`content`/`collection` overrides (`settings.manage`) |
| `GET` | `/knowledge/drafts` | The drafts waiting for review, newest first, with the same document view the Knowledge Base uses (`status: "draft"`) (`support.handle`) |
| `POST` | `/knowledge/drafts/:id/publish` | Chunk, index and best-effort embed a saved draft so retrieval can answer from it. Only a `DRAFT` row may be published; a live or archived document is rejected (`settings.manage`) |
| `PATCH` | `/knowledge/collections/:name/scope` | Toggle a collection in/out of retrieval scope (applies to the next retrieval; explicit values override the 180-day staleness default) |
| `GET` / `POST` | `/workflows` | List or create workflows; `GET/PUT/DELETE /workflows/:id` read, edit or delete one |
| `POST` | `/workflows/:id/publish` / `archive` / `duplicate` | Lifecycle transitions and duplication |
| `POST` | `/workflows/:id/run` | Record a dry-run execution (`output.mode = "dry_run"`; no external side effects) |
| `GET` | `/workflows/tools` | Tools available to workflow nodes |
| `GET` | `/workflows/runs` / `/workflows/runs/:id` | Execution history and details |
| `GET` | `/memory` | Sessions derived from `SUPPORT` conversations, memory records and settings |
| `GET` | `/memory/export` | CSV export of memory records |
| `PUT` | `/memory/settings` | Memory retention / enablement settings |
| `POST` | `/memory/erasure` | Deactivate/delete records for a user or conversation, also delete that user's/conversation's `AiInvocation` telemetry (`telemetryRemoved`), and record the erasure request |
| `DELETE` | `/memory/sessions/:id` | Delete memory derived from one conversation |
| `POST` / `PATCH` / `DELETE` | `/memory/records`, `/memory/records/:id` | Create, edit or delete a long-term memory record |

**Testing, security, logs and settings**

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/testing` | Suites, pass rates, recent runs and summary |
| `GET` / `PUT` | `/testing/settings` | Evaluation settings |
| `GET` | `/testing/models` / `/testing/versions` | Model and configuration-version comparison sources |
| `GET` | `/testing/runs` / `/testing/runs/:id` | Evaluation run history and details |
| `POST` | `/testing/suites/run` | Run enabled suite scenarios against the real assistant |
| `POST` / `PATCH` / `DELETE` | `/testing/scenarios`, `/testing/scenarios/:id` | Manage evaluation scenarios |
| `POST` | `/testing/scenarios/:id/run` | Run one scenario and persist `AiEvalRun` |
| `GET` | `/security` | Security overview, approvals, service accounts and recent events |
| `GET` / `PUT` | `/security/approval-policy` | Sensitive-action approval policy |
| `GET` / `PUT` | `/security/auth` | Staff auth / session policy |
| `GET` | `/security/service-accounts` | List service accounts (token values never returned) |
| `POST` | `/security/service-accounts` | Create a service account; plaintext token returned once, stored only as SHA-256 hash |
| `POST` | `/security/service-accounts/:id/revoke` | Revoke a service account token |
| `POST` | `/security/approvals` / `/security/approvals/:id/decide` | Request or approve/deny a human approval gate |
| `GET` | `/security/events` / `/security/export` | Security event feed and CSV export |
| `POST` | `/security/invite` | Invite a staff member to a support role |
| `GET` | `/logs?q=&category=&severity=&page=&limit=` | Unified activity log across control-plane records |
| `GET` | `/logs/export` | CSV export of filtered activity logs |
| `GET` / `PUT` | `/settings` | Workspace settings overview and save |
| `POST` | `/settings/reset` | Reset a settings section to defaults |
| `GET` | `/settings/monitoring` | Monitoring summary |
| `POST` | `/settings/integrations` | Add a workspace integration; `PATCH`/`DELETE /settings/integrations/:id` update or remove one |

## Admin / Staff (Phase 1 RBAC)

All staged behind `requirePermission(...)` or narrower staff roles. The admin router currently registers **35 routes** (**21 GET**, **13 POST**, **1 DELETE**) behind its canonical **32-key** permission matrix; **13** routes additionally require `requireFreshAuth(300)`. `users.message` is available to `SUPER_ADMIN`, legacy `ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER` and `SUPPORT`; `users.delete` is held only by `SUPER_ADMIN` and legacy `ADMIN`.

The seven platform-administration keys held only by `SUPER_ADMIN`/`ADMIN` are `users.delete`, `featured.manage`, `bot.manage`, `escrow.freeze`, `escrow.release`, `admins.manage` and `settings.manage`. `gigs.moderate` is also assigned only to those two roles, so the matrix has eight keys with no departmental-role grant; the seven-key list above is the high-impact administration set.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/admin/gigs` | `gigs.moderate` | Paginated gig moderation queue with search and status filters |
| `POST` | `/api/v1/admin/gigs/:gigId/moderation` | `gigs.moderate` | Set a gig's publication status; a rejection requires a reason of at least 10 characters |
| `POST` | `/api/v1/admin/escrows/:milestoneId/release` | `escrow.release` | Release an eligible submitted/disputed milestone |
| `POST` | `/api/v1/admin/escrows/:milestoneId/hold` | `escrow.freeze` | Place an active administrative hold on a milestone |
| `POST` | `/api/v1/admin/escrows/:milestoneId/unhold` | `escrow.freeze` | Release an active administrative hold |
| `GET` | `/api/v1/admin/audit-logs` | `audit.view` | Immutable audit log viewer (`?userId=` matches actor `userId` as well as target `entityId` / `metadata.targetUserId` / `metadata.creditedTo`) |
| `GET` | `/api/v1/admin/users/search` | `users.view` | Search users by email/phone/UCID/display name |
| `POST` | `/api/v1/admin/users/:id/suspend` | `users.suspend` | Suspend an account (writes USER_SUSPENDED audit) |
| `POST` | `/api/v1/admin/users/:id/unsuspend` | `users.suspend` | Reactivate a suspended account |
| `POST` | `/api/v1/admin/users/:id/force-kyc-rereview` | `kyc.review` | Force a periodic KYC re-review. Commits the review marker and the `KYC_FORCED_REREVIEW` request audit in one transaction, then attempts a transactional account notice only when `emailVerifiedAt` is non-null and the address is non-empty and non-erased; broadcast opt-out does not suppress this notice. Returns `{ kycRecordId, periodicReviewPending, nextReviewDueAt, email: { attempted, delivered, error, reasonCode } }`. The outcome is audited as `KYC_FORCED_REREVIEW_EMAIL_SENT`, `_FAILED` or `_NOT_ATTEMPTED`, with a stable `reasonCode`; not-attempted rows carry `error: null` and an explanatory `reason`. If the request audit cannot be written, the marker rolls back and no email is attempted. Once committed, a missing address or transport failure never rolls back the saved re-review, and an outcome-audit failure only logs. `email.delivered: true` is the mail service's success flag, not an inbox receipt: with SMTP/Brevo configured it means the transport accepted the request, while the development-only no-transport fallback is a mock success that explicitly did not send mail |
| `POST` | `/api/v1/admin/users/:userId/message` | `users.message` | Queue one targeted platform message to one member. Fresh strong auth required; returns `202` after the notification queue accepts it |
| `DELETE` | `/api/v1/admin/users/:userId` | `users.delete` | Close an account and run compliant personal-data erasure/pseudonymisation. Fresh strong auth and a 20–1000-character reason required; `SUPER_ADMIN`/`ADMIN` only |
| `GET` | `/api/v1/admin/staff` | `admins.manage` | List all staff accounts |
| `POST` | `/api/v1/admin/staff/:userId/role` | `admins.manage` | Assign/remove a staff role (audited) |
| `POST` | `/api/v1/admin/staff/:userId/status` | `admins.manage` | Activate or suspend a staff account; the last active administrator cannot be suspended |
| `GET` | `/api/v1/admin/permissions/matrix` | any staff | Current role â†’ permission map |
| `GET` | `/api/v1/admin/users` | `users.view` | Search/list users (q, role, page) |
| `GET` | `/api/v1/admin/users/:userId` | `users.view` | User detail + KYC + wallet + activity rollup |
| `GET` | `/api/v1/admin/contracts` | `contracts.view` | Search/list contracts (q, status, page) |
| `GET` | `/api/v1/admin/contracts/:contractId` | `contracts.view` | Contract detail: milestones, payments, disputes, audits, escrow totals |
| `GET` | `/api/v1/admin/payments` | `payments.view` | Payment transactions (provider, status, client email search) |
| `GET` | `/api/v1/admin/escrows` | `escrow.view` | Milestone escrow rows + held-funds rollup |
| `GET` | `/api/v1/admin/payouts` | `payouts.view` | Payout transactions + pending count |
| `POST` | `/api/v1/admin/payouts/:payoutId/settle` | `payouts.settle` | Record out-of-band transfer outcome: CONFIRMED (provider ref; posts ledger journal) or FAILED (re-credits wallet; audited) |
| `GET` | `/api/v1/admin/ledger` | `ledger.view` | Chart-of-accounts balances + double-entry integrity audit |
| `GET` | `/api/v1/admin/ledger/journals` | `ledger.view` | Paginated journal entries (referenceType, q search) |
| `GET` | `/api/v1/admin/reconciliation` | `reconciliation.view` | Provider vs internal escrow state (MATCHED / MISMATCH / PENDING / FAILED + amounts) |
| `POST` | `/api/v1/admin/disputes/:disputeId/split-preview` | `disputes.view` | Compute authoritative disputed-milestone split and single-rounded fee preview (`403 FEATURE_DISABLED` for `PARTIAL_SPLIT` unless `PARTIAL_SPLIT_ENABLED=true`) |
| `GET` | `/api/v1/admin/reports/summary` | `reports.view` | Financial + marketplace aggregates, active `feeConfiguration`, and real trailing-6-month `series` (`months`, `rails`, `categories`) |
| `GET` | `/api/v1/admin/engagement/metrics` | `reports.view` | Staff-only aggregate engagement funnel and retention cohorts; no public or member-facing surface exposes these figures |
| `GET` | `/api/v1/admin/sla/summary` | `reports.view` | SLA breach counts for the open support and dispute queues (server-computed; see `docs/SYSTEM_DESIGN.md` §3.19) |
| `GET` | `/api/v1/admin/dashboard/summary` | `dashboard.view` | Overview metrics, collected fees, active `feeConfiguration`, + recent activity feed |
| `GET` | `/api/v1/admin/monitoring/health` | `monitoring.view` | DB / Redis / object-store / rail-config checks + ledger balance |
| `POST` | `/api/v1/admin/incidents/breach` | `incidents.manage` | Open a data-breach incident: revokes the sessions of the affected users, alerts staff by SMS/Telegram, notifies the affected users, and returns the ECA notification template plus the 72-hour deadline |
| `GET` | `/api/v1/admin/incidents/breaches` | `incidents.manage` | List open breach incidents with the ECA filing deadline and whether it is still inside the 72-hour window |

### `POST /api/v1/admin/users/:userId/message`

- **Authorization:** authenticated staff, `requireFreshAuth(300)` (a password-verified credential less than five minutes old), and `users.message`. A missing/stale credential answers `401 REAUTH_REQUIRED`; an authenticated OAuth/Telegram-only session answers `403 STEP_UP_REQUIRED`; a role without the permission answers `403 PERMISSION_DENIED`.
- **Body:** strict JSON `{ "subject"?: string, "message": string }`. `subject` is trimmed and may be at most **120** characters; `message` is trimmed and must contain **1–4000** characters. Unknown keys are rejected. Invalid input answers `400 VALIDATION_ERROR`.
- **Success (`202`):**
  ```json
  {
    "id": "target-user-id",
    "targetUserId": "target-user-id",
    "queued": true,
    "type": "admin-message"
  }
  ```
- **Delivery:** the route places one `admin-message` job on the normal notification queue. The worker first persists the recipient's in-app `Notification`, then attempts the configured **email**, **Telegram** and **Web Push** channels independently. `admin-message` is **not** in the SMS-critical set, so it has no SMS leg. `202` means the queue accepted the message, not that every external channel delivered it; a channel failure does not remove the in-app record or undo the other channels. If the account is closed before the worker runs, the job is dropped: it does not recreate an inbox row or deliver the old body after erasure.
- **Audit attribution:** `ADMIN_MESSAGE_REQUESTED` is written before queueing and `ADMIN_MESSAGE_SENT` after queue acceptance. Both identify the staff actor (`userId` and `actorRole`), the target (`entityId` and `metadata.targetUserId`), the subject, the trimmed message length and a **keyed** SHA-256 HMAC fingerprint of the delivered content (domain-separated with the server secret). They do **not** store the message body, and the fingerprint cannot be reversed by dictionary enumeration the way a plain digest can.
- **Other errors:** `404 NOT_FOUND` for an unknown member and `409 ACCOUNT_ALREADY_CLOSED` for an account whose personal data has already been erased. A queue failure is `500 INTERNAL_ERROR`; the durable request event remains visible so the attempted action is not silently lost.

### `DELETE /api/v1/admin/users/:userId`

- **Authorization:** authenticated staff, `requireFreshAuth(300)`, and `users.delete`. Only `SUPER_ADMIN` and legacy `ADMIN` hold this key. A staff target is refused with `403 CANNOT_DELETE_STAFF`; staff accounts must be managed through **Staff & Roles**.
- **Body:** strict JSON `{ "reason": string }`. The reason is trimmed and must contain **20–1000** characters; invalid input answers `400 VALIDATION_ERROR`.
- **Success (`200`):**
  ```json
  {
    "id": "target-user-id",
    "accountClosed": true,
    "performedAt": "2026-12-15T10:00:00.000Z",
    "retained": [
      "Identity evidence: UCID, date of birth, Fayda biometric id, phone number",
      "KYC record and uploaded KYC documents",
      "Wallet balance, top-ups, withdrawals and payment transactions",
      "Double-entry ledger journals and entries",
      "Audit log (ten-year retention)",
      "Transaction monitoring flags and suspicious-transaction report records",
      "Consent history",
      "Contracts, milestones, disputes and dispute evidence",
      "Gig order transactions, settlement status and deliverable hashes",
      "Profile reports, abuse findings and staff moderation notes",
      "Reviews written about the user by other people"
    ]
  }
  ```
  The response lists every retained category, not only an example.
- **Meaning of “delete”:** this is compliant account closure and pseudonymisation, **not** physical removal of the `User` row. Credentials and authentication artefacts are destroyed, personal content is erased, sessions are revoked, the account is suspended/private and its email becomes a non-routable `@erased.invalid` placeholder. The row and its legal join keys remain so retained AML, financial and audit records stay usable.
- **Erased:** profile and identity-display fields, avatars and uploaded attachment bytes, social/Telegram auth identifiers, chat and DM content, portfolio and skills, marketplace copy, notification preferences/notices, analytics and behavioural records, delivery preferences, push subscriptions and credentials. Marketing and analytics consent is revoked by a new `granted: false` record; consent history is retained.
- **Retained:** identity evidence (UCID, date of birth, Fayda biometric id and phone), KYC records/documents, wallet/top-up/payment records, double-entry ledger, audit log, transaction-monitoring/STR records, consent history, contracts/milestones/disputes/evidence, gig-order transactions/settlement status/deliverable hashes, moderation records, and reviews written about the user. The exact retained-field list still requires counsel sign-off.
- **Gig-order boundary:** a gig order in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` is a non-terminal obligation. It must be completed or cancelled before closure so the counterparty is not left with an undeliverable obligation. After successful closure, completed/cancelled order transaction, settlement-status and deliverable-hash evidence remains, while the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared; a gig with orders is scrubbed and archived, while an order-free gig is deleted.
- **Structured blockers:** if money or an obligation is still live, the request answers `409 ERASURE_BLOCKED` with `{ "error", "message", "blockers": [{ "code", "message" }] }` and makes no erasure mutation. Current codes are `WALLET_BALANCE`, `PENDING_PAYOUT`, `PENDING_TOPUP`, `ACTIVE_CONTRACT`, `OPEN_DISPUTE` and `ACTIVE_GIG_ORDER`. The same check runs again inside the final transaction, so an obligation that appears while the cleanup runs is still caught.
- **Storage failures:** every uploaded byte must be gone from **both** the object-store bucket and its local-disk fallback before the account may close. If a copy cannot be deleted, the erasure answers `409 ERASURE_STORAGE_FAILED`, writes `ADMIN_USER_DELETION_FAILED` and leaves the account and the personal rows untouched, so the cleanup can be retried once storage is healthy. A successful closure is never reported while a CV, chat upload or proposal attachment is still readable.
- **Final state re-check:** immediately before the account transition the service re-reads the target and the acting administrator. A target promoted to staff, an account closed by another request, or an administrator who was demoted or suspended mid-operation answers `409 ERASURE_STATE_CHANGED` instead of completing the action. The account transition and the mandatory `PRIVACY_DATA_ERASED` audit row commit together in one serializable transaction, so a successful closure always has durable completion evidence.
- **Audit attribution:** `ADMIN_USER_DELETION_REQUESTED` is written before the first mutation; a refusal adds `ADMIN_USER_DELETION_BLOCKED` with the blockers; a failed attempt adds `ADMIN_USER_DELETION_FAILED` with the failed stage; success adds `ADMIN_USER_DELETED` with the retained categories; the privacy service writes `PRIVACY_DATA_ERASED` with the administrator actor, role, target and reason. `GET /api/v1/admin/users/:userId` includes deletion-reason metadata only for a caller with `audit.view`.
- **Closure notice:** after the account is closed, one `account-erased` notice is queued **best-effort**. Email is exempt (the login address is already the non-routable `@erased.invalid` placeholder), and the Telegram identifiers and push subscriptions have already been erased, so the practical reach is the in-app notice plus SMS to the retained phone when a provider is configured. A queue failure does not reverse the completed erasure.
- **Other errors:** `404 NOT_FOUND` for an unknown member and `409 ACCOUNT_ALREADY_CLOSED` for a second attempt. `403 CANNOT_DELETE_STAFF` protects staff targets, and the refusal itself is recorded as `ADMIN_USER_DELETION_BLOCKED`.

### Telegram Broadcasts (`/api/v1/broadcasts`)

Mounted at `/api/v1/broadcasts`. Every route requires `requireAuth` and the `bot.manage` permission (`SUPER_ADMIN` and `ADMIN`). `POST /:id/send` and `POST /:id/cancel` additionally call `requireFreshAuth(600)`: a session older than ten minutes is refused with `401 REAUTH_REQUIRED` (no session) or `403 STEP_UP_REQUIRED` (authenticated but stale), so a hijacked console session cannot message the whole user base.

| Method | Path | Input | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/broadcasts/audiences` | — | Reach for every audience (`ALL`, `CLIENTS`, `FREELANCERS`, `STAFF`, `KYC_VERIFIED`): `recipients` counted against linked, active, non-guest Telegram accounts, `emailRecipients` against verified, active addresses that have not opted out, and `smsRecipients` against verified, active phone numbers that have not opted out |
| `GET` | `/api/v1/broadcasts/channels` | — | Destinations the composer may offer: `{ publishingEnabled, channels: [{ id, label }], emailConfigured, smsConfigured, smsProvider }`. Channels come from `PUBLISHING_ENABLED` and `PUBLISHING_ALLOWED_CHANNELS`; `emailConfigured` is true only when an SMTP or Brevo transport is configured, `smsConfigured` is true only when one of SMSEthiopia, textbee, SMSGate or httpSMS has its complete credential set, and `smsProvider` names that provider. These are **configuration checks, not live reachability probes**: configured credentials alone do not prove that the provider is currently reachable or that a handset received a message. When `SMS_PROVIDER` names a provider, that provider must have its complete credential set; an incomplete forced provider reports `smsConfigured: false` and `smsProvider: null` rather than silently falling back to another gateway |
| `GET` | `/api/v1/broadcasts/presets` | — | Code-defined announcement templates (new release, terms, privacy, fees, feature, maintenance, security, welcome) returning `{ presets: [{ key, category, name, description, heading, body, emailSubject, linkUrl, linkLabel, audience, placeholders }] }` with absolute links built from `FRONTEND_URL` |
| `GET` | `/api/v1/broadcasts` | `page`, `limit` (≤100), `status`, `q` | Content library: paginated broadcasts with author and sender, newest first |
| `POST` | `/api/v1/broadcasts` | content body | Create a `DRAFT` |
| `GET` | `/api/v1/broadcasts/:id` | — | Detail plus the first 100 Telegram delivery rows (`deliveries`), the first 100 email rows (`emailDeliveries`), the first 100 SMS rows (`smsDeliveries`), and the aggregate `failureCount`, `emailFailureCount` and `smsFailureCount` |
| `PATCH` | `/api/v1/broadcasts/:id` | content body | Edit a `DRAFT` only (`409 BROADCAST_NOT_EDITABLE` otherwise) |
| `DELETE` | `/api/v1/broadcasts/:id` | — | Delete a draft; refused for `SENDING`, and for `SENT`/`PARTIAL` because the row is delivery evidence |
| `POST` | `/api/v1/broadcasts/:id/duplicate` | — | Copy any broadcast into a new `DRAFT` |
| `POST` | `/api/v1/broadcasts/:id/test` | — | Send the saved content to the caller’s own linked Telegram chat, verified email address and/or verified, non-opted-out phone, whichever destinations are selected; the response reports `telegramSent`, `emailSent`, `smsSent` and any warnings. An SMS test requires a configured provider, prefixes its first visible line with `[Test]` (whether that line is a heading or the body), and carries no opt-out token, and `smsSent: true` means the provider accepted the request, not that the handset received it. `400 TEST_RECIPIENT_NOT_LINKED` when a Telegram-only test has no linked chat; otherwise `400 BROADCAST_INVALID` lists every unreachable destination when no selected test destination succeeds |
| `POST` | `/api/v1/broadcasts/:id/send` | - | Claim a `DRAFT`, count the Telegram and email audiences, resolve and persist the SMS recipient/phone snapshot as `BroadcastSmsDelivery` `PENDING` rows, enqueue one `telegram-broadcasts` job, and return the row in `SENDING`. The claim and snapshot commit together; `smsRecipientCount` is the durable snapshot size. Email is refused when `emailConfigured` is false; SMS is refused when `smsConfigured` is false or its visible copy is over 1,600 characters. If Redis rejects the job, one transaction restores the row to `DRAFT` and deletes the snapshot |
| `POST` | `/api/v1/broadcasts/:id/cancel` | - | Move `SENDING` to `CANCELLED` in one transaction that also closes unresolved SMS snapshot rows (`PENDING` as cancelled, `SENDING` as unconfirmed), updates the SMS counters and writes `broadcast.cancel_requested` plus `broadcast.cancelled`; batches already in flight still complete, and the worker writes no second closing audit |

Content body (Zod `contentSchema`):

```json
{
  "name": "March payout notice",
  "heading": "Payouts move to Tuesday",
  "body": "Telebirr payouts are processed on Tuesdays from 4 March.",
  "imageUrl": "https://cdn.yekis.com/announcements/payouts.png",
  "linkUrl": "https://yekis.com/help/payouts",
  "linkLabel": "Payout guide",
  "audience": "FREELANCERS",
  "sendToUsers": true,
  "sendToEmail": false,
  "emailSubject": "March payout notice",
  "sendToSms": false,
  "channelTarget": "@yekis_channel"
}
```

`sendToUsers` (default `true`) controls direct messages; `channelTarget` is one allow-listed channel from `GET /channels`, or `null`/`undefined` for a members-only broadcast; `sendToEmail` (default `false`) adds the verified email audience whose address has not opted out, and `emailSubject` (≤160) overrides the heading as the inbox subject; `sendToSms` (default `false`) adds the SMS audience selected by the same role/KYC rule, restricted to accounts with `isSuspended: false`, `isGuestContact: false`, `phoneVerifiedAt` present and `smsBroadcastOptOutAt: null`. Email and SMS opt-outs are independent. At least one destination is required: a request with every destination off is refused with `BROADCAST_INVALID`. Email is also refused at queue time when no SMTP or Brevo transport is configured, rather than treating the development mock as delivery; SMS is refused when no SMS provider is configured or its visible copy is over 1,600 characters. A channel target that is no longer allow-listed is refused on save and again when the run is queued. The channel post is sent once per run and tracked separately (`channelStatus`, `channelMessageId`, `channelError`, `channelSentAt`); it is not a `TelegramBroadcastDelivery` row because it has no `userId`. Email delivery is tracked in `BroadcastEmailDelivery` and SMS delivery in `BroadcastSmsDelivery`; the email address is snapshotted when the worker sends, while the SMS recipient set and each phone number are snapshotted at queue time and never re-resolved from the live audience.

`name` is internal and never delivered. `heading` (≤200) is rendered as the platform’s own `<b>` line, so no admin-supplied markup or `parse_mode` is trusted. The body is escaped for Telegram HTML; `linkLabel` is used only when `linkUrl` is also set. Limits are checked against **visible** characters — 4,096 for Telegram text, 1,024 when `imageUrl` makes the Telegram message a photo caption, and 1,600 for the plain-text SMS copy. The Telegram and email audiences are resolved again when the worker starts, and `recipientCount` / `emailRecipientCount` are refreshed to those live sets. SMS is different: its recipient and phone snapshot is fixed at queue time, `smsRecipientCount` is never refreshed or replenished from the live audience, and the worker processes only snapshot rows. Before each SMS send it re-checks the member's current verification, suspension, opt-out, audience eligibility and unchanged phone; a member who no longer qualifies is recorded as a compliance skip and a changed phone is not silently replaced. Email batches use eight messages with a short pause; SMS batches use five with the same pause; Telegram batches remain twenty per second, and a cancellation is checked before each batch.

Each SMS attempt is recorded in `BroadcastSmsDelivery`, unique on `(broadcastId, userId)`, with the queue-time phone snapshot, a `PENDING` -> `SENDING` -> `SENT`/`FAILED` status, provider id, error text and `sentAt`. The broadcast's `smsRecipientCount` stays the durable snapshot size, while `smsDeliveredCount` and `smsFailedCount` are reconciled from the evidence rows. A `FAILED` row distinguishes a provider refusal or provider-unavailable outcome, a final compliance skip (for example, an opt-out or changed phone discovered immediately before sending), a cancellation closure and an unconfirmed send recovered after the worker stopped. If the configured provider disappears after queueing, one failed row is written for each snapshot recipient. Recovery never re-resolves the live audience: unresolved `PENDING`/`SENDING` snapshot rows become explicit unconfirmed `FAILED` rows, and a BullMQ redelivery first closes stale `SENDING` claims as unconfirmed and processes only untouched `PENDING` rows, so a claimed or already-recorded recipient is never sent again. Real SMS copy appends a signed **Stop SMS announcements** link; test SMS prefixes its first visible line with `[Test]` (heading or body) and has no opt-out token. **An SMS row with `SENT` requires the selected provider's explicit acknowledgement - SMSEthiopia `sent === true`, textbee `data.success === true`, SMSGate a non-empty array whose entries each carry an `id` and an explicit non-failing `state`, or httpSMS `status === "success"`. An HTTP 2xx alone is not acceptance, and `SENT` is not a handset-delivery receipt.**

Error codes: `BROADCAST_NOT_FOUND` (404), `BROADCAST_INVALID` / `BROADCAST_AUDIENCE_EMPTY` / `TEST_RECIPIENT_NOT_LINKED` (400), `BROADCAST_NOT_EDITABLE` / `BROADCAST_NOT_SENDABLE` (409), `BOT_UNAVAILABLE` / `QUEUE_UNAVAILABLE` (503). The delivery worker records `SENT`/`PARTIAL`/`FAILED` across every requested destination and writes `broadcast.completed`, `broadcast.partial` or `broadcast.failed` to the audit log; the route/service paths also write `broadcast.queued`, `broadcast.cancel_requested`, `broadcast.cancelled`, `broadcast.test_sent` and `broadcast.test_failed`. A broadcast is `SENT` only when all requested destinations succeeded, `PARTIAL` when at least one succeeded and one failed, and `FAILED` when none succeeded. A selected destination that resolves no eligible recipients is not a success — `SENT` requires at least one accepted message in every selected destination — and the run's `lastError` records that no verified, subscribed address or phone matched the audience. For the SMS destination, “succeeded” means provider acceptance, not guaranteed handset delivery.

#### Public email and SMS unsubscribe (`/api/v1/email`)

| Method | Path | Input | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/email/unsubscribe` | `{ token, scope? }` | Public, rate-limited (20/minute) opt-out. `scope` defaults to `"broadcast"`: the email token is an HMAC of the user id; a valid token sets `User.emailBroadcastOptOutAt` and writes `email.broadcast_unsubscribed`. With `scope: "sms"` the **separate** SMS-scoped token sets `User.smsBroadcastOptOutAt` and writes `sms.broadcast_unsubscribed`; the email and SMS decisions cannot be substituted for one another. With `scope: "lifecycle"` the separate lifecycle-scoped token sets `NotificationPreference.lifecycleMutedAt` and writes `email.lifecycle_unsubscribed`. Idempotent, returns `{ unsubscribed: true, scope }`; `400 INVALID_TOKEN` for a missing, tampered or wrong-scope token and `404 NOT_FOUND` for a deleted account. Account messages (sign-in codes, receipts, verification texts and security notices) are unaffected in every scope |

Staff queue and moderation routers (`kyc`, `tms`, `topups`, `finance`, `featured`, `bot`, `staff/reports`) enforce granular `requirePermission(...)` guards aligned with the RBAC matrix.

Validation responses use `{ "error": "VALIDATION_ERROR", "details": ... }`. Domain errors use a stable `error` code and may include a human-readable `message`.

### POST /api/v1/jobs/:jobId/proposals/upload
- **Auth:** Freelancer (Tier 1 KYC required)
- **Description:** Uploads a document attachment (PDF, image, doc) for a proposal.
- **Body:** `multipart/form-data` with a `file` field. The file name is sanitised and kept
  as the last segment of the storage key, so the listing can show "cv.pdf" instead of a
  uuid. Only PDF, DOC, DOCX, JPG, PNG and WEBP are accepted — the stored content type is
  derived from the extension, never from the request header.
- **Returns:** `{ "path": string, "fileName": string, "contentType": string, "sizeBytes": number }`
- **Errors:** `400 VALIDATION_ERROR` for a missing file or a file type that is not
  allowed; `404 JOB_NOT_FOUND` when the brief is not open.

### GET /api/v1/jobs/proposals/:proposalId/attachments/:attachmentIndex
- **Auth:** The freelancer who sent the proposal, or the client who posted the job.
  Anybody else gets `403 FORBIDDEN`; an anonymous request gets `401`.
- **Description:** Streams one attachment of a proposal. The bucket is private, so the
  bytes are streamed through the API with the real content type and the original file
  name in `Content-Disposition` — the storage key is never handed out raw.
- **Returns:** the file bytes (`200`). `404 NOT_FOUND` when the proposal or the
  attachment index does not exist.

## Chat & Messaging

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/chat/conversations` | Authenticated | List all active direct and support conversations for the user |
| `GET` | `/api/v1/chat/conversations/:id/messages` | Authenticated participant / staff | Retrieve chronological message history |
| `POST` | `/api/v1/chat/conversations/:id/messages` | Authenticated participant / staff | Send text message with optional `attachmentUrl` |
| `POST` | `/api/v1/chat/upload` | Authenticated | Upload file attachment (`multipart/form-data`, 15MB limit) |
| `GET` | `/api/v1/chat/attachments/:key(*)` | Authenticated participant / staff | Stream an uploaded chat attachment with MIME headers. The key must be a canonical chat key (`chat-attachments/<2 hex>/<uuid>-<safe name>`); anything else, including traversal spellings, answers `404` before storage is touched |
| `POST` | `/api/v1/chat/direct` | Authenticated | Start or retrieve a 1-on-1 direct negotiation conversation by `recipientId` (user id only; no email/phone/UCID enumeration) |
| `POST` | `/api/v1/chat/support` | Authenticated | Open a support ticket and notify the support desk |
| `POST` | `/api/v1/chat/conversations/:id/read` | Authenticated participant | Mark conversation messages as read |
| `POST` | `/api/v1/chat/conversations/:id/assistant/suggest-replies` | Authenticated participant | Generate AI YekisBot quick reply suggestions |
| `POST` | `/api/v1/chat/conversations/:id/assistant/summarize` | Authenticated participant | Summarize contract negotiation topics and milestones |
| `POST` | `/api/v1/chat/conversations/:id/assistant/extract-deal` | Authenticated participant | Extract milestone deliverables, price, and deadline |

### POST /api/v1/chat/upload
- **Auth:** Authenticated (`Bearer <token>`)
- **Body:** `multipart/form-data` with `file` field (max 15MB)
- **Response:**
  ```json
  {
    "url": "/api/v1/chat/attachments/chat-attachments/user-uuid/filename.png",
    "key": "chat-attachments/user-uuid/filename.png",
    "fileName": "filename.png",
    "fileSize": 1048576,
    "mimeType": "image/png"
  }
  ```

### GET /api/v1/chat/attachments/:key(*)
- **Description:** Streams attachment files stored in MinIO object storage (or local disk fallback). Sets `Content-Type`, `Content-Length`, and caching headers.

## Real-Time WebSocket API (`/api/v1/ws`)

Connect to: `ws://127.0.0.1:4000/api/v1/ws?token=<access-token>`

### Authentication & Connection
- **URL Parameter:** `token` â€” JWT access token.
- Unauthenticated connections are closed with code `4001` or `4003`.
- Authenticated sockets are automatically subscribed to `user:<userId>` and (if staff) `staff:alerts`.

### Client Actions (JSON Messages)
```json
{ "action": "subscribe", "channel": "conversation:<conversationId>" }
{ "action": "unsubscribe", "channel": "conversation:<conversationId>" }
{ "action": "typing", "conversationId": "<conversationId>", "isTyping": true }
{ "action": "read", "conversationId": "<conversationId>" }
```

**Channel authorization.** Every client-supplied channel is authorized against
the database before it takes effect. `subscribe` accepts the
`conversation:<id>` family, and only when the socket's user participates in that
conversation (staff may watch any conversation with an assigned agent). The
public `jobs` channel is the one deliberate exception: it carries only a job that
was just published, which is public data, and never a participant's message.
`typing` and `read` are re-checked the same way, so an arbitrary conversation id
cannot be used to observe another user's messages or typing activity. Successful
checks are memoized per socket for its lifetime. Private channels
(`user:<id>`, `staff:alerts`) are attached server-side at handshake and can never
be requested by a client. Unauthorized attempts are logged and ignored; a
database error during the check fails closed.

### Server Events
- `connected`: Handshake confirmation with userId.
- `chat:message`: Broadcasts new message payload to `conversation:<conversationId>`.
- `chat:typing`: Broadcasts counterpart typing state `{ userId, conversationId, isTyping }`.
- `chat:read`: Broadcasts read receipt `{ userId, conversationId, readAt }`.
- `chat:new_message`: Pushed to recipient's private user channel `user:<userId>` for live unread counter badges.
- `profile:updated`: `{ userId, displayName, fullName, avatarUrl, role }` fanned out to members who share a conversation with the editor, so an avatar or name change appears in an open chat without a reload.
- `jobs:new`: `{ job }` on the public `jobs` channel when a brief is published. The payload includes `clientId` so a worker can suppress their own-brief chime.
- `jobs:updated`: `{ job }` on the public `jobs` channel when the posting client edits an `OPEN` brief, so open boards and bid screens refresh without a reload.

## Administration & Support Routing (`/api/v1/admin` & `/api/v1/chat/admin`)

All administrative surfaces are protected by router-level `requireAuth` and granular `requirePermission(...)` or `requireStaffRole(...)`.

### Admin Endpoints (`/api/v1/admin/*`)
- **Authentication:** `Bearer <JWT>` required for all routes via `adminRouter.use(requireAuth)`.
- **Permissions:** Validated on every call via database-backed `requirePermission(key)` checks against the role matrix (`SUPER_ADMIN`, `ADMIN`, `OPERATIONS_ADMIN`, `FINANCE_ADMIN`, `DISPUTE_MEDIATOR`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER`, `SUPPORT`).
- **Overview & reporting**
  - `GET /api/v1/admin/dashboard/summary` — `dashboard.view`. Operations metrics (`totalUsers`, `activeContracts`, `fundsInEscrowMinor`, `pendingPayouts`, `openDisputes`, `pendingIdentity`, `openSupportTickets`, `pendingPayments`, `pendingTopUps`), live GL 4000 `collectedFeesMinor`, `feeConfiguration`, `reconciliationSummary` (gated by `reconciliation.view`), `ledgerIntegrity` (`debitsMinor`, `creditsMinor`, `discrepancyMinor`, `isBalanced`, gated by `ledger.view || monitoring.view`; `null` when restricted), and 12 most recent `recentActivity` audit events.
  - `GET /api/v1/admin/monitoring/health` — `monitoring.view`. Checks for `database`, `redis`, `objectStore`, `telebirrConfigured`, `cbeConfigured`, `mpesaConfigured` plus ledger debit/credit balance and `checkedAt`.
  - `GET /api/v1/admin/reports/summary` — `reports.view`. Financial totals (provider-funded `transactionVolumeMinor`, `approvedWalletTopUpsMinor` for approved client wallet deposits — reported separately because wallet-funded escrow has no `PaymentTransaction` row, released, refunded, payouts, live GL `4000` `platformFeesMinor`, live GL `4010` `disbursementFeesMinor`, live GL `2050` `withholdingMinor`, failure counts), `feeConfiguration`, `reconciliationSummary`, marketplace totals (clients, freelancers, contracts by status, open disputes, open risk flags), and real DB-derived `series` (`months`, `rails` with `CHAPA` rolled into `legacy`, `categories`).
  - `GET /api/v1/admin/audit-logs` — `audit.view`. Paginated `{ items, total, page, limit }`. Query: `page`, `limit`, `eventType`, `entityType`, `entityId`, `userId`, `q` (searches `eventType`, `entityType`, `entityId`, `action`, `actorRole`, `userId` and `ipAddress`), `from`, `to` (ISO dates).
- **Identity & access**
  - `GET /api/v1/admin/permissions/matrix` — `dashboard.view`. `{ permissions: string[], roles: Record<role, string[]> }`. This is the source of truth for client-side nav gating.
  - `GET /api/v1/admin/staff` — `admins.manage`. `{ items, total, page, limit }`.
  - `POST /api/v1/admin/staff/:userId/role` — `admins.manage`. Body `{ staffRole: <role> | null }`; `null` demotes to a regular user. Returns `{ id, email, staffRole }`. `409` on self-edit or demoting the last super admin.
  - `POST /api/v1/admin/staff/:userId/status` — `admins.manage`. Changes a staff account's active/suspended status; the last active administrator cannot be suspended.
- **Users & contracts**
  - `GET /api/v1/admin/users` — `users.view`. Query `page`, `limit`, `role`, `q` (≥2 chars, matches email, phone, UCID, `displayName`, `firstName`, `lastName`, or `kyc.fullName`). `{ items, total, page, pageSize }` with `firstName`, `lastName`, and resolved `displayName`.
  - `GET /api/v1/admin/users/search` — `users.view`. Same name resolution and `firstName`/`lastName` search criteria, with a different envelope (`limit` not `pageSize`) and no `ucid` in the select.
  - `GET /api/v1/admin/users/:userId` — `users.view`. User (`ucid`, `firstName`, `lastName`, resolved `displayName`, `role`, `staffRole`, `isSuspended`, `cachedKycTier`, `cachedKycStatus`) + `kyc` + wallet balance + activity counters + recent audits/conversations.
  - `POST /api/v1/admin/users/:id/suspend` / `/unsuspend` — `users.suspend`.
  - `POST /api/v1/admin/users/:id/force-kyc-rereview` — `kyc.review`, plus a five-minute fresh-auth check. The route commits `periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit in one transaction before it attempts the member notice. If that audit fails, the marker rolls back and no email is attempted. It then attempts a transactional KYC re-check email only when `emailVerifiedAt` is non-null and the address is non-empty and non-erased; broadcast opt-out does not suppress this account notice. The response includes `email: { attempted, delivered, error, reasonCode }`, where `reasonCode` is one of `TRANSPORT_ACCEPTED`, `TRANSPORT_FAILED`, `TRANSPORT_ERROR`, `RECIPIENT_READ_FAILED`, `RECIPIENT_NOT_FOUND`, `EMAIL_MISSING`, `EMAIL_ERASED` or `EMAIL_NOT_VERIFIED`. The outcome is audited as `KYC_FORCED_REREVIEW_EMAIL_SENT`, `KYC_FORCED_REREVIEW_EMAIL_FAILED` or `KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED`; the last stores `error: null`, the stable `reasonCode` and an explanatory `reason`. Outcome audits are best-effort after the committed request transaction, so an audit outage only logs. Transport failure is reported but does not undo the administrative action. `email.delivered: true` is the mail service's success flag, not an inbox receipt: with SMTP/Brevo configured it means the transport accepted the request, while the development-only no-transport fallback is a mock success that explicitly did not send mail.
  - `POST /api/v1/admin/users/:userId/message` — `users.message`, plus a five-minute fresh-strong-auth check. Strict body `{ subject?: string, message: string }`; the subject is at most 120 characters and the trimmed message is 1–4000 characters. Returns `202` after the normal notification queue accepts one `admin-message` job. The worker persists the in-app notice and then attempts configured email, Telegram and Web Push delivery independently (no SMS leg); a job that runs after the account was closed is dropped. `ADMIN_MESSAGE_REQUESTED` is recorded before queueing and `ADMIN_MESSAGE_SENT` after acceptance; actor, target, subject, length and a keyed SHA-256 HMAC fingerprint are audited, but the message body is not.
  - `DELETE /api/v1/admin/users/:userId` — `users.delete`, plus a five-minute fresh-strong-auth check. Strict body `{ reason: string }`; the trimmed reason is 20–1000 characters. Staff targets are forbidden. Returns `200` with `{ id, accountClosed, performedAt, retained }` after compliant closure/pseudonymisation, or `409 ERASURE_BLOCKED` with structured blockers, `409 ERASURE_STORAGE_FAILED` when an uploaded copy could not be deleted, or `409 ERASURE_STATE_CHANGED` when the account or the administrator changed during the operation. The action and its reason are attributed in the audit trail (`ADMIN_USER_DELETION_REQUESTED` / `_BLOCKED` / `_FAILED` / `_DELETED` plus `PRIVACY_DATA_ERASED`); the reason is visible in user detail only to a caller with `audit.view`. See the full contract above.
  - `GET /api/v1/admin/contracts`, `GET /api/v1/admin/contracts/:contractId` — `contracts.view`. Detail adds milestones, party KYC fields (`cachedKycTier`, `cachedKycStatus`), `feeConfiguration`, payments, disputes, review and per-contract audit entries.
- **Finance**
  - `GET /api/v1/admin/payments` — `payments.view`. Query `page`, `limit`, `status`, `provider`, `q` (matches TX ID, client/freelancer email/displayName, milestone title, contract ID, job title).
  - `GET /api/v1/admin/escrows` — `escrow.view`. Query `escrowState` (a real `EscrowState` value), `q` (matches milestone/contract ID, title, job title, client/freelancer email or displayName). Also returns `escrowHeldMinor` and `paymentTransactions` ordered by `createdAt desc`.
  - `GET /api/v1/admin/payouts` — `payouts.view`. Includes `user.cachedKycTier` / `cachedKycStatus` and `pendingPayouts`.
  - `POST /api/v1/admin/payouts/:payoutId/settle` — `payouts.settle`. Body `{ decision: "CONFIRMED" | "FAILED", providerPayoutId?, failureReason? }`. Returns the updated payout row.
  - `GET /api/v1/admin/ledger`, `GET /api/v1/admin/ledger/journals` — `ledger.view`. Summary carries `accounts[]` and an `integrity` block; journals carry `entries[]` (account legs), `idempotencyKey`, and `totalDebitsMinor`/`totalCreditsMinor`.
  - `GET /api/v1/admin/reconciliation` — `reconciliation.view`. Query `page`, `limit`, `provider`, `recStatus`, `q` (matches `providerTransactionId`). Uses shared `classifyPaymentTransaction()` and `getReconciliationSummary()` to emit `reconciliationStatus`, `anomalyReasons`, and `differenceMinor` per transaction (counting each anomalous transaction once across `PENDING_OVERDUE` >`PENDING_PAYMENT_STALE_HOURS`, `AMOUNT_VARIANCE`, `PAID_NOT_HELD`, and `FAILED_PAYMENT`), filtering `recStatus` prior to pagination so `total` reflects matching rows.

### Other staff surfaces (not under `/admin`)
Staff module routers enforce matching granular `requirePermission(...)` guards so roles like `COMPLIANCE_ADMIN` and `FINANCE_ADMIN` match the matrix directly (`chat/admin` retains `requireStaffRole` covering all support-capable staff roles):

- **KYC** (`/api/v1/kyc`, permission `kyc.review`): `GET /review-queue` (envelope uses `limit`; **omitting `status` returns every status** — it does not default to `UNDER_REVIEW`), `POST /:targetUserId/review` with `{ decision: "VERIFIED" | "REJECTED", rejectionReason? }` — there is **no** "clearer photo" decision, `GET /documents/:documentId/url`, `GET /:targetUserId/history`.
- **KYC status semantics**: `PENDING` = registered, never uploaded a document (nothing to review, so excluded from the `pendingIdentity` KPI); `UNDER_REVIEW` = document submitted, a human must decide (the only actionable status); `VERIFIED`/`REJECTED` = decided.
- **Transaction monitoring** (`/api/v1/tms`, permission `tms.review`): `GET /queue`, `POST /:flagId/file-str`, `POST /:flagId/dismiss`, `GET /activity`, `POST /users/:userId/lift-hold`.
- **Disputes** (`/api/v1/disputes`): `GET /staff/queue`, `POST /:disputeId/resolve` with `{ outcome, recommendation, freelancerShareMinor? }`, plus `/claim`, `/arbitration-award`, `/escalate`, `/evidence`.
- **Profile reports** (`/api/v1/staff/reports`, permission `profiles.moderate`): `GET /` defaults to open reports (`PENDING`, `UNDER_REVIEW`) and accepts `status` (`OPEN`, `ALL`, or an exact `ReportStatus`), `reason` (`ReportReason` or `ALL`), comma-separated `severity` (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, mapped onto the reason enum), `search` (minimum 2 characters across reported/reporter display name, email, UCID and report details), `repeat=true` (reported users with more than one profile report), `escrow=true` (reported users with a non-zero active escrow milestone), and `reportId` (returns that one report regardless of other filters). Each returned report carries joined subject/reporter KYC, derived `severity` (`FAKE_IDENTITY` critical, `OFF_PLATFORM_CONTACT` high, `OFFENSIVE_CONTENT` medium, `MISLEADING_SKILLS`/`SPAM`/`OTHER` low), `priorReportsCount`, `priorWarningsCount`, `activeContractsCount`, `escrowExposureMinor`, `checks`, and resolved `history` (`{ d, by, at, reason }`) in `{ data, pagination, stats }`. `stats` is queue-wide over open reports, independent of the active filters: `awaitingModeration`, `criticalHigh` and `repeatOffenders` are `{ count, change }`, `escrowAtRisk` is `{ amountMinor, changeMinor }` (each account counted once across its active milestones in `ESCROW_HELD`, `SUBMITTED_FOR_REVIEW`, `WORK_IN_PROGRESS`, `DISPUTED`), each `change` is the current 7-day window minus the prior 7-day window, and `computedAt` records the calculation time. `GET /:reportId/studio` previews only the member's published Profile Studio snapshot and flags masked off-platform contact or external-media issues; resolve with `PATCH /:reportId` and `{ status, staffNotes }` (`RESOLVED_NO_ACTION` clears any Profile Studio moderation hold and logs `PROFILE_STUDIO_RESTORED`, `RESOLVED_PROFILE_HIDDEN` hides the public Profile Studio design and logs `PROFILE_STUDIO_HIDDEN`, and `RESOLVED_PROFILE_BANNED` atomically suspends non-staff subjects, increments `sessionVersion`, logs `USER_SUSPENDED` + `RESOLVE_REPORT`, and returns `{ accountSuspended: true }`). *There is no `/api/v1/admin/profile-reports` route.*
- **Wallet top-ups** (`/api/v1/wallet/topups/queue`, permission `topups.review`): `GET /queue` accepts `status` (`PENDING`, `APPROVED`, `REJECTED`, or `ALL`); `approve`, `reject` (`{ rejectionReason }`), `flag` (`{ reason }`) are three separate routes; `GET /:topUpId/receipt-url` returns a 300s signed URL.
- **Featured talent** (`/api/v1/featured`, permission `featured.manage` on `/staff/pin` & `/staff/refresh`): `POST /staff/pin` accepts `{ userId /* User.id or ucid */, category /* SkillCategory enum */, notes? <= 500 }` (returning `404 USER_NOT_FOUND` on unknown users); `POST /staff/refresh` recomputes the carousel. *There is no `/api/v1/profiles/featured/refresh` route.*

### Support Queue (`/api/v1/chat/admin/conversations`)
- **Access:** `requireStaffRole("COMPLIANCE_OFFICER", "ADMIN", "SUPPORT", "SUPER_ADMIN", "OPERATIONS_ADMIN", "COMPLIANCE_ADMIN")`.
- **Visibility & Isolation:** Returns `Conversation.type === "SUPPORT"` tickets only (`DIRECT` 1-on-1 member conversations are excluded from `/admin/conversations`, `openSupportTickets`, `sla/summary`, `getUserSummary`, `broadcastToStaff`, staff message/WebSocket access returns `403`, and staff claim/assign/status mutations refuse `DIRECT` threads). Full staff (`ADMIN`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `SUPPORT`) can view all open support tickets or filter by `staffId`.
- **Guest Inquiries (`POST /api/v1/chat/guest`):** Public entry point. Creates a guest account, assigns the ticket across active staff roles, adds assigned staff to participants, and triggers real-time fan-out notifications to staff via `notifyStaffOfEvent("SUPPORT_REQUEST_CREATED", ...)`.
- **Staff-initiated member messages (`GET /api/v1/chat/admin/users/:userId/thread`, `POST /api/v1/chat/admin/conversations/message-user`):** support tickets normally begin with the member, but a compliance, dispute or KYC decision sometimes depends on the member confirming a detail first. The thread read returns the newest `SUPPORT` conversation and its visible messages even when it is closed; the send either continues that thread (reopening it and keeping an existing assignee, or assigning it when nobody owns it) or creates one with the member as creator. Both routes require the same `requireStaffRole(...)` set as the rest of `/chat/admin`, refuse a guest-contact identity, and record `STAFF_SUPPORT_MESSAGE_SENT` / `STAFF_SUPPORT_CONVERSATION_STARTED` with the member and originating `flagId` in the audit metadata. They cannot reach a `DIRECT` thread: the lookup is scoped to `type: "SUPPORT"`.



---

*Last updated: 2026-11-07 — sections below were added to bring API.md current with the codebase.*

## Authentication (Full Route List)

The following routes are in `auth.routes.ts` and all mount under `/api/v1/auth`:

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Register with age gate, role, password (minimum **10 characters**), and consents. `phone` is **optional** — an account created from an address alone gets the reserved `+2510…` placeholder number the federated sign-ins use. Returns `202` for new accounts **and** for an address or number that is already registered (deliberately indistinguishable, so signup cannot enumerate accounts), `403 AGE_RESTRICTED`, `400 VALIDATION_ERROR` |
| `POST` | `/api/v1/auth/email/code` | Public | Issue a 6-digit email OTP for the onboarding step. The code is proven **before** the account exists, so the route is unauthenticated. Returns the same challenge whether or not the address already has an account (refusing it would reveal which addresses are registered), `429` when throttled, `503` when mail cannot be delivered. **The code itself is never in the response** — only on a developer machine or in the test suite (`NODE_ENV=development` / `test`); on a reachable host the response carries only `sent`, `expiresAt` and `retryAfterSec` |
| `POST` | `/api/v1/auth/email/verify` | Public | Check a 6-digit email OTP. `400 INVALID_CODE` for both "no such code" and "wrong code", `410 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS` |
| `POST` | `/api/v1/auth/phone/code` | Public (optional Auth) | Issue a 6-digit SMS OTP (`optionalAuth` associates signed-in users). Same shape as the email route; used for the payout number and for withdrawal approval. **The code itself is never in the response** outside a developer machine or the test suite; on a reachable host the response carries only `sent`, `expiresAt`, `retryAfterSec` and the `channel` it was delivered through |
| `POST` | `/api/v1/auth/phone/verify` | Public (optional Auth) | Check a 6-digit SMS OTP. Returns `{ verified, accountUpdated }`; `accountUpdated` is `true` only when the conditional `User.updateMany` matched, i.e. the session's account actually records this number. A code issued inside a session that arrives without one answers `401 REAUTH_REQUIRED`; a code for a different number than the account holds answers `409 PHONE_MISMATCH`. Neither returns `verified:true` |
| `POST` | `/api/v1/auth/phone/change/start` | Auth | Start a phone-number change for the signed-in account: validates a real Ethiopian mobile (`+251[79]XXXXXXXX`), refuses a number another account already holds (`409 PHONE_IN_USE`), sends the code to the **new** number and returns `{sent, expiresAt, retryAfterSec, channel}`. Federated sign-ups whose `phone` is still the reserved `+2510…` placeholder use this route to attach a real number |
| `POST` | `/api/v1/auth/phone/change/confirm` | Auth | Check the code against the new number, re-check that no other account claimed it meanwhile, move `User.phone` and stamp `phoneVerifiedAt`. Returns `{verified, phone}`. Until this succeeds the number is **not** verified, and the payout gate (`PHONE_NOT_VERIFIED`) stays shut |
| `GET` | `/api/v1/auth/verification/channels` | Public (optional Auth) | Capability discovery: which verification channels can actually deliver on this host (`email.available`, `phone.available`). The booleans are derived from the **configuration** — the mail transport, an SMS transport, the caller's own Telegram chat link — and never from the environment name. The Telegram fallback counts only for a caller whose account has a linked chat, because the bot cannot reach anyone else; a configured bot token alone used to make every production host advertise a phone channel it could not deliver on. `phone.label` names the provider that would carry the code, and `phone` also reports `smsConfigured`, `telegramReachable` and `devDelivery` so the UI can say why it is unavailable |
| `POST` | `/api/v1/auth/login` | Public | Return access/refresh JWTs and user. The identifier may be an **address or a number**: `identifier`, `email` and `phone` are all accepted, and a number is normalised to `+251…` first, so `0911223344`, `251911223344` and `+251911223344` reach the same account. Rate-limited per IP to 10 **failed** attempts per 15 minutes (`429 TOO_MANY_LOGIN_ATTEMPTS`); a successful sign-in does not spend the budget. A missing account and a wrong password do the **same Argon2 work**, so latency does not reveal whether an address is registered |
| `POST` | `/api/v1/auth/refresh` | Public (valid refresh token) | Exchange refresh token for new access+refresh pair. Suspended accounts refused. |
| `POST` | `/api/v1/auth/reauth` | Authenticated | Re-verify current account password (`{ password }`) to mint fresh `auth_time`/`amr` tokens for `requireFreshAuth` routes without clearing session state (`401 INVALID_CREDENTIALS`, `403 STEP_UP_REQUIRED` for passwordless accounts). Shares the login limiter: only failed attempts count toward the 10-per-15-minute per-IP budget |
| `POST` | `/api/v1/auth/logout` | Authenticated | Invalidates the current session |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns current user profile |
| `GET` | `/api/v1/auth/identities` | Authenticated | What this account can sign in with — `email`, `emailVerified`, `emailUsable`, `passwordSet`, `google`, `apple`, `facebook`, `telegram`, `phoneVerified`. `emailUsable` is `false` for the internal `@yekis.local` placeholder a federated sign-up carries, so the settings UI offers "add an address" instead of "verify this one". **Booleans only**: the provider ids are never sent to the browser, because they are the handle a member is impersonated by at the provider |
| `POST` | `/api/v1/auth/role` | Authenticated + fresh strong session (≤180s) | Change the account type of the signed-in member (`CLIENT` \| `FREELANCER` \| `BOTH`). The same row is used — only `User.role` changes — and **no historic record is moved**: contracts, proposals and jobs keep the type the member held when they were created. Returns the new role, the previous role, and a **fresh access/refresh pair**, because the role travels inside the token: the caller must adopt the new tokens or the next request would still carry the old role. `401 REAUTH_REQUIRED` when the credential is too old, `403 STEP_UP_REQUIRED` when it is recent but weak (Telegram/OAuth only), `403 ACCOUNT_SUSPENDED`, `400 VALIDATION_ERROR` for a role the platform does not have. Switching to the type already held is a no-op and writes **no** audit row |
| `POST` | `/api/v1/auth/email/verification/start` | Authenticated | Send a 6-digit code to the address **already on the account**, so the member can prove control of it from **Settings → Linked Accounts**. The address is read from the signed-in account and never from the request body, so the browser cannot ask for a code to somebody else's inbox. `409 EMAIL_ALREADY_VERIFIED` when the address is already proven, `409 EMAIL_NOT_USABLE` when the account carries a placeholder address (a federated or Mini App sign-up). `429` when throttled, `503` when mail cannot be delivered. **The code itself is never in the response** outside a developer machine or the test suite |
| `POST` | `/api/v1/auth/email/verification/check` | Authenticated | Redeem the code issued by the route above and stamp `User.emailVerified` / `User.emailVerifiedAt`, with an `ACCOUNT_EMAIL_VERIFIED` audit row. The code must have been issued **for this account's own address**. `400 INVALID_CODE` for both "no such code" and "wrong code", `410 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS` |
| `POST` | `/api/v1/auth/email/address/start` | Authenticated + recent session (≤300s) | Send a 6-digit code to a **new** address the member is claiming. This is the only path for an account whose stored address is the internal `@yekis.local` placeholder: the verification pair above needs a deliverable stored address. `409 EMAIL_NOT_USABLE` for a malformed/reserved address, `429` when throttled, `503` when mail cannot be delivered. The code is bound to the signed-in account |
| `POST` | `/api/v1/auth/email/address/check` | Authenticated + recent session (≤300s) | Redeem the code and write `User.email` + `emailVerified`/`emailVerifiedAt`, with an `ACCOUNT_EMAIL_CHANGED` audit row and a security notice to the old address. `400 INVALID_CODE`, `409 EMAIL_IN_USE` when another account already owns the address (the caller has proven the mailbox, so this is not an enumeration oracle; accounts are never auto-merged), `410 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS` |
| `POST` | `/api/v1/auth/password/set` | Authenticated + recent session (≤300s) | Give a passwordless Telegram/OAuth account its **first** password. `requireRecentAuth`, not `requireFreshAuth`: demanding a strong factor would be the deadlock this closes. Stamps `passwordSetAt`, bumps `sessionVersion`, and returns a fresh pair carrying `amr: ["pwd"]` so the member can immediately pass step-up gates. `409 PASSWORD_ALREADY_SET` when a password exists — that path must use `/change-password` with the current password |
| `POST` | `/api/v1/auth/telegram/link/start` | Authenticated + recent session (≤300s) | Start the **bot handshake** that connects a Telegram chat to the signed-in account. Mints a one-time session id (5-minute TTL, held in Redis) and returns the deep link `https://t.me/<bot>?start=lk_<sid>` that the dashboard opens. `401 REAUTH_REQUIRED` when the session is older than five minutes — binding a durable login to a stolen long-lived session is the attack this closes — but a strong factor is not required, because a passwordless account has none. `503 TELEGRAM_NOT_CONFIGURED` when the host has no bot token or username |
| `GET` | `/api/v1/auth/telegram/link/:sid/status` | Authenticated | Poll the handshake: `pending` → `linked` → `expired` \| `conflict`. `conflict` means the bot refused because that Telegram identity already belongs to another Yekis account **with activity on it** — the dashboard reports it instead of waiting for the poll to time out. **Only the member who started the link may read it**; anybody else is answered `expired`, so the endpoint cannot be used to fish for another member's session id |
| `POST` | `/api/v1/auth/telegram` | Public | Verify Telegram Mini App `initData` and authenticate/upsert. `503 TELEGRAM_NOT_CONFIGURED` when the host has no bot token — the signature cannot be checked without it |
| `POST` | `/api/v1/auth/telegram/miniapp` | Public | Alias for Mini App login. `initData` must be fresh within `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` (default 900s; registration uses 600s) |
| `POST` | `/api/v1/auth/telegram/miniapp/register` | Public | Register a new account via Telegram Mini App |
| `POST` | `/api/v1/auth/telegram/widget` | Public | Verify Telegram Login Widget payload (browser-based) |
| `POST` | `/api/v1/auth/telegram/link` | Authenticated + fresh session | Link a Telegram account to an existing session |
| `DELETE` | `/api/v1/auth/telegram/link` | Authenticated + fresh session | Unlink Telegram from account |
| `POST` | `/api/v1/auth/telegram/code` | Public | Request a login code (Telegram QR/web-login) |
| `POST` | `/api/v1/auth/telegram/web-login/start` | Public | Start a Telegram web-login polling session |
| `GET` | `/api/v1/auth/telegram/web-login/:sid/status` | Public | Poll for session completion |
| `POST` | `/api/v1/auth/telegram/web-login/redeem` | Public | Redeem a completed Telegram web-login session for JWTs |
| `GET` | `/api/v1/auth/oauth/providers` | Public | Returns available OAuth provider list |
| `POST` | `/api/v1/auth/oauth/google` | Public | Google OAuth sign-in / register. The account is found by the **provider id first** — that is the credential — and only then by the address. A Google sign-in whose provider id is bound to an account signs in; if the address matches an existing password account whose email is **verified** (`emailVerified: true`) **and the provider verified the address too** (`emailVerified: true` from Google's signed `email_verified` claim), it auto-links `googleId` and signs in; otherwise it is refused with `409 ACCOUNT_LINK_REQUIRED`. A provider-asserted but unverified address is never used as a merge key for any provider |
| `POST` | `/api/v1/auth/oauth/google/link` | Authenticated + fresh session | Bind a Google credential to the account that is already signed in. The credential is verified against Google's JWKS, the address must be the account's own address, and a credential that already belongs to another account is refused. `401 OAUTH_VERIFICATION_FAILED`, `409 EMAIL_MISMATCH`, `409 PROVIDER_LINK_CONFLICT`, `403 STEP_UP_REQUIRED` when the session is not strong |
| `DELETE` | `/api/v1/auth/oauth/google/link` | Authenticated + fresh session | Remove the Google credential. `409 LAST_CREDENTIAL` when Google is the last way into the account (no password, no verified address) |
| `POST` | `/api/v1/auth/oauth/apple` | Public | Apple OAuth sign-in / register |
| `POST` | `/api/v1/auth/oauth/facebook` | Public | Facebook OAuth sign-in / register |
| `POST` | `/api/v1/auth/reset-password-request` | Public | Send password reset email |
| `POST` | `/api/v1/auth/reset-password` | Public (valid reset token) | Set new password |
| `POST` | `/api/v1/auth/change-password` | Authenticated | Change account password with current verification and optional session revocation. The new password must be at least **10 characters** — the same rule as registration, password reset and the first-password route |
| `POST` | `/api/v1/auth/revoke-sessions` | Authenticated | Invalidate all remote sessions across all devices and refresh local session tokens |

## KYC (Full Route List)

Additional routes not in the original table:

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/kyc/documents/:documentId/url` | Staff (`kyc.review`) | Get a temporary signed URL for an identity document, or pass `?stream=1` to stream raw bytes with the stored `Content-Type` directly for inline/lightbox review (`EvidenceViewer` and `KycQueue`) |
| `GET` | `/api/v1/kyc/:userId/history` | Staff (`kyc.review`) | KYC decision history for a user |

## Finance (Staff Only)

All finance routes require `requireAuth` + granular `requirePermission(...)` (`reconciliation.view`, `ledger.view`, `reports.view`).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/finance/reconciliation` | Platform-wide finance reconciliation. Optional `periodMonth` query param (`YYYY-MM`) |
| `GET` | `/api/v1/finance/ledger/fees` | Paginated platform fee credit ledger (`page`, `limit`) |
| `GET` | `/api/v1/finance/withholding` | Paginated monthly withholding tax remittance reports (`{ items, total, page, pageSize, withholdingEnabled }`) |
| `POST` | `/api/v1/finance/withholding/:reportId/file` | Mark a withholding report as filed with the Ethiopian Revenue Authority (ERA); body: `{ eraReferenceNumber: string }` |

## Gigs — Corrected Route Access

> [!WARNING]
> `API.md` previously documented `POST /api/v1/gigs/:gigId/status` as accepting `ACTIVE`, `PAUSED`, `ARCHIVED`, and `REJECTED` for the gig owner. **This is incorrect.** The owner can only set `PAUSED` or `ARCHIVED`. Setting a gig to `ACTIVE` or `REJECTED` requires staff moderation via the separate route below.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/gigs/:gigId/status` | Owner | Owner-driven status change — allowed values: `PAUSED`, `ARCHIVED` only |
| `POST` | `/api/v1/gigs/:gigId/moderation` | Staff (`gigs.moderate` permission) | Staff-only publish (`ACTIVE`) or reject (`REJECTED`) — the only path to `ACTIVE` status |

A gig is created as `DRAFT` and enters the staff review queue; only staff can publish it.
The decision is recorded on the gig (`moderationNote` carries the reason a listing was not
approved, `moderatedAt` the moment the decision was made) and the seller is notified
(`gig-approved` / `gig-rejected`) — the seller dashboard shows the reason on the gig card.
Editing a rejected gig puts it back into the review queue (`DRAFT`) and clears the note.

## Bot Management

All bot management routes require `requireAuth` + `requirePermission("bot.manage")` unless noted. The bot webhook itself is public (authenticated by secret token header).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/telegram/webhook` | Public (secret-token header auth) | Receives Telegram updates. Authenticates the secret-token header before parsing the route-local JSON body; fails closed if `TELEGRAM_WEBHOOK_SECRET` is unset. Handled update failures are acknowledged with a safe plain-text reply rather than returned as retryable HTTP 500 responses |
| `GET` | `/api/v1/telegram/health` | Public | Always returns HTTP `200` with structured diagnostic status (`not_configured` \| `invalid_token` \| `unreachable` \| `degraded` \| `ok`), transport mode (`webhook` \| `polling` \| `null`), pending update count, last error, and remediation hint — never `500` |
| `GET` | `/api/v1/telegram/info` | Admin staff | Always returns HTTP `200` with `{ status, bot, transport, error?, hint?, timestamp }` sharing the 5-state classification — never `500` |
| `POST` | `/api/v1/telegram/set-webhook` | Admin staff + fresh session | Sets the webhook URL. Must be a public HTTPS URL pointing at this deployment's origin (`API_PUBLIC_URL`). `secretToken` from request body is refused — server-only config |
| `POST` | `/api/v1/telegram/delete-webhook` | Admin staff | Deletes the webhook registration |
| `POST` | `/api/v1/telegram/start-polling` | Admin staff | Starts polling mode (dev-only; blocked in production) |
| `POST` | `/api/v1/telegram/stop` | Admin staff | Stops the bot |

## TMS (Full Route List)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/tms/queue` | List flags with `status`, `flagType`, `search`, `overdue` and `flagId` filters; returns queue-wide KPI `stats` alongside the page |
| `POST` | `/api/v1/tms/:flagId/file-str` | Record external STR reference and notes; optional `suspendAccount` suspends the user |
| `POST` | `/api/v1/tms/:flagId/dismiss` | Dismiss false positive with notes |
| `GET` | `/api/v1/tms/activity` | Recent TMS activity feed |
| `POST` | `/api/v1/tms/users/:userId/lift-hold` | Lift a compliance hold from a user's account |

## Support Chat — PATCH Status Route

| Method | Path | Access | Purpose |
|---|---|---|---|
| `PATCH` | `/api/v1/chat/admin/conversations/:id/status` | Staff | Staff can close (`CLOSED`) or reopen (`OPEN`) a support conversation |

## OpenSearch Integration

When `OPENSEARCH_URL` is configured, the gig and job search endpoints (`GET /api/v1/gigs/search`, `GET /api/v1/jobs`) benefit from full-text OpenSearch queries across two indices:

- `yekis-gigs` — indexed on `POST /api/v1/gigs` and `PATCH /api/v1/gigs/:gigId`
- `yekis-jobs` — indexed when jobs are created/updated

The search module uses `fuzziness: "AUTO"` for typo tolerance and boosts `title^3`. **If `OPENSEARCH_URL` is unset or any OpenSearch call fails, the platform falls back to PostgreSQL silently** — search never hard-fails because the cluster is unavailable.


## Reviews (`/api/v1/reviews`)

Mounted at `/api/v1/reviews`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/reviews/contracts/:id/review` | Contract party | Submit this party's double-blind review for the contract: `{ rating: 1..5, comment?: string }`. Requires a contract with at least one `RELEASED` milestone. Each party has one review per contract (`@@unique([contractId, authorId])`), so both sides can review each other; a repeat submission is refused with `400 BAD_REQUEST` |
| `GET` | `/api/v1/reviews/users/:userId/reviews` | Public / Authenticated | List published (revealed) contract and gig reviews for a user (`userId="me"` resolves to the signed-in user when authenticated). Each item includes `authorName`, `source` (`CONTRACT` \| `GIG`), and `projectTitle`. |
| `POST` | `/api/v1/reviews/:reviewId/response` | Review target | Post a public response to a received review |
| `POST` | `/api/v1/reviews/:reviewId/dispute` | Review target | Dispute an unfair review for staff mediation |

Both reviews of a contract are revealed together — when the second party submits, or when the 14-day window closes (`queue/reviewReveal.worker.ts`). The contract list already projects that state per viewer, so a client never has to decide what it may show:

| Field on `GET /api/v1/contracts` | Meaning |
|---|---|
| `reviewEligible` | `true` when a milestone of the contract has been released — the review form is unlocked |
| `myReview` | The viewer's own review (`id`, `rating`, `comment`, `createdAt`), always visible to its author |
| `counterpartyReview` | The other party's review, **only after the reveal**; `null` while it is still blind |
| `counterpartyReviewPending` | `true` when the other party has reviewed but the blind has not lifted yet — render a waiting message, not the review |

## Reminders (`/api/v1/reminders`)

Mounted at `/api/v1/reminders`. Strictly scoped to the authenticated owner (`userId`).

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/reminders` | Authenticated | List personal calendar reminders ordered by `dueAt` |
| `POST` | `/api/v1/reminders` | Authenticated | Create a reminder (`title`, ISO UTC `dueAt`, optional `note`, optional `contractId`/`milestoneId`) |
| `PATCH` | `/api/v1/reminders/:reminderId` | Owner | Update fields or toggle `completed` (`completedAt`) |
| `DELETE` | `/api/v1/reminders/:reminderId` | Owner | Delete a personal reminder |

## Featured Talent & Saved Shortlist (`/api/v1/featured`)

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/featured` | Public | Ranked featured freelancer cards (`STAFF_PINNED` followed by `totalJobsCompleted` & rating order) |
| `GET` | `/api/v1/featured/saved` | Authenticated | Return caller's saved talent IDs (`{ talentIds }`) |
| `POST` | `/api/v1/featured/saved` | Authenticated | Save one or bulk-import talent IDs (`{ talentId }` or `{ talentIds }`) |
| `DELETE` | `/api/v1/featured/saved/:talentId` | Authenticated | Remove a freelancer from caller's shortlist |

## API Collections & Automated Route Verification

Interactive collections and an automated live HTTP verification suite covering all routes in `docs/hardening/route-baseline.json` live under `api-tests/`:

- **Bruno collection (`api-tests/bruno/`)**: Open `api-tests/bruno` in Bruno with the `Local` or `Staging` environment, or run via `bru run`.
- **Postman v2.1 & Newman (`api-tests/postman/`)**: Import `api-tests/postman/Yekis.postman_collection.json` with `Yekis.Local.postman_environment.json` or `Yekis.Staging.postman_environment.json`.
- **Automated live HTTP verification (`api-tests/verify-routes.mjs`)**: Run `pnpm api:verify:ephemeral` (local `_test` database) or `node api-tests/verify-routes.mjs --target <base-url>` to verify security headers, fail-closed auth across the current **259-route** source inventory, granular staff RBAC, step-up auth (`requireFreshAuth`), and end-to-end marketplace workflows.
- **Collection parity gate**: `pnpm api:parity` (`node scripts/check-api-collection-parity.mjs`) ensures `api-tests/route-catalog.mjs`, `api-tests/bruno/`, and `api-tests/postman/` stay in 1-to-1 sync with `docs/hardening/route-baseline.json`. Regenerate collections with `pnpm api:generate`.
