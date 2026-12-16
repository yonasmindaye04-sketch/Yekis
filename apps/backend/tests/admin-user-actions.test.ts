import { createHmac } from "node:crypto";
import express from "express";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { env } from "../src/config/env.js";

/**
 * Admin targeted messages and compliant account erasure.
 *
 * These are high-impact staff actions, so the tests exercise the HTTP route
 * rather than only the service functions: the route owns fresh authentication,
 * permission checks, validation and the error-to-status-code mapping.
 *
 * The notification queue is mocked at the normal test-harness boundary. That
 * keeps the suite deterministic and lets it assert the exact targeted payload
 * without requiring a worker to consume it.
 */
vi.mock("../src/queue/queues.js", () => {
  const queue = (name: string) => ({
    add: vi.fn().mockResolvedValue({ id: `${name}-job` }),
  });

  return {
    autoReleaseQueue: queue("auto-release"),
    kycRefreshQueue: queue("kyc-refresh"),
    notificationQueue: queue("notification"),
    reviewRevealQueue: queue("review-reveal"),
    featuredRefreshQueue: queue("featured-refresh"),
    paymentReconcileQueue: queue("payment-reconcile"),
    tmsScanQueue: queue("tms-scan"),
    gigAutoReleaseQueue: queue("gig-auto-release"),
    auditPurgeQueue: queue("audit-purge"),
    pushRemindersQueue: queue("push-reminders"),
    chatReminderQueue: queue("chat-reminder"),
    telegramBroadcastQueue: queue("telegram-broadcast"),
    lifecycleQueue: queue("lifecycle"),
    engagementRetentionQueue: queue("engagement-retention"),
    proofStatsQueue: queue("proof-stats"),
  };
});

const { notificationQueue } = await import("../src/queue/queues.js");
const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
const { createAuthTokens } = await import("../src/modules/auth/auth.service.js");
const { processNotification } = await import(
  "../src/modules/notifications/notification.service.js"
);

const app: Express = express();
app.use(express.json());
app.use("/api/v1/admin", adminRouter);

const createdUserIds = new Set<string>();
const STAMP = Date.now();
let phoneSequence = 0;

const MIN_REASON = "m".repeat(20);
const MAX_REASON =
  "Account closure was requested by the member and verified by the platform. ".repeat(
    20,
  ).slice(0, 1000);

type TestStaffRole = "SUPER_ADMIN" | "ADMIN" | "SUPPORT" | "OPERATIONS_ADMIN";

async function makeUser(options?: {
  label?: string;
  staffRole?: TestStaffRole;
  balanceMinor?: number;
  firstName?: string;
  withKyc?: boolean;
  withTopUp?: boolean;
}) {
  phoneSequence += 1;
  const suffix = `${STAMP}-${process.pid}-${phoneSequence}`;
  const phoneNumber = `+251${String(
    (Number(STAMP % 1000000) * 1000 + phoneSequence) % 1000000000,
  ).padStart(9, "0")}`;

  const user = await prisma.user.create({
    data: {
      email: `admin-action-${options?.label ?? "member"}-${suffix}@test.et`,
      phone: phoneNumber,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: options?.staffRole ?? null,
      firstName: options?.firstName ?? "Test",
      lastName: "Member",
      displayName: options?.firstName ?? "Test Member",
      wallet: { create: { balanceMinor: options?.balanceMinor ?? 0 } },
      kyc: options?.withKyc
        ? { create: { tier: "TIER_1", status: "VERIFIED" } }
        : undefined,
    },
  });
  createdUserIds.add(user.id);

  if (options?.withTopUp) {
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: user.id },
    });
    await prisma.walletTopUp.create({
      data: {
        userId: user.id,
        walletId: wallet.id,
        provider: "TELEBIRR",
        amountMinor: 75_000,
        referenceNumber: `admin-action-topup-${suffix}`,
        status: "APPROVED",
      },
    });
  }

  return user;
}

async function accessTokenFor(
  user: {
    id: string;
    role: string;
    ucid: string;
    staffRole: string | null;
    sessionVersion: number;
  },
  amr: Array<"pwd" | "oauth"> = ["pwd"],
  authTime?: number,
) {
  const session = await createAuthTokens(
    {
      id: user.id,
      role: user.role,
      ucid: user.ucid,
      staffRole: user.staffRole,
      sessionVersion: user.sessionVersion,
    },
    amr,
    authTime === undefined
      ? undefined
      : { authTime, sessionIat: authTime },
  );
  return session.accessToken;
}

