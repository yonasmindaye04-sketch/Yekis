import { describe, expect, it } from "vitest";
import { toPlainText } from "../src/modules/ai/plainText.js";
import { buildGroundedAnswer } from "../src/modules/ai/answer.js";
import { KNOWLEDGE_BASE, searchKnowledge } from "../src/modules/ai/knowledge.js";

describe("plain-text answers", () => {
  it("removes Markdown symbols and keeps the words", () => {
    const cleaned = toPlainText(
      "# Fees\n\n**The platform fee is 7%.** See `Wallet` for [details](https://example.com).\n\n- First item\n- Second item",
    );
    expect(cleaned).not.toMatch(/[#*`]/);
    expect(cleaned).toContain("Fees");
    expect(cleaned).toContain("The platform fee is 7%.");
    expect(cleaned).toContain("Wallet");
    expect(cleaned).toContain("details");
    expect(cleaned).toContain("First item");
    expect(cleaned).toContain("Second item");
    expect(cleaned).not.toMatch(/(^|\n)\s*[-*]\s/);
    // Bullet items are separate paragraphs for the chat card.
    expect(cleaned).toContain("First item\n\nSecond item");
  });

  it("leaves plain prose, em dashes and multiplication alone", () => {
    const text = "A 7% fee — and 3 * 4 = 12.";
    expect(toPlainText(text)).toBe(text);
  });

  it("keeps every knowledge-base body free of raw Markdown", () => {
    for (const article of KNOWLEDGE_BASE) {
      expect(article.body, article.id).not.toContain("**");
      expect(article.body, article.id).not.toMatch(/(^|\n)\s*[-*+]\s/);
      expect(article.body, article.id).not.toMatch(/(^|\n)#{1,6}\s/);
    }
  });

  it("quotes the saved-talent article without repeating its title", () => {
    const hits = searchKnowledge("How do I save a freelancer?", 3);
    const answer = buildGroundedAnswer({
      question: { question: "How do I save a freelancer?" },
      hits,
      intent: "GENERAL",
      actionRequest: false,
    });
    const occurrences = (
      answer.answer.toLowerCase().match(/saving a freelancer/g) ?? []
    ).length;
    expect(occurrences).toBe(1);
    expect(answer.answer).not.toContain("**");
  });
});
