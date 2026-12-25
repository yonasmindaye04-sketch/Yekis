// === IMPORTS ===
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_TOKENS,
  chunkDocument,
  estimateTokens,
  sha256,
} from "../src/modules/ai/chunking.js";
import {
  EMBEDDING_DIMENSIONS,
  embedTexts,
  resolveEmbeddingConfigFrom,
} from "../src/modules/ai/embeddings.js";
import {
  mergeRankings,
  requestedRetrievalMode,
  retrievalMode,
  retrievalStatus,
} from "../src/modules/ai/retrieval.js";
import { searchKnowledgeForAssistant } from "../src/modules/ai/retrieval.js";
import { env } from "../src/config/env.js";
import { searchKnowledge } from "../src/modules/ai/knowledge.js";
import type { KnowledgeHit } from "../src/modules/ai/knowledge.js";
import { RETRIEVAL_CASES } from "../src/modules/ai/evals/golden.js";
import {
  evaluateRetrieval,
  retrievalMetrics,
} from "../src/modules/ai/evals/harness.js";

function hit(id: string): KnowledgeHit {
  return {
    article: { id, title: id, tags: [], body: id },
    score: 1,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chunking", () => {
  it("prefixes every chunk with the article title", () => {
    const chunks = chunkDocument({
      title: "Automatic release",
      body: "First paragraph.\n\nSecond paragraph.",
    });
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.content.startsWith("Automatic release\n\n")).toBe(true);
    }
  });

  it("is deterministic: the same input produces the same hashes", () => {
    const input = { title: "Fees", body: "The platform charges 7%." };
    expect(chunkDocument(input)).toEqual(chunkDocument(input));
  });

  it("changes the hash when the content changes", () => {
    const first = chunkDocument({ title: "Fees", body: "7% commission." });
    const second = chunkDocument({ title: "Fees", body: "8% commission." });
    expect(first[0]?.contentHash).not.toBe(second[0]?.contentHash);
    expect(first[0]?.contentHash).toBe(sha256(String(first[0]?.content)));
  });

  it("splits a body larger than the chunk budget", () => {
    const sentence = "This sentence exists only to occupy tokens. ";
    const body = sentence.repeat(400);
    const chunks = chunkDocument({ title: "Long", body });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // The overlap can push a chunk slightly over; the hard ceiling is the
      // budget plus the carried tail, never an unbounded chunk.
      expect(estimateTokens(chunk.content)).toBeLessThanOrEqual(
        DEFAULT_MAX_TOKENS * 2,
      );
    }
  });

  it("keeps Ethiopic text rather than dropping it as whitespace", () => {
    const body = "ክፍያው በሰባት ቀናት ውስጥ ይለቀቃል።";
    const chunks = chunkDocument({ title: "ክፍያ", body });
    expect(chunks[0]?.content).toContain("ክፍያው");
  });
});

describe("embedding configuration", () => {
  it("is off when no provider is selected", () => {
    expect(resolveEmbeddingConfigFrom({})).toBeNull();
    expect(resolveEmbeddingConfigFrom({ AI_PROVIDER: "none" })).toBeNull();
  });

  it("follows AI_PROVIDER when AI_EMBEDDING_PROVIDER is unset", () => {
    const config = resolveEmbeddingConfigFrom({
      AI_PROVIDER: "nvidia",
      AI_API_KEY: "nvapi-test",
      AI_EMBEDDING_MODEL: "nvidia/nemotron-3.5-embed-1b",
    });
    expect(config?.provider).toBe("nvidia");
    expect(config?.dimensions).toBe(EMBEDDING_DIMENSIONS);
  });

  it("accepts NVIDIA's own variable names for an existing NIM setup", () => {
    const config = resolveEmbeddingConfigFrom({
      AI_EMBEDDING_PROVIDER: "nvidia",
      AI_EMBEDDING_MODEL: "nvidia/nemotron-3.5-embed-1b",
      NVIDIA_API_KEY: "nvapi-alias",
      NVIDIA_BASE_URL: "https://integrate.api.nvidia.com/v1",
    });
    expect(config?.apiKey).toBe("nvapi-alias");
    expect(config?.baseUrl).toBe("https://integrate.api.nvidia.com/v1");
  });

  it("requires an explicit model: there is no safe default width", () => {
    expect(
      resolveEmbeddingConfigFrom({
        AI_PROVIDER: "openai",
        AI_API_KEY: "sk-test",
      }),
    ).toBeNull();
  });

  it("requires a key", () => {
    expect(
      resolveEmbeddingConfigFrom({
        AI_EMBEDDING_PROVIDER: "openai",
        AI_EMBEDDING_MODEL: "text-embedding-3-small",
      }),
    ).toBeNull();
  });
});

