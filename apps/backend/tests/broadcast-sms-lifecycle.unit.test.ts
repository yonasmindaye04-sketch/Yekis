import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  /**
   * The SMS audience is a durable snapshot: the rows are written when the
   * broadcast is queued, claimed by the worker and finalised by an outcome
   * write. The tests therefore drive those rows directly instead of
   * expecting the worker to create them.
   */
  const smsRows: Array<{
    broadcastId: string;
    userId: string;
    phone: string;
    status: "PENDING" | "SENDING" | "SENT" | "FAILED";
    provider: string | null;
    error: string | null;
    sentAt: Date | null;
  }> = [];
  const state = {
    id: "broadcast-1",
    name: "SMS launch",
    heading: null,
    body: "A short announcement.",
    imageUrl: null,
    linkUrl: null,
    linkLabel: null,
    audience: "ALL" as const,
    status: "SENDING" as "DRAFT" | "SENDING" | "SENT" | "PARTIAL" | "FAILED" | "CANCELLED",
    sendToUsers: false,
    channelTarget: null,
    channelStatus: null as "SENT" | "FAILED" | null,
    channelError: null as string | null,
    sendToEmail: false,
    emailSubject: null as string | null,
    emailRecipientCount: 0,
    emailDeliveredCount: 0,
    emailFailedCount: 0,
    emailError: null as string | null,
    sendToSms: true,
    smsRecipientCount: 0,
    smsDeliveredCount: 0,
    smsFailedCount: 0,
    smsError: null as string | null,
    createdById: "admin-1",
    sentById: "admin-1",
    recipientCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    lastError: null as string | null,
  };

  const prisma = {
    $transaction: vi.fn(),
    telegramBroadcast: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    telegramBroadcastDelivery: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    broadcastEmailDelivery: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    broadcastSmsDelivery: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  // The broadcast transition and its SMS snapshot commit together, so the
  // transaction callback runs against the same mocked client.
  prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma),
  );

  /** Mirrors Prisma's status filter: a value, or a list of values. */
  const matchesStatus = (status: string, where: { status?: unknown }): boolean => {
    const filter = where.status;
    if (!filter) return true;
    if (typeof filter === "string") return status === filter;
    if (typeof filter === "object" && filter !== null && "in" in filter) {
      const list = (filter as { in: string[] }).in;
      return Array.isArray(list) && list.includes(status);
    }
    return true;
  };

  return {
    prisma,
    smsRows,
    state,
    matchesStatus,
    recipients: [] as Array<{ id: string; phone: string }>,
    currentById: {} as Record<string, { id: string; phone: string; phoneVerifiedAt: Date }>,
    smsConfig: { provider: "textbee" as string | null, label: "textbee" },
    sendSms: vi.fn(),
    queueAdd: vi.fn(),
    recordAuditEvent: vi.fn(),
  };
});

vi.mock("../src/lib/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("../src/lib/audit.js", () => ({ recordAuditEvent: mocks.recordAuditEvent }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/config/env.js", () => ({
  env: {
    PUBLISHING_ENABLED: false,
    PUBLISHING_ALLOWED_CHANNELS: "",
    FRONTEND_URL: "https://app.yekis.test",
    JWT_ACCESS_SECRET: "unit-test-jwt-secret-that-is-at-least-32-characters",
  },
}));
vi.mock("../src/queue/queues.js", () => ({
  telegramBroadcastQueue: { add: mocks.queueAdd },
}));
vi.mock("../src/modules/bot/bot.service.js", () => ({ getBot: vi.fn(() => null) }));
vi.mock("../src/lib/email/email.service.js", () => ({
  isEmailTransportConfigured: vi.fn(() => false),
  sendEmail: vi.fn(),
}));
vi.mock("../src/modules/notifications/sms.client.js", () => ({
  getSmsConfig: vi.fn(() => mocks.smsConfig),
  sendSms: mocks.sendSms,
}));

const {
  cancelBroadcast,
  getBroadcast,
  markBroadcastFailure,
  queueBroadcast,
  runBroadcast,
  sendBroadcastTest,
} = await import("../src/modules/bot/broadcast.service.js");
const {
  SMS_CANCELLED_PREFIX,
  SMS_COMPLIANCE_SKIP_PREFIX,
  SMS_PROVIDER_UNAVAILABLE_ERROR,
  SMS_UNCONFIRMED_PREFIX,
} = await import("../src/modules/bot/broadcast.sms.js");

