import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { EscrowWorkspace, MilestoneLedgerPanel } from "../src/WorkflowWorkspace";
import { WORKFLOW_WORKSPACE_COPY } from "../src/workflowWorkspaceCopy";
import {
  api,
  type Contract,
  type MilestoneLedgerEntry,
} from "../src/api/client";
import { findByText, installMockDom } from "./helpers/domHarness";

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
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const copy = WORKFLOW_WORKSPACE_COPY.en.escrow;

function renderPanel(
  props: Partial<React.ComponentProps<typeof MilestoneLedgerPanel>> = {},
) {
  return renderToStaticMarkup(
    <LanguageProvider>
      <MilestoneLedgerPanel
        entries={[]}
        status="ready"
        escrowStateLabel="Paid & Released"
        copy={copy}
        {...props}
      />
    </LanguageProvider>,
  );
}

const FUND_ENTRY: MilestoneLedgerEntry = {
  journalId: "j-fund",
  kind: "ESCROW_FUND",
  postedAt: "2026-12-01T10:00:00.000Z",
  description: "Milestone escrow funding from wallet",
  escrowAmountMinor: 100_000,
  memberAmountMinor: 100_000,
  platformFeeMinor: 0,
  providerFeeMinor: null,
  withholdingMinor: null,
};

const RELEASE_ENTRY: MilestoneLedgerEntry = {
  journalId: "j-release",
  kind: "MILESTONE_RELEASE",
  postedAt: "2026-12-02T10:00:00.000Z",
  description: "Milestone release to freelancer wallet",
  escrowAmountMinor: 100_000,
  memberAmountMinor: 92_500,
  platformFeeMinor: 7_000,
  providerFeeMinor: 500,
  withholdingMinor: 0,
};

