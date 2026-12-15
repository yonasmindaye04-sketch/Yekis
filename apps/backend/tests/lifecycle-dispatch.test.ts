// Step 4 dispatch, against a real Postgres with the delivery channels mocked.
//
// What is pinned here:
//   * a FAILED send is retried under a bounded policy instead of a unique
//     violation doing the dedupe on every tick,
//   * non-consenting win-back rows cannot starve the onboarding nudge,
//   * the LATEST consent record wins (grant then withdraw),
//   * one in-flight send per member across ticks, and
//   * a member active TODAY is not mailed as dormant.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sendEmailMock = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/email/email.service.js", () => ({
  sendEmail: sendEmailMock,
}));
vi.mock("../src/modules/notifications/telegram.client.js", () => ({
  sendTelegramMessage: vi.fn(async () => ({ sent: true, messageId: "mock-telegram" })),
}));
vi.mock("../src/lib/socket.js", () => ({ sendToUser: vi.fn() }));

import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { env } from "../src/config/env.js";
import { dispatchLifecycleMessages } from "../src/lib/engagement/lifecycle.messaging.js";
import { createTestUser } from "./helpers/factories.js";

const NOW = new Date("2026-12-15T12:00:00.000Z"); // 15:00 in Addis Ababa: not quiet
const OLD = new Date("2026-10-01T00:00:00.000Z");
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

interface Scope {
  userIds: string[];
}

function newScope(): Scope {
  return { userIds: [] };
}

async function member(data: Parameters<typeof createTestUser>[1] = {}) {
  const user = await createTestUser(prisma, data);
  return user;
}

async function dormantRow(userId: string, episode = 0, since: Date = OLD) {
  await prisma.userLifecycle.create({
    data: {
      userId,
      role: "CLIENT",
      stage: "DORMANT",
      stageChangedAt: since,
      lastActiveAt: since,
      lapseEpisode: episode,
      lapseMessageCount: 0,
    },
  });
}

async function consent(userId: string, granted: boolean, grantedAt: Date) {
  await prisma.consentRecord.create({
    data: { userId, purpose: "marketing_communications", granted, grantedAt },
  });
}

async function cleanup(scope: Scope): Promise<void> {
  const ids = scope.userIds;
  if (ids.length === 0) return;
  await prisma.messageSend.deleteMany({ where: { userId: { in: ids } } });
  await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userLifecycle.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  for (const id of ids) await redis.del(`lifecycle:send-lock:${id}`);
}

beforeAll(() => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: true });
});

beforeEach(() => {
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "mock-email" });
});

afterAll(async () => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
  await prisma.$disconnect();
});

