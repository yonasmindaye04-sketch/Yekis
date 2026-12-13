// === IMPORTS ===
import { hashPassword, verifyPassword } from "../../lib/password";
import { SignJWT, jwtVerify } from "jose";
import { randomBytes, createHash } from "crypto";
import type { RegisterInput, LoginInput, UserRole } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { Prisma } from "@prisma/client";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { env } from "../../config/env.js";
import { track } from "../../lib/engagement/events.js";
import { sendPasswordResetEmail } from "../../lib/email/email.service.js";
import type { AuthMethod } from "./auth-methods.js";
import { hasRecentVerifiedCode } from "./phone-verification.service.js";
import { withPlaceholderPhone } from "./identity.js";
import {
  hasRecentVerifiedEmailCode,
  normalizeEmail,
} from "./email-verification.service.js";

const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshSecret = new TextEncoder().encode(env.JWT_REFRESH_SECRET);

// === MAIN FUNCTIONS ===
export class AgeRestrictionError extends Error {}
export class DuplicateUserError extends Error {}
export class PhoneInUseError extends Error {}
export class InvalidCredentialsError extends Error {}
export class InvalidTokenError extends Error {}

/**
 * A real Argon2id hash of a value nobody knows, used to keep the "no such
 * account" login path as expensive as the "wrong password" one.
 *
 * Both paths return the same body, but without this the missing-account path
 * skipped Argon2 entirely and answered in a fraction of the time (measured
 * ~20 ms vs ~38 ms locally). That difference is a reliable account-enumeration
 * oracle: an attacker submits a candidate address and learns from the latency
 * alone whether it is registered, without ever guessing a password. The login
 * limiter caps the sample rate but does not remove the signal.
 *
 * Computed lazily and cached: hashing at module load would add ~50 ms to every
 * cold start for a value used only on a miss.
 */
let dummyPasswordHash: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword(randomBytes(32).toString("hex"));
  return dummyPasswordHash;
}

/**
 * Spend the same Argon2 work an existing account would have spent, and always
 * report "no match". Used only where there is no stored hash to check.
 */
async function burnPasswordVerification(password: string): Promise<void> {
  try {
    await verifyPassword(await getDummyPasswordHash(), password);
  } catch {
    // Never surface anything: the caller only needs the time it took.
  }
}

async function getSessionVersion(userId: string): Promise<number> {
  try {
    const rows = await prisma.$queryRaw<Array<{ sessionVersion: number }>>(
      Prisma.sql`SELECT "sessionVersion" FROM "User" WHERE id = ${userId}`,
    );
    return rows[0]?.sessionVersion ?? 0;
  } catch (err) {
    // The additive migration may be applied after the application starts.
    // Keep authentication available during that rollout; once the column is
    // present, the version check is enforced normally.
    logger.warn({ err }, "Session-version column unavailable; using version 0");
    return 0;
  }
}

function calculateAge(dob: Date): number {
  const diff = Date.now() - dob.getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24 * 365.25));
}

/**
 * Revokes every live session for a user by bumping `sessionVersion`.
 *
 * Both access and refresh tokens carry the version they were minted at, and
 * `requireAuth` / `refreshSession` compare it against the stored value. One
 * increment therefore retires every outstanding token at once â€” access tokens
 * on their next request, refresh tokens on their next refresh.
 *
 * This is the only revocation primitive in the system, and it is deliberately
 * coarse: it cannot end one session without ending all of them. That is the
 * right trade for a shared or suspected-compromised machine (a user clicking
 * "log out" expects the next person at the keyboard to be logged out), but it
 * does mean a logout on a phone also signs the user out of their laptop. A
 * per-`sid` denylist would be the fix if per-device logout is ever needed.
 */
export async function revokeAllSessions(userId: string): Promise<number> {
  const rows = await prisma.$executeRaw`
    UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1 WHERE id = ${userId}
  `;
  logger.info({ userId, rows }, "Revoked all sessions for user");
  return rows;
}

/** Ends the caller's session. See `revokeAllSessions` for the semantics. */
export async function logoutSession(userId: string): Promise<void> {
  await revokeAllSessions(userId);
}

