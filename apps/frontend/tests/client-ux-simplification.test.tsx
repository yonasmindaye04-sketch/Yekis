import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { LanguageProvider } from "../src/i18n";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { MarketplaceShadcnDashboard } from "../src/components/dashboard/MarketplaceShadcnDashboard";
import { AdvancedDataTable } from "../src/components/dashboard/AdvancedDataTable";
import { CalendarScheduleView } from "../src/components/dashboard/CalendarScheduleView";
import type { Contract, Job, Milestone, TopUpRequest } from "../src/api/client";
import { installMockDom } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
let activeRoot: Root | null = null;

function renderDashboard(props: Partial<React.ComponentProps<typeof MarketplaceShadcnDashboard>>) {
  return renderToStaticMarkup(
    <ThemeProvider>
      <LanguageProvider>
        <GuideProvider>
          <ShadcnLayoutProvider>
            <MarketplaceShadcnDashboard
              userId="usr-client-1"
              kycVerified={false}
              kycStatus="NOT_STARTED"
              proposalsCount={0}
              unreadMessagesCount={0}
              canHire={true}
              canWork={false}
              viewerRole="CLIENT"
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

describe("Client UX simplification Phase 1", () => {
  it("renders zero-state Client Home with checklist first, single Verify identity CTA, and no KPI strip or charts", () => {
    const html = renderDashboard({
      kycVerified: false,
      kycStatus: "NOT_STARTED",
    });

    expect(html).toContain("Your first protected hire on Yekis");
    expect(html).toContain("Verify identity");
    expect(html).toContain("sh-unlock-btn");
    expect(html).toContain("Browse services");
    expect(html.match(/Browse services/g)?.length).toBe(1);
    expect(html).not.toContain('data-tour="dashboard-kpis"');
    expect(html).not.toContain("Recent Escrow");
    expect(html).not.toContain("Insights");
  });

  it("shows KPI strip when client has at least one job even before contracts or milestones exist", () => {
    const job: Job = {
      id: "job-only-1",
      title: "Mobile App QA Audit",
      category: "WEB_APP_DEVELOPMENT",
      description: "Test core onboarding and payment flows on mobile.",
      budgetMinMinor: 250_000,
      budgetMaxMinor: 400_000,
      deadline: "2026-12-20T00:00:00Z",
      status: "OPEN",
      proposalsCount: 0,
      clientId: "usr-client-1",
      createdAt: "2026-11-27T00:00:00Z",
    } as Job;

    const html = renderDashboard({
      kycVerified: true,
      kycStatus: "VERIFIED",
      myJobs: [job],
    });

    expect(html).toContain('data-tour="dashboard-kpis"');
    expect(html).toContain("Wallet balance");
    expect(html).toContain("Held in escrow");
    expect(html).toContain("Your open jobs");
  });

  it("renders zero-state Home with 4-step checklist, capsule mode switcher, no Updated text, and pending top-up banner once", () => {
    const pendingTopUp: TopUpRequest = {
      id: "tu-pending-1",
      method: "TELEBIRR",
      amountMinor: 150_000,
      status: "PENDING",
      createdAt: "2026-11-27T10:00:00Z",
    } as TopUpRequest;

    const html = renderDashboard({
      kycVerified: true,
      kycStatus: "VERIFIED",
      topUps: [pendingTopUp],
      lastUpdatedAt: new Date("2026-12-02T09:16:00Z"),
    });

    expect(html).toContain("Your first protected hire on Yekis");
    expect(html).toContain("1 of 4 completed");
    expect(html).toContain("sh-mode-capsule");
    expect(html).not.toContain("Add funds (before you hire)");
    expect(html).not.toContain(">Updated ");
    expect(html).toContain("sh-pending-banner");
    expect(html).toContain("sh-pending-banner-action");
    expect(html).toContain("sh-press-pop");
    expect(html).toContain("waiting for approval");
    expect(html).not.toContain('data-tour="dashboard-kpis"');
  });

  afterEach(async () => {
    if (activeRoot) {
      await act(async () => {
        activeRoot!.unmount();
      });
      activeRoot = null;
    }
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      // @ts-expect-error restore node global
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = originalDocument;
    }
  });

  it("renders active Client Home with 4 top KPIs above Needs your attention, no wide contract/job lists, and Insights open by default when settled", async () => {
    const job: Job = {
      id: "job-1",
      title: "Build Ethiopian Accounting Portal",
      category: "WEB_APP_DEVELOPMENT",
      description: "Scope description with at least twenty characters here.",
      budgetMinMinor: 500_000,
      budgetMaxMinor: 800_000,
      deadline: "2026-12-15T00:00:00Z",
      status: "OPEN",
      proposalsCount: 3,
      clientId: "usr-client-1",
      createdAt: "2026-11-20T00:00:00Z",
    } as Job;

    const msReview: Milestone = {
      id: "ms-1",
      contractId: "con-1",
      title: "Frontend Prototype",
      amountMinor: 400_000,
      dueDate: "2026-11-30T00:00:00Z",
      escrowState: "SUBMITTED_FOR_REVIEW",
      autoReleaseAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      contract: {
        id: "con-1",
        title: "Build Ethiopian Accounting Portal",
        fullyExecuted: true,
        freelancerName: "Dawit Abebe",
      },
      counterparty: {
        id: "usr-fl-1",
        name: "Dawit Abebe",
        email: "dawit@yekis.et",
        role: "FREELANCER",
      },
    } as unknown as Milestone;

    const contract: Contract = {
      id: "con-1",
      jobId: "job-1",
      clientId: "usr-client-1",
      freelancerId: "usr-fl-1",
      templateVersion: "v2.4",
      clientAcceptedAt: "2026-11-21T00:00:00Z",
      freelancerAcceptedAt: "2026-11-21T00:00:00Z",
      fullyExecuted: true,
      status: "ACTIVE",
      createdAt: "2026-11-21T00:00:00Z",
      job: { id: "job-1", title: "Build Ethiopian Accounting Portal", status: "OPEN" },
      freelancer: {
        id: "usr-fl-1",
        email: "dawit@yekis.et",
        firstName: "Dawit",
        lastName: "Abebe",
        displayName: "Dawit Abebe",
      },
      milestones: [msReview],
    };

    const htmlNoSettled = renderDashboard({
      kycVerified: true,
      kycStatus: "VERIFIED",
      wallet: { balanceMinor: 900_000 },
      myJobs: [job],
      contracts: [contract],
      milestones: [msReview],
      unreadMessagesCount: 2,
    });

    const kpiIdx = htmlNoSettled.indexOf("Wallet balance");
    const escrowIdx = htmlNoSettled.indexOf("Held in escrow");
    const contractsIdx = htmlNoSettled.indexOf("Active contracts");
    const jobsIdx = htmlNoSettled.indexOf("Your open jobs");
    const attIdx = htmlNoSettled.indexOf("Needs your attention");

    expect(kpiIdx).toBeGreaterThan(-1);
    expect(escrowIdx).toBeGreaterThan(kpiIdx);
    expect(contractsIdx).toBeGreaterThan(escrowIdx);
    expect(jobsIdx).toBeGreaterThan(contractsIdx);
    expect(attIdx).toBeGreaterThan(jobsIdx);
    expect(htmlNoSettled).toContain("Auto-releases in");
    expect(htmlNoSettled).toContain("Unread messages");
    expect(htmlNoSettled).not.toContain("Track progress, next steps, and upcoming due dates across your hires.");
    expect(htmlNoSettled).not.toContain("Work in progress");
    expect(htmlNoSettled).not.toContain("Payments by method");
    expect(htmlNoSettled).not.toContain("sh-insights-details");

    const htmlWithApprovedTopUp = renderDashboard({
      kycVerified: true,
      kycStatus: "VERIFIED",
      wallet: { balanceMinor: 900_000 },
      myJobs: [job],
      contracts: [contract],
      milestones: [msReview],
      topUps: [
        {
          id: "tu-ok",
          method: "TELEBIRR",
          amountMinor: 900_000,
          status: "APPROVED",
          createdAt: "2026-11-20T00:00:00Z",
        } as TopUpRequest,
      ],
    });

    expect(htmlWithApprovedTopUp).toContain("sh-insights-details");
    expect(htmlWithApprovedTopUp).toContain("open");
    expect(htmlWithApprovedTopUp).toContain("Insights");
    const insightsPos = htmlWithApprovedTopUp.indexOf("sh-insights-details");
    expect(insightsPos).toBeGreaterThan(htmlWithApprovedTopUp.indexOf("Needs your attention"));

    const onNavigateView = vi.fn();
    const onOpenEscrow = vi.fn();
    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as HTMLElement);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <MarketplaceShadcnDashboard
                  userId="usr-client-1"
                  kycVerified={true}
                  kycStatus="VERIFIED"
                  proposalsCount={3}
                  unreadMessagesCount={0}
                  canHire={true}
                  canWork={false}
                  viewerRole="CLIENT"
                  wallet={{ balanceMinor: 900_000 }}
                  jobs={[]}
                  myJobs={[job]}
                  contracts={[contract]}
                  milestones={[msReview]}
                  topUps={[]}
                  isRefreshing={false}
                  onRefresh={() => {}}
                  onNavigateView={onNavigateView}
                  onOpenEscrow={onOpenEscrow}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });

    const kpiButtons = container.querySelectorAll(".sh-kpi-nav-card");
    expect(kpiButtons).toHaveLength(4);

    await act(async () => {
      kpiButtons[0].click();
      kpiButtons[1].click();
      kpiButtons[2].click();
      kpiButtons[3].click();
    });

    expect(onNavigateView).toHaveBeenCalledWith("wallet");
    expect(onOpenEscrow).toHaveBeenCalledTimes(1);
    expect(onNavigateView).toHaveBeenCalledWith("contracts");
    expect(onNavigateView).toHaveBeenCalledWith("jobs");
  });

  it("renders Freelancer mode with all 4 KPIs and no client checklist", () => {
    const html = renderDashboard({
      viewerRole: "FREELANCER",
      canHire: false,
      canWork: true,
      kycVerified: true,
      kycStatus: "VERIFIED",
    });

    expect(html).toContain("Wallet balance");
    expect(html).toContain("Held in escrow");
    expect(html).toContain("Work in progress");
    expect(html).toContain("Open jobs");
    expect(html).not.toContain("Your first protected hire on Yekis");
  });

  it("renders simplified List and Calendar empty states when zero events/milestones exist", () => {
    const emptyTableHtml = renderToStaticMarkup(
      <ThemeProvider>
        <LanguageProvider>
          <GuideProvider>
            <ShadcnLayoutProvider>
              <AdvancedDataTable
                records={[]}
                viewerRole="CLIENT"
                onNavigateView={() => {}}
              />
            </ShadcnLayoutProvider>
          </GuideProvider>
        </LanguageProvider>
      </ThemeProvider>,
    );

    expect(emptyTableHtml).toContain("No milestones yet");
    expect(emptyTableHtml).toContain("Post a job");
    expect(emptyTableHtml).not.toContain("Export CSV");

    const emptyCalHtml = renderToStaticMarkup(
      <LanguageProvider>
        <GuideProvider>
          <CalendarScheduleView events={[]} />
        </GuideProvider>
      </LanguageProvider>,
    );

    expect(emptyCalHtml).toContain("Today");
    expect(emptyCalHtml).toContain("Add Reminder");
    expect(emptyCalHtml).not.toContain("sh-cal-legend");
    expect(emptyCalHtml).not.toContain("sh-fiscal-bar");
  });
});