/** Queues the snapshot rows the worker would have received from the queue. */
function seedSmsSnapshot(
  rows: Array<{ userId: string; phone: string }>,
): void {
  mocks.state.smsRecipientCount = rows.length;
  for (const row of rows) {
    mocks.smsRows.push({
      broadcastId: "broadcast-1",
      userId: row.userId,
      phone: row.phone,
      status: "PENDING",
      provider: null,
      error: null,
      sentAt: null,
    });
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.smsRows.length = 0;
  mocks.recipients = [];
  mocks.currentById = {};
  mocks.smsConfig = { provider: "textbee", label: "textbee" };
  mocks.sendSms.mockResolvedValue({ sent: true, provider: "textbee" });
  mocks.queueAdd.mockResolvedValue({ id: "job-1" });
  mocks.recordAuditEvent.mockResolvedValue({ id: "audit-1" });

  Object.assign(mocks.state, {
    id: "broadcast-1",
    name: "SMS launch",
    heading: null,
    body: "A short announcement.",
    imageUrl: null,
    linkUrl: null,
    linkLabel: null,
    audience: "ALL",
    status: "SENDING",
    sendToUsers: false,
    channelTarget: null,
    channelStatus: null,
    channelError: null,
    sendToEmail: false,
    emailSubject: null,
    emailRecipientCount: 0,
    emailDeliveredCount: 0,
    emailFailedCount: 0,
    emailError: null,
    sendToSms: true,
    smsRecipientCount: 0,
    smsDeliveredCount: 0,
    smsFailedCount: 0,
    smsError: null,
    createdById: "admin-1",
    sentById: "admin-1",
    recipientCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    lastError: null,
  });

  mocks.prisma.telegramBroadcast.findUnique.mockImplementation(async ({ select }: { select?: Record<string, boolean> }) => {
    if (!select) return { ...mocks.state };
    return Object.fromEntries(
      Object.keys(select).map((key) => [key, mocks.state[key as keyof typeof mocks.state]]),
    );
  });
  mocks.prisma.telegramBroadcast.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    Object.assign(mocks.state, data);
    return { ...mocks.state };
  });
  mocks.prisma.telegramBroadcast.updateMany.mockImplementation(async ({
    where,
    data,
  }: {
    where: { status?: string };
    data: Record<string, unknown>;
  }) => {
    if (where.status === "DRAFT") {
      if (mocks.state.status !== "DRAFT") return { count: 0 };
      Object.assign(mocks.state, data);
      return { count: 1 };
    }
    if (where.status === "SENDING" && mocks.state.status !== "SENDING") {
      return { count: 0 };
    }
    Object.assign(mocks.state, data);
    return { count: 1 };
  });
  mocks.prisma.user.findMany.mockImplementation(async () => mocks.recipients);
  mocks.prisma.user.findUnique.mockResolvedValue({
    telegramChatId: null,
    email: "admin@example.com",
    emailVerified: true,
    phone: "251911234567",
    phoneVerifiedAt: new Date(),
    smsBroadcastOptOutAt: null,
  });
  mocks.prisma.user.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => {
    return mocks.currentById[where.id] ?? null;
  });
  mocks.prisma.user.count.mockResolvedValue(1);
  mocks.prisma.telegramBroadcastDelivery.findMany.mockResolvedValue([]);
  mocks.prisma.telegramBroadcastDelivery.count.mockResolvedValue(0);
  mocks.prisma.broadcastEmailDelivery.findMany.mockResolvedValue([]);
  mocks.prisma.broadcastEmailDelivery.count.mockResolvedValue(0);
  mocks.prisma.broadcastSmsDelivery.findMany.mockImplementation(async ({
    where,
    select,
  }: {
    where: { broadcastId: string; status?: unknown };
    select?: Record<string, boolean>;
  }) => {
    const rows = mocks.smsRows.filter(
      (row) =>
        row.broadcastId === where.broadcastId &&
        mocks.matchesStatus(row.status, where),
    );
    if (!select) return rows.map((row) => ({ ...row }));
    return rows.map((row) => {
      const picked: Record<string, unknown> = {};
      for (const [key, wanted] of Object.entries(select)) {
        if (wanted) picked[key] = row[key as keyof typeof row];
      }
      return picked;
    });
  });
  mocks.prisma.broadcastSmsDelivery.createMany.mockImplementation(async ({ data }: { data: typeof mocks.smsRows }) => {
    for (const row of data) {
      if (!mocks.smsRows.some((existing) => existing.userId === row.userId)) {
        mocks.smsRows.push({ ...row });
      }
    }
    return { count: data.length };
  });
  mocks.prisma.broadcastSmsDelivery.count.mockImplementation(async ({
    where,
  }: {
    where: { broadcastId?: string; status?: unknown; error?: unknown };
  }) => {
    const prefix =
      where.error && typeof where.error === "object" && "startsWith" in where.error
        ? String((where.error as { startsWith: string }).startsWith)
        : null;
    return mocks.smsRows.filter((row) => {
      if (where.broadcastId && row.broadcastId !== where.broadcastId) return false;
      if (!mocks.matchesStatus(row.status, where)) return false;
      if (prefix && !row.error?.startsWith(prefix)) return false;
      return true;
    }).length;
  });
  mocks.prisma.broadcastSmsDelivery.updateMany.mockImplementation(async ({
    where,
    data,
  }: {
    where: { broadcastId: string; userId?: string; status?: unknown };
    data: Record<string, unknown>;
  }) => {
    let count = 0;
    for (const row of mocks.smsRows) {
      if (row.broadcastId !== where.broadcastId) continue;
      if (where.userId && row.userId !== where.userId) continue;
      if (!mocks.matchesStatus(row.status, where)) continue;
      Object.assign(row, data);
      count += 1;
    }
    return { count };
  });
  mocks.prisma.broadcastSmsDelivery.deleteMany.mockImplementation(async ({
    where,
  }: {
    where: { broadcastId?: string; userId?: string };
  }) => {
    let removed = 0;
    for (let index = mocks.smsRows.length - 1; index >= 0; index -= 1) {
      const row = mocks.smsRows[index];
      if (where.broadcastId && row.broadcastId !== where.broadcastId) continue;
      if (where.userId && row.userId !== where.userId) continue;
      mocks.smsRows.splice(index, 1);
      removed += 1;
    }
    return { count: removed };
  });
});

