// === IMPORTS ===
import { Router } from "express";
import multer from "multer";
import {
  KycDocumentType,
  UpgradeToTier2Input,
  KycReviewDecisionInput,
} from "../../schemas";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { requirePermission } from "../admin/permissions.js";
import {
  submitKycDocument,
  upgradeToTier2,
  reviewKycRecord,
  getKycStatus,
  getReviewQueue,
  getDocumentViewUrl,
  getDocumentStream,
  getReviewHistory,
  initiateFaydaVerification,
  completeFaydaCallback,
  KycNotFoundError,
  InvalidTierTransitionError,
  InvalidKycReviewStateError,
} from "./kyc.service.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";

export const kycRouter = Router();

// 10MB cap matching client dropzone, memory storage — files are streamed straight
// to object storage, never written to local disk on the API server.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// ---------- User-facing routes ----------

// Fayda eSignet OIDC initiation
kycRouter.post(
  "/fayda/initiate",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const result = await initiateFaydaVerification(req.user!.id);
      return res.json(result);
    } catch (err) {
      if (err instanceof InvalidTierTransitionError) {
        return res
          .status(409)
          .json({ error: "INVALID_TIER_TRANSITION", message: err.message });
      }
      logger.error({ err }, "Failed to initiate Fayda verification");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Fayda eSignet OIDC callback
kycRouter.post(
  "/fayda/callback",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const { code, state } = req.body;
    if (!code || !state) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "code and state are required",
      });
    }

    try {
      const result = await completeFaydaCallback({
        userId: req.user!.id,
        code,
        state,
      });
      return res.json({ tier: result.tier, status: result.status });
    } catch (err: any) {
      logger.error({ err }, "Fayda callback processing failed");
      return res
        .status(400)
        .json({ error: "FAYDA_CALLBACK_FAILED", message: err.message });
    }
  },
);

