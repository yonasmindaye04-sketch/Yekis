import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  aiInvocation: { findMany: vi.fn() },
  aiAssistantFeedback: { findMany: vi.fn() },
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));

import {
  buildIntentInsights,
  exportQuestionInsightsCsv,
  getQuestionInsights,
  groupQuestionInsights,
  normalizeQuestionKey,
  summarizeInvocations,
  unhelpfulFeedback,
  type FeedbackRow,
  type InvocationRow,
} from "../src/modules/ai-support/insights.js";

/**
 * Question insights: the read-only aggregation that turns recorded assistant
 * turns and member ratings into "what do people ask" and "what does the corpus
 * not answer". These run in `test:unit` — the database is mocked, so no Postgres
 * or Redis is needed.
 */

function invocation(overrides: Partial<InvocationRow>): InvocationRow {
  // `?? ` would turn an explicit `null` (no intent, grounding unknown) into the
  // default, so each field checks for `undefined` instead.
  const pick = <K extends keyof InvocationRow>(
    key: K,
    fallback: InvocationRow[K],
  ): InvocationRow[K] =>
    overrides[key] === undefined ? fallback : (overrides[key] as InvocationRow[K]);
  return {
    id: pick("id", `inv-${Math.random().toString(36).slice(2)}`),
    question: pick("question", "How do I save a freelancer?"),
    intent: pick("intent", "GENERAL"),
    answeredBy: pick("answeredBy", "knowledge"),
    outcome: pick("outcome", "ok"),
    grounded: pick("grounded", true),
    confidence: pick("confidence", "HIGH"),
    sources: pick("sources", ["saved-talent"]),
    latencyMs: pick("latencyMs", 120),
    actionRequest: pick("actionRequest", false),
    userId: pick("userId", "user-1"),
    createdAt: pick("createdAt", new Date("2026-12-20T10:00:00.000Z")),
  };
}

function feedback(overrides: Partial<FeedbackRow>): FeedbackRow {
  return {
    id: overrides.id ?? `fb-${Math.random().toString(36).slice(2)}`,
    helpful: overrides.helpful ?? true,
    comment: overrides.comment ?? null,
    prompt: overrides.prompt ?? "How do I save a freelancer?",
    answerExcerpt: overrides.answerExcerpt ?? "Saving a freelancer lets you…",
    sources: overrides.sources ?? ["saved-talent"],
    createdAt: overrides.createdAt ?? new Date("2026-12-21T10:00:00.000Z"),
  };
}

describe("question normalisation", () => {
  it("groups case, whitespace and trailing-punctuation variants together", () => {
    const keys = new Set(
      [
        "How do I save a freelancer?",
        "how do i save a freelancer",
        "How  do I save a  freelancer? ",
        "HOW DO I SAVE A FREELANCER!!!",
      ].map(normalizeQuestionKey),
    );
    expect(keys.size).toBe(1);
    expect(keys.has("how do i save a freelancer")).toBe(true);
  });

  it("keeps genuinely different questions apart and ignores empty text", () => {
    expect(normalizeQuestionKey("What are the fees?")).not.toBe(
      normalizeQuestionKey("How do I withdraw?"),
    );
    expect(normalizeQuestionKey(null)).toBe("");
    expect(normalizeQuestionKey("   ")).toBe("");
  });
});

