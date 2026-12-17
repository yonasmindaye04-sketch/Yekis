// Step 6.2 staff lifecycle ops metrics, over the assembled app and a real
// Postgres + Redis with the delivery channels untouched:
//   * GET /api/v1/admin/lifecycle/metrics is engagement.view-only;
//   * sends by status/template/channel, failure rate, opt-out counts/rates,
//     stale SENDING count (exact 30-minute reaper boundary) and last runs;
//   * aggregate-only: no member id, address, dedupe key, provider reference
//     or failure string leaves the API;
//   * run telemetry records successful early returns and failed jobs, and
//     distinguishes "unreadable" from "never ran".
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { env } from "../src/config/env.js";
import { buildApp } from "../src/app.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import {
  computeLifecycleMetrics,
  terminalFailureRate,
} from "../src/lib/engagement/lifecycleMetrics.js";
import {
  lifecycleRunRedisKey,
  readLifecycleRunTelemetry,
} from "../src/lib/engagement/lifecycle.runTelemetry.js";
import {
  runLifecycleJob,
  runTrackedLifecycleJob,
} from "../src/lib/engagement/lifecycle.runner.js";
import { STALE_SENDING_AFTER_MINUTES } from "../src/lib/engagement/lifecycle.messaging.js";
import type { LifecycleDispatchSummary } from "../src/lib/engagement/lifecycle.messaging.js";
import { createTestUser } from "./helpers/factories.js";

const app: Express = buildApp();
const STAMP = `${Date.now()}-${Math.floor(Math.random() * 100_000)}`;
const userIds: string[] = [];
const staffTokens = new Map<string, string>();
let phoneSeq = 0;