kycRouter.post(
  "/documents",
  requireAuth,
  (req, res, next) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        return res.status(400).json({
          error: err.code === "LIMIT_FILE_SIZE" ? "FILE_TOO_LARGE" : "UPLOAD_ERROR",
          message:
            err.code === "LIMIT_FILE_SIZE"
              ? "File exceeds the 10 MB upload limit."
              : err.message,
        });
      }
      if (err) return next(err);
      return next();
    });
  },
  async (req: AuthedRequest, res) => {
    if (!req.file) return res.status(400).json({ error: "MISSING_FILE" });

    const documentTypeParsed = KycDocumentType.safeParse(req.body.documentType);
    if (!documentTypeParsed.success) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        details: documentTypeParsed.error.flatten(),
      });
    }

    // fullName / dateOfBirth / documentNumber accompany the first document
    // to feed Fayda verification â€” required fields, validated inline here
    // rather than via the shared schema since they travel alongside a
    // multipart file rather than a JSON body.
    const fullName = String(req.body.fullName ?? "").trim();
    const dateOfBirth = String(req.body.dateOfBirth ?? "").trim();
    const documentNumber = String(req.body.documentNumber ?? "").trim();
    if (!fullName || !dateOfBirth || !documentNumber) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "fullName, dateOfBirth, and documentNumber are required.",
      });
    }

    try {
      const kyc = await submitKycDocument({
        userId: req.user!.id,
        documentType: documentTypeParsed.data,
        fileBuffer: req.file.buffer,
        contentType: req.file.mimetype,
        fullName,
        dateOfBirth,
        documentNumber,
      });
      return res.status(201).json({ tier: kyc.tier, status: kyc.status });
    } catch (err) {
      if (err instanceof KycNotFoundError) {
        return res.status(404).json({ error: "KYC_RECORD_NOT_FOUND" });
      }
      logger.error({ err }, "KYC document submission failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

kycRouter.post(
  "/upgrade-tier2",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = UpgradeToTier2Input.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }

    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) return res.status(404).json({ error: "USER_NOT_FOUND" });

    const existingKyc = await prisma.kycRecord.findUnique({
      where: { userId: req.user!.id },
    });
    // PEP screening matches on the legal name, so it must never be handed an
    // email address â€” screening "user@example.com" against a PEP watchlist
    // silently returns no match and defeats the AML control. The name captured
    // at Tier 1 submission is the authoritative one.
    const screeningName =
      existingKyc?.fullName?.trim() ||
      [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      "";

    try {
      const kyc = await upgradeToTier2({
        userId: req.user!.id,
        fullName: screeningName,
        tin: parsed.data.tin,
        businessRegNumber: parsed.data.businessRegNumber,
      });
      return res.json({ tier: kyc.tier, status: kyc.status });
    } catch (err) {
      if (err instanceof KycNotFoundError)
        return res.status(404).json({ error: "KYC_RECORD_NOT_FOUND" });
      if (err instanceof InvalidTierTransitionError) {
        return res
          .status(409)
          .json({ error: "INVALID_TIER_TRANSITION", message: err.message });
      }
      logger.error({ err }, "Tier 2 upgrade failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

kycRouter.get("/status", requireAuth, async (req: AuthedRequest, res) => {
  try {
    const status = await getKycStatus(req.user!.id);
    return res.json(status);
  } catch (err) {
    if (err instanceof KycNotFoundError)
      return res.status(404).json({ error: "KYC_RECORD_NOT_FOUND" });
    logger.error({ err }, "Failed to fetch KYC status");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

// ---------- Compliance Officer / Admin routes ----------

// All four staff routes below use requirePermission("kyc.review") rather than
// requireStaffRole("COMPLIANCE_OFFICER", "ADMIN"). The role list was the
// pre-RBAC guard and omitted SUPER_ADMIN and COMPLIANCE_ADMIN, so those roles
// saw the nav item (opsPerms.ts grants them kyc.review) and then got a 403.
// The permission matrix is the single source of truth for this surface.

kycRouter.get(
  "/review-queue",
  requireAuth,
  requirePermission("kyc.review"),
  async (req: AuthedRequest, res) => {
    const page = req.query.page
      ? parseInt(req.query.page as string)
      : undefined;
    const limit = req.query.pageSize
      ? parseInt(req.query.pageSize as string)
      : undefined;
    const search = req.query.search as string | undefined;
    const status = req.query.status as string | undefined;

    const queue = await getReviewQueue({ page, limit, search, status });
    return res.json(queue);
  },
);

// Powers the EvidenceViewer component â€” the frontend never receives or
// stores a raw storagePath, only a time-boxed URL fetched on demand.
kycRouter.get(
  "/documents/:documentId/url",
  requireAuth,
  requirePermission("kyc.review"),
  async (req: AuthedRequest, res) => {
    try {
      const wantStream = req.query.stream === "1" || req.query.stream === "true";
      if (wantStream) {
        const file = await getDocumentStream(req.params.documentId as string);
        res.setHeader("Content-Type", file.contentType);
        res.setHeader("Content-Disposition", "inline");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        if (typeof file.contentLength === "number") {
          res.setHeader("Content-Length", String(file.contentLength));
        }
        file.stream.on("error", (streamErr) => {
          logger.error({ err: streamErr }, "KYC document stream failed");
          if (!res.headersSent) {
            res.status(502).json({ error: "DOCUMENT_STREAM_FAILED" });
          } else {
            res.end();
          }
        });
        file.stream.pipe(res);
        return;
      }

      const result = await getDocumentViewUrl(req.params.documentId as string);
      return res.json(result);
    } catch (err) {
      if (err instanceof KycNotFoundError)
        return res.status(404).json({ error: "DOCUMENT_NOT_FOUND" });
      const errObj = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (errObj?.name === "NoSuchKey" || errObj?.$metadata?.httpStatusCode === 404) {
        return res.status(404).json({
          error: "DOCUMENT_FILE_MISSING",
          message: "The uploaded file could not be found in object storage.",
        });
      }
      logger.error({ err }, "Failed to generate document view URL");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

kycRouter.get(
  "/:targetUserId/history",
  requireAuth,
  requirePermission("kyc.review"),
  async (req: AuthedRequest, res) => {
    try {
      const history = await getReviewHistory(req.params.targetUserId as string);
      return res.json(history);
    } catch (err) {
      if (err instanceof KycNotFoundError)
        return res.status(404).json({ error: "KYC_RECORD_NOT_FOUND" });
      logger.error({ err }, "Failed to fetch review history");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

kycRouter.post(
  "/:targetUserId/review",
  requireAuth,
  requirePermission("kyc.review"),
  async (req: AuthedRequest, res) => {
    const parsed = KycReviewDecisionInput.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    }

    try {
      const result = await reviewKycRecord({
        staffUserId: req.user!.id,
        staffRole: req.user!.staffRole ?? null,
        targetUserId: req.params.targetUserId as string,
        decision: parsed.data.decision,
        rejectionReason: parsed.data.rejectionReason,
        verifiedFullName: parsed.data.verifiedFullName,
        verifiedDocumentNumber: parsed.data.verifiedDocumentNumber,
      });
      return res.json({ tier: result.tier, status: result.status });
    } catch (err) {
      if (err instanceof KycNotFoundError)
        return res.status(404).json({ error: "KYC_RECORD_NOT_FOUND" });
      if (err instanceof InvalidKycReviewStateError)
        return res.status(409).json({ error: "KYC_NOT_SUBMITTED", message: err.message });
      logger.error({ err }, "KYC review decision failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);
