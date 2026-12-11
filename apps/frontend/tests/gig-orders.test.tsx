import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import { findByText, installMockDom } from "./helpers/domHarness";

/**
 * The gig order surfaces: the pre-order confirmation, the client order list and
 * receipt, and the notification deep link into a receipt.
 *
 * These are the regressions each piece exists to prevent:
 *  - ordering debited the wallet on one click, with nothing said first
 *  - a placed order vanished with the notice banner
 *  - a gig order notification opened the marketplace, not the order
 *  - an unrated gig displayed "5.0" and "12" reviews
 */

const api = vi.hoisted(() => ({
  createGigOrder: vi.fn(),
  fundGigOrder: vi.fn(),
  getWallet: vi.fn(),
  listGigs: vi.fn(),
  listMyGigOrders: vi.fn(),
  getGigOrder: vi.fn(),
  reviewGigOrder: vi.fn(),
  listGigOrdersForSeller: vi.fn(),
  listMyGigs: vi.fn(),
}));

vi.mock("../src/api/client", () => ({ api }));
vi.mock("../src/analytics", () => ({ events: { escrowFunded: vi.fn() } }));

const ORDER = {
  id: "ord-1",
  gigId: "gig-1",
  packageId: "pkg-1",
  clientId: "usr-client",
  status: "WORK_IN_PROGRESS",
  escrowState: "HELD",
  submittedAt: null,
  deliverableUrl: null,
  autoReleaseAt: "2026-08-01T00:00:00.000Z",
  revisionStatus: "NONE",
  revisionRequestNote: null,
  revisionsUsed: 0,
  totalChargeMinor: 107500,
  createdAt: "2026-07-20T00:00:00.000Z",
  gig: {
    id: "gig-1",
    title: "Landing page build",
    freelancerId: "usr-seller",
    status: "ACTIVE",
    freelancer: { id: "usr-seller", displayName: "Selam T.", avatarUrl: null },
  },
  package: {
    id: "pkg-1",
    tier: "STANDARD",
    title: "Standard build",
    description: "Two sections",
    deliveryDays: 7,
    revisionsIncluded: 2,
    priceMinor: 100000,
  },
  review: null,
};

const GIG = {
  id: "gig-1",
  title: "Landing page build",
  category: "WEB_APP_DEVELOPMENT",
  description: "A fast landing page",
  tags: [],
  requirements: [],
  mediaUrls: [],
  status: "ACTIVE",
  autoAcceptOrders: false,
  maxRevisions: 2,
  viewCount: 0,
  ratingAverage: 0,
  ratingCount: 0,
  createdAt: "2026-07-01T00:00:00.000Z",
  packages: [
    {
      id: "pkg-1",
      tier: "STANDARD",
      title: "Standard build",
      description: "Two sections",
      deliveryDays: 7,
      revisionsIncluded: 2,
      priceMinor: 100000,
    },
  ],
  freelancer: {
    id: "usr-seller",
    displayName: "Selam T.",
    avatarUrl: null,
    bio: null,
    profileCompleteness: 80,
  },
};

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
let activeRoot: Root | null = null;
let container: ReturnType<typeof installMockDom>["container"] | null = null;

beforeEach(() => {
  installMockDom();
});

afterEach(() => {
  if (activeRoot) {
    act(() => activeRoot!.unmount());
    activeRoot = null;
  }
  Object.assign(globalThis, { window: originalWindow, document: originalDocument });
  vi.clearAllMocks();
});

async function mount(element: React.ReactElement) {
  const harness = installMockDom();
  container = harness.container;
  const root = createRoot(container as unknown as Element);
  activeRoot = root;
  await act(async () => {
    root.render(<LanguageProvider>{element}</LanguageProvider>);
  });
  return container;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Client gig orders", () => {
  it("lists the member's orders with the amount actually charged", async () => {
    api.listMyGigOrders.mockResolvedValue({ items: [ORDER], total: 1 });
    const { GigOrdersPage } = await import("../src/GigOrders");
    const root = await mount(<GigOrdersPage />);
    await settle();

    expect(api.listMyGigOrders).toHaveBeenCalledWith({ limit: 100 });
    expect(root!.textContent).toContain("Landing page build");
    // The receipt figure is the charged total, not the package price.
    expect(root!.textContent).toContain("ETB 1,075.00");
    expect(root!.textContent).not.toContain("ETB 1,000.00");
  });

  it("opens the receipt the deep link names", async () => {
    api.listMyGigOrders.mockResolvedValue({ items: [ORDER], total: 1 });
    api.getGigOrder.mockResolvedValue(ORDER);
    const { GigOrdersPage } = await import("../src/GigOrders");
    const root = await mount(<GigOrdersPage initialOrderId="ord-1" />);
    await settle();

    expect(api.getGigOrder).toHaveBeenCalledWith("ord-1");
    expect(root!.textContent).toContain("Order receipt");
    expect(root!.textContent).toContain("ord-1");
    expect(root!.textContent).toContain("Auto-release");
  });

  it("offers the review form only on a completed, unreviewed order", async () => {
    api.listMyGigOrders.mockResolvedValue({ items: [{ ...ORDER, status: "COMPLETED" }], total: 1 });
    api.getGigOrder.mockResolvedValue({ ...ORDER, status: "COMPLETED" });
    const { GigOrdersPage } = await import("../src/GigOrders");
    const root = await mount(<GigOrdersPage initialOrderId="ord-1" />);
    await settle();
    expect(root!.textContent).toContain("Rate this order");

    act(() => activeRoot!.unmount());
    api.getGigOrder.mockResolvedValue(ORDER);
    const root2 = await mount(<GigOrdersPage initialOrderId="ord-1" />);
    await settle();
    expect(root2!.textContent).not.toContain("Rate this order");
  });

  it("shows the empty state rather than a blank screen", async () => {
    api.listMyGigOrders.mockResolvedValue({ items: [], total: 0 });
    const { GigOrdersPage } = await import("../src/GigOrders");
    const root = await mount(<GigOrdersPage />);
    await settle();
    expect(root!.textContent).toContain("No gig orders yet");
  });
});

describe("Gig buy confirmation copy", () => {
  it("has the order, shortfall and rating strings in every locale", async () => {
    // The buy dialog refuses to place an order until the acknowledgement is
    // ticked and says the shortfall before the member commits, so every locale
    // must carry both strings; `noReviewsYet` replaces the fabricated "5.0".
    const { GIG_MARKETPLACE_COPY } = await import("../src/gigMarketplaceCopy");
    for (const lang of ["en", "am", "om", "ti"] as const) {
      const copy = GIG_MARKETPLACE_COPY[lang];
      expect(copy.noReviewsYet.length).toBeGreaterThan(0);
      expect(copy.noReviewsYet).not.toContain("5.0");
      expect(copy.buyConfirmLabel.length).toBeGreaterThan(0);
      expect(copy.walletShortfall("ETB 50.00", "ETB 950.00")).toContain("ETB 50.00");
      expect(copy.walletShortfall("ETB 50.00", "ETB 950.00")).toContain("ETB 950.00");
    }
  });
});

describe("Gig order notifications", () => {
  it("routes a funded order to the order receipt with its id", async () => {
    const { appTargetFor } = await import("../src/api/notificationTargets");
    const target = appTargetFor({
      id: "n1",
      type: "gig-order-funded",
      metadata: { gigOrderId: "ord-1" },
      isRead: false,
    } as never);
    expect(target).toEqual({ page: "gig-orders", focusId: "ord-1" });
  });
});
