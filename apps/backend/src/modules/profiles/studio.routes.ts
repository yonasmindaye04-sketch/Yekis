// === IMPORTS ===
import { Router } from "express";
import type { Response } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import {
  ProfileStudioDraftSchema,
  ProfileStudioPublishInput,
  ProfileStudioSaveInput,
} from "../../schemas.js";
import * as studioService from "./studio.service.js";
import { logger } from "../../lib/logger.js";

export const profileStudioRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: studioService.MAX_STUDIO_MEDIA_BYTES },
});

function receiveStudioUpload(
  req: AuthedRequest,
  res: Response,
  next: (err?: unknown) => void,
) {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "MEDIA_TOO_LARGE",
        message: "Studio images must be smaller than 10 MB.",
      });
    }
    return res.status(400).json({
      error: "INVALID_MEDIA_UPLOAD",
      message: "The image upload could not be read.",
    });
  });
}

function handleStudioError(error: unknown, res: Response): boolean {
  if (error instanceof studioService.StudioError) {
    res.status(error.statusCode).json({
      error: error.code,
      message: error.message,
    });
    return true;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({
      error: "VALIDATION_FAILED",
      message: error.issues[0]?.message ?? "The profile design is invalid.",
      details: error.issues,
    });
    return true;
  }
  return false;
}

function parseBaseRevision(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    return parsed > 0 ? parsed : null;
  }
  return null;
}

// GET /me/profile-studio
// Returns the signed-in member's working draft, revision token and media list.
profileStudioRouter.get(
  "/me/profile-studio",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const workspace = await studioService.getStudioWorkspace(req.user!.id);
      return res.json(workspace);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error loading profile studio");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// PUT /me/profile-studio/draft
// Optimistic concurrency: `baseRevision` (or header/query) must match the
// current row, otherwise 409 REVISION_CONFLICT is returned.
profileStudioRouter.put(
  "/me/profile-studio/draft",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const draftValue = req.body?.draft;
      const parsed = ProfileStudioSaveInput.safeParse({ draft: draftValue });
      if (!parsed.success) {
        const draftOnly = ProfileStudioDraftSchema.safeParse(draftValue);
        const issues = draftOnly.success
          ? parsed.error.issues
          : draftOnly.error.issues;
        return res.status(400).json({
          error: "VALIDATION_FAILED",
          message: issues[0]?.message ?? "The profile design is invalid.",
          details: issues,
        });
      }
      const baseRevision = parseBaseRevision(
        (req.body as { baseRevision?: unknown } | undefined)?.baseRevision ??
          req.header("x-yekis-revision") ??
          req.query.baseRevision,
      );
      const result = await studioService.saveStudioDraft({
        userId: req.user!.id,
        draft: parsed.data.draft,
        baseRevision,
      });
      return res.json(result);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error saving profile studio draft");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// POST /me/profile-studio/publish
// Freezes the current draft into a published snapshot read by public profiles.
profileStudioRouter.post(
  "/me/profile-studio/publish",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const parsed = ProfileStudioPublishInput.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "VALIDATION_FAILED",
          message: parsed.error.issues[0]?.message ?? "Invalid publish request.",
          details: parsed.error.issues,
        });
      }
      const result = await studioService.publishStudioDraft({
        userId: req.user!.id,
        revision: parsed.data.revision,
        note: parsed.data.note,
      });
      return res.json(result);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error publishing profile studio draft");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// GET /me/profile-studio/revisions
profileStudioRouter.get(
  "/me/profile-studio/revisions",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      return res.json(
        await studioService.listStudioRevisions(req.user!.id),
      );
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error loading profile studio revisions");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// POST /me/profile-studio/revisions/:revisionId/restore
// Restores a published snapshot as both the working draft and the live public
// snapshot in one transaction; publishing a different draft remains explicit.
profileStudioRouter.post(
  "/me/profile-studio/revisions/:revisionId/restore",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const result = await studioService.restoreStudioRevision(
        req.user!.id,
        req.params.revisionId as string,
      );
      return res.json(result);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error restoring profile studio revision");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// POST /me/profile-studio/media
profileStudioRouter.post(
  "/me/profile-studio/media",
  requireAuth,
  receiveStudioUpload,
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: "MISSING_FILE",
          message: "Choose an image to upload.",
        });
      }
      const saved = await studioService.saveStudioMedia({
        userId: req.user!.id,
        file: {
          buffer: req.file.buffer,
          originalname: req.file.originalname,
        },
      });
      return res.status(201).json(saved);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error uploading studio image");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// DELETE /me/profile-studio/media/:mediaId
profileStudioRouter.delete(
  "/me/profile-studio/media/:mediaId",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const result = await studioService.deleteStudioMedia(
        req.user!.id,
        req.params.mediaId as string,
      );
      return res.json(result);
    } catch (error: unknown) {
      if (handleStudioError(error, res)) return;
      logger.error({ err: error }, "Error deleting studio image");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// GET /studio/media/:mediaId
// Public immutable image bytes for published profiles. Unknown ids are 404.
profileStudioRouter.get(
  "/studio/media/:mediaId",
  async (req, res: Response) => {
    try {
      const media = await studioService.getStudioMedia(
        req.params.mediaId as string,
      );
      if (!media) return res.status(404).json({ error: "NOT_FOUND" });
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      res.set("X-Content-Type-Options", "nosniff");
      res.type(media.contentType);
      return res.send(media.data);
    } catch (error: unknown) {
      logger.error({ err: error }, "Error serving studio image");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);
