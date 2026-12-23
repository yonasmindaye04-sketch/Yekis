import fs from "node:fs";
import path from "node:path";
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
 * Restored layout: three account cards in one row (each naming the rail, its
 * details and its number), a compact "Selected: …" strip with Copy account,
 * then the amount and transaction reference side by side, the receipt uploader
 * and the reference hint below it.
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
  it("shows all three accounts and the selected-account strip", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    expect(container.textContent).toContain(
      "Send money to the platform account below, then upload the receipt for staff verification:",
    );

    const cards = container.querySelectorAll(".payment-account");
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain("Telebirr");
    expect(cards[0].textContent).toContain("Yekis top-up account");
    expect(cards[0].textContent).toContain("0910 011 818");
    expect(cards[1].textContent).toContain("CBE Bank");
    expect(cards[1].textContent).toContain("Commercial Bank of Ethiopia");
    expect(cards[1].textContent).toContain("1000300802428");
    expect(cards[2].textContent).toContain("Safaricom M-Pesa");
    expect(cards[2].textContent).toContain("Till 882199 / Phone");
    expect(cards[2].textContent).toContain("0716 356 515");
    // The default selection and its aria state agree; the chosen card carries
    // the selected class the stylesheet colours.
    expect(cards.map((card) => card.className)).toEqual([
      "payment-account",
      "payment-account selected",
      "payment-account",
    ]);
    expect(cards.map((card) => card.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
    ]);

    // The compact "Selected:" strip repeats the active destination and carries
    // the Copy account action.
    expect(container.textContent).toContain("Selected: CBE Bank (1000300802428)");
    const copyButton = findByText(container, "button", "Copy account");
    expect(copyButton).toBeDefined();
    expect(copyButton!.className).toBe("bw-copy-account");
    const css = fs.readFileSync(path.resolve(__dirname, "../src/index.css"), "utf8");
    const copyRule = css.match(/\.bw-copy-account\s*\{[^}]*\}/)?.[0] ?? "";
    expect(copyRule).toContain("background: var(--color-primary-light)");
    expect(copyRule).toContain("color: var(--color-primary)");
    // The newer selected-account card is gone.
    expect(container.querySelectorAll(".bw-account-card")).toHaveLength(0);
  });

  it("lays the amount and reference inputs side by side in the top-up fields grid", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    expect(container.querySelectorAll(".browser-topup-fields")).toHaveLength(1);
    const inputs = container.querySelectorAll("input");
    expect(inputs.length).toBe(4);
    const labels = container.querySelectorAll("label").map((l) => l.textContent.trim());
    expect(labels).toEqual(["Amount sent (ETB)", "Transaction/reference number"]);
    expect(container.textContent).toContain("Receipt image or document (PDF/Photo)");
    expect(inputs[0].getAttribute("placeholder")).toBe("e.g. 5000");
    expect(inputs[1].getAttribute("placeholder")).toBe("e.g. FT26081... or CBE receipt ref");
    expect(container.textContent).toContain(
      "Use the reference printed on your receipt. A transfer can be credited only once, so a reference already awaiting review cannot be submitted again.",
    );
    expect(findByText(container, "button", "Submit for staff approval")).toBeDefined();
  });

  it("switches the selected strip and its account details to the chosen rail", async () => {
    installTopUpApis();
    const container = await renderManualTopUp();

    const telebirr = findByText(container, "button", "Telebirr");
    expect(telebirr).toBeDefined();
    await act(async () => telebirr!.click());

    expect(container.textContent).toContain("Selected: Telebirr (0910 011 818)");
    const cards = container.querySelectorAll(".payment-account");
    expect(cards[0].className).toBe("payment-account selected");
    expect(cards[1].className).toBe("payment-account");
  });
});