/**
 * Account-type transition handler.
 *
 * Members register as CLIENT, FREELANCER or BOTH. Registration is the only
 * point at which we historically asked "what do you want to do on Yekis?", and
 * a member who signs up as a client because they have one job to post should
 * not have to abandon that account to take work the next month. This endpoint
 * is the deliberate answer: the same account can move between roles without a
 * re-registration.
 *
 * What it does NOT do:
 *  - Move historical contracts/jobs between roles. A contract is recorded
 *    against the role the user held when the contract was created; switching
 *    role later never retroactively rebinds that data.
 *  - Skip step-up. The route is mounted behind `requireFreshAuth` so a
 *    shoulder-surf cannot change the role on an unattended tab.
 *  - Bump `sessionVersion`. The current session still represents the same
 *    account, and the new tokens re-stamp `role` so the very next request
 *    reads the new value from the JWT.
 */
export async function switchUserRole(
  userId: string,
  newRole: UserRole,
): Promise<{
  from: UserRole;
  to: UserRole;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isSuspended: true },
  });
  if (!user) throw new Error("USER_NOT_FOUND");
  if (user.isSuspended) {
    throw new Error("ACCOUNT_SUSPENDED");
  }
  if (user.role === newRole) {
    // Switching to the role you already hold is a no-op, not an error: a
    // double-tap of the button should not write an audit row that suggests
    // an action took place when none did.
    return { from: user.role, to: user.role };
  }

  await prisma.user.update({
    where: { id: userId },
    data: { role: newRole },
  });

  await recordAuditEvent({
    userId,
    eventType: "USER_ROLE_SWITCHED",
    entityType: "User",
    entityId: userId,
    metadata: { from: user.role, to: newRole },
  });

  logger.info({ userId, from: user.role, to: newRole }, "Member switched account type");
  return { from: user.role, to: newRole };
}

