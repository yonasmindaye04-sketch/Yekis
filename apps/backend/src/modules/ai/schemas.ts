// === IMPORTS ===
import { z } from "zod";
import type { KnowledgeHit } from "./knowledge.js";

/**
 * Output schemas.
 *
 * The model is asked for JSON, but "asked for JSON" is not a guarantee: these
 * schemas are the actual contract. A reply that fails validation is discarded
 * and the deterministic assistant answers instead, so the API never returns a
 * half-shaped object to the client.
 */

export const ReplyCategorySchema = z.enum([
  "APPROVAL",
  "NEGOTIATION",
  "DELIVERY",
  "CLARIFICATION",
  "FOLLOW_UP",
]);

export const ActionChipTypeSchema = z.enum([
  "EXTRACT_DEAL",
  "SUMMARIZE",
  "OPEN_CONTRACTS",
  "INSERT_MILESTONE_UPDATE",
  "ASK_YEKIS_BOT",
]);

export const YekisBotContextSchema = z
  .object({
    stage: z.string().min(1).max(80),
    contractId: z.string().max(80).nullable().optional(),
    contractTitle: z.string().max(200).nullable().optional(),
    milestoneId: z.string().max(80).nullable().optional(),
    milestoneTitle: z.string().max(200).nullable().optional(),
    milestoneAmountETB: z.string().max(40).nullable().optional(),
    escrowState: z.string().max(60).nullable().optional(),
    gigTitle: z.string().max(200).nullable().optional(),
  })
  .optional();

export const SmartReplyItemSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(1).max(40),
  text: z.string().min(1).max(1_200),
  rationale: z.string().max(300).optional(),
  category: ReplyCategorySchema.optional(),
});

export const SmartRepliesOutputSchema = z.object({
  agentNote: z.string().max(400).optional(),
  context: YekisBotContextSchema,
  items: z.array(SmartReplyItemSchema).min(1).max(3),
  actionChips: z
    .array(
      z.object({
        id: z.string().min(1).max(60),
        label: z.string().min(1).max(40),
        actionType: ActionChipTypeSchema,
        payload: z.string().max(300).optional(),
      }),
    )
    .max(4)
    .optional(),
  sources: z.array(z.string()).optional(),
});

export const ThreadDigestOutputSchema = z.object({
  topic: z.string().min(1).max(200),
  keyPoints: z.array(z.string().min(1).max(300)).min(1).max(8),
  agreedBudgetETB: z.union([z.string(), z.number()]).nullable().optional(),
  detectedTimeline: z.string().min(1).max(200),
  nextStep: z.string().min(1).max(300),
  sources: z.array(z.string()).optional(),
});

/**
 * Draft milestone terms.
 *
 * `suggestedBudgetETB` and `estimatedDays` are nullable on purpose: a thread
 * that never states a budget or a timeline must produce `null`, not a
 * plausible-looking placeholder. This is a money flow — a fabricated 5000 ETB
 * reads to the client as an extracted fact.
 */
export const DealTermsOutputSchema = z.object({
  suggestedTitle: z.string().min(1).max(200),
  suggestedBudgetETB: z.number().positive().max(100_000_000).nullable(),
  estimatedDays: z.number().int().positive().max(365).nullable(),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
  readyForEscrow: z.boolean(),
  sources: z.array(z.string()).optional(),
});

/**
 * The platform-wide answer.
 *
 * `answer` is the short answer a member reads; `steps` are the ordered things
 * to do; `relatedQuestions` keep the conversation going without the member
 * having to invent the next question. `confidence` is the model's own read of
 * how well the corpus covers the question — the service lowers it further when
 * a claim cannot be traced.
 */
export const AssistantAnswerOutputSchema = z.object({
  answer: z.string().min(1).max(1_500),
  steps: z.array(z.string().min(1).max(240)).max(6).optional(),
  relatedQuestions: z.array(z.string().min(1).max(160)).max(4).optional(),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
  sources: z.array(z.string()).optional(),
});

export type SmartRepliesOutput = z.infer<typeof SmartRepliesOutputSchema>;
export type ThreadDigestOutput = z.infer<typeof ThreadDigestOutputSchema>;
export type DealTermsOutput = z.infer<typeof DealTermsOutputSchema>;
export type AssistantAnswerOutput = z.infer<typeof AssistantAnswerOutputSchema>;

/**
 * Anti-hallucination check.
 *
 * A citation is only trustworthy if it names an article that was actually
 * retrieved for this request. Anything else — a plausible-looking `KB:escrow`
 * that does not exist, or an id from another thread — is fabricated and is
 * removed before the answer leaves the module.
 */
/**
 * Normalise the way a model writes a citation.
 *
 * The prompt renders articles as `[KB:auto-release]`, and models copy that form
 * back as `"KB:auto-release"` often enough to matter. Stripping the label here
 * means a correctly grounded answer is not logged as fabricated and does not
 * lose its sources in the UI. Anything else is left untouched so a genuinely
 * invented id still fails the check.
 */
export function normaliseCitationId(source: string): string {
  return source
    .trim()
    .replace(/^kb\s*[:#-]\s*/i, "")
    .trim();
}

export function invalidCitations(
  sources: string[] | undefined,
  allowedIds: string[],
): string[] {
  if (!sources || sources.length === 0) return [];
  const allowed = new Set(allowedIds);
  return sources
    .map(normaliseCitationId)
    .filter((source) => !allowed.has(source));
}

/** Keeps only citations the retrieval layer actually produced. */
export function sanitiseSources(
  sources: string[] | undefined,
  hits: KnowledgeHit[],
): string[] {
  if (!sources || sources.length === 0) return [];
  const allowed = new Set(hits.map((hit) => hit.article.id));
  return Array.from(
    new Set(
      sources
        .map(normaliseCitationId)
        .filter((source) => allowed.has(source)),
    ),
  );
}
