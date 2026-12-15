// The daily lifecycle scan on a real database: the truncation alarm is
// visible, and a returning member's next lapse is a new episode.
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  refreshAllLifecycles,
  refreshLifecycleForUser,
} from "../src/lib/engagement/lifecycle.service.js";
import { createTestUser } from "./helpers/factories.js";

async function cleanup(userId: string): Promise<void> {
  await prisma.engagementEvent.deleteMany({ where: { userId } });
  await prisma.userLifecycle.deleteMany({ where: { userId } });
  await prisma.wallet.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}

describe("the lifecycle scan", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("reports truncation loudly instead of stopping silently at the page cap", async () => {
    const user = await createTestUser(prisma);
    try {
      const truncated = await refreshAllLifecycles({ pageSize: 1, maxPages: 1 });
      expect(truncated.truncated).toBe(true);
      expect(truncated.scanned).toBe(1);

      // A cap that covers the whole (small) test member base is NOT a
      // truncation: every member really was recomputed.
      const complete = await refreshAllLifecycles({ pageSize: 5_000, maxPages: 100 });
      expect(complete.truncated).toBe(false);
    } finally {
      await cleanup(user.id);
    }
  }, 120_000);

  it("opens the next lapse episode when a sunset member returns", async () => {
    const user = await createTestUser(prisma, {
      role: "CLIENT",
      lastActiveAt: new Date(),
      emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
      totalJobsPosted: 1,
    });
    try {
      await prisma.userLifecycle.create({
        data: {
          userId: user.id,
          role: "CLIENT",
          stage: "SUNSET",
          stageChangedAt: new Date("2026-10-01T00:00:00.000Z"),
          lapseMessageCount: 3,
          lapseEpisode: 2,
          sunsetAt: new Date("2026-10-01T00:00:00.000Z"),
        },
      });

      await refreshLifecycleForUser(user.id, new Date());

      const after = await prisma.userLifecycle.findUniqueOrThrow({
        where: { userId_role: { userId: user.id, role: "CLIENT" } },
      });
      expect(after.stage).not.toBe("SUNSET");
      expect(after.sunsetAt).toBeNull();
      expect(after.lapseEpisode).toBe(3);
      expect(after.lapseMessageCount).toBe(0);
    } finally {
      await cleanup(user.id);
    }
  }, 60_000);
});
