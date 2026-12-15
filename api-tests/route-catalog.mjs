/**
 * Canonical catalog of all 232 Yekis backend routes.
 *
 * This is the single source of truth used by:
 *   1. `api-tests/generate-collections.mjs` -> generates Bruno (.bru) and Postman v2.1 collections
 *   2. `api-tests/verify-routes.mjs`        -> runs live HTTP auth/RBAC & route verification
 *   3. `scripts/check-api-collection-parity.mjs` -> enforces 100% parity with docs/hardening/route-baseline.json
 */

export const FOLDERS = [
  { id: "00-Health-and-Public", name: "00 - Health & Public" },
  { id: "01-Auth-and-Verification", name: "01 - Auth & Verification" },
  { id: "02-Profiles-Portfolio-Reviews-Reminders", name: "02 - Profiles, Portfolio, Reviews & Reminders" },
  { id: "03-KYC", name: "03 - KYC" },
  { id: "04-Jobs-and-Proposals", name: "04 - Jobs & Proposals" },
  { id: "05-Contracts-and-Escrow", name: "05 - Contracts & Escrow" },
  { id: "06-Wallet-TopUps", name: "06 - Wallet Top-Ups" },
  { id: "07-Gigs-and-Gig-Orders", name: "07 - Gigs & Gig Orders" },
  { id: "08-Disputes", name: "08 - Disputes" },
  { id: "09-Chat-and-Support", name: "09 - Chat & Support" },
  { id: "10-Notifications-and-Featured", name: "10 - Notifications & Featured" },
  { id: "11-Admin-Staff-Finance-TMS-Broadcasts", name: "11 - Admin, Staff, Finance, TMS & Broadcasts" },
  { id: "12-Webhooks", name: "12 - Webhooks" },
];

/**
 * Compact route definition helper.
 * @param {string} folder
 * @param {string} method
 * @param {string} path
 * @param {string} name
 * @param {object} [opts]
 */
function r(folder, method, path, name, opts = {}) {
  return {
    folder,
    method: method.toUpperCase(),
    path,
    name,
    auth: opts.auth ?? "member", // public | optional | member | staff | webhook
    permission: opts.permission ?? null,
    freshAuthSec: opts.freshAuthSec ?? null,
    kycTier: opts.kycTier ?? null,
    tokenVar: opts.tokenVar ?? (opts.auth === "public" || opts.auth === "webhook" ? null : opts.auth === "staff" ? "adminToken" : "clientToken"),
    query: opts.query ?? null,
    pathParams: opts.pathParams ?? null,
    headers: opts.headers ?? null,
    bodyType: opts.bodyType ?? (opts.body ? "json" : opts.form ? "multipart" : "none"),
    body: opts.body ?? null,
    form: opts.form ?? null,
    expectedStatuses: opts.expectedStatuses ?? [200],
    description: opts.description ?? "",
    postScript: opts.postScript ?? null,
  };
}

