/**
 * Routes that carry NO JWT guard ON PURPOSE.
 *
 * Distinct from `publicRoutes.ts`:
 *   - `BASELINE_PUBLIC_ROUTES` is behavioural — verified by replaying the route
 *     with no token and observing a 2xx.
 *   - this set is structural — verified by inspecting the handler chain and
 *     confirming there is deliberately no `requireAuth`.
 *
 * The plan calls this the "explicit allowlist (webhook, health, auth
 * endpoints)". It exists because "no requireAuth in the chain" is not by itself
 * a finding: the sign-in endpoints cannot require a session, and the payment and
 * Telegram webhooks authenticate with a signature or a shared secret instead of
 * a bearer token. What matters is that each of those mechanisms is real, which
 * is checked by the replay and by tests/webhook-auth.test.ts.
 *
 * `scripts/route-audit.ts --check` fails on any route that has no guard, is not
 * listed here, and is not in the committed route baseline — i.e. a NEW
 * unauthenticated route.
 */
export const UNAUTHENTICATED_BY_DESIGN: ReadonlySet<string> = new Set([
  // ── The authentication surface itself ────────────────────────────────────
  // These are how a caller obtains a session in the first place. They are
  // protected by rate limiting and credential verification, not by a session.
  "POST /api/v1/auth/register",
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/refresh",
  "POST /api/v1/auth/reset-password",
  "POST /api/v1/auth/reset-password-request",
  "POST /api/v1/auth/oauth/google",
  "POST /api/v1/auth/oauth/apple",
  "POST /api/v1/auth/oauth/facebook",
  "POST /api/v1/auth/telegram",
  "POST /api/v1/auth/telegram/code",
  "POST /api/v1/auth/telegram/miniapp",
  "POST /api/v1/auth/telegram/miniapp/register",
  "POST /api/v1/auth/telegram/widget",

  // ── Onboarding verification ──────────────────────────────────────────────
  // The OTP step of registration happens BEFORE the account exists, so these
  // cannot require a session. They are protected by rate limiting and by the
  // code itself, and they never reveal whether an address or a number is
  // already registered.
  "POST /api/v1/auth/phone/code",
  "POST /api/v1/auth/phone/verify",
  "POST /api/v1/auth/email/code",
  "POST /api/v1/auth/email/verify",
  // Capability discovery: which channels can deliver. Booleans only.
  "GET /api/v1/auth/verification/channels",

  // ── Inbound webhooks: authenticated by signature, not by session ─────────
  // Telegram: X-Telegram-Bot-Api-Secret-Token, constant-time compared.
  "POST /api/v1/telegram/webhook",
  // Telebirr: HMAC over the RAW body, which is why these routers are mounted
  // before express.json().
  "POST /api/v1/webhooks/telebirr",
  // CBE: shared-secret header check.
  "POST /api/v1/webhooks/cbe",

  // ── Public profile photos ────────────────────────────────────────────────
  // An <img> on a signed-out public profile page cannot send a bearer token.
  // The id is random and the response is the photo the profile already shows;
  // there is no account detail to disclose. Unknown ids answer 404, so the
  // route cannot be used to probe for accounts either.
  "GET /api/v1/users/avatars/:avatarId",

  // ── Public profile studio media ──────────────────────────────────────────
  // Uploaded portfolio and cover images rendered by a published profile.
  // Immutable random ids, public content only, unknown ids answer 404.
  "GET /api/v1/users/studio/media/:mediaId",

  // ── Health probes ────────────────────────────────────────────────────────
  "GET /health",
  "GET /api/v1/telegram/health",
]);
