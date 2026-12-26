// === IMPORTS ===
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import multer from "multer";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { requireStaffRole } from "../../middleware/staffRole.js";
import { logger } from "../../lib/logger.js";
import {
  uploadChatAttachment,
  getChatAttachmentStream,
} from "../../lib/objectStore.js";
import {
  ConversationAccessError,
  ConversationNotFoundError,
  InvalidMessageError,
  createConversation,
  createGuestConversation,
  createDirectConversation,
  getStaffUserSupportThread,
  messageUserAsStaff,
  listConversations,
  listMessages,
  sendMessage,
  markConversationRead,
  listStaffConversations,
  setConversationStatus,
  assignConversationToStaff,
  generateSmartReplies,
  summarizeConversation,
  extractDealTerms,
  authorizeAttachmentAccess,
} from "./chat.service.js";
import { issueGuestSupportToken } from "./guestSupportToken.js";
import { requireGuestChatAccess, requireMemberSession } from "../../middleware/auth.js";

export const chatRouter = Router();

// === RATE LIMITS ===
//
// The guest intake endpoint is unauthenticated and creates a User, a
// Conversation and message rows on every call, so without its own budget it is a
// trivial write amplifier. The global /api limit (2000 / 15min in production) is
// shared across every route and IP-agnostic in aggregate, which is far too loose
// for anonymous writes.
const guestIntakeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_SUPPORT_REQUESTS",
    message:
      "You have reached the support request limit for this hour. Please try again later.",
  },
});

const attachmentUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_UPLOADS",
    message: "Too many file uploads. Please wait a moment before trying again.",
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB limit
});

const ConversationInput = z.object({ subject: z.string().min(3).max(160) });
const SupportRequestInput = z.object({ subject: z.string().min(3).max(160) });
const DirectConversationInput = z.object({
  recipientId: z.string().min(1),
  subject: z.string().min(2).max(160),
});
const StaffMessageUserInput = z.object({
  userId: z.string().min(1),
  subject: z.string().min(2).max(160),
  body: z.string().min(1).max(5000),
  flagId: z.string().min(1).optional(),
});
const MessageInput = z.object({
  body: z.string().min(1).max(5000),
  attachmentUrl: z.string().optional(),
  internal: z.boolean().optional(),
});
const GuestInput = z.object({
  email: z.string().email().optional(),
  body: z.string().min(1).max(5000),
});

// === MAIN FUNCTIONS ===
function handleError(err: unknown, res: import("express").Response) {
  if (err instanceof ConversationNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND" });
    return true;
  }
  if (err instanceof ConversationAccessError) {
    res.status(403).json({ error: "FORBIDDEN" });
    return true;
  }
  if (err instanceof InvalidMessageError) {
    res.status(400).json({ error: "VALIDATION_ERROR", message: err.message });
    return true;
  }
  return false;
}