export async function registerUser(input: RegisterInput) {
  const dob = new Date(input.dateOfBirth);

  // Contractual-capacity gate â€” confirmed with counsel in Phase 0.
  if (calculateAge(dob) < env.MINIMUM_CONTRACTING_AGE) {
    throw new AgeRestrictionError(
      `Must be at least ${env.MINIMUM_CONTRACTING_AGE} years old to register.`,
    );
  }

  // Hash before the uniqueness lookup so a duplicate registration costs the
  // same Argon2 work as a new one. The route now returns an identical response
  // either way; keeping the timing close removes the remaining oracle.
  const passwordHash = await hashPassword(input.password);

  // The canonical form of the address: lower-cased and trimmed.
  //
  // Every other path that touches `User.email` already uses this form — the
  // login lookup lower-cases it, the OAuth path lower-cases it, and the email
  // OTP proof is issued and looked up against it. Storing the address as it
  // was typed would put the row outside every one of those lookups: an
  // account registered as `Alice@Example.com` could not sign in, because
  // login searches for `alice@example.com`.
  //
  // That is not hypothetical. The onboarding step proves the address and then
  // creates the account with the address exactly as the form held it, so a
  // mixed-case address produced an account that was created, marked
  // email-verified, and then refused its own password at the sign-in that
  // immediately followed. Because the account existed by then, every retry
  // hit the duplicate path and failed the same way — a permanent lockout.
  //
  // The address is stored in this form, and the duplicate check matches it
  // case-insensitively so the same mailbox cannot end up with two accounts.
  const canonicalEmail = normalizeEmail(input.email);

  // The two collisions are not the same event, and reporting them as one is
  // what made a registration silently disappear.
  //
  // An EMAIL collision is recoverable: the account exists, so the next step
  // is to sign in with it. The route answers 202 either way, so nothing about
  // the account is disclosed.
  //
  // A PHONE collision with a NEW email is not recoverable through this
  // endpoint: the email has just been proven, but no account can be created
  // for it, so the address never becomes an account and every retry fails the
  // same way. The route answers 202 for this case too (the alternative was a
  // phone-number enumeration oracle), so the dead-end is handled by support
  // out of band rather than by telling an anonymous caller that a number is
  // registered to somebody on the platform.
  //
  // The two errors stay distinct internally because they are not the same
  // event: an email collision means "sign in instead", a phone collision means
  // "the account cannot be created at all". Both reach the route, which logs
  // them for operators and returns the same generic body to the caller.
  const emailTaken = await prisma.user.findFirst({
    where: { email: { equals: canonicalEmail, mode: "insensitive" } },
  });
  if (emailTaken) {
    throw new DuplicateUserError("Email already registered.");
  }

  const phoneTaken = input.phone
    ? await prisma.user.findFirst({
        where: { phone: input.phone },
      })
    : null;
  if (phoneTaken) {
    throw new PhoneInUseError("Phone number already registered.");
  }

  // The OTP was verified while the account did not exist yet, so this is where
  // the proof attaches. Bounded by the code's own lifetime: a number proven
  // weeks ago says nothing about who is registering now.
  const phoneVerifiedAt =
    input.phone && (await hasRecentVerifiedCode(input.phone))
      ? new Date()
      : null;

  // The same adoption for the email address.
  //
  // `email` is the login identifier and the destination of every transactional
  // mail, so an account whose address was never proven is an account anybody
  // can register over and then lock the real owner out of. The proof is
  // attached here rather than demanded at the route, which keeps the
  // enumeration-safe "202 for new and duplicate alike" contract intact.
  const emailProven = await hasRecentVerifiedEmailCode(input.email);
  const emailVerifiedAt = emailProven ? new Date() : null;

  const createWithPhone = (phone: string) =>
    prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: canonicalEmail,
          phone,
          phoneVerifiedAt,
          emailVerified: emailProven,
          emailVerifiedAt,
          passwordHash,
          // Marks the account as password-owned: a later social sign-in that
          // merely matches this email must not be merged into it.
          passwordSetAt: new Date(),
          role: input.role,
          languagePreference: input.languagePreference,
          dateOfBirth: dob,
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
          wallet: { create: { balanceMinor: 0 } },
          consents: {
            // Master Design Â§12.2: granular, unbundled consent â€” two purposes
            // are legally required (no opt-out), three are optional opt-ins
            // recorded individually with timestamps (PDPP Arts. 8 & 11).
            create: [
              {
                purpose: "kyc_data_processing",
                granted: input.consents.kycDataProcessing,
              },
              {
                purpose: "financial_data_processing",
                granted: input.consents.financialDataProcessing,
              },
              {
                purpose: "platform_notifications",
                granted: input.consents.platformNotifications,
              },
              {
                purpose: "marketing_communications",
                granted: input.consents.marketingCommunications,
              },
              { purpose: "analytics", granted: input.consents.analytics },
            ],
          },
        },
      });
      return created;
    });

  // An account created from an address alone has no number to be the payout
  // destination, so it is given the reserved placeholder block — the same
  // answer the federated sign-ins give (Google, Apple, Facebook, Telegram all
  // hand out no number). `User.phone` is a non-null unique column, so there
  // is no way to leave it empty, and the placeholder is not in an
  // operator-allocated range, so no real subscriber's number is written into
  // the PII store.
  //
  // The placeholder is drawn at random and two accounts can draw the same one,
  // so the create is retried on a unique-constraint violation — the same
  // recovery the federated path uses.
  const user = input.phone
    ? await createWithPhone(input.phone)
    : await withPlaceholderPhone((phone) => createWithPhone(phone));

  await recordAuditEvent({
    userId: user.id,
    eventType: "USER_REGISTERED",
    entityType: "User",
    entityId: user.id,
  });

  // After the transaction has committed. `track` never throws and never blocks
  // the response.
  track({
    userId: user.id,
    role: user.role,
    eventName: "account.registered",
  });

  return user;
}

/**
 * Mints an access/refresh pair.
 *
 * `auth_time` is the Unix time of the last moment a credential was actually
 * presented or proven â€” NOT the time this token was signed. Step-up checks read
 * `auth_time` and must never read `iat`: `iat` moves forward on every silent
 * refresh, so an `iat`-based check would happily pass a session whose owner
 * last typed a password an hour ago and merely left a tab open.
 *
 * `amr` records which methods were exercised in that one credential event.
 * Both claims are copied VERBATIM by refreshSession, so refreshing never counts
 * as re-authentication.
 *
 * `carryOver` is supplied only by refreshSession. Omitting it is what makes
 * this a credential event, which resets auth_time to now.
 */
