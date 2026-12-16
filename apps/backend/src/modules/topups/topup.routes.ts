// === IMPORTS ===
import { Router } from "express";
import multer from "multer";
import {
  SubmitTopUpInput,
  TopUpRejectInput,
  FlagTopUpInput,
  TopUpResolveInput,
  AmountMinor,
  PaymentProvider,
} from "../../schemas";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { hasPermission, requirePermission } from "../admin/permissions.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { PaymentProviderUnavailableError } from "../escrow/providers/paymentProvider.interface.js";
import {
  assertReceiptFile,
  ReceiptContentMismatchError,
  ReceiptEmptyError,
  ReceiptTypeNotAllowedError,
} from "../../lib/receiptFile.js";
import {
  submitTopUp,
  getTopUpQueue,
  getReceiptViewUrl,
  approveTopUp,
  rejectTopUp,
  flagTopUpSuspicious,
  resolveUncreditedProviderPayment,
  TopUpNotFoundError,
  TopUpAlreadyResolvedError,
  TopUpDuplicateReferenceError,
  NoOpenMismatchFlagError,
  SelfReviewForbiddenError,
  TopUpStateConflictError,
  getUserTopUps,
  getTopUpMethods,
  initiateCheckoutTopUp,
  isCheckoutProviderEnabled,
  handleTopUpWebhook,
  attachReceiptToTopUp,
} from "./topup.service.js";

export const topupsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

/** Same limit, exported so the route can say what the limit was. */
const RECEIPT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Multer, with its failures turned into codes the wallet form can key copy off.
 *
 * Express only hands a middleware error to the error handler, which answers a
 * generic 500 — so an 8 MB receipt used to look like a server fault instead of
 * "this file is too big". Map that one case (the only limit set above) and let
 * anything unexpected fall through as a 400.
 */
function receiptUpload(
  req: import("express").Request,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  upload.single("receipt")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return res
        .status(413)
        .json({ error: "FILE_TOO_LARGE", maxBytes: RECEIPT_MAX_BYTES });
    }
    logger.warn({ err }, "Receipt upload rejected by multipart parser");
    return res.status(400).json({ error: "INVALID_UPLOAD" });
  });
}

/** Maps the receipt content checks onto their public error codes. */
function sendReceiptFileError(
  err: unknown,
  res: import("express").Response,
): boolean {
  if (err instanceof ReceiptTypeNotAllowedError) {
    res.status(400).json({ error: "UNSUPPORTED_RECEIPT_TYPE" });
    return true;
  }
  if (err instanceof ReceiptContentMismatchError) {
    res.status(400).json({ error: "RECEIPT_CONTENT_MISMATCH" });
    return true;
  }
  if (err instanceof ReceiptEmptyError) {
    res.status(400).json({ error: "EMPTY_RECEIPT_FILE" });
    return true;
  }
  return false;
}

// === MAIN FUNCTIONS ===
function handleKnownErrors(
  err: unknown,
  res: import("express").Response,
): boolean {
  if (err instanceof TopUpNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND" });
    return true;
  }
  if (err instanceof TopUpAlreadyResolvedError) {
    res.status(409).json({ error: "ALREADY_RESOLVED" });
    return true;
  }
  // A duplicate reference is explained to the user by the wallet form, which
  // keys its copy off this code. The body stays code-only here: this router
  // must never serialise an exception message (a provider error can carry
  // gateway detail), and tests/topup-provider-rails.test.ts enforces that.
  if (err instanceof TopUpDuplicateReferenceError) {
    res.status(409).json({ error: "DUPLICATE_REFERENCE" });
    return true;
  }
  if (err instanceof NoOpenMismatchFlagError) {
    res.status(404).json({ error: "NO_OPEN_MISMATCH_FLAG" });
    return true;
  }
  // Two-person review: the UI keys its copy off this code, so it stays
  // code-only like the rest of this router.
  if (err instanceof SelfReviewForbiddenError) {
    res.status(403).json({ error: "SELF_REVIEW_FORBIDDEN" });
    return true;
  }
  if (err instanceof TopUpStateConflictError) {
    res.status(409).json({ error: "STATE_CONFLICT" });
    return true;
  }
  return false;
}

// ---------- User-facing ----------

