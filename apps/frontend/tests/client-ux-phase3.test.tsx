import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  api,
  type Contract,
  type Job,
  type Milestone,
  type Proposal,
  type TopUpRequest,
  type WalletResponse,
} from "../src/api/client";
import { BrowserWallet } from "../src/BrowserWallet";
import { MarketplaceShadcnDashboard } from "../src/components/dashboard/MarketplaceShadcnDashboard";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { DASHBOARD_EXTRAS_COPY } from "../src/components/dashboard/dashboardExtrasCopy";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { LanguageProvider, translations } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import {
  loadFundReturnContext,
  saveFundReturnContext,
  type FundReturnContext,
} from "../src/utils/fundReturnContext";
import { JobsWorkspace } from "../src/WorkflowWorkspace";
import { WORKFLOW_WORKSPACE_COPY } from "../src/workflowWorkspaceCopy";
import { findByText, installMockDom, type MockElement } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;

let activeRoot: Root | null = null;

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

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function settlePressPop() {
  // The dashboard's attention buttons acknowledge the press for 220ms before
  // opening their modal or navigating. Let that timer finish inside act.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 240));
  });
}

function makeContract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "contract-1",
    jobId: "job-1",
    clientId: "client-1",
    freelancerId: "fl-1",
    status: "ACTIVE",
    clientAcceptedAt: "2026-11-28T08:00:00.000Z",
    freelancerAcceptedAt: "2026-11-28T08:05:00.000Z",
    fullyExecuted: true,
    totalAmountMinor: 500000,
    job: { id: "job-1", title: "Checkout Redesign" },
    freelancer: {
      id: "fl-1",
      email: "selam@example.com",
      displayName: "Selam Tesfaye",
    },
    milestones: [],
    ...overrides,
  } as Contract;
}

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: "ms-1",
    contractId: "contract-1",
    title: "API Integration",
    amountMinor: 500000,
    clientFeeMinor: 0,
    clientTotalChargeMinor: 500000,
    escrowState: "PAYMENT_PENDING",
    dueDate: "2099-12-31T00:00:00.000Z",
    contract: {
      id: "contract-1",
      title: "Checkout Redesign",
      fullyExecuted: true,
      job: { title: "Checkout Redesign" },
    },
    ...overrides,
  } as Milestone;
}

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    title: "Checkout Redesign",
    category: "WEB_APP_DEVELOPMENT",
    description: "Redesign the client checkout and milestone review experience.",
    budgetMinMinor: 400000,
    budgetMaxMinor: 600000,
    deadline: "2099-12-31T00:00:00.000Z",
    status: "OPEN",
    proposalsCount: 2,
    clientId: "client-1",
    createdAt: "2026-11-28T08:00:00.000Z",
    ...overrides,
  } as Job;
}

function makeProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "prop-1",
    jobId: "job-1",
    freelancerId: "fl-1",
    coverLetter: "I have built multiple escrow checkout experiences in React and TypeScript.",
    quotedAmountMinor: 500000,
    estimatedDays: 7,
    status: "SUBMITTED",
    createdAt: "2026-11-28T09:00:00.000Z",
    freelancer: {
      id: "fl-1",
      email: "selam@example.com",
      displayName: "Selam Tesfaye",
      firstName: "Selam",
      lastName: "Tesfaye",
      profileCompleteness: 95,
      ratingAverage: 4.9,
      ratingCount: 6,
      totalJobsCompleted: 5,
      kyc: { status: "VERIFIED", tier: "TIER_1" },
    },
    ...overrides,
  } as Proposal;
}

async function mountWithProviders(node: React.ReactNode): Promise<{ container: MockElement }> {
  const { container } = installMockDom();
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(
      <ThemeProvider>
        <LanguageProvider>
          <GuideProvider>
            <ShadcnLayoutProvider>{node}</ShadcnLayoutProvider>
          </GuideProvider>
        </LanguageProvider>
      </ThemeProvider>,
    );
  });
  return { container };
}