export const ROUTE_CATALOG = [
  // ── 00 - Health & Public ──────────────────────────────────────────────────
  r("00-Health-and-Public", "GET", "/health", "Health Check", {
    auth: "public",
    description: "Liveness probe returning { status: 'ok' }.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/telegram/health", "Telegram Bot Health", {
    auth: "public",
    description: "Public Telegram bot diagnostic probe (non-secret status).",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/auth/oauth/providers", "OAuth Provider Availability", {
    auth: "public",
    description: "Returns configured OAuth provider booleans.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/auth/verification/channels", "Verification Channels Availability", {
    auth: "public",
    description: "Returns email and phone verification channel availability booleans.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/featured", "Public Featured Talent", {
    auth: "public",
    description: "Public featured talent showcase.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/gigs/search", "Public Gig Search", {
    auth: "public",
    query: { page: "1", pageSize: "20" },
    description: "Public search over ACTIVE gigs.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/skills", "Public Skills Taxonomy", {
    auth: "public",
    description: "Lists platform skills, optionally filtered by category.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/skills/categories", "Public Skill Categories", {
    auth: "public",
    description: "Lists launch skill categories.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/portfolio/users/:userId/portfolio", "Public User Portfolio", {
    auth: "public",
    pathParams: { userId: "{{freelancerId}}" },
    description: "Public portfolio items for a user.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/reviews/users/:userId/reviews", "Public User Reviews", {
    auth: "public",
    pathParams: { userId: "{{freelancerId}}" },
    query: { page: "1", limit: "10" },
    description: "Public paginated reviews for a user.",
  }),
  r("00-Health-and-Public", "GET", "/api/v1/users/avatars/:avatarId", "Public Avatar Image", {
    auth: "public",
    pathParams: { avatarId: "{{avatarId}}" },
    expectedStatuses: [200, 404],
    description: "Serves immutable uploaded avatar bytes or 404 for unknown IDs.",
  }),

  // ── 01 - Auth & Verification ──────────────────────────────────────────────
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/register", "Register Account", {
    auth: "public",
    body: {
      email: "{{registerEmail}}",
      phone: "{{registerPhone}}",
      password: "{{demoPassword}}",
      languagePreference: "en",
      role: "CLIENT",
      dateOfBirth: "1994-05-15",
      consents: {
        kycDataProcessing: true,
        financialDataProcessing: true,
        platformNotifications: true,
        marketingCommunications: false,
        analytics: false,
      },
    },
    expectedStatuses: [202, 409],
    description: "Registers a new CLIENT/FREELANCER/BOTH account with PDPP consents.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/login", "Login (Client)", {
    auth: "public",
    body: {
      identifier: "{{clientEmail}}",
      password: "{{demoPassword}}",
    },
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("clientToken", res.body.accessToken);
  setVar("refreshToken", res.body.refreshToken || "");
  if (res.body.user?.id) setVar("clientId", res.body.user.id);
}`,
    description: "Authenticates with email/phone/identifier and stores accessToken.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/reauth", "Re-authenticate (Step-up)", {
    auth: "member",
    body: { password: "{{demoPassword}}" },
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("clientToken", res.body.accessToken);
  if (res.body.refreshToken) setVar("refreshToken", res.body.refreshToken);
}`,
    description: "Verifies current password to refresh auth_time for step-up routes.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/refresh", "Refresh Session Tokens", {
    auth: "public",
    body: { refreshToken: "{{refreshToken}}" },
    expectedStatuses: [200, 401],
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("clientToken", res.body.accessToken);
  setVar("refreshToken", res.body.refreshToken || "");
}`,
    description: "Exchanges a valid refreshToken for a fresh access/refresh pair.",
  }),
  r("01-Auth-and-Verification", "GET", "/api/v1/auth/me", "Get Current User", {
    auth: "member",
    description: "Returns authenticated user profile, KYC status, and wallet balance.",
  }),
  r("01-Auth-and-Verification", "GET", "/api/v1/auth/identities", "Get Linked Identities", {
    auth: "member",
    description: "Returns boolean flags for linked sign-in credentials.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/role", "Switch User Role", {
    auth: "member",
    freshAuthSec: 180,
    body: { role: "BOTH" },
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("clientToken", res.body.accessToken);
  if (res.body.refreshToken) setVar("refreshToken", res.body.refreshToken);
}`,
    description: "Switches caller marketplace role (CLIENT/FREELANCER/BOTH) with step-up auth.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/change-password", "Change Password", {
    auth: "member",
    body: {
      currentPassword: "{{demoPassword}}",
      newPassword: "{{demoPassword}}",
      revokeOtherSessions: false,
    },
    expectedStatuses: [200, 400],
    description: "Changes password for signed-in user.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/revoke-sessions", "Revoke Other Sessions", {
    auth: "member",
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("clientToken", res.body.accessToken);
  if (res.body.refreshToken) setVar("refreshToken", res.body.refreshToken);
}`,
    description: "Increments sessionVersion to invalidate other active sessions.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/logout", "Logout Session", {
    auth: "member",
    description: "Bumps sessionVersion server-side to revoke the current session.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/reset-password-request", "Request Password Reset", {
    auth: "public",
    body: { email: "{{clientEmail}}" },
    description: "Non-enumerating password reset request.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/reset-password", "Complete Password Reset", {
    auth: "public",
    body: { token: "{{resetToken}}", newPassword: "{{demoPassword}}" },
    expectedStatuses: [200, 400],
    description: "Resets password using a valid reset token.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/email/code", "Request Onboarding Email OTP", {
    auth: "public",
    body: { email: "{{registerEmail}}" },
    expectedStatuses: [200, 409, 429, 503],
    description: "Issues a 6-digit onboarding email OTP.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/email/verify", "Verify Onboarding Email OTP", {
    auth: "public",
    body: { email: "{{registerEmail}}", code: "{{emailOtpCode}}" },
    expectedStatuses: [200, 400, 410],
    description: "Verifies a 6-digit onboarding email OTP.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/email/verification/start", "Start Account Email Verification", {
    auth: "member",
    expectedStatuses: [200, 409, 503],
    description: "Sends a 6-digit OTP to the signed-in user's own email.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/email/verification/check", "Check Account Email Verification", {
    auth: "member",
    body: { code: "{{emailOtpCode}}" },
    expectedStatuses: [200, 400, 410],
    description: "Verifies the OTP for the signed-in user's own email.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/phone/code", "Request Phone OTP", {
    auth: "optional",
    body: { phone: "{{registerPhone}}" },
    expectedStatuses: [200, 429, 503],
    description: "Issues a 6-digit SMS/Telegram OTP (optionalAuth).",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/phone/verify", "Verify Phone OTP", {
    auth: "optional",
    body: { phone: "{{registerPhone}}", code: "{{phoneOtpCode}}" },
    expectedStatuses: [200, 400, 410],
    description: "Verifies a 6-digit phone OTP and stamps phoneVerifiedAt if signed in.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/oauth/google", "Google OAuth Sign-in", {
    auth: "public",
    body: { idToken: "placeholder-google-id-token-min-20-chars", role: "CLIENT" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Verifies Google ID token and authenticates.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/oauth/google/link", "Link Google Account", {
    auth: "member",
    freshAuthSec: 300,
    body: { idToken: "placeholder-google-id-token-min-20-chars" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Links Google ID token to current account (step-up auth).",
  }),
  r("01-Auth-and-Verification", "DELETE", "/api/v1/auth/oauth/google/link", "Unlink Google Account", {
    auth: "member",
    freshAuthSec: 300,
    expectedStatuses: [200, 409],
    description: "Unlinks Google credential unless it is the last sign-in method.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/oauth/apple", "Apple OAuth Sign-in", {
    auth: "public",
    body: { idToken: "placeholder-apple-id-token-min-20-chars", role: "CLIENT" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Verifies Apple ID token and authenticates.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/oauth/facebook", "Facebook OAuth Sign-in", {
    auth: "public",
    body: { accessToken: "placeholder-facebook-access-token" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Verifies Facebook access token and authenticates.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram", "Telegram Legacy Auth", {
    auth: "public",
    body: { initData: "query_id=test&auth_date=1700000000&hash=invalid" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Legacy Telegram Mini App / Login Widget sign-in.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/miniapp", "Telegram Mini App Login", {
    auth: "public",
    body: { initData: "query_id=test&auth_date=1700000000&hash=invalid" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Mini App HMAC-verified login.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/miniapp/register", "Telegram Mini App Register", {
    auth: "public",
    body: { initData: "query_id=test&auth_date=1700000000&hash=invalid", role: "CLIENT" },
    expectedStatuses: [200, 401, 503],
    description: "Mini App onboarding registration.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/widget", "Telegram Widget Login", {
    auth: "public",
    body: { id: 123456, auth_date: 1700000000, hash: "invalid" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Telegram Login Widget sign-in.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/code", "Redeem Telegram Login Code", {
    auth: "public",
    body: { code: "SAMPLE00" },
    expectedStatuses: [200, 401],
    description: "Redeems one-time bot /login code.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/link/start", "Start Connect Telegram Flow", {
    auth: "member",
    expectedStatuses: [200, 503],
    postScript: `if (res.status === 200 && res.body?.sid) setVar("telegramLinkSid", res.body.sid);`,
    description: "Starts deep-link Telegram connect flow for signed-in user.",
  }),
  r("01-Auth-and-Verification", "GET", "/api/v1/auth/telegram/link/:sid/status", "Poll Connect Telegram Status", {
    auth: "member",
    pathParams: { sid: "{{telegramLinkSid}}" },
    expectedStatuses: [200, 400],
    description: "Polls Telegram account link status.",
  }),
  r("01-Auth-and-Verification", "POST", "/api/v1/auth/telegram/link", "Link Telegram via InitData/Widget", {
    auth: "member",
    freshAuthSec: 300,
    body: { initData: "query_id=test&auth_date=1700000000&hash=invalid" },
    expectedStatuses: [200, 401, 409, 503],
    description: "Directly links Telegram credential with step-up auth.",
  }),
  r("01-Auth-and-Verification", "DELETE", "/api/v1/auth/telegram/link", "Unlink Telegram Account", {
    auth: "member",
    freshAuthSec: 300,
    expectedStatuses: [200, 400],
    description: "Unlinks Telegram credential (refused if last credential).",
  }),

  // ── 02 - Profiles, Portfolio, Reviews & Reminders ─────────────────────────
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/:userId/profile", "Get User Public Profile", {
    auth: "optional",
    pathParams: { userId: "{{freelancerId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches public profile (optionalAuth personalizes visibility).",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "PATCH", "/api/v1/users/me/profile", "Update My Profile", {
    auth: "member",
    body: {
      bio: "Verified Yekis marketplace participant building digital products.",
      isAvailableForWork: true,
      profileVisibility: "PUBLIC",
      languagePreference: "en",
    },
    description: "Updates authenticated user's profile fields.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/me/profile/completeness", "Get Profile Completeness", {
    auth: "member",
    description: "Computes profile completeness percentage.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/me/profile/views", "Get Profile Views", {
    auth: "member",
    description: "Returns total and 30-day profile view counts.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/users/me/avatar", "Upload Profile Avatar", {
    auth: "member",
    bodyType: "multipart",
    form: { file: "@/path/to/avatar.png" },
    expectedStatuses: [200, 400],
    description: "Multipart image upload (field: file, max 2MB).",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/me/guide-progress", "Get Guide Progress", {
    auth: "member",
    description: "Reads Yekis Guide onboarding/tour state.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "PATCH", "/api/v1/users/me/guide-progress", "Update Guide Progress", {
    auth: "member",
    body: { completeTour: "overview" },
    description: "Updates completed/skipped tours or dismissed prompts.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "DELETE", "/api/v1/users/me/guide-progress", "Reset Guide Progress", {
    auth: "member",
    description: "Resets all onboarding and product tour progress.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/me/export", "Export My Personal Data (PDPP)", {
    auth: "member",
    description: "PDPP Art. 13 data subject access export.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/users/me/erasure/blockers", "Check Account Erasure Blockers", {
    auth: "member",
    description: "Checks active obligations blocking account erasure.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/users/me/erasure", "Execute Account Erasure (PDPP)", {
    auth: "member",
    freshAuthSec: 300,
    expectedStatuses: [200, 409],
    description: "PDPP Art. 15 erasure (step-up auth, blocked if active obligations exist).",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/users/:userId/report", "Report User Profile", {
    auth: "member",
    pathParams: { userId: "{{freelancerId}}" },
    body: { reason: "SPAM", details: "Automated route verification test report." },
    expectedStatuses: [201, 400, 404],
    description: "Files a moderation report against a user profile.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/portfolio/me", "Create Portfolio Item", {
    auth: "member",
    tokenVar: "freelancerToken",
    body: {
      title: "E-Commerce Redesign",
      description: "Full UI/UX and React implementation for an Ethiopian merchant.",
      projectUrl: "https://example.com/portfolio/ecommerce",
      displayOrder: 1,
    },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("portfolioId", res.body.id);`,
    description: "Adds a portfolio item (strict schema, max 200 title).",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "PATCH", "/api/v1/portfolio/me/:itemId", "Update Portfolio Item", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { itemId: "{{portfolioId}}" },
    body: { title: "E-Commerce Redesign v2" },
    expectedStatuses: [200, 404],
    description: "Updates an owned portfolio item.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "DELETE", "/api/v1/portfolio/me/:itemId", "Delete Portfolio Item", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { itemId: "{{portfolioId}}" },
    expectedStatuses: [200, 404],
    description: "Deletes an owned portfolio item.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/reviews/contracts/:contractId/review", "Submit Contract Review", {
    auth: "member",
    pathParams: { contractId: "{{contractId}}" },
    body: { rating: 5, comment: "Excellent delivery and clear communication." },
    expectedStatuses: [201, 400, 404],
    postScript: `if (res.status === 201 && res.body?.id) setVar("reviewId", res.body.id);`,
    description: "Submits a review on a completed contract.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/reviews/:reviewId/respond", "Respond to Review", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { reviewId: "{{reviewId}}" },
    body: { response: "Thank you for the great collaboration!" },
    expectedStatuses: [200, 400, 404],
    description: "Allows the reviewed user to reply.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/reviews/:reviewId/dispute", "Dispute Review", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { reviewId: "{{reviewId}}" },
    body: { reason: "Inaccurate statement regarding milestone timeline." },
    expectedStatuses: [200, 404],
    description: "Flags a review for moderation.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "GET", "/api/v1/reminders", "List Workspace Reminders", {
    auth: "member",
    description: "Lists authenticated user's workspace reminders.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "POST", "/api/v1/reminders", "Create Workspace Reminder", {
    auth: "member",
    body: {
      title: "Review milestone submission",
      dueAt: "2026-12-31T10:00:00.000Z",
      note: "Check deliverables before acceptance.",
    },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("reminderId", res.body.id);`,
    description: "Creates a workspace reminder.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "PATCH", "/api/v1/reminders/:reminderId", "Update Workspace Reminder", {
    auth: "member",
    pathParams: { reminderId: "{{reminderId}}" },
    body: { completed: true },
    expectedStatuses: [200, 404],
    description: "Updates reminder fields or completion status.",
  }),
  r("02-Profiles-Portfolio-Reviews-Reminders", "DELETE", "/api/v1/reminders/:reminderId", "Delete Workspace Reminder", {
    auth: "member",
    pathParams: { reminderId: "{{reminderId}}" },
    expectedStatuses: [200, 404],
    description: "Deletes an owned workspace reminder.",
  }),

  // ── 03 - KYC ──────────────────────────────────────────────────────────────
  r("03-KYC", "GET", "/api/v1/kyc/status", "Get My KYC Status", {
    auth: "member",
    description: "Returns caller's KYC tier, status, and submitted document types.",
  }),
  r("03-KYC", "POST", "/api/v1/kyc/documents", "Submit KYC Document", {
    auth: "member",
    bodyType: "multipart",
    form: {
      file: "@/path/to/id-card.png",
      documentType: "NATIONAL_ID",
      fullName: "Hanna Bekele",
      dateOfBirth: "1990-02-20",
      documentNumber: "ETH-ID-000123",
    },
    expectedStatuses: [201, 400],
    description: "Uploads KYC identity document (field: file, max 10MB).",
  }),
  r("03-KYC", "POST", "/api/v1/kyc/upgrade-tier2", "Upgrade to KYC Tier 2", {
    auth: "member",
    body: { tin: "TIN-00112233", businessRegNumber: "BIZ-998877" },
    expectedStatuses: [200, 409],
    description: "Submits TIN/business registration for Tier 2 upgrade.",
  }),
  r("03-KYC", "POST", "/api/v1/kyc/fayda/initiate", "Initiate Fayda eSignet OIDC", {
    auth: "member",
    expectedStatuses: [200, 409, 500],
    description: "Initiates Fayda digital ID verification flow.",
  }),
  r("03-KYC", "POST", "/api/v1/kyc/fayda/callback", "Complete Fayda Callback", {
    auth: "member",
    body: { code: "sample-fayda-code", state: "sample-fayda-state" },
    expectedStatuses: [200, 400],
    description: "Handles Fayda eSignet OIDC authorization callback.",
  }),
  r("03-KYC", "GET", "/api/v1/kyc/review-queue", "KYC Review Queue (Staff)", {
    auth: "staff",
    permission: "kyc.review",
    query: { page: "1", pageSize: "20" },
    description: "Staff KYC review queue (requires kyc.review).",
  }),
  r("03-KYC", "GET", "/api/v1/kyc/documents/:documentId/url", "Get KYC Document View URL (Staff)", {
    auth: "staff",
    permission: "kyc.review",
    pathParams: { documentId: "{{kycDocumentId}}" },
    expectedStatuses: [200, 404],
    description: "Issues short-lived signed URL for KYC evidence review.",
  }),
  r("03-KYC", "GET", "/api/v1/kyc/:targetUserId/history", "Get User KYC History (Staff)", {
    auth: "staff",
    permission: "kyc.review",
    pathParams: { targetUserId: "{{clientId}}" },
    expectedStatuses: [200, 404],
    description: "Reads KYC audit history for a target user.",
  }),
  r("03-KYC", "POST", "/api/v1/kyc/:targetUserId/review", "Review User KYC (Staff)", {
    auth: "staff",
    permission: "kyc.review",
    pathParams: { targetUserId: "{{clientId}}" },
    body: { decision: "VERIFIED" },
    expectedStatuses: [200, 404, 409],
    description: "Approves or rejects a submitted KYC record.",
  }),

  // ── 04 - Jobs & Proposals ─────────────────────────────────────────────────
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs", "Create Job", {
    auth: "member",
    kycTier: "TIER_1",
    body: {
      title: "Build Ethiopian Marketplace Portal",
      category: "WEB_APP_DEVELOPMENT",
      description: "Develop a responsive web portal with TypeScript, React, and PostgreSQL integration.",
      budgetMin: { amountMinor: 150000, currency: "ETB" },
      budgetMax: { amountMinor: 300000, currency: "ETB" },
      proposedMilestones: [
        {
          title: "Milestone 1 - Core Delivery",
          amount: { amountMinor: 200000, currency: "ETB" },
          dueDate: "2026-12-30",
        },
      ],
      deadline: "2026-12-31",
    },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("jobId", res.body.id);`,
    description: "Client posts a new job (requires KYC TIER_1).",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs", "List / Search Open Jobs", {
    auth: "member",
    query: { status: "OPEN", page: "1", pageSize: "20" },
    description: "Searches jobs with status/category pagination.",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs/mine", "List My Posted Jobs", {
    auth: "member",
    description: "Lists jobs created by the authenticated client.",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs/feed", "Get Freelancer Job Feed", {
    auth: "member",
    tokenVar: "freelancerToken",
    query: { page: "1", pageSize: "20" },
    description: "Personalized open job feed for freelancer.",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs/proposals/mine", "List My Submitted Proposals", {
    auth: "member",
    tokenVar: "freelancerToken",
    description: "Lists proposals submitted by the authenticated freelancer.",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs/:jobId", "Get Job Details", {
    auth: "member",
    pathParams: { jobId: "{{jobId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches a single job by ID.",
  }),
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs/:jobId/cancel", "Cancel Open Job", {
    auth: "member",
    pathParams: { jobId: "{{jobId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Cancels an open job owned by caller.",
  }),
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs/:jobId/proposals/upload", "Upload Proposal Attachment", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { jobId: "{{jobId}}" },
    bodyType: "multipart",
    form: { file: "@/path/to/proposal.pdf" },
    expectedStatuses: [200, 400, 404],
    description: "Uploads a proposal attachment (max 8MB) for an OPEN job.",
  }),
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs/:jobId/proposals", "Submit Proposal", {
    auth: "member",
    tokenVar: "freelancerToken",
    kycTier: "TIER_1",
    pathParams: { jobId: "{{jobId}}" },
    body: {
      coverLetter: "I have extensive experience building Ethiopian marketplace platforms and can deliver on schedule.",
      quotedAmount: { amountMinor: 200000, currency: "ETB" },
      estimatedDays: 14,
      milestoneBreakdown: [
        {
          title: "Milestone 1 - Core Delivery",
          amount: { amountMinor: 200000, currency: "ETB" },
          dueDate: "2026-12-30",
        },
      ],
    },
    expectedStatuses: [201, 404, 409],
    postScript: `if (res.status === 201 && res.body?.id) setVar("proposalId", res.body.id);`,
    description: "Freelancer bids on an OPEN job (requires KYC TIER_1).",
  }),
  r("04-Jobs-and-Proposals", "GET", "/api/v1/jobs/:jobId/proposals", "List Proposals for Job", {
    auth: "member",
    pathParams: { jobId: "{{jobId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Client lists proposals on their job.",
  }),
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs/proposals/:proposalId/decision", "Decide on Proposal", {
    auth: "member",
    pathParams: { proposalId: "{{proposalId}}" },
    body: { decision: "ACCEPTED" },
    expectedStatuses: [200, 404, 409],
    postScript: `
if (res.status === 200 && res.body?.contract?.id) {
  setVar("contractId", res.body.contract.id);
  if (res.body.contract.milestones?.[0]?.id) setVar("milestoneId", res.body.contract.milestones[0].id);
}`,
    description: "Client shortlists, accepts (creating Contract), or rejects a proposal.",
  }),
  r("04-Jobs-and-Proposals", "POST", "/api/v1/jobs/proposals/:proposalId/withdraw", "Withdraw Proposal", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { proposalId: "{{proposalId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Freelancer withdraws a pending proposal.",
  }),

  // ── 05 - Contracts & Escrow ───────────────────────────────────────────────
  r("05-Contracts-and-Escrow", "GET", "/api/v1/contracts", "List My Contracts", {
    auth: "member",
    description: "Lists contracts where caller is client or freelancer.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/contracts/:contractId", "Get Contract Detail", {
    auth: "member",
    pathParams: { contractId: "{{contractId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Fetches contract detail for a party.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/contracts/:contractId/document", "Get Contract PDF URL", {
    auth: "member",
    pathParams: { contractId: "{{contractId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Returns signed object-storage URL for generated contract PDF.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/contracts/:contractId/accept", "Accept / Sign Contract", {
    auth: "member",
    pathParams: { contractId: "{{contractId}}" },
    expectedStatuses: [200, 402, 403, 404, 409],
    description: "Records party acceptance/signature on contract.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/contracts/:contractId/cancel-cooling-off", "Cancel Contract (7-Day Cooling-Off)", {
    auth: "member",
    pathParams: { contractId: "{{contractId}}" },
    expectedStatuses: [200, 403, 404, 409],
    description: "Client cancels before funding within ECA 7-day cooling-off window.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/wallet", "Get Wallet Balance", {
    auth: "member",
    description: "Returns balanceMinor, pendingMinor, and availableMinor.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/fee-config", "Get Escrow Fee Config", {
    auth: "member",
    description: "Returns platform fee configuration.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/milestones", "List My Milestones", {
    auth: "member",
    description: "Lists milestones across caller's contracts.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/payouts", "List My Payouts", {
    auth: "member",
    tokenVar: "freelancerToken",
    query: { page: "1", limit: "20" },
    description: "Lists caller's payout transactions.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/transactions", "List Escrow Transactions", {
    auth: "member",
    description: "Returns user transaction movements and statement feed.",
  }),
  r("05-Contracts-and-Escrow", "GET", "/api/v1/escrow/wallet/transactions", "List Wallet Transactions", {
    auth: "member",
    description: "Returns user wallet transaction movements.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/fund", "Fund Milestone via Provider", {
    auth: "member",
    body: {
      contractId: "{{contractId}}",
      milestoneId: "{{milestoneId}}",
      provider: "TELEBIRR",
    },
    expectedStatuses: [200, 404, 409, 503],
    description: "Initiates provider checkout to fund a contract milestone.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/fund-from-wallet", "Fund Milestone from Wallet", {
    auth: "member",
    body: { milestoneId: "{{milestoneId}}" },
    expectedStatuses: [200, 404, 409, 422],
    description: "Debits client wallet and moves milestone to ESCROW_HELD.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/milestones/:milestoneId/submit", "Submit Milestone Delivery", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { milestoneId: "{{milestoneId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Freelancer marks milestone as SUBMITTED_FOR_REVIEW.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/milestones/:milestoneId/accept", "Accept Milestone & Release Escrow", {
    auth: "member",
    pathParams: { milestoneId: "{{milestoneId}}" },
    expectedStatuses: [200, 404, 409, 423],
    description: "Client accepts delivery and releases escrow to freelancer wallet.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/wallet/withdraw/otp", "Request Withdrawal Approval OTP", {
    auth: "member",
    tokenVar: "freelancerToken",
    kycTier: "TIER_2_OR_1",
    expectedStatuses: [200, 409, 429, 503],
    postScript: `if (res.status === 200 && res.body?.devCode) setVar("withdrawalOtpCode", res.body.devCode);`,
    description: "Issues 6-digit SMS/Telegram approval OTP for payout.",
  }),
  r("05-Contracts-and-Escrow", "POST", "/api/v1/escrow/wallet/withdraw", "Withdraw from Wallet", {
    auth: "member",
    tokenVar: "freelancerToken",
    freshAuthSec: 300,
    kycTier: "TIER_2_OR_1",
    body: {
      provider: "TELEBIRR",
      amountMinor: 10000,
      payoutAccountIdentifier: "+251910011823",
      otpCode: "{{withdrawalOtpCode}}",
    },
    expectedStatuses: [200, 202, 400, 403, 409, 422, 502, 503],
    description: "Initiates wallet withdrawal (requires step-up auth, KYC, verified phone, and OTP).",
  }),

  // ── 06 - Wallet Top-Ups ───────────────────────────────────────────────────
  r("06-Wallet-TopUps", "GET", "/api/v1/wallet/topups/methods", "List Top-Up Methods", {
    auth: "member",
    description: "Returns enabled manual/checkout wallet top-up methods.",
  }),
  r("06-Wallet-TopUps", "GET", "/api/v1/wallet/topups", "List My Top-Ups", {
    auth: "member",
    description: "Lists caller's wallet top-up requests.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups", "Submit Manual Top-Up with Receipt", {
    auth: "member",
    bodyType: "multipart",
    form: {
      receipt: "@/path/to/receipt.png",
      provider: "TELEBIRR",
      amountMinor: "50000",
      referenceNumber: "TXN-TEST-001",
    },
    expectedStatuses: [201, 400],
    postScript: `if (res.status === 201 && res.body?.id) setVar("topUpId", res.body.id);`,
    description: "Multipart manual top-up submission with receipt upload.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/checkout", "Initiate Checkout Top-Up", {
    auth: "member",
    body: { provider: "TELEBIRR", amountMinor: 250000 },
    expectedStatuses: [200, 400, 503],
    postScript: `if (res.status === 200 && res.body?.topUpId) setVar("topUpId", res.body.topUpId);`,
    description: "Initiates hosted checkout wallet top-up.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/checkout/:topUpId/simulate-success", "Simulate Checkout Top-Up Success (Dev)", {
    auth: "member",
    pathParams: { topUpId: "{{topUpId}}" },
    expectedStatuses: [200, 404],
    description: "Non-production helper to simulate provider callback for checkout top-up.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/:topUpId/attach-receipt", "Attach Receipt to Top-Up", {
    auth: "member",
    pathParams: { topUpId: "{{topUpId}}" },
    bodyType: "multipart",
    form: { receipt: "@/path/to/receipt.png", referenceNumber: "TXN-ATTACH-001" },
    expectedStatuses: [200, 400, 404, 409],
    description: "Attaches receipt file to an existing top-up.",
  }),
  r("06-Wallet-TopUps", "GET", "/api/v1/wallet/topups/queue", "Staff Top-Up Review Queue", {
    auth: "staff",
    permission: "topups.review",
    query: { page: "1", pageSize: "20" },
    description: "Lists pending/flagged manual top-ups for staff review.",
  }),
  r("06-Wallet-TopUps", "GET", "/api/v1/wallet/topups/:topUpId", "Get My Top-Up Status", {
    auth: "member",
    pathParams: { topUpId: "{{topUpId}}" },
    expectedStatuses: [200, 404],
    description: "Polls caller's own top-up status.",
  }),
  r("06-Wallet-TopUps", "GET", "/api/v1/wallet/topups/:topUpId/receipt-url", "Get Top-Up Receipt URL (Staff)", {
    auth: "staff",
    permission: "topups.review",
    pathParams: { topUpId: "{{topUpId}}" },
    expectedStatuses: [200, 404],
    description: "Returns short-lived signed receipt URL for staff.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/:topUpId/approve", "Approve Manual Top-Up (Staff)", {
    auth: "staff",
    permission: "topups.review",
    pathParams: { topUpId: "{{topUpId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Approves manual top-up and credits user wallet.",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/:topUpId/reject", "Reject Manual Top-Up (Staff)", {
    auth: "staff",
    permission: "topups.review",
    pathParams: { topUpId: "{{topUpId}}" },
    body: { rejectionReason: "Receipt reference does not match provider records." },
    expectedStatuses: [200, 404, 409],
    description: "Rejects manual top-up (strict schema forbids decision override).",
  }),
  r("06-Wallet-TopUps", "POST", "/api/v1/wallet/topups/:topUpId/flag", "Flag Suspicious Top-Up (Staff)", {
    auth: "staff",
    permission: "topups.review",
    pathParams: { topUpId: "{{topUpId}}" },
    body: { reason: "Suspected duplicate receipt image across accounts." },
    expectedStatuses: [200, 404, 409],
    description: "Flags manual top-up for AML/TMS inspection.",
  }),

  // ── 07 - Gigs & Gig Orders ────────────────────────────────────────────────
  r("07-Gigs-and-Gig-Orders", "GET", "/api/v1/gigs/mine", "List My Gigs (Freelancer)", {
    auth: "member",
    tokenVar: "freelancerToken",
    description: "Lists gigs owned by the caller.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs", "Create Gig", {
    auth: "member",
    tokenVar: "freelancerToken",
    kycTier: "TIER_1",
    body: {
      title: "Custom React & Node.js Web Application",
      category: "WEB_APP_DEVELOPMENT",
      description: "Production-grade web application built with TypeScript, React 19, and Express.",
      tags: ["react", "typescript", "nodejs"],
      requirements: [{ label: "Project brief", type: "textarea", required: true }],
      autoAcceptOrders: true,
      maxRevisions: 2,
      packages: [
        {
          tier: "BASIC",
          title: "Starter Landing & API",
          description: "Responsive landing page with contact API integration.",
          deliveryDays: 5,
          revisionsIncluded: 1,
          priceMinor: 50000,
        },
      ],
    },
    expectedStatuses: [201],
    postScript: `
if (res.status === 201 && res.body?.id) {
  setVar("gigId", res.body.id);
  if (res.body.packages?.[0]?.id) setVar("gigPackageId", res.body.packages[0].id);
}`,
    description: "Freelancer creates a new service gig (starts as DRAFT).",
  }),
  r("07-Gigs-and-Gig-Orders", "GET", "/api/v1/gigs/:gigId", "Get Gig Detail", {
    auth: "optional",
    tokenVar: "freelancerToken",
    pathParams: { gigId: "{{gigId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches ACTIVE gig publicly or DRAFT/PAUSED gig for owner/staff.",
  }),
  r("07-Gigs-and-Gig-Orders", "PATCH", "/api/v1/gigs/:gigId", "Update Gig", {
    auth: "member",
    tokenVar: "freelancerToken",
    kycTier: "TIER_1",
    pathParams: { gigId: "{{gigId}}" },
    body: { title: "Custom React & Node.js Web App Pro" },
    expectedStatuses: [200, 404],
    description: "Owner updates gig metadata.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/:gigId/status", "Set Gig Status (Owner)", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { gigId: "{{gigId}}" },
    body: { status: "PAUSED" },
    expectedStatuses: [200, 400, 404, 409],
    description: "Owner can pause or archive a gig (ACTIVE/REJECTED requires staff moderation).",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/:gigId/moderation", "Moderate Gig (Staff)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "gigs.moderate",
    pathParams: { gigId: "{{gigId}}" },
    body: { status: "ACTIVE" },
    expectedStatuses: [200, 404],
    description: "Staff publishes (ACTIVE) or rejects a gig (requires step-up + gigs.moderate).",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders", "Create Gig Order (Client)", {
    auth: "member",
    kycTier: "TIER_1",
    body: {
      packageId: "{{gigPackageId}}",
      requirementsAnswer: { "Project brief": "Need an MVP landing page and API." },
    },
    expectedStatuses: [201, 404],
    postScript: `if (res.status === 201 && res.body?.id) setVar("gigOrderId", res.body.id);`,
    description: "Client orders a gig package.",
  }),
  r("07-Gigs-and-Gig-Orders", "GET", "/api/v1/gigs/orders/:orderId", "Get Gig Order Detail", {
    auth: "member",
    pathParams: { orderId: "{{gigOrderId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Fetches gig order details for buyer or seller.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/fund", "Fund Gig Order from Wallet", {
    auth: "member",
    freshAuthSec: 300,
    kycTier: "TIER_1",
    pathParams: { orderId: "{{gigOrderId}}" },
    expectedStatuses: [200, 404, 409, 422],
    description: "Debits client wallet to fund gig order escrow (step-up auth).",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/submit", "Submit Gig Delivery", {
    auth: "member",
    tokenVar: "freelancerToken",
    pathParams: { orderId: "{{gigOrderId}}" },
    body: { deliverableUrl: "https://example.com/deliverables/build.zip" },
    expectedStatuses: [200, 404, 409],
    description: "Freelancer submits gig delivery.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/revision", "Request Gig Revision", {
    auth: "member",
    pathParams: { orderId: "{{gigOrderId}}" },
    body: { note: "Please adjust the hero typography spacing on mobile." },
    expectedStatuses: [200, 404, 409],
    description: "Client requests a revision on a delivered gig order.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/accept", "Accept Gig Order & Release Escrow", {
    auth: "member",
    freshAuthSec: 300,
    pathParams: { orderId: "{{gigOrderId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Client accepts delivery and releases gig escrow (step-up auth).",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/review", "Review Completed Gig Order", {
    auth: "member",
    pathParams: { orderId: "{{gigOrderId}}" },
    body: {
      rating: 5,
      categoryRatings: { communication: 5, quality: 5, deadline: 5, valueForMoney: 5 },
      comment: "Fast and high quality delivery.",
    },
    expectedStatuses: [201, 404, 409],
    description: "Submits 5-axis review on a completed gig order.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/orders/:orderId/dispute", "Raise Gig Order Dispute", {
    auth: "member",
    pathParams: { orderId: "{{gigOrderId}}" },
    body: {
      category: "QUALITY_ISSUE",
      description: "The delivered artifacts do not match the agreed package requirements.",
    },
    expectedStatuses: [201, 404, 409],
    postScript: `if (res.status === 201 && res.body?.id) setVar("gigDisputeId", res.body.id);`,
    description: "Raises a dispute on a funded gig order.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/disputes/:disputeId/evidence", "Submit Gig Dispute Evidence", {
    auth: "member",
    pathParams: { disputeId: "{{gigDisputeId}}" },
    body: { statement: "Attached commit logs and specification checklist showing discrepancy." },
    expectedStatuses: [201, 404, 409],
    description: "Submits evidence statement to a gig dispute.",
  }),
  r("07-Gigs-and-Gig-Orders", "POST", "/api/v1/gigs/disputes/:disputeId/resolve", "Resolve Gig Dispute (Staff)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "disputes.resolve",
    pathParams: { disputeId: "{{gigDisputeId}}" },
    body: {
      outcome: "RELEASE_TO_FREELANCER",
      recommendation: "Deliverables match the package specification.",
    },
    expectedStatuses: [200, 404, 409],
    description: "Settles gig dispute escrow (requires step-up + disputes.resolve).",
  }),

  // ── 08 - Disputes ─────────────────────────────────────────────────────────
  r("08-Disputes", "GET", "/api/v1/disputes", "List My Disputes", {
    auth: "member",
    description: "Lists contract disputes where caller is a party.",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes", "Raise Contract Milestone Dispute", {
    auth: "member",
    body: {
      contractId: "{{contractId}}",
      milestoneId: "{{milestoneId}}",
      category: "QUALITY_ISSUE",
      description: "Submitted milestone deliverable is incomplete and misses agreed tests.",
    },
    expectedStatuses: [201, 404, 409],
    postScript: `if (res.status === 201 && res.body?.id) setVar("disputeId", res.body.id);`,
    description: "Raises a 4-stage dispute on a contract milestone.",
  }),
  r("08-Disputes", "GET", "/api/v1/disputes/staff/queue", "Staff Mediation Queue", {
    auth: "staff",
    permission: "disputes.view",
    query: { page: "1", pageSize: "20" },
    description: "Lists disputes in staff mediation queue.",
  }),
  r("08-Disputes", "GET", "/api/v1/disputes/:disputeId", "Get Dispute Detail", {
    auth: "member",
    pathParams: { disputeId: "{{disputeId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Fetches dispute timeline, evidence, and milestone context.",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/escalate", "Escalate Dispute to Evidence Stage", {
    auth: "member",
    pathParams: { disputeId: "{{disputeId}}" },
    expectedStatuses: [200, 403, 404, 409],
    description: "Moves dispute from Stage 1 negotiation to Stage 2 evidence.",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/evidence", "Submit Dispute Evidence", {
    auth: "member",
    pathParams: { disputeId: "{{disputeId}}" },
    body: { statement: "Detailed evidence statement covering deliverable acceptance criteria." },
    expectedStatuses: [200, 403, 404, 409],
    description: "Submits written evidence statement (or staff internal note).",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/arbitration", "Escalate Dispute to Arbitration", {
    auth: "member",
    pathParams: { disputeId: "{{disputeId}}" },
    expectedStatuses: [200, 403, 404, 409],
    description: "Escalates dispute to Stage 4 external arbitration.",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/withdraw", "Propose / Confirm Mutual Withdrawal", {
    auth: "member",
    pathParams: { disputeId: "{{disputeId}}" },
    body: { proposedOutcome: "REFUND_TO_CLIENT" },
    expectedStatuses: [200, 403, 404, 409],
    description: "First party proposes settlement; second party matching it closes dispute.",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/claim", "Claim Dispute as Mediator (Staff)", {
    auth: "staff",
    permission: "disputes.mediate",
    pathParams: { disputeId: "{{disputeId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Mediator claims a Stage-3 dispute (requires disputes.mediate).",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/resolve", "Resolve Dispute (Staff)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "disputes.resolve",
    pathParams: { disputeId: "{{disputeId}}" },
    body: {
      outcome: "RELEASE_TO_FREELANCER",
      recommendation: "Evidence confirms milestone criteria were met.",
    },
    expectedStatuses: [200, 404, 409],
    description: "Settles dispute escrow (requires step-up + disputes.resolve).",
  }),
  r("08-Disputes", "POST", "/api/v1/disputes/:disputeId/arbitration-award", "Apply Arbitration Award (Staff)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "disputes.resolve",
    pathParams: { disputeId: "{{disputeId}}" },
    body: {
      awardReferenceNumber: "AACCSA-2026-0001",
      outcome: "REFUND_TO_CLIENT",
      recommendation: "Per AACCSA binding arbitration award.",
    },
    expectedStatuses: [200, 404, 409],
    description: "Applies external arbitration award and settles escrow.",
  }),

  // ── 09 - Chat & Support ───────────────────────────────────────────────────
  r("09-Chat-and-Support", "POST", "/api/v1/chat/guest", "Create Guest Support Ticket", {
    auth: "public",
    body: { email: "guest-visitor@example.com", body: "Hello, I have a question about onboarding." },
    expectedStatuses: [201],
    postScript: `
if (res.status === 201 && res.body?.id) {
  setVar("guestConversationId", res.body.id);
  if (res.body.accessToken) setVar("guestToken", res.body.accessToken);
}`,
    description: "Unauthenticated visitor opens support ticket and receives scoped guest token.",
  }),
  r("09-Chat-and-Support", "GET", "/api/v1/chat/conversations", "List My Conversations", {
    auth: "member",
    description: "Lists chat conversations for authenticated member.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations", "Create Conversation", {
    auth: "member",
    body: { subject: "General platform question" },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("conversationId", res.body.id);`,
    description: "Creates a new conversation thread.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/support", "Create Support Conversation", {
    auth: "member",
    body: { subject: "Support request for contract verification" },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("conversationId", res.body.id);`,
    description: "Creates and auto-assigns a support conversation.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/direct", "Create Direct Conversation", {
    auth: "member",
    body: { recipientId: "{{freelancerId}}", subject: "Project Scope Discussion" },
    expectedStatuses: [201, 404],
    postScript: `if (res.status === 201 && res.body?.id) setVar("conversationId", res.body.id);`,
    description: "Opens a direct member-to-member conversation.",
  }),
  r("09-Chat-and-Support", "GET", "/api/v1/chat/conversations/:conversationId/messages", "List Conversation Messages", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Lists messages in a conversation (accepts member or scoped guest token).",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations/:conversationId/messages", "Send Chat Message", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    body: { body: "Hello! Checking in on the project milestone." },
    expectedStatuses: [201, 400, 403, 404],
    description: "Sends a message to a conversation.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations/:conversationId/read", "Mark Conversation Read", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Marks messages in a conversation as read.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/upload", "Upload Chat Attachment", {
    auth: "member",
    bodyType: "multipart",
    form: { file: "@/path/to/attachment.png" },
    expectedStatuses: [200, 400],
    postScript: `if (res.status === 200 && res.body?.key) setVar("chatAttachmentKey", res.body.key);`,
    description: "Uploads a chat attachment (member session only, max 15MB).",
  }),
  r("09-Chat-and-Support", "GET", "/api/v1/chat/attachments/:key(*)", "Download Chat Attachment", {
    auth: "member",
    pathParams: { key: "{{chatAttachmentKey}}" },
    expectedStatuses: [200, 404],
    description: "Authorized attachment retrieval (404 when unauthorized or missing).",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations/:conversationId/assistant/suggest-replies", "AI Assistant Suggest Replies", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    body: { tone: "PROFESSIONAL" },
    expectedStatuses: [200, 403, 404],
    description: "Generates smart reply suggestions for a conversation.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations/:conversationId/assistant/summarize", "AI Assistant Summarize", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Summarizes conversation messages.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/conversations/:conversationId/assistant/extract-deal", "AI Assistant Extract Deal Terms", {
    auth: "member",
    pathParams: { conversationId: "{{conversationId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Extracts structured deal terms from conversation history.",
  }),
  r("09-Chat-and-Support", "GET", "/api/v1/chat/admin/conversations", "Staff Support Queue", {
    auth: "staff",
    permission: "support.handle",
    query: { page: "1", pageSize: "20" },
    description: "Lists support conversations for staff.",
  }),
  r("09-Chat-and-Support", "POST", "/api/v1/chat/admin/conversations/:conversationId/claim", "Claim Support Conversation (Staff)", {
    auth: "staff",
    permission: "support.handle",
    pathParams: { conversationId: "{{conversationId}}" },
    expectedStatuses: [200, 404],
    description: "Assigns support conversation to claiming staff member.",
  }),
  r("09-Chat-and-Support", "PATCH", "/api/v1/chat/admin/conversations/:conversationId/assign", "Assign Support Conversation (Admin)", {
    auth: "staff",
    permission: "admins.manage",
    pathParams: { conversationId: "{{conversationId}}" },
    body: { staffId: "{{adminId}}" },
    expectedStatuses: [200, 404],
    description: "Assigns support conversation to a specific staff user.",
  }),
  r("09-Chat-and-Support", "PATCH", "/api/v1/chat/admin/conversations/:conversationId/status", "Update Support Conversation Status (Staff)", {
    auth: "staff",
    permission: "support.handle",
    pathParams: { conversationId: "{{conversationId}}" },
    body: { status: "OPEN" },
    expectedStatuses: [200, 404],
    description: "Sets support conversation status to OPEN or CLOSED.",
  }),

  // ── 10 - Notifications & Featured ─────────────────────────────────────────
  r("10-Notifications-and-Featured", "GET", "/api/v1/notifications", "List Notifications", {
    auth: "member",
    query: { unreadOnly: "false" },
    description: "Lists caller's notifications.",
  }),
  r("10-Notifications-and-Featured", "POST", "/api/v1/notifications/:notificationId/read", "Mark Notification Read", {
    auth: "member",
    pathParams: { notificationId: "{{notificationId}}" },
    expectedStatuses: [200, 403, 404],
    description: "Marks a single notification as read.",
  }),
  r("10-Notifications-and-Featured", "POST", "/api/v1/notifications/read-all", "Mark All Notifications Read", {
    auth: "member",
    description: "Marks all caller notifications as read.",
  }),
  r("10-Notifications-and-Featured", "GET", "/api/v1/featured/saved", "List Saved Talents", {
    auth: "member",
    description: "Lists caller's saved talent IDs.",
  }),
  r("10-Notifications-and-Featured", "POST", "/api/v1/featured/saved", "Save Talent", {
    auth: "member",
    body: { talentId: "{{freelancerId}}" },
    description: "Bookmarks a freelancer ID.",
  }),
  r("10-Notifications-and-Featured", "DELETE", "/api/v1/featured/saved/:talentId", "Remove Saved Talent", {
    auth: "member",
    pathParams: { talentId: "{{freelancerId}}" },
    description: "Removes a saved freelancer ID.",
  }),
  r("10-Notifications-and-Featured", "POST", "/api/v1/featured/staff/pin", "Pin Featured Talent (Staff)", {
    auth: "staff",
    permission: "featured.manage",
    body: { userId: "{{freelancerId}}", category: "WEB_APP_DEVELOPMENT", notes: "Top verified developer" },
    expectedStatuses: [200, 400, 404],
    description: "Pins a talent to featured carousel (requires featured.manage).",
  }),
  r("10-Notifications-and-Featured", "POST", "/api/v1/featured/staff/refresh", "Refresh Featured Carousel (Staff)", {
    auth: "staff",
    permission: "featured.manage",
    description: "Refreshes featured talent cache/ranking.",
  }),

  // ── 11 - Admin, Staff, Finance, TMS & Broadcasts ──────────────────────────
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/dashboard/summary", "Admin Dashboard Summary", {
    auth: "staff",
    permission: "dashboard.view",
    description: "Operations overview metrics.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/permissions/matrix", "Admin RBAC Permissions Matrix", {
    auth: "staff",
    permission: "dashboard.view",
    description: "Canonical PERMISSIONS and ROLE_PERMISSIONS mapping.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/staff", "List Staff Members", {
    auth: "staff",
    permission: "admins.manage",
    query: { page: "1", limit: "25" },
    description: "Lists all accounts with a staffRole.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/staff/:userId/role", "Assign Staff Role", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "admins.manage",
    pathParams: { userId: "{{targetStaffId}}" },
    body: { staffRole: "SUPPORT" },
    expectedStatuses: [200, 404, 409],
    description: "Assigns or clears staffRole (step-up + last-admin guard).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/staff/:userId/status", "Suspend / Unsuspend Staff", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "admins.manage",
    pathParams: { userId: "{{targetStaffId}}" },
    body: { suspended: false, reason: "Automated verification check restoring active status." },
    expectedStatuses: [200, 404, 409],
    description: "Updates staff suspension status (step-up + last-admin guard).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/users", "List Users", {
    auth: "staff",
    permission: "users.view",
    query: { page: "1", limit: "20" },
    description: "Paginated user directory.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/users/search", "Search Users", {
    auth: "staff",
    permission: "users.view",
    query: { q: "yekis", page: "1", limit: "25" },
    description: "Searches users by email, phone, UCID, or name (min 2 chars).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/users/:userId", "Get User Detail (Admin)", {
    auth: "staff",
    permission: "users.view",
    pathParams: { userId: "{{clientId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches detailed admin view for a user.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/users/:id/suspend", "Suspend Member Account", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "users.suspend",
    pathParams: { id: "{{targetUserId}}" },
    body: { reason: "Policy review suspension test." },
    expectedStatuses: [200, 403, 404],
    description: "Suspends a non-staff user account (step-up auth).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/users/:id/unsuspend", "Unsuspend Member Account", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "users.suspend",
    pathParams: { id: "{{targetUserId}}" },
    expectedStatuses: [200, 404],
    description: "Restores a suspended user account (step-up auth).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/users/:id/force-kyc-rereview", "Force KYC Re-Review", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "kyc.review",
    pathParams: { id: "{{clientId}}" },
    expectedStatuses: [200, 404],
    description: "Flags user KYC record for periodic re-review.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/contracts", "List All Contracts (Admin)", {
    auth: "staff",
    permission: "contracts.view",
    query: { page: "1", limit: "20" },
    description: "Lists contracts for operations console.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/contracts/:contractId", "Get Contract Detail (Admin)", {
    auth: "staff",
    permission: "contracts.view",
    pathParams: { contractId: "{{contractId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches contract detail for staff.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/escrows", "List Escrows (Admin)", {
    auth: "staff",
    permission: "escrow.view",
    query: { page: "1", limit: "20" },
    description: "Lists milestone escrows.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/escrows/:milestoneId/hold", "Hold Milestone Escrow (Admin)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "escrow.freeze",
    pathParams: { milestoneId: "{{milestoneId}}" },
    body: { reason: "Compliance hold verification test." },
    expectedStatuses: [201, 404, 409],
    description: "Places an admin compliance hold on milestone escrow.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/escrows/:milestoneId/unhold", "Unhold Milestone Escrow (Admin)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "escrow.freeze",
    pathParams: { milestoneId: "{{milestoneId}}" },
    body: { reason: "Releasing compliance hold after verification." },
    expectedStatuses: [200, 404],
    description: "Removes active admin hold from milestone escrow.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/escrows/:milestoneId/release", "Force Release Escrow (Admin)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "escrow.release",
    pathParams: { milestoneId: "{{milestoneId}}" },
    body: { reason: "Manual release after operations verification." },
    expectedStatuses: [200, 404, 409, 423],
    description: "Admin releases submitted/disputed milestone funds.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/gigs", "List Gigs Moderation Queue (Admin)", {
    auth: "staff",
    permission: "gigs.moderate",
    query: { page: "1", limit: "25" },
    description: "Paginated gig moderation queue.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/gigs/:gigId/moderation", "Moderate Gig (Admin)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "gigs.moderate",
    pathParams: { gigId: "{{gigId}}" },
    body: { status: "ACTIVE" },
    expectedStatuses: [200, 404],
    description: "Canonical admin gig moderation route.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/payments", "List Payments (Admin)", {
    auth: "staff",
    permission: "payments.view",
    query: { page: "1", limit: "20" },
    description: "Lists payment transactions.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/payouts", "List Payouts (Admin)", {
    auth: "staff",
    permission: "payouts.view",
    query: { page: "1", limit: "20" },
    description: "Lists payout transactions.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/payouts/:payoutId/settle", "Settle Payout (Admin)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "payouts.settle",
    pathParams: { payoutId: "{{payoutId}}" },
    body: { decision: "CONFIRMED", providerPayoutId: "SIM-PAYOUT-001" },
    expectedStatuses: [200, 404, 409],
    description: "Confirms or fails a pending payout.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/ledger", "Get Ledger Summary", {
    auth: "staff",
    permission: "ledger.view",
    description: "Returns chart-of-accounts ledger summary.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/ledger/journals", "List Ledger Journals", {
    auth: "staff",
    permission: "ledger.view",
    query: { page: "1", limit: "20" },
    description: "Lists double-entry ledger journals.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/reconciliation", "List Admin Reconciliation", {
    auth: "staff",
    permission: "reconciliation.view",
    query: { page: "1", limit: "20" },
    description: "Lists payment reconciliation records.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/disputes/:disputeId/split-preview", "Preview Dispute Split", {
    auth: "staff",
    permission: "disputes.view",
    pathParams: { disputeId: "{{disputeId}}" },
    body: { outcome: "PARTIAL_SPLIT", freelancerSharePct: 50 },
    expectedStatuses: [200, 403, 404, 409],
    description: "Computes exact ETB minor split preview for a dispute.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/reports/summary", "Get Admin Reports Summary", {
    auth: "staff",
    permission: "reports.view",
    description: "Returns financial and platform summary report.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/sla/summary", "Get SLA Summary", {
    auth: "staff",
    permission: "reports.view",
    description: "Returns helpdesk and dispute SLA breach metrics.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/monitoring/health", "Get Admin System Health", {
    auth: "staff",
    permission: "monitoring.view",
    description: "Returns DB/Redis/queue health diagnostics.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/audit-logs", "List Audit Logs", {
    auth: "staff",
    permission: "audit.view",
    query: { page: "1", limit: "25" },
    description: "Lists immutable audit trail entries.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/admin/incidents/breaches", "List Breach Incidents", {
    auth: "staff",
    permission: "incidents.manage",
    description: "Lists PDPP breach incidents and ECA 72h filing window.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/admin/incidents/breach", "Open Breach Incident", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "incidents.manage",
    body: {
      severity: "HIGH",
      description: "Test incident validation payload (do not run on live user base).",
      affectedSystems: ["api-sandbox"],
      estimatedUsersImpacted: 0,
      affectedUserIds: [],
    },
    expectedStatuses: [201, 400],
    description: "Opens a PDPP breach incident (revokes affected sessions + alerts).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/staff/reports", "List Profile Moderation Reports", {
    auth: "staff",
    permission: "profiles.moderate",
    query: { page: "1", limit: "20", status: "OPEN" },
    description: "Lists reported user profiles for moderation.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "PATCH", "/api/v1/staff/reports/:reportId", "Resolve Profile Report", {
    auth: "staff",
    permission: "profiles.moderate",
    pathParams: { reportId: "{{profileReportId}}" },
    body: { status: "RESOLVED_NO_ACTION", staffNotes: "Reviewed and cleared." },
    expectedStatuses: [200, 404],
    description: "Resolves a user profile moderation report.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/finance/reconciliation", "Finance Reconciliation", {
    auth: "staff",
    permission: "reconciliation.view",
    description: "Returns finance reconciliation summary.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/finance/ledger/fees", "Finance Fee Credit Ledger", {
    auth: "staff",
    permission: "ledger.view",
    query: { page: "1", limit: "20" },
    description: "Lists platform fee credit ledger entries.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/finance/withholding", "Finance Withholding Tax Reports", {
    auth: "staff",
    permission: "reports.view",
    query: { page: "1", limit: "20" },
    description: "Lists 2% withholding tax reports.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/finance/withholding/:reportId/file", "Mark Withholding Report Filed", {
    auth: "staff",
    permission: "reports.view",
    pathParams: { reportId: "{{withholdingReportId}}" },
    body: { eraReferenceNumber: "ERA-2026-0001" },
    expectedStatuses: [200, 404, 500],
    description: "Marks a withholding tax report as filed with ERA.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/tms/queue", "TMS AML Review Queue", {
    auth: "staff",
    permission: "tms.review",
    query: { page: "1", pageSize: "20" },
    description: "Lists AML transaction monitoring flags.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/tms/activity", "TMS Activity Feed", {
    auth: "staff",
    permission: "tms.review",
    description: "Returns recent AML/TMS activity feed.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/tms/:flagId/file-str", "File STR on TMS Flag", {
    auth: "staff",
    permission: "tms.review",
    pathParams: { flagId: "{{tmsFlagId}}" },
    body: {
      reviewNotes: "Confirmed suspicious structuring pattern across withdrawals.",
      strReferenceNumber: "FIC-STR-2026-001",
      suspendAccount: false,
    },
    expectedStatuses: [200, 404, 409],
    description: "Records FIC STR filing against a transaction flag.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/tms/:flagId/dismiss", "Dismiss TMS Flag", {
    auth: "staff",
    permission: "tms.review",
    pathParams: { flagId: "{{tmsFlagId}}" },
    body: { reviewNotes: "Verified legitimate milestone payout sequence." },
    expectedStatuses: [200, 404, 409],
    description: "Dismisses a TMS transaction flag.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/tms/users/:userId/lift-hold", "Lift TMS Compliance Hold", {
    auth: "staff",
    permission: "tms.review",
    pathParams: { userId: "{{clientId}}" },
    body: { reason: "Verified source of funds documentation." },
    expectedStatuses: [200, 404, 500],
    description: "Lifts compliance hold on a user.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/broadcasts/audiences", "List Broadcast Audiences", {
    auth: "staff",
    permission: "bot.manage",
    description: "Returns audience segments and recipient counts.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/broadcasts/channels", "List Broadcast Channels", {
    auth: "staff",
    permission: "bot.manage",
    description: "Returns configured Telegram broadcast destinations.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/broadcasts", "List Broadcasts", {
    auth: "staff",
    permission: "bot.manage",
    query: { page: "1", limit: "20" },
    description: "Lists Telegram broadcasts.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/broadcasts", "Create Broadcast Draft", {
    auth: "staff",
    permission: "bot.manage",
    body: {
      name: "API Test Broadcast Draft",
      heading: "Platform Maintenance Notice",
      body: "Scheduled verification draft message.",
      audience: "ALL",
      sendToUsers: true,
    },
    expectedStatuses: [201],
    postScript: `if (res.status === 201 && res.body?.id) setVar("broadcastId", res.body.id);`,
    description: "Creates a new Telegram broadcast draft.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/broadcasts/:id", "Get Broadcast Detail", {
    auth: "staff",
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [200, 404],
    description: "Fetches a broadcast by ID.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "PATCH", "/api/v1/broadcasts/:id", "Update Broadcast Draft", {
    auth: "staff",
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    body: {
      name: "API Test Broadcast Draft Updated",
      heading: "Updated Notice",
      body: "Updated draft body content.",
      audience: "ALL",
      sendToUsers: true,
    },
    expectedStatuses: [200, 404, 409],
    description: "Updates an editable broadcast draft.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/broadcasts/:id/duplicate", "Duplicate Broadcast", {
    auth: "staff",
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [201, 404],
    postScript: `if (res.status === 201 && res.body?.id) setVar("broadcastDuplicateId", res.body.id);`,
    description: "Duplicates an existing broadcast into a new draft.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/broadcasts/:id/test", "Send Test Broadcast to Self", {
    auth: "staff",
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [200, 400, 404, 503],
    description: "Sends a test copy of the broadcast to the acting staff member's linked Telegram.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/broadcasts/:id/send", "Queue Broadcast Send", {
    auth: "staff",
    freshAuthSec: 600,
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [200, 400, 404, 409, 503],
    description: "Queues broadcast delivery (requires fresh auth + bot.manage).",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/broadcasts/:id/cancel", "Cancel Queued Broadcast", {
    auth: "staff",
    freshAuthSec: 600,
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Cancels a queued broadcast.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "DELETE", "/api/v1/broadcasts/:id", "Delete Broadcast Draft", {
    auth: "staff",
    permission: "bot.manage",
    pathParams: { id: "{{broadcastId}}" },
    expectedStatuses: [200, 404, 409],
    description: "Deletes a draft broadcast.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "GET", "/api/v1/telegram/info", "Get Telegram Bot Info (Staff)", {
    auth: "staff",
    permission: "bot.manage",
    description: "Returns configured Telegram bot metadata and transport.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/telegram/set-webhook", "Set Telegram Webhook (Staff)", {
    auth: "staff",
    freshAuthSec: 300,
    permission: "bot.manage",
    body: { url: "{{telegramWebhookUrl}}" },
    expectedStatuses: [200, 400, 503],
    description: "Sets Telegram webhook URL pinned to API_PUBLIC_URL.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/telegram/delete-webhook", "Delete Telegram Webhook (Staff)", {
    auth: "staff",
    permission: "bot.manage",
    expectedStatuses: [200, 503],
    description: "Deletes Telegram bot webhook.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/telegram/start-polling", "Start Telegram Bot Polling (Dev)", {
    auth: "staff",
    permission: "bot.manage",
    expectedStatuses: [200, 400],
    description: "Starts bot long-polling in non-production.",
  }),
  r("11-Admin-Staff-Finance-TMS-Broadcasts", "POST", "/api/v1/telegram/stop", "Stop Telegram Bot (Staff)", {
    auth: "staff",
    permission: "bot.manage",
    description: "Stops running Telegram bot.",
  }),

  // ── 12 - Webhooks ─────────────────────────────────────────────────────────
  r("12-Webhooks", "POST", "/api/v1/telegram/webhook", "Telegram Bot Webhook", {
    auth: "webhook",
    headers: { "x-telegram-bot-api-secret-token": "{{telegramWebhookSecret}}" },
    body: { update_id: 1 },
    expectedStatuses: [200, 401, 503],
    description: "Receives Telegram Bot API updates authenticated by X-Telegram-Bot-Api-Secret-Token.",
  }),
  r("12-Webhooks", "POST", "/api/v1/webhooks/telebirr", "Telebirr Payment Webhook", {
    auth: "webhook",
    body: {
      merch_order_id: "TEST-ORDER-001",
      trade_status: "Completed",
      total_amount: "100.00",
      trans_currency: "ETB",
      sign: "invalid-signature-placeholder",
    },
    expectedStatuses: [200, 400, 401],
    description: "Receives Telebirr payment callback (RSA-PSS body signature over raw bytes).",
  }),
  r("12-Webhooks", "POST", "/api/v1/webhooks/cbe", "CBE Birr Payment Webhook", {
    auth: "webhook",
    headers: { "x-cbe-signature": "{{cbeWebhookSignature}}" },
    body: {
      transaction_id: "CBE-TX-001",
      status: "SUCCESS",
    },
    expectedStatuses: [200, 400, 401],
    description: "Receives CBE Birr payment callback (HMAC header signature over raw bytes).",
  }),
];
