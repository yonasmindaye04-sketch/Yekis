// === IMPORTS ===
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { env, isDevCodeDisclosureAllowed } from "../../config/env.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { track } from "../../lib/engagement/events.js";
import { isUniqueConstraintViolation } from "./identity.js";
import {
  isEmailTransportConfigured,
  sendEmailAddressChangedNoticeEmail,
  sendEmailVerificationCodeEmail,
} from "../../lib/email/email.service.js";

// === TYPES ===
export class EmailCodeNotFoundError extends Error {}
export class EmailCodeExpiredError extends Error {}
export class EmailCodeAttemptsExceededError extends Error {}
export class EmailCodeRateLimitedError extends Error {}
export class EmailCodeDeliveryFailedError extends Error {}
export class EmailCodeInvalidError extends Error {}
/** The address cannot be used (reserved, malformed, or already the account's). */
export class EmailAddressUnusableError extends Error {}
/** The address was proven, but another account already owns it. */
export class EmailAddressInUseError extends Error {}

/**
 * What an email code proves. Each purpose has its own outstanding code, so an
 * onboarding code cannot be redeemed as a different kind of proof, and asking
 * for one kind does not cancel another.
 */
export type EmailCodePurpose = "EMAIL_VERIFICATION";

export interface EmailChallenge {
  /** Only returned in non-production so tests and local dev can read the code. */
  devCode?: string;
  expiresAt: Date;
  retryAfterSec: number;
}

// === CONSTANTS ===
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
/** After this many failures on an address, stop issuing codes to it entirely. */
const MAX_ISSUES_PER_WINDOW = 5;
const ISSUE_WINDOW_MS = 60 * 60 * 1000;

function now(): number {
  return Date.now();
}

/**
 * sha256(salt + code), hex. Salted so one leaked row cannot be tabulated.
 *
 * Deliberately the same construction as `hashCode` in
 * phone-verification.service.ts: both hashes are salted and neither stores the
 * code, so a row lifted from one table cannot be replayed against the other.
 */
export function hashEmailCode(salt: string, code: string): string {
  return createHash("sha256").update(`${salt}:${code}`).digest("hex");
}

/**
 * Length-safe constant-time compare. timingSafeEqual throws on a length
 * mismatch, which would itself leak length, so the lengths are compared first
 * and the result is folded into a boolean without an early return.
 */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Canonical form of an address.
 *
 * Lower-cased and trimmed, so `Alice@Example.com ` and `alice@example.com`
 * are the same account and the same code row. This is the form `User.email`
 * is compared in, so a proof raised against one spelling is found against the
 * other.
 *
 * Only the domain is lower-cased for the local part in the strictest reading
 * of RFC 5321, but in practice every provider treats the local part
 * case-insensitively and the platform's uniqueness constraint is on the whole
 * string. Normalising both halves is what stops a second account being
 * created for the same inbox with a different capitalisation.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * A conservative address shape check.
 *
 * This is a delivery-readiness gate, not a deliverability proof: the code
 * itself is the proof. It rejects the shapes that are certainly undeliverable
 * (no `@`, no domain, a space) so we do not burn a send on them, and it caps
 * the length so a megabyte of text cannot be posted at the mail transport.
 */
export function isDeliverableEmailShape(email: string): boolean {
  if (email.length > 254) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return false;
  return true;
}

/**
 * Addresses that can never receive mail, whatever their shape.
 *
 * `isDeliverableEmailShape` is a shape check, so `telegram+123@yekis.local`
 * passes it — it has an `@`, a domain, and a two-character TLD. That made the
 * "this account has no usable address" guard in the account-verification route
 * unreachable: the platform tried to send a real message to its own internal
 * namespace and answered a delivery failure instead of the truth.
 *
 * `.local` and `.invalid` are reserved by RFC 6761/6762 and never delegate, so
 * anything ending in them is an internal label, not a mailbox.
 */
