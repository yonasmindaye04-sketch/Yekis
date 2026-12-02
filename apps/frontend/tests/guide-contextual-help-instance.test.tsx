import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ContextualHelpTrigger } from "../src/components/guide/ContextualHelpTrigger";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { installMockDom, type MockElement } from "./helpers/domHarness";

/**
 * One help item can be anchored by several triggers on the same page — the
 * wallet "Withdraw earnings" and "Top up your wallet" headings both point at
 * `wallet-financial-actions`. Opening one must render exactly one popover,
 * otherwise the help card appears doubled and stacked over the page.
 */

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
  if (originalWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    delete (globalThis as Record<string, unknown>).document;
  } else {
    (globalThis as Record<string, unknown>).document = originalDocument;
  }
});

async function mountDuplicateTriggers(): Promise<MockElement> {
  const { container } = installMockDom();
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(
      <GuideProvider
        userId={null}
        activeModule="wallet"
        role="FREELANCER"
        onNavigateModule={() => {}}
      >
        <ContextualHelpTrigger helpId="wallet-financial-actions" />
        <ContextualHelpTrigger helpId="wallet-financial-actions" />
      </GuideProvider>,
    );
  });
  return container;
}

function popovers(container: MockElement): MockElement[] {
  return container.querySelectorAll(".yk-help-popover");
}

describe("Contextual help popovers", () => {
  it("opens only the trigger that was clicked when a help item has two anchors", async () => {
    const container = await mountDuplicateTriggers();
    const triggers = container.querySelectorAll("button");
    expect(triggers).toHaveLength(2);
    expect(popovers(container)).toHaveLength(0);

    await act(async () => {
      triggers[0].click();
    });
    expect(popovers(container)).toHaveLength(1);
    expect(triggers[0].getAttribute("aria-expanded")).toBe("true");
    expect(triggers[1].getAttribute("aria-expanded")).toBe("false");

    // Moving to the sibling anchor must move the popover, not add a second.
    await act(async () => {
      triggers[1].click();
    });
    expect(popovers(container)).toHaveLength(1);
    expect(triggers[0].getAttribute("aria-expanded")).toBe("false");
    expect(triggers[1].getAttribute("aria-expanded")).toBe("true");

    await act(async () => {
      triggers[1].click();
    });
    expect(popovers(container)).toHaveLength(0);
  });
});
