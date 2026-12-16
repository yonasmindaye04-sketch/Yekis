import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  gigOrder: {
    findMany: vi.fn(),
    count: vi.fn(),
  },
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: prismaMock,
}));

import {
  GIG_ORDER_DETAIL_INCLUDE,
  GIG_ORDER_LIST_INCLUDE,
  listClientGigOrders,
  listFreelancerGigOrders,
} from "../src/modules/gigs/gig.service.js";

describe("gig order query includes and list helpers", () => {
  beforeEach(() => {
    prismaMock.gigOrder.findMany.mockReset();
    prismaMock.gigOrder.count.mockReset();
  });

  it("never selects non-existent Gig.slug field on gig order includes", () => {
    const listGigSelect = GIG_ORDER_LIST_INCLUDE.gig.select as Record<string, unknown>;
    const detailGigSelect = GIG_ORDER_DETAIL_INCLUDE.gig.select as Record<string, unknown>;

    expect(listGigSelect).not.toHaveProperty("slug");
    expect(detailGigSelect).not.toHaveProperty("slug");

    expect(GIG_ORDER_LIST_INCLUDE.client).toBeDefined();
    expect(GIG_ORDER_DETAIL_INCLUDE.client).toBeDefined();
    expect(detailGigSelect.freelancer).toBeDefined();
    expect(GIG_ORDER_DETAIL_INCLUDE.review).toBeDefined();
  });

  it("lists client gig orders with the validated list include", async () => {
    const sampleOrder = { id: "ord-client-1", status: "WORK_IN_PROGRESS" };
    prismaMock.gigOrder.findMany.mockResolvedValue([sampleOrder]);
    prismaMock.gigOrder.count.mockResolvedValue(1);

    const res = await listClientGigOrders({ clientId: "user-buyer", limit: 100 });

    expect(prismaMock.gigOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: "user-buyer" },
        include: GIG_ORDER_LIST_INCLUDE,
        take: 100,
      }),
    );
    expect(res).toEqual({ items: [sampleOrder], total: 1 });
  });

  it("lists seller gig orders with the validated list include", async () => {
    const sampleOrder = { id: "ord-seller-1", status: "ESCROW_HELD" };
    prismaMock.gigOrder.findMany.mockResolvedValue([sampleOrder]);
    prismaMock.gigOrder.count.mockResolvedValue(1);

    const res = await listFreelancerGigOrders({ freelancerId: "user-seller", limit: 100 });

    expect(prismaMock.gigOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { gig: { freelancerId: "user-seller" } },
        include: GIG_ORDER_LIST_INCLUDE,
        take: 100,
      }),
    );
    expect(res).toEqual({ items: [sampleOrder], total: 1 });
  });
});