export async function createAuthTokens(
  user: {
    id: string;
    role: string;
    ucid: string | null;
    staffRole?: string | null;
    sessionVersion?: number;
  },
  amr: AuthMethod[],
  carryOver?: { authTime?: number; sessionIat?: number },
) {
  const now = Math.floor(Date.now() / 1000);
  const authTime = carryOver?.authTime ?? now;
  const sessionIat = carryOver?.sessionIat ?? now;
  const sid = randomBytes(16).toString("base64url");
  const sessionVersion = await getSessionVersion(user.id);

  const accessToken = await new SignJWT({
    role: user.role,
    staffRole: user.staffRole ?? null,
    session_version: sessionVersion,
    sid,
    auth_time: authTime,
    amr,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt(now)
    .setExpirationTime(env.JWT_ACCESS_TTL)
    .sign(accessSecret);

  // The refresh token carries the SAME auth_time/amr so a rotation chain cannot
  // launder a weak factor into a strong-looking session. Its `iat` is the
  // session start, which is what the absolute max-age check below reads.
  const refreshToken = await new SignJWT({ sid, auth_time: authTime, amr, session_version: sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt(sessionIat)
    .setExpirationTime(env.JWT_REFRESH_TTL)
    .sign(refreshSecret);

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, ucid: user.ucid, role: user.role },
  };
}

export function normalizeLoginIdentifier(rawIdentifier: string): {
  email?: string;
  phone?: string;
} {
  const trimmed = rawIdentifier.trim();
  if (trimmed.includes("@")) {
    return { email: trimmed.toLowerCase() };
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("251") && digits.length === 12) {
    return { phone: `+${digits}` };
  }
  if (digits.startsWith("0") && digits.length === 10) {
    return { phone: `+251${digits.slice(1)}` };
  }
  if (digits.startsWith("9") && digits.length === 9) {
    return { phone: `+251${digits}` };
  }
  if (trimmed.startsWith("+")) {
    return { phone: trimmed };
  }
  return {
    phone: digits ? `+251${digits}` : undefined,
    email: trimmed.toLowerCase(),
  };
}

export async function loginUser(input: LoginInput) {
  const rawId = input.identifier || input.email || input.phone || "";
  const normalized = normalizeLoginIdentifier(rawId);

  const orConditions: Array<
    | { email: { equals: string; mode: "insensitive" } }
    | { phone: string }
  > = [];
  if (input.email) {
    orConditions.push({
      email: { equals: input.email.trim().toLowerCase(), mode: "insensitive" },
    });
  }
  if (input.phone) orConditions.push({ phone: input.phone });
  if (normalized.email) {
    orConditions.push({
      email: { equals: normalized.email, mode: "insensitive" },
    });
  }
  if (normalized.phone) orConditions.push({ phone: normalized.phone });

  const user = await prisma.user.findFirst({
    where: {
      OR: orConditions,
    },
  });

  if (!user) {
    // Same cost as a real miss (see burnPasswordVerification). Keep this before
    // the throw so the response time does not reveal which identifiers exist.
    await burnPasswordVerification(input.password);
    throw new InvalidCredentialsError();
  }

  // verifyPassword THROWS on a malformed hash rather than returning false.
  // Legacy/seeded/corrupted rows would otherwise surface as a 500 on the
  // login endpoint, which both misleads the caller and turns a data problem
  // into an availability one. An unverifiable hash is simply not a match.
  let valid = false;
  try {
    valid = await verifyPassword(user.passwordHash, input.password);
  } catch (err) {
    logger.warn(
      { userId: user.id, err },
      "Password hash could not be verified (malformed or unsupported)",
    );
  }
  if (!valid) throw new InvalidCredentialsError();

  if (user.isSuspended) {
    throw new InvalidCredentialsError();
  }

  const result = await createAuthTokens(user, ["pwd"]);

  await recordAuditEvent({
    userId: user.id,
    eventType: "USER_LOGGED_IN",
    entityType: "User",
    entityId: user.id,
  });

  track({ userId: user.id, role: user.role, eventName: "auth.login" });

  return result;
}

export class NoPasswordSetError extends Error {}

/**
 * Re-verifies an already-authenticated user's password to refresh `auth_time`
 * and `amr` for `requireFreshAuth(...)` step-up routes without signing them out.
 */
export async function reauthenticateUser(userId: string, password: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.isSuspended) throw new InvalidCredentialsError();
  if (!user.passwordHash) {
    throw new NoPasswordSetError(
      "This account does not have a password configured. Sign in with password authentication to continue.",
    );
  }

  let valid = false;
  try {
    valid = await verifyPassword(user.passwordHash, password);
  } catch {
    valid = false;
  }
  if (!valid) {
    await recordAuditEvent({
      userId: user.id,
      actorRole: user.staffRole ?? null,
      eventType: "USER_REAUTH_FAILED",
      entityType: "User",
      entityId: user.id,
      metadata: { reason: "invalid_password" },
    });
    throw new InvalidCredentialsError();
  }

  const result = await createAuthTokens(user, ["pwd"]);
  await recordAuditEvent({
    userId: user.id,
    actorRole: user.staffRole ?? null,
    eventType: "USER_REAUTHENTICATED",
    entityType: "User",
    entityId: user.id,
  });

  return result;
}

/**
 * Session refresh â€” exchanges a still-valid refresh token for a fresh
 * access/refresh pair. Added because the refresh token was previously issued
 * at login but never usable (no endpoint consumed it), which forced users to
 * re-authenticate every JWT_ACCESS_TTL (15 minutes by default).
 *
 * The user's suspension status is re-checked on every refresh, so a staff
 * suspension or STR-filed account termination takes effect at the next silent
 * refresh rather than lasting the full refresh window.
 */
export async function refreshSession(refreshToken: string) {
  let userId: string;
  let originalIat: number | undefined;
  let carriedAuthTime: number | undefined;
  let carriedAmr: AuthMethod[] = [];
  let sessionVersion: number | undefined;
  try {
    const { payload } = await jwtVerify(refreshToken, refreshSecret);
    if (typeof payload.sub !== "string") throw new Error("missing sub");
    userId = payload.sub;
    originalIat = payload.iat as number | undefined;
    carriedAuthTime =
      typeof payload.auth_time === "number" ? payload.auth_time : undefined;
    carriedAmr = Array.isArray(payload.amr)
      ? (payload.amr as AuthMethod[])
      : [];
    sessionVersion = typeof payload.session_version === "number" ? payload.session_version : undefined;
  } catch {
    throw new InvalidTokenError("Refresh token is invalid or expired.");
  }

  // A token minted before auth_time existed has no credential timestamp. We do
  // NOT fall back to `iat` â€” that would let a 30-day-old session look freshly
  // authenticated. The session stays usable; step-up simply demands a real
  // sign-in, which is the fail-closed outcome.
  if (carriedAuthTime === undefined) {
    logger.warn(
      { userId },
      "Refresh token predates auth_time claims; step-up will require re-authentication",
    );
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.isSuspended) {
    throw new InvalidTokenError("Session is no longer valid.");
  }

  if (sessionVersion !== undefined && sessionVersion !== await getSessionVersion(user.id)) {
    throw new InvalidTokenError("Session has been revoked. Please log in again.");
  }

  if (originalIat) {
    const isStaff = !!user.staffRole;
    const maxSessionAge = isStaff ? 12 * 60 * 60 : 7 * 24 * 60 * 60; // 12h for staff, 7 days for normal
    if (Math.floor(Date.now() / 1000) - originalIat > maxSessionAge) {
      throw new InvalidTokenError("Session has expired. Please log in again.");
    }
  }

  // Rotation re-signs with auth_time and amr copied UNCHANGED: refreshing is
  // not re-authentication.
  const result = await createAuthTokens(user, carriedAmr, {
    authTime: carriedAuthTime,
    sessionIat: originalIat,
  });

  await recordAuditEvent({
    userId: user.id,
    eventType: "USER_SESSION_REFRESHED",
    entityType: "User",
    entityId: user.id,
  });

  return result;
}

export async function requestPasswordReset(email: string) {
  // The stored address is the canonical one — lower-cased and trimmed — so a
  // lookup by the raw string misses an account whose address was typed with
  // capitals. The person is then told a reset token was sent, nothing is
  // sent, and the recovery path they were told to use is the one thing that
  // does not work. The same defect as the mixed-case registration, in the
  // one place a locked-out person goes looking for a way in.
  const user = await prisma.user.findFirst({
    where: { email: { equals: normalizeEmail(email), mode: "insensitive" } },
  });
  if (!user) {
    // Return early to prevent email enumeration, but simulate success
    return;
  }

  // Generate a secure random token
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");

  // Expire in 1 hour
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

  const resetRow = await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt,
    },
  });

  await recordAuditEvent({
    userId: user.id,
    eventType: "PASSWORD_RESET_REQUESTED",
    entityType: "User",
    entityId: user.id,
  });

  // Dispatch branded transactional email with password reset link and token
  let delivered = false;
  try {
    const result = await sendPasswordResetEmail({
      email,
      name: user.displayName || user.firstName || undefined,
      token,
    });
    delivered = result.success;
    if (!delivered) {
      logger.error(
        { userId: user.id },
        "Password reset email was not delivered - invalidating the token",
      );
    }
  } catch (err) {
    // The logger, not console.error. console.error bypasses pino redaction
    // entirely, so whatever the transport attached to the error went to stdout
    // unscrubbed.
    logger.error({ err, userId: user.id }, "Failed to transmit password reset email");
  }

  if (!delivered) {
    // A token nobody received is not a helpful artefact, it is a live
    // credential sitting in the database for an hour. The user simply requests
    // another. This deliberately does NOT throw: the route answers every request
    // with the same success shape, and turning a delivery failure into an error
    // would turn this endpoint into an account-enumeration oracle.
    await prisma.passwordResetToken
      .delete({ where: { id: resetRow.id } })
      .catch((err: unknown) => {
        logger.error({ err, userId: user.id }, "Failed to invalidate undelivered reset token");
      });
  }
}

