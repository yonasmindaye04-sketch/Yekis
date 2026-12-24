import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { consumeAiBudget } from "../ai/budget.js";
import { listAgentToolDescriptors } from "./registry.js";
import { runAgentTurn } from "./service.js";
import { clearAgentSession } from "./session.js";
import { ticketCategorySchema } from "./ticketPreview.js";
import {
  confirmTicket,
  prepareTicket,
  TicketConfirmationError,
} from "./tickets.js";

/**
 * The Yekis AI Agent turn endpoint.
 *
 * This is a new surface alongside the existing `/api/v1/ai/ask`; the old
 * endpoint remains unchanged for the current assistant panel. Actor identity
 * comes only from the authenticated session. Tool execution is deterministic
 * and read-only in this release.
 */
export const agentRouter = Router();

agentRouter.use(requireAuth);

const TurnInput = z
  .object({
    question: z.string().trim().min(3).max(600),
    view: z.string().max(60).optional(),
    conversationId: z.string().max(80).optional(),
    sessionId: z.string().uuid().optional(),
  })
  .strict();

agentRouter.get("/tools", (_req: AuthedRequest, res) => {
  return res.json({ tools: listAgentToolDescriptors() });
});

agentRouter.post("/turn", async (req: AuthedRequest, res) => {
  const parsed = TurnInput.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }

  const budget = await consumeAiBudget({
    userId: req.user!.id,
    conversationId: parsed.data.conversationId,
  });
  if (!budget.allowed) {
    if (budget.retryAfterSec !== undefined) {
      res.setHeader("Retry-After", String(budget.retryAfterSec));
    }
    await auditTurn(req, "AI_AGENT_BUDGET_DENIED", {
      kind: "agent_turn",
      scope: budget.scope ?? null,
      window: budget.window ?? null,
      limit: budget.limit ?? null,
    });
    return res.status(429).json({
      error: "AI_BUDGET_EXCEEDED",
      code: "AI_BUDGET_EXCEEDED",
      message: "You have reached the assistant usage limit for now. Please try again later.",
      scope: budget.scope,
      window: budget.window,
      retryAfterSec: budget.retryAfterSec,
    });
  }

  try {
    const result = await runAgentTurn({
      question: parsed.data.question,
      userId: req.user!.id,
      role: req.user?.role ?? "CLIENT",
      isStaff: Boolean(req.user?.staffRole),
      staffRole: req.user?.staffRole ?? null,
      requestId: String(req.id ?? ""),
      ...(parsed.data.view ? { view: parsed.data.view } : {}),
      ...(parsed.data.conversationId
        ? { conversationId: parsed.data.conversationId }
        : {}),
      ...(parsed.data.sessionId ? { sessionId: parsed.data.sessionId } : {}),
    });
    await auditTurn(req, "AI_AGENT_TURN_COMPLETED", {
      kind: "agent_turn",
      status: result.status,
      intent: result.intent,
      answeredBy: result.answeredBy,
      confidence: result.confidence,
      grounded: result.grounded,
      toolsUsed: result.toolsUsed,
      evidenceCount: result.evidence.length,
      actionTypeCount: result.actionTypes.length,
    });
    return res.json(result);
  } catch (err) {
    logger.error({ err }, "agent.turn_failed");
    await auditTurn(req, "AI_AGENT_TURN_FAILED", {
      kind: "agent_turn",
      error: err instanceof Error ? err.name : "unknown",
    });
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

const ResetInput = z.object({ sessionId: z.string().uuid() }).strict();

agentRouter.post("/session/reset", async (req: AuthedRequest, res) => {
  const parsed = ResetInput.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }
  // The key includes the authenticated user id, so a sessionId from another
  // member can only clear nothing — never that member's session.
  await clearAgentSession(req.user!.id, parsed.data.sessionId);
  return res.json({ ok: true });
});

const TicketPreviewInput = z
  .object({
    question: z.string().trim().min(3).max(600).optional(),
    subject: z.string().trim().min(3).max(160).optional(),
    body: z.string().trim().min(5).max(4000).optional(),
    category: ticketCategorySchema.optional(),
    sessionId: z.string().uuid().optional(),
  })
  .strict()
  .refine((input) => Boolean(input.question || (input.subject && input.body)), {
    message: "Provide a question or both subject and body",
  });

agentRouter.post("/tickets/preview", async (req: AuthedRequest, res) => {
  const parsed = TicketPreviewInput.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }
  try {
    const issued = await prepareTicket(
      actorFromRequest(req),
      {
        ...(parsed.data.question ? { question: parsed.data.question } : {}),
        ...(parsed.data.subject ? { subject: parsed.data.subject } : {}),
        ...(parsed.data.body ? { body: parsed.data.body } : {}),
        ...(parsed.data.category ? { category: parsed.data.category } : {}),
      },
      parsed.data.sessionId ?? null,
    );
    return res.json(issued);
  } catch (err) {
    if (err instanceof TicketConfirmationError) {
      return res.status(err.code === "UNAVAILABLE" ? 503 : 409).json({
        error: err.code,
        message: err.message,
      });
    }
    logger.error({ err }, "agent.ticket_preview_failed");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

const TicketConfirmInput = z
  .object({
    confirmationId: z.string().uuid(),
    subject: z.string().trim().min(3).max(160),
    body: z.string().trim().min(5).max(4000),
    category: ticketCategorySchema,
  })
  .strict();

agentRouter.post("/tickets/confirm", async (req: AuthedRequest, res) => {
  const parsed = TicketConfirmInput.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }
  try {
    const result = await confirmTicket(actorFromRequest(req), parsed.data);
    return res.status(result.alreadyConfirmed ? 200 : 201).json(result);
  } catch (err) {
    if (err instanceof TicketConfirmationError) {
      return res.status(err.code === "UNAVAILABLE" ? 503 : 409).json({
        error: err.code,
        message: err.message,
      });
    }
    logger.error({ err }, "agent.ticket_confirm_failed");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

function actorFromRequest(req: AuthedRequest) {
  return {
    userId: req.user!.id,
    role: req.user?.role ?? "CLIENT",
    isStaff: Boolean(req.user?.staffRole),
    staffRole: req.user?.staffRole ?? null,
    requestId: String(req.id ?? ""),
    conversationId: null,
  };
}

async function auditTurn(
  req: AuthedRequest,
  eventType: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    await recordAuditEvent({
      userId: req.user?.id,
      eventType,
      entityType: "AiAgentTurn",
      entityId: String(req.id ?? `${eventType}-${Date.now()}`),
      metadata,
      actorRole: req.user?.staffRole ?? null,
      requestId: String(req.id ?? ""),
      ipAddress: req.ip ?? null,
    });
  } catch (err) {
    logger.debug({ err }, "agent.audit.turn_failed");
  }
}
