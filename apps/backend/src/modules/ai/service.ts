// === IMPORTS ===
import { logger } from "../../lib/logger.js";
import {
  AiProviderError,
  generateJson,
  isAiConfigured,
  resolveAiConfig,
} from "./provider.js";
import { citationIds, type KnowledgeHit } from "./knowledge.js";
import { searchKnowledgeForAssistant } from "./retrieval.js";
import {
  ASSISTANT_SYSTEM_PROMPT,
  buildDealExtractionPrompt,
  buildReplySuggestionPrompt,
  buildThreadDigestPrompt,
} from "./prompts.js";
import {
  DealTermsOutputSchema,
  SmartRepliesOutputSchema,
  ThreadDigestOutputSchema,
  invalidCitations,
  sanitiseSources,
} from "./schemas.js";
import type {
  AssistantContext,
  ConversationSummaryResponse,
  DealTermsResponse,
  SmartRepliesResponse,
} from "./types.js";

/**
 * Orchestration for the three Mini-Me endpoints.
 *
 * CONTRACT WITH THE CALLER
 * - The caller has already authorised access to the conversation and has
 *   already loaded the rows this module is allowed to see. Nothing here reads
 *   the database for conversation data, so a bug in this module cannot widen
 *   data access. (Retrieval may read the knowledge index; it reads nothing
 *   about a member.)
 * - Every function returns `null` when the assistant is off, times out, or
 *   produces something that fails validation. The caller then runs its
 *   deterministic implementation. A provider outage is a slow assistant, not a
 *   broken chat.
 * - No function writes money, KYC, contract or dispute state. Phase 1 is
 *   read-and-draft only.
 */

function retrievalQuery(context: AssistantContext): string {
  return [
    context.subject,
    context.customPrompt,
    ...context.messages.slice(-4).map((message) => message.body),
  ].join(" ");
}

function retrieve(context: AssistantContext): Promise<KnowledgeHit[]> {
  const topK = resolveAiConfig()?.retrievalTopK ?? 4;
  const query = retrievalQuery(context);
  // An empty query would otherwise retrieve nothing and ground the answer in
  // nothing, which is the failure mode the corpus exists to prevent. Retrieval
  // never throws: a broken index degrades to the lexical scorer.
  return searchKnowledgeForAssistant(query || context.subject, topK).then(
    (outcome) => outcome.hits,
  );
}

function logInvocation(params: {
  kind: "suggest-replies" | "summarize" | "extract-deal";
  context: AssistantContext;
  hits: KnowledgeHit[];
  startedAt: number;
  outcome: "ok" | "invalid" | "error";
  sources?: string[];
  error?: string;
}): void {
  const config = resolveAiConfig();
  logger.info(
    {
      ai: {
        kind: params.kind,
        conversationId: params.context.conversationId,
        provider: config?.provider ?? "none",
        model: config?.model ?? null,
        outcome: params.outcome,
        latencyMs: Date.now() - params.startedAt,
        retrieved: citationIds(params.hits),
        sources: params.sources ?? [],
        error: params.error,
      },
    },
    "ai.assistant.invoked",
  );
}

function warnInvalidCitations(
  kind: string,
  conversationId: string,
  invalid: string[],
): void {
  if (invalid.length === 0) return;
  logger.warn(
    { ai: { kind, conversationId, invalid } },
    "ai.assistant.fabricated_citation",
  );
}

export function assistantIsEnabled(): boolean {
  return isAiConfigured();
}

