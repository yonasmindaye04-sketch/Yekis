// === IMPORTS ===
import type { AiAgentConfig } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { resolveAiConfig, type AiConfig } from "../ai/provider.js";
import { ASSISTANT_SYSTEM_PROMPT } from "../ai/prompts.js";

/**
 * Runtime view of the admin-managed agent configuration.
 *
 * The control plane stores behavior, model preferences and guardrails in
 * `AiAgentConfig`. The AI module reads it on each call so a saved change takes
 * effect immediately, without a restart. When the table is unreachable (unit
 * tests without a database) we fall back to the environment configuration and
 * the reviewed default prompt - the assistant never fails because the control
 * plane is missing.
 */

export interface RuntimeAgentConfig {
  /** The persisted row, when present. `null` means defaults/env only. */
  row: AiAgentConfig | null;
  /** Provider configuration after applying admin overrides; null = deterministic. */
  provider: AiConfig | null;
  /** True unless an admin explicitly disabled the agent. */
  enabled: boolean;
  /** Composed system prompt (instructions + behavior + policy + tone). */
  systemPrompt: string;
  /** Config version used for this invocation, if a row exists. */
  version: number | null;
  /** Maximum knowledge hits to retrieve. */
  retrievalTopK: number;
  /** Minimum confidence (0..1) below which answers are downgraded. */
  confidenceThreshold: number;
}

const CONFIDENCE_RANK: Record<string, number> = {
  LOW: 0.4,
  MEDIUM: 0.7,
  HIGH: 0.9,
};

export async function loadAgentConfig(): Promise<AiAgentConfig | null> {
  try {
    return await prisma.aiAgentConfig.findUnique({ where: { id: "default" } });
  } catch {
    return null;
  }
}

export function buildRuntimeSystemPrompt(
  row: Partial<
    Pick<
      AiAgentConfig,
      "instructions" | "behaviorInstructions" | "policyConstraints" | "tone"
    >
  > | null,
): string {
  const base = row?.instructions?.trim() || ASSISTANT_SYSTEM_PROMPT;
  const extras: string[] = [];
  if (row?.behaviorInstructions?.trim()) {
    extras.push(`ADDITIONAL BEHAVIOR INSTRUCTIONS:\n${row.behaviorInstructions.trim()}`);
  }
  if (row?.policyConstraints?.trim()) {
    extras.push(`POLICY CONSTRAINTS (must not be violated):\n${row.policyConstraints.trim()}`);
  }
  if (row?.tone && row.tone !== "PROFESSIONAL") {
    extras.push(`Preferred tone: ${row.tone.toLowerCase()}.`);
  }
  return extras.length > 0 ? `${base}\n\n${extras.join("\n\n")}` : base;
}

export function resolveRuntimeConfig(row: AiAgentConfig | null): RuntimeAgentConfig {
  const envConfig = resolveAiConfig();
  const enabled = row ? row.enabled : true;
  const systemPrompt = buildRuntimeSystemPrompt(row);

  if (!enabled || !envConfig) {
    return {
      row,
      provider: null,
      enabled,
      systemPrompt,
      version: row?.version ?? null,
      retrievalTopK: row?.retrievalTopK ?? envConfig?.retrievalTopK ?? 4,
      confidenceThreshold: row?.confidenceThreshold ?? 0.55,
    };
  }

  // The API key lives only in the environment. An admin can choose a different
  // provider only when that provider is the configured one (or "auto"/"none");
  // asking for a provider with no key degrades to the deterministic answer,
  // never to a half-configured call.
  const requested = (row?.provider ?? "auto").toLowerCase();
  if (requested === "none") {
    return {
      row,
      provider: null,
      enabled,
      systemPrompt,
      version: row?.version ?? null,
      retrievalTopK: row?.retrievalTopK ?? envConfig.retrievalTopK,
      confidenceThreshold: row?.confidenceThreshold ?? 0.55,
    };
  }
  if (requested !== "auto" && requested !== envConfig.provider) {
    return {
      row,
      provider: null,
      enabled,
      systemPrompt,
      version: row?.version ?? null,
      retrievalTopK: row?.retrievalTopK ?? envConfig.retrievalTopK,
      confidenceThreshold: row?.confidenceThreshold ?? 0.55,
    };
  }

  const model =
    row?.model && row.model !== "auto" ? row.model : envConfig.model;

  return {
    row,
    enabled,
    provider: {
      ...envConfig,
      provider: envConfig.provider,
      model,
      temperature:
        row && Number.isFinite(row.temperature)
          ? Math.min(2, Math.max(0, row.temperature))
          : envConfig.temperature,
      timeoutMs:
        row && row.timeoutMs > 0 ? row.timeoutMs : envConfig.timeoutMs,
      maxOutputTokens:
        row && row.maxTokens > 0 ? row.maxTokens : envConfig.maxOutputTokens,
      retrievalTopK:
        row && row.retrievalTopK > 0 ? row.retrievalTopK : envConfig.retrievalTopK,
    },
    systemPrompt,
    version: row?.version ?? null,
    retrievalTopK:
      row && row.retrievalTopK > 0 ? row.retrievalTopK : envConfig.retrievalTopK,
    confidenceThreshold: row?.confidenceThreshold ?? 0.55,
  };
}

export async function getRuntimeAgentConfig(): Promise<RuntimeAgentConfig> {
  const row = await loadAgentConfig();
  return resolveRuntimeConfig(row);
}

/** Downgrade a confidence label when it falls below the configured floor. */
export function applyConfidenceThreshold(
  confidence: "HIGH" | "MEDIUM" | "LOW",
  threshold: number,
): "HIGH" | "MEDIUM" | "LOW" {
  const value = CONFIDENCE_RANK[confidence] ?? 0.4;
  if (value >= threshold) return confidence;
  if (confidence === "HIGH") return "MEDIUM";
  if (confidence === "MEDIUM") return "LOW";
  return "LOW";
}

export interface InvocationRecord {
  kind: string;
  question?: string | null;
  answer?: string | null;
  conversationId?: string | null;
  userId?: string | null;
  provider?: string | null;
  model?: string | null;
  intent?: string | null;
  answeredBy: string;
  outcome?: string;
  grounded?: boolean | null;
  confidence?: string | null;
  actionRequest?: boolean;
  latencyMs?: number;
  sources?: string[];
  error?: string | null;
  configVersion?: number | null;
}

/**
 * Persist an assistant invocation for the Activity, Analytics and Testing
 * screens. Best-effort: observability must never break the member's answer.
 */
export async function recordInvocation(record: InvocationRecord): Promise<void> {
  try {
    await prisma.aiInvocation.create({
      data: {
        kind: record.kind,
        question: record.question ? record.question.slice(0, 600) : null,
        // Staff analytics only shows an excerpt (240 chars in logs.ts); full
        // answers are not needed in telemetry and would be member content kept
        // for the whole retention window.
        answer: record.answer ? record.answer.slice(0, 500) : null,
        conversationId: record.conversationId ?? null,
        userId: record.userId ?? null,
        provider: record.provider ?? null,
        model: record.model ?? null,
        intent: record.intent ?? null,
        answeredBy: record.answeredBy,
        outcome: record.outcome ?? "ok",
        grounded: record.grounded ?? null,
        confidence: record.confidence ?? null,
        actionRequest: record.actionRequest ?? false,
        latencyMs: Math.max(0, Math.round(record.latencyMs ?? 0)),
        sources: record.sources ?? [],
        error: record.error ?? null,
        configVersion: record.configVersion ?? null,
      },
    });
  } catch (err) {
    logger.debug({ err }, "ai-support: could not record AiInvocation");
  }
}
