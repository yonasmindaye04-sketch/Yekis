import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { MarketplaceShadcnDashboard } from "../src/components/dashboard/MarketplaceShadcnDashboard";
import { FirstWinChecklist } from "../src/components/dashboard/FirstWinChecklist";
import { DASHBOARD_EXTRAS_COPY } from "../src/components/dashboard/dashboardExtrasCopy";
import type { Contract } from "../src/api/client";

function renderChecklist(
  props: Partial<React.ComponentProps<typeof FirstWinChecklist>> = {},
) {
  return renderToStaticMarkup(
    <LanguageProvider>
      <FirstWinChecklist
        kycVerified={true}
        kycStatus="VERIFIED"
        hasProposal={false}
        hasContract={false}
        onNavigateView={() => {}}
        onHideChecklist={() => {}}
        {...props}
      />
    </LanguageProvider>,
  );
}

function renderDashboard(
  props: Partial<React.ComponentProps<typeof MarketplaceShadcnDashboard>> = {},
) {
  return renderToStaticMarkup(
    <ThemeProvider>
      <LanguageProvider>
        <GuideProvider>
          <ShadcnLayoutProvider>
            <MarketplaceShadcnDashboard
              userId="usr-freelancer-1"
              kycVerified={true}
              kycStatus="VERIFIED"
              proposalsCount={0}
              myProposalsCount={0}
              canHire={false}
              canWork={true}
              viewerRole="FREELANCER"
              wallet={{ balanceMinor: 0 }}
              jobs={[]}
              myJobs={[]}
              contracts={[]}
              milestones={[]}
              topUps={[]}
              isRefreshing={false}
              onRefresh={() => {}}
              onNavigateView={() => {}}
              {...props}
            />
          </ShadcnLayoutProvider>
        </GuideProvider>
      </LanguageProvider>
    </ThemeProvider>,
  );
}

describe("freelancer first-win checklist", () => {
  it("renders verify -> proposal -> contract in order with honest progress", () => {
    const html = renderChecklist();

    const kycPos = html.indexOf("<span>Verify identity</span>");
    const proposalPos = html.indexOf("<span>Send your first proposal</span>");
    const contractPos = html.indexOf("<span>Win your first contract</span>");

    expect(kycPos).toBeGreaterThan(-1);
    expect(proposalPos).toBeGreaterThan(kycPos);
    expect(contractPos).toBeGreaterThan(proposalPos);
    expect(html).toContain("1 of 3 completed");
    expect(html).toContain("Browse open briefs");
    expect(html).not.toContain("Your first protected hire on Yekis");
  });

  it("keeps the proposal step locked until identity is verified", () => {
    const html = renderChecklist({
      kycVerified: false,
      kycStatus: "NOT_STARTED",
    });

    expect(html).toContain("Unlocks once your identity is verified.");
    expect(html).toContain("Verify identity to unlock");
    expect(html).toContain("is-locked");
    expect(html).not.toContain("sh-first-run-done-label");
  });

  it("shows Under review while KYC is pending and never fakes completion", () => {
    const html = renderChecklist({
      kycVerified: false,
      kycStatus: "UNDER_REVIEW",
    });

    expect(html).toContain("Under review");
    expect(html).toContain("0 of 3 completed");
    expect(html).not.toContain("sh-first-run-done-label");
  });

  it("marks all three steps done once a contract exists", () => {
    const html = renderChecklist({ hasProposal: true, hasContract: true });

    expect(html).toContain("3 of 3 completed");
    expect(html.match(/sh-first-run-done-label/g)).toHaveLength(3);
  });

  it("keeps first-win copy in exact key parity across en, am, om and ti", () => {
    const keysOf = (value: unknown, prefix = ""): string[] => {
      if (value && typeof value === "object") {
        return Object.entries(value as Record<string, unknown>).flatMap(
          ([key, child]) => keysOf(child, prefix ? `${prefix}.${key}` : key),
        );
      }
      return [prefix];
    };
    const base = keysOf(DASHBOARD_EXTRAS_COPY.en.firstWin).sort();
    for (const lang of ["am", "om", "ti"] as const) {
      const copy = DASHBOARD_EXTRAS_COPY[lang].firstWin;
      expect(keysOf(copy).sort()).toEqual(base);
      expect(copy.heading.trim().length).toBeGreaterThan(0);
      expect(copy.steps.kycTitle.trim().length).toBeGreaterThan(0);
      expect(copy.steps.proposalTitle.trim().length).toBeGreaterThan(0);
      expect(copy.steps.contractTitle.trim().length).toBeGreaterThan(0);
    }
  });

  it("shows the checklist on a freelancer dashboard until a contract is won", () => {
    const noContract = renderDashboard();
    expect(noContract).toContain("Win your first contract on Yekis");
    expect(noContract).not.toContain("Your first protected hire on Yekis");

    const wonContract = renderDashboard({
      contracts: [
        {
          id: "contract-1",
          jobId: "job-1",
          clientId: "usr-client-1",
          freelancerId: "usr-freelancer-1",
          templateVersion: "v1",
          clientAcceptedAt: null,
          freelancerAcceptedAt: null,
          fullyExecuted: false,
          status: "ACTIVE",
          createdAt: "2026-12-01T00:00:00.000Z",
          job: { id: "job-1", title: "Build a site", status: "IN_PROGRESS" },
          milestones: [],
        } as Contract,
      ],
    });
    expect(wonContract).not.toContain("Win your first contract on Yekis");
  });

  it("does not show the freelancer checklist to clients", () => {
    const html = renderDashboard({
      viewerRole: "CLIENT",
      canHire: true,
      canWork: false,
      userId: "usr-client-1",
    });
    expect(html).not.toContain("Win your first contract on Yekis");
  });
});
