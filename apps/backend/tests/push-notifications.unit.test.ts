import { describe, expect, it } from "vitest";
import {
  pushAllowed,
  pushUrlFor,
} from "../src/modules/notifications/push.service.js";

describe("pushUrlFor", () => {
  it("deep-links a message to its conversation", () => {
    const [path, query] = pushUrlFor("new-message", {
      conversationId: "conv 1",
    }).split("?");
    expect(path.endsWith("/#/chat")).toBe(true);
    expect(new URLSearchParams(query).get("conversationId")).toBe("conv 1");
  });

  it("uses the entity parameter the target view understands", () => {
    const [path, query] = pushUrlFor("topup-approved", {
      walletMovementId: "topup-top_9",
    }).split("?");
    expect(path.endsWith("/#/wallet")).toBe(true);
    // The wallet expands the movement named by `movement`, so a receipt mail
    // that linked with `topUpId` would land on the wallet with no receipt open.
    expect(new URLSearchParams(query).get("walletMovementId")).toBe("topup-top_9");
  });

  it("opens the wallet with no query when a money event names no movement", () => {
    const url = pushUrlFor("escrow-released", { milestoneId: "ms_1" });
    expect(url.endsWith("/#/wallet")).toBe(true);
  });

  it("opens the right view with no query when metadata is absent", () => {
    const url = pushUrlFor("proposal-accepted", null);
    expect(url.endsWith("/#/proposals")).toBe(true);
    expect(url).not.toContain("?");
  });

  it("falls back to the overview for a type it does not know", () => {
    expect(pushUrlFor("something-new").endsWith("/#/overview")).toBe(true);
  });

  it("deep-links a gig order to its receipt under the orders route", () => {
    // The marketplace (`#/gigs`) cannot show an order; the receipt is the only
    // screen that states what was charged and where the order stands.
    // gig.service.ts queues gig order events with `gigOrderId` (the id of the
    // GigOrder row); the receipt route reads it back as `orderId`.
    const [path, query] = pushUrlFor("gig-order-funded", {
      gigOrderId: "ord_7",
    }).split("?");
    expect(path.endsWith("/#/app/gigs/orders")).toBe(true);
    expect(new URLSearchParams(query).get("orderId")).toBe("ord_7");
  });
});

describe("pushAllowed", () => {
  it("allows delivery when the account has no stored settings", () => {
    expect(pushAllowed(null, "new-message")).toBe(true);
    expect(pushAllowed(undefined, "new-message")).toBe(true);
    expect(pushAllowed({}, "new-message")).toBe(true);
  });

  it("honours a global push opt-out in either supported shape", () => {
    expect(pushAllowed({ push: false }, "new-message")).toBe(false);
    expect(pushAllowed({ push: { enabled: false } }, "new-message")).toBe(false);
  });

  it("suppresses only the disabled category", () => {
    const settings = { pushCategories: { messages: false } };
    expect(pushAllowed(settings, "new-message")).toBe(false);
    expect(pushAllowed(settings, "proposal-received")).toBe(true);
  });

  it("reads categories nested under categories as well", () => {
    expect(pushAllowed({ categories: { payments: false } }, "escrow-released")).toBe(false);
    expect(pushAllowed({ categories: { payments: false } }, "new-message")).toBe(true);
  });

  it("does not confuse the Telegram bot per-channel settings with push categories", () => {
    expect(pushAllowed({ messages: false, payments: false }, "new-message")).toBe(true);
  });
});
