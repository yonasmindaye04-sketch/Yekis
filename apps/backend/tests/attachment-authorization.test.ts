import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { authorizeAttachmentAccess } from "../src/modules/chat/chat.service.js";

/**
 * Attachment read authorization.
 *
 * The storage key is opaque and unguessable, but a leaked URL must not be a
 * permanent unauthenticated grant: the serving route resolves the key back to
 * the owning conversation and checks access before touching storage. These
 * tests pin that behaviour, including the negative cases that matter — a
 * stranger, and a different participant on another thread.
 */

const SUFFIX = Date.now();
const OWNER_EMAIL = `attach.owner.${SUFFIX}@example.com`;
const STRANGER_EMAIL = `attach.stranger.${SUFFIX}@example.com`;
const OTHER_EMAIL = `attach.other.${SUFFIX}@example.com`;
const STAFF_EMAIL = `attach.staff.${SUFFIX}@example.com`;

const KEY = `chat-attachments/ab/123e4567-e89b-42d3-a456-426614174000-${SUFFIX}-statement.pdf`;
const ATTACHMENT_URL = `/api/v1/chat/attachments/${encodeURIComponent(KEY)}`;

// A traversal payload a client could persist before the key format was
// validated. `authorizeAttachmentAccess` must refuse it even though a message
// row now exists with exactly this URL.
const TRAVERSAL_KEY = "chat-attachments/../../.env";
const TRAVERSAL_URL = `/api/v1/chat/attachments/${encodeURIComponent(TRAVERSAL_KEY)}`;

async function makeUser(email: string, staffRole?: string) {
  return prisma.user.create({
    data: {
      email,
      phone: `+2519${String(Math.floor(Math.random() * 900000000) + 100000000)}`,
      passwordHash: "x",
      role: "CLIENT",
      staffRole: staffRole ?? null,
      wallet: { create: { balanceMinor: 0 } },
    },
  });
}

let ownerId = "";
let strangerId = "";
let otherId = "";
let staffId = "";
let conversationId = "";
let otherConversationId = "";

beforeAll(async () => {
  const owner = await makeUser(OWNER_EMAIL);
  const stranger = await makeUser(STRANGER_EMAIL);
  const other = await makeUser(OTHER_EMAIL);
  const staff = await makeUser(STAFF_EMAIL, "SUPPORT");
  ownerId = owner.id;
  strangerId = stranger.id;
  otherId = other.id;
  staffId = staff.id;

  // Thread 1: owner + a message carrying the attachment.
  conversationId = (
    await prisma.conversation.create({
      data: {
        creatorId: ownerId,
        subject: "Attachment authorization thread",
        participants: { create: [{ userId: ownerId }] },
        messages: {
          create: [
            { senderId: ownerId, body: "see attached", attachmentUrl: ATTACHMENT_URL },
            // Crafted by the owner: even owning the message must not turn a
            // non-key path into a readable file.
            { senderId: ownerId, body: "traversal", attachmentUrl: TRAVERSAL_URL },
          ],
        },
      },
    })
  ).id;

  // Thread 2: a different user, no attachment — used to prove scoping.
  otherConversationId = (
    await prisma.conversation.create({
      data: {
        creatorId: otherId,
        subject: "Unrelated thread",
        participants: { create: [{ userId: otherId }] },
      },
    })
  ).id;
});

afterAll(async () => {
  const ids = [ownerId, strangerId, otherId, staffId].filter(Boolean);
  if (!ids.length) return;
  await prisma.$transaction([
    prisma.chatMessage.deleteMany({ where: { conversationId: { in: [conversationId, otherConversationId] } } }),
    prisma.conversationParticipant.deleteMany({ where: { conversationId: { in: [conversationId, otherConversationId] } } }),
    prisma.conversation.deleteMany({ where: { id: { in: [conversationId, otherConversationId] } } }),
    prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }),
    prisma.notification.deleteMany({ where: { userId: { in: ids } } }),
    prisma.wallet.deleteMany({ where: { userId: { in: ids } } }),
    prisma.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
});

describe("Attachment read authorization", () => {
  it("grants the thread owner access", async () => {
    const allowed = await authorizeAttachmentAccess({
      storageKey: KEY,
      userId: ownerId,
    });
    expect(allowed).toBe(conversationId);
  });

  it("denies an unrelated authenticated user", async () => {
    const allowed = await authorizeAttachmentAccess({
      storageKey: KEY,
      userId: strangerId,
    });
    expect(allowed).toBeNull();
  });

  it("denies a participant on a different thread", async () => {
    // `otherId` owns a different conversation; membership somewhere must not
    // grant access to an attachment on thread 1.
    const allowed = await authorizeAttachmentAccess({
      storageKey: KEY,
      userId: otherId,
    });
    expect(allowed).toBeNull();
  });

  it("grants staff access so the support desk can read a customer's file", async () => {
    const allowed = await authorizeAttachmentAccess({
      storageKey: KEY,
      userId: staffId,
    });
    expect(allowed).toBe(conversationId);
  });

  it("denies when the key matches no message at all", async () => {
    const allowed = await authorizeAttachmentAccess({
      storageKey: "chat-attachments/ff/123e4567-e89b-42d3-a456-426614174099-missing.pdf",
      userId: ownerId,
    });
    expect(allowed).toBeNull();
  });

  it("denies a key that escapes the attachment directory", async () => {
    // The exploit: store `chat-attachments/../../.env` as a message's
    // attachmentUrl, then read it back. The key-shape check rejects it before
    // the ownership lookup, even though the owner has a matching message.
    const allowed = await authorizeAttachmentAccess({
      storageKey: TRAVERSAL_KEY,
      userId: ownerId,
    });
    expect(allowed).toBeNull();
  });

  it("does not resolve a key from another thread's conversation id", async () => {
    // Guards against a confused-deputy style bug: the returned id must be the
    // conversation that actually owns the attachment.
    const allowed = await authorizeAttachmentAccess({
      storageKey: KEY,
      userId: ownerId,
    });
    expect(allowed).not.toBe(otherConversationId);
  });
});