describe("grouping turns into questions", () => {
  it("counts asks, members, coverage and the articles that answered", () => {
    const rows = [
      invocation({ id: "1", userId: "a", sources: ["saved-talent"] }),
      invocation({ id: "2", userId: "b", sources: ["saved-talent"] }),
      invocation({
        id: "3",
        userId: "a",
        question: "how do i save a freelancer?",
        sources: [],
        grounded: false,
        confidence: "LOW",
        createdAt: new Date("2026-12-22T10:00:00.000Z"),
      }),
    ];
    const [row] = groupQuestionInsights(rows, []);
    expect(row!.count).toBe(3);
    expect(row!.members).toBe(2);
    expect(row!.coveredTurns).toBe(2);
    expect(row!.notCoveredTurns).toBe(1);
    expect(row!.covered).toBe(true);
    expect(row!.lowestConfidence).toBe("LOW");
    expect(row!.sources).toEqual(["saved-talent"]);
    expect(row!.firstAskedAt).toBe("2026-12-20T10:00:00.000Z");
    expect(row!.lastAskedAt).toBe("2026-12-22T10:00:00.000Z");
  });

  it("attaches member feedback to the same question and keeps comments", () => {
    const rows = [invocation({ id: "1" }), invocation({ id: "2" })];
    const rows2 = [
      feedback({ id: "f1", helpful: false, comment: "Too vague, thank you" }),
      feedback({
        id: "f2",
        helpful: false,
        comment: "Too vague, thank you",
        prompt: "How do I save a freelancer?",
      }),
      feedback({ id: "f3", helpful: true, comment: null }),
    ];
    const [row] = groupQuestionInsights(rows, rows2);
    expect(row!.feedback.helpful).toBe(1);
    expect(row!.feedback.unhelpful).toBe(2);
    // The duplicated comment is stored once.
    expect(row!.feedback.comments).toEqual(["Too vague, thank you"]);
  });

  it("sorts the most asked questions first", () => {
    const rows = [
      invocation({ id: "1", question: "What are the fees?" }),
      invocation({ id: "2", question: "How do I post a job?" }),
      invocation({ id: "3", question: "How do I post a job?" }),
    ];
    const grouped = groupQuestionInsights(rows, []);
    expect(grouped.map((row) => row.question)).toEqual([
      "How do I post a job?",
      "What are the fees?",
    ]);
  });
});

describe("summary and intent breakdown", () => {
  it("reports null rates when nothing was asked", () => {
    const summary = summarizeInvocations([], [], false);
    expect(summary.totalTurns).toBe(0);
    expect(summary.coveredPct).toBeNull();
    expect(summary.groundedPct).toBeNull();
    expect(summary.helpfulPct).toBeNull();
    expect(summary.avgLatencyMs).toBeNull();
    expect(summary.truncated).toBe(false);
  });

  it("computes coverage, grounding, confidence and latency rates", () => {
    const rows = [
      invocation({ id: "1", sources: ["fees"], grounded: true, confidence: "HIGH", latencyMs: 100 }),
      invocation({ id: "2", sources: [], grounded: false, confidence: "LOW", latencyMs: 300 }),
      invocation({ id: "3", sources: ["fees"], grounded: null, confidence: "MEDIUM", latencyMs: 200 }),
    ];
    const summary = summarizeInvocations(rows, [feedback({ helpful: false })], true);
    expect(summary.totalTurns).toBe(3);
    expect(summary.coveredTurns).toBe(2);
    expect(summary.notCoveredTurns).toBe(1);
    expect(summary.coveredPct).toBe(66.7);
    expect(summary.groundedPct).toBe(50);
    expect(summary.lowConfidenceTurns).toBe(1);
    expect(summary.avgLatencyMs).toBe(200);
    expect(summary.unhelpfulCount).toBe(1);
    expect(summary.helpfulPct).toBe(0);
    expect(summary.truncated).toBe(true);
  });

  it("counts uncovered turns per intent and keeps the top intents", () => {
    const rows = [
      invocation({ id: "1", intent: "FEES", sources: ["fees"] }),
      invocation({ id: "2", intent: "FEES", sources: [] }),
      invocation({ id: "3", intent: "WITHDRAWAL", sources: [] }),
      invocation({ id: "4", intent: null, sources: [] }),
    ];
    const intents = buildIntentInsights(rows);
    expect(intents[0]).toEqual({ intent: "FEES", count: 2, covered: 1, notCovered: 1 });
    expect(intents.map((row) => row.intent)).toEqual(["FEES", "WITHDRAWAL"]);
  });
});

