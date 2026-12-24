import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { createConversation, sendMessage } from "../chat/chat.service.js";
import {
  buildTicketPreview,
  ticketPreviewDataSchema,
  ticketPreviewHash,
} from "./ticketPreview.js";
import type {
  AgentActor,
  TicketCategory,
  TicketPreviewData,
  IssuedTicketPreview,
} from "./types.js";

/**
 * Support-ticket preparation and the one confirmed write.
 *
 * Creating a ticket is the only write the agent can perform. It never happens
 * from `/turn`: the member must receive a preview, explicitly confirm the
 * exact preview, and the backend consumes a one-time Redis record bound to the
 * authenticated user and the preview hash before calling the existing support
 * conversation services. A changed preview needs a new confirmation; a
 * successful confirmation has a short idempotency record so a network retry
 * returns the same ticket instead of creating a second one.
 */

export class TicketConfirmationError extends Error {
  constructor(
    public readonly code:
      | "EXPIRED"
      | "PREVIEW_CHANGED"
      | "UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "TicketConfirmationError";
  }
}

interface TicketConfirmationRecord {
  userId: string;
  sessionId: string | null;
  tool: "support.ticket.create";
  previewHash: string;
  preview: TicketPreviewData;
  createdAt: string;
  expiresAt: string;
}

export interface ConfirmedTicket {
  ticketId: string;
  conversationId: string;
  messageId: string;
  subject: string;
  category: TicketCategory;
  urgency: "NORMAL" | "HIGH";
  createdAt: string;
  alreadyConfirmed: boolean;
}

function confirmationKey(userId: string, confirmationId: string): string {
  return `agent:confirm:ticket:${userId}:${confirmationId}`;
}

function completedKey(userId: string, confirmationId: string): string {
  return `agent:confirm:ticket-done:${userId}:${confirmationId}`;
}

export async function issueTicketConfirmation(
  actor: AgentActor,
  preview: TicketPreviewData,
  sessionId?: string | null,
): Promise<IssuedTicketPreview> {
  const normalized = ticketPreviewDataSchema.parse({
    ...preview,
    subject: preview.subject.trim(),
    body: preview.body.trim(),
  });
  const confirmationId = randomUUID();
  const now = new Date();
  const ttlSeconds = env.AGENT_TICKET_CONFIRMATION_TTL_MINUTES * 60;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  const record: TicketConfirmationRecord = {
    userId: actor.userId,
    sessionId: sessionId ?? null,
    tool: "support.ticket.create",
    previewHash: ticketPreviewHash(normalized),
    preview: normalized,
    createdAt: now.toISOString(),
    expiresAt,
  };
  try {
    await redis.set(
      confirmationKey(actor.userId, confirmationId),
      JSON.stringify(record),
      "EX",
      ttlSeconds,
    );
  } catch (err) {
    logger.warn({ err }, "agent.ticket.confirmation_store_unavailable");
    throw new TicketConfirmationError(
      "UNAVAILABLE",
      "Ticket confirmation is temporarily unavailable. Please try again.",
    );
  }
  try {
    await recordAuditEvent({
      userId: actor.userId,
      eventType: "AI_AGENT_CONFIRMATION_ISSUED",
      entityType: "AiAgentTicketConfirmation",
      entityId: confirmationId,
      metadata: {
        tool: "support.ticket.create",
        expiresAt,
        hasSession: Boolean(sessionId),
      },
    });
  } catch (err) {
    logger.debug({ err }, "agent.ticket.confirmation_issue_audit_failed");
  }
  return { confirmationId, expiresAt, preview: normalized };
}

/** Prepare a preview and issue its one-time confirmation in one step. */
export async function prepareTicket(
  actor: AgentActor,
  input: {
    question?: string;
    subject?: string;
    body?: string;
    category?: TicketCategory;
  },
  sessionId?: string | null,
): Promise<IssuedTicketPreview> {
  const preview = buildTicketPreview(input);
  return issueTicketConfirmation(actor, preview, sessionId);
}

const CONSUME_SCRIPT = `
local v = redis.call('GET', KEYS[1])
if not v then return '__missing__' end
local ok, rec = pcall(cjson.decode, v)
if not ok then return '__missing__' end
if rec.userId ~= ARGV[1] or rec.previewHash ~= ARGV[2] then return '__mismatch__' end
redis.call('DEL', KEYS[1])
return v
`;

