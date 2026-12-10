import { describe, expect, it } from "vitest";
import { WORKFLOW_WORKSPACE_COPY } from "../src/workflowWorkspaceCopy";

const LANGUAGES = ["en", "am", "om", "ti"] as const;

describe("workflow workspace review copy", () => {
  it("defines every review string in every supported language", () => {
    const english = WORKFLOW_WORKSPACE_COPY.en.reviews;
    for (const language of LANGUAGES) {
      const copy = WORKFLOW_WORKSPACE_COPY[language].reviews;
      expect(Object.keys(copy).sort()).toEqual(Object.keys(english).sort());
      for (const [key, value] of Object.entries(copy)) {
        if (typeof value === "string") {
          expect(value.trim(), `${language}.reviews.${key}`).not.toBe("");
        }
      }
    }
  });

  it("keeps the blind-review promise in the listener-facing hint", () => {
    for (const language of LANGUAGES) {
      const copy = WORKFLOW_WORKSPACE_COPY[language].reviews;
      expect(copy.awaitingCounterparty.length).toBeGreaterThan(20);
      expect(copy.counterpartyPending.length).toBeGreaterThan(20);
    }
  });

  it("labels the rating group as required without relying on colour alone", () => {
    for (const language of LANGUAGES) {
      const copy = WORKFLOW_WORKSPACE_COPY[language].reviews;
      expect(copy.ratingRequired.trim()).not.toBe("");
      expect(copy.starLabel(3)).toContain("3");
    }
  });
});