async function cleanup() {
  const ids = Array.from(createdUserIds);
  createdUserIds.clear();
  if (ids.length === 0) return;

  await prisma.auditLog.deleteMany({
    where: {
      OR: [{ userId: { in: ids } }, { entityId: { in: ids } }],
    },
  });
  await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.walletTopUp.deleteMany({ where: { userId: { in: ids } } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function findAudit(eventType: string, entityId: string) {
  return prisma.auditLog.findFirst({
    where: { eventType, entityId },
    orderBy: { createdAt: "desc" },
  });
}

beforeEach(async () => {
  await cleanup();
  vi.mocked(notificationQueue.add).mockClear();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("POST /api/v1/admin/users/:userId/message", () => {
  it("requires a recent strong credential before sending anything", async () => {
    const actor = await makeUser({ label: "stale-message-actor", staffRole: "ADMIN" });
    const target = await makeUser({ label: "stale-message-target" });
    const now = Math.floor(Date.now() / 1000);

    const stale = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set(
        "Authorization",
        `Bearer ${await accessTokenFor(actor, ["pwd"], now - 301)}`,
      )
      .send({ message: "This stale session must not send a message." });

    expect(stale.status).toBe(401);
    expect(stale.body.error).toBe("REAUTH_REQUIRED");

    const weak = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set(
        "Authorization",
        `Bearer ${await accessTokenFor(actor, ["oauth"])}`,
      )
      .send({ message: "A weak session must not send a message." });

    expect(weak.status).toBe(403);
    expect(weak.body.error).toBe("STEP_UP_REQUIRED");
    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: { in: ["ADMIN_MESSAGE_REQUESTED", "ADMIN_MESSAGE_SENT"] },
          entityId: target.id,
        },
      }),
    ).toBe(0);
  });

  it("validates a strict, trimmed subject and message before queueing", async () => {
    const actor = await makeUser({ label: "message-validation-actor", staffRole: "ADMIN" });
    const target = await makeUser({ label: "message-validation-target" });
    const token = await accessTokenFor(actor);

    const invalidBodies = [
      {},
      { message: "   " },
      { message: "m".repeat(4001) },
      { subject: "s".repeat(121), message: "Valid message" },
      { message: "Valid message", unexpected: "not allowed" },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .post(`/api/v1/admin/users/${target.id}/message`)
        .set("Authorization", `Bearer ${token}`)
        .send(body);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("VALIDATION_ERROR");
    }

    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: { in: ["ADMIN_MESSAGE_REQUESTED", "ADMIN_MESSAGE_SENT"] },
          entityId: target.id,
        },
      }),
    ).toBe(0);
  });

  it("queues one targeted payload and attributes both audit events to the actor", async () => {
    const actor = await makeUser({ label: "message-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "message-target" });
    const token = await accessTokenFor(actor);
    const subject = "Account review";
    const message = "Please contact support about your account.";
    const deliveredMessage = `${subject}\n\n${message}`;

    const response = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set("Authorization", `Bearer ${token}`)
      .send({ subject, message });

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      id: target.id,
      targetUserId: target.id,
      queued: true,
      type: "admin-message",
    });
    expect(notificationQueue.add).toHaveBeenCalledTimes(1);
    expect(notificationQueue.add).toHaveBeenCalledWith("admin-message", {
      userId: target.id,
      message: deliveredMessage,
      metadata: {
        targetUserId: target.id,
        subject,
        sentByStaffId: actor.id,
      },
    });

    const expectedMetadata = {
      targetUserId: target.id,
      subject,
      messageLength: message.length,
      // The audit row keeps a keyed fingerprint, not a plain digest: a plain
      // SHA-256 of a short message can be reversed by dictionary enumeration
      // during the long audit retention period.
      messageFingerprint: createHmac("sha256", env.JWT_ACCESS_SECRET)
        .update("yekis:admin-message-audit:v1")
        .update("\0")
        .update(deliveredMessage)
        .digest("hex"),
      deliveryChannel: "NOTIFICATION_QUEUE",
    };

    for (const eventType of ["ADMIN_MESSAGE_REQUESTED", "ADMIN_MESSAGE_SENT"]) {
      const audit = await findAudit(eventType, target.id);
      expect(audit).not.toBeNull();
      expect(audit!.userId).toBe(actor.id);
      expect(audit!.entityType).toBe("User");
      expect(audit!.entityId).toBe(target.id);
      expect(audit!.actorRole).toBe("SUPER_ADMIN");
      expect(audit!.metadata).toEqual(expectedMetadata);
      expect(JSON.stringify(audit!.metadata)).not.toContain(message);
      // A plain digest would be reversible by dictionary enumeration during
      // the audit retention period, so the stored value must not be one.
      expect(JSON.stringify(audit!.metadata)).not.toContain(
        createHmac("sha256", "not-the-server-key")
          .update("yekis:admin-message-audit:v1")
          .update("\0")
          .update(deliveredMessage)
          .digest("hex"),
      );
    }
  });

  it("refuses an already-erased account without queueing or writing an audit event", async () => {
    const actor = await makeUser({ label: "erased-message-actor", staffRole: "ADMIN" });
    const target = await makeUser({ label: "erased-message-target" });
    await prisma.user.update({
      where: { id: target.id },
      data: {
        email: `erased-${target.ucid}@erased.invalid`,
        isSuspended: true,
      },
    });

    const response = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set("Authorization", `Bearer ${await accessTokenFor(actor)}`)
      .send({ message: "This closed account must not receive a message." });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("ACCOUNT_ALREADY_CLOSED");
    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: { in: ["ADMIN_MESSAGE_REQUESTED", "ADMIN_MESSAGE_SENT"] },
          entityId: target.id,
        },
      }),
    ).toBe(0);
  });
});

