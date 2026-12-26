import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The Ops Console financial redesign puts Receipts, KYC Reviews, Contracts,
 * Payments, Payouts, Escrow, Reconciliation, ERCA Withholding and Reports on
 * the same two-screen workbench language as Risk & Fraud, Profile Reports,
 * Support Desk and Dispute Mediation: heading + four tinted-band KPI cards +
 * toolbar, a fixed-layout queue table with pager, and a case workspace with
 * breadcrumb, cards and a sticky decision bar. These guards keep the markup,
 * the shared `.ops-wb-*` stylesheet section and the removal of the legacy
 * `PageHead`/`SecTitle` chrome in step.
 */

const pagesDir = path.resolve(__dirname, "../src/pages/ops/pages");
const readSrc = (name: string) => fs.readFileSync(path.join(pagesDir, name), "utf8");

const opsCss = fs.readFileSync(
  path.resolve(__dirname, "../src/styles/ops-console.css"),
  "utf8",
);
const wbCss = opsCss.slice(
  opsCss.indexOf("Shared Ops workbench: queue + case workspace"),
);

/** Queue-style pages: queue table + case workspace + sticky decision bar. */
const QUEUE_PAGES = [
  "Receipts.tsx",
  "KycQueue.tsx",
  "Contracts.tsx",
  "Payments.tsx",
  "Payouts.tsx",
  "Escrow.tsx",
  "Reconciliation.tsx",
  "WithholdingReports.tsx",
] as const;

const ALL_PAGES = [...QUEUE_PAGES, "Reports.tsx"] as const;

describe("Ops Console financial workbench redesign", () => {
  it.each([...QUEUE_PAGES])("%s renders the shared workbench shell", (name) => {
    const src = readSrc(name);
    expect(src).toContain("ops-wb-page");
    expect(src).toContain("ops-wb-head");
    expect(src).toContain("page-title");
    expect(src).toContain("ops-wb-kpi-grid");
    // The legacy chrome components are gone from the financial pages.
    expect(src).not.toContain("PageHead");
    expect(src).not.toContain("SecTitle");
  });

  it.each([...QUEUE_PAGES])("%s keeps queue + case workspace + decision bar", (name) => {
    const src = readSrc(name);
    expect(src).toContain("ops-wb-queue");
    expect(src).toContain("ops-wb-case");
    expect(src).toContain("ops-wb-crumbs");
    expect(src).toContain("ops-wb-case-grid");
    expect(src).toContain("ops-wb-decision");
    expect(src).toContain("ops-wb-review-btn");
    // Deep links and focus management survive the redesign.
    expect(src).toContain("focusId");
  });

  it("Reports renders the workbench dashboard language without the legacy chrome", () => {
    const src = readSrc("Reports.tsx");
    expect(src).toContain("ops-wb-page");
    expect(src).toContain("ops-wb-kpi-grid");
    expect(src).toContain("ops-wb-section-head");
    expect(src).toContain("ops-wb-panel-grid");
    expect(src).toContain("ops-wb-chart-card");
    expect(src).toContain("ops-wb-queue-detail");
    expect(src).toContain("Platform fees (4000)");
    expect(src).toContain("Disbursement fees (4010)");
    expect(src).not.toContain("PageHead");
    expect(src).not.toContain("SecTitle");
  });

  it("sizes every page from its own container, not the viewport", () => {
    expect(wbCss).toMatch(
      /\.ops-root \.ops-wb-page\s*\{[^}]*container-type:\s*inline-size;[^}]*container-name:\s*ops-wb-page;/s,
    );
    expect(wbCss).toContain("@container ops-wb-page (max-width: 920px)");
    expect(wbCss).toMatch(
      /@container ops-wb-page \(max-width: 920px\)\s*\{[\s\S]*?\.ops-root \.ops-wb-case-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(wbCss).toMatch(
      /@container ops-wb-page \(max-width: 720px\)\s*\{[\s\S]*?\.ops-root \.ops-wb-decision\s*\{[^}]*position:\s*static;/s,
    );
  });

  it("lays out the KPI cards as a responsive grid with separated band, value and foot", () => {
    expect(wbCss).toMatch(
      /\.ops-root \.ops-wb-kpi-grid\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(wbCss).toMatch(/\.ops-root \.ops-wb-kpi-band\s*\{[^}]*display:\s*flex;/s);
    expect(wbCss).toMatch(/\.ops-root \.ops-wb-kpi-value\s*\{/s);
    expect(wbCss).toMatch(/\.ops-root \.ops-wb-kpi-foot\s*\{/s);
  });

  it("keeps the floating launcher clear of the desktop decision bar", () => {
    expect(wbCss).toMatch(
      /\.ops-root \.ops-wb-decision\s*\{[^}]*padding:\s*14px 148px 14px 0;/s,
    );
  });

  it("uses colour tokens and never theme-conditional geometry in the shared section", () => {
    expect(wbCss).not.toMatch(/data-theme/);
    expect(wbCss).toContain("var(--tone-danger-ink)");
    expect(wbCss).toContain("var(--tone-warning-ink)");
    expect(wbCss).toContain("color-mix(in srgb, var(--tone-info-edge)");
  });

  it.each(QUEUE_PAGES)("%s keeps its money-sensitive permission gates", (name) => {
    const src = readSrc(name);
    switch (name) {
      case "Receipts.tsx":
        expect(src).toContain('setDialog({ kind: "APPROVED", row: r })');
        expect(src).toContain("Confirm Top-Up Approval & Credit");
        break;
      case "KycQueue.tsx":
        expect(src).toContain('options={["UNDER_REVIEW", "VERIFIED", "REJECTED"]}');
        expect(src).toContain("Correct to match card");
        break;
      case "Contracts.tsx":
        expect(src).toContain("sel.feeConfiguration");
        expect(src).toContain("combined fee");
        break;
      case "Payouts.tsx":
        expect(src).toContain('ui.hasPermission("payouts.settle")');
        expect(src).toContain('sel.status === "REVERSED"');
        break;
      case "Escrow.tsx":
        expect(src).toContain('ui.hasPermission("escrow.release")');
        expect(src).toContain('ui.hasPermission("escrow.freeze")');
        break;
      case "WithholdingReports.tsx":
        expect(src).toContain("Account 2050");
        expect(src).toContain("withholding currently deferred (0%)");
        break;
      default:
        break;
    }
  });
});
