// Step 5.3 admin control API, over HTTP against the assembled app:
// RBAC (engagement.view reads, settings.manage writes), zod validation, 404
// for unknown templates, audited who/when/why rows, and pause taking effect
// on the next dispatch tick.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import {
  clearLifecycleControlsCache,
  LIFECYCLE_CONTROL_GLOBAL_KEY,
} from "../src/lib/engagement/lifecycle.controls.js";
import { dispatchLifecycleMessages } from "../src/lib/engagement/lifecycle.messaging.js";

const app: Express = buildApp();
const STAMP = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
const userIds: string[] = [];
const tokenFor = new Map<string, string>();
const idFor = new Map<string, string>();
let phoneSeq = 0;

async function makeStaff(role: string): Promise<void> {
  phoneSeq += 1;
  const created = await prisma.user.create({
    data: {
      email: `lifecycle-ctrl-${role.toLowerCase()}-${STAMP}@test.et`,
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
  idFor.set(role, created.id);

  const session = await createAuthTokens(
    { id: created.id, role: "CLIENT", ucid: null, staffRole: role },
    ["pwd"],
  );
  tokenFor.set(role, session.accessToken);
}

async function cleanupControls(): Promise<void> {
  clearLifecycleControlsCache();
  await prisma.lifecycleControl.deleteMany({
    where: { key: { in: ["global", "template:dormant.client"] } },
  });
  await prisma.auditLog.deleteMany({
    where: { entityType: "LifecycleControl" },
  });
  clearLifecycleControlsCache();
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
  await cleanupControls();
});

afterEach(async () => {
  await cleanupControls();
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
});

afterAll(async () => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
  await cleanupControls();
  const ids = userIds.splice(0, userIds.length);
  if (ids.length > 0) {
    await prisma.$transaction([
      prisma.wallet.deleteMany({ where: { userId: { in: ids } } }),
      prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }),
      prisma.user.deleteMany({ where: { id: { in: ids } } }),
    ]);
  }
  await prisma.$disconnect();
});

function getControls(role: string) {
  return request(app)
    .get("/api/v1/admin/lifecycle/controls")
    .set("Authorization", `Bearer ${tokenFor.get(role)}`);
}

function putGlobal(role: string, body: unknown) {
  return request(app)
    .put("/api/v1/admin/lifecycle/controls/global")
    .set("Authorization", `Bearer ${tokenFor.get(role)}`)
    .send(body as object);
}

function putTemplate(role: string, templateKey: string, body: unknown) {
  return request(app)
    .put(`/api/v1/admin/lifecycle/controls/templates/${templateKey}`)
    .set("Authorization", `Bearer ${tokenFor.get(role)}`)
    .send(body as object);
}

describe("GET /admin/lifecycle/controls", () => {
  it("allows roles with engagement.view and refuses the others", async () => {
    for (const role of ["SUPER_ADMIN", "ADMIN", "FINANCE_ADMIN"]) {
      const res = await getControls(role);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ paused: false, global: null });
      expect(res.body.templates).toHaveLength(10);
      expect(res.body.templates).toContainEqual(
        expect.objectContaining({
          templateKey: "dormant.client",
          disabled: false,
        }),
      );
    }
    for (const role of ["SUPPORT", "OPERATIONS_ADMIN"]) {
      const res = await getControls(role);
      expect(res.status).toBe(403);
    }
  });
});

