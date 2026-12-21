import { describe, expect, it } from "vitest";
import {
  isAIResolved,
  type Conversation,
} from "../src/features/ai-support/api/contracts";
import { createDemoServices } from "../src/features/ai-support/api/demo";
import {
  requireService,
  SupportUnavailableError,
  bindProductionSupport,
} from "../src/features/ai-support/api/production";
import fs from "node:fs";
import path from "node:path";

describe("Yekis AI Support Center contracts", () => {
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
      } as Conversation),
    ).toBe(false);
  });

  it("never treats a human-resolved conversation as AI-resolved", () => {
    expect(
      isAIResolved({
        id: "1",
        customer: { id: "c1", name: "Test", verified: true, previousCases: 0 },
        status: "resolved",
        priority: "normal",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        assignedTo: null,
        resolutionSource: "human",
        resolvedAt: new Date().toISOString(),
        messages: [],
        references: [],
        toolExecutions: [],
      } as Conversation),
    ).toBe(false);
  });

  it("throws SupportUnavailableError for unbound production services", () => {
    expect(() => requireService({}, "listConversations")).toThrow(
      SupportUnavailableError,
    );
    expect(() => requireService({}, "getDashboard")).toThrow(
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

describe("AI Support production adapter", () => {
  it("binds only the real endpoints and leaves others unbound", () => {
    const services = bindProductionSupport();

    expect(typeof services.listConversations).toBe("function");
    expect(typeof services.sendMessage).toBe("function");
    expect(typeof services.assignConversation).toBe("function");
    expect(typeof services.resolveConversation).toBe("function");
    expect(typeof services.listStaff).toBe("function");

    // Deliberately unbound: no real backend equivalent.
    expect(services.getDashboard).toBeUndefined();
    expect(services.getConfiguration).toBeUndefined();
    expect(services.listDocuments).toBeUndefined();
    expect(services.listWorkflows).toBeUndefined();
    expect(services.listMemory).toBeUndefined();
    expect(services.listScenarios).toBeUndefined();
    expect(services.listActivity).toBeUndefined();
  });

  it("throws SupportUnavailableError when an unbound method is requested", () => {
    const services = bindProductionSupport();
    expect(() => requireService(services, "getDashboard")).toThrow(
      SupportUnavailableError,
    );
    expect(() => requireService(services, "getConfiguration")).toThrow(
      SupportUnavailableError,
    );
  });
});

describe("AI Support status styling (no background pills)", () => {
  const sharedSrc = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/features/ai-support/components/Shared.tsx",
    ),
    "utf8",
  );

  it("StatusBadge uses bold colored text, never a low-opacity background pill", () => {
    expect(sharedSrc).not.toMatch(/bg-(emerald|amber|red|blue)-[0-9]+\/[0-9]+/);
    expect(sharedSrc).not.toMatch(/bg-\[var\(--ai-[a-z-]+\)\]\/[0-9]+/);
    expect(sharedSrc).toContain("font-semibold");
    expect(sharedSrc).toContain("text-[var(--ai-success)]");
    expect(sharedSrc).toContain("text-[var(--ai-warning)]");
    expect(sharedSrc).toContain("text-[var(--ai-danger)]");
    expect(sharedSrc).toContain("text-[var(--ai-info)]");
    expect(sharedSrc).toContain("text-[var(--ai-muted)]");
  });
});

describe("AI Support palette theme invariants", () => {
  const css = fs.readFileSync(
    path.resolve(__dirname, "../src/features/ai-support/support.css"),
    "utf8",
  );

  const aiDeclarations = css.match(/--ai-[a-z-]+:/g) ?? [];

  it("declares light and dark palette tokens under .yekis-ai", () => {
    expect(css).toContain(".yekis-ai");
    expect(css).toContain(".yekis-ai[data-theme=\"dark\"]");
  });

  it("never removes a border; only recolors it at the same width", () => {
    expect(css).not.toMatch(/border:\s*0/);
    expect(css).not.toMatch(/border:\s*none/);
    // `--ai-border` is redeclared once per theme, always at `1px solid` width.
    expect(css.match(/border:\s*1px solid var\(--ai-border\)/g)).toHaveLength(
      2,
    );
  });

  it("every --ai-* token is a color-family declaration, redeclared identically across themes", () => {
    // Each --ai-* token must appear exactly twice: once in light base, once
    // in dark override. Values must be colors (hex / rgb / var).
    const counts: Record<string, number> = {};
    for (const decl of aiDeclarations) {
      counts[decl] = (counts[decl] ?? 0) + 1;
    }
    for (const [token, count] of Object.entries(counts)) {
      expect(count).toBe(2);
    }
    // No non-color geometry property hides inside a --ai-* declaration.
    for (const decl of aiDeclarations) {
      const line = css
        .split("\n")
        .find((l) => l.includes(decl)) ?? "";
      expect(line).toMatch(
        /--ai-[a-z-]+:\s*.*(#|rgb|hsl|var\(|currentcolor|transparent)/i,
      );
    }
  });
});
