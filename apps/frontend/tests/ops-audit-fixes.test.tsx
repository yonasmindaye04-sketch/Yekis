import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Donut, AreaChart } from "../src/pages/ops/components/charts";
import { Banner, Empty, ErrorBox, Kv, OpsActionModal, Pill, SlaBadge } from "../src/pages/ops/components/ui";
import { TriangleAlert } from "lucide-react";

const OPS_DIR = path.resolve(__dirname, "../src/pages/ops");
const readOps = (rel: string) => fs.readFileSync(path.join(OPS_DIR, rel), "utf8");

describe("Ops Console comprehensive UI, structure, and wiring guards", () => {
  it("renders bold text-only Banner and ErrorBox without icon background tiles", () => {
    const bannerHtml = renderToStaticMarkup(
      <Banner tone="b-amber" icon={TriangleAlert} strong="Alert" rest="Details" />,
    );
    const errHtml = renderToStaticMarkup(
      <ErrorBox error="Request failed" reload={() => {}} />,
    );
    expect(bannerHtml).not.toContain('data-slot="avatar"');
    expect(bannerHtml).not.toContain("bg-amber-600");
    expect(errHtml).not.toContain('data-slot="avatar"');
    expect(errHtml).not.toContain("dark:bg-destructive/60");
    expect(errHtml).toContain("Request failed");
  });

  it("maps UNBALANCED, SLA_BREACHED, STAGE_4_ARBITRATION, and COMPLIANCE_OFFICER pills distinctly", () => {
    const unbalanced = renderToStaticMarkup(<Pill s="UNBALANCED" />);
    const sla = renderToStaticMarkup(<Pill s="SLA_BREACHED" />);
    const arb = renderToStaticMarkup(<Pill s="STAGE_4_ARBITRATION" />);
    const officer = renderToStaticMarkup(<Pill s="COMPLIANCE_OFFICER" />);
    expect(unbalanced).toContain("p-red");
    expect(sla).toContain("p-red");
    expect(arb).toContain("p-red");
    expect(officer).toContain("p-sky");
  });

  it("rounds SlaBadge hours and uses unique React useId prefixes across OpsActionModal and AreaChart", () => {
    const badgeHtml = renderToStaticMarkup(<SlaBadge h={3.72} />);
    expect(badgeHtml).toContain("SLA due in 4h");

    const bothModalsHtml = renderToStaticMarkup(
      <>
        <OpsActionModal
          open={false}
          title="M1"
          confirmLabel="Go"
          fields={[{ name: "notes", label: "Notes" }]}
          onConfirm={() => {}}
          onCancel={() => {}}
        />
        <OpsActionModal
          open={false}
          title="M2"
          confirmLabel="Go"
          fields={[{ name: "notes", label: "Notes" }]}
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </>,
    );
    const modalIds = [...bothModalsHtml.matchAll(/id="([^"]*-notes)"/g)].map((m) => m[1]);
    expect(modalIds.length).toBe(2);
    expect(modalIds[0]).not.toBe(modalIds[1]);

    const bothChartsHtml = renderToStaticMarkup(
      <>
        <AreaChart labels={["Jan", "Feb"]} values={[1000, 2000]} color="#16a34a" />
        <AreaChart labels={["Jan", "Feb"]} values={[1000, 2000]} color="#16a34a" />
      </>,
    );
    const gids = [...bothChartsHtml.matchAll(/linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(gids.length).toBe(2);
    expect(gids[0]).not.toBe(gids[1]);
  });

  it("renders the shared Empty primitive and KPI hint without legacy inline styles", () => {
    const emptyHtml = renderToStaticMarkup(
      <Empty
        icon={TriangleAlert}
        title="Queue clear"
        description="Nothing needs attention."
        action={<button type="button">Refresh</button>}
      />,
    );
    expect(emptyHtml).toContain('class="empty"');
    expect(emptyHtml).toContain('class="empty-icon"');
    expect(emptyHtml).toContain('class="empty-title"');
    expect(emptyHtml).toContain('class="empty-desc"');
    expect(emptyHtml).toContain('class="empty-action"');

    const kvHtml = renderToStaticMarkup(
      <Kv k="Matching flags" v={2} hint="Every rule in this queue" tone="warn" />,
    );
    expect(kvHtml).toContain("kv-tone-warn");
    expect(kvHtml).toContain("kv-hint");
  });

  it("keeps dark-mode rules in ops-console.css colour-only", () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, "../src/styles/ops-console.css"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const allowed = new Set([
      "color",
      "background",
      "background-color",
      "border-color",
      "box-shadow",
      "opacity",
      "fill",
      "stroke",
      "outline-color",
      "caret-color",
      "accent-color",
      "text-decoration-color",
      "column-rule-color",
    ]);
    const rules = [...css.matchAll(/([^{}]*\[data-theme="dark"\][^{}]*)\{([^{}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const rule of rules) {
      for (const declaration of rule[2].split(";")) {
        const trimmed = declaration.trim();
        if (!trimmed) continue;
        const property = trimmed.slice(0, trimmed.indexOf(":")).trim();
        if (!property.startsWith("--") && !allowed.has(property)) {
          bad.push(`${property}: ${trimmed}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("renders empty Donut cleanly when segment values sum to zero", () => {
    const html = renderToStaticMarkup(
      <Donut
        centerSub="Contracts"
        segs={[{ label: "Active", value: 0, color: "#16a34a" }]}
      />,
    );
    expect(html).toContain("Nothing to split yet.");
    expect(html).not.toContain("0.01");
  });

  it("wires staff routes cleanly in client.ts and backend query filters", () => {
    const clientSrc = fs.readFileSync(path.resolve(__dirname, "../src/api/client.ts"), "utf8");
    expect(clientSrc).toContain("/api/v1/telegram/");
    expect(clientSrc).toContain("/api/v1/wallet/topups/");
    expect(clientSrc).toContain("/api/v1/disputes/");

    const opsApiSrc = readOps("opsApi.ts");
    expect(opsApiSrc).toContain('status === "" ? "ALL" : status');
    expect(opsApiSrc).toContain("q: q.trim() || undefined");
    expect(opsApiSrc).toContain("HELD_ESCROW_STATES");
    expect(opsApiSrc).toContain('ASSET: "var(--tone-info-ink)"');
  });

  it("enforces Stage 4 arbitration UI, Escrow GL/permission/state gates, and Ledger 4000/4010 ordering", () => {
    const disputeSrc = readOps("pages/DisputeQueue.tsx");
    expect(disputeSrc).toContain('sel.stage === "STAGE_4_ARBITRATION"');
    expect(disputeSrc).toContain("awardDispute");
    expect(disputeSrc).toContain('ui.hasPermission("disputes.mediate")');
    expect(disputeSrc).toContain('ui.hasPermission("disputes.resolve")');
    expect(disputeSrc).toContain("setEvidenceModalOpen(false)");
    expect(disputeSrc).not.toContain("AvatarFallback");

    const escrowSrc = readOps("pages/Escrow.tsx");
    expect(escrowSrc).toContain('ui.hasPermission("escrow.release")');
    expect(escrowSrc).toContain('ui.hasPermission("escrow.freeze")');
    expect(escrowSrc).toContain("1000-ASSET-TELEBIRR");
    expect(escrowSrc).toContain("1010-ASSET-CBE");
    expect(escrowSrc).toContain("1020-ASSET-MPESA");
    expect(escrowSrc).toContain("ConfirmActionModal");

    const ledgerSrc = readOps("pages/Ledger.tsx");
    expect(ledgerSrc).not.toContain(".slice(0, 12)");
    expect(ledgerSrc).toContain('discrepancyMinor === 0 ? "BALANCED" : "UNBALANCED"');
  });

  it("protects EvidenceViewer, ReportsQueue, WithholdingReports, Users, Staff, FeaturedTalent, and Profile", () => {
    const viewerSrc = readOps("components/EvidenceViewer.tsx");
    expect(viewerSrc).not.toContain("DEL-SHA256");
    expect(viewerSrc).not.toContain("PDF-SHA256");
    expect(viewerSrc).not.toContain("NET (92.5%)");
    expect(viewerSrc).toContain('role="dialog"');
    expect(viewerSrc).toContain('aria-modal="true"');

    const reportsQueueSrc = readOps("pages/ReportsQueue.tsx");
    expect(reportsQueueSrc).not.toContain("⚠");
    expect(reportsQueueSrc).toContain('ui.hasPermission("featured.manage")');
    expect(reportsQueueSrc).toContain('ui.navigate("users", sel.reportedUserId)');

    const whtSrc = readOps("pages/WithholdingReports.tsx");
    expect(whtSrc).toContain("<ErrorBox");
    expect(whtSrc).toContain("<Pager");
    expect(whtSrc).toContain("ConfirmActionModal");

    const featuredSrc = readOps("pages/FeaturedTalent.tsx");
    expect(featuredSrc).toContain("SKILL_CATEGORIES");
    expect(featuredSrc).toContain("api.getFeaturedTalent()");
    expect(featuredSrc).toContain('maxLength={500}');

    const usersSrc = readOps("pages/Users.tsx");
    expect(usersSrc).toContain('ui.hasPermission("users.suspend")');
    expect(usersSrc).toContain('ui.hasPermission("kyc.review")');
    expect(usersSrc).toContain("isStaffAccount");

    const staffSrc = readOps("pages/Staff.tsx");
    expect(staffSrc).toContain("s.id === selfId");
    expect(staffSrc).toContain("<Empty");

    const profileSrc = readOps("pages/Profile.tsx");
    expect(profileSrc).not.toContain("AvatarFallback");
    expect(profileSrc).toContain("if (draft.firstName.trim()) payload.firstName");
  });
});
