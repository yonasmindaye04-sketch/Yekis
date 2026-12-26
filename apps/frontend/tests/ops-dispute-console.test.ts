import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Collect the dispute-* tokens that actually appear in className attributes. */
function disputeClassesFromSource(src: string): Set<string> {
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
    // the static prefix (dispute-kpi, dispute-stage) and drop the interpolations.
    const processed = raw.replace(
      /`([^`]*)`/g,
      (_match, body: string) => ` ${body.replace(/\$\{[^}]*\}/g, " ")} `,
    );
    for (const token of processed.replace(/["'`]/g, " ").split(/\s+/)) {
      if (token.startsWith("dispute-") && !token.endsWith("-")) classes.add(token);
    }
    from = i;
  }
  return classes;
}

/**
 * The Dispute Mediation redesign replaces the old split-pane `q-card` /
 * `queue-detail` workspace with the same two-screen shape as Risk & Fraud,
 * Profile Reports and Support Desk. These guards keep the markup, the
 * `.dispute-*` stylesheet section and the removal of the legacy dispute-only
 * rules in step.
 */
describe("Ops Console Dispute Mediation redesign", () => {
  const disputeSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/DisputeQueue.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );
  const disputeCss = opsCss.slice(
    opsCss.indexOf("/* ── Dispute Mediation: queue and case workspace"),
  );

  it("defines a rule for every dispute-* class the page renders", () => {
    const staticClasses = disputeClassesFromSource(disputeSrc);
    // Tone/stage/SLA/side suffixes are assembled from data, so name them here.
    const dynamicClasses = [
      "dispute-kpi-band-warn",
      "dispute-kpi-band-danger",
      "dispute-kpi-band-success",
      "dispute-kpi-band-info",
      "dispute-kpi-chip-info",
      "dispute-kpi-chip-danger",
      "dispute-stage-none",
      "dispute-stage-negotiation",
      "dispute-stage-evidence",
      "dispute-stage-mediation",
      "dispute-stage-arbitration",
      "dispute-stage-resolved",
      "dispute-sla-breach",
      "dispute-sla-warn",
      "dispute-sla-ok",
      "dispute-sla-none",
      "dispute-ev-client",
      "dispute-ev-freelancer",
      "dispute-ev-mediator",
      "dispute-ev-internal",
      "dispute-outcome-success",
      "dispute-outcome-warning",
      "dispute-outcome-info",
    ];
    const missing = [...new Set([...staticClasses, ...dynamicClasses])].filter(
      (name) => !new RegExp(`\\.${name}(?![\\w-])`).test(disputeCss),
    );
    expect(missing).toEqual([]);
  });

  it("lays out the KPI cards as a responsive grid with separated label, value and foot", () => {
    expect(disputeCss).toMatch(/\.dispute-kpi-grid\s*\{[^}]*display:\s*grid;/s);
    expect(disputeCss).toMatch(
      /\.dispute-kpi-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(disputeCss).toMatch(
      /\.dispute-kpi-band\s*\{[^}]*display:\s*flex;[^}]*font-weight:\s*700;/s,
    );
    expect(disputeCss).toMatch(/\.dispute-kpi-value\s*\{[^}]*display:\s*block;/s);
    expect(disputeCss).toMatch(
      /\.dispute-kpi-foot\s*\{[^}]*justify-content:\s*space-between;/s,
    );
  });

  it("defines the scope-card tokens its tinted surface consumes", () => {
    expect(disputeCss).toContain("--dispute-scope-surface:");
    expect(disputeCss).toContain("--dispute-scope-border:");
  });

  it("sizes the case workspace from its own container and drops the sticky bar when narrow", () => {
    expect(disputeCss).toMatch(/\.dispute-page\s*\{[^}]*container-type:\s*inline-size;/s);
    expect(disputeCss).toMatch(/\.dispute-page\s*\{[^}]*container-name:\s*dispute-page;/s);
    expect(disputeCss).toContain("@container dispute-page (max-width: 920px)");
    expect(disputeCss).toMatch(
      /@container dispute-page \(max-width: 920px\)\s*\{[^}]*\.dispute-case-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s,
    );
    expect(disputeCss).toMatch(
      /@container dispute-page \(max-width: 720px\)\s*\{[\s\S]*?\.dispute-decision\s*\{[^}]*position:\s*static;/s,
    );
  });

  it("keeps the floating launcher clear of the queue pager and the desktop decision bar", () => {
    expect(disputeCss).toMatch(/\.dispute-queue\s*\{[^}]*margin-bottom:\s*56px;/s);
    expect(disputeCss).toMatch(
      /\.dispute-decision\s*\{[^}]*padding:\s*14px 148px 14px 0;/s,
    );
  });

  it("uses colour tokens rather than theme-conditional geometry", () => {
    expect(disputeCss).not.toMatch(/data-theme/);
    expect(disputeCss).toContain("var(--tone-danger-ink)");
    expect(disputeCss).toContain("var(--tone-warning-ink)");
    expect(disputeCss).toContain("color-mix(in srgb, var(--tone-info-edge)");
  });

  it("renders the queue screen with heading, four KPI cards, search, stage filter and Review rows", () => {
    expect(disputeSrc).toContain("Dispute Mediation");
    expect(disputeSrc).toContain("Matching disputes");
    expect(disputeSrc).toContain("On this page");
    expect(disputeSrc).toContain("Escrow in view");
    expect(disputeSrc).toContain("SLA breached");
    expect(disputeSrc).toContain('placeholder="Search by client or freelancer email…"');
    expect(disputeSrc).toContain("All stages");
    expect(disputeSrc).toContain("Show Stage 3 queue");
    expect(disputeSrc).toContain('heads={["Dispute", "Stage", "SLA", "Opened", "Escrow", ""]}');
    expect(disputeSrc).toContain("dispute-review-btn");
  });

  it("renders the case workspace with breadcrumb, scope, evidence, resolution and decision bar", () => {
    expect(disputeSrc).toContain("dispute-crumbs");
    expect(disputeSrc).toContain("Original Scope &amp; Terms");
    expect(disputeSrc).toContain("Evidence Statements");
    expect(disputeSrc).toContain("Mediation Resolution");
    expect(disputeSrc).toContain("Resolution Financial Preview");
    expect(disputeSrc).toContain("Mediator recommendation &amp; rationale");
    expect(disputeSrc).toContain("Case workflow");
    expect(disputeSrc).toContain("Claim case");
    expect(disputeSrc).toContain("Add evidence note");
    expect(disputeSrc).toContain("Escalate stage");
    expect(disputeSrc).toContain("Send to arbitration");
    expect(disputeSrc).toContain("Confirm Final Resolution");
    expect(disputeSrc).toContain("Record Arbitration Award");
    expect(disputeSrc).toContain("Escrow held");
  });

  it("keeps the mediation workflow, split preview and permission gates wired", () => {
    expect(disputeSrc).toContain(".splitPreview(sel.id, {");
    expect(disputeSrc).toContain("opsApi.resolveDispute");
    expect(disputeSrc).toContain("opsApi.awardDispute");
    expect(disputeSrc).toContain("opsApi.claimDispute");
    expect(disputeSrc).toContain("opsApi.escalateToArbitration");
    expect(disputeSrc).toContain("opsApi.submitDisputeEvidence");
    expect(disputeSrc).toContain('ui.hasPermission("disputes.mediate")');
    expect(disputeSrc).toContain('ui.hasPermission("disputes.resolve")');
    expect(disputeSrc).toContain("partialSplitEnabled");
    expect(disputeSrc).toContain("focusId");
  });

  it("drops the legacy split-pane dispute markup and its one-off stylesheet rules", () => {
    // The redesign replaced the q-card/queue-detail workspace and the old
    // ev-*/outcome-*/calc-* rules; neither may come back.
    expect(disputeSrc).not.toMatch(
      /(^|[^-])(q-card|queue-wrap|queue-detail|qd-head|qd-body|ev-chat|ev-bubble|ev-b-head|outcome-row|outcome-btn|calc-row|split-lbl|scope-box|milestone-box)\b/,
    );
    for (const legacy of [
      ".ops-root .ev-chat",
      ".ops-root .ev-bubble",
      ".ops-root .ev-b-head",
      ".ops-root .outcome-row",
      ".ops-root .outcome-btn",
      ".ops-root .calc ",
      ".ops-root .calc-row",
      ".ops-root .split-lbl",
      ".ops-root .scope-box",
      ".ops-root .milestone-box",
    ]) {
      expect(opsCss).not.toContain(legacy);
    }
  });

  it("keeps statuses as bold coloured text with no pill backgrounds", () => {
    expect(disputeCss).toMatch(
      /\.ops-root \.dispute-stage\s*\{[^}]*font-weight:\s*700;[^}]*\}/s,
    );
    expect(disputeCss).not.toMatch(/\.ops-root \.dispute-stage-[a-z]+\s*\{[^}]*background:/);
    expect(disputeCss).not.toMatch(/\.ops-root \.dispute-sla-[a-z]+\s*\{[^}]*background:/);
  });
});