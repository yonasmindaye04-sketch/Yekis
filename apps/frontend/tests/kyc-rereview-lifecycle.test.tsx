import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type KycStatusResponse } from "../src/api/client";
import { BrowserVerification } from "../src/BrowserVerification";
import { installMockDom, type MockElement } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
let activeRoot: Root | null = null;

function status(
  overrides: Partial<KycStatusResponse> = {},
): KycStatusResponse {
  return {
    tier: "TIER_1",
    status: "VERIFIED",
    nextReviewDueAt: null,
    rejectionReason: null,
    documentsSubmitted: [],
    periodicReviewPending: false,
    ...overrides,
  };
}

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderVerification(): Promise<MockElement> {
  const { container } = installMockDom();
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(<BrowserVerification />);
  });
  await flushAsync();
  return container;
}

function inputById(container: MockElement, id: string) {
  return container.querySelectorAll("input").find((input) => input.id === id);
}

function buttonById(container: MockElement, id: string) {
  return container.querySelectorAll("button").find((button) => button.id === id);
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

describe("BrowserVerification forced re-review form state", () => {
  it("unlocks a verified member for a pending periodic re-review and explains the required action", async () => {
    vi.spyOn(api, "getKycStatus").mockResolvedValue(
      status({ periodicReviewPending: true }),
    );

    const container = await renderVerification();
    const fullName = inputById(container, "fullName");
    const submit = buttonById(container, "submitBtn");

    expect(fullName).toBeTruthy();
    expect(fullName!.disabled).toBe(false);
    expect(submit).toBeTruthy();
    expect(submit!.disabled).toBe(false);
    expect(container.textContent).toContain("Re-review required");
    expect(container.textContent).toContain("Submit fresh evidence");
    expect(container.textContent).toContain(
      "compliance officer will review it manually",
    );
  });

  it("keeps the normal verified form locked when no re-review is pending", async () => {
    vi.spyOn(api, "getKycStatus").mockResolvedValue(status());

    const container = await renderVerification();
    const fullName = inputById(container, "fullName");
    const submit = buttonById(container, "submitBtn");

    expect(fullName).toBeTruthy();
    expect(fullName!.disabled).toBe(true);
    expect(submit).toBeTruthy();
    expect(submit!.disabled).toBe(true);
    expect(container.textContent).not.toContain("Re-review required");
    expect(container.textContent).not.toContain("Submit fresh evidence");
  });

  it("locks the form once the refreshed evidence is awaiting compliance review", async () => {
    vi.spyOn(api, "getKycStatus").mockResolvedValue(
      status({ status: "UNDER_REVIEW", periodicReviewPending: true }),
    );

    const container = await renderVerification();
    const fullName = inputById(container, "fullName");
    const submit = buttonById(container, "submitBtn");

    expect(fullName).toBeTruthy();
    expect(fullName!.disabled).toBe(true);
    expect(submit).toBeTruthy();
    expect(submit!.disabled).toBe(true);
  });
});