export async function resetPassword(token: string, newPassword: string) {
  const tokenHash = createHash("sha256").update(token).digest("hex");

  const resetRecord = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!resetRecord || resetRecord.used || resetRecord.expiresAt < new Date()) {
    throw new InvalidTokenError("Invalid or expired reset token");
  }

  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    // Conditionally claim the bearer token before changing the password. Only
    // one concurrent request can observe count === 1.
    const claimed = await tx.passwordResetToken.updateMany({
      where: {
        id: resetRecord.id,
        used: false,
        expiresAt: { gt: new Date() },
      },
      data: { used: true },
    });
    if (claimed.count !== 1) {
      throw new InvalidTokenError("Invalid or expired reset token");
    }

    await tx.user.update({
      where: { id: resetRecord.userId },
      data: { passwordHash, passwordSetAt: new Date() },
    });

    // Changing the password must kill every existing session.
    //
    // A reset is the documented remedy for "I think someone has my account".
    // Without this bump the attacker's outstanding refresh token keeps minting
    // access tokens for up to JWT_REFRESH_TTL (default 30 days) -- so completing
    // the reset hands the account straight back to whoever triggered it, and
    // the legitimate user has no way to evict them.
    //
    // Inside the transaction on purpose: a revocation that can fail separately
    // from the password change is a revocation that can be skipped.
    await tx.$executeRaw`UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1 WHERE id = ${resetRecord.userId}`;
  });

  await recordAuditEvent({
    userId: resetRecord.userId,
    eventType: "PASSWORD_RESET_COMPLETED",
    entityType: "User",
    entityId: resetRecord.userId,
  });
}