topupsRouter.get("/", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const topups = await getUserTopUps(req.user!.id);
    return res.json(topups);
  } catch (err) {
    logger.error({ err }, "Failed to get user top-ups");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

topupsRouter.get("/methods", requireAuth, (_req: AuthedRequest, res) => {
  return res.json(getTopUpMethods());
});

topupsRouter.post(
  "/",
  requireAuth,
  receiptUpload,
  async (req: AuthedRequest, res) => {
    if (!req.file)
      return res.status(400).json({ error: "MISSING_RECEIPT_FILE" });

    let receiptContentType: string;
    try {
      receiptContentType = assertReceiptFile({
        buffer: req.file.buffer,
        declaredType: req.file.mimetype,
      });
    } catch (err) {
      if (sendReceiptFileError(err, res)) return;
      throw err;
    }

    // amountMinor arrives as a string over multipart form fields â€” coerce
    // before validating, same pattern as the KYC document submission route.
    const parsed = SubmitTopUpInput.safeParse({
      provider: req.body.provider,
      amountMinor: Number(req.body.amountMinor),
      referenceNumber: req.body.referenceNumber,
    });
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const topUp = await submitTopUp({
        userId: req.user!.id,
        provider: parsed.data.provider,
        amountMinor: parsed.data.amountMinor,
        referenceNumber: parsed.data.referenceNumber,
        fileBuffer: req.file.buffer,
        contentType: receiptContentType,
      });
      return res.status(201).json({ id: topUp.id, status: topUp.status });
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Top-up submission failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

const KNOWN_PROVIDERS = ["TELEBIRR", "CBE_BIRR", "M_PESA"];

/**
 * Hosted-checkout amount validation.
 *
 * Deliberately validates the amount ONLY. The provider is left to the
 * KNOWN_PROVIDERS check in the handler, because that check's error codes are
 * part of this route's contract:
 *
 *   - the schema's PaymentProvider enum is TELEBIRR/CBE_BIRR/M_PESA, while the
 *     Prisma enum also contains CHAPA. Constraining the provider here turned a
 *     CHAPA request into VALIDATION_ERROR, where the route has always answered
 *     UNSUPPORTED_PROVIDER. An existing suite asserts that code.
 *
 * So: schema for what the schema should own (a value the database can hold),
 * handler for the provider policy.
 */
const CheckoutTopUpAmount = z.object({
  amountMinor: AmountMinor.positive(),
});

topupsRouter.post("/checkout", requireAuth, async (req: AuthedRequest, res) => {
  // A schema, not hand-rolled checks. The previous guard was
  // `typeof amountMinor !== "number" || amountMinor <= 0`, which accepted
  // 100.5 â€” a value that cannot be written to an Int column, so it reached
  // initiateCheckoutTopUp, created a provider order, and then failed at the
  // database. Nothing anywhere in the money chain declared a maximum either,
  // so a value above Int32 did the same at a larger scale.
  const parsed = CheckoutTopUpAmount.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }
  const { amountMinor } = parsed.data;
  const provider = (req.body?.provider ?? "") as string;
  const KNOWN_PROVIDERS = ["TELEBIRR", "CBE_BIRR", "M_PESA"];
  if (!KNOWN_PROVIDERS.includes(provider)) {
    return res.status(400).json({ error: "UNSUPPORTED_PROVIDER" });
  }
  // Known-but-not-connected rails are refused here, before any provider call
  // and before a WalletTopUp row exists. CBE Birr and M-Pesa have no approved
  // merchant API; answering 503 "unavailable" implied a temporary outage
  // rather than a rail that does not exist yet.
  if (!isCheckoutProviderEnabled(provider)) {
    return res.status(400).json({ error: "PROVIDER_NOT_AVAILABLE" });
  }

  try {
    const result = await initiateCheckoutTopUp({
      userId: req.user!.id,
      amountMinor,
      // Narrowed by the KNOWN_PROVIDERS membership check above, which runs
      // before this point and is the only way to get here.
      provider: provider as PaymentProvider,
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof PaymentProviderUnavailableError) {
      return res.status(503).json({ error: err.code });
    }
    logger.error({ err }, "Top-up checkout initiation failed");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

topupsRouter.post(
  "/:topUpId/attach-receipt",
  requireAuth,
  receiptUpload,
  async (req: AuthedRequest, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "MISSING_RECEIPT_FILE" });
    }

    let receiptContentType: string;
    try {
      receiptContentType = assertReceiptFile({
        buffer: req.file.buffer,
        declaredType: req.file.mimetype,
      });
    } catch (err) {
      if (sendReceiptFileError(err, res)) return;
      throw err;
    }
    const referenceNumber = (req.body.referenceNumber || "").trim();
    if (!referenceNumber || referenceNumber.length < 3) {
      return res.status(400).json({ error: "INVALID_REFERENCE" });
    }

    try {
      const topUp = await attachReceiptToTopUp({
        userId: req.user!.id,
        topUpId: req.params.topUpId as string,
        referenceNumber,
        fileBuffer: req.file.buffer,
        contentType: receiptContentType,
      });
      return res.json({ id: topUp.id, status: topUp.status, referenceNumber: topUp.referenceNumber });
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to attach receipt to top-up");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/checkout/:topUpId/simulate-success",
  requireAuth,
  async (req: AuthedRequest, res) => {
    // SECURITY: sandbox/dev convenience ONLY. This endpoint credits a wallet
    // without any payment verification, so it must never exist in production â€”
    // in production, wallets may only be credited by a signature-verified
    // provider webhook or a staff approval in the manual review queue.
    if (env.NODE_ENV === "production") {
      return res.status(404).json({ error: "NOT_FOUND" });
    }

    try {
      const topUp = await prisma.walletTopUp.findUnique({
        where: { id: req.params.topUpId },
      });
      if (!topUp || topUp.userId !== req.user!.id) {
        return res.status(404).json({ error: "NOT_FOUND" });
      }

      await handleTopUpWebhook({
        providerTransactionId: topUp.providerTransactionId || "",
        status: "SUCCESS",
        rawPayload: { simulated: true },
      });

      return res.json({ success: true, message: "Top-up approved successfully." });
    } catch (err) {
      logger.error({ err }, "Failed to simulate top-up success");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Status of one of the caller's own top-ups.
//
// The checkout return page needs to answer a single question -- did the money
// actually arrive -- and there was no route that could answer it for one
// transaction. It previously slept three seconds and then rendered "Payment
// Complete" unconditionally, which told a user their money was in escrow when
// nothing had confirmed it. That is the worst possible message to get wrong:
// a user who believes they funded a milestone will start work that is not
// protected.
//
// Scoped to req.user.id, so one user cannot poll another's payment status.
//
// NOTE: the handler itself lives BELOW the static routes on purpose.
// "/:topUpId" also matches "/queue", so registering it first made the staff
// review queue unreachable: the request was answered by this handler, which
// looked for a top-up with the literal id "queue", found none and returned
// 404. Express matches routes in registration order, so every static path has
// to come before the dynamic one that could swallow it.

// ---------- Staff-only ----------

topupsRouter.get(
  "/queue",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    const page = req.query.page
      ? parseInt(req.query.page as string)
      : undefined;
    const pageSize = req.query.pageSize
      ? parseInt(req.query.pageSize as string)
      : undefined;
    const search = req.query.search as string | undefined;
    const status = req.query.status as string | undefined;

    const queue = await getTopUpQueue({ page, pageSize, search, status });
    return res.json(queue);
  },
);

topupsRouter.get(
  "/:topUpId",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const topUp = await prisma.walletTopUp.findFirst({
        where: { id: req.params.topUpId as string, userId: req.user!.id },
        select: {
          id: true,
          amountMinor: true,
          provider: true,
          status: true,
          providerTransactionId: true,
          createdAt: true,
        },
      });
      // 404 rather than 403: a top-up belonging to somebody else should be
      // indistinguishable from one that does not exist.
      if (!topUp) return res.status(404).json({ error: "NOT_FOUND" });

      // Convenience for the caller: only APPROVED means the wallet was credited.
      return res.json({ ...topUp, credited: topUp.status === "APPROVED" });
    } catch (err) {
      logger.error({ err }, "Failed to read top-up status");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.get(
  "/:topUpId/receipt-url",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      // Owners may view their own uploaded evidence; staff access remains tied
      // to the current database role rather than a possibly stale JWT claim.
      const viewer = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { staffRole: true },
      });
      const result = await getReceiptViewUrl(
        req.params.topUpId as string,
        req.user!.id,
        hasPermission(viewer?.staffRole, "topups.review"),
      );
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to generate receipt view URL");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/:topUpId/approve",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    try {
      const result = await approveTopUp({
        staffUserId: req.user!.id,
        topUpId: req.params.topUpId as string,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Top-up approval failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/:topUpId/reject",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    // The outcome of this endpoint is REJECTED by definition â€” it is decided by
    // the URL, not the body. The previous
    // `{ decision: "REJECTED", ...req.body }` spread AFTER the literal, so a
    // body of `{ decision: "APPROVED" }` silently overrode it. TopUpRejectInput
    // is strict, so `decision` is now refused with a 400 rather than trusted.
    const parsed = TopUpRejectInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await rejectTopUp({
        staffUserId: req.user!.id,
        topUpId: req.params.topUpId as string,
        rejectionReason: parsed.data.rejectionReason,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Top-up rejection failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/:topUpId/flag",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    const parsed = FlagTopUpInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await flagTopUpSuspicious({
        staffUserId: req.user!.id,
        topUpId: req.params.topUpId as string,
        reason: parsed.data.reason,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to flag top-up");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/:topUpId/provider-payment/credit",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    // CREDIT vs DISMISS is decided by the URL, not by the body: a body of
    // { decision: "DISMISS" } against the credit route must not be able to
    // change what the officer clicked.
    const parsed = TopUpResolveInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await resolveUncreditedProviderPayment({
        staffUserId: req.user!.id,
        topUpId: req.params.topUpId as string,
        decision: "CREDIT",
        note: parsed.data.note,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to credit a late provider payment");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

topupsRouter.post(
  "/:topUpId/provider-payment/dismiss",
  requireAuth,
  requirePermission("topups.review"),
  async (req: AuthedRequest, res) => {
    const parsed = TopUpResolveInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await resolveUncreditedProviderPayment({
        staffUserId: req.user!.id,
        topUpId: req.params.topUpId as string,
        decision: "DISMISS",
        note: parsed.data.note,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to dismiss a late provider payment");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

