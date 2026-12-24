import { env } from "../../config/env.js";

/**
 * Default-deny policy for content sent to a hosted AI provider.
 *
 * A provider key being present is not consent to send member content to a
 * third party. Each call site declares the surface it is about; only
 * `policy_answer` is allowed by default. The other surfaces need an explicit
 * server-side decision recorded by an operator after the privacy review:
 *
 * - AI_ALLOW_THREAD_CONTENT=true  — thread replies, digests and deal drafts
 * - AI_ALLOW_QUERY_EMBEDDINGS=true — member-text query embeddings for hybrid
 *   or vector retrieval
 *
 * This is deliberately an environment allow-list, not an admin-console
 * setting. An admin toggle in the support dashboard must not be able to
 * widen a data-transfer boundary.
 */

export type AiExternalSurface =
  | "policy_answer"
  | "thread_suggest_replies"
  | "thread_digest"
  | "thread_extract_deal"
  | "query_embedding";

export interface AiPolicyEnv {
  AI_ALLOW_THREAD_CONTENT?: boolean;
  AI_ALLOW_QUERY_EMBEDDINGS?: boolean;
}

export interface AiSurfaceDecision {
  allowed: boolean;
  reason: string | null;
}

const THREAD_SURFACES = new Set<AiExternalSurface>([
  "thread_suggest_replies",
  "thread_digest",
  "thread_extract_deal",
]);

export function evaluateAiSurface(
  surface: AiExternalSurface,
  source: AiPolicyEnv = env,
): AiSurfaceDecision {
  if (surface === "policy_answer") {
    return { allowed: true, reason: null };
  }

  if (THREAD_SURFACES.has(surface)) {
    return source.AI_ALLOW_THREAD_CONTENT === true
      ? { allowed: true, reason: null }
      : {
          allowed: false,
          reason:
            "member conversation content is blocked from external AI until an approved privacy decision; set AI_ALLOW_THREAD_CONTENT=true only after that approval",
        };
  }

  return source.AI_ALLOW_QUERY_EMBEDDINGS === true
    ? { allowed: true, reason: null }
    : {
        allowed: false,
        reason:
          "query embeddings are blocked from external AI until an approved privacy decision; lexical retrieval remains available",
      };
}

export function aiSurfaceAllowed(
  surface: AiExternalSurface,
  source: AiPolicyEnv = env,
): boolean {
  return evaluateAiSurface(surface, source).allowed;
}
