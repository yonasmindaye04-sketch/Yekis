// === IMPORTS ===
import { env } from "../../config/env.js";
import { evaluateAiSurface, type AiExternalSurface } from "./data-policy.js";
import {
  circuitRetryAfterMs,
  isCircuitOpen,
  isTransientProviderFailure,
  providerCircuitKey,
  recordProviderFailure,
  recordProviderSuccess,
} from "./circuit.js";

/**
 * Provider abstraction for the AI assistant.
 *
 * WHY THIS IS PLAIN `fetch` AND NOT AN SDK
 * The rest of the backend talks to OpenSearch with a plain `fetch` rather than
 * a client package (see `modules/search/searchIndex.service.ts`). The same rule
 * applies here: a couple of REST shapes are all we need, an SDK would add a
 * dependency to every workspace install and to the lockfile gate, and a
 * provider outage must degrade to the deterministic assistant rather than crash
 * a request.
 *
 * PROVIDERS
 * - `gemini`  — Google's `generateContent` shape.
 * - `openai`  — OpenAI and any gateway that honours `response_format: json_object`.
 * - `nvidia`  — NVIDIA's hosted NIM catalogue (free tier). OpenAI-compatible,
 *   but JSON mode is not guaranteed across the rotating model catalogue, so the
 *   request omits `response_format` and relies on the prompt plus
 *   `parseJsonPayload` instead. See docs/AI_AGENTS_PLAN.md.
 *
 * CONFIGURATION IS OPTIONAL BY DESIGN
 * `AI_PROVIDER=none` (the default) means the platform behaves exactly as it did
 * before this module existed: `generateSmartReplies` and its siblings use their
 * deterministic implementations. Nothing here runs, and no key is required.
 */

export type AiProviderName = "gemini" | "openai" | "nvidia";

export interface AiConfig {
  provider: AiProviderName;
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxOutputTokens: number;
  temperature: number;
  retrievalTopK: number;
}

/** Raised for any provider-side failure: network, HTTP, timeout or bad JSON. */
export class AiProviderError extends Error {
  public readonly detail?: string;
  /** HTTP status for a provider response, when there was one. */
  public readonly status?: number;
  /** Seconds requested by a `Retry-After` header, when present. */
  public readonly retryAfterSec?: number;

