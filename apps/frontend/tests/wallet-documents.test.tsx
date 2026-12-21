import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type TransactionMovement } from "../src/api/client";
import { BrowserWallet } from "../src/BrowserWallet";
import { FiscalDocumentSheet } from "../src/components/FiscalDocumentModal";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { LanguageProvider } from "../src/i18n";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { findByText, installMockDom } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
let activeRoot: Root | null = null;

afterEach(async () => {
  if (activeRoot) {
    await act(async () => activeRoot!.unmount());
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
    globalThis.document = originalDocument;
  }
});

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("wallet document UI", () => {
  it("renders fee estimates with the configured rate and a clear non-invoice disclaimer", () => {
    const html = renderToStaticMarkup(
      <FiscalDocumentSheet
        data={{
          documentMode: "FEE_ESTIMATE",
          principalEtb: 10000,
          docType: "CLIENT_INVOICE",
          clientFeeRate: 0.1,
        }}
      />,
    );

    expect(html).toContain("ETB 1,000.00");
    expect(html).toContain("ETB 11,000.00");
    expect(html).toContain("Estimate only");
    expect(html).toContain("This is not an invoice, receipt, payout voucher");
    expect(html).toContain("VAT and withholding are not included");
  });

  it("renders a wallet statement from recorded movement facts, not invented fiscal identity", () => {
    const html = renderToStaticMarkup(
      <FiscalDocumentSheet
        data={{
          documentMode: "WALLET_STATEMENT",
          principalEtb: 1250,
          movementId: "move-123",
          movementTitle: "Wallet top-up",
          movementCategory: "TOP UP",
          movementDirection: "IN",
          amountEtb: 1250,
          feeEtb: 0,
          netAmountEtb: 1250,
          currency: "ETB",
          providerReference: "FT-123",
          statusLabel: "COMPLETED",
        }}
      />,
    );

    // The heading names the document the member asked for. It used to say
    // "Transaction statement" while the wallet button that opens it said
    // "Receipt" — the same ambiguity that made "where do I get my invoice?"
    // unanswerable in the app.
    expect(html).toContain("id=\"yk-wallet-statement-title\">Receipt</h2>");
    expect(html).toContain("not a tax invoice");
    expect(html).toContain("move-123");
    expect(html).toContain("FT-123");
    expect(html).toContain("ETB 1,250.00");
    expect(html).toContain("not a tax invoice and not a");    expect(html).not.toContain("TIN");
    expect(html).not.toContain("YKS-INV");
  });

  it("opens only the uploaded receipt URL returned for the signed-in owner", async () => {
    const movement: TransactionMovement = {
      id: "move-topup-1",
      date: "2026-11-29T07:00:00.000Z",
      title: "Wallet top-up",
      description: "Top-up",
      category: "TOP_UP",
      direction: "IN",
      amountMinor: 125000,
      feeMinor: 0,
      netAmountMinor: 125000,
      currency: "ETB",
      status: "COMPLETED",
      paymentRail: "TELEBIRR",
      providerReference: "FT-123",
      receiptTopUpId: "topup-owned",
    };
    vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [movement], total: 1 });
    vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
      telebirrInstantLive: false,
      defaultMethod: "MANUAL",
      instantProviders: [],
      manualProviders: [],
    });
    const receiptUrlSpy = vi.spyOn(api, "getTopUpReceiptUrl").mockResolvedValue({
      url: "https://receipts.example/signed/owner-only",
    });

    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <BrowserWallet
                  wallet={{ balanceMinor: 125000 }}
                  topUps={[]}
                  role="CLIENT"
                  onChanged={async () => {}}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    const detailsButton = findByText(container, "button", "Details");
    expect(detailsButton).toBeDefined();
    await act(async () => detailsButton!.click());
    const viewReceiptButton = findByText(container, "button", "View uploaded receipt");
    expect(viewReceiptButton).toBeDefined();
    await act(async () => viewReceiptButton!.click());
    await flushAsync();

    expect(receiptUrlSpy).toHaveBeenCalledWith("topup-owned");
    const frame = container.querySelectorAll("iframe")[0];
    expect(frame?.getAttribute("src")).toBe("https://receipts.example/signed/owner-only");
    expect(container.textContent).toContain("Open receipt in a new tab");
  });

  it("shows a receipt for every money movement, numbered the same way the email is", async () => {
    // The user's rule: every money movement must have a receipt they can open
    // and print themselves. A wallet row that only offered "Details" left the
    // emailed receipt with nothing on screen to match it against.
    const movement: TransactionMovement = {
      id: "ledger-entry-42",
      date: "2026-12-16T09:00:00.000Z",
      title: "Milestone Earnings · Logo design",
      description: 'Approved delivery release for "Rebrand"',
      category: "MILESTONE_RELEASE",
      direction: "IN",
      amountMinor: 7500000,
      feeMinor: 562500,
      netAmountMinor: 6937500,
      currency: "ETB",
      status: "COMPLETED",
      paymentRail: "INTERNAL_WALLET",
    };
    vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [movement], total: 1 });
    vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
      telebirrInstantLive: false,
      defaultMethod: "MANUAL",
      instantProviders: [],
      manualProviders: [],
    });
    const receiptSpy = vi.spyOn(api, "getWalletReceipt").mockResolvedValue({
      receiptNumber: "YK-MR-20261216-8F3A9C21",
      movementId: movement.id,
      title: movement.title,
      description: movement.description,
      category: movement.category,
      direction: movement.direction,
      status: movement.status,
      statusLabel: "RELEASED",
      issuedAtIso: movement.date,
      amountMinor: movement.amountMinor,
      feeMinor: movement.feeMinor,
      netAmountMinor: movement.netAmountMinor,
      currency: "ETB",
      paymentRail: "INTERNAL_WALLET",
      providerReference: null,
      contractId: "contract-1",
      contractTitle: "Rebrand",
      milestoneTitle: "Logo design",
      counterpartyName: "Hanna T.",
      counterpartyRole: "CLIENT",
      receiptTopUpId: null,
    });

    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <BrowserWallet
                  wallet={{ balanceMinor: 6937500 }}
                  topUps={[]}
                  role="FREELANCER"
                  onChanged={async () => {}}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    const receiptButton = findByText(container, "button", "Receipt");
    expect(receiptButton).toBeDefined();
    await act(async () => receiptButton!.click());
    await flushAsync();

    expect(receiptSpy).toHaveBeenCalledWith("ledger-entry-42");
    expect(container.textContent).toContain("YK-MR-20261216-8F3A9C21");
    // Printable: the statement sheet is the document the member saves.
    expect(findByText(container, "button", "Print / Save PDF")).toBeDefined();
  });

  it("opens the receipt a link named, without the member having to find it", async () => {
    // The receipt email links to `#/wallet?walletMovementId=…`. Nothing read
    // that parameter, so the letter's "view receipt" landed on the whole list.
    const movement: TransactionMovement = {
      id: "ledger-entry-42",
      date: "2026-12-16T09:00:00.000Z",
      title: "Milestone Earnings · Logo design",
      description: 'Approved delivery release for "Rebrand"',
      category: "MILESTONE_RELEASE",
      direction: "IN",
      amountMinor: 7500000,
      feeMinor: 562500,
      netAmountMinor: 6937500,
      currency: "ETB",
      status: "COMPLETED",
      paymentRail: "INTERNAL_WALLET",
    };
    vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [movement], total: 1 });
    vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
      telebirrInstantLive: false,
      defaultMethod: "MANUAL",
      instantProviders: [],
      manualProviders: [],
    });
    const receiptSpy = vi.spyOn(api, "getWalletReceipt").mockResolvedValue({
      receiptNumber: "YK-MR-20261216-8F3A9C21",
      movementId: movement.id,
      title: movement.title,
      description: movement.description,
      category: movement.category,
      direction: movement.direction,
      status: movement.status,
      statusLabel: "RELEASED",
      issuedAtIso: movement.date,
      amountMinor: movement.amountMinor,
      feeMinor: movement.feeMinor,
      netAmountMinor: movement.netAmountMinor,
      currency: "ETB",
      paymentRail: "INTERNAL_WALLET",
      providerReference: null,
      contractId: "contract-1",
      contractTitle: "Rebrand",
      milestoneTitle: "Logo design",
      counterpartyName: "Hanna T.",
      counterpartyRole: "CLIENT",
      receiptTopUpId: null,
    });

    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <BrowserWallet
                  wallet={{ balanceMinor: 6937500 }}
                  topUps={[]}
                  role="FREELANCER"
                  focusMovementId="ledger-entry-42"
                  onChanged={async () => {}}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    // No button press: the receipt the link named is already open.
    expect(receiptSpy).toHaveBeenCalledWith("ledger-entry-42");
    expect(container.textContent).toContain("YK-MR-20261216-8F3A9C21");
  });

  it("leaves the wallet alone when the link names a movement this account cannot see", async () => {
    // The server refuses another member's movement. The wallet must stay on the
    // list rather than open an empty or fabricated document.
    vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [], total: 0 });
    vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
      telebirrInstantLive: false,
      defaultMethod: "MANUAL",
      instantProviders: [],
      manualProviders: [],
    });
    const receiptSpy = vi.spyOn(api, "getWalletReceipt");

    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <ThemeProvider>
          <LanguageProvider>
            <GuideProvider>
              <ShadcnLayoutProvider>
                <BrowserWallet
                  wallet={{ balanceMinor: 0 }}
                  topUps={[]}
                  role="FREELANCER"
                  focusMovementId="ledger-someone-elses"
                  onChanged={async () => {}}
                />
              </ShadcnLayoutProvider>
            </GuideProvider>
          </LanguageProvider>
        </ThemeProvider>,
      );
    });
    await flushAsync();

    expect(receiptSpy).not.toHaveBeenCalled();
  });
});
