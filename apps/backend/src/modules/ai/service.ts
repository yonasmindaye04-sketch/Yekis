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
  buildAnswerPrompt,
  buildDealExtractionPrompt,
  buildReplySuggestionPrompt,
  buildThreadDigestPrompt,
} from "./prompts.js";
import {
  AssistantAnswerOutputSchema,
  DealTermsOutputSchema,
  SmartRepliesOutputSchema,
  ThreadDigestOutputSchema,
  invalidCitations,
  sanitiseSources,
} from "./schemas.js";
import {
  detectActionRequest,
  detectIntent,
  type AssistantIntent,
} from "./intent.js";
import {
  buildGroundedAnswer,
  actionsForIntent,
  limitsHit,
  relatedQuestionsForIntent,
  stepsForIntent,
} from "./answer.js";
import {
  findForbiddenActionClaim,
  verifyGroundedClaims,
} from "./grounding.js";
import type {
  AssistantAnswerResponse,
  AssistantContext,
  AssistantQuestion,
  ConversationSummaryResponse,
  DealTermsResponse,
  SmartRepliesResponse,
} from "./types.js";

/**
 * Orchestration for the three YekisBot endpoints.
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

/** Retrieve for a free-form question rather than for a chat thread. */
async function retrieveForQuestion(question: string): Promise<KnowledgeHit[]> {
  const topK = resolveAiConfig()?.retrievalTopK ?? 4;
  const outcome = await searchKnowledgeForAssistant(question, topK);
  return outcome.hits;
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

// === PLATFORM-WIDE ANSWER ===
//
// The three operations above are thread-scoped: they answer inside a
// conversation the caller has already been authorised to read. This one is
// not thread-scoped at all — a member can ask a question from any screen —
// so it reads no conversation and no personal record. It sees the question,
// the platform's own policy articles, and nothing else.
//
// It is also the one operation that ALWAYS answers. Where the other three
// return `null` and let the caller fall back, this one falls back to the
// platform's own policy text, so a member without a configured provider
// still gets the real rule instead of silence.

/**
 * Make sure the "what the assistant cannot do" article is in the set.
 *
 * A member who asks the assistant to act needs the refusal and the
 * explanation to come from the same corpus as the answer.
 */
function withLimitsArticle(hits: KnowledgeHit[]): KnowledgeHit[] {
  const limits = limitsHit();
  if (!limits) return hits;
  if (hits.some((hit) => hit.article.id === "limits")) return hits;
  if (hits.length === 0) return [limits];
  // The limits article replaces the weakest hit, so the refusal does not
  // push the article that actually answers the question out of the prompt.
  const trimmed = [...hits];
  trimmed.pop();
  return [...trimmed, limits];
}

export async function generateAssistantAnswer(
  question: AssistantQuestion,
): Promise<AssistantAnswerResponse> {
  const startedAt = Date.now();
  const text = question.question.trim();
  const detection = detectIntent(text);
  const intent: AssistantIntent = detection.intent;
  const actionRequest = detectActionRequest(text);

  let hits = await retrieveForQuestion(text);
  if (actionRequest) hits = withLimitsArticle(hits);

  const knowledgeText = hits
    .map((hit) => `${hit.article.title} ${hit.article.body}`)
    .join("\n");

  if (!isAiConfigured()) {
    const answer = buildGroundedAnswer({
      question,
      hits,
      intent,
      actionRequest,
    });
    logger.info(
      {
        ai: {
          kind: "answer",
          intent,
          provider: "none",
          outcome: "ok",
          answeredBy: "knowledge",
          latencyMs: Date.now() - startedAt,
          retrieved: citationIds(hits),
        },
      },
      "ai.assistant.invoked",
    );
    return answer;
  }

  try {
    const raw = await generateJson({
      system: ASSISTANT_SYSTEM_PROMPT,
      prompt: buildAnswerPrompt(question, hits),
    });

    const parsed = AssistantAnswerOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn(
        {
          ai: {
            kind: "answer",
            intent,
            outcome: "invalid",
            error: parsed.error.issues[0]?.message,
          },
        },
        "ai.assistant.invalid_answer",
      );
      return buildGroundedAnswer({
        question,
        hits,
        intent,
        actionRequest,
      });
    }

    // A claim that the assistant performed a privileged action is worse than
    // no answer at all: a member who reads it will act on it. The answer is
    // discarded and the platform's own policy text answers instead.
    const forbidden = findForbiddenActionClaim(parsed.data.answer);
    if (forbidden.forbidden) {
      logger.warn(
        { ai: { kind: "answer", intent, match: forbidden.match } },
        "ai.assistant.forbidden_action_claim",
      );
      return buildGroundedAnswer({
        question,
        hits,
        intent,
        actionRequest,
      });
    }

    const invalid = invalidCitations(parsed.data.sources, citationIds(hits));
    warnInvalidCitations("answer", question.conversationId ?? "platform", invalid);
    const sources = sanitiseSources(parsed.data.sources, hits);

    // Every concrete number in the answer has to be traceable to a retrieved
    // article or to the member's own question.
    const grounding = verifyGroundedClaims(parsed.data.answer, knowledgeText, text);
    if (!grounding.grounded) {
      logger.warn(
        {
          ai: {
            kind: "answer",
            intent,
            unsupported: grounding.unsupported,
          },
        },
        "ai.assistant.unverified_claim",
      );
    }

    const confidence = grounding.grounded
      ? parsed.data.confidence
      : parsed.data.confidence === "HIGH"
        ? "MEDIUM"
        : "LOW";

    // The citations are the articles the answer actually used, not every
    // article that was retrieved: showing a member four sources when the
    // answer used one teaches them to ignore the citations.
    const cited = sources.length
      ? hits.filter((hit) => sources.includes(hit.article.id))
      : hits.slice(0, 1);

    logger.info(
      {
        ai: {
          kind: "answer",
          intent,
          provider: resolveAiConfig()?.provider ?? "none",
          model: resolveAiConfig()?.model ?? null,
          outcome: "ok",
          answeredBy: "ai",
          grounded: grounding.grounded,
          latencyMs: Date.now() - startedAt,
          retrieved: citationIds(hits),
          sources,
        },
      },
      "ai.assistant.invoked",
    );

    return {
      answer: parsed.data.answer,
      steps: parsed.data.steps ?? stepsForIntent(intent),
      relatedQuestions:
        parsed.data.relatedQuestions ?? relatedQuestionsForIntent(intent),
      confidence,
      grounded: grounding.grounded,
      unsupportedClaims: grounding.unsupported,
      sources,
      citations: cited.map((hit) => ({
        id: hit.article.id,
        title: hit.article.title,
      })),
      intent,
      actionRequest,
      actionTypes: actionsForIntent(intent),
      answeredBy: "ai",
    };
  } catch (err) {
    logger.warn(
      {
        err,
        ai: {
          kind: "answer",
          intent,
          outcome: "error",
          error: err instanceof AiProviderError ? err.message : "unknown",
        },
      },
      "ai.assistant.failed",
    );
    return buildGroundedAnswer({
      question,
      hits,
      intent,
      actionRequest,
    });
  }
}