export class PasswordMismatchError extends Error {
  constructor(message = "Current password is incorrect") {
    super(message);
    this.name = "PasswordMismatchError";
  }
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  revokeOtherSessions = true,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      ucid: true,
      role: true,
      staffRole: true,
      passwordHash: true,
      sessionVersion: true,
    },
  });

  if (!user) {
    throw new InvalidCredentialsError("User not found");
  }

  let validCurrent = false;
  try {
    validCurrent = await verifyPassword(user.passwordHash, currentPassword);
  } catch {
    validCurrent = false;
  }

  if (!validCurrent) {
    throw new PasswordMismatchError("Current password is incorrect");
  }

  if (!newPassword || newPassword.length < 10) {
    throw new Error("Password must be at least 10 characters long");
  }

  const passwordHash = await hashPassword(newPassword);

  let updatedUser = user;
  if (revokeOtherSessions) {
    updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordSetAt: new Date(),
        sessionVersion: { increment: 1 },
      },
      select: {
        id: true,
        ucid: true,
        role: true,
        staffRole: true,
        passwordHash: true,
        sessionVersion: true,
      },
    });
  } else {
    updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordSetAt: new Date(),
      },
      select: {
        id: true,
        ucid: true,
        role: true,
        staffRole: true,
        passwordHash: true,
        sessionVersion: true,
      },
    });
  }

  await recordAuditEvent({
    userId,
    eventType: "PASSWORD_CHANGED",
    entityType: "User",
    entityId: userId,
  });

  const tokens = await createAuthTokens(
    {
      id: updatedUser.id,
      ucid: updatedUser.ucid,
      role: updatedUser.role,
      staffRole: updatedUser.staffRole,
      sessionVersion: updatedUser.sessionVersion,
    },
    ["pwd"],
  );

  return tokens;
}

