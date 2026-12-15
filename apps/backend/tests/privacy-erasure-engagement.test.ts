// Erasure and the behavioural log (E1/E2): the activity mirror goes, the
// cached eligibility answer goes, and nothing can be written after erasure
// even when a stale cached answer says "eligible".
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import {
  buildUserDataExport,
  eraseUserData,
} from "../src/modules/privacy/privacy.service.js";
import { recordEvent } from "../src/lib/engagement/events.js";
import { createTestUser } from "./helpers/factories.js";

describe("erasure and the engagement tables", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("clears the activity mirror, the cached eligibility and every behavioural row", async () => {
    const user = await createTestUser(prisma, { lastActiveAt: new Date() });
    const ids = [user.id];
    try {
      await prisma.engagementEvent.create({
        data: { userId: user.id, role: "CLIENT", eventName: "auth.login" },
      });
      await prisma.userLifecycle.create({
        data: { userId: user.id, role: "CLIENT", stage: "ACTIVE" },
      });
      await prisma.messageSend.create({
        data: {
          userId: user.id,
          role: "CLIENT",
          dedupeKey: `lifecycle:v1:${user.id}:CLIENT:dormant:e0`,
          templateKey: "dormant.client",
          stage: "DORMANT",
          category: "PROMOTIONAL",
          channel: "EMAIL",
          status: "SENT",
          requestedLocale: "en",
          locale: "en",
          sentAt: new Date(),
        },
      });
      await prisma.notificationPreference.create({
        data: { userId: user.id, lifecycleChannel: "EMAIL" },
      });
      // The cached answer a delayed track() would trust.
      await redis.set(`engagement:eligible:${user.id}`, "1", "EX", 3600);

      const before = await buildUserDataExport(user.id);
      expect(before.engagement.events.length).toBe(1);
      expect(before.engagement.lastActiveAt).not.toBeNull();

      await eraseUserData(user.id);

      const after = await buildUserDataExport(user.id);
      expect(after.engagement.events).toHaveLength(0);
      expect(after.engagement.lifecycleStates).toHaveLength(0);
      expect(after.engagement.messageSends).toHaveLength(0);
      expect(after.engagement.notificationPreference).toBeNull();
      expect(after.engagement.lastActiveAt).toBeNull();

      expect(await redis.get(`engagement:eligible:${user.id}`)).toBeNull();

      // A delayed track() must not write after erasure — even with the stale
      // cached "eligible" answer deliberately put back in place.
      await redis.set(`engagement:eligible:${user.id}`, "1", "EX", 3600);
      expect(await recordEvent({ userId: user.id, eventName: "auth.login" })).toBe(false);
      expect(await prisma.engagementEvent.count({ where: { userId: user.id } })).toBe(0);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lastActiveAt,
      ).toBeNull();
    } finally {
      await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
      await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
      await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
      await prisma.messageSend.deleteMany({ where: { userId: { in: ids } } });
      await prisma.userLifecycle.deleteMany({ where: { userId: { in: ids } } });
      await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
      await prisma.notificationPreference.deleteMany({ where: { userId: { in: ids } } });
      await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await redis.del(`engagement:eligible:${user.id}`, `engagement:last-active:${user.id}`);
    }
  }, 60_000);
});
