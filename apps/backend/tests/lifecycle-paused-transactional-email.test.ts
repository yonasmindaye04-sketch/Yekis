// Step 5.3 regression: pausing lifecycle messaging in Postgres (or turning the
// lifecycle env switch off) must never touch transactional email.
//
// This suite deliberately does NOT mock email.service: it asserts on the real
// sentEmailsLog the email service records before transport resolution.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { env } from "../src/config/env.js";
import { sentEmailsLog, sendPasswordResetEmail } from "../src/lib/email/email.service.js";
import {
  clearLifecycleControlsCache,
  setLifecycleGlobalPause,
} from "../src/lib/engagement/lifecycle.controls.js";
import { dispatchLifecycleMessages } from "../src/lib/engagement/lifecycle.messaging.js";
import { createTestUser } from "./helpers/factories.js";

const NOW = new Date("2026-12-15T12:00:00.000Z"); // 15:00 Addis Ababa: not quiet
const OLD = new Date("2026-10-01T00:00:00.000Z");

describe("transactional email while lifecycle messaging is paused", () => {
  const userIds: string[] = [];
  let actorId = "";
  let lifecycleUserId = "";

  beforeAll(async () => {
    Object.assign(env, {
      LIFECYCLE_MESSAGING_ENABLED: true,
      LIFECYCLE_DRY_RUN: false,
      LIFECYCLE_ALLOWLIST_USER_IDS: [],
    });
    const actor = await createTestUser(prisma, {
      role: "CLIENT",
      staffRole: "SUPER_ADMIN",
    });
    actorId = actor.id;
    userIds.push(actor.id);

    lifecycleUserId = (
      await createTestUser(prisma, { role: "CLIENT", email: "paused-lifecycle@test.et" })
    ).id;
    userIds.push(lifecycleUserId);
  });

  beforeEach(() => {
    clearLifecycleControlsCache();
    Object.assign(env, {
      LIFECYCLE_MESSAGING_ENABLED: true,
      LIFECYCLE_DRY_RUN: false,
      LIFECYCLE_ALLOWLIST_USER_IDS: [],
    });
  });

  afterEach(() => {
    clearLifecycleControlsCache();
  });

  afterAll(async () => {
    Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
    await prisma.lifecycleControl.deleteMany({ where: { key: "global" } });
    await prisma.auditLog.deleteMany({ where: { entityType: "LifecycleControl" } });
    if (userIds.length > 0) {
      await prisma.messageSend.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.consentRecord.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.engagementEvent.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userLifecycle.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it("global pause stops lifecycle sends while a real password-reset email still goes out", async () => {
    // An eligible lifecycle candidate (consented dormant member) so the tick
    // would send if it were not paused.
    await prisma.userLifecycle.create({
      data: {
        userId: lifecycleUserId,
        role: "CLIENT",
        stage: "DORMANT",
        stageChangedAt: OLD,
        lastActiveAt: OLD,
        lapseEpisode: 0,
        lapseMessageCount: 0,
      },
    });
    await prisma.consentRecord.create({
      data: {
        userId: lifecycleUserId,
        purpose: "marketing_communications",
        granted: true,
        grantedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });

    await setLifecycleGlobalPause({
      paused: true,
      reason: "Transactional isolation test",
      actorUserId: actorId,
      actorRole: "SUPER_ADMIN",
      requestId: "req-paused-transactional",
    });

    const paused = await dispatchLifecycleMessages(NOW);
    expect(paused.paused).toBe(true);
    expect(paused.sent).toBe(0);
    expect(paused.candidates).toBe(0);
    expect(
      sentEmailsLog.filter((mail) => mail.to === "paused-lifecycle@test.et"),
    ).toHaveLength(0);

    // A real transactional send through the real email service is unaffected.
    const resetResult = await sendPasswordResetEmail({
      email: "member-reset@test.et",
      name: "Reset Member",
      token: "paused-transactional-token",
    });
    // In the test environment there may be no transport: the log entry is
    // written before transport resolution regardless of the return value.
    expect(typeof resetResult).toBe("object");
    const transactional = sentEmailsLog.filter(
      (mail) => mail.to === "member-reset@test.et",
    );
    expect(transactional).toHaveLength(1);
    expect(transactional[0].subject.toLowerCase()).toContain("reset");
    expect(transactional[0].html).toContain("paused-transactional-token");
    // The lifecycle member still received nothing.
    expect(
      sentEmailsLog.filter((mail) => mail.to === "paused-lifecycle@test.et"),
    ).toHaveLength(0);
    expect(await prisma.messageSend.count({ where: { userId: lifecycleUserId } })).toBe(0);
  }, 60_000);
});
