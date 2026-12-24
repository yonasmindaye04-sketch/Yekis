import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { redis } from "../../lib/redis.js";

/**
 * Short-lived, member-scoped conversation state for the platform-wide agent.
 *
 * The store is Redis and the key includes BOTH the authenticated user id and a
 * client-supplied session UUID. A session can therefore never be read by
 * another user even if the UUID leaks. It holds only recent text turns, the
 * last intent and a pending-clarification marker — never tool results, raw
 * records, evidence facts or provider keys. Thread conversations remain in
 * Postgres; this is only for the platform-wide assistant.
 */

export interface AgentSessionTurn {
  role: "user" | "assistant";
  text: string;
  at: string;
}

export interface AgentSessionPendingFee {
  kind: "fee_amount";
  createdAt: string;
}

export interface AgentSessionState {
  turns: AgentSessionTurn[];
  pending?: AgentSessionPendingFee | null;
  lastIntent?: string | null;
}

const MAX_TURNS = 6;
const MAX_TEXT = 500;

export function newAgentSessionId(): string {
  return randomUUID();
}

function sessionKey(userId: string, sessionId: string): string {
  return `agent:session:web:${userId}:${sessionId}`;
}

function ttlSeconds(): number {
  return env.AGENT_SESSION_TTL_MINUTES * 60;
}

function sanitizeSession(raw: string | null): AgentSessionState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const turns: AgentSessionTurn[] = Array.isArray(record.turns)
      ? record.turns
          .filter(
            (turn): turn is Record<string, unknown> =>
              Boolean(turn) && typeof turn === "object" && !Array.isArray(turn),
          )
          .map((turn) => {
            const role: AgentSessionTurn["role"] =
              turn.role === "assistant" ? "assistant" : "user";
            return {
              role,
              text:
                typeof turn.text === "string" ? turn.text.slice(0, MAX_TEXT) : "",
              at: typeof turn.at === "string" ? turn.at : "",
            };
          })
          .filter((turn) => turn.text.length > 0)
          .slice(-MAX_TURNS)
      : [];
    const rawPending =
      record.pending && typeof record.pending === "object"
        ? (record.pending as Record<string, unknown>)
        : null;
    const pending: AgentSessionPendingFee | null =
      rawPending?.kind === "fee_amount"
        ? {
            kind: "fee_amount",
            createdAt:
              typeof rawPending.createdAt === "string"
                ? rawPending.createdAt
                : new Date().toISOString(),
          }
        : null;
    return {
      turns,
      pending,
      lastIntent:
        typeof record.lastIntent === "string" ? record.lastIntent.slice(0, 80) : null,
    };
  } catch {
    return null;
  }
}

export async function loadAgentSession(
  userId: string,
  sessionId: string,
): Promise<AgentSessionState | null> {
  try {
    const raw = await redis.get(sessionKey(userId, sessionId));
    return sanitizeSession(raw);
  } catch (err) {
    logger.debug({ err }, "agent.session.load_failed");
    return null;
  }
}

export async function saveAgentSession(
  userId: string,
  sessionId: string,
  state: AgentSessionState,
): Promise<void> {
  try {
    const turns = state.turns
      .slice(-MAX_TURNS)
      .map((turn) => ({ ...turn, text: turn.text.slice(0, MAX_TEXT) }));
    await redis.set(
      sessionKey(userId, sessionId),
      JSON.stringify({ ...state, turns }),
      "EX",
      ttlSeconds(),
    );
  } catch (err) {
    // A cache outage degrades to stateless turns; it never fails the answer.
    logger.debug({ err }, "agent.session.save_failed");
  }
}

export async function clearAgentSession(
  userId: string,
  sessionId: string,
): Promise<void> {
  try {
    await redis.del(sessionKey(userId, sessionId));
  } catch (err) {
    logger.debug({ err }, "agent.session.clear_failed");
  }
}
