import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";

/**
 * Erasure must not report success while an uploaded file is still readable.
 *
 * The object store can fail in two independent ways: the bucket delete can be
 * refused, and the local-disk fallback that `getChatAttachmentStream` falls
 * back to can survive. Either way the bytes are personal data, so the erasure
 * service withholds the closure and leaves the database rows untouched so the
 * cleanup can be retried.
 *
 * The object-store client is mocked at the module boundary; everything else —
 * the blocker preflight, the row scrubs and the final account transition — is
 * the real implementation against the test database.
 */
const deleteObjectMock = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/objectStore.js", () => ({
  deleteObject: deleteObjectMock,
}));

vi.mock("../src/queue/queues.js", () => ({
  notificationQueue: { add: vi.fn().mockResolvedValue({ id: "erasure-notice" }) },
}));

const { eraseUserData, ErasureStorageError } = await import(
  "../src/modules/privacy/privacy.service.js"
);

const STAMP = Date.now();
const createdUserIds = new Set<string>();

const CHAT_KEY =
  "chat-attachments/ab/12345678-1234-1234-1234-123456789abc-cv.pdf";
const CHAT_URL = `/api/v1/chat/attachments/${encodeURIComponent(CHAT_KEY)}`;

async function makeUserWithAttachments(options?: {
  withProposalAttachment?: boolean;
}) {
  const seq = createdUserIds.size;
  const user = await prisma.user.create({
    data: {
      email: `erasure-storage-${seq}-${STAMP}@test.et`,
      phone: `+2517${String(80000000 + (STAMP % 9999999) + seq).slice(-8)}`,
      passwordHash: "not-a-real-hash",
      role: "FREELANCER",
      firstName: "Storage",
      lastName: "Tester",
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  createdUserIds.add(user.id);

  const conversation = await prisma.conversation.create({
    data: {
      creatorId: user.id,
      subject: "A support conversation with an upload",
      contactEmail: "visitor@example.invalid",
      // CLOSED, not OPEN: the dashboard and SLA summaries count OPEN support
      // conversations across the whole database, and this suite shares that
      // database with the support-desk isolation suite. An OPEN row here would
      // move that suite's before/after counter while it is measuring it.
      status: "CLOSED",
    },
  });
  const message = await prisma.chatMessage.create({
    data: {
      conversationId: conversation.id,
      senderId: user.id,
      body: "A private support message with a file.",
      attachmentUrl: CHAT_URL,
    },
  });

  let proposal: { id: string; coverLetter: string } | null = null;
  if (options?.withProposalAttachment) {
    const job = await prisma.job.create({
      data: {
        clientId: user.id,
        title: "A job",
        description: "A description",
        category: "TRANSLATION",
        budgetMinMinor: 100000,
        budgetMaxMinor: 200000,
        deadline: new Date(Date.now() + 86400000 * 30),
        proposedMilestones: [],
      },
    });
    proposal = await prisma.proposal.create({
      data: {
        jobId: job.id,
        freelancerId: user.id,
        coverLetter: "A cover letter with personal content.",
        quotedAmountMinor: 100000,
        estimatedDays: 10,
        milestoneBreakdown: [],
        attachmentPaths: [
          `proposal-attachments/${job.id}/${user.id}/portfolio.pdf`,
        ],
        status: "SUBMITTED",
      },
    });
  }

  return { user, conversation, message, proposal };
}

async function cleanup() {
  const ids = Array.from(createdUserIds);
  createdUserIds.clear();
  if (ids.length === 0) return;

  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: { in: ids } }, { entityId: { in: ids } }] },
  });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  // Erasure appends consent-revocation rows instead of deleting the consent
  // history, and those rows restrict a physical User delete in cleanup.
  await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.proposal.deleteMany({ where: { freelancerId: { in: ids } } });
  await prisma.job.deleteMany({ where: { clientId: { in: ids } } });
  await prisma.chatMessage.deleteMany({ where: { senderId: { in: ids } } });
  await prisma.conversationParticipant.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.conversation.deleteMany({ where: { creatorId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

beforeEach(async () => {
  await cleanup();
  deleteObjectMock.mockReset();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("compliant erasure and object-store failures", () => {
  it("withholds the closure and leaves the account and content untouched when a copy cannot be deleted", async () => {
    const { user, message } = await makeUserWithAttachments();
    deleteObjectMock.mockResolvedValue({
      bucketDeleted: false,
      localBackupDeleted: true,
      reason: "AccessDenied",
    });

    await expect(eraseUserData(user.id)).rejects.toBeInstanceOf(
      ErasureStorageError,
    );

    const unchangedUser = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(unchangedUser.email).toBe(user.email);
    expect(unchangedUser.isSuspended).toBe(false);

    const unchangedMessage = await prisma.chatMessage.findUniqueOrThrow({
      where: { id: message.id },
    });
    expect(unchangedMessage.body).toBe("A private support message with a file.");
    expect(unchangedMessage.attachmentUrl).toBe(CHAT_URL);

    expect(
      await prisma.auditLog.count({
        where: { eventType: "PRIVACY_DATA_ERASED", entityId: user.id },
      }),
    ).toBe(0);
  });

  it("does not scrub any personal content when a later attachment deletion fails", async () => {
    const { user, message, proposal } = await makeUserWithAttachments({
      withProposalAttachment: true,
    });
    deleteObjectMock.mockImplementation(async (key: string) => {
      if (key.startsWith("proposal-attachments/")) {
        return {
          bucketDeleted: false,
          localBackupDeleted: false,
          reason: "ServiceUnavailable",
        };
      }
      return { bucketDeleted: true, localBackupDeleted: true };
    });

    await expect(eraseUserData(user.id)).rejects.toBeInstanceOf(
      ErasureStorageError,
    );

    // The chat attachment bytes were already removed, but no DATABASE row was
    // scrubbed: the erasure refuses to leave a partly-erased account behind.
    const unchangedMessage = await prisma.chatMessage.findUniqueOrThrow({
      where: { id: message.id },
    });
    expect(unchangedMessage.body).toBe("A private support message with a file.");
    expect(unchangedMessage.attachmentUrl).toBe(CHAT_URL);

    const unchangedProposal = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal!.id },
    });
    expect(unchangedProposal.coverLetter).toBe(
      "A cover letter with personal content.",
    );
    expect(unchangedProposal.attachmentPaths).toHaveLength(1);

    const unchangedUser = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(unchangedUser.email).toBe(user.email);
  });

  it("closes the account once every copy can be deleted", async () => {
    const { user } = await makeUserWithAttachments({
      withProposalAttachment: true,
    });
    deleteObjectMock.mockResolvedValue({
      bucketDeleted: true,
      localBackupDeleted: true,
    });

    const result = await eraseUserData(user.id);

    expect(result.accountClosed).toBe(true);
    expect(deleteObjectMock).toHaveBeenCalledTimes(2);

    const closed = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(closed.email).toMatch(/@erased\.invalid$/);
    expect(closed.isSuspended).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: { eventType: "PRIVACY_DATA_ERASED", entityId: user.id },
      }),
    ).toBe(1);
  });
});