describe("PUT /admin/lifecycle/controls", () => {
  it("only roles with settings.manage may mutate controls", async () => {
    for (const role of ["FINANCE_ADMIN", "SUPPORT", "OPERATIONS_ADMIN"]) {
      const globalRes = await putGlobal(role, {
        paused: true,
        reason: "Unauthorized attempt",
      });
      expect(globalRes.status).toBe(403);
      const templateRes = await putTemplate(role, "dormant.client", {
        disabled: true,
        reason: "Unauthorized attempt",
      });
      expect(templateRes.status).toBe(403);
    }
    expect(await prisma.lifecycleControl.count()).toBe(0);
  });

  it("validates the body and rejects an unknown template with 404", async () => {
    for (const body of [
      {},
      { paused: true },
      { paused: true, reason: "  x  " },
      { paused: "yes", reason: "Valid reason" },
    ]) {
      const res = await putGlobal("SUPER_ADMIN", body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("VALIDATION_ERROR");
    }
    const badTemplate = await putTemplate("SUPER_ADMIN", "not-a-template", {
      disabled: true,
      reason: "Valid reason",
    });
    expect(badTemplate.status).toBe(404);
    expect(badTemplate.body.error).toBe("LIFECYCLE_TEMPLATE_NOT_FOUND");
    expect(await prisma.lifecycleControl.count()).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { entityType: "LifecycleControl" } }),
    ).toBe(0);
  });

  it("pauses, audits who/when/why, shows the state, stops dispatch, and resumes", async () => {
    const actorId = idFor.get("SUPER_ADMIN")!;
    const pausedRes = await putGlobal("SUPER_ADMIN", {
      paused: true,
      reason: "Pause during incident drill",
    });
    expect(pausedRes.status).toBe(200);
    expect(pausedRes.body).toMatchObject({
      key: LIFECYCLE_CONTROL_GLOBAL_KEY,
      disabled: true,
      disabledByUserId: actorId,
      reason: "Pause during incident drill",
    });
    expect(pausedRes.body.disabledAt).toBeTruthy();

    const audit = await prisma.auditLog.findFirst({
      where: {
        eventType: "LIFECYCLE_CONTROL_DISABLED",
        entityType: "LifecycleControl",
        entityId: "global",
        userId: actorId,
      },
    });
    expect(audit).not.toBeNull();
    expect(audit!.actorRole).toBe("SUPER_ADMIN");
    expect(audit!.metadata).toMatchObject({
      key: "global",
      reason: "Pause during incident drill",
    });
    expect(audit!.newState).toMatchObject({
      disabled: true,
      disabledByUserId: actorId,
      reason: "Pause during incident drill",
    });
    expect(audit!.previousState).toMatchObject({ disabled: false, disabledAt: null });

    const state = await getControls("FINANCE_ADMIN");
    expect(state.status).toBe(200);
    expect(state.body.paused).toBe(true);
    expect(state.body.global).toMatchObject({
      disabled: true,
      disabledByUserId: actorId,
      reason: "Pause during incident drill",
    });

    Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: true });
    const pausedTick = await dispatchLifecycleMessages(new Date("2026-12-15T12:00:00Z"));
    expect(pausedTick.paused).toBe(true);
    expect(pausedTick.sent).toBe(0);

    const resumedRes = await putGlobal("ADMIN", {
      paused: false,
      reason: "Incident resolved",
    });
    expect(resumedRes.status).toBe(200);
    expect(resumedRes.body).toMatchObject({
      key: "global",
      disabled: false,
      disabledAt: null,
      reason: "Incident resolved",
    });
    const resumeAudit = await prisma.auditLog.findFirst({
      where: {
        eventType: "LIFECYCLE_CONTROL_ENABLED",
        entityType: "LifecycleControl",
        entityId: "global",
        userId: idFor.get("ADMIN"),
      },
    });
    expect(resumeAudit).not.toBeNull();
    expect(resumeAudit!.newState).toMatchObject({
      disabled: false,
      reason: "Incident resolved",
    });

    const resumedTick = await dispatchLifecycleMessages(new Date("2026-12-15T12:00:00Z"));
    // LIFECYCLE_MESSAGING_ENABLED is still true until afterEach; a resumed
    // control snapshot must not report paused.
    expect(resumedTick.paused).toBe(false);
  });

  it("disables a single template and records the audit entity key", async () => {
    const actorId = idFor.get("SUPER_ADMIN")!;
    const res = await putTemplate("SUPER_ADMIN", "dormant.client", {
      disabled: true,
      reason: "Hold win-back copy review",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      key: "template:dormant.client",
      disabled: true,
      disabledByUserId: actorId,
    });
    const audit = await prisma.auditLog.findFirst({
      where: {
        eventType: "LIFECYCLE_CONTROL_DISABLED",
        entityType: "LifecycleControl",
        entityId: "template:dormant.client",
        userId: actorId,
      },
    });
    expect(audit).not.toBeNull();
    expect(audit!.metadata).toMatchObject({
      key: "template:dormant.client",
      reason: "Hold win-back copy review",
    });

    const state = await getControls("ADMIN");
    expect(state.status).toBe(200);
    expect(
      state.body.templates.find(
        (row: { templateKey: string }) => row.templateKey === "dormant.client",
      ),
    ).toMatchObject({
      disabled: true,
      disabledByUserId: actorId,
      reason: "Hold win-back copy review",
    });
    expect(
      state.body.templates.find(
        (row: { templateKey: string }) => row.templateKey === "onboarding.client",
      ),
    ).toMatchObject({ disabled: false });

    const clear = await putTemplate("SUPER_ADMIN", "dormant.client", {
      disabled: false,
      reason: "Copy approved",
    });
    expect(clear.status).toBe(200);
    expect(clear.body.disabled).toBe(false);
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: "LIFECYCLE_CONTROL_ENABLED",
          entityType: "LifecycleControl",
          entityId: "template:dormant.client",
        },
      }),
    ).toBe(1);
  });
});