describe("unhelpful feedback redaction", () => {
  it("never shows a member's email or phone number to the console", () => {
    const rows = unhelpfulFeedback([
      feedback({
        id: "f1",
        helpful: false,
        prompt: "Email me at dawit@example.com about my payout",
        comment: "Call me on +251911000999 instead",
        answerExcerpt: "Write to support@yekis.com",
      }),
      feedback({ id: "f2", helpful: true }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.prompt).not.toContain("dawit@example.com");
    expect(rows[0]!.comment).not.toContain("+251911000999");
    expect(rows[0]!.answerExcerpt).not.toContain("support@yekis.com");
    expect(rows[0]!.prompt).toContain("[EMAIL]");
    expect(rows[0]!.comment).toContain("[PHONE]");
    expect(rows[0]!.answerExcerpt).toContain("[EMAIL]");
  });
});

describe("the insights endpoint", () => {
  beforeEach(() => {
    prismaMock.aiInvocation.findMany.mockReset();
    prismaMock.aiAssistantFeedback.findMany.mockReset();
  });

  it("reads the answer window and splits covered, uncovered and unhelpful", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([
      invocation({ id: "1", question: "What are the fees?", sources: ["fees"] }),
      invocation({
        id: "2",
        question: "Can I get my invoice in Amharic?",
        sources: [],
        grounded: false,
        confidence: "LOW",
      }),
      invocation({
        id: "3",
        question: "Can I get my invoice in Amharic?",
        sources: [],
        grounded: false,
        confidence: "LOW",
      }),
    ]);
    prismaMock.aiAssistantFeedback.findMany.mockResolvedValue([
      feedback({ id: "f1", helpful: false, prompt: "Can I get my invoice in Amharic?" }),
    ]);

    const data = await getQuestionInsights({
      range: "7d",
      limit: 10,
      now: new Date("2026-12-26T12:00:00.000Z"),
    });

    expect(data.range).toBe("7d");
    expect(data.days).toBe(7);
    expect(data.from).toBe("2026-12-19T12:00:00.000Z");
    expect(data.summary.totalTurns).toBe(3);
    expect(data.summary.notCoveredTurns).toBe(2);
    expect(data.questions).toHaveLength(2);
    expect(data.uncovered).toHaveLength(1);
    expect(data.uncovered[0]!.question).toBe("Can I get my invoice in Amharic?");
    expect(data.unhelpful).toHaveLength(1);
    expect(prismaMock.aiInvocation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ kind: "answer" }),
        take: 5_000,
      }),
    );
  });

  it("honours the limit and falls back to the default window", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue(
      Array.from({ length: 5 }, (_, index) =>
        invocation({ id: `q${index}`, question: `Question number ${index}?` }),
      ),
    );
    prismaMock.aiAssistantFeedback.findMany.mockResolvedValue([]);

    const data = await getQuestionInsights({ limit: 2 });
    expect(data.range).toBe("30d");
    expect(data.questions).toHaveLength(2);
    expect(data.uncovered).toHaveLength(0);
    expect(data.unhelpful).toHaveLength(0);
  });

  it("exports a CSV with the summary and all three lists", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([
      invocation({ id: "1", question: "What are the fees?", sources: ["fees"] }),
      invocation({ id: "2", question: "How do I withdraw?", sources: [] }),
    ]);
    prismaMock.aiAssistantFeedback.findMany.mockResolvedValue([
      feedback({ id: "f1", helpful: false, prompt: "How do I withdraw?" }),
    ]);

    const file = await exportQuestionInsightsCsv("7d");
    expect(file.filename).toMatch(/^ai-support-question-insights-7d-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(file.csv).toContain("section,metric,value");
    expect(file.csv).toContain("question,asks,members,covered");
    expect(file.csv).toContain("uncovered_question,asks,members,intents,last_asked");
    expect(file.csv).toContain("unhelpful_prompt,comment,answer_excerpt,sources,asked_at");
    expect(file.csv).toContain("How do I withdraw?");
    // Two question rows, one uncovered row and one unhelpful-feedback row.
    expect(file.rows).toBe(4);
  });
});