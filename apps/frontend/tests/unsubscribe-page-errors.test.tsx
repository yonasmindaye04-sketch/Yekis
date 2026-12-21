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
    delete globalThis.document;
  } else {
    globalThis.document = originalDocument;
  }
});

describe("unsubscribe page failure recovery", () => {
  it("offers a retry after a transient server failure and can succeed", async () => {
    const transient = Object.assign(new Error("server unavailable"), {
      code: "INTERNAL_ERROR",
      status: 503,
    });
    const spy = vi
      .spyOn(api, "unsubscribePreference")
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ unsubscribed: true, scope: "sms" });

    const container = await renderUnsubscribe(
      "#/unsubscribe?scope=sms&token=signed-token-value",
    );

    expect(container.textContent).toContain("We could not update your preference");
    expect(container.textContent).toContain("Try again in a moment");
    const retry = container.querySelector("button");
    expect(retry?.textContent).toBe("Try again");

    await act(async () => {
      retry?.click();
    });
    await flushAsync();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("You are unsubscribed from SMS");
  });

  it("does not offer a pointless retry for an invalid signed link", async () => {
    const invalid = Object.assign(new Error("invalid token"), {
      code: "INVALID_TOKEN",
      status: 400,
    });
    vi.spyOn(api, "unsubscribePreference").mockRejectedValueOnce(invalid);

    const container = await renderUnsubscribe(
      "#/unsubscribe?scope=sms&token=signed-token-value",
    );

    expect(container.textContent).toContain("This link did not work");
    expect(container.textContent).toContain("invalid or its account is no longer available");
    expect(container.querySelector("button")).toBeNull();
  });
});
