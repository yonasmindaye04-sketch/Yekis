import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client";
import { BrowserWallet } from "../src/BrowserWallet";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { LanguageProvider } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { findByText, installMockDom } from "./helpers/domHarness";

/**
 * The manual top-up tab, guarded as a shape rather than as a screenshot.
 *
 * It follows the "Add money" pattern: three payment-method cards, one selected
 * account card with the number and a Copy action, then the amount sent and the
 * transaction reference as the two inputs that lead the form. The old layout
 * stacked all three account cards, repeated the selection in a "Selected:"
 * strip and rendered the two inputs 50/50 in a grid below two full card
 * blocks, which is what made them easy to miss.
 */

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
    delete (globalThis as Record<string, unknown>).window;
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

interface MockElementLike {
  className: string;
  textContent: string;
  value: string;
  click(): void;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): MockElementLike[];
}

function installTopUpApis() {
  vi.spyOn(api, "getTransactionMovements").mockResolvedValue({ movements: [], total: 0 });
  // Manual Transfer is the tab under test; instant checkout is not live here.
  vi.spyOn(api, "getTopUpMethods").mockResolvedValue({
    telebirrInstantLive: false,
    defaultMethod: "MANUAL",
    instantProviders: [],
    manualProviders: [],
  });
}

async function renderManualTopUp() {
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
  return container as unknown as MockElementLike;
}

describe("Add funds (manual transfer) layout", () => {
  it("leads with a payment-method choice and one selected account card", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    const railCards = container.querySelectorAll(".bw-rail-card");
    expect(railCards.map((card) => card.textContent.trim())).toEqual([
      "Telebirr",
      "CBE Bank",
      "Safaricom M-Pesa",
    ]);
    // The selection is stated to assistive tech, not only by the green frame.
    expect(railCards.map((card) => card.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
    ]);

    // One account on screen at a time, not three stacked cards.
    const accountCards = container.querySelectorAll(".bw-account-card");
    expect(accountCards).toHaveLength(1);
    expect(accountCards[0].textContent).toContain("Selected payment account");
    expect(accountCards[0].textContent).toContain("CBE Bank");
    expect(accountCards[0].textContent).toContain("1000300802428");
    // The old "Selected: ..." strip duplicated this card and is gone.
    expect(container.textContent).not.toContain("Selected: ");
  });

  it("shows the amount and the transaction reference as the two leading inputs", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    const inputs = container.querySelectorAll("input");
    // The two leading fields are the amount and the reference; anything after
    // them (the receipt upload, a banner) is not part of this guard.
    const fields = inputs.slice(0, 2);
    expect(inputs.length).toBe(4);
    // Each field names the next one on the on-screen keyboard.
    expect(container.querySelectorAll(".bw-field").length).toBe(2);
    const labels = container.querySelectorAll(".bw-field-label").map((l) => l.textContent.trim());
    expect(labels).toEqual(["Amount sent (ETB)*", "Transaction/reference number*"]);
    expect(labels).toEqual(["Amount sent (ETB)*", "Transaction/reference number*"]);

    // Both are required and point at persistent help text, so a screen reader
    // user hears what to type before touching the field.
    for (const field of fields) {
      expect(field.getAttribute("required")).toBe("");
      expect(field.getAttribute("aria-describedby")).toMatch(/.+/);
    }
    expect(container.textContent).toContain("The exact amount that left your account.");
    expect(container.textContent).toContain("Find it on your receipt or the confirmation SMS.");
  });

  it("switches the account card to the chosen rail", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    const telebirr = findByText(container, "button", "Telebirr");
    expect(telebirr).toBeDefined();
    await act(async () => telebirr!.click());

    const accountCard = container.querySelectorAll(".bw-account-card")[0];
    expect(accountCard.textContent).toContain("Telebirr");
    expect(accountCard.textContent).toContain("0910 011 818");
    const copyButton = container.querySelectorAll(".bw-account-copy")[0];
    // A Copy button whose accessible name does not say which number it copies
    // is unusable in a list of accounts.
    expect(copyButton.getAttribute("aria-label")).toBe(
      "Copy Telebirr account number 0910 011 818",
    );
  });
});
