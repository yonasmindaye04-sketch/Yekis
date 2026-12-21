import { describe, expect, it } from "vitest";
import { isAIResolved } from "../api/contracts";
import { createDemoServices } from "../api/demo";
import { requireService, SupportUnavailableError } from "../api/production";

describe("Yekis AI Support Center", () => {
  it("does not treat an AI reply as resolved", () => {
    expect(
      isAIResolved({
        id: "1",
        customer: { id: "c1", name: "Test", verified: true, previousCases: 0 },
        status: "open",
        priority: "normal",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        assignedTo: null,
        resolutionSource: "ai",
        resolvedAt: null,
        messages: [],
        references: [],
        toolExecutions: [],
      }),
    ).toBe(false);
  });

  it("throws SupportUnavailableError for unbound production services", () => {
    expect(() => requireService({}, "listConversations")).toThrow(
      SupportUnavailableError,
    );
  });

  it("supports core demo operations in memory", async () => {
    const demo = createDemoServices();
    const list = await demo.listConversations!();
    expect(list.length).toBeGreaterThan(0);

    await demo.resolveConversation!(list[0].id);
    const updated = await demo.listConversations!();
    expect(updated[0].status).toBe("resolved");
  });
});
