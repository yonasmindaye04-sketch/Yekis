// Phase E retention metrics against a real Postgres.
//
// The funnel facts are resolved in the database, so these tests create real
// rows and then scope the ladder to the members they created (loadMemberFacts
// reads the whole eligible base; countFunnel counts only what it is given).
// That keeps the assertions independent of whatever other suites left in the
// shared test database.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  computeRetentionMetrics,
  countFunnel,
  invalidateRetentionMetricsCache,
  loadActiveActivityByMonth,
  loadMemberFacts,
  resolveEventLogFrom,
  ENGAGEMENT_TRACKING_START,
} from "../src/lib/engagement/retentionMetrics.js";
import {
  createTestContract,
  createTestMilestone,
  createTestUser,
} from "./helpers/factories.js";

const VERIFIED = {
  emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  cachedKycStatus: "VERIFIED" as const,
};

interface Scope {
  userIds: string[];
}

function newScope(): Scope {
  return { userIds: [] };
}

async function member(
  scope: Scope,
  data: Parameters<typeof createTestUser>[1] = {},
) {
  const user = await createTestUser(prisma, { ...VERIFIED, ...data });
  scope.userIds.push(user.id);
  return user;
}

async function cleanupScope(scope: Scope): Promise<void> {
  const ids = scope.userIds;
  if (ids.length === 0) return;
  await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.gig.deleteMany({ where: { freelancerId: { in: ids } } });
  await prisma.milestone.deleteMany({
    where: {
      contract: { OR: [{ clientId: { in: ids } }, { freelancerId: { in: ids } }] },
    },
  });
  await prisma.contract.deleteMany({
    where: { OR: [{ clientId: { in: ids } }, { freelancerId: { in: ids } }] },
  });
  await prisma.job.deleteMany({ where: { clientId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function factsFor(scope: Scope) {
  const facts = await loadMemberFacts();
  const ids = new Set(scope.userIds);
  return facts.filter((fact) => ids.has(fact.id));
}

async function gigFor(freelancerId: string, status: "DRAFT" | "ACTIVE") {
  await prisma.gig.create({
    data: {
      freelancerId,
      title: `retention ${status} gig`,
      category: "WEB_APP_DEVELOPMENT",
      description: "A gig description long enough to satisfy the schema minimum.",
      tags: [],
      requirements: [],
      mediaUrls: [],
      status,
    },
  });
}

describe("retention metrics on real rows", () => {
  afterAll(async () => {
    await invalidateRetentionMetricsCache();
    await prisma.$disconnect();
  });

  it("counts a contract as signed only when both sides accepted and it is live", async () => {
    const scope = newScope();
    try {
      const accepted = await member(scope, { role: "CLIENT" });
      const unaccepted = await member(scope, { role: "CLIENT" });
      const cancelled = await member(scope, { role: "CLIENT" });
      const freelancer = await member(scope, { role: "FREELANCER" });

      await createTestContract(prisma, {
        clientId: accepted.id,
        freelancerId: freelancer.id,
        contract: {
          clientAcceptedAt: new Date(),
          freelancerAcceptedAt: new Date(),
          status: "ACTIVE",
        },
      });
      // Only the client accepted: an offer, not an agreement.
      await createTestContract(prisma, {
        clientId: unaccepted.id,
        freelancerId: freelancer.id,
        contract: { clientAcceptedAt: new Date(), freelancerAcceptedAt: null },
      });
      // Both accepted, but the contract was cancelled inside cooling-off.
      await createTestContract(prisma, {
        clientId: cancelled.id,
        freelancerId: freelancer.id,
        contract: {
          clientAcceptedAt: new Date(),
          freelancerAcceptedAt: new Date(),
          status: "CANCELLED",
        },
      });

      const counts = countFunnel("CLIENT", await factsFor(scope));
      expect(counts.REGISTERED).toBe(3);
      expect(counts.TRANSACTED).toBe(1);
      expect(counts.COMPLETED).toBe(0);
    } finally {
      await cleanupScope(scope);
    }
  });

  it("counts a contract as completed only when every milestone was released", async () => {
    const scope = newScope();
    try {
      const allReleased = await member(scope, { role: "CLIENT" });
      const partialRefund = await member(scope, { role: "CLIENT" });
      const stillActive = await member(scope, { role: "CLIENT" });
      const freelancer = await member(scope, { role: "FREELANCER" });
      const signed = {
        clientAcceptedAt: new Date(),
        freelancerAcceptedAt: new Date(),
      };

      const complete = await createTestContract(prisma, {
        clientId: allReleased.id,
        freelancerId: freelancer.id,
        contract: { ...signed, status: "COMPLETED" },
      });
      await createTestMilestone(prisma, {
        contractId: complete.contract.id,
        data: { escrowState: "RELEASED" },
      });

      // One released milestone and one partially refunded: the client was
      // refunded, so this is not a completed, fully paid-out contract.
      const partial = await createTestContract(prisma, {
        clientId: partialRefund.id,
        freelancerId: freelancer.id,
        contract: { ...signed, status: "COMPLETED" },
      });
      await createTestMilestone(prisma, {
        contractId: partial.contract.id,
        data: { escrowState: "RELEASED" },
      });
      await createTestMilestone(prisma, {
        contractId: partial.contract.id,
        data: { escrowState: "PARTIAL_REFUND" },
      });

      // A released milestone on a contract that is still ACTIVE is progress,
      // not a completed contract.
      const active = await createTestContract(prisma, {
        clientId: stillActive.id,
        freelancerId: freelancer.id,
        contract: { ...signed, status: "ACTIVE" },
      });
      await createTestMilestone(prisma, {
        contractId: active.contract.id,
        data: { escrowState: "RELEASED" },
      });

      const counts = countFunnel("CLIENT", await factsFor(scope));
      expect(counts.TRANSACTED).toBe(3);
      expect(counts.COMPLETED).toBe(1);
    } finally {
      await cleanupScope(scope);
    }
  });

  it("uses database facts, not cached counters or draft gigs, for marketplace value", async () => {
    const scope = newScope();
    try {
      const draft = await member(scope, { role: "FREELANCER" });
      await gigFor(draft.id, "DRAFT");
      const published = await member(scope, { role: "FREELANCER" });
      await gigFor(published.id, "ACTIVE");
      // A cached counter with no completed contract behind it.
      await member(scope, { role: "FREELANCER", totalJobsCompleted: 5 });

      // A cached counter with no Job row behind it.
      await member(scope, { role: "CLIENT", totalJobsPosted: 7 });
      // A real Job row whose cached counter was never incremented.
      const realClient = await member(scope, { role: "CLIENT", totalJobsPosted: 0 });
      await prisma.job.create({
        data: {
          clientId: realClient.id,
          title: "retention real job",
          category: "WEB_APP_DEVELOPMENT",
          description: "A real posted job for the retention metrics test.",
          budgetMinMinor: 100_000,
          budgetMaxMinor: 100_000,
          deadline: new Date(Date.now() + 30 * 86_400_000),
          proposedMilestones: [],
        },
      });

      const facts = await factsFor(scope);
      const freelancers = countFunnel("FREELANCER", facts);
      expect(freelancers.REGISTERED).toBe(3);
      expect(freelancers.MARKETPLACE_VALUE).toBe(1);

      const clients = countFunnel("CLIENT", facts);
      expect(clients.REGISTERED).toBe(2);
      expect(clients.MARKETPLACE_VALUE).toBe(1);
    } finally {
      await cleanupScope(scope);
    }
  });

  it("aggregates activity per member and month in SQL, activity events only", async () => {
    const scope = newScope();
    try {
      const a = await member(scope, {
        role: "CLIENT",
        createdAt: new Date("2026-06-05T00:00:00.000Z"),
      });
      const b = await member(scope, {
        role: "CLIENT",
        createdAt: new Date("2026-06-06T00:00:00.000Z"),
      });
      const outsider = await member(scope, {
        role: "CLIENT",
        createdAt: new Date("2026-06-07T00:00:00.000Z"),
      });

      const events: Array<{ userId: string; eventName: string; occurredAt: Date }> = [
        { userId: a.id, eventName: "auth.login", occurredAt: new Date("2026-06-05T08:00:00.000Z") },
        { userId: a.id, eventName: "job.posted", occurredAt: new Date("2026-07-10T08:00:00.000Z") },
        { userId: a.id, eventName: "auth.login", occurredAt: new Date("2026-09-02T08:00:00.000Z") },
        { userId: b.id, eventName: "job.posted", occurredAt: new Date("2026-07-20T08:00:00.000Z") },
        // Something that happened TO b, not something b did: not activity.
        { userId: b.id, eventName: "proposal.received", occurredAt: new Date("2026-06-20T08:00:00.000Z") },
        // Active, but not one of the planned cohort members.
        { userId: outsider.id, eventName: "auth.login", occurredAt: new Date("2026-06-08T08:00:00.000Z") },
      ];
      await prisma.engagementEvent.createMany({
        data: events.map((event) => ({ ...event, role: "CLIENT" })),
      });

      const activeByMonth = await loadActiveActivityByMonth(
        [{ cohortMonth: "2026-06", memberIds: [a.id, b.id] }],
        new Date("2026-06-01T00:00:00.000Z"),
        new Date("2026-12-15T12:00:00.000Z"),
      );

      expect([...(activeByMonth.get("2026-06") ?? [])]).toEqual([a.id]);
      expect([...(activeByMonth.get("2026-07") ?? [])].sort()).toEqual([a.id, b.id].sort());
      expect([...(activeByMonth.get("2026-09") ?? [])]).toEqual([a.id]);
      expect(activeByMonth.has("2026-08")).toBe(false);

      // No planned members means no query and an empty map.
      expect(
        (await loadActiveActivityByMonth([], new Date("2026-06-01T00:00:00.000Z"), new Date())).size,
      ).toBe(0);
    } finally {
      await cleanupScope(scope);
    }
  });

  it("returns a dated answer and serves the cached copy until it expires", async () => {
    const scope = newScope();
    try {
      await invalidateRetentionMetricsCache();
      const first = await computeRetentionMetrics(new Date(), { useCache: true });
      expect(first.computedAt).toBe(first.asOf);
      expect(first.computedAt).toBeTruthy();

      // The base changes, but a cached answer must not silently recompute.
      await member(scope, { role: "CLIENT" });
      const second = await computeRetentionMetrics(new Date(), { useCache: true });
      expect(second.computedAt).toBe(first.computedAt);

      const fresh = await computeRetentionMetrics(new Date(), { useCache: false });
      expect(fresh.computedAt).not.toBe(first.computedAt);
    } finally {
      await invalidateRetentionMetricsCache();
      await cleanupScope(scope);
    }
  });

  it("measures coverage from a fixed tracking start, not a moving minimum", () => {
    expect(resolveEventLogFrom(null)).toBeNull();
    // The retention sweep cannot move coverage past the day tracking shipped.
    expect(resolveEventLogFrom(new Date("2026-12-14T00:00:00.000Z"))?.toISOString()).toBe(
      ENGAGEMENT_TRACKING_START.toISOString(),
    );
    // A genuinely earlier, backfilled history is honoured.
    expect(resolveEventLogFrom(new Date("2026-06-01T00:00:00.000Z"))?.toISOString()).toBe(
      "2026-06-01T00:00:00.000Z",
    );
  });
});
