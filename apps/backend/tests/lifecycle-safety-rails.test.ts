// Step 5 safety rails against a real Postgres, with the delivery channels
// mocked:
//   * 5.1 dry run: full pipeline, SKIPPED/dry_run rows under the separate
//     `dryrun:` namespace, no delivery, no allowance spent, real send after.
//   * 5.2 allowlist: checked before the gates, no row/allowance for excluded.
//   * 5.3 runtime controls: audited global pause, per-template disable, and
//     fail-closed when the control table cannot be read.
//   * 5.4 stale-SENDING reaper: older than 30 minutes -> FAILED "stale" with
//     an alert; exactly 30 minutes stays SENDING; runs even with switch off.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sendEmailMock = vi.hoisted(() => vi.fn());
const sendTelegramMock = vi.hoisted(() =>
  vi.fn(async () => ({ sent: true, messageId: "mock-telegram" })),
);
const sendToUserMock = vi.hoisted(() => vi.fn());
const notifyStaffMock = vi.hoisted(() => vi.fn(async () => 1));

vi.mock("../src/lib/email/email.service.js", () => ({
  sendEmail: sendEmailMock,
}));
vi.mock("../src/modules/notifications/telegram.client.js", () => ({
  sendTelegramMessage: sendTelegramMock,
}));
vi.mock("../src/lib/socket.js", () => ({
  sendToUser: sendToUserMock,
}));
vi.mock("../src/lib/staffAlerts.js", () => ({
  notifyStaffOfEvent: notifyStaffMock,
}));

import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { logger } from "../src/lib/logger.js";
import { env } from "../src/config/env.js";
import {
  STALE_SENDING_AFTER_MINUTES,
  dispatchLifecycleMessages,
} from "../src/lib/engagement/lifecycle.messaging.js";
import {
  LIFECYCLE_CONTROL_CACHE_TTL_MS,
  LifecycleTemplateNotFoundError,
  clearLifecycleControlsCache,
  readLifecycleControls,
  setLifecycleGlobalPause,
  setLifecycleTemplateDisabled,
} from "../src/lib/engagement/lifecycle.controls.js";
import { createTestUser } from "./helpers/factories.js";

const NOW = new Date("2026-12-15T12:00:00.000Z"); // 15:00 in Addis Ababa: not quiet
const OLD = new Date("2026-10-01T00:00:00.000Z");

interface Scope {
  userIds: string[];
  controlKeys: string[];
}

function newScope(): Scope {
  return { userIds: [], controlKeys: [] };
}

