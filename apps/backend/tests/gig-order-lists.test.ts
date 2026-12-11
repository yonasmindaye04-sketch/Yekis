import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  listClientGigOrders,
  listFreelancerGigOrders,
} from "../src/modules/gigs/gig.service.js";

/**
 * Gig order lists (UX-AUDIT section B, row 4: "No list endpoint for buyer or
 * seller").
 *
 * Before these two functions existed, an order could only be read by the
 * person who had kept the id from the POST that created it. They exist so a
 * client can see what they bought and a seller can see what they have to
 * deliver - which means the two, most important properties are:
 *
 *   1. Each list is scoped to its own party. A seller's list must never
 *      contain another seller's orders, and a client's list only their own.
 *   2. The list returns the same shape as `GET /gigs/orders/:orderId`, so one
 *      receipt component can render any row without a second round trip.
 */

const SUFFIX = Date.now();

async function makeUser(email: string, role: "CLIENT" | "FREELANCER") {
  return prisma.user.create({
    data: {
      email,
      phone: `+2519${String(Math.floor(Math.random() * 900000000) + 100000000)}`,
      passwordHash: "x",
      role,
      wallet: { create: { balanceMinor: 0 } },
    },
  });
}

let sellerA = "";
let sellerB = "";
let clientA = "";
let clientB = "";
let gigA = "";
let gigB = "";
let packageA = "";
let packageB = "";

beforeAll(async () => {
  const a = await makeUser(`orders.seller.a.${SUFFIX}@example.com`, "FREELANCER");
  const b = await makeUser(`orders.seller.b.${SUFFIX}@example.com`, "FREELANCER");
  const ca = await makeUser(`orders.client.a.${SUFFIX}@example.com`, "CLIENT");
  const cb = await makeUser(`orders.client.b.${SUFFIX}@example.com`, "CLIENT");
  sellerA = a.id;
  sellerB = b.id;
  clientA = ca.id;
  clientB = cb.id;

  const base = {
    category: "WEB_APP_DEVELOPMENT" as const,
    description: "Test gig for the order list boundary checks.",
    tags: [] as string[],
    requirements: [] as string[],
    mediaUrls: [] as string[],
    status: "ACTIVE" as const,
  };
  const ga = await prisma.gig.create({
    data: { ...base, freelancerId: sellerA, title: `Seller A gig ${SUFFIX}` },
  });
  const gb = await prisma.gig.create({
    data: { ...base, freelancerId: sellerB, title: `Seller B gig ${SUFFIX}` },
  });
  gigA = ga.id;
  gigB = gb.id;

  const pkg = {
    tier: "BASIC" as const,
    description: "One section",
    deliveryDays: 5,
    revisionsIncluded: 1,
    priceMinor: 100000,
  };
  const pa = await prisma.gigPackage.create({
    data: { ...pkg, gigId: gigA, title: "Basic A" },
  });
  const pb = await prisma.gigPackage.create({
    data: { ...pkg, gigId: gigB, title: "Basic B" },
  });
  packageA = pa.id;
  packageB = pb.id;

  // clientA orders from both sellers; clientB orders from seller A only.
  await prisma.gigOrder.createMany({
    data: [
      {
        gigId: gigA,
        packageId: packageA,
        clientId: clientA,
        status: "WORK_IN_PROGRESS",
        escrowState: "ESCROW_HELD",
        totalChargeMinor: 100000,
      },
      {
        gigId: gigB,
        packageId: packageB,
        clientId: clientA,
        status: "COMPLETED",
        escrowState: "RELEASED",
        totalChargeMinor: 100000,
      },
      {
        gigId: gigA,
        packageId: packageA,
        clientId: clientB,
        status: "ESCROW_HELD",
        escrowState: "ESCROW_HELD",
        totalChargeMinor: 100000,
      },
    ],
  });
});

afterAll(async () => {
  await prisma.gigOrder.deleteMany({
    where: { OR: [{ clientId: { in: [clientA, clientB] } }, { gigId: { in: [gigA, gigB] } }] },
  });
  await prisma.gigPackage.deleteMany({ where: { id: { in: [packageA, packageB] } } });
  await prisma.gig.deleteMany({ where: { freelancerId: { in: [sellerA, sellerB] } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: [sellerA, sellerB, clientA, clientB] } } });
  await prisma.user.deleteMany({ where: { id: { in: [sellerA, sellerB, clientA, clientB] } } });
  await prisma.$disconnect();
});

describe("listClientGigOrders", () => {
  it("returns only the caller's own orders, newest first", async () => {
    const { items, total } = await listClientGigOrders({ clientId: clientA });
    expect(total).toBe(2);
    expect(items).toHaveLength(2);
    expect(items.every((o) => o.clientId === clientA)).toBe(true);
    expect(new Date(items[0].createdAt).getTime()).toBeGreaterThanOrEqual(
      new Date(items[1].createdAt).getTime(),
    );
  });

  it("carries everything a receipt needs without a second request", async () => {
    const { items } = await listClientGigOrders({ clientId: clientA });
    const row = items[0];
    expect(row.gig?.title).toContain("Seller");
    expect(row.gig?.freelancer?.displayName).toBeDefined();
    expect(row.package?.title).toBeTruthy();
    expect(row.totalChargeMinor).toBe(100000);
    expect(row.escrowState).toBeTruthy();
  });

  it("filters by status", async () => {
    const { items, total } = await listClientGigOrders({
      clientId: clientA,
      status: "COMPLETED",
    });
    expect(total).toBe(1);
    expect(items[0].status).toBe("COMPLETED");
  });

  it("honours the limit while still reporting the full total", async () => {
    const { items, total } = await listClientGigOrders({ clientId: clientA, limit: 1 });
    expect(items).toHaveLength(1);
    expect(total).toBe(2);
  });

  it("returns nothing for a client who never ordered", async () => {
    const stranger = await makeUser(`orders.none.${SUFFIX}@example.com`, "CLIENT");
    const { items, total } = await listClientGigOrders({ clientId: stranger.id });
    expect(items).toHaveLength(0);
    expect(total).toBe(0);
    await prisma.wallet.deleteMany({ where: { userId: stranger.id } });
    await prisma.user.delete({ where: { id: stranger.id } });
  });
});

describe("listFreelancerGigOrders", () => {
  it("returns every order placed on the seller's own gigs, and nobody else's", async () => {
    const { items, total } = await listFreelancerGigOrders({ freelancerId: sellerA });
    // clientA and clientB both ordered from seller A's gig.
    expect(total).toBe(2);
    expect(items.every((o) => o.gig?.freelancerId === sellerA)).toBe(true);
    expect(items.some((o) => o.gigId === gigB)).toBe(false);
  });

  it("does not leak another seller's orders", async () => {
    const { items } = await listFreelancerGigOrders({ freelancerId: sellerB });
    expect(items).toHaveLength(1);
    expect(items[0].gigId).toBe(gigB);
    expect(items[0].clientId).toBe(clientA);
  });

  it("filters by status", async () => {
    const { items } = await listFreelancerGigOrders({
      freelancerId: sellerA,
      status: "ESCROW_HELD",
    });
    expect(items).toHaveLength(1);
    expect(items[0].clientId).toBe(clientB);
  });
});
