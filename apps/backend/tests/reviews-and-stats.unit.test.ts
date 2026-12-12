import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, redisMock, indexGigMock } = vi.hoisted(() => ({
  prismaMock: {
    contract: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    milestone: {
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
    },
    gigOrder: {
      count: vi.fn(),
    },
    job: {
      count: vi.fn(),
    },
    user: {
      update: vi.fn(),
    },
    review: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    gigReview: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
      aggregate: vi.fn(),
    },
    gig: {
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  },
  redisMock: {
    del: vi.fn().mockResolvedValue(1),
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue("OK"),
  },
  indexGigMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/lib/redis.js", () => ({ redis: redisMock }));
vi.mock("../src/lib/audit.js", () => ({
  recordAuditEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/lib/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("../src/modules/search/searchIndex.service.js", () => ({
  isSearchConfigured: () => false,
  indexGig: indexGigMock,
  searchText: vi.fn(),
}));

import { checkAndUpdateContractCompletion } from "../src/modules/contracts/contracts.service.js";
import { recalculateUserStats } from "../src/modules/profiles/profile.service.js";
import {
  getReviewsForUser,
  recalculateUserRating,
} from "../src/modules/reviews/review.service.js";
import { handleReviewRevealSweep } from "../src/queue/reviewReveal.handler.js";

describe("reviews, ratings, and completed job stats linkage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("recalculateUserStats sums released contracts + completed gig orders and invalidates featured cache", async () => {
    prismaMock.contract.findMany.mockResolvedValue([
      { milestones: [{ escrowState: "RELEASED" }] },
      { milestones: [{ escrowState: "RELEASED" }, { escrowState: "WORK_IN_PROGRESS" }] },
    ]);
    prismaMock.gigOrder.count.mockResolvedValue(2);
    prismaMock.job.count.mockResolvedValue(1);
    prismaMock.user.update.mockResolvedValue({});

    await recalculateUserStats("fl-1");

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "fl-1" },
      data: {
        totalJobsCompleted: 3,
        totalJobsPosted: 1,
      },
    });
    expect(redisMock.del).toHaveBeenCalledWith("featured:carousel");
  });

  it("checkAndUpdateContractCompletion recalculates stats for both freelancer and client", async () => {
    prismaMock.milestone.findUniqueOrThrow.mockResolvedValue({ contractId: "ctr-1" });
    prismaMock.milestone.findMany.mockResolvedValue([{ escrowState: "RELEASED" }]);
    prismaMock.contract.update.mockResolvedValue({
      id: "ctr-1",
      clientId: "cl-1",
      freelancerId: "fl-1",
    });
    prismaMock.contract.findMany.mockResolvedValue([
      { milestones: [{ escrowState: "RELEASED" }] },
    ]);
    prismaMock.gigOrder.count.mockResolvedValue(0);
    prismaMock.job.count.mockResolvedValue(1);
    prismaMock.user.update.mockResolvedValue({});

    await checkAndUpdateContractCompletion("ms-1");

    expect(prismaMock.contract.update).toHaveBeenCalledWith({
      where: { id: "ctr-1" },
      data: { status: "COMPLETED" },
      select: { id: true, clientId: true, freelancerId: true },
    });
    expect(prismaMock.user.update).toHaveBeenCalledTimes(2);
    expect(redisMock.del).toHaveBeenCalledWith("featured:carousel");
  });

  it("recalculateUserRating combines contract and gig reviews, updates Bayesian score, and clears carousel cache", async () => {
    prismaMock.review.findMany.mockResolvedValue([{ rating: 4 }]);
    prismaMock.gigReview.findMany.mockResolvedValue([{ rating: 5 }]);
    prismaMock.user.update.mockResolvedValue({});

    await recalculateUserRating("fl-1");

    // v = 2, R = 4.5, m = 3, C = 3.0 -> bayesian = (2/5)*4.5 + (3/5)*3 = 1.8 + 1.8 = 3.6
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "fl-1" },
      data: {
        ratingAverage: 4.5,
        ratingCount: 2,
        ratingBayesianScore: expect.closeTo(3.6, 5),
      },
    });
    expect(redisMock.del).toHaveBeenCalledWith("featured:carousel");
  });

  it("getReviewsForUser resolves authorName from firstName/lastName/kycFullName and merges gig reviews", async () => {
    prismaMock.review.findMany.mockResolvedValue([
      {
        id: "rev-1",
        rating: 4,
        comment: "Great work",
        createdAt: new Date("2026-12-10T10:00:00.000Z"),
        author: {
          firstName: "Abebe",
          lastName: "Kebede",
          displayName: null,
          kyc: null,
        },
        contract: { id: "ctr-1", job: { title: "Logistics Dashboard" } },
      },
    ]);
    prismaMock.gigReview.findMany.mockResolvedValue([
      {
        id: "grev-1",
        rating: 5,
        comment: "Fast delivery",
        createdAt: new Date("2026-12-11T10:00:00.000Z"),
        author: {
          firstName: "",
          lastName: "",
          displayName: "Telegram Member",
          kyc: { fullName: "Sara Tadesse" },
        },
        order: { id: "ord-1", gig: { title: "UI Audit" } },
      },
    ]);

    const reviews = await getReviewsForUser("fl-1", 1, 10);

    expect(reviews).toHaveLength(2);
    expect(reviews[0]).toMatchObject({
      id: "grev-1",
      authorName: "Sara Tadesse",
      source: "GIG",
      projectTitle: "UI Audit",
    });
    expect(reviews[1]).toMatchObject({
      id: "rev-1",
      authorName: "Abebe Kebede",
      source: "CONTRACT",
      projectTitle: "Logistics Dashboard",
    });
  });

  it("handleReviewRevealSweep reveals aged blind reviews and updates Bayesian ratings", async () => {
    prismaMock.review.findMany
      .mockResolvedValueOnce([
        { id: "rev-1", contractId: "ctr-1", targetUserId: "fl-1" },
      ])
      .mockResolvedValueOnce([{ targetUserId: "fl-1" }])
      .mockResolvedValueOnce([{ rating: 4 }]);
    prismaMock.review.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.gigReview.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    prismaMock.user.update.mockResolvedValue({});

    const res = await handleReviewRevealSweep();

    expect(res).toEqual({
      contractReviews: 1,
      gigReviews: 0,
      usersUpdated: 1,
    });
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "fl-1" },
      data: {
        ratingAverage: 4,
        ratingCount: 1,
        ratingBayesianScore: 3.25,
      },
    });
    expect(redisMock.del).toHaveBeenCalledWith("featured:carousel");
  });
});
