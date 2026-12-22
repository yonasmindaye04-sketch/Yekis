import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("OPS Support Desk ChatWorkspace design alignment & IME-safe composer", () => {
  const supportDeskSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/SupportDesk.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );
  const opsConsoleSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/OpsConsole.tsx"),
    "utf8",
  );

  it("uses unified split messenger layout, YekisAvatar, and AutoResizeTextarea matching ChatWorkspace", () => {
    expect(supportDeskSrc).toContain('Card className="support-workspace"');
    expect(supportDeskSrc).toContain("YekisAvatar");
    expect(supportDeskSrc).toContain("AutoResizeTextarea");
    expect(supportDeskSrc).toContain("support-bubble-row");
    expect(supportDeskSrc).toContain("support-mobile-back");
    expect(supportDeskSrc).toContain("mobileShowThread");
  });

  it("uses IME-safe Enter-to-submit inside a native <form> and removes duplicate Refresh button", () => {
    expect(supportDeskSrc).toContain("e.nativeEvent.isComposing || e.keyCode === 229");
    expect(supportDeskSrc).toContain("<form");
    expect(supportDeskSrc).toContain('type="submit"');
    const refreshCount = (supportDeskSrc.match(/<RefreshCw\b/g) ?? []).length;
    expect(refreshCount).toBe(1);
  });

  it("defines theme-invariant unified workspace CSS rules under .ops-root", () => {
    expect(opsCss).toContain(".ops-root .support-workspace");
    expect(opsCss).toContain(".ops-root .support-bubble-row.mine .support-bubble");
    expect(opsCss).toContain(".ops-root .support-composer-box");
  });

  it("keeps the restored emerald console stylesheet and drops the neutral rebrand layer", () => {
    expect(opsConsoleSrc).not.toContain("ops-rebrand.css");
    expect(
      fs.existsSync(path.resolve(__dirname, "../src/styles/ops-rebrand.css")),
    ).toBe(false);
    expect(opsCss).toContain("--ops-primary: var(--color-primary");
    expect(opsCss).toContain("--ops-primary-soft: var(--color-primary-light");
    expect(opsCss).not.toContain("Shadcn console layer");
    // Newer components share the emerald tokens instead of a second palette.
    expect(opsCss).toContain(".ops-root .btn.btn-icon");
    expect(opsCss).toContain(".ops-root .tbl td.cell-wrap");
    expect(opsCss).toContain(".ops-root .sh-kpi-trigger");
    expect(opsCss).toContain(".ops-root .empty .empty-title");
    expect(opsCss).toContain(".ops-root .retention-card");
    expect(opsCss).toContain(".ops-root .retention-fill");
  });
});
