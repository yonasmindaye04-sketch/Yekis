// === IMPORTS ===
import { randomInt } from "node:crypto";

/**
 * Shared primitives for federated (Google / Apple / Facebook / Telegram)
 * identity handling.
 *
 * WHY PLACEHOLDER PHONES
 * `User.phone` is a non-null @unique column because escrow payouts, KYC and
 * SMS OTP depend on it. Social providers never hand out a phone number, and
 * we refuse to invent one inside an operator-allocated Ethiopian range
 * (national numbers beginning 7 or 9). Fabricating `+2519...` would mean
 * writing someone else's real subscriber number into our PII store (AML
 * integrity) and could collide with a live subscriber, breaking that
 * person's login with a unique-constraint error.
 *
 * Instead every federated account gets a reserved `+251 0xxxxxxxx` block
 * that no operator is allocated, retried on unique-constraint violation so
 * concurrent signups cannot collide.
 *
 * WHY passwordSetAt
 * Merging a federated identity into an existing account keyed only on email
 * is an account-takeover primitive while email ownership is unverified: an
 * attacker pre-registers `victim@gmail.com` with a password and receives the
 * real account the moment the victim clicks "Continue with Google". So we
 * only auto-merge into accounts that were themselves created by a federated
 * provider (passwordSetAt IS NULL). Password accounts must sign in first and
 * then link the provider from an authenticated session.
 */

// === MAIN FUNCTIONS ===
export class AccountLinkRequiredError extends Error {}

const PLACEHOLDER_PHONE_MAX_ATTEMPTS = 8;

export function buildPlaceholderPhone(): string {
  return `+2510${String(randomInt(0, 1_000_000)).padStart(6, "0")}`;
}

/**
 * True when the stored number is the reserved `+2510…` placeholder rather than
 * a number a person typed.
 *
 * The distinction matters everywhere the number is SHOWN: a placeholder is not
 * a payout destination and must never be presented as one. `User.phone` cannot
 * be null, so "no number on the account" and "a number the platform invented"
 * are the same stored value, and every reader that cares has to ask this
 * question instead of assuming the column holds a real number.
 *
 * Ethiopian mobile numbers begin 7 or 9; `0` is not an operator-allocated
 * prefix, so this cannot collide with a real subscriber.
 */
export function isPlaceholderPhone(phone: string | null | undefined): boolean {
  if (!phone) return true;
  const digits = phone.replace(/\D/g, "");
  return !/^251[79]\d{8}$/.test(digits);
}

export function isUniqueConstraintViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "P2002"
  );
}

/**
 * The columns a P2002 unique-constraint violation actually collided on.
 *
 * Prisma reports the target either as a `string[]` or a single string depending
 * on the connector version. Callers that only know how to recover from ONE of
 * several unique columns (the placeholder phone, for example) must check this,
 * otherwise an email collision is retried as if it were a phone collision —
 * burning the whole retry budget and surfacing a raw P2002 as a 500.
 */
export function uniqueConstraintTargets(err: unknown): string[] {
  const meta = (err as { meta?: { target?: unknown } } | null)?.meta;
  const target = meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === "string") return [target];
  return [];
}

/**
 * Runs `attempt` with a freshly generated placeholder phone, retrying on a
 * unique-constraint violation. The pre-insert race is inherent (two requests
 * can draw the same random number), so recovery is handled by retry rather
 * than by a read-then-write check.
 */
export async function withPlaceholderPhone<T>(
  attempt: (phone: string) => Promise<T>,
): Promise<T> {
  for (let i = 0; i < PLACEHOLDER_PHONE_MAX_ATTEMPTS; i++) {
    const phone = buildPlaceholderPhone();
    try {
      return await attempt(phone);
    } catch (err) {
      const isLast = i === PLACEHOLDER_PHONE_MAX_ATTEMPTS - 1;
      // Only a collision on `phone` is recoverable here. Every other unique
      // column (email, telegramUserId, googleId) means "this account already
      // exists" and must reach the caller as its own error instead of being
      // retried with a new random number and then reported as a 500.
      const targets = uniqueConstraintTargets(err);
      const isPhoneCollision = targets.length === 0 || targets.includes("phone");
      if (isLast || !isUniqueConstraintViolation(err) || !isPhoneCollision) throw err;
    }
  }
  throw new Error("Unreachable: placeholder phone retry loop exhausted.");
}

/**
 * True when the account has a platform password of its own. Such accounts
 * must never be silently claimed by a federated email match.
 */
export function isPasswordOwnedAccount(user: {
  passwordSetAt: Date | null;
}): boolean {
  return user.passwordSetAt !== null;
}

/**
 * Describes why a federated sign-in could not be merged, for audit metadata.
 */
export function accountLinkRequiredMessage(email: string): string {
  return (
    `An account already exists for ${email}. Sign in with your password first, ` +
    `then link this provider from your account settings.`
  );
}