async function consumeConfirmation(
  userId: string,
  confirmationId: string,
  expectedHash: string,
): Promise<TicketConfirmationRecord> {
  let raw: unknown;
  try {
    raw = await redis.eval(
      CONSUME_SCRIPT,
      1,
      confirmationKey(userId, confirmationId),
      userId,
      expectedHash,
    );
  } catch (err) {
    logger.warn({ err }, "agent.ticket.confirmation_consume_unavailable");
    throw new TicketConfirmationError(
      "UNAVAILABLE",
      "Ticket confirmation is temporarily unavailable. Please try again.",
    );
  }
  if (raw === "__mismatch__") {
    throw new TicketConfirmationError(
      "PREVIEW_CHANGED",
      "The ticket preview changed. Please review the updated ticket and confirm it again.",
    );
  }
  if (raw === "__missing__" || raw === null || raw === undefined) {
    throw new TicketConfirmationError(
      "EXPIRED",
      "This ticket confirmation has expired or was already used. Please review the ticket again.",
    );
  }
  try {
    const record = JSON.parse(String(raw)) as TicketConfirmationRecord;
    if (
      !record ||
      record.userId !== userId ||
      record.tool !== "support.ticket.create" ||
      record.previewHash !== expectedHash ||
      !record.preview
    ) {
      throw new Error("invalid confirmation record");
    }
    return record;
  } catch (err) {
    logger.warn({ err }, "agent.ticket.confirmation_record_invalid");
    throw new TicketConfirmationError(
      "EXPIRED",
      "This ticket confirmation is no longer valid. Please review the ticket again.",
    );
  }
}

async function getCompletedTicket(
  userId: string,
  confirmationId: string,
): Promise<ConfirmedTicket | null> {
  try {
    const raw = await redis.get(completedKey(userId, confirmationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConfirmedTicket;
    if (!parsed?.conversationId) return null;
    return { ...parsed, alreadyConfirmed: true };
  } catch {
    return null;
  }
}

async function markCompleted(
  userId: string,
  confirmationId: string,
  ticket: Omit<ConfirmedTicket, "alreadyConfirmed">,
): Promise<void> {
  try {
    await redis.set(
      completedKey(userId, confirmationId),
      JSON.stringify(ticket),
      "EX",
      86_400,
    );
  } catch (err) {
    // The ticket exists and the confirmation is consumed. A retry would see an
    // expired confirmation rather than create a duplicate; log the lost
    // idempotency record for operators.
    logger.warn({ err }, "agent.ticket.completion_cache_failed");
  }
}

export async function confirmTicket(
  actor: AgentActor,
  input: {
    confirmationId: string;
    subject: string;
    body: string;
    category: TicketCategory;
  },
): Promise<ConfirmedTicket> {
  const submitted = ticketPreviewDataSchema.parse({
    subject: input.subject.trim(),
    body: input.body.trim(),
    category: input.category,
    urgency: "NORMAL",
  });
  const expectedHash = ticketPreviewHash(submitted);

  const completed = await getCompletedTicket(actor.userId, input.confirmationId);
  if (completed) return completed;

  const record = await consumeConfirmation(
    actor.userId,
    input.confirmationId,
    expectedHash,
  );
  const preview = record.preview;
  try {
    await recordAuditEvent({
      userId: actor.userId,
      eventType: "AI_AGENT_CONFIRMATION_CONSUMED",
      entityType: "AiAgentTicketConfirmation",
      entityId: input.confirmationId,
      metadata: { tool: "support.ticket.create", category: preview.category },
    });
  } catch (err) {
    logger.debug({ err }, "agent.ticket.confirmation_consume_audit_failed");
  }

  // The existing support pipeline does assignment, participants, staff
  // notification, sockets and its own audit. The confirmation only adds the
  // member's approved message and the provenance/label for the desk.
  const conversation = await createConversation({
    userId: actor.userId,
    subject: preview.subject,
  });
  const attribution = "AI-prepared summary — confirmed by the member:\n\n";
  const message = await sendMessage({
    conversationId: conversation.id,
    userId: actor.userId,
    body: `${attribution}${preview.body}`,
    origin: "AI_PREPARED_CONFIRMED",
  });

  try {
    await prisma.aiConversationMeta.upsert({
      where: { conversationId: conversation.id },
      create: {
        conversationId: conversation.id,
        status: "OPEN",
        channel: "chat",
        topic: preview.subject,
        summary: preview.body.slice(0, 2000),
        tags: ["ai-prepared"],
      },
      update: {
        topic: preview.subject,
        summary: preview.body.slice(0, 2000),
        tags: { push: "ai-prepared" },
      },
    });
  } catch (err) {
    logger.warn({ err }, "agent.ticket.meta_label_failed");
  }

  const createdAt = new Date().toISOString();
  const result: Omit<ConfirmedTicket, "alreadyConfirmed"> = {
    ticketId: conversation.id,
    conversationId: conversation.id,
    messageId: message.id,
    subject: preview.subject,
    category: preview.category,
    urgency: preview.urgency,
    createdAt,
  };
  try {
    await recordAuditEvent({
      userId: actor.userId,
      eventType: "AI_SUPPORT_TICKET_CREATED",
      entityType: "Conversation",
      entityId: conversation.id,
      metadata: {
        ticketId: conversation.id,
        messageId: message.id,
        confirmationId: input.confirmationId,
        category: preview.category,
        urgency: preview.urgency,
        channel: "web",
        origin: "AI_PREPARED_CONFIRMED",
        bodyLength: preview.body.length,
      },
    });
  } catch (err) {
    logger.warn({ err }, "agent.ticket.audit_failed");
  }
  await markCompleted(actor.userId, input.confirmationId, result);
  return { ...result, alreadyConfirmed: false };
}