export function isReservedEmailAddress(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return true;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return (
    domain === "local" ||
    domain.endsWith(".local") ||
    domain === "invalid" ||
    domain.endsWith(".invalid")
  );
}

// === MAIN FUNCTIONS ===

/**
 * Issues a fresh code for an address, replacing any outstanding one.
 *
 * The previous outstanding challenge is deleted first so an earlier code
 * cannot be used after a resend.
 */
export async function requestEmailCode(params: {
  email: string;
  userId?: string | null;
  purpose?: EmailCodePurpose;
  /** Shown to the recipient so they can tell what the code is for. */
  purposeLabel?: string;
}): Promise<EmailChallenge> {
  const email = normalizeEmail(params.email);
  const purpose = params.purpose ?? "EMAIL_VERIFICATION";

  if (!isDeliverableEmailShape(email)) {
    throw new EmailCodeInvalidError("Enter a valid email address.");
  }

  // An unauthenticated signup code is issued for a registered address exactly
  // like any other address. Refusing it told an anonymous caller that the
  // address already has an account, which is the same enumeration oracle the
  // registration endpoint was changed to close. The code proves control of the
  // inbox, not the existence of an account: `registerUser` still refuses the
  // duplicate, so the caller learns nothing and cannot create a second account
  // for the same address.
  //
  // Throttle by address AND purpose. Without this, anyone can burn a target's
  // mail quota.
  const issuesSince = await prisma.emailVerificationCode.count({
    where: { email, purpose, createdAt: { gte: new Date(now() - ISSUE_WINDOW_MS) } },
  });
  if (issuesSince >= MAX_ISSUES_PER_WINDOW) {
    throw new EmailCodeRateLimitedError(
      "Too many codes requested for this address. Try again in an hour.",
    );
  }

  const existing = await prisma.emailVerificationCode.findFirst({
    where: { email, purpose, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (existing && now() - existing.createdAt.getTime() < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil(
      (RESEND_COOLDOWN_MS - (now() - existing.createdAt.getTime())) / 1000,
    );
    throw new EmailCodeRateLimitedError(
      `Wait ${wait}s before requesting another code.`,
    );
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  const expiresAt = new Date(now() + CODE_TTL_MS);

  const row = await prisma.$transaction(async (tx) => {
    // Replacing inside one transaction is what makes "one outstanding code per
    // address" true. Prisma 5.22 cannot express a partial unique index and
    // adding it with raw SQL alone would make the migrated schema diverge from
    // schema.prisma (db:check-fresh compares the two and would fail), so the
    // rule is enforced here instead — the same way the phone-code service does
    // it. The check is inside the transaction so a concurrent second send
    // cannot slip a row in between the delete and the insert.
    await tx.emailVerificationCode.deleteMany({
      where: { email, purpose, verifiedAt: null },
    });

    const created = await tx.emailVerificationCode.create({
      data: {
        email,
        userId: params.userId ?? null,
        purpose,
        codeHash: hashEmailCode(salt, code),
        salt,
        expiresAt,
      },
    });

    // Belt and braces: if anything else inserted an open row for this address
    // while we were working, the oldest is discarded so only the newest code
    // is ever live. An older live code is the thing an attacker would replay.
    const stillOpen = await tx.emailVerificationCode.findMany({
      where: { email, purpose, verifiedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (stillOpen.length > 1) {
      await tx.emailVerificationCode.deleteMany({
        where: { id: { in: stillOpen.slice(1).map((r) => r.id) } },
      });
    }

    return created;
  });

  const { sent } = await deliverVerificationCode({
    email,
    code,
    purposeLabel: params.purposeLabel,
  });

  if (!sent) {
    // Do not leave a live code behind that the user could never receive, and do
    // not report success for a message that was not delivered.
    await prisma.emailVerificationCode.delete({ where: { id: row.id } });
    throw new EmailCodeDeliveryFailedError(
      "Could not send an email to that address. Check it and try again.",
    );
  }

  logger.info({ email, purpose }, "Email verification code issued");

  return {
    // Never leak the code outside development. The old rule was
    // `!== "production"`, which included the publicly reachable staging host
    // — where the code was returned in the response body. See
    // `isDevCodeDisclosureAllowed` in config/env.ts.
    ...(isDevCodeDisclosureAllowed() ? { devCode: code } : {}),
    expiresAt,
    retryAfterSec: Math.ceil(RESEND_COOLDOWN_MS / 1000),
  };
}

/**
 * Checks a submitted code.
 *
 * Deliberately says nothing about whether the address is registered anywhere:
 * "that address has no account" is an account-enumeration oracle.
 */
export async function verifyEmailCode(params: {
  email: string;
  code: string;
  userId?: string | null;
  purpose?: EmailCodePurpose;
}): Promise<{ verified: true }> {
  const email = normalizeEmail(params.email);
  const submitted = params.code.trim();
  const purpose = params.purpose ?? "EMAIL_VERIFICATION";

  const row = await prisma.emailVerificationCode.findFirst({
    where: { email, purpose, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!row) {
    // Same shape of error as a wrong code, on purpose.
    throw new EmailCodeNotFoundError("That code is not valid.");
  }
  if (row.expiresAt.getTime() < now()) {
    throw new EmailCodeExpiredError("That code has expired. Request a new one.");
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new EmailCodeAttemptsExceededError(
      "Too many incorrect attempts. Request a new code.",
    );
  }

  const expected = row.codeHash;
  const actual = hashEmailCode(row.salt, submitted);
  const ok = safeEqual(expected, actual);

  if (!ok) {
    await prisma.emailVerificationCode.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 } },
    });
    throw new EmailCodeInvalidError("That code is not valid.");
  }

  // A code issued to one account must not verify another.
  if (row.userId && params.userId && row.userId !== params.userId) {
    throw new EmailCodeInvalidError("That code is not valid.");
  }

  const verifiedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.emailVerificationCode.update({
      where: { id: row.id },
      data: { verifiedAt, attempts: { increment: 1 } },
    });

    // Record the outcome on the account.
    //
    // Only when there IS an account to mark. The primary case is registration,
    // where the user does not exist yet; `registerUser` picks the proof up
    // from this same row instead.
    //
    // Conditional on `email` so a verification for one address can never mark a
    // *different* address on the same account as verified.
    if (params.userId) {
      await tx.user.updateMany({
        where: {
          id: params.userId,
          // The stored address may have been registered with a different
          // capitalisation, so this cannot be an exact match: `equals` is
          // case-sensitive on PostgreSQL, and an exact match would silently
          // update nothing while the endpoint answered `verified: true`.
          email: { equals: email, mode: "insensitive" },
        },
        data: { emailVerified: true, emailVerifiedAt: verifiedAt },
      });
    }
  });

  // After the transaction: the account's address is now proven.
  if (params.userId) {
    track({ userId: params.userId, eventName: "email.verified" });
  }

  return { verified: true };
}

/**
 * Whether an address was proven before this moment.
 *
 * Used by registration, where the code is verified while the account still does
 * not exist. A code older than `maxAgeMs` no longer counts: proving control of
 * an address weeks before creating the account says little about who is
 * sitting at the keyboard now.
 */
export async function hasRecentVerifiedEmailCode(
  email: string,
  maxAgeMs = CODE_TTL_MS,
  purpose: EmailCodePurpose = "EMAIL_VERIFICATION",
): Promise<boolean> {
  const row = await prisma.emailVerificationCode.findFirst({
    where: {
      email: normalizeEmail(email),
      purpose,
      verifiedAt: { not: null, gte: new Date(now() - maxAgeMs) },
    },
    orderBy: { verifiedAt: "desc" },
    select: { verifiedAt: true },
  });
  return row !== null;
}

// ---------------------------------------------------------------------------
// Attaching a real address to an account that does not have one.
//
// WHY THIS EXISTS
// Federated accounts are created with a reserved internal address
// (`telegram+<id>@yekis.local`). That address can never receive mail, so the
// account can never use password reset, never verify an email, and — for the
// Google link — can never match the Google address, because `linkGoogleToUser`
// requires the provider address to equal the account address. The member is
// permanently unreachable through every recovery channel the platform has.
//
// The flow is the same proof the platform already trusts: an OTP sent to the
// address being claimed. The address is read from the REQUEST here (unlike the
// account-verification pair, which verifies the stored address) because the
// whole point is to replace a placeholder. The code is bound to the account, so
// a code issued to one member cannot be redeemed by another.
//
// Nothing is merged. If the proven address already belongs to a different
// account, the change is refused with `EMAIL_IN_USE` — the caller has just
// proved control of the mailbox, so telling them an account exists there is not
// an enumeration oracle, and silently merging two accounts is exactly what the
// no-auto-merge rule forbids.
// ---------------------------------------------------------------------------

export async function startAccountEmailAddressChange(params: {
  userId: string;
  email: string;
}): Promise<EmailChallenge & { email: string }> {
  const email = normalizeEmail(params.email);
  if (!isDeliverableEmailShape(email) || isReservedEmailAddress(email)) {
    throw new EmailAddressUnusableError(
      "Enter an email address that can receive mail.",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true, emailVerified: true },
  });
  if (!user) throw new EmailAddressUnusableError("Account not found.");

  if (normalizeEmail(user.email) === email && user.emailVerified) {
    throw new EmailAddressUnusableError(
      "This address is already verified on your account.",
    );
  }

  const challenge = await requestEmailCode({
    email,
    userId: user.id,
    purposeLabel: "Confirm your new Yekis email address",
  });
  return { ...challenge, email };
}

export async function confirmAccountEmailAddressChange(params: {
  userId: string;
  email: string;
  code: string;
}): Promise<{ email: string }> {
  const email = normalizeEmail(params.email);
  if (!isDeliverableEmailShape(email) || isReservedEmailAddress(email)) {
    throw new EmailAddressUnusableError(
      "Enter an email address that can receive mail.",
    );
  }

  // Verifies the code, the purpose and the account binding in one call. A code
  // issued to a different account (or never issued) is the same INVALID_CODE
  // shape as a wrong digit.
  await verifyEmailCode({
    email,
    code: params.code,
    userId: params.userId,
  });

  const owner = await prisma.user.findFirst({
    where: {
      email: { equals: email, mode: "insensitive" },
      id: { not: params.userId },
    },
    select: { id: true },
  });
  if (owner) {
    throw new EmailAddressInUseError(
      "An account already uses this address. Sign in to that account and link this one to it instead.",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true },
  });
  if (!user) throw new EmailAddressUnusableError("Account not found.");

  try {
    await prisma.user.update({
      where: { id: params.userId },
      data: {
        email,
        emailVerified: true,
        emailVerifiedAt: new Date(),
      },
    });
  } catch (err) {
    // Another account claimed the address between the check and the write.
    if (isUniqueConstraintViolation(err)) {
      throw new EmailAddressInUseError(
        "An account already uses this address. Sign in to that account and link this one to it instead.",
      );
    }
    throw err;
  }

  await recordAuditEvent({
    userId: params.userId,
    eventType: "ACCOUNT_EMAIL_CHANGED",
    entityType: "User",
    entityId: params.userId,
    metadata: { addressChanged: normalizeEmail(user.email) !== email },
  });

  // Notify the OLD address. The notice is the only way the real owner learns
  // that recovery was redirected; it must not fail the request (the member has
  // already proved the new address), so it is fire-and-forget and logged.
  const previousEmail = normalizeEmail(user.email);
  if (
    previousEmail !== email &&
    isDeliverableEmailShape(previousEmail) &&
    !isReservedEmailAddress(previousEmail)
  ) {
    void sendEmailAddressChangedNoticeEmail({
      email: previousEmail,
      newEmail: email,
    }).catch((err) => {
      logger.warn({ err }, "Could not send email-address-changed notice");
    });
  }

  return { email };
}

/**
 * Test/maintenance helper: clear outstanding challenges for an address.
 */
export async function clearEmailChallenges(
  email: string,
  purpose: EmailCodePurpose | "ALL" = "EMAIL_VERIFICATION",
): Promise<number> {
  const { count } = await prisma.emailVerificationCode.deleteMany({
    where: {
      email: normalizeEmail(email),
      verifiedAt: null,
      ...(purpose === "ALL" ? {} : { purpose }),
    },
  });
  return count;
}

/**
 * Whether SMTP is actually configured.
 *
 * `sendEmail` only builds a transport when all three credentials are present.
 * This is the same question, asked without side effects.
 */
export function isSmtpConfigured(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

/**
 * Whether the platform can actually deliver a code right now.
 *
 * Used by the onboarding UI's channel discovery: on a host with no mail
 * transport the email step would 503, and on a host with no SMS key the
 * phone step would 503. Returning booleans derived from the configuration is
 * the same shape as `GET /auth/oauth/providers` and reveals nothing about any
 * account.
 *
 * The answer is the CONFIGURATION, never the environment name. The old
 * implementation returned true for anything that was not production, so the
 * live staging host - which has no mail transport at all - advertised email
 * as available and the onboarding step dead-ended at the first request.
 * "Not production" is not a delivery capability.
 *
 * A host that has no mail transport is only able to "deliver" a code in
 * development or in the test suite, where the code is handed back to the
 * caller that asked for it.
 */
export function isEmailDeliveryConfigured(): boolean {
  // Any transport that can carry the message: the SMTP host, or the Brevo
  // HTTPS API. The question is "can this host send mail", not "is this host
  // SMTP", because a host with only a Brevo key can deliver perfectly well.
  if (isEmailTransportConfigured()) return true;
  return isDevCodeDisclosureAllowed();
}

/**
 * Delivers the code.
 *
 * WHY THE FALLBACK EXISTS, AND WHERE IT STOPS
 * A developer machine with no SMTP credentials still has to be able to test
 * the onboarding flow, so the code is printed to the terminal there (and in
 * the test suite). That affordance is deliberately confined to
 * `development` and `test`.
 *
 * It used to cover every non-production environment, which meant the public
 * staging host printed codes to its log and - because `sendEmail` also
 * refused to pretend outside development - the code was handed to the caller
 * in the response body as well. A host that is reachable by the public must
 * not be able to produce a deliverable code without a mail transport, so
 * here the row is deleted and the caller is told the message was not sent.
 *
 * In production there has never been a fallback: a missing SMTP configuration
 * is a misconfiguration and the caller is told the message was not delivered.
 */
async function deliverVerificationCode(params: {
  email: string;
  code: string;
  purposeLabel?: string;
}): Promise<{ sent: boolean }> {
  const result = await sendEmailVerificationCodeEmail({
    email: params.email,
    code: params.code,
    purposeLabel: params.purposeLabel,
  });
  if (result.success) return { sent: true };

  // A transport is configured but the send failed: a real delivery failure
  // (an unverified sender, a breached quota, an unreachable mail server).
  // Report it; do not paper over a broken transport.
  if (isEmailTransportConfigured()) return { sent: false };

  // No transport, and this is not a developer machine or the test suite:
  // there is no way to deliver the code, so the code is not delivered.
  if (!isDevCodeDisclosureAllowed()) return { sent: false };

  // No transport, development or test only: print the code to the server log so
  // a developer can complete the flow.
  //
  // Deliberately NOT logged through `logger`: the logger redacts every key
  // named `code` (it is a one-time code, and redaction is the right default).
  // This mirrors the development-only fallback in lib/email/email.service.ts.
  // eslint-disable-next-line no-console
  console.log(
    `\n================== [DEV - NOT SENT] EMAIL OTP ==================\n` +
      `To: ${params.email}\n` +
      `Code: ${params.code}\n` +
      `No mail transport is configured on this host, so the code was not delivered by mail.\n` +
      `===============================================================\n`,
  );
  return { sent: true };
}
