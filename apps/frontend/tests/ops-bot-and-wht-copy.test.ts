import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { statusTone } from "../src/pages/ops/components/ui";

const opsPagesDir = path.resolve(__dirname, "../src/pages/ops/pages");

describe("OPS-14 BotOperations diagnostics & OPS-10 fee/WHT copy guards", () => {
  it("maps all 5 bot diagnostic statuses cleanly in Pill semantic tones", () => {
    expect(statusTone("ok")).toBe("success");
    expect(statusTone("degraded")).toBe("warning");
    expect(statusTone("not_configured")).toBe("neutral");
    expect(statusTone("invalid_token")).toBe("error");
    expect(statusTone("unreachable")).toBe("error");
  });

  it("BotOperations renders diagnostic banners for non-ok statuses", () => {
    const src = fs.readFileSync(path.join(opsPagesDir, "BotOperations.tsx"), "utf8");
    expect(src).toContain("botDiagnosticBanner");
    expect(src).toContain("not_configured");
    expect(src).toContain("invalid_token");
    expect(src).toContain("unreachable");
    expect(src).toContain("degraded");
  });

  it("Contracts displays combined fee and Withholding deferred (0%) bound to feeConfiguration", () => {
    const src = fs.readFileSync(path.join(opsPagesDir, "Contracts.tsx"), "utf8");
    expect(src).toContain("sel.feeConfiguration");
    expect(src).toContain("combined fee");
    expect(src).toContain("Withholding deferred (0%)");
    expect(src).toContain("Withholding active");
  });

  it("WithholdingReports avoids stale 3% / 30% statutory copy and Account 2030", () => {
    const src = fs.readFileSync(path.join(opsPagesDir, "WithholdingReports.tsx"), "utf8");
    expect(src).not.toContain("3% / 30%");
    expect(src).not.toContain("2030");
    expect(src).not.toContain("/ 0.03");
    expect(src).toContain("Account 2050");
    expect(src).toContain("withholding currently deferred (0%)");
    expect(src).toContain("Withholding deferred, 0%");
  });
});
