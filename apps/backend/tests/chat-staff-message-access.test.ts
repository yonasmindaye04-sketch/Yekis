import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  ConversationAccessError,
  messageUserAsStaff,
} from "../src/modules/chat/chat.service.js";

/**
 * `messageUserAsStaff` access guard.
 *
 * Regression for a guard that could not fail: the function upserted the acting
 * officer as a `ConversationParticipant` *before* `sendMessage` ran its own
 * `getConversationAccess` check, so the insert was what authorised the write.
 * A role with no standing on the ticket authorised itself by joining it.
 *
 * The assertion now runs first, which is what these tests pin: a staff member
 * who may NOT participate is refused, and — the part that matters — is not
 * silently added to the thread by the refusal.
 */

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
    await prisma.wallet.deleteMany({ where: { userId: { in: cleanup.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  }
});

function makeUser(suffix: string, data: Record<string, unknown>) {
  return prisma.user.create({
    data: {
      email: `staffmsg-${suffix}-${STAMP}@test.et`,
      phone: `+25197${String(STAMP).slice(-7)}${suffix}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      displayName: `Fixture ${suffix}`,
      wallet: { create: { balanceMinor: 0 } },
      ...data,
    } as never,
  });
}

describe("messageUserAsStaff authorises before it joins the thread", () => {
  it("refuses a mediator with no standing, and does not add them as a participant", async () => {
    const [member, assignee, mediator] = await Promise.all([
      makeUser("1", { role: "CLIENT" }),
      makeUser("2", { staffRole: "SUPPORT" }),
      makeUser("3", { staffRole: "DISPUTE_MEDIATOR" }),
    ]);
    cleanup.userIds.push(member.id, assignee.id, mediator.id);

    // A ticket that is already assigned to somebody else, so the mediator is
    // neither the creator, the assignee, a full-staff role, nor a participant.
    const ticket = await prisma.conversation.create({
      data: {
        type: "SUPPORT",
        creatorId: member.id,
        subject: "Assigned elsewhere",
        assignedStaffId: assignee.id,
        status: "OPEN",
        participants: { create: [{ userId: member.id }, { userId: assignee.id }] },
      },
    });
    cleanup.conversationIds.push(ticket.id);

    await expect(
      messageUserAsStaff({
        staffId: mediator.id,
        userId: member.id,
        subject: "Trying to reply",
        body: "This must be refused.",
      }),
    ).rejects.toBeInstanceOf(ConversationAccessError);

    // The refusal must not have widened access as a side effect.
    const participant = await prisma.conversationParticipant.findFirst({
      where: { conversationId: ticket.id, userId: mediator.id },
    });
    expect(participant).toBeNull();

    // And nothing was written into the thread.
    const messages = await prisma.chatMessage.count({
      where: { conversationId: ticket.id },
    });
    expect(messages).toBe(0);
  });

  it("still lets a full-staff role reply to a ticket assigned to somebody else", async () => {
    const [member, assignee, admin] = await Promise.all([
      makeUser("4", { role: "CLIENT" }),
      makeUser("5", { staffRole: "SUPPORT" }),
      makeUser("6", { staffRole: "ADMIN" }),
    ]);
    cleanup.userIds.push(member.id, assignee.id, admin.id);

    const ticket = await prisma.conversation.create({
      data: {
        type: "SUPPORT",
        creatorId: member.id,
        subject: "Needs an admin reply",
        assignedStaffId: assignee.id,
        status: "OPEN",
        participants: { create: [{ userId: member.id }, { userId: assignee.id }] },
      },
    });
    cleanup.conversationIds.push(ticket.id);

    const result = await messageUserAsStaff({
      staffId: admin.id,
      userId: member.id,
      subject: "Following up",
      body: "An admin can join an assigned ticket.",
    });

    expect(result.conversationId).toBe(ticket.id);
    expect(result.reused).toBe(true);

    const participant = await prisma.conversationParticipant.findFirst({
      where: { conversationId: ticket.id, userId: admin.id },
    });
    expect(participant).not.toBeNull();

    // The existing assignee is kept, not stolen.
    const after = await prisma.conversation.findUnique({ where: { id: ticket.id } });
    expect(after?.assignedStaffId).toBe(assignee.id);
  });
});
