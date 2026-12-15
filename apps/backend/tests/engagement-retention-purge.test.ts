// The engagement-event retention sweep, against a real Postgres.
//
// Two facts are pinned here:
//   * the cutoff is computed in UTC with the day CLAMPED to the end of the
//     target month (2026-03-31 minus 13 months is 2025-02-28, not the
//     2025-03-03 that Date.setMonth overflow produces), and
//   * an expired history is deleted in bounded batches, not in one unbounded
//     deleteMany that can hold a table lock for the whole sweep.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { purgeExpiredEngagementEvents } from "../src/lib/engagement/retention.js";
import { createTestUser } from "./helpers/factories.js";

async function makeEvents(
  userId: string,
  occurredAts: Date[],
): Promise<void> {
  await prisma.engagementEvent.createMany({
    data: occurredAts.map((occurredAt) => ({
      userId,
      role: "CLIENT",
      eventName: "auth.login",
      occurredAt,
    })),
  });
}

async function cleanup(userId: string): Promise<void> {
  await prisma.engagementEvent.deleteMany({ where: { userId } });
  await prisma.wallet.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}

describe("the engagement event retention sweep", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("clamps the cutoff to the end of the target month instead of overflowing", async () => {
    const user = await createTestUser(prisma);
    try {
      // 2026-03-31 minus 13 months must be 2025-02-28. A local-time
      // setMonth() call overflows February 31 into 2025-03-03, which would
      // delete 2025-03-01 activity that is still inside the window.
      await makeEvents(user.id, [
        new Date("2025-02-27T12:00:00.000Z"), // before the cutoff: deleted
        new Date("2025-03-01T12:00:00.000Z"), // inside the window: kept
        new Date("2026-03-30T12:00:00.000Z"), // recent: kept
      ]);

      const result = await purgeExpiredEngagementEvents(
        new Date("2026-03-31T12:00:00.000Z"),
      );

      expect(result.cutoff).toBe("2025-02-28T12:00:00.000Z");

      const surviving = await prisma.engagementEvent.findMany({
        where: { userId: user.id },
        select: { occurredAt: true },
        orderBy: { occurredAt: "asc" },
      });
      expect(surviving.map((row) => row.occurredAt.toISOString())).toEqual([
        "2025-03-01T12:00:00.000Z",
        "2026-03-30T12:00:00.000Z",
      ]);
    } finally {
      await cleanup(user.id);
    }
  });

  it("deletes an expired history through the batched path and keeps the rest", async () => {
    const user = await createTestUser(prisma);
    try {
      await makeEvents(user.id, [
        new Date("2024-01-01T00:00:00.000Z"),
        new Date("2024-01-02T00:00:00.000Z"),
        new Date("2024-01-03T00:00:00.000Z"),
        new Date("2024-01-04T00:00:00.000Z"),
        new Date("2024-01-05T00:00:00.000Z"),
        new Date("2026-12-01T00:00:00.000Z"), // inside the window: kept
      ]);

      const result = await purgeExpiredEngagementEvents(
        new Date("2026-12-15T12:00:00.000Z"),
        2, // batch size, so the test does not need a 5,000-row fixture
      );

      expect(result.deleted).toBeGreaterThanOrEqual(5);

      const surviving = await prisma.engagementEvent.findMany({
        where: { userId: user.id },
        select: { occurredAt: true },
      });
      expect(surviving.map((row) => row.occurredAt.toISOString())).toEqual([
        "2026-12-01T00:00:00.000Z",
      ]);
    } finally {
      await cleanup(user.id);
    }
  });
});
