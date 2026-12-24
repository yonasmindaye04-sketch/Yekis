import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { sha256 } from "../ai/chunking.js";
import { getAgentTool } from "./registry.js";
import { evidenceDraftSchema } from "./schemas.js";
import type {
  AgentActor,
  EvidenceDraft,
  ToolExecution,
} from "./types.js";

export type AgentToolErrorCode =
  | "UNKNOWN_TOOL"
  | "INVALID_ARGUMENT"
  | "TIMEOUT"
  | "INVALID_OUTPUT"
  | "UNAVAILABLE";

export class AgentToolError extends Error {
  constructor(
    public readonly code: AgentToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AgentToolError";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AgentToolError("TIMEOUT", "Tool timed out"));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const evidenceArraySchema = z.array(evidenceDraftSchema);

/**
 * The single execution boundary for every agent tool.
 *
 * - looks the tool up in the code registry (never a database row);
 * - validates arguments and output with the tool's Zod schemas;
 * - injects the authenticated actor (there is no userId argument);
 * - enforces a timeout and caps evidence to the tool's own result shape;
 * - records content-free telemetry and an audit event (best effort).
 *
 * A tool's own service re-checks ownership against the database. The executor
 * never catches an authorisation failure into a success.
 */
export async function executeAgentTool(
  name: string,
  rawInput: unknown,
  actor: AgentActor,
): Promise<ToolExecution> {
  const tool = getAgentTool(name);
  if (!tool) {
    throw new AgentToolError("UNKNOWN_TOOL", `Unknown agent tool: ${name}`);
  }
  if (!tool.readOnly) {
    // PR-3 has no write tools. A future confirmed write must be added with its
    // own explicit confirmation path, not through this read-only executor.
    throw new AgentToolError("UNKNOWN_TOOL", `Tool is not enabled for reading: ${name}`);
  }

  const parsed = tool.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AgentToolError("INVALID_ARGUMENT", "Invalid tool arguments");
  }

  const startedAt = performance.now();
  let status = "success";
  let errorCode: string | null = null;
  let evidence: EvidenceDraft[] = [];
  let executionId: string | null = null;

  try {
    const rawOutput = await withTimeout(
      tool.execute(parsed.data, actor),
      tool.timeoutMs,
    );
    const outputValidation = tool.outputSchema.safeParse(rawOutput);
    if (!outputValidation.success) {
      status = "invalid_output";
      errorCode = "INVALID_OUTPUT";
      throw new AgentToolError("INVALID_OUTPUT", "Tool output failed validation");
    }
    const output = outputValidation.data as { evidence?: unknown };
    const evidenceValidation = evidenceArraySchema.safeParse(output.evidence ?? []);
    if (!evidenceValidation.success) {
      status = "invalid_output";
      errorCode = "INVALID_OUTPUT";
      throw new AgentToolError("INVALID_OUTPUT", "Tool evidence failed validation");
    }
    evidence = evidenceValidation.data;
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    return {
      toolName: name,
      latencyMs,
      evidence,
      output: outputValidation.data,
    };
  } catch (err) {
    if (err instanceof AgentToolError) {
      errorCode = err.code;
      status = err.code.toLowerCase();
    } else {
      status = "error";
      errorCode = "UNAVAILABLE";
    }
    throw err instanceof AgentToolError
      ? err
      : new AgentToolError("UNAVAILABLE", "The tool could not complete");
  } finally {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const argumentHash = sha256(JSON.stringify(parsed.data));
    try {
      const row = await prisma.aiToolExecution.create({
        data: {
          toolName: name,
          userId: actor.userId,
          conversationId: actor.conversationId ?? null,
          status,
          latencyMs,
          // Argument values and tool output may contain member facts. Persist
          // only a hash, the field names and a count for staff telemetry.
          input: {
            argumentHash,
            fields: Object.keys(parsed.data as Record<string, unknown>),
          },
          output: { ok: status === "success", evidenceCount: evidence.length },
          error: errorCode,
        },
        select: { id: true },
      });
      executionId = row.id;
    } catch (err) {
      logger.debug({ err, tool: name }, "agent.tool.telemetry_failed");
    }
    try {
      await recordAuditEvent({
        userId: actor.userId,
        eventType: "AI_AGENT_TOOL_INVOKED",
        entityType: "AiToolExecution",
        entityId: executionId ?? `tool-${name}-${Date.now()}`,
        actorRole: actor.staffRole ?? null,
        requestId: actor.requestId,
        metadata: {
          tool: name,
          status,
          latencyMs,
          argumentHash,
          evidenceCount: evidence.length,
        },
      });
    } catch (err) {
      logger.debug({ err, tool: name }, "agent.tool.audit_failed");
    }
  }
}