describe("DELETE /api/v1/admin/users/:userId", () => {
  it("requires a trimmed reason between 20 and 1000 characters", async () => {
    const actor = await makeUser({ label: "delete-reason-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "delete-reason-target" });
    const token = await accessTokenFor(actor);

    const invalidBodies = [
      {},
      { reason: "r".repeat(19) },
      { reason: "                 " },
      { reason: "r".repeat(1001) },
      { reason: MIN_REASON, unexpected: "not allowed" },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .delete(`/api/v1/admin/users/${target.id}`)
        .set("Authorization", `Bearer ${token}`)
        .send(body);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("VALIDATION_ERROR");
    }

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.isSuspended).toBe(false);
    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: {
            in: [
              "ADMIN_USER_DELETION_REQUESTED",
              "ADMIN_USER_DELETION_BLOCKED",
              "ADMIN_USER_DELETED",
              "PRIVACY_DATA_ERASED",
            ],
          },
          entityId: target.id,
        },
      }),
    ).toBe(0);
  });

  it("requires a recent strong credential before an erasure can start", async () => {
    const actor = await makeUser({ label: "delete-fresh-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "delete-fresh-target" });
    const now = Math.floor(Date.now() / 1000);

    const stale = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set(
        "Authorization",
        `Bearer ${await accessTokenFor(actor, ["pwd"], now - 301)}`,
      )
      .send({ reason: "A stale staff session must not close this account." });

    expect(stale.status).toBe(401);
    expect(stale.body.error).toBe("REAUTH_REQUIRED");

    const weak = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set(
        "Authorization",
        `Bearer ${await accessTokenFor(actor, ["oauth"])}`,
      )
      .send({ reason: "A weak staff session must not close this account." });

    expect(weak.status).toBe(403);
    expect(weak.body.error).toBe("STEP_UP_REQUIRED");

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.isSuspended).toBe(false);
    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: { in: ["ADMIN_USER_DELETION_REQUESTED", "ADMIN_USER_DELETED"] },
          entityId: target.id,
        },
      }),
    ).toBe(0);
  });

  it("protects staff accounts and leaves them untouched", async () => {
    const actor = await makeUser({ label: "staff-target-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "staff-target", staffRole: "SUPPORT" });
    const originalEmail = target.email;

    const response = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${await accessTokenFor(actor)}`)
      .send({ reason: "Staff accounts must be managed through Staff and Roles." });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("CANNOT_DELETE_STAFF");

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.email).toBe(originalEmail);
    expect(unchanged.staffRole).toBe("SUPPORT");
    expect(unchanged.isSuspended).toBe(false);
    expect(notificationQueue.add).not.toHaveBeenCalled();
    expect(
      await prisma.auditLog.count({
        where: {
          eventType: {
            in: ["ADMIN_USER_DELETION_REQUESTED", "ADMIN_USER_DELETED"],
          },
          entityId: target.id,
        },
      }),
    ).toBe(0);

    const blocked = await findAudit("ADMIN_USER_DELETION_BLOCKED", target.id);
    expect(blocked).not.toBeNull();
    expect(blocked!.userId).toBe(actor.id);
    expect(blocked!.actorRole).toBe("SUPER_ADMIN");
    const metadata = blocked!.metadata as Record<string, unknown>;
    expect(metadata.targetUserId).toBe(target.id);
    expect(metadata.reason).toBe(
      "Staff accounts must be managed through Staff and Roles.",
    );
    expect(metadata.blockers).toEqual([
      expect.objectContaining({ code: "STAFF_ACCOUNT" }),
    ]);
  });

  it("returns structured blockers and records the actor, target and reason", async () => {
    const actor = await makeUser({ label: "blocked-delete-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({
      label: "blocked-delete-target",
      balanceMinor: 125_000,
    });
    const reason = "The member has a wallet balance that must be withdrawn first.";
    const token = await accessTokenFor(actor);

    const response = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("ERASURE_BLOCKED");
    expect(response.body.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "WALLET_BALANCE",
          message: expect.stringContaining("wallet still holds funds"),
        }),
      ]),
    );

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.isSuspended).toBe(false);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: target.id } });
    expect(wallet.balanceMinor).toBe(125_000);
    expect(notificationQueue.add).not.toHaveBeenCalled();

    for (const eventType of [
      "ADMIN_USER_DELETION_REQUESTED",
      "ADMIN_USER_DELETION_BLOCKED",
    ]) {
      const audit = await findAudit(eventType, target.id);
      expect(audit).not.toBeNull();
      expect(audit!.userId).toBe(actor.id);
      expect(audit!.entityType).toBe("User");
      expect(audit!.entityId).toBe(target.id);
      expect(audit!.actorRole).toBe("SUPER_ADMIN");
      const metadata = audit!.metadata as Record<string, unknown>;
      expect(metadata.targetUserId).toBe(target.id);
      expect(metadata.reason).toBe(reason);
    }

    const blocked = await findAudit("ADMIN_USER_DELETION_BLOCKED", target.id);
    expect(
      (blocked!.metadata as { blockers?: Array<{ code: string }> }).blockers,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ code: "WALLET_BALANCE" })]));
  });

  it("closes the account at the minimum reason length while retaining the User row", async () => {
    const actor = await makeUser({ label: "min-reason-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "min-reason-target" });
    const token = await accessTokenFor(actor);

    const response = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: MIN_REASON });

    expect(response.status).toBe(200);
    expect(response.body.accountClosed).toBe(true);
    expect(await prisma.user.findUnique({ where: { id: target.id } })).not.toBeNull();
  });

  it("performs compliant closure, retains financial records and attributes every audit event", async () => {
    const actor = await makeUser({ label: "successful-delete-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({
      label: "successful-delete-target",
      firstName: "Sensitive",
      withKyc: true,
      withTopUp: true,
    });
    const originalPasswordHash = target.passwordHash;
    const originalPhone = target.phone;
    const originalUcid = target.ucid;
    const originalSessionVersion = target.sessionVersion;
    const reason = `  ${MAX_REASON}  `;
    const trimmedReason = MAX_REASON;
    const token = await accessTokenFor(actor);

    const response = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(
      expect.objectContaining({
        id: target.id,
        accountClosed: true,
        performedAt: expect.any(String),
        retained: expect.arrayContaining([
          expect.stringContaining("Wallet balance"),
          expect.stringContaining("Audit log"),
        ]),
      }),
    );

    const closed = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(closed.email).toBe(`erased-${originalUcid}@erased.invalid`);
    expect(closed.firstName).toBe("");
    expect(closed.lastName).toBe("");
    expect(closed.displayName).toBeNull();
    expect(closed.passwordHash).not.toBe(originalPasswordHash);
    expect(closed.isSuspended).toBe(true);
    expect(closed.sessionVersion).toBe(originalSessionVersion + 1);

    // The AML join keys and the financial records remain usable.
    expect(closed.ucid).toBe(originalUcid);
    expect(closed.phone).toBe(originalPhone);
    expect(await prisma.wallet.findUnique({ where: { userId: target.id } })).not.toBeNull();
    expect(
      await prisma.walletTopUp.findFirst({ where: { userId: target.id } }),
    ).not.toBeNull();
    expect(await prisma.kycRecord.findUnique({ where: { userId: target.id } })).not.toBeNull();

    expect(notificationQueue.add).toHaveBeenCalledTimes(1);
    expect(notificationQueue.add).toHaveBeenCalledWith("account-erased", {
      userId: target.id,
      message: expect.stringContaining("Financial and AML records are retained"),
      metadata: {
        performedAt: response.body.performedAt,
        initiatedBy: "ADMIN",
      },
    });

    for (const eventType of [
      "ADMIN_USER_DELETION_REQUESTED",
      "ADMIN_USER_DELETED",
      "PRIVACY_DATA_ERASED",
    ]) {
      const audit = await findAudit(eventType, target.id);
      expect(audit, eventType).not.toBeNull();
      expect(audit!.userId).toBe(actor.id);
      expect(audit!.entityType).toBe("User");
      expect(audit!.entityId).toBe(target.id);
      expect(audit!.actorRole).toBe("SUPER_ADMIN");
      const metadata = audit!.metadata as Record<string, unknown>;
      expect(metadata.targetUserId).toBe(target.id);
      expect(metadata.reason).toBe(trimmedReason);
    }

    const privacy = await findAudit("PRIVACY_DATA_ERASED", target.id);
    expect((privacy!.metadata as { initiatedBy?: string }).initiatedBy).toBe("ADMIN");

    // A second request cannot erase or mutate the already-closed account again.
    vi.mocked(notificationQueue.add).mockClear();
    const repeated = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: trimmedReason });
    expect(repeated.status).toBe(409);
    expect(repeated.body.error).toBe("ACCOUNT_ALREADY_CLOSED");
    expect(notificationQueue.add).not.toHaveBeenCalled();
  });

  it("does not let a queued message recreate content after account closure", async () => {
    const actor = await makeUser({ label: "queued-message-actor", staffRole: "SUPER_ADMIN" });
    const target = await makeUser({ label: "queued-message-target" });

    const deletion = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${await accessTokenFor(actor)}`)
      .send({ reason: "The member account is closed after a verified policy review." });
    expect(deletion.status).toBe(200);

    // Simulate a notification job that was already in Redis when erasure ran.
    // The worker must drop it instead of recreating an inbox row and sending
    // the old body through the configured outbound channels.
    const processed = await processNotification({
      userId: target.id,
      type: "admin-message",
      message: "This pre-closure message must not be delivered after erasure.",
    });
    expect(processed).toBeUndefined();
    expect(
      await prisma.notification.count({ where: { userId: target.id } }),
    ).toBe(0);
  });
});

