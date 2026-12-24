import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Collect the risk-* tokens that actually appear in className attributes. */
function riskClassesFromSource(src: string): Set<string> {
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
    // the static prefix (risk-kpi, risk-level) and drop the interpolations.
    const processed = raw.replace(
      /`([^`]*)`/g,
      (_match, body: string) => ` ${body.replace(/\$\{[^}]*\}/g, " ")} `,
    );
    for (const token of processed.replace(/["'`]/g, " ").split(/\s+/)) {
      if (token.startsWith("risk-") && !token.endsWith("-")) classes.add(token);
    }
    from = i;
  }
  return classes;
}

/**
 * The queue redesign first shipped its JSX without any matching styles, so the
 * four KPI figures and their captions ran together on one line. These guards
 * keep the Risk & Fraud markup and its stylesheet section in step.
 */
describe("Ops Console Risk & Fraud redesign", () => {
  const riskSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/Risk.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );
  const riskCss = opsCss.slice(
    opsCss.indexOf("/* ── Risk & Fraud: compliance queue and case workspace"),
  );

  it("defines a rule for every risk-* class the page renders", () => {
    const staticClasses = riskClassesFromSource(riskSrc);
    // Tone/level/status suffixes are assembled from data, so name them here.
    const dynamicClasses = [
      "risk-kpi-band-warn",
      "risk-kpi-band-danger",
      "risk-kpi-band-violet",
      "risk-kpi-band-success",
      "risk-level-critical",
      "risk-level-high",
      "risk-level-medium",
      "risk-level-low",
      "risk-status-open",
      "risk-status-reviewing",
      "risk-status-resolved",
      "risk-delta-good",
      "risk-delta-bad",
    ];
    const missing = [...new Set([...staticClasses, ...dynamicClasses])].filter(
      (name) => !new RegExp(`\\.${name}(?![\\w-])`).test(riskCss),
    );
    expect(missing).toEqual([]);
  });

  it("lays out the KPI cards as a responsive grid with separated label, count and trend", () => {
    expect(riskCss).toMatch(/\.risk-kpi-grid\s*\{[^}]*display:\s*grid;/s);
    expect(riskCss).toMatch(
      /\.risk-kpi-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(riskCss).toMatch(
      /\.risk-kpi-band\s*\{[^}]*display:\s*flex;[^}]*font-weight:\s*700;/s,
    );
    expect(riskCss).toMatch(
      /\.risk-kpi-value\s*\{[^}]*display:\s*block;/s,
    );
    expect(riskCss).toMatch(
      /\.risk-kpi-foot\s*\{[^}]*justify-content:\s*space-between;/s,
    );
  });

  it("defines the message-panel tokens its shared component consumes", () => {
    expect(riskCss).toContain("--risk-message-surface:");
    expect(riskCss).toContain("--risk-message-border:");
  });

  it("sizes the case workspace from its own container and drops the sticky bar when narrow", () => {
    expect(riskCss).toMatch(/\.risk-page\s*\{[^}]*container-type:\s*inline-size;/s);
    expect(riskCss).toMatch(/\.risk-page\s*\{[^}]*container-name:\s*risk-page;/s);
    expect(riskCss).toContain("@container risk-page (max-width: 920px)");
    expect(riskCss).toMatch(
      /@container risk-page \(max-width: 920px\)\s*\{[^}]*\.risk-case-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(riskCss).toMatch(
      /@container risk-page \(max-width: 720px\)\s*\{[\s\S]*?\.risk-decision\s*\{[^}]*position:\s*static;/s,
    );
  });

  it("keeps the floating launcher clear of the queue pager and the desktop decision bar", () => {
    expect(riskCss).toMatch(
      /\.risk-queue\s*\{[^}]*margin-bottom:\s*56px;/s,
    );
    expect(riskCss).toMatch(
      /\.risk-decision\s*\{[^}]*padding:\s*14px 148px 14px 0;/s,
    );
  });

  it("uses colour tokens rather than theme-conditional geometry", () => {
    expect(riskCss).not.toMatch(/data-theme/);
    expect(riskCss).toContain("var(--tone-danger-ink)");
    expect(riskCss).toContain("var(--tone-warning-ink)");
    expect(riskCss).toContain("color-mix(in srgb, var(--tone-info-edge)");
  });
});
