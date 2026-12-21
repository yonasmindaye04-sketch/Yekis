// === IMPORTS ===
import type { Response, Router } from "express";
import { z } from "zod";
import { rateLimit } from "../../lib/rateLimit.js";
import { optionalAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import { isDevCodeDisclosureAllowed } from "../../config/env.js";
import { requireAuth } from "../../middleware/auth.js";
import {
  requestPhoneCode,
  verifyPhoneCode,
  startPhoneChange,
  confirmPhoneChange,
  PhoneCodeNotFoundError,
  PhoneCodeExpiredError,
  PhoneCodeAttemptsExceededError,
  PhoneCodeRateLimitedError,
  PhoneCodeDeliveryFailedError,
  PhoneCodeInvalidError,
  PhoneInUseError,
  PhoneNumberMismatchError,
  PhoneSessionExpiredError,
} from "./phone-verification.service.js";

/**
 * SMS phone verification.
 *
 * User.phone has always been collected, always been unique, accepted as a login
 * identifier and used as the payout destination for Telebirr and M-Pesa -- with
 * nothing ever proving the account holder owns it. This closes that.
 *
 * Both routes are deliberately UNAUTHENTICATED, because the first case is
 * registration: the code is sent and checked before the account exists. The
 * answer to "is this number already registered?" is never returned, because
 * that is an account-enumeration oracle.
 */

const PhoneRequest = z.object({
  phone: z.string().min(6).max(20),
});

const PhoneVerify = z.object({
  phone: z.string().min(6).max(20),
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code."),
});

/**
 * Per-IP limiter on top of the per-number throttling in the service. The
 * service stops one number being spammed; this stops one host rotating through
 * many numbers from the same address.
 */
const phoneSendLimiter = rateLimit({
  scope: "phone-verify-send",
  windowSec: 60 * 60,
  limit: 10,
});

const phoneCheckLimiter = rateLimit({
  scope: "phone-verify-check",
  windowSec: 15 * 60,
  limit: 20,
});

export function handlePhoneVerificationError(
  err: unknown,
  res: Response,
): boolean {
  if (err instanceof PhoneCodeRateLimitedError) {
    res.status(429).json({ error: "RATE_LIMITED", message: err.message });
    return true;
  }
  if (err instanceof PhoneCodeDeliveryFailedError) {
    res.status(503).json({ error: "SMS_UNAVAILABLE", message: err.message });
    return true;
  }
  if (err instanceof PhoneSessionExpiredError) {
    res.status(401).json({ error: "REAUTH_REQUIRED", message: err.message });
    return true;
  }
  if (err instanceof PhoneNumberMismatchError) {
    res.status(409).json({ error: "PHONE_MISMATCH", message: err.message });
    return true;
  }
  if (err instanceof PhoneCodeExpiredError) {
    res.status(410).json({ error: "CODE_EXPIRED", message: err.message });
    return true;
  }
  if (err instanceof PhoneCodeAttemptsExceededError) {
    res.status(429).json({ error: "TOO_MANY_ATTEMPTS", message: err.message });
    return true;
  }
  if (err instanceof PhoneInUseError) {
    // 409, not 400: nothing is wrong with the request, the number is simply
    // spoken for. The client shows it on the field instead of as a crashed
    // form.
    res.status(409).json({ error: "PHONE_IN_USE", message: err.message });
    return true;
  }
  if (
    err instanceof PhoneCodeNotFoundError ||
    err instanceof PhoneCodeInvalidError
  ) {
    // One status for "no such code" and "wrong code" so the endpoint cannot be
    // used to probe which numbers have an outstanding challenge.
    res.status(400).json({ error: "INVALID_CODE", message: err.message });
    return true;
  }
  return false;
}

export function registerPhoneVerificationRoutes(router: Router): void {
  router.post(
    "/phone/code",
    optionalAuth,
    phoneSendLimiter,
    async (req: AuthedRequest, res: Response) => {
      const parsed = PhoneRequest.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
      }
      try {
        const challenge = await requestPhoneCode({
          phone: parsed.data.phone,
          userId: (req as AuthedRequest).user?.id ?? null,
        });
        // devCode is only ever present on a developer machine or in the test
        // suite. It used to be present on any non-production host, which put
        // the live code in the body of this response on the public staging
        // deployment. See `isDevCodeDisclosureAllowed` in config/env.ts.
        return res.json({
          sent: true,
          expiresAt: challenge.expiresAt,
          retryAfterSec: challenge.retryAfterSec,
          ...(challenge.channel ? { channel: challenge.channel } : {}),
          ...(challenge.devCode && isDevCodeDisclosureAllowed()
            ? { devCode: challenge.devCode }
            : {}),
        });
      } catch (err) {
        if (handlePhoneVerificationError(err, res)) return;
        logger.error({ err }, "Failed to issue phone verification code");
        return res.status(500).json({ error: "INTERNAL_ERROR" });
      }
    },
  );

  router.post(
    "/phone/verify",
    optionalAuth,
    phoneCheckLimiter,
    async (req: AuthedRequest, res: Response) => {
      const parsed = PhoneVerify.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
      }
      try {
        const result = await verifyPhoneCode({
          phone: parsed.data.phone,
          code: parsed.data.code,
          userId: (req as AuthedRequest).user?.id ?? null,
        });
        // `accountUpdated` distinguishes "the code was correct" from "the
        // account now records this number as proven". Registration is the only
        // path where the two differ; the client re-reads /auth/identities
        // before it tells the user anything.
        return res.json(result);
      } catch (err) {
        if (handlePhoneVerificationError(err, res)) return;
        logger.error({ err }, "Failed to verify phone code");
        return res.status(500).json({ error: "INTERNAL_ERROR" });
      }
    },
  );

  /**
   * "This is my payout number" for a SIGNED-IN account.
   *
   * The two routes above prove a number but cannot attach a DIFFERENT one to an
   * account: they only stamp `phoneVerifiedAt` when the proven number is
   * already `User.phone`. Social sign-ups hold the reserved `+2510…`
   * placeholder, so those members had no way to tell the platform their real
   * number at all — and the account kept a number nobody typed, with the
   * withdrawal gate refusing every payout.
   *
   * These two are the missing half. They are authenticated (there must be an
   * account to attach the number to) and they replace `User.phone` only after
   * the code checks out, in one transaction.
   */
  router.post(
    "/phone/change/start",
    requireAuth,
    phoneSendLimiter,
    async (req: AuthedRequest, res: Response) => {
      const parsed = PhoneRequest.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
      }
      try {
        const challenge = await startPhoneChange({
          userId: req.user!.id,
          phone: parsed.data.phone,
        });
        return res.json({
          sent: true,
          expiresAt: challenge.expiresAt,
          retryAfterSec: challenge.retryAfterSec,
          ...(challenge.channel ? { channel: challenge.channel } : {}),
          ...(challenge.devCode && isDevCodeDisclosureAllowed()
            ? { devCode: challenge.devCode }
            : {}),
        });
      } catch (err) {
        if (handlePhoneVerificationError(err, res)) return;
        logger.error({ err }, "Failed to start phone change");
        return res.status(500).json({ error: "INTERNAL_ERROR" });
      }
    },
  );

  router.post(
    "/phone/change/confirm",
    requireAuth,
    phoneCheckLimiter,
    async (req: AuthedRequest, res: Response) => {
      const parsed = PhoneVerify.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
      }
      try {
        const result = await confirmPhoneChange({
          userId: req.user!.id,
          phone: parsed.data.phone,
          code: parsed.data.code,
        });
        return res.json({ verified: true, phone: result.phone });
      } catch (err) {
        if (handlePhoneVerificationError(err, res)) return;
        logger.error({ err }, "Failed to confirm phone change");
        return res.status(500).json({ error: "INTERNAL_ERROR" });
      }
    },
  );
}