function renderDashboardHtml(params: {
  walletBalanceMinor: number;
  topUps: TopUpRequest[];
  milestones: Milestone[];
}) {
  const wallet: WalletResponse = {
    id: "wallet-1",
    balanceMinor: params.walletBalanceMinor,
    escrowHeldMinor: 0,
    currency: "ETB",
  };
  const contract = makeContract({ milestones: params.milestones });
  return renderToStaticMarkup(
    <ThemeProvider>
      <LanguageProvider>
        <GuideProvider>
          <ShadcnLayoutProvider>
            <MarketplaceShadcnDashboard
              userId="client-1"
              userEmail="client@example.com"
              viewerRole="CLIENT"
              canWork={false}
              kycStatus="VERIFIED"
              wallet={wallet}
              jobs={[]}
              myJobs={[]}
              contracts={[contract]}
              milestones={params.milestones}
              topUps={params.topUps}
              unreadMessagesCount={0}
              onNavigateView={() => {}}
            />
          </ShadcnLayoutProvider>
        </GuideProvider>
      </LanguageProvider>
    </ThemeProvider>,
  );
}

describe("Phase 3A: Proposal Accept confirmation behavior (mocked API)", () => {
  it("clicking Accept opens the confirmation dialog with consequences and calls decideProposal only after confirming", async () => {
    const job = makeJob();
    const proposal1 = makeProposal({ id: "prop-1" });
    const proposal2 = makeProposal({
      id: "prop-2",
      freelancerId: "fl-2",
      freelancer: {
        id: "fl-2",
        email: "dawit@example.com",
        displayName: "Dawit Abebe",
        firstName: "Dawit",
        lastName: "Abebe",
        profileCompleteness: 80,
        ratingAverage: null,
        ratingCount: 0,
        totalJobsCompleted: 0,
        kyc: { status: "PENDING", tier: "TIER_1" },
      },
    });

    vi.spyOn(api, "getMyJobs").mockResolvedValue([job]);
    vi.spyOn(api, "getJobProposals").mockResolvedValue([proposal1, proposal2]);
    const decideSpy = vi.spyOn(api, "decideProposal").mockResolvedValue({
      proposal: { ...proposal1, status: "ACCEPTED" },
      contract: makeContract(),
    });
    const onChanged = vi.fn().mockResolvedValue(undefined);

    const { container } = await mountWithProviders(
      <JobsWorkspace
        role="CLIENT"
        openJobs={[job]}
        section="proposals"
        onChanged={onChanged}
      />,
    );
    await flushAsync();

    // Proposals rendered; API must not have been called yet
    expect(container.textContent).toContain("Selam Tesfaye");
    expect(decideSpy).not.toHaveBeenCalled();

    // Click the first "Accept" button
    const acceptBtn = findByText(container, "button", WORKFLOW_WORKSPACE_COPY.en.jobs.acceptBtn);
    expect(acceptBtn).toBeDefined();

    await act(async () => {
      acceptBtn!.click();
    });

    // Confirmation dialog opens immediately, stating consequences; decideProposal STILL not called
    const jf = translations.en.workspace.jobsFlow;
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(dialog!.open).toBe(true);
    expect(dialog!.textContent).toContain(jf.acceptConfirmTitle);
    expect(dialog!.textContent).toContain("Selam Tesfaye");
    expect(dialog!.textContent).toContain(jf.acceptConfirmDescSuffix);
    // Verify 3-line structure across all 4 locales
    for (const loc of ["en", "am", "om", "ti"] as const) {
      const lines = translations[loc].workspace.jobsFlow.acceptConfirmDescSuffix.split("\n");
      expect(lines).toHaveLength(3);
      expect(lines.every((l) => l.trim().length > 0)).toBe(true);
    }
    expect(decideSpy).not.toHaveBeenCalled();

    // Confirm hire inside dialog -> decideProposal is now invoked with ("prop-1", "ACCEPTED")
    const confirmBtn = findByText(dialog!, "button", jf.acceptConfirmBtn);
    expect(confirmBtn).toBeDefined();

    await act(async () => {
      confirmBtn!.click();
    });
    await flushAsync();

    expect(decideSpy).toHaveBeenCalledTimes(1);
    expect(decideSpy).toHaveBeenCalledWith("prop-1", "ACCEPTED");
  });
});