// === SUGGEST REPLIES ===
export async function generateSuggestedReplies(
  context: AssistantContext,
): Promise<SmartRepliesResponse | null> {
  if (!isAiConfigured()) return null;

  const startedAt = Date.now();
  const hits = await retrieve(context);

  try {
    const raw = await generateJson({
      system: ASSISTANT_SYSTEM_PROMPT,
      prompt: buildReplySuggestionPrompt(context, hits),
    });

    const parsed = SmartRepliesOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "suggest-replies",
        context,
        hits,
        startedAt,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    const invalid = invalidCitations(parsed.data.sources, citationIds(hits));
    warnInvalidCitations("suggest-replies", context.conversationId, invalid);
    const sources = sanitiseSources(parsed.data.sources, hits);

    const items = parsed.data.items.map((item) => ({
      id: item.id,
      label: item.label,
      text: item.text,
      ...(item.rationale ? { rationale: item.rationale } : {}),
      ...(item.category ? { category: item.category } : {}),
    }));

    logInvocation({
      kind: "suggest-replies",
      context,
      hits,
      startedAt,
      outcome: "ok",
      sources,
    });

    return {
      suggestions: items.map((item) => item.text),
      items,
      context: parsed.data.context,
      actionChips: parsed.data.actionChips,
      agentNote: parsed.data.agentNote,
      toneUsed: context.tone,
      sources,
    };
  } catch (err) {
    logInvocation({
      kind: "suggest-replies",
      context,
      hits,
      startedAt,
      outcome: "error",
      error: err instanceof AiProviderError ? err.message : "unknown",
    });
    return null;
  }
}

// === THREAD DIGEST ===
export async function generateThreadDigest(
  context: AssistantContext,
): Promise<ConversationSummaryResponse | null> {
  if (!isAiConfigured()) return null;

  const startedAt = Date.now();
  const hits = await retrieve(context);

  try {
    const raw = await generateJson({
      system: ASSISTANT_SYSTEM_PROMPT,
      prompt: buildThreadDigestPrompt(context, hits),
    });

    const parsed = ThreadDigestOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "summarize",
        context,
        hits,
        startedAt,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    const rawSources = parsed.data.sources;
    warnInvalidCitations(
      "summarize",
      context.conversationId,
      invalidCitations(rawSources, citationIds(hits)),
    );
    const sources = sanitiseSources(rawSources, hits);

    logInvocation({
      kind: "summarize",
      context,
      hits,
      startedAt,
      outcome: "ok",
      sources,
    });

    const budget = parsed.data.agreedBudgetETB;
    return {
      topic: parsed.data.topic,
      keyPoints: parsed.data.keyPoints,
      agreedBudgetETB:
        budget === null || budget === undefined ? null : String(budget),
      detectedTimeline: parsed.data.detectedTimeline,
      nextStep: parsed.data.nextStep,
      messageCount: context.messageCount ?? context.messages.length,
      lastActivity: context.lastActivity ?? new Date().toISOString(),
      sources,
    };
  } catch (err) {
    logInvocation({
      kind: "summarize",
      context,
      hits,
      startedAt,
      outcome: "error",
      error: err instanceof AiProviderError ? err.message : "unknown",
    });
    return null;
  }
}

// === DEAL EXTRACTION ===
export async function generateDealTerms(
  context: AssistantContext,
): Promise<DealTermsResponse | null> {
  if (!isAiConfigured()) return null;

  const startedAt = Date.now();
  const hits = await retrieve(context);

  try {
    const raw = await generateJson({
      system: ASSISTANT_SYSTEM_PROMPT,
      prompt: buildDealExtractionPrompt(context, hits),
    });

    const parsed = DealTermsOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "extract-deal",
        context,
        hits,
        startedAt,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    const rawSources = parsed.data.sources;
    warnInvalidCitations(
      "extract-deal",
      context.conversationId,
      invalidCitations(rawSources, citationIds(hits)),
    );
    const sources = sanitiseSources(rawSources, hits);

    logInvocation({
      kind: "extract-deal",
      context,
      hits,
      startedAt,
      outcome: "ok",
      sources,
    });

    return {
      suggestedTitle: parsed.data.suggestedTitle,
      suggestedBudgetETB: parsed.data.suggestedBudgetETB,
      estimatedDays: parsed.data.estimatedDays,
      confidence: parsed.data.confidence,
      readyForEscrow: parsed.data.readyForEscrow,
      sources,
    };
  } catch (err) {
    logInvocation({
      kind: "extract-deal",
      context,
      hits,
      startedAt,
      outcome: "error",
      error: err instanceof AiProviderError ? err.message : "unknown",
    });
    return null;
  }
}