  constructor(
    message: string,
    detail?: string,
    status?: number,
    retryAfterSec?: number,
  ) {
    super(message);
    this.name = "AiProviderError";
    this.detail = detail;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Seconds from a Retry-After header (delta-seconds or HTTP date). */
function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers?.get?.("retry-after");
  if (!raw) return undefined;
  const value = raw.trim();
  if (/^\d+$/.test(value)) return Math.max(0, Number(value));
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
/**
 * NVIDIA's hosted NIM inference ("build.nvidia.com") is OpenAI-compatible and
 * has a free tier. https://integrate.api.nvidia.com/v1 is the documented base
 * URL; the model catalogue at `/v1/models` rotates, so production must set
 * `AI_MODEL` explicitly (assertProductionSafety enforces that). The default
 * below is the fast Nemotron variant that was in the catalogue when this was
 * written; it is a development convenience, not a contract.
 */
const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

/** The subset of environment values this resolver reads. */
export interface AiEnvSource {
  AI_PROVIDER?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  AI_BASE_URL?: string;
  AI_TIMEOUT_MS?: number;
  AI_MAX_OUTPUT_TOKENS?: number;
  AI_TEMPERATURE?: number;
  AI_RETRIEVAL_TOP_K?: number;
  // NVIDIA's own variable names, accepted as aliases when AI_PROVIDER=nvidia
  // so an existing NIM setup does not have to rename its credentials. The AI_*
  // names remain canonical and win when both are set.
  NVIDIA_API_KEY?: string;
  NVIDIA_BASE_URL?: string;
  NVIDIA_MODEL?: string;
  NVIDIA_TIMEOUT_SECONDS?: number;
}

function positive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/**
 * Pure resolver, so the configuration rules can be unit-tested without
 * exporting the process environment. Returns `null` when the assistant is
 * deliberately off or when a provider was selected without a key — both mean
 * "use the deterministic assistant", never "run half-configured".
 */
export function resolveAiConfigFrom(source: AiEnvSource): AiConfig | null {
  const provider = (source.AI_PROVIDER ?? "none").trim().toLowerCase();
  if (provider === "none") return null;
  if (provider !== "gemini" && provider !== "openai" && provider !== "nvidia") {
    return null;
  }
  const isGemini = provider === "gemini";
  const isNvidia = provider === "nvidia";

  const apiKey = (
    source.AI_API_KEY ?? (isNvidia ? source.NVIDIA_API_KEY : undefined) ?? ""
  ).trim();
  if (apiKey === "") return null;

  const baseUrl = (
    source.AI_BASE_URL ??
    (isNvidia ? source.NVIDIA_BASE_URL : undefined) ??
    (isGemini
      ? DEFAULT_GEMINI_BASE_URL
      : isNvidia
        ? DEFAULT_NVIDIA_BASE_URL
        : DEFAULT_OPENAI_BASE_URL)
  )
    .trim()
    .replace(/\/+$/, "");
  const model = (
    source.AI_MODEL ??
    (isNvidia ? source.NVIDIA_MODEL : undefined) ??
    (isGemini
      ? DEFAULT_GEMINI_MODEL
      : isNvidia
        ? DEFAULT_NVIDIA_MODEL
        : DEFAULT_OPENAI_MODEL)
  ).trim();

  // `AI_TIMEOUT_MS` carries a schema default (env.ts) so it can never be told
  // apart from an explicit setting here. `NVIDIA_TIMEOUT_SECONDS` is the
  // provider-specific knob and is only set deliberately, so it wins when
  // present; otherwise honour `AI_TIMEOUT_MS` when it is a real value, and
  // fall back to the same 20 s floor the schema uses.
  const nvidiaTimeoutMs =
    isNvidia && source.NVIDIA_TIMEOUT_SECONDS
      ? Math.round(source.NVIDIA_TIMEOUT_SECONDS * 1000)
      : undefined;

  return {
    provider,
    apiKey,
    model,
    baseUrl,
    timeoutMs:
      nvidiaTimeoutMs && nvidiaTimeoutMs > 0
        ? nvidiaTimeoutMs
        : positive(source.AI_TIMEOUT_MS, 20_000),
    maxOutputTokens: positive(source.AI_MAX_OUTPUT_TOKENS, 1_200),
    temperature:
      typeof source.AI_TEMPERATURE === "number" &&
      source.AI_TEMPERATURE >= 0 &&
      source.AI_TEMPERATURE <= 2
        ? source.AI_TEMPERATURE
        : 0.4,
    retrievalTopK: Math.min(
      10,
      Math.floor(positive(source.AI_RETRIEVAL_TOP_K, 4)),
    ),
  };
}

export function resolveAiConfig(): AiConfig | null {
  return resolveAiConfigFrom(env as AiEnvSource);
}

export function isAiConfigured(): boolean {
  return resolveAiConfig() !== null;
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

interface OpenAiResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

/**
 * Pull the JSON object out of a model reply.
 *
 * Providers occasionally wrap JSON in a markdown fence despite the instruction
 * not to. Stripping fences and slicing to the outermost braces is cheaper and
 * more predictable than asking the model again.
 */
export function parseJsonPayload(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new AiProviderError("AI reply did not contain a JSON object");
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as unknown;
  } catch (err) {
    throw new AiProviderError(
      "AI reply was not valid JSON",
      err instanceof Error ? err.message : String(err),
    );
  }
}

async function callGemini(
  config: AiConfig,
  params: GenerateJsonParams,
  signal: AbortSignal,
): Promise<string> {
  // Authenticate with a header rather than a query parameter so the key
  // cannot leak through a proxy access log.
  const url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": config.apiKey,
    },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.system }] },
      contents: [{ role: "user", parts: [{ text: params.prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: config.temperature,
        maxOutputTokens: params.maxOutputTokens ?? config.maxOutputTokens,
      },
    }),
  });

  if (!response.ok) {
    throw new AiProviderError(
      `Gemini returned HTTP ${response.status}`,
      undefined,
      response.status,
      retryAfterSeconds(response),
    );
  }

  const payload = (await response.json()) as GeminiResponse;
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  if (!text) throw new AiProviderError("Gemini returned no text");
  return text;
}

