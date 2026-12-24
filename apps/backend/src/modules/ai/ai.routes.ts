// === IMPORTS ===
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { KNOWLEDGE_BASE } from "./knowledge.js";
import { isAiConfigured } from "./provider.js";
import { generateAssistantAnswer } from "./service.js";
import { aiSurfaceAllowed } from "./data-policy.js";
import { retrievalStatus } from "./retrieval.js";
import { consumeAiBudget } from "./budget.js";
import { providerCircuitStatus } from "./circuit.js";

/**
 * The platform-wide assistant API.
 *
 * TWO ROUTES, TWO PURPOSES
 * - `POST /ask` answers a question about Yekis from anywhere in the app. It
 *   reads no conversation and no personal record: it sees the question and
 *   the platform's own policy articles, and nothing else.
 * - `POST /feedback` records whether an answer helped. This is the only
 *   source of truth the assistant has about its own usefulness, and it is
 *   the raw material for the next eval set.
 *
 * WHY A SEPARATE ROUTER
 * The three thread-scoped assistant endpoints live under `/chat` because they
 * operate on a conversation the caller has been authorised to read. This one
 * is not thread-scoped, and mounting it under `/chat` would suggest it is.
 */

export const aiRouter = Router();

/**
 * The assistant costs a provider call per question, and an unbounded route
 * is an unbounded bill. The limit is per IP and generous enough that a member
 * can hold a conversation with it.
 */
const askLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_ASSISTANT_REQUESTS",
    message:
      "You have asked YekisBot a lot in the last fifteen minutes. Please try again shortly.",
  },
});

const AskInput = z.object({
  question: z.string().min(3).max(600),
  /** The screen the member asked from. Used only to phrase the answer. */
  view: z.string().max(60).optional(),
  /** Set when the question came from inside a conversation. */
  conversationId: z.string().max(80).optional(),
});

const FeedbackInput = z.object({
  kind: z.enum(["answer", "suggest-replies", "digest", "deal"]),
  helpful: z.boolean(),
  comment: z.string().max(600).optional(),
  prompt: z.string().max(600).optional(),
  answerExcerpt: z.string().max(600).optional(),
  sources: z.array(z.string().max(80)).max(10).optional(),
  conversationId: z.string().max(80).optional(),
});

// === MAIN FUNCTIONS ===

/** Audit a turn without question text, answer text or other member content. */
async function auditAgentTurn(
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
    logger.debug({ err }, "ai.audit.turn.failed");
  }
}

/**
 * Ask the assistant a question about the platform.
 *
 * The answer is always present: with a provider configured it is generated
 * and then checked (citations are stripped if they were not retrieved, a
 * number that is not in the corpus drops the confidence, and a claimed money
 * movement discards the answer). Without a provider, or after any failure,
 * the platform quotes its own policy articles instead.
 */
aiRouter.post("/ask", requireAuth, askLimiter, async (req: AuthedRequest, res) => {
  const parsed = AskInput.safeParse(req.body);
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
    await auditAgentTurn(req, "AI_AGENT_BUDGET_DENIED", {
      kind: "answer",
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
    const answer = await generateAssistantAnswer({
      question: parsed.data.question,
      ...(parsed.data.view ? { view: parsed.data.view } : {}),
      ...(parsed.data.conversationId
        ? { conversationId: parsed.data.conversationId }
        : {}),
      role: req.user?.role ?? "CLIENT",
      isStaff: Boolean(req.user?.staffRole),
      userId: req.user?.id,
    });
    await auditAgentTurn(req, "AI_AGENT_TURN_COMPLETED", {
      kind: "answer",
      intent: answer.intent,
      answeredBy: answer.answeredBy,
      grounded: answer.grounded,
      confidence: answer.confidence,
      actionRequest: answer.actionRequest,
      sourceCount: answer.sources.length,
    });
    return res.json(answer);
  } catch (err) {
    logger.error({ err }, "Failed to answer an assistant question");
    await auditAgentTurn(req, "AI_AGENT_TURN_FAILED", {
      kind: "answer",
      error: err instanceof Error ? err.name : "unknown",
    });
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

/**
 * Record whether an answer helped.
 *
 * The row is the beginning of the assistant's own eval set: a question that
 * was marked "not helpful" is a corpus or prompt failure that CI can fail on
 * once it becomes a golden case. The conversation is never stored — only the
 * question and the answer the member saw.
 */
aiRouter.post("/feedback", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = FeedbackInput.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });
  }

  try {
    const row = await prisma.aiAssistantFeedback.create({
      data: {
        userId: req.user!.id,
        kind: parsed.data.kind,
        helpful: parsed.data.helpful,
        comment: parsed.data.comment?.trim() || null,
        prompt: parsed.data.prompt?.trim() || null,
        answerExcerpt: parsed.data.answerExcerpt?.trim() || null,
        sources: parsed.data.sources ?? [],
        conversationId: parsed.data.conversationId ?? null,
      },
      select: { id: true, createdAt: true },
    });

    await recordAuditEvent({
      userId: req.user!.id,
      eventType: "AI_ASSISTANT_FEEDBACK",
      entityType: "AiAssistantFeedback",
      entityId: row.id,
      metadata: {
        kind: parsed.data.kind,
        helpful: parsed.data.helpful,
        sources: parsed.data.sources ?? [],
      },
    });

    return res.status(201).json({ ok: true, id: row.id });
  } catch (err) {
    logger.error({ err }, "Failed to record assistant feedback");
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
});

/**
 * What the assistant can do right now.
 *
 * The client uses it to show the launcher honestly: with a provider the
 * answers are generated, without one they are quoted from the corpus. The
 * corpus size is shown because it is the boundary of what the assistant
 * knows.
 */
aiRouter.get("/status", requireAuth, async (_req: AuthedRequest, res) => {
  const retrieval = retrievalStatus();
  return res.json({
    enabled: isAiConfigured(),
    mode: isAiConfigured() ? "ai" : "knowledge",
    articles: KNOWLEDGE_BASE.length,
    // What may actually leave the server, not just whether a provider exists.
    surfaces: {
      policyAnswer: true,
      threadContent: aiSurfaceAllowed("thread_suggest_replies"),
      queryEmbeddings: aiSurfaceAllowed("query_embedding"),
    },
    retrieval,
    provider: {
      circuit: providerCircuitStatus(),
    },
  });
});
