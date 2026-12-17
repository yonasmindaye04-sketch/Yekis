// RFC 8058 List-Unsubscribe-Post: the API URL carried by the lifecycle email
// headers must accept a form POST whose token is in the query string, while
// the original JSON-body unsubscribe contract keeps working.
import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import { createLifecycleUnsubscribeToken } from "../src/modules/bot/broadcast.email.js";
import { createTestUser } from "./helpers/factories.js";

const NOW = new Date("2026-12-15T12:00:00.000Z");
const app: Express = buildApp();
const userIds: string[] = [];

afterAll(async () => {
  if (userIds.length > 0) {
    await prisma.notificationPreference.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.engagementEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userLifecycle.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
});

describe("List-Unsubscribe one-click", () => {
  it("accepts an RFC 8058 form POST with the token in the query string", async () => {
    const user = await createTestUser(prisma, { role: "CLIENT" });
    userIds.push(user.id);
    const token = createLifecycleUnsubscribeToken(user.id, NOW);

    const res = await request(app)
      .post(
        `/api/v1/email/unsubscribe?scope=lifecycle&token=${encodeURIComponent(token)}`,
      )
      .type("form")
      .send({ "List-Unsubscribe": "One-Click" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unsubscribed: true, scope: "lifecycle" });
    const preference = await prisma.notificationPreference.findUnique({
      where: { userId: user.id },
    });
    expect(preference?.lifecycleMutedAt).not.toBeNull();
    expect(
      await prisma.auditLog.count({
        where: {
          userId: user.id,
          eventType: "email.lifecycle_unsubscribed",
        },
      }),
    ).toBe(1);
  }, 60_000);

  it("keeps the original JSON-body unsubscribe contract working", async () => {
    const user = await createTestUser(prisma, { role: "CLIENT" });
    userIds.push(user.id);
    const token = createLifecycleUnsubscribeToken(user.id, NOW);

    const res = await request(app)
      .post("/api/v1/email/unsubscribe")
      .send({ scope: "lifecycle", token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unsubscribed: true, scope: "lifecycle" });
  }, 60_000);
});