describe("embedding transport", () => {
  function captureFetch(vectorLength = EMBEDDING_DIMENSIONS) {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      const input = (JSON.parse(String(init?.body)) as { input: string[] })
        .input;
      return new Response(
        JSON.stringify({
          data: input.map(() => ({
            embedding: Array.from({ length: vectorLength }, () => 0.01),
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", mock);
    return calls;
  }

  const base = {
    AI_EMBEDDING_PROVIDER: "nvidia" as const,
    AI_EMBEDDING_MODEL: "nvidia/nemotron-3.5-embed-1b",
    AI_API_KEY: "nvapi-test",
  };

  it("uses NVIDIA's /embeddings path with input_type and no dimensions field", async () => {
    const calls = captureFetch();
    const config = resolveEmbeddingConfigFrom(base);
    expect(config).not.toBeNull();

    const vectors = await embedTexts(["one", "two"], config, {
      inputType: "query",
    });

    expect(vectors).toHaveLength(2);
    expect(calls[0]?.url).toBe(
      "https://integrate.api.nvidia.com/v1/embeddings",
    );
    expect(calls[0]?.body.input_type).toBe("query");
    // NVIDIA rejects unknown fields, so the OpenAI v3 `dimensions` must not be
    // sent even though the resolver knows the width.
    expect(calls[0]?.body).not.toHaveProperty("dimensions");
  });

  it("sends dimensions to OpenAI, which accepts it", async () => {
    const calls = captureFetch();
    const config = resolveEmbeddingConfigFrom({
      AI_EMBEDDING_PROVIDER: "openai",
      AI_EMBEDDING_MODEL: "text-embedding-3-small",
      AI_API_KEY: "sk-test",
      AI_EMBEDDING_DIM: 1024,
    });
    expect(config).not.toBeNull();
    // The stub returns 2048-wide vectors; ask for 2048 to keep the width check
    // out of this assertion.
    const wide = { ...config!, dimensions: EMBEDDING_DIMENSIONS };
    await embedTexts(["one"], wide);
    expect(calls[0]?.body.dimensions).toBe(EMBEDDING_DIMENSIONS);
  });

  it("refuses a vector whose width does not match the column", async () => {
    captureFetch(3);
    const config = resolveEmbeddingConfigFrom(base);
    await expect(embedTexts(["one"], config)).rejects.toThrow(
      /dimension mismatch/i,
    );
  });

  it("batches inputs instead of sending one unbounded request", async () => {
    const calls = captureFetch();
    const config = resolveEmbeddingConfigFrom(base);
    expect(config).not.toBeNull();
    const bounded = { ...config!, batchSize: 2 };
    const vectors = await embedTexts(["a", "b", "c", "d", "e"], bounded);
    expect(vectors).toHaveLength(5);
    expect(calls).toHaveLength(3);
    expect((calls[0]?.body.input as string[]).length).toBe(2);
  });
});

describe("retrieval mode", () => {
  it("resolves only the three known modes and treats anything else as lexical", () => {
    const original = env.AI_RETRIEVAL_MODE;
    const originalAllowance = env.AI_ALLOW_QUERY_EMBEDDINGS;
    const originalEmbeddingProvider = env.AI_EMBEDDING_PROVIDER;
    const originalEmbeddingModel = env.AI_EMBEDDING_MODEL;
    const originalApiKey = env.AI_API_KEY;
    try {
      env.AI_RETRIEVAL_MODE = "hybrid";
      expect(requestedRetrievalMode()).toBe("hybrid");
      env.AI_RETRIEVAL_MODE = "vector";
      expect(requestedRetrievalMode()).toBe("vector");
      env.AI_RETRIEVAL_MODE = "lexical";
      expect(requestedRetrievalMode()).toBe("lexical");
      // The schema rejects unknown values at boot; the resolver stays defensive.
      (env as { AI_RETRIEVAL_MODE: string }).AI_RETRIEVAL_MODE = "bogus";
      expect(requestedRetrievalMode()).toBe("lexical");

      // Asking for hybrid does not mean it runs: query embeddings are an
      // external transmission and need their own approval.
      env.AI_RETRIEVAL_MODE = "hybrid";
      env.AI_ALLOW_QUERY_EMBEDDINGS = false;
      expect(retrievalMode()).toBe("lexical");
      expect(retrievalStatus().blockedReason).toMatch(/query embeddings/i);
      // With the approval but no embedding model, the requested hybrid mode
      // still cannot run and must be reported as lexical, not claimed.
      env.AI_ALLOW_QUERY_EMBEDDINGS = true;
      env.AI_EMBEDDING_MODEL = undefined;
      expect(retrievalMode()).toBe("lexical");
      expect(retrievalStatus().blockedReason).toMatch(/embeddings are not configured/i);
      env.AI_EMBEDDING_PROVIDER = "nvidia";
      env.AI_EMBEDDING_MODEL = "nvidia/nemotron-3.5-embed-1b";
      env.AI_API_KEY = "test-key";
      expect(retrievalMode()).toBe("hybrid");
    } finally {
      env.AI_RETRIEVAL_MODE = original;
      env.AI_ALLOW_QUERY_EMBEDDINGS = originalAllowance;
      env.AI_EMBEDDING_PROVIDER = originalEmbeddingProvider;
      env.AI_EMBEDDING_MODEL = originalEmbeddingModel;
      env.AI_API_KEY = originalApiKey;
    }
  });

  it("does not let an explicit hybrid override bypass the query-embedding gate", async () => {
    const original = env.AI_ALLOW_QUERY_EMBEDDINGS;
    try {
      env.AI_ALLOW_QUERY_EMBEDDINGS = false;
      const outcome = await searchKnowledgeForAssistant(
        "when does escrow release automatically",
        4,
        "hybrid",
      );
      expect(outcome.mode).toBe("lexical");
      expect(outcome.used).toBe("lexical");
      expect(outcome.error).toMatch(/query embeddings/i);
    } finally {
      env.AI_ALLOW_QUERY_EMBEDDINGS = original;
    }
  });

  it("lexical mode matches the keyword scorer exactly", async () => {
    const outcome = await searchKnowledgeForAssistant(
      "when does escrow release automatically",
      4,
      "lexical",
    );
    expect(outcome.mode).toBe("lexical");
    expect(outcome.used).toBe("lexical");
    expect(outcome.hits.map((entry) => entry.article.id)).toEqual(
      searchKnowledge("when does escrow release automatically", 4).map(
        (entry) => entry.article.id,
      ),
    );
  });
});

describe("hybrid merge", () => {
  it("keeps the keyword order when the vectors agree", () => {
    const merged = mergeRankings(
      [hit("keyword-first"), hit("keyword-second")],
      [hit("vector-first"), hit("keyword-second")],
      4,
    );
    expect(merged.map((entry) => entry.article.id)).toEqual([
      "keyword-first",
      "keyword-second",
      "vector-first",
    ]);
  });

  it("appends an article only the vectors found", () => {
    const merged = mergeRankings([hit("a")], [hit("b"), hit("a")], 4);
    expect(merged.map((entry) => entry.article.id)).toEqual(["a", "b"]);
  });

  it("lets the vectors answer when the keywords match nothing", () => {
    const merged = mergeRankings([], [hit("vector-only")], 4);
    expect(merged.map((entry) => entry.article.id)).toEqual(["vector-only"]);
  });

  it("never returns more than the requested limit", () => {
    const merged = mergeRankings(
      [hit("a"), hit("b")],
      [hit("c"), hit("d")],
      2,
    );
    expect(merged.map((entry) => entry.article.id)).toEqual(["a", "b"]);
  });
});

describe("retrieval metrics", () => {
  it("reports recall@k and MRR from the golden set", () => {
    const results = RETRIEVAL_CASES.map((testCase) =>
      evaluateRetrieval(testCase),
    );
    const metrics = retrievalMetrics(results, 4);
    expect(metrics.cases).toBe(RETRIEVAL_CASES.length);
    expect(metrics.recallAtK).toBeGreaterThanOrEqual(0.9);
    expect(metrics.mrr).toBeGreaterThan(0);
  });

  it("counts a miss and a lower rank against the metrics", () => {
    const metrics = retrievalMetrics(
      [
        {
          id: "one",
          passed: true,
          expected: ["a"],
          got: ["b", "a"],
        },
        {
          id: "two",
          passed: false,
          expected: ["z"],
          got: ["y"],
        },
      ],
      4,
    );
    expect(metrics.recallAtK).toBe(0.5);
    expect(metrics.mrr).toBeCloseTo(0.25, 5);
  });
});

describe("off-topic questions return no article", () => {
  const OFF_TOPIC = [
    "What is the weather in Tokyo?",
    "How do I bake bread?",
    "What is 2 + 2?",
    "Who won the World Cup?",
    "How do I change a tire?",
  ];

  it.each(OFF_TOPIC)("returns no article with a matching title for %s", (query) => {
    const hits = searchKnowledge(query, 4);
    const queryTokens = query.toLowerCase().match(/[a-z0-9\u1200-\u137f]{3,}/g) ?? [];
    for (const hit of hits) {
      const title = hit.article.title.toLowerCase();
      const hasTitleMatch = queryTokens.some((token) => title.includes(token));
      expect(hasTitleMatch).toBe(false);
    }
  });
});

describe("audience filtering: staff articles hidden from members", () => {
  const STAFF_IDS = [
    "staff-roles-permissions",
    "staff-support-desk",
    "staff-kyc-queue",
    "staff-dispute-queue",
    "staff-risk-fraud",
    "staff-profile-reports",
    "staff-finance-payouts",
    "staff-audit-log",
    "staff-broadcasts",
  ];

  it("staff articles are returned for staff audience", async () => {
    for (const staffId of STAFF_IDS) {
      const outcome = await searchKnowledgeForAssistant(staffId, 4, undefined, "staff");
      const ids = outcome.hits.map((h) => h.article.id);
      expect(ids).toContain(staffId);
    }
  });

  it("staff articles are NOT returned for member audience", async () => {
    for (const staffId of STAFF_IDS) {
      const outcome = await searchKnowledgeForAssistant(staffId, 4, undefined, "member");
      const ids = outcome.hits.map((h) => h.article.id);
      expect(ids).not.toContain(staffId);
    }
  });

  it("member articles are returned for both audiences", async () => {
    const memberIds = ["dashboard-pipeline", "fees", "withdrawal", "identity-verification"];
    for (const memberId of memberIds) {
      const staffOutcome = await searchKnowledgeForAssistant(memberId, 4, undefined, "staff");
      const memberOutcome = await searchKnowledgeForAssistant(memberId, 4, undefined, "member");
      const staffIds = staffOutcome.hits.map((h) => h.article.id);
      const memberIdsFound = memberOutcome.hits.map((h) => h.article.id);
      expect(staffIds).toContain(memberId);
      expect(memberIdsFound).toContain(memberId);
    }
  });
});
