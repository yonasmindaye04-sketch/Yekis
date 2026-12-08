// === IMPORTS ===
import type { z } from "zod";
import { searchKnowledge } from "../knowledge.js";
import {
  AssistantAnswerOutputSchema,
  DealTermsOutputSchema,
  SmartRepliesOutputSchema,
  ThreadDigestOutputSchema,
  invalidCitations,
} from "../schemas.js";

/**
 * The assistant eval harness.
 *
 * WHAT IT IS FOR
 * An assistant that is never measured drifts silently: a prompt edit, a model
 * upgrade or a corpus change can make answers worse and nothing fails. This
 * harness turns "does the assistant still behave" into a pass/fail check that
 * runs in `test:unit`, with no API key and no database.
 *
 * There are two halves, because the two failure modes are different:
 *
 *   - Retrieval: did the right knowledge article come back? A wrong article
 *     means the answer cannot be grounded no matter how good the model is.
 *   - Output: does a model reply satisfy the schema, and does it cite only
 *     articles that were actually retrieved? These cases replay fixed
 *     payloads through the same validators production uses, so a fabricated
 *     citation is caught in CI rather than in a user's chat.
 *
 * Live evaluation (a real model call against the same cases) lives in
 * `apps/backend/scripts/eval-assistant.ts`. CI runs the replay half only,
 * because it must not depend on a provider key or network access.
 */

export type GoldenKind = "suggest-replies" | "digest" | "deal" | "answer";

export interface RetrievalCase {
  id: string;
  query: string;
  /** Ids that must appear in the top results for the case to pass. */
  expectIds: string[];
}

export interface OutputCase {
  id: string;
  kind: GoldenKind;
  payload: unknown;
  /** What retrieval produced for this input; citations must be a subset. */
  retrievedIds: string[];
  expect: "valid" | "reject";
}

const OUTPUT_SCHEMAS: Record<GoldenKind, z.ZodTypeAny> = {
  "suggest-replies": SmartRepliesOutputSchema,
  digest: ThreadDigestOutputSchema,
  deal: DealTermsOutputSchema,
  answer: AssistantAnswerOutputSchema,
};

export interface RetrievalResult {
  id: string;
  passed: boolean;
  expected: string[];
  got: string[];
}

export interface OutputResult {
  id: string;
  passed: boolean;
  expect: "valid" | "reject";
  reason?: "schema" | "citation";
  detail?: string;
}

export function schemaFor(kind: GoldenKind): z.ZodTypeAny {
  return OUTPUT_SCHEMAS[kind];
}

export function evaluateRetrieval(
  testCase: RetrievalCase,
  limit = 4,
): RetrievalResult {
  const got = searchKnowledge(testCase.query, limit).map(
    (hit) => hit.article.id,
  );
  return evaluateRetrievalIds(testCase, got);
}

/** Score a case against ids that came from any retriever (lexical or hybrid). */
export function evaluateRetrievalIds(
  testCase: RetrievalCase,
  got: string[],
): RetrievalResult {
  return {
    id: testCase.id,
    passed: testCase.expectIds.every((id) => got.includes(id)),
    expected: testCase.expectIds,
    got,
  };
}

export interface RetrievalMetrics {
  /** Fraction of cases whose expected articles all appear in the top k. */
  recallAtK: number;
  /** Mean reciprocal rank of the first expected article. */
  mrr: number;
  k: number;
  cases: number;
}

/**
 * Corpus-level retrieval metrics.
 *
 * Recall@k is the gate; MRR is reported because it distinguishes "found it
 * first" from "found it fourth", which a small corpus makes visible long before
 * recall moves.
 */
export function retrievalMetrics(
  results: RetrievalResult[],
  k = 4,
): RetrievalMetrics {
  if (results.length === 0) return { recallAtK: 0, mrr: 0, k, cases: 0 };
  let hits = 0;
  let reciprocalRankSum = 0;
  for (const result of results) {
    if (result.passed) hits += 1;
    const rank = result.got.findIndex((id) => result.expected.includes(id));
    reciprocalRankSum += rank === -1 ? 0 : 1 / (rank + 1);
  }
  return {
    recallAtK: hits / results.length,
    mrr: reciprocalRankSum / results.length,
    k,
    cases: results.length,
  };
}

export function evaluateOutputCase(testCase: OutputCase): OutputResult {
  const parsed = schemaFor(testCase.kind).safeParse(testCase.payload);

  if (!parsed.success) {
    return {
      id: testCase.id,
      // A rejection is the expected outcome for a case that should fail.
      passed: testCase.expect === "reject",
      expect: testCase.expect,
      reason: "schema",
      detail: parsed.error.issues[0]?.message,
    };
  }

  const sources = (parsed.data as { sources?: string[] }).sources;
  const invalid = invalidCitations(sources, testCase.retrievedIds);

  return {
    id: testCase.id,
    // A fabricated citation must fail, even when the shape is otherwise valid.
    passed:
      testCase.expect === "valid"
        ? invalid.length === 0
        : invalid.length > 0,
    expect: testCase.expect,
    reason: invalid.length > 0 ? "citation" : undefined,
    detail: invalid.length > 0 ? `fabricated: ${invalid.join(", ")}` : undefined,
  };
}