export class PasswordAlreadySetError extends Error {
  constructor(message = "This account already has a password") {
    super(message);
    this.name = "PasswordAlreadySetError";
  }
}

/**
 * Gives a passwordless account its first strong factor.
 *
 * WHY THIS EXISTS
 * Telegram- and OAuth-created accounts store a sentinel hash and leave
 * `passwordSetAt` NULL. `changePassword` needs the CURRENT password, which such
 * an account can never have; `resetPassword` needs a deliverable mailbox, which
 * a Telegram account does not have (`telegram+<id>@yekis.local`). The result was
 * a permanent deadlock: the account could never acquire a strong factor, so it
 * could never pass `requireFreshAuth` — no withdrawal, no role switch, no
 * unlinking of its only credential, and no way to add a second way in.
 *
 * WHAT PROVES THE CALLER
 * A recently authenticated session (`requireRecentAuth`) created by the very
 * credential the account already owns. This ADD a credential; it does not
 * replace one the attacker would have to know, so there is nothing stronger to
 * ask for. Every session revocation is bumped in the same write, exactly like
 * `changePassword`, and the call returns a `["pwd"]` pair so the member is
 * immediately step-up capable.
 *
 * Refuses when a password already exists: that path must present the current
 * password (`changePassword`), which is what stops a stolen session from
 * silently replacing a password the attacker does not know.
 */
export async function setInitialPassword(userId: string, newPassword: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      ucid: true,
      role: true,
      staffRole: true,
      isSuspended: true,
      passwordSetAt: true,
    },
  });

  if (!user) throw new InvalidCredentialsError("User not found");
  if (user.isSuspended) throw new InvalidCredentialsError("Account is suspended");
  if (user.passwordSetAt !== null) {
    throw new PasswordAlreadySetError(
      "This account already has a password. Use change-password with your current password.",
    );
  }

  if (!newPassword || newPassword.length < 10) {
    throw new Error("Password must be at least 10 characters long");
  }

  const passwordHash = await hashPassword(newPassword);

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      passwordSetAt: new Date(),
      // A password set on a session that may have been open for a while must
      // not leave older sessions alive with the weaker credential event.
      sessionVersion: { increment: 1 },
    },
    select: {
      id: true,
      ucid: true,
      role: true,
      staffRole: true,
      sessionVersion: true,
    },
  });

  await recordAuditEvent({
    userId,
    eventType: "PASSWORD_SET_INITIAL",
    entityType: "User",
    entityId: userId,
  });

  return createAuthTokens(
    {
      id: updatedUser.id,
      ucid: updatedUser.ucid,
      role: updatedUser.role,
      staffRole: updatedUser.staffRole,
      sessionVersion: updatedUser.sessionVersion,
    },
    ["pwd"],
  );
}

export async function revokeOtherSessionsAndRefresh(userId: string) {
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
    select: {
      id: true,
      ucid: true,
      role: true,
      staffRole: true,
      sessionVersion: true,
    },
  });

  await recordAuditEvent({
    userId,
    eventType: "SESSIONS_REVOKED",
    entityType: "User",
    entityId: userId,
  });

  const tokens = await createAuthTokens(
    {
      id: updatedUser.id,
      ucid: updatedUser.ucid,
      role: updatedUser.role,
      staffRole: updatedUser.staffRole,
      sessionVersion: updatedUser.sessionVersion,
    },
    ["pwd"],
  );

  return tokens;
}