describe("Phase 3B: Mocked 422 INSUFFICIENT_BALANCE shows stale-balance message and top-up action", () => {
  it("shows staleBalanceDesc and switches CTA to topUpReturnBtn, then navigates to wallet with return context", async () => {
    const milestone = makeMilestone({ escrowState: "PAYMENT_PENDING", clientTotalChargeMinor: 500000 });
    const contract = makeContract({ milestones: [milestone] });
    const approvedTopUp: TopUpRequest = {
      id: "tu-1",
      provider: "TELEBIRR",
      amountMinor: 500000,
      status: "APPROVED",
      createdAt: "2026-11-29T06:00:00.000Z",
    } as TopUpRequest;

    // Mock API rejection with HTTP 422 INSUFFICIENT_BALANCE
    const apiErr = Object.assign(new Error("Insufficient wallet balance"), {
      status: 422,
      code: "INSUFFICIENT_BALANCE",
    });
    const fundApiSpy = vi.spyOn(api, "fundMilestoneFromWallet").mockRejectedValue(apiErr);
    const onNavigateView = vi.fn();

    const { container } = await mountWithProviders(
      <MarketplaceShadcnDashboard
        userId="client-1"
        userEmail="client@example.com"
        viewerRole="CLIENT"
        canWork={false}
        kycStatus="VERIFIED"
        wallet={{ balanceMinor: 500000 }}
        jobs={[]}
        myJobs={[]}
        contracts={[contract]}
        milestones={[milestone]}
        topUps={[approvedTopUp]}
        unreadMessagesCount={0}
        onNavigateView={onNavigateView}
        onFundMilestone={async (milestoneId) => {
          await api.fundMilestoneFromWallet(milestoneId);
        }}
      />,
    );
    await flushAsync();

    // Click "Fund milestone" from Needs your attention
    const fundBtn = findByText(container, "button", DASHBOARD_EXTRAS_COPY.en.attentionFundAction);
    expect(fundBtn).toBeDefined();

    await act(async () => {
      fundBtn!.click();
    });
    await settlePressPop();

    const ff = translations.en.workspace.fundingFlow;
    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(dialog!.open).toBe(true);

    // Click "Confirm & Fund Escrow" -> mocked 422 INSUFFICIENT_BALANCE rejects
    const confirmFundBtn = findByText(dialog!, "button", ff.confirmFundBtn);
    expect(confirmFundBtn).toBeDefined();

    await act(async () => {
      confirmFundBtn!.click();
    });
    await flushAsync();

    expect(fundApiSpy).toHaveBeenCalledWith("ms-1");

    // Modal stays open displaying stale-balance message and Top up wallet & return action
    const updatedDialog = container.querySelector("dialog");
    expect(updatedDialog).not.toBeNull();
    expect(updatedDialog!.open).toBe(true);
    expect(updatedDialog!.textContent).toContain(ff.staleBalanceDesc);

    const topUpActionBtn = findByText(updatedDialog!, "button", ff.topUpReturnBtn);
    expect(topUpActionBtn).toBeDefined();

    // Clicking the top-up action persists return context and navigates to wallet
    await act(async () => {
      topUpActionBtn!.click();
    });

    expect(onNavigateView).toHaveBeenCalledWith("wallet");
    expect(loadFundReturnContext()).toMatchObject({
      returnView: "home",
      milestoneId: "ms-1",
      milestoneTitle: "API Integration",
      requiredMinor: 500000,
    });
  });
});

