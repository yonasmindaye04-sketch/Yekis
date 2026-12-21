import { describe, expect, it } from "vitest";
import { DealTermsOutputSchema } from "../src/modules/ai/schemas.js";
import { buildDealExtractionPrompt } from "../src/modules/ai/prompts.js";

/**
 * `extract-deal` must never invent a budget or a timeline.
 *
 * Regression: the prompt used to end with *"use a modest placeholder"* and
 * shipped `"suggestedBudgetETB": 5000, "estimatedDays": 7` as its JSON example,
 * while the heuristic fallback defaulted to `?? 5000` and `let estimatedDays =
 * 7`. A thread that stated neither produced 5000 ETB / 7 days, which reads to
 * the client as an extracted term rather than a guess. `null` is the only
 * honest answer for "a participant did not state this".
 */

const EMPTY_CONTEXT = {
  conversationId: "conv-1",
  subject: "Landing page build",
  role: "MEMBER" as const,
  isStaff: false,
  isSupport: false,
  tone: "PROFESSIONAL" as const,
  customPrompt: "",
  currentDraft: "",
  messages: [],
  contracts: [],
  gigs: [],
  messageCount: 0,
  lastActivity: new Date(0).toISOString(),
};

describe("extract-deal never fabricates a money figure", () => {
  it("accepts null budget and null timeline", () => {
    const parsed = DealTermsOutputSchema.safeParse({
      suggestedTitle: "Landing page build",
      suggestedBudgetETB: null,
      estimatedDays: null,
      confidence: "LOW",
      readyForEscrow: false,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.suggestedBudgetETB).toBeNull();
    expect(parsed.data?.estimatedDays).toBeNull();
  });

  it("still accepts a budget and timeline a participant actually stated", () => {
    const parsed = DealTermsOutputSchema.safeParse({
      suggestedTitle: "Landing page build",
      suggestedBudgetETB: 12_000,
      estimatedDays: 14,
      confidence: "HIGH",
      readyForEscrow: true,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.suggestedBudgetETB).toBe(12_000);
    expect(parsed.data?.estimatedDays).toBe(14);
  });

  it("rejects a zero or negative budget rather than treating it as unknown", () => {
    for (const bad of [0, -1]) {
      const parsed = DealTermsOutputSchema.safeParse({
        suggestedTitle: "x",
        suggestedBudgetETB: bad,
        estimatedDays: 7,
        confidence: "LOW",
        readyForEscrow: false,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("tells the model to return null and forbids placeholders", () => {
    const prompt = buildDealExtractionPrompt(EMPTY_CONTEXT, []);
    expect(prompt).toContain("Return null for either one if no participant stated it");
    expect(prompt).toContain("Do NOT invent, estimate");
    // The old instruction produced exactly the bug this suite guards.
    expect(prompt).not.toContain("placeholder");
    expect(prompt).not.toMatch(/"suggestedBudgetETB":\s*5000/);
    expect(prompt).not.toMatch(/"estimatedDays":\s*7\b/);
  });
});
