import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { consumeRateLimit, type RateLimitRule } from "../../lib/rateLimit.js";

/**
 * Per-actor budgets for hosted AI calls.
 *
 * The IP limiter on `/ai/ask` is not enough once a member has a signed-in
 * identity: one account can rotate IPs, and thread assistance has no
 * AI-specific limiter at all. These counters are keyed by the authenticated
 * user (and conversation where one is supplied) and held in the same Redis as
 * the other rate limits.
 *
 * Redis is a cache. If it is unreachable the budget fails open and logs, as
 * the existing rate limiter does; provider timeouts and the circuit breaker
 * still bound the cost of a single request.
 */

export interface AiBudgetRule extends RateLimitRule {
  unit: "user" | "conversation";
}

export interface AiBudgetDecision {
  allowed: boolean;
  /** Which counter denied the request, when it did. */
  scope?: "user" | "conversation";
  window?: "minute" | "day" | "hour";
  limit?: number;
  retryAfterSec?: number;
  reason?: string;
}

/** Exposed for tests and operator diagnostics; no secrets in the rules. */
export function aiBudgetRules(): AiBudgetRule[] {
  return [
    {
      scope: "ai:user:minute",
      unit: "user",
      windowSec: 60,
      limit: env.AI_USER_REQUESTS_PER_MINUTE,
    },
    {
      scope: "ai:user:day",
      unit: "user",
      windowSec: 86_400,
      limit: env.AI_USER_REQUESTS_PER_DAY,
    },
    {
      scope: "ai:conversation:hour",
      unit: "conversation",
      windowSec: 3_600,
      limit: env.AI_CONVERSATION_REQUESTS_PER_HOUR,
    },
  ];
}

export async function consumeAiBudget(params: {
  userId: string;
  conversationId?: string | null;
}): Promise<AiBudgetDecision> {
  if (env.RATE_LIMIT_DISABLED) return { allowed: true };
  if (!params.userId) return { allowed: true };

  for (const rule of aiBudgetRules()) {
    if (rule.unit === "conversation" && !params.conversationId) continue;
    const key =
      rule.unit === "user"
        ? `user:${params.userId}`
        : `conversation:${params.conversationId}`;
    try {
      const result = await consumeRateLimit(rule, key);
      if (!result.allowed) {
        const window =
          rule.windowSec === 60 ? "minute" : rule.windowSec === 3_600 ? "hour" : "day";
        return {
          allowed: false,
          scope: rule.unit,
          window,
          limit: rule.limit,
          retryAfterSec: result.resetSec,
          reason: `AI ${window} budget reached`,
        };
      }
    } catch (err) {
      logger.warn({ err, scope: rule.scope }, "ai.budget: counter unavailable; failing open");
      return { allowed: true };
    }
  }
  return { allowed: true };
}