describe("lifecycle dispatch on a real database", () => {
  it("retries a FAILED send under the bounded policy instead of failing an insert", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));

      const dedupeKey = `lifecycle:v1:${user.id}:CLIENT:dormant`;
      const failed = await prisma.messageSend.create({
        data: {
          userId: user.id,
          role: "CLIENT",
          dedupeKey,
          templateKey: "dormant.client",
          stage: "DORMANT",
          category: "PROMOTIONAL",
          channel: "EMAIL",
          status: "FAILED",
          failureReason: "smtp_timeout",
          requestedLocale: "en",
          locale: "en",
          attemptCount: 0,
        },
      });
      // @updatedAt is maintained by Prisma, so the age is set with raw SQL.
      await prisma.$executeRaw`
        UPDATE "MessageSend" SET "updatedAt" = ${new Date("2026-12-13T12:00:00.000Z")}
        WHERE id = ${failed.id}
      `;

      const first = await dispatchLifecycleMessages(NOW);
      expect(first.sent).toBe(1);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);

      const after = await prisma.messageSend.findUniqueOrThrow({
        where: { id: failed.id },
      });
      expect(after.status).toBe("SENT");
      expect(after.attemptCount).toBe(1);
      expect(after.sentAt).not.toBeNull();
      expect(after.failureReason).toBeNull();

      // The cap is now real: a second tick in the same window sends nothing.
      const second = await dispatchLifecycleMessages(NOW);
      expect(second.sent).toBe(0);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("does not retry past the attempt limit, or a failure that just happened", async () => {
    const scope = newScope();
    try {
      const exhausted = await member({ role: "CLIENT" });
      const recent = await member({ role: "CLIENT" });
      scope.userIds.push(exhausted.id, recent.id);
      // 35 days idle: past the dormant threshold but before the follow-up,
      // so each row offers exactly ONE candidate (the failed message).
      const since = new Date("2026-11-10T00:00:00.000Z");
      await dormantRow(exhausted.id, 0, since);
      await dormantRow(recent.id, 0, since);
      await consent(exhausted.id, true, new Date("2026-01-01T00:00:00.000Z"));
      await consent(recent.id, true, new Date("2026-01-01T00:00:00.000Z"));

      for (const [user, attempts, updatedAt] of [
        [exhausted, 3, new Date("2026-12-13T12:00:00.000Z")],
        [recent, 0, NOW],
      ] as const) {
        const row = await prisma.messageSend.create({
          data: {
            userId: user.id,
            role: "CLIENT",
            dedupeKey: `lifecycle:v1:${user.id}:CLIENT:dormant`,
            templateKey: "dormant.client",
            stage: "DORMANT",
            category: "PROMOTIONAL",
            channel: "EMAIL",
            status: "FAILED",
            requestedLocale: "en",
            locale: "en",
            attemptCount: attempts,
          },
        });
        await prisma.$executeRaw`
          UPDATE "MessageSend" SET "updatedAt" = ${updatedAt} WHERE id = ${row.id}
        `;
      }

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.sent).toBe(0);
      expect(sendEmailMock).not.toHaveBeenCalled();
      expect(
        await prisma.messageSend.count({ where: { userId: { in: scope.userIds }, status: "SENT" } }),
      ).toBe(0);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("serves the consenting dormant member and the onboarding nudge past 600 non-consenting rows", async () => {
    const scope = newScope();
    const allIds: string[] = [];
    try {
      // 600 win-back rows whose members have NOT consented. The head of the
      // queue, oldest first, exactly the population that used to starve every
      // other candidate.
      const total = 600;
      const users = Array.from({ length: total }, (_, i) => ({
        email: `starve-${RUN}-${i}@example.et`,
        phone: `+2517${String(10_000_000 + i)}`,
        passwordHash: "starvation-test",
        role: "CLIENT" as const,
      }));
      for (let offset = 0; offset < users.length; offset += 200) {
        await prisma.user.createMany({ data: users.slice(offset, offset + 200) });
      }
      const created = await prisma.user.findMany({
        where: { email: { startsWith: `starve-${RUN}-` } },
        select: { id: true },
      });
      expect(created).toHaveLength(total);
      allIds.push(...created.map((row) => row.id));
      scope.userIds.push(...allIds);
      await prisma.userLifecycle.createMany({
        data: allIds.map((userId) => ({
          userId,
          role: "CLIENT" as const,
          stage: "DORMANT" as const,
          stageChangedAt: new Date("2026-01-01T00:00:00.000Z"),
          lastActiveAt: new Date("2026-01-01T00:00:00.000Z"),
        })),
      });

      const consenting = await member({ role: "CLIENT" });
      const onboarding = await member({ role: "CLIENT", profileCompleteness: 50 });
      scope.userIds.push(consenting.id, onboarding.id);
      await dormantRow(consenting.id);
      await consent(consenting.id, true, new Date("2026-01-01T00:00:00.000Z"));
      await prisma.userLifecycle.create({
        data: {
          userId: onboarding.id,
          role: "CLIENT",
          stage: "ONBOARDING",
          stageChangedAt: OLD,
          lastActiveAt: OLD,
        },
      });
      await prisma.engagementEvent.create({
        data: {
          userId: onboarding.id,
          role: "CLIENT",
          eventName: "profile.updated",
          occurredAt: OLD,
        },
      });

      const summary = await dispatchLifecycleMessages(NOW);

      const served = await prisma.messageSend.findMany({
        where: { userId: { in: [consenting.id, onboarding.id] } },
        select: { userId: true, status: true, category: true },
      });
      expect(served.map((row) => row.userId).sort()).toEqual(
        [consenting.id, onboarding.id].sort(),
      );
      expect(served.every((row) => row.status === "SENT")).toBe(true);
      expect(served.some((row) => row.category === "SERVICE")).toBe(true);
      expect(summary.sent).toBeGreaterThanOrEqual(2);
    } finally {
      await cleanup(scope);
    }
  }, 180_000);

  it("lets the LATEST consent record decide: grant then withdraw means no send", async () => {
    const scope = newScope();
    try {
      const withdrawn = await member({ role: "CLIENT" });
      const stillConsenting = await member({ role: "CLIENT" });
      scope.userIds.push(withdrawn.id, stillConsenting.id);
      await dormantRow(withdrawn.id);
      await dormantRow(stillConsenting.id);

      await consent(withdrawn.id, true, new Date("2026-01-01T00:00:00.000Z"));
      // A later withdrawal. An append-only log still contains the grant.
      await consent(withdrawn.id, false, new Date("2026-06-01T00:00:00.000Z"));
      await consent(stillConsenting.id, true, new Date("2026-06-01T00:00:00.000Z"));

      await dispatchLifecycleMessages(NOW);

      const sends = await prisma.messageSend.findMany({
        where: { userId: { in: scope.userIds } },
        select: { userId: true },
      });
      expect(sends.map((row) => row.userId)).toEqual([stillConsenting.id]);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("does not start a second send to a member another tick already holds", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));

      await redis.set(`lifecycle:send-lock:${user.id}`, "another-worker", "PX", 60_000, "NX");
      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.sent).toBe(0);
      expect(await prisma.messageSend.count({ where: { userId: user.id } })).toBe(0);

      // Releasing the lock lets the next tick do its work.
      await redis.del(`lifecycle:send-lock:${user.id}`);
      const after = await dispatchLifecycleMessages(NOW);
      expect(after.sent).toBe(1);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("offers nothing to a member whose account was active today", async () => {
    const scope = newScope();
    try {
      // The daily scan's mirror is old, but the account mirror is fresh.
      const user = await member({ role: "CLIENT", lastActiveAt: NOW });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.sent).toBe(0);
      expect(await prisma.messageSend.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);
});
