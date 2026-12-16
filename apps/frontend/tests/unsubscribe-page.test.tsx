import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client";
import { UnsubscribePage } from "../src/UnsubscribePage";
import { installMockDom, type MockElement } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
let activeRoot: Root | null = null;

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderUnsubscribe(hash: string): Promise<MockElement> {
  const { container } = installMockDom();
  (
    globalThis.window as unknown as { location: { hash: string } }
  ).location = { hash };
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(<UnsubscribePage />);
  });
  await flushAsync();
  return container;
}

afterEach(async () => {
  if (activeRoot) {
    await act(async () => {
      activeRoot!.unmount();
    });
    activeRoot = null;
  }
  vi.restoreAllMocks();

  if (originalWindow === undefined) {
    // @ts-expect-error restore the node global
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    // @ts-expect-error restore the node global
    delete (globalThis as Record<string, unknown>).document;
  } else {
    (globalThis as Record<string, unknown>).document = originalDocument;
  }
});

describe("public unsubscribe page SMS scope", () => {
  it("posts the SMS-scoped token and explains what is and is not affected", async () => {
    const spy = vi
      .spyOn(api, "unsubscribePreference")
      .mockResolvedValue({ unsubscribed: true, scope: "sms" });

    const container = await renderUnsubscribe(
      "#/unsubscribe?scope=sms&token=signed-token-value",
    );

    expect(spy).toHaveBeenCalledWith("signed-token-value", "sms");
    expect(container.textContent).toContain("SMS preferences");
    expect(container.textContent).toContain("You are unsubscribed from SMS");
    expect(container.textContent).toContain("no longer receive broadcast SMS");
    expect(container.textContent).toContain(
      "Verification codes, security notices and other account messages are unaffected",
    );
    expect(document.title).toContain("SMS preferences");
  });

  it("keeps a malformed SMS unsubscribe token from calling the API", async () => {
    const spy = vi
      .spyOn(api, "unsubscribePreference")
      .mockResolvedValue({ unsubscribed: true, scope: "sms" });

    const container = await renderUnsubscribe("#/unsubscribe?scope=sms&token=short");

    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain("SMS preferences");
    expect(container.textContent).toContain("This link did not work");
  });
});
