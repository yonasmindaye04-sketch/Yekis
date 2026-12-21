// === IMPORTS ===
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { isDevCodeDisclosureAllowed } from "../../config/env.js";
import { sendSms } from "../notifications/sms.client.js";
import { sendVerificationCodeViaTelegram } from "../notifications/telegram.client.js";
import { track } from "../../lib/engagement/events.js";

// === TYPES ===
export class PhoneCodeNotFoundError extends Error {}
export class PhoneCodeExpiredError extends Error {}
export class PhoneCodeAttemptsExceededError extends Error {}
export class PhoneCodeRateLimitedError extends Error {}
export class PhoneCodeDeliveryFailedError extends Error {}
export class PhoneCodeInvalidError extends Error {}
/**
 * The code was real, but it was issued for a different number than the one on
 * the signed-in account. Nothing was stamped; saying "verified" here is how an
 * account ended up advertising a number it had never proven.
 */
export class PhoneNumberMismatchError extends Error {}
/**
 * The code was issued to a signed-in account, but this request arrived without
 * a session. It cannot mark anything, so it must not report success.
 */
export class PhoneSessionExpiredError extends Error {}

/**
 * What a code proves. Each purpose has its own outstanding code, so the
 * "one live code per number" rule cannot be used to cancel a pending
 * withdrawal approval by asking for a phone-verification code.
 */
export type PhoneCodePurpose = "PHONE_VERIFICATION" | "WITHDRAWAL";

export interface PhoneChallenge {
  /** Only returned in non-production so tests and local dev can read the code. */
  devCode?: string;
  expiresAt: Date;
  retryAfterSec: number;
  /**
   * Which channel actually delivered the code. 'sms' when SMSEthiopia was
   * used, 'telegram' when the bot was the fallback, 'dev' when neither is
   * configured and the code lands in the server log (non-production only).
   */
  channel?: "sms" | "telegram" | "dev";
}

// === CONSTANTS ===
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
/** After this many failures on a number, stop issuing codes to it entirely. */
const MAX_ISSUES_PER_WINDOW = 5;
const ISSUE_WINDOW_MS = 60 * 60 * 1000;

function now(): number {
  return Date.now();
}

