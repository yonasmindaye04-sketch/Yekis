// === IMPORTS ===
import { env } from "../../config/env.js";

/**
 * Embeddings for the retrieval index.
 *
 * This is deliberately separate from `provider.ts`: generation is a per-request
 * path with a deterministic fallback, while embeddings are a batch/query path
 * whose failure must never break a chat. Dimensions differ per provider, so the
 * model is explicit configuration rather than a hidden default.
 *
 * No SDK: the three providers expose two REST shapes (`batchEmbedContents` and
 * `/embeddings`), which is all this needs.
 */

export type EmbeddingProviderName = "gemini" | "openai" | "nvidia";

export interface EmbeddingConfig {
  provider: EmbeddingProviderName;
  apiKey: string;
  model: string;
  baseUrl: string;
  dimensions: number;
  batchSize: number;
  timeoutMs: number;
}

/** The subset of environment values the resolver reads. */
export interface EmbeddingEnvSource {
  AI_PROVIDER?: string;
  AI_EMBEDDING_PROVIDER?: string;
  AI_EMBEDDING_MODEL?: string;
  AI_EMBEDDING_DIM?: number;
  AI_EMBEDDING_BATCH?: number;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_TIMEOUT_MS?: number;
  NVIDIA_API_KEY?: string;
  NVIDIA_BASE_URL?: string;
  NVIDIA_TIMEOUT_SECONDS?: number;
}

const DEFAULT_BASE_URLS: Record<EmbeddingProviderName, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
};

/** Must match the `halfvec(2048)` column created by the indexer. */
export const EMBEDDING_DIMENSIONS = 2048;

export class EmbeddingError extends Error {
  public readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "EmbeddingError";
    this.status = status;
  }
}

function isProvider(value: string | undefined): value is EmbeddingProviderName {
  return value === "gemini" || value === "openai" || value === "nvidia";
}

/** Mirrors `positive()` in provider.ts, so both resolvers rank inputs alike. */
function positive(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/**
 * Pure resolver, so the configuration rules are unit-testable.
 *
 * `AI_EMBEDDING_MODEL` is required: there is no safe default width, and a model
 * change is a re-index, not an env tweak. Returns `null` when the caller has not
 * configured embeddings; retrieval then stays lexical.
 */
export function resolveEmbeddingConfigFrom(
  source: EmbeddingEnvSource,
): EmbeddingConfig | null {
  const providerValue = (
    source.AI_EMBEDDING_PROVIDER ??
    (source.AI_PROVIDER && source.AI_PROVIDER !== "none"
      ? source.AI_PROVIDER
      : "")
  )
    .trim()
    .toLowerCase();
  if (!isProvider(providerValue)) return null;

  const model = (source.AI_EMBEDDING_MODEL ?? "").trim();
  if (!model) return null;

  const isNvidia = providerValue === "nvidia";
  const apiKey = (
    source.AI_API_KEY ??
    (isNvidia ? source.NVIDIA_API_KEY : undefined) ??
    ""
  ).trim();
  if (!apiKey) return null;

  const baseUrl = (
    source.AI_BASE_URL ??
    (isNvidia ? source.NVIDIA_BASE_URL : undefined) ??
    DEFAULT_BASE_URLS[providerValue]
  )
    .trim()
    .replace(/\/+$/, "");

  const nvidiaTimeoutMs =
    isNvidia && source.NVIDIA_TIMEOUT_SECONDS
      ? Math.round(source.NVIDIA_TIMEOUT_SECONDS * 1000)
      : undefined;

  const dimensions =
    source.AI_EMBEDDING_DIM && source.AI_EMBEDDING_DIM > 0
      ? Math.floor(source.AI_EMBEDDING_DIM)
      : EMBEDDING_DIMENSIONS;

  const batchSize =
    source.AI_EMBEDDING_BATCH && source.AI_EMBEDDING_BATCH > 0
      ? Math.min(128, Math.floor(source.AI_EMBEDDING_BATCH))
      : 32;

  return {
    provider: providerValue,
    apiKey,
    model,
    baseUrl,
    dimensions,
    batchSize,
    // Same precedence as the generation resolver in provider.ts:
    // `NVIDIA_TIMEOUT_SECONDS` is deliberate when set, `AI_TIMEOUT_MS` carries
    // a schema default and therefore cannot be distinguished from a real
    // value here.
    timeoutMs:
      nvidiaTimeoutMs && nvidiaTimeoutMs > 0
        ? nvidiaTimeoutMs
        : positive(source.AI_TIMEOUT_MS, 20_000),
  };
}

export function resolveEmbeddingConfig(): EmbeddingConfig | null {
  return resolveEmbeddingConfigFrom(env as EmbeddingEnvSource);
}

/** Force a vector to the literal pgvector accepts. */
export function toVectorLiteral(values: number[]): string {
  return `[${values.join(",")}]`;
}

interface GeminiEmbeddingResponse {
  embeddings?: Array<{ values?: number[] }>;
}

interface OpenAiEmbeddingResponse {
  data?: Array<{ embedding?: number[] }>;
}

async function request(
  config: EmbeddingConfig,
  path: string,
  body: unknown,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    return await fetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // Gemini authenticates with its own header; the other two use Bearer.
        // The key never goes in the query string, so it cannot leak into a
        // proxy access log.
        ...(config.provider === "gemini"
          ? { "x-goog-api-key": config.apiKey }
          : { authorization: `Bearer ${config.apiKey}` }),
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new EmbeddingError(
      detail.includes("abort")
        ? `Embedding request timed out after ${config.timeoutMs}ms`
        : "Embedding request failed",
    );
  } finally {
    clearTimeout(timer);
  }
}

