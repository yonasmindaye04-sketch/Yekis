// === IMPORTS ===
import { logger } from "../../lib/logger.js";
import {
  AiProviderError,
  generateJson,
  isAiConfigured,
  resolveAiConfig,
} from "./provider.js";
import {
  applyConfidenceThreshold,
  getRuntimeAgentConfig,
  recordInvocation,
  type RuntimeAgentConfig,
} from "../ai-support/runtime.js";
import {
  citationIds,
  HIGH_CONFIDENCE_NORMALIZED,
  MAX_ASSISTANT_ARTICLES,
  normalizeRelevanceScore,
  type KnowledgeHit,
} from "./knowledge.js";
import { searchKnowledgeForAssistant } from "./retrieval.js";
import {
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
  citationForHit,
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
import { aiSurfaceAllowed } from "./data-policy.js";
import {
  containsPii,
  redactAssistantContext,
  redactPii,
} from "./redaction.js";
import { toPlainText } from "./plainText.js";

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

/** The prompt-side cap: a configured top-k can never exceed the three-article rule. */
export function assistantRetrievalLimit(configured: number): number {
  if (!Number.isFinite(configured) || configured < 1) return MAX_ASSISTANT_ARTICLES;
  return Math.min(MAX_ASSISTANT_ARTICLES, Math.floor(configured));
}

function retrieve(
  context: AssistantContext,
  runtime: RuntimeAgentConfig,
): Promise<KnowledgeHit[]> {
  const topK = assistantRetrievalLimit(
    runtime.retrievalTopK || resolveAiConfig()?.retrievalTopK || MAX_ASSISTANT_ARTICLES,
  );
  const query = retrievalQuery(context);
  const audience: "member" | "staff" = context.isStaff ? "staff" : "member";
  // An empty query would otherwise retrieve nothing and ground the answer in
  // nothing, which is the failure mode the corpus exists to prevent. Retrieval
  // never throws: a broken index degrades to the lexical scorer.
  return searchKnowledgeForAssistant(query || context.subject, topK, undefined, audience).then(
    (outcome) => outcome.hits,
  );
}

/** Retrieve for a free-form question rather than for a chat thread. */
async function retrieveForQuestion(
  question: string,
  runtime: RuntimeAgentConfig,
  audience: "member" | "staff" = "member",
): Promise<KnowledgeHit[]> {
  const topK = assistantRetrievalLimit(
    runtime.retrievalTopK || resolveAiConfig()?.retrievalTopK || MAX_ASSISTANT_ARTICLES,
  );
  const outcome = await searchKnowledgeForAssistant(question, topK, undefined, audience);
  return outcome.hits;
}

function logInvocation(params: {
  kind: "suggest-replies" | "summarize" | "extract-deal";
  context: AssistantContext;
  hits: KnowledgeHit[];
  startedAt: number;
  runtime: RuntimeAgentConfig;
  outcome: "ok" | "invalid" | "error";
  sources?: string[];
  error?: string;
}): void {
  const config = params.runtime.provider;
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
  void recordInvocation({
    kind: params.kind,
    answer: undefined,
    conversationId: params.context.conversationId,
    provider: config?.provider ?? "none",
    model: config?.model ?? null,
    answeredBy: config ? "ai" : "knowledge",
    outcome: params.outcome === "ok" ? "ok" : params.outcome,
    latencyMs: Date.now() - params.startedAt,
    sources: params.sources ?? [],
    error: params.error ?? null,
    configVersion: params.runtime.version,
  });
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
  if (!aiSurfaceAllowed("thread_suggest_replies")) return null;

  const runtime = await getRuntimeAgentConfig();
  if (!runtime.provider) return null;
  const startedAt = Date.now();
  const hits = await retrieve(context, runtime);
  const modelContext = redactAssistantContext(context);

  try {
    const raw = await generateJson({
      system: runtime.systemPrompt,
      prompt: buildReplySuggestionPrompt(modelContext, hits),
      surface: "thread_suggest_replies",
      config: runtime.provider,
    });

    const parsed = SmartRepliesOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "suggest-replies",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    if (
      containsPii(
        parsed.data.items
          .map((item) => `${item.label} ${item.text} ${item.rationale ?? ""}`)
          .join("\n"),
      )
    ) {
      logInvocation({
        kind: "suggest-replies",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: "model output contained PII",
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
      runtime,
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
      runtime,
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
  if (!aiSurfaceAllowed("thread_digest")) return null;

  const runtime = await getRuntimeAgentConfig();
  if (!runtime.provider) return null;
  const startedAt = Date.now();
  const hits = await retrieve(context, runtime);
  const modelContext = redactAssistantContext(context);

  try {
    const raw = await generateJson({
      system: runtime.systemPrompt,
      prompt: buildThreadDigestPrompt(modelContext, hits),
      surface: "thread_digest",
      config: runtime.provider,
    });

    const parsed = ThreadDigestOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "summarize",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    if (
      containsPii(
        [
          parsed.data.topic,
          ...parsed.data.keyPoints,
          parsed.data.detectedTimeline,
          parsed.data.nextStep,
        ].join("\n"),
      )
    ) {
      logInvocation({
        kind: "summarize",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: "model output contained PII",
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
      runtime,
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
      runtime,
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
  if (!aiSurfaceAllowed("thread_extract_deal")) return null;

  const runtime = await getRuntimeAgentConfig();
  if (!runtime.provider) return null;
  const startedAt = Date.now();
  const hits = await retrieve(context, runtime);
  const modelContext = redactAssistantContext(context);

  try {
    const raw = await generateJson({
      system: runtime.systemPrompt,
      prompt: buildDealExtractionPrompt(modelContext, hits),
      surface: "thread_extract_deal",
      config: runtime.provider,
    });

    const parsed = DealTermsOutputSchema.safeParse(raw);
    if (!parsed.success) {
      logInvocation({
        kind: "extract-deal",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: parsed.error.issues[0]?.message,
      });
      return null;
    }

    if (
      containsPii(
        [parsed.data.suggestedTitle, parsed.data.confidence].join("\n"),
      )
    ) {
      logInvocation({
        kind: "extract-deal",
        context,
        hits,
        startedAt,
        runtime,
        outcome: "invalid",
        error: "model output contained PII",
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
      runtime,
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
      runtime,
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
  const runtime = await getRuntimeAgentConfig();
  const text = question.question.trim();
  const detection = detectIntent(text);
  const intent: AssistantIntent = detection.intent;
  const actionRequest = detectActionRequest(text);

  const finish = (
    answer: AssistantAnswerResponse,
    meta: { outcome?: string; error?: string; grounded?: boolean | null } = {},
  ): AssistantAnswerResponse => {
    void recordInvocation({
      kind: "answer",
      question: text,
      answer: answer.answer,
      conversationId: question.conversationId ?? null,
      userId: question.userId ?? null,
      intent,
      answeredBy: answer.answeredBy,
      outcome: meta.outcome ?? (runtime.enabled ? "ok" : "disabled"),
      grounded: meta.grounded ?? answer.grounded,
      confidence: answer.confidence,
      actionRequest,
      latencyMs: Date.now() - startedAt,
      sources: answer.sources,
      error: meta.error ?? null,
      provider: runtime.provider?.provider ?? "none",
      model: runtime.provider?.model ?? null,
      configVersion: runtime.version,
    });
    return answer;
  };

  const audience: "member" | "staff" = question.isStaff ? "staff" : "member";
  let hits = await retrieveForQuestion(text, runtime, audience);
  if (actionRequest) hits = withLimitsArticle(hits);

  const knowledgeText = hits
    .map((hit) => `${hit.article.title} ${hit.article.body}`)
    .join("\n");

  if (!runtime.provider) {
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
          outcome: runtime.enabled ? "ok" : "disabled",
          answeredBy: "knowledge",
          latencyMs: Date.now() - startedAt,
          retrieved: citationIds(hits),
          configVersion: runtime.version,
        },
      },
      "ai.assistant.invoked",
    );
    return finish(answer, { grounded: answer.grounded });
  }

  try {
    const raw = await generateJson({
      system: runtime.systemPrompt,
      prompt: buildAnswerPrompt(
        { ...question, question: redactPii(question.question) },
        hits,
      ),
      surface: "policy_answer",
      config: runtime.provider,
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
      return finish(
        buildGroundedAnswer({
          question,
          hits,
          intent,
          actionRequest,
        }),
        { outcome: "invalid", error: parsed.error.issues[0]?.message },
      );
    }

    // The chat panel renders plain text, so Markdown from the model would show
    // up as literal `**`, `#` and bullet symbols. Strip the markers here, at
    // the boundary, instead of trusting the prompt rule.
    const answerText = toPlainText(parsed.data.answer);
    if (!answerText) {
      return finish(
        buildGroundedAnswer({
          question,
          hits,
          intent,
          actionRequest,
        }),
        { outcome: "invalid", error: "empty answer after plain-text cleanup" },
      );
    }
    const steps = parsed.data.steps
      ?.map((step) => toPlainText(step))
      .filter((step) => step.length > 0);
    const relatedQuestions = parsed.data.relatedQuestions
      ?.map((related) => toPlainText(related))
      .filter((related) => related.length > 0);

    // Never forward output that contains an identifier the model was never
    // meant to see. The deterministic policy answer is safe instead.
    if (
      containsPii(
        [answerText, ...(steps ?? []), ...(relatedQuestions ?? [])].join("\n"),
      )
    ) {
      logger.warn({ ai: { kind: "answer", intent } }, "ai.assistant.output_pii");
      return finish(
        buildGroundedAnswer({
          question,
          hits,
          intent,
          actionRequest,
        }),
        { outcome: "pii", error: "model output contained PII" },
      );
    }

    // A claim that the assistant performed a privileged action is worse than
    // no answer at all: a member who reads it will act on it. The answer is
    // discarded and the platform's own policy text answers instead.
    const forbidden = findForbiddenActionClaim(answerText);
    if (forbidden.forbidden) {
      logger.warn(
        { ai: { kind: "answer", intent, match: forbidden.match } },
        "ai.assistant.forbidden_action_claim",
      );
      return finish(
        buildGroundedAnswer({
          question,
          hits,
          intent,
          actionRequest,
        }),
        { outcome: "forbidden", error: forbidden.match },
      );
    }

    const invalid = invalidCitations(parsed.data.sources, citationIds(hits));
    warnInvalidCitations("answer", question.conversationId ?? "platform", invalid);
    const sources = sanitiseSources(parsed.data.sources, hits);

    // Every concrete number in the answer has to be traceable to a retrieved
    // article or to the member's own question.
    const grounding = verifyGroundedClaims(answerText, knowledgeText, text);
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

    const rawConfidence = grounding.grounded
      ? parsed.data.confidence
      : parsed.data.confidence === "HIGH"
        ? "MEDIUM"
        : "LOW";
    let confidence = applyConfidenceThreshold(
      rawConfidence,
      runtime.confidenceThreshold,
    );
    // A model's own confidence label is not enough: "High confidence" also
    // requires the top retrieved article to clear the tested relevance bar.
    if (
      confidence === "HIGH" &&
      (!hits[0] || normalizeRelevanceScore(hits[0].score) < HIGH_CONFIDENCE_NORMALIZED)
    ) {
      confidence = "MEDIUM";
    }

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
          provider: runtime.provider.provider,
          model: runtime.provider.model,
          outcome: "ok",
          answeredBy: "ai",
          grounded: grounding.grounded,
          latencyMs: Date.now() - startedAt,
          retrieved: citationIds(hits),
          sources,
          configVersion: runtime.version,
        },
      },
      "ai.assistant.invoked",
    );

    const response: AssistantAnswerResponse = {
      answer: answerText,
      steps: steps ?? stepsForIntent(intent),
      relatedQuestions:
        relatedQuestions ?? relatedQuestionsForIntent(intent),
      confidence,
      grounded: grounding.grounded,
      unsupportedClaims: grounding.unsupported,
      sources,
      citations: cited.map(citationForHit),
      intent,
      actionRequest,
      actionTypes: actionsForIntent(intent),
      answeredBy: "ai",
    };
    return finish(response);
  } catch (err) {
    const errorMessage =
      err instanceof AiProviderError ? err.message : "unknown";
    logger.warn(
      {
        err,
        ai: {
          kind: "answer",
          intent,
          outcome: "error",
          error: errorMessage,
        },
      },
      "ai.assistant.failed",
    );
    return finish(
      buildGroundedAnswer({
        question,
        hits,
        intent,
        actionRequest,
      }),
      { outcome: "error", error: errorMessage },
    );
  }
}
