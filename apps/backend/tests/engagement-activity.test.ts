// "Active" has to mean one thing across the platform: the MEMBER did
// something. Before this suite:
//
//   * an event that happened TO a member (a proposal they received) moved
//     their activity clock, so a member who had not touched the platform for
//     a month looked busy because other people were busy around them;
//   * a member who browsed without acting produced no event at all, so the
//     lifecycle scan filed them as dormant and the win-back sequence mailed
//     someone who had been there yesterday;
//   * a late-arriving event moved the activity clock BACKWARDS.
//
// Real Postgres and the real middleware: the heartbeat lives in the
// authenticated door, so it is exercised through an HTTP request.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import { recordEvent } from "../src/lib/engagement/events.js";
import { redis } from "../src/lib/redis.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import { createTestUser } from "./helpers/factories.js";

const app: Express = buildApp();
const createdIds: string[] = [];

afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0, createdIds.length);
  await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  for (const id of ids) {
    await redis.del(`engagement:eligible:${id}`);
    await redis.del(`engagement:last-active:${id}`);
    await redis.del(`engagement:session-heartbeat:${id}`);
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function waitFor(
  check: () => Promise<boolean>,
  timeoutMs = 5000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

describe("the activity signal", () => {
  it("does not move the activity clock for an event that happened TO the member", async () => {
    const user = await createTestUser(prisma as never, { role: "CLIENT" });
    createdIds.push(user.id);

    const recorded = await recordEvent({
      userId: user.id,
      role: "CLIENT",
      eventName: "proposal.received",
      metadata: { proposalId: "proposal_1" },
    });

    expect(recorded).toBe(true);

    const stored = await prisma.engagementEvent.findFirst({
      where: { userId: user.id, eventName: "proposal.received" },
    });
    expect(stored).not.toBeNull();

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { lastActiveAt: true },
    });
    expect(refreshed.lastActiveAt).toBeNull();
  });

  it("moves the activity clock for something the member did", async () => {
    const user = await createTestUser(prisma as never, { role: "CLIENT" });
    createdIds.push(user.id);

    const before = Date.now();
    const recorded = await recordEvent({
      userId: user.id,
      role: "CLIENT",
      eventName: "job.posted",
      metadata: { jobId: "job_1" },
    });
    expect(recorded).toBe(true);

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { lastActiveAt: true },
    });
    expect(refreshed.lastActiveAt).not.toBeNull();
    expect(refreshed.lastActiveAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("never moves the activity clock backwards", async () => {
    const user = await createTestUser(prisma as never, { role: "CLIENT" });
    createdIds.push(user.id);

    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    await prisma.user.update({
      where: { id: user.id },
      data: { lastActiveAt: now },
    });

    const recorded = await recordEvent({
      userId: user.id,
      role: "CLIENT",
      eventName: "job.posted",
      occurredAt: twoDaysAgo,
    });
    expect(recorded).toBe(true);

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { lastActiveAt: true },
    });
    expect(refreshed.lastActiveAt?.getTime()).toBe(now.getTime());
  });

  it("keeps a member who only browses active, with one heartbeat a day", async () => {
    const user = await createTestUser(prisma as never, { role: "CLIENT" });
    createdIds.push(user.id);

    const session = await createAuthTokens(
      {
        id: user.id,
        role: user.role,
        ucid: user.ucid,
        staffRole: user.staffRole ?? null,
      },
      ["pwd"],
    );

    await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${session.accessToken}`)
      .expect(200);
    await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${session.accessToken}`)
      .expect(200);

    const heartbeats = await waitFor(async () => {
      const count = await prisma.engagementEvent.count({
        where: { userId: user.id, eventName: "session.active" },
      });
      return count > 0;
    });

    expect(heartbeats).toBe(true);

    // Two requests, one heartbeat: the Redis gate is what keeps the log from
    // growing by one row per request.
    const heartbeatRows = await prisma.engagementEvent.count({
      where: { userId: user.id, eventName: "session.active" },
    });
    expect(heartbeatRows).toBe(1);

    const refreshed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { lastActiveAt: true },
    });
    expect(refreshed.lastActiveAt).not.toBeNull();
  });
});