describe("admin user-action permissions at the HTTP boundary", () => {
  it("uses the current database role after a staff demotion", async () => {
    const actor = await makeUser({ label: "demoted-permission-actor", staffRole: "ADMIN" });
    const target = await makeUser({ label: "demoted-permission-target" });
    const token = await accessTokenFor(actor);

    // The token still claims ADMIN, but the database now grants only SUPPORT.
    // The current role must win for both authorization and audit attribution.
    await prisma.user.update({
      where: { id: actor.id },
      data: { staffRole: "SUPPORT" },
    });

    const message = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "A targeted support message after the staff demotion." });
    expect(message.status).toBe(202);

    const audit = await findAudit("ADMIN_MESSAGE_SENT", target.id);
    expect(audit).not.toBeNull();
    expect(audit!.userId).toBe(actor.id);
    expect(audit!.actorRole).toBe("SUPPORT");

    const deletion = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "A demoted staff member must not retain account erasure rights." });
    expect(deletion.status).toBe(403);
    expect(deletion.body.error).toBe("PERMISSION_DENIED");
    expect(deletion.body.required).toBe("users.delete");

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.isSuspended).toBe(false);
  });

  it("lets SUPPORT send a targeted message but not erase an account", async () => {
    const actor = await makeUser({ label: "support-permission-actor", staffRole: "SUPPORT" });
    const target = await makeUser({ label: "support-permission-target" });
    const token = await accessTokenFor(actor);

    const message = await request(app)
      .post(`/api/v1/admin/users/${target.id}/message`)
      .set("Authorization", `Bearer ${token}`)
      .send({ message: "A targeted support message for this member." });
    expect(message.status).toBe(202);

    const deletion = await request(app)
      .delete(`/api/v1/admin/users/${target.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Support staff must not be able to erase this member." });
    expect(deletion.status).toBe(403);
    expect(deletion.body.error).toBe("PERMISSION_DENIED");
    expect(deletion.body.required).toBe("users.delete");

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged.isSuspended).toBe(false);
  });
});