async function makeStaff(role: string): Promise<string> {
  phoneSeq += 1;
  const created = await prisma.user.create({
    data: {
      email: `lifecycle-metrics-${role.toLowerCase()}-${STAMP}@test.et`,
      phone: `+2519${String(10_000_000 + phoneSeq)}${String(
        (Date.now() + phoneSeq) % 1000,
      ).padStart(3, "0")}`.slice(0, 13),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: role,
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  userIds.push(created.id);
  const session = await createAuthTokens(
    { id: created.id, role: "CLIENT", ucid: null, staffRole: role },
    ["pwd"],
  );
  staffTokens.set(role, session.accessToken);
  return created.id;
}

function getMetrics(role?: string) {
  const req = request(app).get("/api/v1/admin/lifecycle/metrics");
  if (role) req.set("Authorization", `Bearer ${staffTokens.get(role)}`);
  return req;
}

async function clearRunTelemetry(): Promise<void> {
  await redis.del(
    lifecycleRunRedisKey("lifecycle-scan"),
    lifecycleRunRedisKey("lifecycle-dispatch"),
  );
}

async function cleanupUsers(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await prisma.notificationPreference.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.messageSend.deleteMany({ where: { userId: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function setUpdatedAt(id: string, at: Date): Promise<void> {
  const utc = at.toISOString().replace("T", " ").slice(0, 23);
  await prisma.$executeRaw`
    UPDATE "MessageSend" SET "updatedAt" = ${utc}::timestamp
    WHERE id = ${id}
  `;
}

async function sendRow(
  userId: string,
  suffix: string,
  overrides: {
    status: "SENDING" | "SENT" | "FAILED" | "SKIPPED";
    templateKey: string;
    channel: "IN_APP" | "TELEGRAM" | "EMAIL" | "SMS";
    category?: "SERVICE" | "PROMOTIONAL";
    providerMessageId?: string | null;
    failureReason?: string | null;
    skipReason?: string | null;
    sentAt?: Date | null;
    updatedAt?: Date;
  },
) {
  const row = await prisma.messageSend.create({
    data: {
      userId,
      role: "CLIENT",
      dedupeKey: `lifecycle:v1:${userId}:CLIENT:${suffix}`,
      templateKey: overrides.templateKey,
      stage: "ONBOARDING",
      category: overrides.category ?? "SERVICE",
      channel: overrides.channel,
      status: overrides.status,
      requestedLocale: "en",
      locale: "en",
      attemptCount: overrides.status === "SENDING" ? 0 : 1,
      providerMessageId: overrides.providerMessageId ?? null,
      failureReason: overrides.failureReason ?? null,
      skipReason: overrides.skipReason ?? null,
      sentAt: overrides.sentAt ?? null,
    },
  });
  if (overrides.updatedAt) {
    await setUpdatedAt(row.id, overrides.updatedAt);
  }
  return row;
}

beforeAll(async () => {
  for (const role of [
    "SUPER_ADMIN",
    "ADMIN",
    "FINANCE_ADMIN",
    "OPERATIONS_ADMIN",
    "SUPPORT",
  ]) {
    await makeStaff(role);
  }
  await clearRunTelemetry();
});

afterEach(async () => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
  vi.restoreAllMocks();
});

afterAll(async () => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
  await clearRunTelemetry();
  await cleanupUsers(userIds.splice(0, userIds.length));
  await prisma.$disconnect();
});

describe("GET /api/v1/admin/lifecycle/metrics", () => {
  it("is gated on engagement.view and returns the aggregate shape", async () => {
    for (const role of ["SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN"]) {
      const res = await getMetrics(role);
      expect(res.status).toBe(200);
      expect(
        res.body.sends.failureRate === null ||
          typeof res.body.sends.failureRate === "number",
      ).toBe(true);
      expect(res.body).toMatchObject({
        sends: {
          total: expect.any(Number),
          byStatus: {
            SENDING: expect.any(Number),
            SENT: expect.any(Number),
            FAILED: expect.any(Number),
            SKIPPED: expect.any(Number),
          },
          byTemplate: expect.any(Object),
          byChannel: {
            IN_APP: expect.any(Number),
            TELEGRAM: expect.any(Number),
            EMAIL: expect.any(Number),
            SMS: expect.any(Number),
          },
        },
        staleSending: {
          count: expect.any(Number),
          thresholdMinutes: STALE_SENDING_AFTER_MINUTES,
          cutoff: expect.any(String),
        },
        optOut: {
          eligibleMembers: expect.any(Number),
          lifecycleMuted: { count: expect.any(Number) },
          emailBroadcastOptOut: { count: expect.any(Number) },
        },
        runs: {
          readOk: true,
          scan: null,
          dispatch: null,
        },
      });
    }
    for (const role of ["OPERATIONS_ADMIN", "SUPPORT"]) {
      const res = await getMetrics(role);
      expect(res.status).toBe(403);
    }
    const anonymous = await getMetrics();
    expect(anonymous.status).toBe(401);
  });

  it("counts sends, opt-outs, stale rows and never leaks per-member data", async () => {
    const NOW = new Date();
    const cutoff = NOW.getTime() - STALE_SENDING_AFTER_MINUTES * 60_000;
    const localUserIds: string[] = [];
    await clearRunTelemetry();
    try {
      const baseline = await computeLifecycleMetrics({ now: NOW });

      const eligible = await createTestUser(prisma, { role: "CLIENT" });
      const mutedMember = await createTestUser(prisma, { role: "FREELANCER" });
      const broadcastMember = await createTestUser(prisma, { role: "CLIENT" });
      const staff = await prisma.user.create({
        data: {
          email: `metrics-ineligible-${STAMP}@test.et`,
          phone: `+2519${String(10_000_000 + ++phoneSeq)}${String(
            (Date.now() + phoneSeq) % 1000,
          ).padStart(3, "0")}`.slice(0, 13),
          passwordHash: "not-a-real-hash",
          role: "CLIENT",
          staffRole: "SUPPORT",
          wallet: { create: { balanceMinor: 0 } },
        } as never,
      });
      localUserIds.push(eligible.id, mutedMember.id, broadcastMember.id, staff.id);

      const providerSecret = `provider-secret-${STAMP}`;
      const failureSecret = `failure-secret-${STAMP}`;
      const dedupeSecret = `dedupe-secret-${STAMP}`;
      const rows = [
        await sendRow(eligible.id, `${dedupeSecret}-sent`, {
          status: "SENT",
          templateKey: "onboarding.client",
          channel: "EMAIL",
          providerMessageId: providerSecret,
          sentAt: NOW,
        }),
        await sendRow(eligible.id, `${dedupeSecret}-failed`, {
          status: "FAILED",
          templateKey: "onboarding.client",
          channel: "EMAIL",
          failureReason: failureSecret,
        }),
        await sendRow(eligible.id, `${dedupeSecret}-dry`, {
          status: "SKIPPED",
          templateKey: "dormant.client",
          channel: "EMAIL",
          category: "PROMOTIONAL",
          skipReason: "dry_run",
        }),
        // One millisecond past the cutoff: stale.
        await sendRow(eligible.id, `${dedupeSecret}-stale`, {
          status: "SENDING",
          templateKey: "dormant.freelancer",
          channel: "TELEGRAM",
          category: "PROMOTIONAL",
          updatedAt: new Date(cutoff - 1),
        }),
        // Exactly at the cutoff: the reaper uses `<`, so this is not stale.
        await sendRow(eligible.id, `${dedupeSecret}-boundary`, {
          status: "SENDING",
          templateKey: "onboarding.freelancer",
          channel: "IN_APP",
          updatedAt: new Date(cutoff),
        }),
      ];

      await prisma.notificationPreference.create({
        data: {
          userId: mutedMember.id,
          lifecycleMutedAt: NOW,
          lifecycleUpdatedAt: NOW,
        },
      });
      await prisma.user.update({
        where: { id: broadcastMember.id },
        data: { emailBroadcastOptOutAt: NOW },
      });
      // Ineligible staff opt-out state must not move the member counts.
      await prisma.notificationPreference.create({
        data: { userId: staff.id, lifecycleMutedAt: NOW },
      });
      await prisma.user.update({
        where: { id: staff.id },
        data: { emailBroadcastOptOutAt: NOW },
      });

      const after = await computeLifecycleMetrics({ now: NOW });

      expect(after.sends.total - baseline.sends.total).toBe(rows.length);
      for (const status of ["SENDING", "SENT", "FAILED", "SKIPPED"] as const) {
        const expected =
          rows.filter((row) => row.status === status).length;
        expect(after.sends.byStatus[status] - baseline.sends.byStatus[status]).toBe(
          expected,
        );
      }
      expect(
        (after.sends.byChannel.EMAIL ?? 0) - (baseline.sends.byChannel.EMAIL ?? 0),
      ).toBe(3);
      expect(
        (after.sends.byChannel.TELEGRAM ?? 0) -
          (baseline.sends.byChannel.TELEGRAM ?? 0),
      ).toBe(1);
      expect(
        (after.sends.byChannel.IN_APP ?? 0) - (baseline.sends.byChannel.IN_APP ?? 0),
      ).toBe(1);
      expect(
        (after.sends.byTemplate["onboarding.client"] ?? 0) -
          (baseline.sends.byTemplate["onboarding.client"] ?? 0),
      ).toBe(2);
      expect(
        (after.sends.byTemplate["dormant.client"] ?? 0) -
          (baseline.sends.byTemplate["dormant.client"] ?? 0),
      ).toBe(1);
      expect(after.sends.failed - baseline.sends.failed).toBe(1);
      expect(after.sends.sent - baseline.sends.sent).toBe(1);
      // SKIPPED/SENDING rows are not in the terminal denominator.
      expect(after.sends.failureRate).toBe(
        terminalFailureRate(after.sends.sent, after.sends.failed),
      );
      expect(after.staleSending.count - baseline.staleSending.count).toBe(1);
      expect(after.staleSending.thresholdMinutes).toBe(30);
      expect(after.optOut.eligibleMembers - baseline.optOut.eligibleMembers).toBe(
        3,
      );
      expect(
        after.optOut.lifecycleMuted.count - baseline.optOut.lifecycleMuted.count,
      ).toBe(1);
      expect(
        after.optOut.emailBroadcastOptOut.count -
          baseline.optOut.emailBroadcastOptOut.count,
      ).toBe(1);
      expect(after.optOut.lifecycleMuted.rate).toBe(
        after.optOut.eligibleMembers > 0
          ? after.optOut.lifecycleMuted.count / after.optOut.eligibleMembers
          : null,
      );
      expect(after.optOut.emailBroadcastOptOut.rate).toBe(
        after.optOut.eligibleMembers > 0
          ? after.optOut.emailBroadcastOptOut.count /
              after.optOut.eligibleMembers
          : null,
      );

      const res = await getMetrics("FINANCE_ADMIN");
      expect(res.status).toBe(200);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain(eligible.id);
      expect(serialized).not.toContain(eligible.email);
      expect(serialized).not.toContain(mutedMember.id);
      expect(serialized).not.toContain(providerSecret);
      expect(serialized).not.toContain(failureSecret);
      expect(serialized).not.toContain(dedupeSecret);
      expect(serialized).not.toContain(staff.id);
    } finally {
      await cleanupUsers(localUserIds);
      await clearRunTelemetry();
    }
  }, 60_000);

  it("returns an explicit 503 when the aggregate query fails", async () => {
    // Rename the table so the real Prisma aggregate fails exactly as it would
    // during a database problem, then put it back before any later suite.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "MessageSend" RENAME TO "MessageSend_metrics_tmp"`,
    );
    try {
      const res = await getMetrics("SUPER_ADMIN");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: "LIFECYCLE_METRICS_UNAVAILABLE" });
    } finally {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "MessageSend_metrics_tmp" RENAME TO "MessageSend"`,
      );
    }
  });
});

describe("lifecycle run telemetry", () => {
  const dummyDispatch: LifecycleDispatchSummary = {
    enabled: true,
    dryRun: false,
    journeysScanned: 4,
    candidates: 2,
    sent: 1,
    wouldSend: 0,
    failed: 1,
    deferred: 0,
    skipped: 1,
    notAllowlisted: 0,
    templateDisabled: 0,
    staleReaped: 2,
    errors: 0,
    paused: false,
    controlReadFailed: false,
    skippedByReason: { DUPLICATE: 1 },
  };

  it("distinguishes never-run from an unreadable Redis and records ok/failed runs", async () => {
    await clearRunTelemetry();
    try {
      const never = await readLifecycleRunTelemetry();
      expect(never).toEqual({ readOk: true, scan: null, dispatch: null });

      const tick = vi
        .fn<() => Date>()
        .mockReturnValueOnce(new Date("2026-12-15T10:00:00.000Z"))
        .mockReturnValueOnce(new Date("2026-12-15T10:00:05.000Z"));
      const result = await runTrackedLifecycleJob(
        "lifecycle-dispatch",
        async () => dummyDispatch,
        tick,
      );
      expect(result).toBe(dummyDispatch);

      const afterSuccess = await readLifecycleRunTelemetry();
      expect(afterSuccess.readOk).toBe(true);
      expect(afterSuccess.scan).toBeNull();
      expect(afterSuccess.dispatch).toEqual({
        jobName: "lifecycle-dispatch",
        startedAt: "2026-12-15T10:00:00.000Z",
        finishedAt: "2026-12-15T10:00:05.000Z",
        ok: true,
        summary: {
          job: "lifecycle-dispatch",
          enabled: true,
          dryRun: false,
          paused: false,
          controlReadFailed: false,
          journeysScanned: 4,
          candidates: 2,
          sent: 1,
          wouldSend: 0,
          failed: 1,
          deferred: 0,
          skipped: 1,
          notAllowlisted: 0,
          templateDisabled: 0,
          staleReaped: 2,
          errors: 0,
          skippedByReason: { DUPLICATE: 1 },
        },
      });

      await expect(
        runTrackedLifecycleJob("lifecycle-scan", async () => {
          throw new Error("simulated scan failure");
        }),
      ).rejects.toThrow("simulated scan failure");
      const afterFailure = await readLifecycleRunTelemetry();
      expect(afterFailure.readOk).toBe(true);
      expect(afterFailure.scan).toMatchObject({
        jobName: "lifecycle-scan",
        ok: false,
        summary: null,
      });

      const unavailable = await readLifecycleRunTelemetry({
        read: async () => {
          throw new Error("simulated redis outage");
        },
      });
      expect(unavailable).toEqual({
        readOk: false,
        scan: null,
        dispatch: null,
      });
      const metrics = await computeLifecycleMetrics({
        readRuns: async () => unavailable,
      });
      expect(metrics.runs).toEqual({
        readOk: false,
        scan: null,
        dispatch: null,
      });
    } finally {
      await clearRunTelemetry();
    }
  });

  it("records a disabled dispatch tick's clean early return as a successful run", async () => {
    await clearRunTelemetry();
    try {
      Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
      const summary = await runLifecycleJob("lifecycle-dispatch");
      expect(summary.enabled).toBe(false);
      const telemetry = await readLifecycleRunTelemetry();
      expect(telemetry.readOk).toBe(true);
      expect(telemetry.dispatch).toMatchObject({
        jobName: "lifecycle-dispatch",
        ok: true,
        summary: {
          job: "lifecycle-dispatch",
          enabled: false,
          paused: false,
          sent: 0,
          wouldSend: 0,
        },
      });
    } finally {
      Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
      await clearRunTelemetry();
    }
  }, 60_000);
});
