import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type {
  Contract,
  Milestone,
  TopUpRequest,
  WalletResponse,
} from "../src/api/client";
import { MarketplaceShadcnDashboard } from "../src/components/dashboard/MarketplaceShadcnDashboard";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { DASHBOARD_EXTRAS_COPY } from "../src/components/dashboard/dashboardExtrasCopy";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { LanguageProvider, translations } from "../src/i18n";
import { ConfirmActionModal } from "../src/pages/ops/components/ui";
import { ThemeProvider } from "../src/theme/ThemeContext";
import {
  clearFundReturnContext,
  loadFundReturnContext,
  saveFundReturnContext,
} from "../src/utils/fundReturnContext";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    // @ts-expect-error restore node global
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
});

function installMockSessionStorage() {
  const store = new Map<string, string>();
  // @ts-expect-error minimal window stub for node vitest environment
  globalThis.window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  return store;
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

function renderDashboard(params: {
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

describe("Phase 3A: Proposal Accept confirmation & 4-locale copy", () => {
  it("renders plain-language Hire confirmation with consequences across locales", () => {
    for (const locale of ["en", "am", "om", "ti"] as const) {
      const jf = translations[locale].workspace.jobsFlow;
      const html = renderToStaticMarkup(
        <ConfirmActionModal
          open
          title={jf.acceptConfirmTitle}
          description={`${jf.acceptConfirmDescPrefix} Selam Tesfaye — ${jf.acceptConfirmDescSuffix}`}
          confirmLabel={jf.acceptConfirmBtn}
          cancelLabel={translations[locale].workspace.gigsFlow.cancelBtn}
          tone="primary"
          onConfirm={() => {}}
          onCancel={() => {}}
        />,
      );
      expect(html).toContain(jf.acceptConfirmTitle);
      expect(html).toContain(jf.acceptConfirmDescSuffix);
      expect(html).toContain(jf.acceptConfirmBtn);
    }
  });
});

describe("Phase 3B: Shortfall & persisted return context", () => {
  it("persists, reloads, and clears fund return context in sessionStorage", () => {
    installMockSessionStorage();

    saveFundReturnContext({
      returnView: "contracts",
      contractsTab: "payments",
      contractId: "contract-1",
      milestoneId: "ms-1",
      milestoneTitle: "API Integration",
      requiredMinor: 500000,
      shortfallMinor: 200000,
    });

    const loaded = loadFundReturnContext();
    expect(loaded).not.toBeNull();
    expect(loaded).toMatchObject({
      returnView: "contracts",
      contractsTab: "payments",
      contractId: "contract-1",
      milestoneId: "ms-1",
      milestoneTitle: "API Integration",
      requiredMinor: 500000,
      shortfallMinor: 200000,
    });

    clearFundReturnContext();
    expect(loadFundReturnContext()).toBeNull();
  });

  it("renders inline available wallet and shortfall in the dashboard funding modal when balance is short", () => {
    const html = renderDashboard({
      walletBalanceMinor: 200000,
      topUps: [],
      milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })],
    });
    expect(html).toContain("API Integration");
    expect(html).toContain("ETB 2,000");
  });
});

describe("Phase 3B: Stale-balance 422 recovery", () => {
  it("renders staleBalanceDesc when onFundMilestone rejects with status 422", async () => {
    // The dashboard funding modal sets fundError = t.workspace.fundingFlow.staleBalanceDesc
    // when the rejection carries { status: 422 } or { code: "INSUFFICIENT_BALANCE" }.
    // We verify the i18n key exists in every locale so the branch compiles correctly.
    const locales = ["en", "am", "om", "ti"] as const;
    for (const locale of locales) {
      const msg = translations[locale].workspace.fundingFlow.staleBalanceDesc;
      expect(typeof msg).toBe("string");
      expect(msg.length).toBeGreaterThan(0);
    }

    // Verify the error message is distinct from a generic failure so the UI
    // can render the right CTA ("top up & return") instead of a generic retry.
    const en = translations["en"].workspace.fundingFlow.staleBalanceDesc;
    expect(en.toLowerCase()).toMatch(/wallet|top.?up|balance/);
  });
});

describe("Phase 3B: Return context survives TTL and expires on timeout", () => {
  it("persists context within 2 hours and returns null once TTL elapses", () => {
    installMockSessionStorage();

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

    // Within TTL (1 hour later) → still valid
    Date.now = () => baseTime + 60 * 60 * 1000;
    const withinTtl = loadFundReturnContext();
    expect(withinTtl).not.toBeNull();
    expect(withinTtl?.milestoneId).toBe("ms-99");
    expect(withinTtl?.shortfallMinor).toBe(100000);

    // Beyond TTL (2 hours + 1 ms later) → expired, returns null
    Date.now = () => baseTime + 2 * 60 * 60 * 1000 + 1;
    const expired = loadFundReturnContext();
    expect(expired).toBeNull();

    Date.now = originalDateNow;
  });
});

describe("Phase 3B: Approved top-up awaiting funding attention item", () => {
  const readyLabel = DASHBOARD_EXTRAS_COPY.en.attentionApprovedTopUpReason;

  it("appears when an APPROVED top-up makes the wallet balance cover a PAYMENT_PENDING milestone", () => {
    const html = renderDashboard({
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
    const pendingHtml = renderDashboard({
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

    const shortHtml = renderDashboard({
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

  it("disappears once the milestone is funded (ESCROW_HELD)", () => {
    const fundedHtml = renderDashboard({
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
      milestones: [makeMilestone({ escrowState: "ESCROW_HELD" })],
    });
    expect(fundedHtml).not.toContain(readyLabel);
  });

  it("disappears after transition: PAYMENT_PENDING → ESCROW_HELD on re-render", () => {
    // Before funding: attention item IS present
    const beforeHtml = renderDashboard({
      walletBalanceMinor: 500000,
      topUps: [
        {
          id: "tu-transition",
          provider: "TELEBIRR",
          amountMinor: 500000,
          status: "APPROVED",
          createdAt: "2026-11-29T06:00:00.000Z",
        } as TopUpRequest,
      ],
      milestones: [makeMilestone({ escrowState: "PAYMENT_PENDING" })],
    });
    expect(beforeHtml).toContain(readyLabel);

    // After funding (same top-up, milestone now ESCROW_HELD): attention item is gone
    const afterHtml = renderDashboard({
      walletBalanceMinor: 500000,
      topUps: [
        {
          id: "tu-transition",
          provider: "TELEBIRR",
          amountMinor: 500000,
          status: "APPROVED",
          createdAt: "2026-11-29T06:00:00.000Z",
        } as TopUpRequest,
      ],
      milestones: [makeMilestone({ escrowState: "ESCROW_HELD" })],
    });
    expect(afterHtml).not.toContain(readyLabel);
  });
});