async function member(data: Parameters<typeof createTestUser>[1] = {}) {
  return createTestUser(prisma, data);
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

async function onboardingRow(userId: string) {
  await prisma.userLifecycle.create({
    data: {
      userId,
      role: "CLIENT",
      stage: "ONBOARDING",
      stageChangedAt: OLD,
      lastActiveAt: OLD,
    },
  });
  await prisma.engagementEvent.create({
    data: {
      userId,
      role: "CLIENT",
      eventName: "profile.updated",
      occurredAt: OLD,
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
  if (ids.length > 0) {
    await prisma.messageSend.deleteMany({ where: { userId: { in: ids } } });
    await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
    await prisma.engagementEvent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userLifecycle.deleteMany({ where: { userId: { in: ids } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    for (const id of ids) await redis.del(`lifecycle:send-lock:${id}`);
  }
  if (scope.controlKeys.length > 0) {
    await prisma.lifecycleControl.deleteMany({
      where: { key: { in: scope.controlKeys } },
    });
  }
  clearLifecycleControlsCache();
}

beforeAll(() => {
  Object.assign(env, {
    LIFECYCLE_MESSAGING_ENABLED: true,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
  });
});

beforeEach(() => {
  clearLifecycleControlsCache();
  Object.assign(env, {
    LIFECYCLE_MESSAGING_ENABLED: true,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
  });
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "mock-email" });
  sendTelegramMock.mockClear();
  sendToUserMock.mockClear();
  notifyStaffMock.mockReset();
  notifyStaffMock.mockResolvedValue(1);
});

afterEach(() => {
  clearLifecycleControlsCache();
});

afterAll(async () => {
  Object.assign(env, {
    LIFECYCLE_MESSAGING_ENABLED: false,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
  });
  // Safety net: if a fail-closed test died mid-rename, put the table back.
  await prisma.$executeRawUnsafe(
    `DO $$ BEGIN
       IF to_regclass('"LifecycleControl_tmp"') IS NOT NULL
          AND to_regclass('"LifecycleControl"') IS NULL THEN
         ALTER TABLE "LifecycleControl_tmp" RENAME TO "LifecycleControl";
       END IF;
     END $$;`,
  );
  await prisma.$disconnect();
});

// === 5.1 DRY RUN ========================================================

describe("5.1 dry run", () => {
  it("runs the full pipeline and writes SKIPPED/dry_run rows under dryrun: without delivering", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));
      Object.assign(env, { LIFECYCLE_DRY_RUN: true });

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.enabled).toBe(true);
      expect(summary.dryRun).toBe(true);
      expect(summary.sent).toBe(0);
      expect(summary.wouldSend).toBe(1);
      expect(sendEmailMock).not.toHaveBeenCalled();
      expect(sendTelegramMock).not.toHaveBeenCalled();

      const rows = await prisma.messageSend.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.dedupeKey).toBe(`dryrun:lifecycle:v1:${user.id}:CLIENT:dormant`);
      expect(row.status).toBe("SKIPPED");
      expect(row.skipReason).toBe("dry_run");
      expect(row.sentAt).toBeNull();
      expect(row.failureReason).toBeNull();
      expect(row.providerMessageId).toBeNull();
      expect(row.attemptCount).toBe(0);
      expect(row.channel).toBe("EMAIL");
      expect(row.templateKey).toBe("dormant.client");

      // No allowance is spent: no lapse count, no lastMessageAt.
      const lifecycle = await prisma.userLifecycle.findFirstOrThrow({
        where: { userId: user.id, role: "CLIENT" },
      });
      expect(lifecycle.lastMessageAt).toBeNull();
      expect(lifecycle.lapseMessageCount).toBe(0);

      // Repeating the tick is deduped inside the dryrun namespace and does
      // not advance to the next message in the sequence.
      const second = await dispatchLifecycleMessages(NOW);
      expect(second.wouldSend).toBe(0);
      expect(second.skippedByReason.DUPLICATE).toBe(1);
      expect(second.skippedByReason.RATE_LIMITED).toBe(1);
      expect(await prisma.messageSend.count({ where: { userId: user.id } })).toBe(1);
      expect(sendEmailMock).not.toHaveBeenCalled();
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("keeps applying the gates in dry run: a gate-rejected member gets no row and no wouldSend", async () => {
    const scope = newScope();
    try {
      const user = await member({
        role: "CLIENT",
        emailBroadcastOptOutAt: new Date("2026-02-01T00:00:00.000Z"),
      });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));
      Object.assign(env, { LIFECYCLE_DRY_RUN: true });

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.dryRun).toBe(true);
      expect(summary.sent).toBe(0);
      expect(summary.wouldSend).toBe(0);
      expect(summary.skipped).toBe(1);
      expect(summary.skippedByReason.PROMOTIONAL_OPT_OUT).toBe(1);
      expect(await prisma.messageSend.count({ where: { userId: user.id } })).toBe(0);
      expect(sendEmailMock).not.toHaveBeenCalled();
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("a dry-run row never blocks the real send once dry run is turned off", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));

      Object.assign(env, { LIFECYCLE_DRY_RUN: true });
      const dryRun = await dispatchLifecycleMessages(NOW);
      expect(dryRun.wouldSend).toBe(1);
      expect(sendEmailMock).not.toHaveBeenCalled();

      Object.assign(env, { LIFECYCLE_DRY_RUN: false });
      const real = await dispatchLifecycleMessages(NOW);
      expect(real.dryRun).toBe(false);
      expect(real.sent).toBe(1);
      expect(real.wouldSend).toBe(0);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);

      const baseKey = `lifecycle:v1:${user.id}:CLIENT:dormant`;
      const rows = await prisma.messageSend.findMany({
        where: { userId: user.id },
        orderBy: { status: "asc" },
      });
      expect(rows).toHaveLength(2);
      const dryRow = rows.find((row) => row.dedupeKey.startsWith("dryrun:"));
      const realRow = rows.find((row) => row.dedupeKey === baseKey);
      expect(dryRow?.status).toBe("SKIPPED");
      expect(dryRow?.dedupeKey).toBe(`dryrun:${baseKey}`);
      expect(realRow?.status).toBe("SENT");
      expect(realRow?.sentAt).not.toBeNull();

      const lifecycle = await prisma.userLifecycle.findFirstOrThrow({
        where: { userId: user.id, role: "CLIENT" },
      });
      expect(lifecycle.lastMessageAt).not.toBeNull();
      expect(lifecycle.lapseMessageCount).toBe(1);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);
});

