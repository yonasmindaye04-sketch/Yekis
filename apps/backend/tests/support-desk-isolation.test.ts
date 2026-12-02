import { afterAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import { listConversations } from "../src/modules/chat/chat.service.js";
import { slaSummary } from "../src/modules/sla/sla.service.js";
import { getDashboardSummary } from "../src/modules/admin/operational.service.js";
import { getUserSummary } from "../src/modules/admin/usersContracts.service.js";

const app: Express = buildApp();
const STAMP = Date.now();
const cleanup = {
  userIds: [] as string[],
  conversationIds: [] as string[],
};

afterAll(async () => {
  if (cleanup.conversationIds.length > 0) {
    await prisma.chatMessage.deleteMany({
      where: { conversationId: { in: cleanup.conversationIds } },
    });
    await prisma.conversationParticipant.deleteMany({
      where: { conversationId: { in: cleanup.conversationIds } },
    });
    await prisma.conversation.deleteMany({
      where: { id: { in: cleanup.conversationIds } },
    });
  }
  if (cleanup.userIds.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: cleanup.userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: cleanup.userIds } },
    });
    await prisma.kycRecord.deleteMany({
      where: { userId: { in: cleanup.userIds } },
    });
    await prisma.wallet.deleteMany({
      where: { userId: { in: cleanup.userIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: cleanup.userIds } },
    });
  }
});

