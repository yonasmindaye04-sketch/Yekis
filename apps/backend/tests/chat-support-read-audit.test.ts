import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  getStaffUserSupportThread,
  listMessages,
  listStaffConversations,
} from "../src/modules/chat/chat.service.js";

/**
 * Support reads must leave an audit trail.
 *
 * Regression: a staff member could open any member's support history —
 * messages, sender emails, the guest contact address — and nothing was
 * recorded. Writes were audited (`SUPPORT_CONVERSATION_CREATED`,
 * `STAFF_SUPPORT_MESSAGE_SENT`); reads were not, so an insider read was
 * undetectable after the fact.
 */

const STAMP = Date.now();
const cleanup = { userIds: [] as string[], conversationIds: [] as string[] };
let seq = 0;

afterAll(async () => {
  const actorIds = cleanup.userIds;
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
  if (actorIds.length > 0) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: actorIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: actorIds } } });
    await prisma.kycRecord.deleteMany({ where: { userId: { in: actorIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: actorIds } } });
    await prisma.user.deleteMany({ where: { id: { in: actorIds } } });
  }
});

async function fixture() {
  // Each test builds its own users; the sequence keeps the unique
  // email/phone indexes from colliding across them.
  seq += 1;
  const member = await prisma.user.create({
    data: {
      email: `audit-member-${STAMP}-${seq}@test.et`,
      phone: `+25196${String(STAMP).slice(-6)}${seq}1`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      displayName: "Audit Member",
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  const staff = await prisma.user.create({
    data: {
      email: `audit-staff-${STAMP}-${seq}@test.et`,
      phone: `+25196${String(STAMP).slice(-6)}${seq}2`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      displayName: "Audit Staff",
      staffRole: "SUPPORT",
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  cleanup.userIds.push(member.id, staff.id);

  const ticket = await prisma.conversation.create({
    data: {
      type: "SUPPORT",
      creatorId: member.id,
      subject: "Where is my top-up?",
      status: "OPEN",
      participants: { create: [{ userId: member.id }] },
    },
  });
  cleanup.conversationIds.push(ticket.id);

  await prisma.chatMessage.create({
    data: {
      conversationId: ticket.id,
      senderId: member.id,
      body: "My top-up has not arrived.",
      origin: "INTERNAL",
    } as never,
  });

  return { member, staff, ticket };
}

function readRows(eventType: string, conversationId?: string) {
  return prisma.auditLog.findMany({
    where: {
      eventType,
      ...(conversationId ? { entityId: conversationId } : {}),
      createdAt: { gte: new Date(STAMP) },
    },
  });
}

describe("support reads are audited", () => {
  it("records a staff member opening a ticket thread, with actor, role and request", async () => {
    const { staff, ticket } = await fixture();

    await listMessages({
      conversationId: ticket.id,
      userId: staff.id,
      audit: { actorId: staff.id, actorRole: "SUPPORT", requestId: "req-1", ipAddress: "10.0.0.1" },
    });

    const rows = await readRows("SUPPORT_THREAD_VIEWED", ticket.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(staff.id);
    expect(rows[0].actorRole).toBe("SUPPORT");
    expect(rows[0].requestId).toBe("req-1");
    expect(rows[0].ipAddress).toBe("10.0.0.1");
    expect((rows[0].metadata as Record<string, unknown>).messageCount).toBe(1);
  });

  it("records a staff member opening the support queue, with the filters they used", async () => {
    const { staff } = await fixture();

    await listStaffConversations({
      status: "ALL",
      search: "top-up",
      audit: { actorId: staff.id, actorRole: "SUPPORT" },
    });

    const rows = await readRows("SUPPORT_QUEUE_VIEWED", "queue");
    expect(rows.length).toBeGreaterThan(0);
    const row = rows.find((r) => r.userId === staff.id);
    expect(row).toBeDefined();
    const meta = row!.metadata as Record<string, unknown>;
    expect(meta.search).toBe("top-up");
    expect(meta.status).toBe("ALL");
    expect(meta.returned).toBeGreaterThan(0);
  });

  it("records a staff member reading a member's thread from the case workspace", async () => {
    const { member, staff, ticket } = await fixture();

    await getStaffUserSupportThread({
      userId: member.id,
      audit: { actorId: staff.id, actorRole: "SUPPORT" },
    });

    const rows = await readRows("SUPPORT_THREAD_VIEWED", ticket.id);
    expect(rows).toHaveLength(1);
    expect((rows[0].metadata as Record<string, unknown>).source).toBe("staff-user-thread");
  });

  it("records nothing when a member reads their own thread", async () => {
    const { member, ticket } = await fixture();

    await listMessages({
      conversationId: ticket.id,
      userId: member.id,
      audit: { actorId: member.id, actorRole: null },
    });

    expect(await readRows("SUPPORT_THREAD_VIEWED", ticket.id)).toHaveLength(0);
  });
});