// â”€â”€ Guest support (no auth required) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
chatRouter.post("/guest", guestIntakeLimiter, async (req, res) => {
  const parsed = GuestInput.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  try {
    const conversation = await createGuestConversation(parsed.data);

    // Hand the guest a token scoped to this one thread. Without it they could
    // create a ticket but never read a reply or send a follow-up, because both
    // routes require authentication and a visitor has no session.
    const accessToken = await issueGuestSupportToken({
      userId: conversation.creatorUserId,
      conversationId: conversation.id,
    });

    return res.status(201).json({ ...conversation, accessToken });
  } catch (err) {
    if (handleError(err, res)) return;
    logger.error({ err }, "Failed to create guest support conversation");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

// â”€â”€ Authenticated user routes â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
chatRouter.get(
  "/conversations",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      return res.json(await listConversations(req.user!.id));
    } catch (err) {
      logger.error({ err }, "Failed to list chat conversations");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/conversations",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = ConversationInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.status(201).json(
        await createConversation({
          userId: req.user!.id,
          subject: parsed.data.subject,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to create chat conversation");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.get(
  "/conversations/:conversationId/messages",
  requireGuestChatAccess,
  async (req: AuthedRequest, res) => {
    try {
      return res.json(
        await listMessages({
          conversationId: req.params.conversationId as string,
          userId: req.user!.id,
          // Only used when the caller turns out to be staff; `listMessages`
          // records the read itself. A member reading their own thread is not
          // a staff action and writes nothing.
          audit: {
            actorId: req.user!.id,
            actorRole: req.user!.staffRole ?? null,
            requestId: String(req.id ?? ""),
            ipAddress: req.ip ?? null,
          },
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to list chat messages");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/conversations/:conversationId/messages",
  requireGuestChatAccess,
  async (req: AuthedRequest, res) => {
    const parsed = MessageInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.status(201).json(
        await sendMessage({
          conversationId: req.params.conversationId as string,
          userId: req.user!.id,
          body: parsed.data.body,
          attachmentUrl: parsed.data.attachmentUrl,
          internal: parsed.data.internal,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to send chat message");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/upload",
  requireMemberSession,
  attachmentUploadLimiter,
  upload.single("file"),
  async (req: AuthedRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "MISSING_FILE" });
      }

      const key = await uploadChatAttachment({
        userId: req.user!.id,
        fileName: req.file.originalname || "attachment",
        fileBuffer: req.file.buffer,
        contentType: req.file.mimetype || "application/octet-stream",
      });

      return res.json({
        url: `/api/v1/chat/attachments/${encodeURIComponent(key)}`,
        key,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
      });
    } catch (err) {
      logger.error({ err }, "Failed to upload chat attachment");
      return res.status(500).json({ error: "UPLOAD_FAILED" });
    }
  },
);

chatRouter.get("/attachments/:key(*)", requireMemberSession, async (req: AuthedRequest, res) => {
  // Express already percent-decodes route params. Decoding a second time was
  // the bug: `%252e%252e%252f` passed through the first decode as
  // `%2e%2e%2f`, and the second decode turned it into `../`, which the storage
  // helper then resolved against the process working directory. Use the value
  // Express produced, and let the service reject anything that is not a real
  // chat-attachment key.
  const key = req.params.key as string;

  // Authorize before touching storage. The key is opaque and unguessable, but
  // serving on the strength of the key alone would make any leaked URL a
  // permanent, unauthenticated grant.
  const conversationId = await authorizeAttachmentAccess({
    storageKey: key,
    userId: req.user!.id,
  });
  if (!conversationId) {
    // 404 rather than 403: distinguishing them would let a stranger probe which
    // attachment keys exist.
    return res.status(404).json({ error: "NOT_FOUND" });
  }

  try {
    const { stream, contentType, contentLength } =
      await getChatAttachmentStream(key);

    if (contentType) {
      res.setHeader("Content-Type", contentType);
    }
    if (contentLength) {
      res.setHeader("Content-Length", contentLength);
    }
    // Attachments are personal data (screenshots of statements, IDs). `private`
    // forbids shared-proxy/CDN reuse; `no-store` also keeps them out of browser
    // caches after sign-out.
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    stream.pipe(res);
  } catch (err) {
    logger.warn({ err, key }, "Chat attachment not found");
    return res.status(404).json({ error: "NOT_FOUND" });
  }
});

chatRouter.post(
  "/conversations/:conversationId/read",
  requireGuestChatAccess,
  async (req: AuthedRequest, res) => {
    try {
      return res.json(
        await markConversationRead({
          conversationId: req.params.conversationId as string,
          userId: req.user!.id,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to mark chat read");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/support",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = SupportRequestInput.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        details: parsed.error.flatten().fieldErrors,
      });
    }
    try {
      // createConversation auto-assigns the least-loaded support agent and fans
      // the new ticket out to staff, so the desk picks it up immediately.
      return res.status(201).json(
        await createConversation({
          userId: req.user!.id,
          subject: parsed.data.subject,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to create support conversation");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/direct",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = DirectConversationInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.status(201).json(
        await createDirectConversation({
          userId: req.user!.id,
          recipientId: parsed.data.recipientId,
          subject: parsed.data.subject,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to create direct conversation");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// â”€â”€ YekisBot AI Co-Pilot / Assistant Endpoints â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
chatRouter.post(
  "/conversations/:conversationId/assistant/suggest-replies",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const body = (req.body || {}) as {
        tone?: "PROFESSIONAL" | "FRIENDLY" | "NEGOTIATION" | "CONCISE";
        customPrompt?: string;
        currentDraft?: string;
      };
      const result = await generateSmartReplies({
        conversationId: req.params.conversationId as string,
        userId: req.user!.id,
        tone: body.tone,
        customPrompt: body.customPrompt,
        currentDraft: body.currentDraft,
      });
      if (Array.isArray(result)) {
        return res.json({ suggestions: result });
      }
      return res.json(result);
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to generate smart replies");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/conversations/:conversationId/assistant/summarize",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const summary = await summarizeConversation({
        conversationId: req.params.conversationId as string,
        userId: req.user!.id,
      });
      return res.json(summary);
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to summarize chat conversation");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/conversations/:conversationId/assistant/extract-deal",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const dealTerms = await extractDealTerms({
        conversationId: req.params.conversationId as string,
        userId: req.user!.id,
      });
      return res.json(dealTerms);
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to extract deal terms");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// â”€â”€ Staff/Admin routes â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
chatRouter.get(
  "/admin/conversations",
  requireAuth,
  requireStaffRole(
    "COMPLIANCE_OFFICER",
    "ADMIN",
    "SUPPORT",
    "SUPER_ADMIN",
    "OPERATIONS_ADMIN",
    "COMPLIANCE_ADMIN",
  ),
  async (req: AuthedRequest, res) => {
    try {
      const page = req.query.page
        ? parseInt(req.query.page as string)
        : undefined;
      const limit = req.query.pageSize
        ? parseInt(req.query.pageSize as string)
        : undefined;
      const search = req.query.search as string | undefined;
      const status = req.query.status as string | undefined;
      const assignmentRaw = req.query.assignment as string | undefined;
      const assignment = assignmentRaw?.toLowerCase();
      const sort = req.query.sort as string | undefined;
      const conversationId =
        typeof req.query.conversationId === "string"
          ? req.query.conversationId.trim() || undefined
          : undefined;
      // Full staff can see all queues or filter; others see their own assigned
      const isFullStaff = [
        "ADMIN",
        "SUPER_ADMIN",
        "OPERATIONS_ADMIN",
        "SUPPORT",
      ].includes(req.user!.staffRole || "");
      const staffId = isFullStaff
        ? (req.query.staffId as string | undefined)
        : req.user!.id;
      const effectiveStaffId = assignment === "mine" ? req.user!.id : staffId;
      return res.json(
        await listStaffConversations({
          page,
          limit,
          search,
          status,
          staffId: effectiveStaffId,
          statsStaffId: isFullStaff ? undefined : req.user!.id,
          assignment,
          sort,
          conversationId,
          audit: {
            actorId: req.user!.id,
            actorRole: req.user!.staffRole ?? null,
            requestId: String(req.id ?? ""),
            ipAddress: req.ip ?? null,
          },
        }),
      );
    } catch (err) {
      logger.error({ err }, "Failed to list staff chat queue");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.get(
  "/admin/users/:userId/thread",
  requireAuth,
  requireStaffRole(
    "COMPLIANCE_OFFICER",
    "ADMIN",
    "SUPPORT",
    "SUPER_ADMIN",
    "OPERATIONS_ADMIN",
    "COMPLIANCE_ADMIN",
  ),
  async (req: AuthedRequest, res) => {
    try {
      return res.json(
        await getStaffUserSupportThread({
          userId: req.params.userId as string,
          audit: {
            actorId: req.user!.id,
            actorRole: req.user!.staffRole ?? null,
            requestId: String(req.id ?? ""),
            ipAddress: req.ip ?? null,
          },
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to load member support thread");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.post(
  "/admin/conversations/message-user",
  requireAuth,
  requireStaffRole(
    "COMPLIANCE_OFFICER",
    "ADMIN",
    "SUPPORT",
    "SUPER_ADMIN",
    "OPERATIONS_ADMIN",
    "COMPLIANCE_ADMIN",
  ),
  async (req: AuthedRequest, res) => {
    const parsed = StaffMessageUserInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.status(201).json(
        await messageUserAsStaff({
          staffId: req.user!.id,
          userId: parsed.data.userId,
          subject: parsed.data.subject,
          body: parsed.data.body,
          flagId: parsed.data.flagId,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to message member from case workspace");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

chatRouter.patch(
  "/admin/conversations/:conversationId/status",
  requireAuth,
  requireStaffRole(
    "COMPLIANCE_OFFICER",
    "ADMIN",
    "SUPPORT",
    "SUPER_ADMIN",
    "OPERATIONS_ADMIN",
    "COMPLIANCE_ADMIN",
  ),
  async (req, res) => {
    const parsed = z
      .object({ status: z.enum(["OPEN", "CLOSED"]) })
      .safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.json(
        await setConversationStatus({
          conversationId: req.params.conversationId as string,
          status: parsed.data.status,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to update conversation status");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Assign a conversation to a staff member (Admin / Super Admin only)
chatRouter.patch(
  "/admin/conversations/:conversationId/assign",
  requireAuth,
  requireStaffRole("ADMIN", "SUPER_ADMIN", "OPERATIONS_ADMIN"),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ staffId: z.string() }).safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
    try {
      return res.json(
        await assignConversationToStaff({
          conversationId: req.params.conversationId as string,
          staffId: parsed.data.staffId,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to assign conversation to staff");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Staff member claims an unassigned conversation for themselves
chatRouter.post(
  "/admin/conversations/:conversationId/claim",
  requireAuth,
  requireStaffRole(
    "COMPLIANCE_OFFICER",
    "ADMIN",
    "SUPPORT",
    "SUPER_ADMIN",
    "OPERATIONS_ADMIN",
    "COMPLIANCE_ADMIN",
  ),
  async (req: AuthedRequest, res) => {
    try {
      return res.json(
        await assignConversationToStaff({
          conversationId: req.params.conversationId as string,
          staffId: req.user!.id,
        }),
      );
    } catch (err) {
      if (handleError(err, res)) return;
      logger.error({ err }, "Failed to claim conversation");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);