describe("Phase 3B: Return banner after a credited top-up (mocked API)", () => {
  it("transitions return banner to wallet-ready state once checkout top-up status reports credited", async () => {
    vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [], total: 0 });
    vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
      telebirrInstantLive: true,
      defaultMethod: "INSTANT",
      instantProviders: [{ provider: "TELEBIRR", enabled: true, live: true }],
      manualProviders: [],
    });
    vi.spyOn(api, "initiateCheckoutTopUp").mockResolvedValue({
      topUpId: "tu-chk-1",
      redirectUrl: null,
      providerTransactionId: "tb-order-1",
    });
    const statusSpy = vi.spyOn(api, "getTopUpStatus").mockResolvedValue({
      id: "tu-chk-1",
      amountMinor: 300000,
      provider: "TELEBIRR",
      status: "APPROVED",
      credited: true,
      providerTransactionId: "tb-order-1",
      createdAt: "2026-11-29T07:00:00.000Z",
    });

    const onReturnToFunding = vi.fn();

    function WalletHarness() {
      const [wallet, setWallet] = useState<WalletResponse>({ balanceMinor: 200000 });
      const [topUps, setTopUps] = useState<TopUpRequest[]>([]);
      return (
        <BrowserWallet
          wallet={wallet}
          topUps={topUps}
          role="CLIENT"
          onChanged={async () => {
            if (statusSpy.mock.calls.length > 0) {
              setWallet({ balanceMinor: 500000 });
              setTopUps([
                {
                  id: "tu-chk-1",
                  provider: "TELEBIRR",
                  amountMinor: 300000,
                  status: "APPROVED",
                  createdAt: "2026-11-29T07:00:00.000Z",
                } as TopUpRequest,
              ]);
            }
          }}
          onReturnToFunding={(ctx: FundReturnContext) => onReturnToFunding(ctx)}
        />
      );
    }

    const { container } = await mountWithProviders(<WalletHarness />);

    // Save shortfall return context inside the same mock sessionStorage
    saveFundReturnContext({
      returnView: "contracts",
      contractsTab: "payments",
      contractId: "contract-1",
      milestoneId: "ms-1",
      milestoneTitle: "API Integration",
      requiredMinor: 500000,
      shortfallMinor: 300000,
    });

    // Re-trigger mount effect cleanly by mounting WalletHarness after saving context
    await act(async () => {
      activeRoot!.unmount();
      activeRoot = createRoot(container as unknown as Element);
      activeRoot.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <WalletHarness />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    const ff = translations.en.workspace.fundingFlow;

    // Before top-up is credited: shortfall return banner shows "Top up to fund" and "Back to milestone"
    expect(container.textContent).toContain(`${ff.topUpToFundPrefix} "API Integration"`);
    expect(container.textContent).toContain(ff.backToMilestoneBtn);

    // Start Telebirr checkout session for pre-filled ETB 3,000 shortfall
    const payBtn = findByText(container, "button", "Pay with Telebirr");
    expect(payBtn).toBeDefined();
    await act(async () => {
      payBtn!.click();
    });
    await flushAsync();

    // Check status -> mocked backend reports APPROVED + credited: true -> wallet updates to ETB 5,000
    const checkStatusBtn = findByText(container, "button", "Check Status");
    expect(checkStatusBtn).toBeDefined();
    await act(async () => {
      checkStatusBtn!.click();
    });
    await flushAsync();

    expect(statusSpy).toHaveBeenCalledWith("tu-chk-1");

    // Return banner updates to ready state with primary Return & fund CTA
    expect(container.textContent).toContain(`${ff.walletReadyPrefix} "API Integration"`);
    const returnFundBtn = findByText(container, "button", ff.returnFundBtn);
    expect(returnFundBtn).toBeDefined();

    await act(async () => {
      returnFundBtn!.click();
    });
    expect(onReturnToFunding).toHaveBeenCalledWith(
      expect.objectContaining({
        returnView: "contracts",
        milestoneId: "ms-1",
        requiredMinor: 500000,
      }),
    );
  });

  it("persists return context within 2-hour TTL and expires past TTL", () => {
    installMockDom();
    const originalDateNow = Date.now;
    const baseTime = 1_700_000_000_000;
    Date.now = () => baseTime;

    saveFundReturnContext({
      returnView: "contracts",
      contractsTab: "payments",
      contractId: "contract-99",
      milestoneId: "ms-99",
      milestoneTitle: "Late Delivery",
      requiredMinor: 300000,
      shortfallMinor: 100000,
    });

    Date.now = () => baseTime + 60 * 60 * 1000;
    expect(loadFundReturnContext()?.milestoneId).toBe("ms-99");

    Date.now = () => baseTime + 2 * 60 * 60 * 1000 + 1;
    expect(loadFundReturnContext()).toBeNull();

    Date.now = originalDateNow;
  });
});