describe("Support Desk & Direct Conversation privacy isolation", () => {
  it("excludes private DIRECT chats from admin support queue, message/socket reads, SLA, KPI, and user activity", async () => {
    const [client, freelancer, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `dm-client-${STAMP}@test.et`,
          phone: `+25197${String(STAMP).slice(-7)}1`,
          passwordHash: "not-a-real-hash",
          role: "CLIENT",
          displayName: "Client User",
          wallet: { create: { balanceMinor: 0 } },
        } as never,
      }),
      prisma.user.create({
        data: {
          email: `dm-freelancer-${STAMP}@test.et`,
          phone: `+25197${String(STAMP).slice(-7)}2`,
          passwordHash: "not-a-real-hash",
          role: "FREELANCER",
          displayName: "Freelancer User",
          wallet: { create: { balanceMinor: 0 } },
        } as never,
      }),
      prisma.user.create({
        data: {
          email: `dm-admin-${STAMP}@test.et`,
          phone: `+25197${String(STAMP).slice(-7)}3`,
          passwordHash: "not-a-real-hash",
          role: "CLIENT",
          staffRole: "SUPER_ADMIN",
          wallet: { create: { balanceMinor: 0 } },
        } as never,
      }),
    ]);
    cleanup.userIds.push(client.id, freelancer.id, admin.id);

    const clientTokens = await createAuthTokens(
      { id: client.id, role: client.role, ucid: client.ucid, staffRole: null },
      ["pwd"],
    );
    const adminTokens = await createAuthTokens(
      { id: admin.id, role: admin.role, ucid: admin.ucid, staffRole: "SUPER_ADMIN" },
      ["pwd"],
    );

    // 1. Client starts a private DIRECT chat with freelancer
    const directRes = await request(app)
      .post("/api/v1/chat/direct")
      .set("Authorization", `Bearer ${clientTokens.accessToken}`)
      .send({
        recipientId: freelancer.id,
        subject: "Direct discussion with Freelancer User",
      });
    expect(directRes.status).toBe(201);
    expect(directRes.body.isSupport).toBe(false);
    const directId = directRes.body.id as string;
    cleanup.conversationIds.push(directId);

    // Send a private message inside the DIRECT thread
    const dmMsg = await request(app)
      .post(`/api/v1/chat/conversations/${directId}/messages`)
      .set("Authorization", `Bearer ${clientTokens.accessToken}`)
      .send({ body: "Private project timeline discussion" });
    expect(dmMsg.status).toBe(201);

    // 2. Client creates an explicit SUPPORT ticket + seed an unassigned SUPPORT ticket
    const supportRes = await request(app)
      .post("/api/v1/chat/support")
      .set("Authorization", `Bearer ${clientTokens.accessToken}`)
      .send({ subject: "Payout confirmation help" });
    expect(supportRes.status).toBe(201);
    const supportId = supportRes.body.id as string;
    cleanup.conversationIds.push(supportId);

    const unassignedSupport = await prisma.conversation.create({
      data: {
        type: "SUPPORT",
        creatorId: client.id,
        subject: "Unassigned verification question",
        assignedStaffId: null,
        status: "OPEN",
        createdAt: new Date(Date.now() - 48 * 3_600_000),
        participants: { create: [{ userId: client.id }] },
      },
    });
    cleanup.conversationIds.push(unassignedSupport.id);

    // 3. Support queue (ALL & UNASSIGNED) lists SUPPORT tickets ONLY, never DIRECT
    const allQueueRes = await request(app)
      .get("/api/v1/chat/admin/conversations?status=ALL")
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(allQueueRes.status).toBe(200);
    const returnedIds = (allQueueRes.body.items as Array<{ id: string }>).map((c) => c.id);
    expect(returnedIds).not.toContain(directId);
    expect(returnedIds).toContain(supportId);
    expect(returnedIds).toContain(unassignedSupport.id);

    const unassignedQueueRes = await request(app)
      .get("/api/v1/chat/admin/conversations?assignment=UNASSIGNED")
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(unassignedQueueRes.status).toBe(200);
    const unassignedIds = (unassignedQueueRes.body.items as Array<{ id: string }>).map((c) => c.id);
    expect(unassignedIds).not.toContain(directId);
    expect(unassignedIds).toContain(unassignedSupport.id);

    // 4. Staff CANNOT read, post, claim, or close a private DIRECT conversation
    const staffReadDirect = await request(app)
      .get(`/api/v1/chat/conversations/${directId}/messages`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(staffReadDirect.status).toBe(403);

    const staffWriteDirect = await request(app)
      .post(`/api/v1/chat/conversations/${directId}/messages`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({ body: "Admin snooping attempt" });
    expect(staffWriteDirect.status).toBe(403);

    const staffClaimDirect = await request(app)
      .post(`/api/v1/chat/admin/conversations/${directId}/claim`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(staffClaimDirect.status).toBe(403);

    const staffCloseDirect = await request(app)
      .patch(`/api/v1/chat/admin/conversations/${directId}/status`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({ status: "CLOSED" });
    expect(staffCloseDirect.status).toBe(403);

    // Staff CAN still read genuine SUPPORT threads (even unassigned ones)
    const staffReadSupport = await request(app)
      .get(`/api/v1/chat/conversations/${unassignedSupport.id}/messages`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(staffReadSupport.status).toBe(200);

    // 5. Client listConversations preserves isSupport=true even for unassigned SUPPORT tickets
    const memberConvs = await listConversations(client.id);
    expect(memberConvs.find((c) => c.id === directId)?.isSupport).toBe(false);
    expect(memberConvs.find((c) => c.id === supportId)?.isSupport).toBe(true);
    expect(memberConvs.find((c) => c.id === unassignedSupport.id)?.isSupport).toBe(true);

    // 6. getUserSummary(client.id).recentConversations excludes DIRECT chats
    const userSummary = await getUserSummary(client.id);
    const summaryConvIds = (userSummary?.recentConversations ?? []).map((c) => c.id);
    expect(summaryConvIds).not.toContain(directId);
    expect(summaryConvIds).toContain(supportId);

    // 7. SLA summary & Dashboard openSupportTickets exclude DIRECT chats
    const beforeDash = await getDashboardSummary("SUPER_ADMIN");
    const beforeSla = await slaSummary();

    // Backdate DIRECT conversation past SLA window — counts must NOT move
    await prisma.conversation.update({
      where: { id: directId },
      data: { createdAt: new Date(Date.now() - 96 * 3_600_000) },
    });
    const afterDash = await getDashboardSummary("SUPER_ADMIN");
    const afterSla = await slaSummary();
    expect(afterDash.metrics.openSupportTickets).toBe(beforeDash.metrics.openSupportTickets);
    expect(afterSla.support.open).toBe(beforeSla.support.open);
    expect(afterSla.support.firstResponseBreached).toBe(beforeSla.support.firstResponseBreached);
  });
});