async function callOpenAiCompatible(
  config: AiConfig,
  params: GenerateJsonParams,
  signal: AbortSignal,
  jsonMode: boolean,
): Promise<string> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.prompt },
      ],
      // Only where it is known to be supported. NVIDIA's catalogue includes
      // models that reject `response_format` with 400, and the prompt already
      // asks for one JSON object; `parseJsonPayload` handles a fenced reply.
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      temperature: config.temperature,
      max_tokens: params.maxOutputTokens ?? config.maxOutputTokens,
    }),
  });

  if (!response.ok) {
    throw new AiProviderError(
      `AI provider returned HTTP ${response.status}`,
      undefined,
      response.status,
      retryAfterSeconds(response),
    );
  }

  const payload = (await response.json()) as OpenAiResponse;
  const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new AiProviderError("AI provider returned no text");
  return text;
}

export interface GenerateJsonParams {
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  /**
   * Data-policy surface for this call. Required so a new call site cannot
   * accidentally bypass the default-deny gate.
   */
  surface: AiExternalSurface;
  /** Injected by tests; production uses the process configuration. */
  config?: AiConfig | null;
}

/**
 * Make one completion request and return the parsed JSON object.
 *
 * The caller validates the object against a Zod schema. A malformed reply is a
 * normal outcome (models drift), so it raises `AiProviderError` and the chat
 * service falls back rather than returning half an answer.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJsonOnce(
  config: AiConfig,
  params: GenerateJsonParams,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const text =
      config.provider === "gemini"
        ? await callGemini(config, params, controller.signal)
        : await callOpenAiCompatible(
            config,
            params,
            controller.signal,
            // OpenAI and OpenAI-compatible gateways get strict JSON mode;
            // NVIDIA's catalogue does not uniformly support it.
            config.provider === "openai",
          );
    return parseJsonPayload(text);
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    if (detail.includes("aborted")) {
      throw new AiProviderError(`AI provider timed out after ${config.timeoutMs}ms`);
    }
    throw new AiProviderError("AI provider request failed");
  } finally {
    clearTimeout(timer);
  }
}

export async function generateJson(
  params: GenerateJsonParams,
): Promise<unknown> {
  const policy = evaluateAiSurface(params.surface);
  if (!policy.allowed) {
    throw new AiProviderError(
      `AI surface "${params.surface}" is disabled: ${policy.reason}`,
    );
  }
  const config = params.config ?? resolveAiConfig();
  if (!config) throw new AiProviderError("AI_PROVIDER is not configured");

  const key = providerCircuitKey(config);
  if (isCircuitOpen(key)) {
    const retryAfterSec = Math.ceil(circuitRetryAfterMs(key) / 1000);
    throw new AiProviderError(
      "AI provider is temporarily unavailable (circuit open)",
      undefined,
      503,
      retryAfterSec,
    );
  }

  try {
    let outcome: unknown;
    try {
      outcome = await generateJsonOnce(config, params);
    } catch (err) {
      // One retry on 429 only, honouring Retry-After up to a short cap so a
      // large value cannot turn the request into a long hang.
      if (
        err instanceof AiProviderError &&
        err.status === 429 &&
        err.retryAfterSec !== undefined
      ) {
        const waitMs = Math.min(5_000, Math.max(0, err.retryAfterSec * 1000));
        if (waitMs > 0) await sleep(waitMs);
        outcome = await generateJsonOnce(config, params);
      } else if (err instanceof AiProviderError && err.status === 429) {
        // A 429 without Retry-After gets one immediate retry as well.
        outcome = await generateJsonOnce(config, params);
      } else {
        throw err;
      }
    }
    recordProviderSuccess(key);
    return outcome;
  } catch (err) {
    if (isTransientProviderFailure(err)) recordProviderFailure(key);
    throw err;
  }
}