describe("SMS broadcast lifecycle", () => {
  it("keeps failed delivery rows visible when 100 successful rows came first", async () => {
    const failed = {
      id: "failed-1",
      userId: "member-failed",
      chatId: "chat-failed",
      status: "FAILED",
      error: "refused",
      sentAt: null,
      createdAt: new Date(),
      user: { id: "member-failed", email: "failed@example.com", displayName: "Failed" },
    };
    const sent = Array.from({ length: 100 }, (_, index) => ({
      id: `sent-${index}`,
      userId: `member-${index}`,
      chatId: `chat-${index}`,
      status: "SENT",
      error: null,
      sentAt: new Date(),
      createdAt: new Date(),
      user: { id: `member-${index}`, email: `member-${index}@example.com`, displayName: null },
    }));
    mocks.prisma.telegramBroadcastDelivery.findMany.mockImplementation(async ({ where }: { where: { status: string } }) =>
      where.status === "FAILED" ? [failed] : sent,
    );
    mocks.prisma.telegramBroadcastDelivery.count.mockResolvedValue(1);

    const result = await getBroadcast("broadcast-1");

    expect(result.failureCount).toBe(1);
    expect(result.deliveries).toHaveLength(100);
    expect(result.deliveries[0]).toEqual(failed);
  });

  it("reports an SMS-only test failure without hiding it behind Telegram wording", async () => {
    mocks.sendSms.mockResolvedValue({ sent: false, reason: "network_error", provider: "textbee" });

    const attempt = sendBroadcastTest("admin-1", "broadcast-1");
    await expect(attempt).rejects.toThrow(/SMS test was not sent/i);
    await expect(attempt).rejects.not.toThrow(/linked Telegram chat/i);
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.test_failed",
        metadata: expect.objectContaining({ telegramSent: false, smsSent: false }),
      }),
    );
  });

  it("does not apply Telegram-only limits to an SMS-only queue", async () => {
    mocks.state.status = "DRAFT";
    mocks.state.body = "x".repeat(1200);
    mocks.state.imageUrl = "https://cdn.yekis.test/announcement.png";
    mocks.recipients = [{ id: "member-1", phone: "251911234567" }];

    await queueBroadcast("admin-1", "broadcast-1");

    expect(mocks.queueAdd).toHaveBeenCalledWith(
      "send",
      { broadcastId: "broadcast-1" },
      expect.objectContaining({ attempts: 1 }),
    );
    expect(mocks.state.status).toBe("SENDING");
    // The recipient snapshot is written before any worker can see the job.
    expect(mocks.smsRows).toEqual([
      expect.objectContaining({
        userId: "member-1",
        phone: "251911234567",
        status: "PENDING",
      }),
    ]);
  });

  it("removes the SMS snapshot and restores DRAFT when queueing fails", async () => {
    mocks.state.status = "DRAFT";
    mocks.recipients = [{ id: "member-1", phone: "251911234567" }];
    mocks.queueAdd.mockRejectedValueOnce(new Error("redis down"));

    await expect(queueBroadcast("admin-1", "broadcast-1")).rejects.toThrow(
      /delivery queue is unavailable/i,
    );

    expect(mocks.state.status).toBe("DRAFT");
    expect(mocks.state.smsRecipientCount).toBe(0);
    expect(mocks.smsRows).toHaveLength(0);
  });

  it("does not send an SMS batch after the broadcast is cancelled", async () => {
    seedSmsSnapshot([{ userId: "member-1", phone: "251911234567" }]);
    mocks.currentById = {
      "member-1": {
        id: "member-1",
        phone: "251911234567",
        phoneVerifiedAt: new Date(),
      },
    };
    // The admin cancels after the worker picked up the snapshot.
    mocks.prisma.broadcastSmsDelivery.findMany.mockImplementation(async () => {
      mocks.state.status = "CANCELLED";
      return [{ userId: "member-1", phone: "251911234567" }];
    });

    await runBroadcast("broadcast-1");

    expect(mocks.sendSms).not.toHaveBeenCalled();
    expect(mocks.prisma.broadcastSmsDelivery.createMany).not.toHaveBeenCalled();
    expect(mocks.state.status).toBe("CANCELLED");
    expect(mocks.recordAuditEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "broadcast.completed" }),
    );
    expect(mocks.recordAuditEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "broadcast.cancelled" }),
    );
  });

  it("cancellation closes snapshot rows, updates counters and writes one closing audit", async () => {
    seedSmsSnapshot([
      { userId: "delivered", phone: "251911234561" },
      { userId: "provider-failed", phone: "251911234562" },
      { userId: "still-pending", phone: "251911234563" },
      { userId: "in-flight", phone: "251911234564" },
    ]);
    mocks.smsRows[0].status = "SENT";
    mocks.smsRows[0].provider = "textbee";
    mocks.smsRows[0].sentAt = new Date();
    mocks.smsRows[1].status = "FAILED";
    mocks.smsRows[1].provider = "textbee";
    mocks.smsRows[1].error = "timeout";
    mocks.smsRows[3].status = "SENDING";

    await cancelBroadcast("admin-1", "broadcast-1");

    expect(mocks.state.status).toBe("CANCELLED");
    expect(mocks.state.smsRecipientCount).toBe(4);
    expect(mocks.state.smsDeliveredCount).toBe(1);
    expect(mocks.state.smsFailedCount).toBe(3);
    expect(mocks.state.smsError).toContain("3 of 4 SMS messages");
    expect(mocks.smsRows[0]).toEqual(expect.objectContaining({ status: "SENT" }));
    expect(mocks.smsRows[1]).toEqual(
      expect.objectContaining({ status: "FAILED", error: "timeout" }),
    );
    expect(mocks.smsRows[2]).toEqual(
      expect.objectContaining({
        status: "FAILED",
        error: expect.stringContaining(SMS_CANCELLED_PREFIX),
      }),
    );
    expect(mocks.smsRows[3]).toEqual(
      expect.objectContaining({
        status: "FAILED",
        error: expect.stringContaining(SMS_UNCONFIRMED_PREFIX),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.cancel_requested",
        tx: expect.anything(),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.cancelled",
        tx: expect.anything(),
        metadata: expect.objectContaining({
          smsRecipients: 4,
          smsDelivered: 1,
          smsFailed: 3,
          smsPending: 0,
          smsSending: 0,
          smsCancelled: 1,
          smsUnconfirmed: 1,
        }),
      }),
    );
    expect(
      mocks.recordAuditEvent.mock.calls.filter(
        ([event]) => event.eventType === "broadcast.cancelled",
      ),
    ).toHaveLength(1);
  });

  it("does not resend recipients already claimed on a BullMQ redelivery", async () => {
    seedSmsSnapshot([
      { userId: "already-claimed", phone: "251911234561" },
      { userId: "untouched", phone: "251911234562" },
    ]);
    mocks.smsRows[0].status = "SENDING";
    mocks.currentById = {
      "already-claimed": {
        id: "already-claimed",
        phone: "251911234561",
        phoneVerifiedAt: new Date(),
      },
      untouched: {
        id: "untouched",
        phone: "251911234562",
        phoneVerifiedAt: new Date(),
      },
    };

    await runBroadcast("broadcast-1");

    expect(mocks.sendSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendSms).toHaveBeenCalledWith(
      expect.objectContaining({ phone: "251911234562" }),
    );
    expect(mocks.smsRows[0]).toEqual(
      expect.objectContaining({
        userId: "already-claimed",
        status: "FAILED",
        error: expect.stringContaining(SMS_UNCONFIRMED_PREFIX),
      }),
    );
    expect(mocks.smsRows[1]).toEqual(
      expect.objectContaining({ userId: "untouched", status: "SENT" }),
    );
  });

  it("recovery closes only the queued snapshot and never resolves live users", async () => {
    seedSmsSnapshot([{ userId: "snapshot-member", phone: "251911234567" }]);
    mocks.recipients = [
      { id: "new-live-member", phone: "251911999999" },
    ];

    await markBroadcastFailure("broadcast-1", new Error("redis connection lost"));

    expect(mocks.prisma.user.findMany).not.toHaveBeenCalled();
    expect(mocks.smsRows).toHaveLength(1);
    expect(mocks.smsRows[0]).toEqual(
      expect.objectContaining({
        userId: "snapshot-member",
        phone: "251911234567",
        status: "FAILED",
        error: expect.stringContaining(SMS_UNCONFIRMED_PREFIX),
      }),
    );
  });

  it("records provider-unavailable as one failed row per recipient", async () => {
    mocks.smsConfig = { provider: null, label: "none" };
    seedSmsSnapshot([{ userId: "member-1", phone: "251911234567" }]);
    mocks.currentById = {
      "member-1": {
        id: "member-1",
        phone: "251911234567",
        phoneVerifiedAt: new Date(),
      },
    };

    await runBroadcast("broadcast-1");

    expect(mocks.smsRows).toEqual([
      expect.objectContaining({
        userId: "member-1",
        status: "FAILED",
        error: SMS_PROVIDER_UNAVAILABLE_ERROR,
      }),
    ]);
    expect(mocks.prisma.telegramBroadcast.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "broadcast-1", status: "SENDING" },
        data: expect.objectContaining({
          status: "FAILED",
          smsRecipientCount: 1,
          smsDeliveredCount: 0,
          smsFailedCount: 1,
        }),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.failed",
        metadata: expect.objectContaining({
          smsRecipients: 1,
          smsDelivered: 0,
          smsFailed: 1,
          smsOutcome: "FAILED",
          smsProviderFailed: 1,
          smsSkipped: 0,
        }),
      }),
    );
  });

  it("records a mid-run provider refusal as failed delivery evidence", async () => {
    seedSmsSnapshot([{ userId: "member-1", phone: "251911234567" }]);
    mocks.currentById = {
      "member-1": {
        id: "member-1",
        phone: "251911234567",
        phoneVerifiedAt: new Date(),
      },
    };
    mocks.sendSms.mockResolvedValue({ sent: false, reason: "timeout", provider: "textbee" });

    await runBroadcast("broadcast-1");

    expect(mocks.smsRows).toEqual([
      expect.objectContaining({
        userId: "member-1",
        status: "FAILED",
        provider: "textbee",
        error: expect.stringContaining("timed out"),
      }),
    ]);
    expect(mocks.prisma.telegramBroadcast.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          smsRecipientCount: 1,
          smsDeliveredCount: 0,
          smsFailedCount: 1,
        }),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          smsOutcome: "FAILED",
          smsProviderFailed: 1,
          smsSkipped: 0,
          smsUnconfirmed: 0,
        }),
      }),
    );
  });

  it("re-checks eligibility before every SMS and does not count a skip as a provider failure", async () => {
    seedSmsSnapshot([
      { userId: "opted-out", phone: "251911234567" },
      { userId: "changed-phone", phone: "251911234569" },
      { userId: "eligible", phone: "251911234568" },
    ]);
    mocks.currentById = {
      "changed-phone": {
        id: "changed-phone",
        phone: "251911234570",
        phoneVerifiedAt: new Date(),
      },
      eligible: {
        id: "eligible",
        phone: "251911234568",
        phoneVerifiedAt: new Date(),
      },
    };

    await runBroadcast("broadcast-1");

    expect(mocks.sendSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendSms).toHaveBeenCalledWith(
      expect.objectContaining({ phone: "251911234568" }),
    );
    expect(mocks.smsRows).toEqual([
      expect.objectContaining({
        userId: "opted-out",
        status: "FAILED",
        error: expect.stringContaining(SMS_COMPLIANCE_SKIP_PREFIX),
      }),
      expect.objectContaining({
        userId: "changed-phone",
        status: "FAILED",
        error: expect.stringContaining(SMS_COMPLIANCE_SKIP_PREFIX),
      }),
      expect.objectContaining({
        userId: "eligible",
        status: "SENT",
        provider: "textbee",
        error: null,
      }),
    ]);
    expect(mocks.prisma.telegramBroadcast.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PARTIAL",
          smsRecipientCount: 3,
          smsDeliveredCount: 1,
          smsFailedCount: 2,
        }),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.partial",
        metadata: expect.objectContaining({
          smsOutcome: "PARTIAL",
          smsProviderFailed: 0,
          smsSkipped: 2,
        }),
      }),
    );
  });

  it("recovers missing SMS evidence when the worker dies", async () => {
    seedSmsSnapshot([{ userId: "member-1", phone: "251911234567" }]);

    await markBroadcastFailure("broadcast-1", new Error("redis connection lost"));
    await markBroadcastFailure("broadcast-1", new Error("redis connection lost"));

    // Recovery is idempotent: one snapshot row, closed once.
    expect(mocks.smsRows).toHaveLength(1);
    expect(mocks.smsRows[0]).toEqual(
      expect.objectContaining({
        userId: "member-1",
        status: "FAILED",
        error: expect.stringContaining(SMS_UNCONFIRMED_PREFIX),
      }),
    );
    expect(mocks.prisma.telegramBroadcast.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          smsRecipientCount: 1,
          smsDeliveredCount: 0,
          smsFailedCount: 1,
        }),
      }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "broadcast.failed",
        metadata: expect.objectContaining({
          smsRecipients: 1,
          smsOutcome: "FAILED",
          smsProviderFailed: 0,
          smsSkipped: 0,
          smsUnconfirmed: 1,
        }),
      }),
    );
  });

  it("does not let a late worker completion overwrite CANCELLED", async () => {
    seedSmsSnapshot([{ userId: "member-1", phone: "251911234567" }]);
    mocks.currentById = {
      "member-1": {
        id: "member-1",
        phone: "251911234567",
        phoneVerifiedAt: new Date(),
      },
    };
    // The admin cancels after the delivery batch but before the terminal write.
    // The evidence read is the first point where the worker is still SENDING.
    let evidenceReads = 0;
    mocks.prisma.broadcastSmsDelivery.count.mockImplementation(async ({
      where,
    }: {
      where: { broadcastId?: string; status?: unknown; error?: unknown };
    }) => {
      evidenceReads += 1;
      if (evidenceReads > 7) mocks.state.status = "CANCELLED";
      const prefix =
        where.error && typeof where.error === "object" && "startsWith" in where.error
          ? String((where.error as { startsWith: string }).startsWith)
          : null;
      return mocks.smsRows.filter((row) => {
        if (where.broadcastId && row.broadcastId !== where.broadcastId) return false;
        if (!mocks.matchesStatus(row.status, where)) return false;
        if (prefix && !row.error?.startsWith(prefix)) return false;
        return true;
      }).length;
    });

    await runBroadcast("broadcast-1");

    expect(mocks.prisma.telegramBroadcast.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "broadcast-1", status: "SENDING" } }),
    );
    expect(mocks.state.status).toBe("CANCELLED");
    expect(mocks.recordAuditEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "broadcast.completed" }),
    );
    expect(mocks.recordAuditEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "broadcast.failed" }),
    );
  });
});
