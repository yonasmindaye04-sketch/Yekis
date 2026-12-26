import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Source contracts for the AI Support Center's Question Insights screen.
 *
 * These read the shipped source the same way the other ops-console guards do:
 * the screen must stay wired to the real control-plane endpoints, must offer
 * the three insight lists, and must never fall back to sample data.
 */

const featureDir = path.resolve(
  __dirname,
  "../src/features/ai-support",
);
const screenSrc = fs.readFileSync(
  path.resolve(featureDir, "screens/QuestionInsights.tsx"),
  "utf8",
);
const controlPlaneSrc = fs.readFileSync(
  path.resolve(featureDir, "api/controlPlane.ts"),
  "utf8",
);
const navSrc = fs.readFileSync(
  path.resolve(featureDir, "components/layout/nav.ts"),
  "utf8",
);
const shellSrc = fs.readFileSync(
  path.resolve(featureDir, "SupportCenter.tsx"),
  "utf8",
);
const backendRoutesSrc = fs.readFileSync(
  path.resolve(__dirname, "../../backend/src/modules/ai-support/ai-support.routes.ts"),
  "utf8",
);

describe("Question Insights screen", () => {
  it("registers the route in the sidebar navigation", () => {
    expect(navSrc).toContain('| "insights"');
    expect(navSrc).toContain('label: "Question Insights"');
    expect(navSrc).toContain("MessageSquareText");
    expect(navSrc).toContain("insights: {");
  });

  it("is rendered by the support window and reachable from the URL param", () => {
    expect(shellSrc).toContain("QuestionInsightsScreen");
    expect(shellSrc).toContain('fromUrl === "insights"');
    expect(shellSrc).toContain("<QuestionInsightsScreen onNavigate={navigate} />");
  });

  it("reads both control-plane endpoints and never fabricates data", () => {
    expect(screenSrc).toContain("supportApi.insights({ range, limit: 50 })");
    expect(screenSrc).toContain("supportApi.exportInsights(value)");
    expect(screenSrc).toContain("useSupportResource");
    expect(screenSrc).toContain("LoadingState");
    expect(screenSrc).toContain("ErrorState");
    expect(screenSrc).not.toContain("mock");
  });

  it("maps the endpoints in the typed control-plane client", () => {
    expect(controlPlaneSrc).toContain('`/insights${qs(params)}`');
    expect(controlPlaneSrc).toContain('`/insights/export${qs({ range })}`');
    expect(controlPlaneSrc).toContain("QuestionInsightsData");
    expect(controlPlaneSrc).toContain("QuestionInsightRow");
    expect(controlPlaneSrc).toContain("UnhelpfulFeedbackRow");
  });

  it("offers the three insight lists, the period switcher and the filter", () => {
    for (const tab of ['id: "top"', 'id: "uncovered"', 'id: "unhelpful"']) {
      expect(screenSrc).toContain(tab);
    }
    for (const period of ['"24h"', '"7d"', '"30d"', '"90d"']) {
      expect(screenSrc).toContain(period);
    }
    expect(screenSrc).toContain("SearchInput");
    expect(screenSrc).toContain("Export CSV");
    expect(screenSrc).toContain("Refresh");
  });

  it("shows coverage, grounding, confidence and ratings without sample values", () => {
    expect(screenSrc).toContain("formatPercent(summary.coveredPct)");
    expect(screenSrc).toContain("formatNumber(summary.notCoveredTurns)");
    expect(screenSrc).toContain("formatPercent(summary.helpfulPct)");
    expect(screenSrc).toContain("lowestConfidence");
    expect(screenSrc).toContain("summary.truncated");
  });

  it("links an uncovered question to the Knowledge Base instead of writing one", () => {
    expect(screenSrc).toContain('onNavigate?.("knowledge")');
    expect(screenSrc).toContain("Open Knowledge Base");
    // The screen is read-only: it must not call a mutation endpoint.
    expect(screenSrc).not.toContain("method:");
    expect(screenSrc).not.toContain("useSupportAction(() => supportApi.upload");
  });

  it("mounts the matching backend routes under the staff control plane", () => {
    expect(backendRoutesSrc).toContain('aiSupportRouter.get("/insights"');
    expect(backendRoutesSrc).toContain('aiSupportRouter.get("/insights/export"');
    expect(backendRoutesSrc).toContain("getQuestionInsights");
    expect(backendRoutesSrc).toContain("exportQuestionInsightsCsv");
  });
});