describe("milestone ledger transparency panel", () => {
  it("renders the member's exact amounts with kind, description and escrow state", () => {
    const html = renderPanel({ entries: [FUND_ENTRY, RELEASE_ENTRY] });

    expect(html).toContain("Escrow ledger");
    expect(html).toContain("Escrow state");
    expect(html).toContain("Paid &amp; Released");
    expect(html).toContain("Only your own amounts for this milestone are shown.");

    expect(html).toContain("Escrow funded");
    expect(html).toContain("Milestone escrow funding from wallet");
    expect(html).toContain("Charged to you");
    expect(html).toContain("Escrow amount");

    expect(html).toContain("Milestone released");
    expect(html).toContain("Milestone release to freelancer wallet");
    expect(html).toContain("Net to your wallet");
    expect(html).toContain("Platform fee");
    expect(html).toContain("Payment provider fee");
    expect(html).toContain("Withholding tax");

    // Exact amounts, formatted from minor units.
    expect(html).toContain("ETB 1,000");
    expect(html).toContain("ETB 925");
    expect(html).toContain("ETB 70");
    expect(html).toContain("ETB 5");
  });

  it("renders exact minor-unit amounts including cents", () => {
    const html = renderPanel({
      entries: [
        {
          ...RELEASE_ENTRY,
          memberAmountMinor: 92_555,
          platformFeeMinor: 7_000,
          providerFeeMinor: 445,
        },
      ],
    });
    expect(html).toContain("ETB 925.55");
    expect(html).toContain("ETB 4.45");
  });

  it("omits fields that do not apply to the viewer instead of showing zeros", () => {
    const clientRelease: MilestoneLedgerEntry = {
      ...RELEASE_ENTRY,
      memberAmountMinor: null,
      platformFeeMinor: null,
      providerFeeMinor: null,
      withholdingMinor: null,
    };
    const html = renderPanel({ entries: [clientRelease] });
    expect(html).toContain("Milestone released");
    expect(html).toContain("Escrow amount");
    expect(html).toContain("ETB 1,000");
    expect(html).not.toContain("Net to your wallet");
    expect(html).not.toContain("Platform fee");
    expect(html).not.toContain("Payment provider fee");
    expect(html).not.toContain("Withholding tax");
  });

  it("shows honest loading and error states", () => {
    expect(renderPanel({ status: "loading", entries: [] })).toContain(
      "Loading ledger entries...",
    );
    const errorHtml = renderPanel({ status: "error", entries: [] });
    expect(errorHtml).toContain("Ledger entries could not be loaded");
    expect(errorHtml).not.toContain("No ledger entries posted yet");
  });

  it("keeps escrow ledger copy in exact key parity across en, am, om and ti", () => {
    const keysOf = (value: unknown, prefix = ""): string[] => {
      if (value && typeof value === "object") {
        return Object.entries(value as Record<string, unknown>).flatMap(
          ([key, child]) =>
            keysOf(child, prefix ? `${prefix}.${key}` : key),
        );
      }
      return [prefix];
    };
    const base = keysOf(WORKFLOW_WORKSPACE_COPY.en.escrow).sort();
    for (const lang of ["am", "om", "ti"] as const) {
      expect(keysOf(WORKFLOW_WORKSPACE_COPY[lang].escrow).sort()).toEqual(base);
      const ledgerCopy = WORKFLOW_WORKSPACE_COPY[lang].escrow;
      expect(ledgerCopy.ledgerTitle.trim().length).toBeGreaterThan(0);
      expect(ledgerCopy.ledgerNote.trim().length).toBeGreaterThan(0);
      expect(ledgerCopy.ledgerKinds.ESCROW_FUND.trim().length).toBeGreaterThan(0);
      expect(ledgerCopy.ledgerKinds.MILESTONE_RELEASE.trim().length).toBeGreaterThan(0);
      expect(ledgerCopy.ledgerKinds.DISPUTE_REFUND.trim().length).toBeGreaterThan(0);
    }
  });

  it("joins the API ledger to its milestone row and exposes an accessible toggle", async () => {
    const milestone = {
      id: "ms-ledger-1",
      contractId: "contract-ledger-1",
      title: "API integration",
      amountMinor: 100_000,
      escrowState: "ESCROW_HELD",
      dueDate: "2099-12-31T00:00:00.000Z",
      submittedAt: null,
      autoReleaseAt: null,
      releasedAt: null,
    };
    const contract = {
      id: "contract-ledger-1",
      jobId: "job-ledger-1",
      clientId: "client-ledger-1",
      freelancerId: "freelancer-ledger-1",
      status: "ACTIVE",
      clientAcceptedAt: "2026-12-01T08:00:00.000Z",
      freelancerAcceptedAt: "2026-12-01T08:05:00.000Z",
      fullyExecuted: true,
      job: { id: "job-ledger-1", title: "Escrow checkout" },
      milestones: [milestone],
    } as Contract;

    vi.spyOn(api, "getContracts").mockResolvedValue([contract]);
    vi.spyOn(api, "getMilestones").mockResolvedValue([
      { ...milestone, ledgerEntries: [FUND_ENTRY] },
    ]);

    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <EscrowWorkspace
                userId="client-ledger-1"
                onChanged={async () => {}}
              />
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    expect(api.getContracts).toHaveBeenCalledTimes(1);
    expect(api.getMilestones).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("API integration");
    expect(container.textContent).not.toContain(FUND_ENTRY.description);

    const toggle = findByText(container, "button", copy.ledgerToggleBtn);
    expect(toggle).toBeDefined();
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    expect(toggle!.getAttribute("aria-controls")).toBe(
      "milestone-ledger-ms-ledger-1",
    );

    await act(async () => {
      toggle!.click();
    });
    expect(toggle!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain(copy.ledgerTitle);
    expect(container.textContent).toContain(FUND_ENTRY.description);
    expect(container.textContent).toContain("ETB 1,000");

    const hide = findByText(container, "button", copy.ledgerHideBtn);
    await act(async () => {
      hide!.click();
    });
    expect(container.textContent).not.toContain(FUND_ENTRY.description);
  });
});