// === 5.2 ALLOWLIST ======================================================

describe("5.2 rollout allowlist", () => {
  it("checks the allowlist before the gates: excluded member gets no row and no gate reason", async () => {
    const scope = newScope();
    try {
      const allowed = await member({ role: "CLIENT" });
      // The excluded member would FAIL the promotional opt-out gate if the
      // gates ran first. The allowlist check must run before the gates, so it
      // is counted as notAllowlisted and no gate reason is recorded.
      const excluded = await member({
        role: "CLIENT",
        emailBroadcastOptOutAt: new Date("2026-02-01T00:00:00.000Z"),
      });
      scope.userIds.push(allowed.id, excluded.id);
      await dormantRow(allowed.id);
      await dormantRow(excluded.id);
      await consent(allowed.id, true, new Date("2026-01-01T00:00:00.000Z"));
      await consent(excluded.id, true, new Date("2026-01-01T00:00:00.000Z"));

      Object.assign(env, { LIFECYCLE_ALLOWLIST_USER_IDS: [allowed.id] });
      const summary = await dispatchLifecycleMessages(NOW);

      expect(summary.enabled).toBe(true);
      expect(summary.dryRun).toBe(false);
      expect(summary.sent).toBe(1);
      expect(summary.notAllowlisted).toBe(1);
      expect(summary.skipped).toBe(1);
      expect(summary.skippedByReason.PROMOTIONAL_OPT_OUT).toBeUndefined();
      expect(summary.skippedByReason.NO_MARKETING_CONSENT).toBeUndefined();
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
      expect(sendEmailMock.mock.calls[0][0].to).toBe(allowed.email);

      const allowedRows = await prisma.messageSend.findMany({
        where: { userId: allowed.id },
      });
      expect(allowedRows).toHaveLength(1);
      expect(allowedRows[0].status).toBe("SENT");

      expect(
        await prisma.messageSend.count({ where: { userId: excluded.id } }),
      ).toBe(0);
      const excludedLifecycle = await prisma.userLifecycle.findFirstOrThrow({
        where: { userId: excluded.id, role: "CLIENT" },
      });
      expect(excludedLifecycle.lastMessageAt).toBeNull();
      expect(excludedLifecycle.lapseMessageCount).toBe(0);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("treats an empty allowlist as everyone", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));
      Object.assign(env, { LIFECYCLE_ALLOWLIST_USER_IDS: [] });

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.sent).toBe(1);
      expect(summary.notAllowlisted).toBe(0);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);
});

// === 5.3 RUNTIME CONTROLS ===============================================

