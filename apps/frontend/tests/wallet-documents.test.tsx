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

    expect(html).toContain("Transaction statement");
    expect(html).toContain("move-123");
    expect(html).toContain("FT-123");
    expect(html).toContain("ETB 1,250.00");
    expect(html).toContain("not a tax invoice or payment-provider receipt");
    expect(html).not.toContain("TIN");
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
});
