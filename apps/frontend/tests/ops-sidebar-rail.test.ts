import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Ops Console sidebar: grouped expanded nav + collapsed icon rail", () => {
  const opsConsoleSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/OpsConsole.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );

  it("keeps every section visible by default while letting a person fold one", () => {
    expect(opsConsoleSrc).toContain("const rail = sidebarCollapsed && !isNarrow;");
    expect(opsConsoleSrc).toContain(
      "const open = rail || (openGroups[g.label] ?? true);",
    );
    expect(opsConsoleSrc).toContain("hidden={rail}");
    expect(opsConsoleSrc).toContain("hidden={!open}");
  });

  it("turns the collapsed desktop sidebar into an icon rail with labelled buttons", () => {
    expect(opsConsoleSrc).toContain('aria-label={rail ?');
    expect(opsConsoleSrc).toContain("aria-hidden={rail ? true : undefined}");
    expect(opsConsoleSrc).toContain("title={rail ?");
    // The rail toggle owns desktop expansion; the header menu button is mobile-only.
    expect(opsConsoleSrc).toContain("{isNarrow && (");
    expect(opsConsoleSrc).not.toContain("isNarrow || sidebarCollapsed");
    // No back arrow in the topbar; navigation lives in the sidebar.
    expect(opsConsoleSrc).not.toContain("ArrowLeft");
    expect(opsConsoleSrc).not.toContain("Go back");
    expect(opsConsoleSrc).not.toContain("goBack");
    // 3-line Menu hamburger replaces the old panel collapse/expand icon.
    expect(opsConsoleSrc).toContain("<Menu size={20} />");
    expect(opsConsoleSrc).not.toContain("PanelLeftClose");
    expect(opsConsoleSrc).not.toContain("PanelLeftOpen");
  });

  it("styles the AsellaOrganic dark sidebar with 60px rail, dividers and corner badges", () => {
    expect(opsCss).toContain("--ops-sidebar-rail-w: 60px;");
    expect(opsCss).toContain("--ops-sidebar-w: 260px;");
    expect(opsCss).toMatch(
      /\.ops-root\.sh-collapsed \.app\s*\{\s*grid-template-columns: var\(--ops-sidebar-rail-w\) minmax\(0, 1fr\);/s,
    );
    expect(opsCss).toContain(".ops-root.sh-collapsed .nav-group-items[hidden]");
    expect(opsCss).toContain(".ops-root.sh-collapsed .nav-item-label");
    expect(opsCss).toContain(".ops-root.sh-collapsed .nav-badge");
    expect(opsCss).toContain("--ops-sidebar-bg: #1a1a1a;");
    expect(opsCss).toContain(".ops-root .sidebar-hamburger-btn");
    expect(opsCss).toContain("background: var(--ops-sidebar-active);");
    // The rail is desktop-only; phones keep the off-canvas drawer with 44px targets.
    expect(opsCss).toMatch(/@media \(min-width: 1025px\) \{\s*\.ops-root\.sh-collapsed \.sidebar/s);
    expect(opsCss).toContain("grid-template-columns: 1fr;");
    expect(opsCss).toMatch(
      /@media \(max-width: 1024px\) \{[\s\S]*?\.ops-root \.nav-group-head,\s*\.ops-root \.nav-item\s*\{\s*min-height: 44px;/s,
    );
  });

  it("applies the AsellaOrganic dashboard design tokens and KPI card approach across the console", () => {
    expect(opsCss).toContain("--ops-bg: #f8fafc;");
    expect(opsCss).toContain("--ops-panel: #ffffff;");
    expect(opsCss).toContain("--ops-primary: #059669;");
    expect(opsCss).toContain("--ops-card-radius: 12px;");
    expect(opsCss).toContain("--ops-border: #e4e4e7;");
    expect(opsCss).toContain(".ops-root .sh-kpi-top > svg");
    expect(opsCss).toContain(".ops-root .sh-kpi-card:nth-child(4) .sh-kpi-top > svg");
    expect(opsCss).toContain(".ops-root .kv-k-label > svg");
    expect(opsCss).toContain(".ops-root .kv-k-label:not(:has(> svg))");
    expect(opsCss).toContain("border-radius: var(--ops-card-radius);");
    expect(opsCss).toContain(".ops-root .sh-kpi-drawer");
    // The whole-console dark mode still only re-points colour tokens.
    expect(opsCss).toContain(':root[data-theme="dark"] .ops-root {');
  });
});
