import { env } from "../../config/env.js";

/**
 * Small in-process circuit breaker for the generation provider.
 *
 * Free hosted inference has no availability guarantee. Without a breaker,
 * every request during an outage pays the full timeout before falling back.
 * The breaker is keyed by provider/base URL/model and is intentionally
 * process-local: it is an availability optimisation, not durable state.
 */

interface CircuitState {
  consecutiveFailures: number;
  openUntil: number;
}

const circuits = new Map<string, CircuitState>();

export function providerCircuitKey(config: {
  provider: string;
  baseUrl: string;
  model: string;
}): string {
  return `${config.provider}|${config.baseUrl}|${config.model}`;
}

export function isCircuitOpen(key: string, now = Date.now()): boolean {
  const state = circuits.get(key);
  if (!state) return false;
  if (state.openUntil > now) return true;
  if (state.openUntil > 0) circuits.delete(key);
  return false;
}

export function circuitRetryAfterMs(key: string, now = Date.now()): number {
  const state = circuits.get(key);
  if (!state || state.openUntil <= now) return 0;
  return state.openUntil - now;
}

export function recordProviderSuccess(key: string): void {
  circuits.delete(key);
}

export function recordProviderFailure(key: string, now = Date.now()): void {
  const current = circuits.get(key) ?? {
    consecutiveFailures: 0,
    openUntil: 0,
  };
  if (current.openUntil > 0 && current.openUntil <= now) {
    current.consecutiveFailures = 0;
    current.openUntil = 0;
  }
  current.consecutiveFailures += 1;
  if (current.consecutiveFailures >= env.AI_CIRCUIT_FAILURE_THRESHOLD) {
    current.openUntil = now + env.AI_CIRCUIT_COOLDOWN_MS;
  }
  circuits.set(key, current);
}

/**
 * Only transport/availability faults open the breaker. Malformed model output
 * is a schema/grounding problem and is handled by the per-request fallback; it
 * must not make a healthy endpoint look down.
 */
export function isTransientProviderFailure(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: unknown }).status;
  if (status === 429) return true;
  if (typeof status === "number" && status >= 500) return true;
  const message = err instanceof Error ? err.message : "";
  return /timed out|request failed/i.test(message);
}

export function providerCircuitStatus(now = Date.now()): {
  open: boolean;
  openUntil: string | null;
} {
  let openUntil = 0;
  for (const [key, state] of circuits) {
    if (state.openUntil > now) {
      openUntil = Math.max(openUntil, state.openUntil);
    } else if (state.openUntil > 0) {
      circuits.delete(key);
    }
  }
  return {
    open: openUntil > now,
    openUntil: openUntil > now ? new Date(openUntil).toISOString() : null,
  };
}

/** Test hook; not called in production paths. */
export function resetProviderCircuits(): void {
  circuits.clear();
}