describe("5.3 runtime pause and per-template disable", () => {
  it("audits a global pause (who/when/why), stops sends, and resumes", async () => {
    const scope = newScope();
    try {
      const actor = await member({ role: "CLIENT" });
      const target = await member({ role: "CLIENT" });
      scope.userIds.push(actor.id, target.id);
      await dormantRow(target.id);
      await consent(target.id, true, new Date("2026-01-01T00:00:00.000Z"));
      scope.controlKeys.push("global");

      // Populate the short cache first: the write must invalidate it.
      const before = await readLifecycleControls();
      expect(before.readOk).toBe(true);
      expect(before.globalPaused).toBe(false);

      const paused = await setLifecycleGlobalPause({
        paused: true,
        reason: "Pause for incident drill",
        actorUserId: actor.id,
        actorRole: "SUPER_ADMIN",
        requestId: "req-lifecycle-pause-1",
        ipAddress: "127.0.0.1",
      });
      expect(paused.disabled).toBe(true);
      expect(paused.disabledAt).not.toBeNull();
      expect(paused.disabledByUserId).toBe(actor.id);
      expect(paused.reason).toBe("Pause for incident drill");

      const audit = await prisma.auditLog.findFirst({
        where: {
          eventType: "LIFECYCLE_CONTROL_DISABLED",
          entityType: "LifecycleControl",
          entityId: "global",
          userId: actor.id,
        },
      });
      expect(audit).not.toBeNull();
      expect(audit!.actorRole).toBe("SUPER_ADMIN");
      expect(audit!.action).toBe("LIFECYCLE_CONTROL_DISABLED");
      expect(audit!.requestId).toBe("req-lifecycle-pause-1");
      expect(audit!.ipAddress).toBe("127.0.0.1");
      expect(audit!.metadata).toMatchObject({
        key: "global",
        reason: "Pause for incident drill",
      });
      expect(audit!.previousState).toMatchObject({ disabled: false });
      expect(audit!.newState).toMatchObject({
        disabled: true,
        disabledByUserId: actor.id,
        reason: "Pause for incident drill",
      });

      const pausedSummary = await dispatchLifecycleMessages(NOW);
      expect(pausedSummary.paused).toBe(true);
      expect(pausedSummary.controlReadFailed).toBe(false);
      expect(pausedSummary.sent).toBe(0);
      expect(pausedSummary.candidates).toBe(0);
      expect(sendEmailMock).not.toHaveBeenCalled();
      expect(await prisma.messageSend.count({ where: { userId: target.id } })).toBe(0);

      const resumed = await setLifecycleGlobalPause({
        paused: false,
        reason: "Incident resolved",
        actorUserId: actor.id,
        actorRole: "SUPER_ADMIN",
        requestId: "req-lifecycle-resume-1",
      });
      expect(resumed.disabled).toBe(false);
      expect(resumed.disabledAt).toBeNull();
      expect(resumed.disabledByUserId).toBe(actor.id);
      expect(resumed.reason).toBe("Incident resolved");

      const enabledAudit = await prisma.auditLog.findFirst({
        where: {
          eventType: "LIFECYCLE_CONTROL_ENABLED",
          entityType: "LifecycleControl",
          entityId: "global",
          userId: actor.id,
        },
      });
      expect(enabledAudit).not.toBeNull();
      expect(enabledAudit!.newState).toMatchObject({
        disabled: false,
        reason: "Incident resolved",
      });

      const liveSummary = await dispatchLifecycleMessages(NOW);
      expect(liveSummary.paused).toBe(false);
      expect(liveSummary.sent).toBe(1);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("fails closed when the runtime control state cannot be read", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      await dormantRow(user.id);
      await consent(user.id, true, new Date("2026-01-01T00:00:00.000Z"));

      const errorSpy = vi.spyOn(logger, "error");
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "LifecycleControl" RENAME TO "LifecycleControl_tmp"`,
      );
      try {
        clearLifecycleControlsCache();
        const summary = await dispatchLifecycleMessages(NOW);
        expect(summary.controlReadFailed).toBe(true);
        expect(summary.paused).toBe(false);
        expect(summary.sent).toBe(0);
        expect(summary.journeysScanned).toBe(0);
        expect(sendEmailMock).not.toHaveBeenCalled();
        expect(
          await prisma.messageSend.count({ where: { userId: user.id } }),
        ).toBe(0);
        expect(
          errorSpy.mock.calls.some(
            (call) =>
              typeof call[0] === "object" &&
              call[0] !== null &&
              (call[0] as Record<string, unknown>).alert ===
                "lifecycle-control-read-failed",
          ),
        ).toBe(true);
      } finally {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "LifecycleControl_tmp" RENAME TO "LifecycleControl"`,
        );
        clearLifecycleControlsCache();
        errorSpy.mockRestore();
      }
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("disables one template and leaves others sending, with an audit row", async () => {
    const scope = newScope();
    try {
      const actor = await member({ role: "CLIENT" });
      const onboarding = await member({ role: "CLIENT", profileCompleteness: 50 });
      const dormant = await member({ role: "CLIENT" });
      scope.userIds.push(actor.id, onboarding.id, dormant.id);
      await onboardingRow(onboarding.id);
      await dormantRow(dormant.id);
      await consent(dormant.id, true, new Date("2026-01-01T00:00:00.000Z"));
      scope.controlKeys.push("template:dormant.client");

      await setLifecycleTemplateDisabled({
        templateKey: "dormant.client",
        disabled: true,
        reason: "Review win-back copy",
        actorUserId: actor.id,
        actorRole: "SUPER_ADMIN",
      });

      const audit = await prisma.auditLog.findFirst({
        where: {
          eventType: "LIFECYCLE_CONTROL_DISABLED",
          entityType: "LifecycleControl",
          entityId: "template:dormant.client",
          userId: actor.id,
        },
      });
      expect(audit).not.toBeNull();

      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.templateDisabled).toBe(1);
      expect(summary.sent).toBe(1);
      expect(sendEmailMock).toHaveBeenCalledTimes(1);
      expect(sendEmailMock.mock.calls[0][0].to).toBe(onboarding.email);
      expect(
        await prisma.messageSend.count({ where: { userId: dormant.id } }),
      ).toBe(0);
      const onboardingRowSent = await prisma.messageSend.findFirstOrThrow({
        where: { userId: onboarding.id },
      });
      expect(onboardingRowSent.templateKey).toBe("onboarding.client");

      // Re-enabling the template lets the dormant message through.
      await setLifecycleTemplateDisabled({
        templateKey: "dormant.client",
        disabled: false,
        reason: "Copy approved",
        actorUserId: actor.id,
        actorRole: "SUPER_ADMIN",
      });
      const after = await dispatchLifecycleMessages(NOW);
      expect(after.sent).toBe(1);
      const dormantSend = await prisma.messageSend.findFirstOrThrow({
        where: { userId: dormant.id },
      });
      expect(dormantSend.templateKey).toBe("dormant.client");
      expect(dormantSend.status).toBe("SENT");
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("rejects an unknown template key without writing a control or audit row", async () => {
    const scope = newScope();
    try {
      const actor = await member({ role: "CLIENT" });
      scope.userIds.push(actor.id);
      await expect(
        setLifecycleTemplateDisabled({
          templateKey: "not-a-template",
          disabled: true,
          reason: "Typo test",
          actorUserId: actor.id,
        }),
      ).rejects.toBeInstanceOf(LifecycleTemplateNotFoundError);
      expect(
        await prisma.lifecycleControl.count({ where: { key: "template:not-a-template" } }),
      ).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: { userId: actor.id, entityType: "LifecycleControl" },
        }),
      ).toBe(0);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("uses a short cache for control reads", async () => {
    expect(LIFECYCLE_CONTROL_CACHE_TTL_MS).toBeLessThanOrEqual(10_000);
    const scope = newScope();
    try {
      const actor = await member({ role: "CLIENT" });
      scope.userIds.push(actor.id);
      scope.controlKeys.push("global");

      const first = await readLifecycleControls({ now: NOW, nowMs: 1_000 });
      expect(first.readOk).toBe(true);
      expect(first.globalPaused).toBe(false);

      // Written directly to Postgres, bypassing the cache invalidation: the
      // cached answer still stands until the short TTL expires.
      await prisma.lifecycleControl.create({
        data: { key: "global", disabledAt: NOW, disabledByUserId: actor.id, reason: "direct" },
      });
      const cached = await readLifecycleControls({ now: NOW, nowMs: 2_000 });
      expect(cached.globalPaused).toBe(false);

      const afterTtl = await readLifecycleControls({
        now: NOW,
        nowMs: 1_000 + LIFECYCLE_CONTROL_CACHE_TTL_MS,
      });
      expect(afterTtl.globalPaused).toBe(true);
    } finally {
      await cleanup(scope);
    }
  }, 60_000);
});

// === 5.4 STALE SENDING REAPER ===========================================

describe("5.4 stale-SENDING reaper", () => {
  async function sendRow(userId: string, suffix: string, status: "SENDING" | "SENT") {
    return prisma.messageSend.create({
      data: {
        userId,
        role: "CLIENT",
        dedupeKey: `lifecycle:v1:${userId}:CLIENT:${suffix}`,
        templateKey: "dormant.client",
        stage: "DORMANT",
        category: "PROMOTIONAL",
        channel: "EMAIL",
        status,
        requestedLocale: "en",
        locale: "en",
      },
    });
  }

  // @updatedAt is maintained by Prisma, so the age is set with raw SQL. Send
  // the timestamp as a tz-free string cast to `timestamp` (the column type)
  // so the DB session timezone cannot shift it.
  async function setUpdatedAt(id: string, at: Date) {
    const utc = at.toISOString().replace("T", " ").slice(0, 23);
    await prisma.$executeRaw`
      UPDATE "MessageSend" SET "updatedAt" = ${utc}::timestamp
      WHERE id = ${id}
    `;
  }

  it("marks SENDING older than 30 minutes FAILED stale, leaves exactly 30 minutes alone, and alerts", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);

      const stale = await sendRow(user.id, "stale");
      const boundary = await sendRow(user.id, "boundary");
      const fresh = await sendRow(user.id, "fresh");
      const cutoffMs = NOW.getTime() - STALE_SENDING_AFTER_MINUTES * 60_000;
      await setUpdatedAt(stale.id, new Date(cutoffMs - 60_000));
      await setUpdatedAt(boundary.id, new Date(cutoffMs));
      await setUpdatedAt(fresh.id, new Date(cutoffMs + 60_000));

      const errorSpy = vi.spyOn(logger, "error");
      try {
        const summary = await dispatchLifecycleMessages(NOW);
        expect(summary.staleReaped).toBeGreaterThanOrEqual(1);

        const staleAfter = await prisma.messageSend.findUniqueOrThrow({
          where: { id: stale.id },
        });
        expect(staleAfter.status).toBe("FAILED");
        expect(staleAfter.failureReason).toBe("stale");
        expect(staleAfter.sentAt).toBeNull();

        const boundaryAfter = await prisma.messageSend.findUniqueOrThrow({
          where: { id: boundary.id },
        });
        expect(boundaryAfter.status).toBe("SENDING");
        expect(boundaryAfter.failureReason).toBeNull();

        const freshAfter = await prisma.messageSend.findUniqueOrThrow({
          where: { id: fresh.id },
        });
        expect(freshAfter.status).toBe("SENDING");

        expect(
          errorSpy.mock.calls.some(
            (call) =>
              typeof call[0] === "object" &&
              call[0] !== null &&
              (call[0] as Record<string, unknown>).alert ===
                "lifecycle-stale-sending" &&
              typeof (call[0] as Record<string, unknown>).count === "number" &&
              ((call[0] as Record<string, unknown>).count as number) >= 1,
          ),
        ).toBe(true);
        expect(notifyStaffMock).toHaveBeenCalledTimes(1);
        expect(notifyStaffMock.mock.calls[0][0]).toMatchObject({
          eventType: "lifecycle-stale-sending",
        });
      } finally {
        errorSpy.mockRestore();
      }
    } finally {
      await cleanup(scope);
    }
  }, 60_000);

  it("reaps stale rows even when the env switch is off, and does not alert when there is nothing stale", async () => {
    const scope = newScope();
    try {
      const user = await member({ role: "CLIENT" });
      scope.userIds.push(user.id);
      const stale = await sendRow(user.id, "stale-off");
      await setUpdatedAt(
        stale.id,
        new Date(NOW.getTime() - (STALE_SENDING_AFTER_MINUTES + 1) * 60_000),
      );

      Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
      const summary = await dispatchLifecycleMessages(NOW);
      expect(summary.enabled).toBe(false);
      expect(summary.staleReaped).toBeGreaterThanOrEqual(1);
      expect(summary.sent).toBe(0);
      expect(sendEmailMock).not.toHaveBeenCalled();

      const after = await prisma.messageSend.findUniqueOrThrow({
        where: { id: stale.id },
      });
      expect(after.status).toBe("FAILED");
      expect(after.failureReason).toBe("stale");
      expect(notifyStaffMock).toHaveBeenCalledTimes(1);

      // Nothing stale now: no alert on the next tick.
      notifyStaffMock.mockClear();
      const quiet = await dispatchLifecycleMessages(NOW);
      expect(quiet.staleReaped).toBe(0);
      expect(notifyStaffMock).not.toHaveBeenCalled();
    } finally {
      await cleanup(scope);
    }
  }, 60_000);
});