/** sha256(salt + code), hex. Salted so one leaked row cannot be tabulated. */
export function hashCode(salt: string, code: string): string {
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

/** Ethiopian numbers in the form the platform stores: +251 followed by 9 digits. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("251") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("0") && digits.length === 10) return `+251${digits.slice(1)}`;
  if (digits.startsWith("9") && digits.length === 9) return `+251${digits}`;
  return raw.trim();
}

// === MAIN FUNCTIONS ===

/**
 * Issues a fresh code for a number, replacing any outstanding one.
 *
 * The previous outstanding challenge is deleted first so the partial unique
 * index is satisfied and so an earlier code cannot be used after a resend.
 */
export async function requestPhoneCode(params: {
  phone: string;
  userId?: string | null;
  purpose?: PhoneCodePurpose;
  /**
   * Overrides the SMS wording. `{code}` is replaced with the code.
   *
   * A code that approves a payout must say so — "your verification code" gives
   * the holder of the phone no way to tell an approving message from a login
   * message, which is exactly the confusion that gets someone phished into
   * approving a payout.
   */
  message?: string;
}): Promise<PhoneChallenge> {
  const phone = normalizePhone(params.phone);
  const purpose = params.purpose ?? "PHONE_VERIFICATION";

  if (!/^\+251[1-9]\d{8}$/.test(phone)) {
    throw new PhoneCodeInvalidError("Enter a valid Ethiopian mobile number.");
  }

  // Throttle by number AND purpose. Without this, anyone can burn a target's
  // SMS quota.
  const issuesSince = await prisma.phoneVerificationCode.count({
    where: { phone, purpose, createdAt: { gte: new Date(now() - ISSUE_WINDOW_MS) } },
  });
  if (issuesSince >= MAX_ISSUES_PER_WINDOW) {
    throw new PhoneCodeRateLimitedError(
      "Too many codes requested for this number. Try again in an hour.",
    );
  }

  const existing = await prisma.phoneVerificationCode.findFirst({
    where: { phone, purpose, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (existing && now() - existing.createdAt.getTime() < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil(
      (RESEND_COOLDOWN_MS - (now() - existing.createdAt.getTime())) / 1000,
    );
    throw new PhoneCodeRateLimitedError(
      `Wait ${wait}s before requesting another code.`,
    );
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  const expiresAt = new Date(now() + CODE_TTL_MS);

  if (existing) {
    // Already replaced transactionally above; nothing to do here.
    void existing;
  }

  const row = await prisma.$transaction(async (tx) => {
    // Replacing inside one transaction is what makes "one outstanding code per
    // number" true. A partial unique index would be the stronger guarantee, but
    // Prisma 5.22 cannot express one and adding it with raw SQL alone would make
    // the migrated schema diverge from schema.prisma (db:check-fresh compares
    // the two and would fail). The check below is inside the transaction so a
    // concurrent second send cannot slip a row in between the delete and insert.
    await tx.phoneVerificationCode.deleteMany({
      where: { phone, purpose, verifiedAt: null },
    });

    const created = await tx.phoneVerificationCode.create({
      data: {
        phone,
        userId: params.userId ?? null,
        purpose,
        codeHash: hashCode(salt, code),
        salt,
        expiresAt,
      },
    });

    // Belt and braces: if anything else inserted an open row for this number
    // while we were working, the oldest is discarded so only the newest code is
    // ever live. An older live code is the thing an attacker would replay.
    const stillOpen = await tx.phoneVerificationCode.findMany({
      where: { phone, purpose, verifiedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (stillOpen.length > 1) {
      await tx.phoneVerificationCode.deleteMany({
        where: { id: { in: stillOpen.slice(1).map((r) => r.id) } },
      });
    }

    return created;
  });

  const smsResult = await sendSms({
    phone,
    message: params.message
      ? params.message.replace("{code}", code)
      : `Your Yekis verification code is ${code}. It expires in 10 minutes. Never share it.`,
  });

  let deliveredChannel: PhoneChallenge["channel"];

  if (smsResult.sent) {
    deliveredChannel = "sms";
  } else if (smsResult.reason === "not_configured") {
    // SMS is not configured. Try the Telegram bot as a fallback when the
    // user has a linked telegramChatId. This covers test environments and
    // production hosts that rely on the bot instead of SMS.
    const userRecord = await prisma.user.findFirst({
      where: { phone },
      select: { telegramChatId: true },
    });

    if (userRecord?.telegramChatId) {
      const tgResult = await sendVerificationCodeViaTelegram(
        userRecord.telegramChatId,
        code,
      );
      if (tgResult.sent) {
        deliveredChannel = "telegram";
      }
    }

    if (!deliveredChannel) {
      // Neither SMS nor Telegram is available. On a developer machine or in
      // the test suite the code is returned in the API response and printed to
      // the server log — the same pattern that email-verification.service.ts
      // uses in deliverVerificationCode(). Do not delete the row or throw: the
      // devCode path in the response is the delivery mechanism.
      //
      // This used to cover every non-production environment, which meant a
      // publicly reachable host could mint a phone code - including a
      // withdrawal approval code - that nobody had to receive over SMS.
      if (isDevCodeDisclosureAllowed()) {
        // eslint-disable-next-line no-console
        console.log(
          `\n================== [DEV - NOT SENT] PHONE OTP ==================\n` +
            `To: ${phone}\n` +
            `Code: ${code}\n` +
            `SMS is not configured and no Telegram chat linked. Code not delivered.\n` +
            `===============================================================\n`,
        );
        deliveredChannel = "dev";
      } else {
        // Production with no SMS key and no Telegram fallback: clean up the
        // row so we do not leave an undeliverable live code, then surface the
        // failure to the caller.
        await prisma.phoneVerificationCode.delete({ where: { id: row.id } });
        throw new PhoneCodeDeliveryFailedError(
          "Could not send a verification code to that number. Check it and try again.",
        );
      }
    }
  } else {
    // SMS is configured but returned a hard failure (timeout, HTTP error, etc.).
    // Do not leave a live code behind that the user could never receive.
    await prisma.phoneVerificationCode.delete({ where: { id: row.id } });
    throw new PhoneCodeDeliveryFailedError(
      "Could not send an SMS to that number. Check it and try again.",
    );
  }

  logger.info({ phone, channel: deliveredChannel }, "Phone verification code issued");

  return {
    // Never leak the code outside development. The old rule was
    // `!== "production"`, which included the publicly reachable staging host.
    // See `isDevCodeDisclosureAllowed` in config/env.ts.
    ...(isDevCodeDisclosureAllowed() ? { devCode: code } : {}),
    expiresAt,
    retryAfterSec: Math.ceil(RESEND_COOLDOWN_MS / 1000),
    channel: deliveredChannel,
  };
}

/**
 * Checks a submitted code.
 *
 * Deliberately says nothing about whether the number is registered anywhere:
 * "that number has no account" is an account-enumeration oracle, which is what
 * the pre-hardening guest-intake bug turned into.
 */
export async function verifyPhoneCode(params: {
  phone: string;
  code: string;
  userId?: string | null;
  purpose?: PhoneCodePurpose;
}): Promise<{ verified: true; accountUpdated: boolean }> {
  const phone = normalizePhone(params.phone);
  const submitted = params.code.trim();
  const purpose = params.purpose ?? "PHONE_VERIFICATION";

  const row = await prisma.phoneVerificationCode.findFirst({
    where: { phone, purpose, verifiedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!row) {
    // Same shape of error as a wrong code, on purpose.
    throw new PhoneCodeNotFoundError("That code is not valid.");
  }
  if (row.expiresAt.getTime() < now()) {
    throw new PhoneCodeExpiredError("That code has expired. Request a new one.");
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new PhoneCodeAttemptsExceededError(
      "Too many incorrect attempts. Request a new code.",
    );
  }

  const expected = row.codeHash;
  const actual = hashCode(row.salt, submitted);
  const ok = safeEqual(expected, actual);

  if (!ok) {
    await prisma.phoneVerificationCode.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 } },
    });
    throw new PhoneCodeInvalidError("That code is not valid.");
  }

  // A code issued to one account must not verify another.
  if (row.userId && params.userId && row.userId !== params.userId) {
    throw new PhoneCodeInvalidError("That code is not valid.");
  }

  /**
   * A code that was requested from inside a session only proves something about
   * that session's account. If the session is gone by the time the code comes
   * back, there is nothing to stamp -- and returning "verified" anyway is
   * exactly the bug where Settings celebrated a verification that never
   * happened. The user is asked to sign in again instead.
   */
  if (row.userId && !params.userId && purpose === "PHONE_VERIFICATION") {
    throw new PhoneSessionExpiredError(
      "Your session expired before the code was entered. Sign in again and retry.",
    );
  }

  const verifiedAt = new Date();
  let accountUpdated = false;
  await prisma.$transaction(async (tx) => {
    await tx.phoneVerificationCode.update({
      where: { id: row.id },
      data: { verifiedAt, attempts: { increment: 1 } },
    });

    // Record the outcome on the account.
    //
    // Previously `verifiedAt` was written here and read by nothing, and User
    // had no field for it at all — so the flow proved nothing about anything.
    // `phone` is the Telebirr / M-Pesa payout destination and the TMS identity
    // check, so an account could hold someone else's number all the way to
    // instructing a real bank transfer.
    //
    // Only when there IS an account to mark. The primary case is registration,
    // where the user does not exist yet; `registerUser` picks the proof up
    // from this same row instead.
    //
    // Conditional on `phone` so a verification for one number can never mark a
    // *different* number on the same account as verified. `normalizePhone`
    // already ran on both sides, so this is an exact comparison.
    //
    // Only a PHONE_VERIFICATION code marks the number as verified. A
    // WITHDRAWAL code proves a different thing — that the account holder
    // approved one payout — and must not be able to set the account-wide
    // "this number is mine" flag by itself.
    //
    // The result of that update is the answer to "did the account actually
    // record this?", so it is checked rather than discarded. A zero count means
    // the account holds a different number (or no longer exists); the code was
    // valid for a number this account does not have, and claiming otherwise
    // leaves the settings screen showing "Verified" for an unproven number.
    if (params.userId && purpose === "PHONE_VERIFICATION") {
      const stamped = await tx.user.updateMany({
        where: { id: params.userId, phone },
        data: { phoneVerifiedAt: verifiedAt },
      });
      if (stamped.count !== 1) {
        throw new PhoneNumberMismatchError(
          "That code was issued for a different number than the one on your account. Request a new code for your current number.",
        );
      }
      accountUpdated = true;
    }
  });

  // Theirs adds the engagement event, ours adds `accountUpdated`. Keep both:
  // `accountUpdated` is what SettingsWorkspace reads to tell "the code was
  // right" apart from "the account now records this number as proven", which
  // differ on the registration path, and deleting it here would silently
  // reinstate the stale-UI bug that field exists to prevent.
  if (params.userId && purpose === "PHONE_VERIFICATION") {
    track({ userId: params.userId, eventName: "phone.verified" });
  }

  return { verified: true, accountUpdated };
}

/**
 * Whether a number was proven before this moment.
 *
 * Used by registration, where the code is verified while the account still does
 * not exist. A code older than `maxAgeMs` no longer counts: proving control of
 * a number weeks before creating the account says little about who is sitting
 * at the keyboard now.
 */
export async function hasRecentVerifiedCode(
  phone: string,
  maxAgeMs = CODE_TTL_MS,
  purpose: PhoneCodePurpose = "PHONE_VERIFICATION",
): Promise<boolean> {
  const row = await prisma.phoneVerificationCode.findFirst({
    where: {
      phone: normalizePhone(phone),
      purpose,
      verifiedAt: { not: null, gte: new Date(now() - maxAgeMs) },
    },
    orderBy: { verifiedAt: "desc" },
    select: { verifiedAt: true },
  });
  return row !== null;
}

export class PhoneInUseError extends Error {}

/**
 * Starts "this is my payout number" for the SIGNED-IN account.
 *
 * This is the flow that was missing. `POST /auth/phone/code` proves a number,
 * but it can only stamp `phoneVerifiedAt` when the number already equals
 * `User.phone` — and an account created through Telegram, Google or Apple has
 * no typed number at all, only the reserved `+2510…` placeholder. So those
 * accounts could see a number that was never theirs, could not replace it, and
 * could not pass the withdrawal gate either. The code is issued for the number
 * the member just typed, bound to their user id, and `confirmPhoneChange`
 * writes it onto the account once it checks out.
 */
export async function startPhoneChange(params: {
  userId: string;
  phone: string;
  /** Overrides the SMS wording; `{code}` is replaced with the code. */
  message?: string;
}): Promise<PhoneChallenge> {
  const phone = normalizePhone(params.phone);

  if (!/^\+251[79]\d{8}$/.test(phone)) {
    throw new PhoneCodeInvalidError(
      "Enter an Ethiopian mobile number, for example 0912345678.",
    );
  }

  // Refuse a number another account already holds BEFORE spending an SMS on it.
  // The same unique column is the real guarantee (see confirmPhoneChange); this
  // check only turns the common case into a readable message instead of a raw
  // constraint violation after the member has waited for a code.
  const holder = await prisma.user.findUnique({
    where: { phone },
    select: { id: true },
  });
  if (holder && holder.id !== params.userId) {
    throw new PhoneInUseError("That number is already used by another account.");
  }

  return requestPhoneCode({
    phone,
    userId: params.userId,
    purpose: "PHONE_VERIFICATION",
    ...(params.message ? { message: params.message } : {}),
  });
}

/**
 * Checks the code and, only if it matches, replaces the account's number.
 *
 * The two writes are one transaction so there is no moment where the account
 * carries the new number without the proof — which would put it right back
 * into the state this whole flow exists to fix.
 */
export async function confirmPhoneChange(params: {
  userId: string;
  phone: string;
  code: string;
}): Promise<{ phone: string }> {
  const phone = normalizePhone(params.phone);

  await verifyPhoneCode({
    phone,
    code: params.code,
    userId: params.userId,
    purpose: "PHONE_VERIFICATION",
  });

  const holder = await prisma.user.findUnique({
    where: { phone },
    select: { id: true },
  });
  if (holder && holder.id !== params.userId) {
    throw new PhoneInUseError("That number is already used by another account.");
  }

  try {
    await prisma.user.update({
      where: { id: params.userId },
      data: { phone, phoneVerifiedAt: new Date() },
    });
  } catch (err) {
    // Two members can prove the same number at the same moment; the unique
    // column decides, and the loser is told plainly rather than with a 500.
    if ((err as { code?: string }).code === "P2002") {
      throw new PhoneInUseError("That number is already used by another account.");
    }
    throw err;
  }

  // Any other live code for this number is now obsolete.
  await prisma.phoneVerificationCode.deleteMany({
    where: { phone, purpose: "PHONE_VERIFICATION", verifiedAt: null },
  });

  return { phone };
}

/**
 * Test/maintenance helper: clear outstanding challenges for a number.
 *
 * Scoped by purpose by default. Pass "ALL" to clear every purpose for the
 * number, which is what a full reset wants.
 */
export async function clearPhoneChallenges(
  phone: string,
  purpose: PhoneCodePurpose | "ALL" = "PHONE_VERIFICATION",
): Promise<number> {
  const { count } = await prisma.phoneVerificationCode.deleteMany({
    where: {
      phone: normalizePhone(phone),
      verifiedAt: null,
      ...(purpose === "ALL" ? {} : { purpose }),
    },
  });
  return count;
}