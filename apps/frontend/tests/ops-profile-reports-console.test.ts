import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Collect the report-* tokens that actually appear in className attributes. */
function reportClassesFromSource(src: string): Set<string> {
  const classes = new Set<string>();
  let from = 0;
  while (true) {
    const start = src.indexOf("className=", from);
    if (start === -1) break;
    let i = start + "className=".length;
    let raw = "";
    if (src[i] === '"') {
      const end = src.indexOf('"', i + 1);
      raw = src.slice(i + 1, end);
      i = end + 1;
    } else if (src[i] === "{") {
      let depth = 0;
      let quote: string | null = null;
      for (; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
          if (ch === "\\") i++;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) break;
      }
      raw = src.slice(start + "className={".length, i);
      i++;
    } else {
      from = i + 1;
      continue;
    }
    // Template literals hold static prefixes plus data-driven suffixes. Keep
    // the static prefix (report-kpi, report-sev) and drop the interpolations.
    const processed = raw.replace(
      /`([^`]*)`/g,
      (_match, body: string) => ` ${body.replace(/\$\{[^}]*\}/g, " ")} `,
    );
    for (const token of processed.replace(/["'`]/g, " ").split(/\s+/)) {
      if (token.startsWith("report-") && !token.endsWith("-")) classes.add(token);
    }
    from = i;
  }
  return classes;
}

/**
 * The Profile Reports redesign ships its JSX with matching page-specific
 * styles so the KPI cards, case workspace and sticky decision bar stay in step.
 */
describe("Ops Console Profile Reports redesign", () => {
  const reportSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/ReportsQueue.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );
  const reportCss = opsCss.slice(
    opsCss.indexOf("/* ── Profile Reports: moderation queue and case workspace"),
  );

  it("defines a rule for every report-* class the page renders", () => {
    const staticClasses = reportClassesFromSource(reportSrc);
    // Tone/level/status suffixes are assembled from data, so name them here.
    const dynamicClasses = [
      "report-kpi-band-warn",
      "report-kpi-band-danger",
      "report-kpi-band-violet",
      "report-kpi-band-info",
      "report-sev-critical",
      "report-sev-high",
      "report-sev-medium",
      "report-sev-low",
      "report-status-open",
      "report-status-hidden",
      "report-status-banned",
      "report-status-dismissed",
      "report-delta-good",
      "report-delta-bad",
      "report-delta-neutral",
    ];
    const missing = [...new Set([...staticClasses, ...dynamicClasses])].filter(
      (name) => !new RegExp(`\\.${name}(?![\\w-])`).test(reportCss),
    );
    expect(missing).toEqual([]);
  });

  it("lays out the KPI cards as a responsive grid with separated label, value and trend", () => {
    expect(reportCss).toMatch(/\.report-kpi-grid\s*\{[^}]*display:\s*grid;/s);
    expect(reportCss).toMatch(
      /\.report-kpi-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(reportCss).toMatch(
      /\.report-kpi-band\s*\{[^}]*display:\s*flex;[^}]*font-weight:\s*700;/s,
    );
    expect(reportCss).toMatch(
      /\.report-kpi-value\s*\{[^}]*display:\s*block;/s,
    );
    expect(reportCss).toMatch(
      /\.report-kpi-foot\s*\{[^}]*justify-content:\s*space-between;/s,
    );
  });

  it("defines the reporter-card tokens its tinted surface consumes", () => {
    expect(reportCss).toContain("--report-reporter-surface:");
    expect(reportCss).toContain("--report-reporter-border:");
  });

  it("sizes the case workspace from its own container and drops the sticky bar when narrow", () => {
    expect(reportCss).toMatch(/\.report-page\s*\{[^}]*container-type:\s*inline-size;/s);
    expect(reportCss).toMatch(/\.report-page\s*\{[^}]*container-name:\s*report-page;/s);
    expect(reportCss).toContain("@container report-page (max-width: 920px)");
    expect(reportCss).toMatch(
      /@container report-page \(max-width: 920px\)\s*\{[^}]*\.report-case-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(reportCss).toMatch(
      /@container report-page \(max-width: 720px\)\s*\{[\s\S]*?\.report-decision\s*\{[^}]*position:\s*static;/s,
    );
  });

  it("keeps the floating launcher clear of the queue pager and the desktop decision bar", () => {
    expect(reportCss).toMatch(
      /\.report-queue\s*\{[^}]*margin-bottom:\s*56px;/s,
    );
    expect(reportCss).toMatch(
      /\.report-decision\s*\{[^}]*padding:\s*14px 148px 14px 0;/s,
    );
  });

  it("uses colour tokens rather than theme-conditional geometry", () => {
    expect(reportCss).not.toMatch(/data-theme/);
    expect(reportCss).toContain("var(--tone-danger-ink)");
    expect(reportCss).toContain("var(--tone-warning-ink)");
    expect(reportCss).toContain("color-mix(in srgb, var(--tone-info-edge)");
  });

  it("keeps the queue filters, deep-link fetch and case actions wired", () => {
    expect(reportSrc).not.toContain("⚠");
    expect(reportSrc).toContain('ui.account && ui.hasPermission("featured.manage")');
    expect(reportSrc).toContain('ui.navigate("users", sel.reportedUserId)');
    expect(reportSrc).toContain("opsApi.profileReport");
    expect(reportSrc).toContain("All violation types");
    expect(reportSrc).toContain("All statuses");
    expect(reportSrc).toContain("Why this was reported");
    expect(reportSrc).toContain("Reported account");
    expect(reportSrc).toContain("Submitted evidence");
    expect(reportSrc).toContain("Moderation history");
    expect(reportSrc).toContain("Ban &amp; suspend");
  });
});