describe("Phase 3B: Approved top-up awaiting funding attention item", () => {
  const readyLabel = DASHBOARD_EXTRAS_COPY.en.attentionApprovedTopUpReason;

  it("appears when an APPROVED top-up makes the wallet balance cover a PAYMENT_PENDING milestone", () => {
    const html = renderDashboardHtml({
      walletBalanceMinor: 500000,
      topUps: [
        {
          id: "tu-1",
          provider: "TELEBIRR",
          amountMinor: 500000,
          status: "APPROVED",
          createdAt: "2026-11-29T06:00:00.000Z",
        } as TopUpRequest,
      ],
      milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })],
    });
    expect(html).toContain(readyLabel);
  });

  it("does NOT appear when top-ups are only PENDING or when balance is still below required amount", () => {
    const pendingHtml = renderDashboardHtml({
      walletBalanceMinor: 500000,
      topUps: [
        {
          id: "tu-pending",
          provider: "TELEBIRR",
          amountMinor: 500000,
          status: "PENDING",
          createdAt: "2026-11-29T06:00:00.000Z",
        } as TopUpRequest,
      ],
      milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })],
    });
    expect(pendingHtml).not.toContain(readyLabel);

    const shortHtml = renderDashboardHtml({
      walletBalanceMinor: 300000,
      topUps: [
        {
          id: "tu-approved",
          provider: "TELEBIRR",
          amountMinor: 300000,
          status: "APPROVED",
          createdAt: "2026-11-29T06:00:00.000Z",
        } as TopUpRequest,
      ],
      milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })],
    });
    expect(shortHtml).not.toContain(readyLabel);
  });

  it("disappears after transition from PAYMENT_PENDING to ESCROW_HELD on re-render", async () => {
    const approvedTopUp: TopUpRequest = {
      id: "tu-transition",
      provider: "TELEBIRR",
      amountMinor: 500000,
      status: "APPROVED",
      createdAt: "2026-11-29T06:00:00.000Z",
    } as TopUpRequest;

    const { container } = await mountWithProviders(
      <MarketplaceShadcnDashboard
        userId="client-1"
        userEmail="client@example.com"
        viewerRole="CLIENT"
        canWork={false}
        kycStatus="VERIFIED"
        wallet={{ balanceMinor: 500000 }}
        jobs={[]}
        myJobs={[]}
        contracts={[makeContract({ milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })] })]}
        milestones={[makeMilestone({ escrowState: "PAYMENT_PENDING" })]}
        topUps={[approvedTopUp]}
        unreadMessagesCount={0}
        onNavigateView={() => {}}
      />,
    );
    expect(container.textContent).toContain(readyLabel);

    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <MarketplaceShadcnDashboard
                  userId="client-1"
                  userEmail="client@example.com"
                  viewerRole="CLIENT"
                  canWork={false}
                  kycStatus="VERIFIED"
                  wallet={{ balanceMinor: 500000 }}
                  jobs={[]}
                  myJobs={[]}
                  contracts={[makeContract({ milestones: [makeMilestone({ escrowState: "ESCROW_HELD" })] })]}
                  milestones={[makeMilestone({ escrowState: "ESCROW_HELD" })]}
                  topUps={[approvedTopUp]}
                  unreadMessagesCount={0}
                  onNavigateView={() => {}}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    expect(container.textContent).not.toContain(readyLabel);
  });
});