async function embedBatch(
  config: EmbeddingConfig,
  texts: string[],
  inputType: "query" | "passage",
): Promise<number[][]> {
  const vectors =
    config.provider === "gemini"
      ? await embedWithGemini(config, texts)
      : await embedWithOpenAiShape(config, texts, inputType);

  for (const vector of vectors) {
    if (vector.length !== config.dimensions) {
      throw new EmbeddingError(
        `Embedding dimension mismatch: ${config.model} returned ${vector.length}, the index is halfvec(${config.dimensions}). Change AI_EMBEDDING_MODEL or add a table and index for the new width.`,
      );
    }
  }
  return vectors;
}

async function embedWithGemini(
  config: EmbeddingConfig,
  texts: string[],
): Promise<number[][]> {
  const response = await request(
    config,
    `/models/${encodeURIComponent(config.model)}:batchEmbedContents`,
    {
      requests: texts.map((text) => ({
        model: `models/${config.model}`,
        content: { parts: [{ text }] },
        outputDimensionality: config.dimensions,
      })),
    },
  );

  if (!response.ok) {
    throw new EmbeddingError(
      `Gemini embeddings returned HTTP ${response.status}`,
      response.status,
    );
  }

  const payload = (await response.json()) as GeminiEmbeddingResponse;
  const vectors = (payload.embeddings ?? []).map((item) => item.values ?? []);
  if (vectors.length !== texts.length) {
    throw new EmbeddingError(
      `Gemini returned ${vectors.length} embeddings for ${texts.length} inputs`,
    );
  }
  return vectors;
}

async function embedWithOpenAiShape(
  config: EmbeddingConfig,
  texts: string[],
  inputType: "query" | "passage",
): Promise<number[][]> {
  // `dimensions` is an OpenAI v3 parameter; NVIDIA's NIM endpoints reject
  // unknown fields, so it is only sent to OpenAI. NVIDIA needs `input_type` to
  // pick its query/passage projection.
  const body: Record<string, unknown> = {
    model: config.model,
    input: texts,
    encoding_format: "float",
  };
  if (config.provider === "openai") body.dimensions = config.dimensions;
  if (config.provider === "nvidia") body.input_type = inputType;

  const response = await request(config, "/embeddings", body);

  if (!response.ok) {
    throw new EmbeddingError(
      `${config.provider} embeddings returned HTTP ${response.status}`,
      response.status,
    );
  }

  const payload = (await response.json()) as OpenAiEmbeddingResponse;
  const vectors = (payload.data ?? []).map((item) => item.embedding ?? []);
  if (vectors.length !== texts.length) {
    throw new EmbeddingError(
      `${config.provider} returned ${vectors.length} embeddings for ${texts.length} inputs`,
    );
  }
  return vectors;
}

const MAX_ATTEMPTS = 3;

/**
 * Embed every text, batching so one request cannot grow without bound.
 *
 * Retries only `429` and `5xx`: a `4xx` for a bad model or a bad key is not
 * transient, and retrying it just multiplies the failure.
 */
export async function embedTexts(
  texts: string[],
  config: EmbeddingConfig | null = resolveEmbeddingConfig(),
  options: { inputType?: "query" | "passage" } = {},
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (!config) throw new EmbeddingError("Embeddings are not configured");

  const inputType = options.inputType ?? "passage";
  const vectors: number[][] = [];

  for (let offset = 0; offset < texts.length; offset += config.batchSize) {
    const batch = texts.slice(offset, offset + config.batchSize);

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        vectors.push(...(await embedBatch(config, batch, inputType)));
        break;
      } catch (err) {
        const status = err instanceof EmbeddingError ? err.status : undefined;
        const retryable = status === 429 || (status !== undefined && status >= 500);
        if (!retryable || attempt === MAX_ATTEMPTS - 1) throw err;
        await new Promise((resolve) =>
          setTimeout(resolve, 400 * 2 ** attempt),
        );
      }
    }
  }

  return vectors;
}
