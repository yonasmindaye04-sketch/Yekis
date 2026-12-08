// Chat email: the per-message letter chat used to send is gone, replaced by
// ONE batched "waiting for your reply" reminder. These tests pin the two
// halves of that promise — no email per message, one email after the wait —
// without a database. Prisma, the mail transport and the two other delivery
// channels are mocked; the rules under test are the real ones.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockSendChatReminder, mockSendMovementEmail, mockEnv } =
  vi.hoisted(() => {
    const env = {
      CHAT_EMAIL_REMINDER_AFTER_MINUTES: 30,
      CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES: 180,
      CHAT_EMAIL_REMINDER_MAX_COUNT: 1,
      FRONTEND_URL: "https://app.yekis.test/",
    };
    return {
      mockEnv: env,
      mockSendChatReminder: vi.fn(),
      mockSendMovementEmail: vi.fn(),
      mockPrisma: {
        conversation: { findMany: vi.fn() },
        chatEmailReminder: {
          findMany: vi.fn(),
          upsert: vi.fn(),
          deleteMany: vi.fn(),
        },
        notification: { create: vi.fn(), update: vi.fn() },
        user: { findUnique: vi.fn() },
      },
    };
  });

vi.mock("../src/config/env.js", () => ({ env: mockEnv }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/email/email.service.js", () => ({
  sendChatReminderEmail: mockSendChatReminder,
  sendPlatformMovementEmail: mockSendMovementEmail,
}));
vi.mock("../src/modules/notifications/sms.client.js", () => ({
  sendSms: vi.fn().mockResolvedValue({ sent: false }),
}));
vi.mock("../src/modules/notifications/telegram.client.js", () => ({
  sendTelegramPush: vi.fn().mockResolvedValue({ sent: false }),
}));

const {
  chatReminderDecision,
  chatReminderDue,
  describeWait,
  sendDueChatReminders,
} = await import("../src/modules/chat/chatReminder.service.js");
const { emailsForNotificationType, processNotification } = await import(
  "../src/modules/notifications/notification.service.js"
);

const MINUTE = 60_000;
// The scan takes its own "now" from the clock, so the fixtures have to be
// anchored to it rather than to a date frozen in the future.
const NOW = new Date();
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);

describe("chatReminderDue", () => {
  it("does not remind during the grace period", () => {
    expect(
      chatReminderDue({
        now: NOW,
        latestMessageAt: ago(29),
        afterMinutes: 30,
      }),
    ).toBe(false);
  });

  it("reminds exactly when the wait is reached", () => {
    expect(
      chatReminderDue({
        now: NOW,
        latestMessageAt: ago(30),
        afterMinutes: 30,
      }),
    ).toBe(true);
  });

  it("honours the one-hour setting", () => {
    const params = { now: NOW, latestMessageAt: ago(45) };
    expect(chatReminderDue({ ...params, afterMinutes: 30 })).toBe(true);
    expect(chatReminderDue({ ...params, afterMinutes: 60 })).toBe(false);
  });
});

describe("chatReminderDecision", () => {
  const base = {
    now: NOW,
    latestMessageId: "m-2",
    latestMessageAt: ago(60),
    afterMinutes: 30,
    cooldownMinutes: 180,
    maxCount: 2,
  };

  it("sends the first reminder for an unanswered conversation", () => {
    expect(chatReminderDecision({ ...base, previous: null })).toEqual({ send: true });
  });

  it("never emails the same message twice", () => {
    expect(
      chatReminderDecision({
        ...base,
        previous: {
          lastNotifiedMessageId: "m-2",
          reminderCount: 1,
          lastSentAt: ago(120),
        },
      }),
    ).toEqual({ send: false, reason: "already-sent" });
  });

  it("stops at the configured cap", () => {
    expect(
      chatReminderDecision({
        ...base,
        previous: {
          lastNotifiedMessageId: "m-1",
          reminderCount: 2,
          lastSentAt: ago(600),
        },
      }),
    ).toEqual({ send: false, reason: "max-reached" });
  });

  it("waits for the cooldown before following up on a new message", () => {
    expect(
      chatReminderDecision({
        ...base,
        previous: {
          lastNotifiedMessageId: "m-1",
          reminderCount: 1,
          lastSentAt: ago(30),
        },
      }),
    ).toEqual({ send: false, reason: "cooling-down" });
  });

  it("follows up on a new message once the cooldown has passed", () => {
    expect(
      chatReminderDecision({
        ...base,
        previous: {
          lastNotifiedMessageId: "m-1",
          reminderCount: 1,
          lastSentAt: ago(240),
        },
      }),
    ).toEqual({ send: true });
  });

  it("is off entirely when the cap is zero", () => {
    expect(
      chatReminderDecision({ ...base, maxCount: 0, previous: null }),
    ).toEqual({ send: false, reason: "max-reached" });
  });
});

describe("describeWait", () => {
  it("reads as plain English in the email", () => {
    expect(describeWait(40 * MINUTE)).toBe("about 40 minutes");
    expect(describeWait(3 * 60 * MINUTE)).toBe("about 3 hours");
    expect(describeWait(2 * 24 * 60 * MINUTE)).toBe("about 2 days");
  });
});

describe("sendDueChatReminders", () => {
  const participant = (
    userId: string,
    opts: {
      email?: string;
      lastReadAt?: Date | null;
      displayName?: string;
    } = {},
  ) => ({
    userId,
    lastReadAt: opts.lastReadAt ?? null,
    user: {
      email: opts.email ?? `${userId}@example.com`,
      displayName: opts.displayName ?? userId,
      firstName: null,
    },
  });

  const conversation = (params: {
    id: string;
    senderId?: string;
    participants: ReturnType<typeof participant>[];
    minutesAgo?: number;
    subject?: string;
  }) => ({
    id: params.id,
    type: "DIRECT",
    subject: params.subject ?? "Website redesign",
    participants: params.participants,
    messages: [
      {
        id: `${params.id}-latest`,
        body: "Could you send the updated files today?",
        createdAt: ago(params.minutesAgo ?? 45),
        senderId: params.senderId ?? "alice",
        sender: { displayName: "Alice Bekele", firstName: null },
      },
    ],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockEnv.CHAT_EMAIL_REMINDER_AFTER_MINUTES = 30;
    mockEnv.CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES = 180;
    mockEnv.CHAT_EMAIL_REMINDER_MAX_COUNT = 1;
    mockSendChatReminder.mockResolvedValue({ success: true });
    mockPrisma.chatEmailReminder.findMany.mockResolvedValue([]);
    mockPrisma.chatEmailReminder.upsert.mockResolvedValue({});
  });

  it("emails one reminder for a conversation left unanswered", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [
          participant("alice", { lastReadAt: NOW }),
          participant("bob", { displayName: "Bob" }),
        ],
      }),
    ]);

    const result = await sendDueChatReminders();

    expect(result).toEqual({ users: 1, sent: 1, conversations: 1 });
    expect(mockSendChatReminder).toHaveBeenCalledTimes(1);
    const email = mockSendChatReminder.mock.calls[0][0];
    expect(email.email).toBe("bob@example.com");
    expect(email.total).toBe(1);
    expect(email.conversations[0]).toMatchObject({
      senderName: "Alice Bekele",
      preview: "Could you send the updated files today?",
      waitingFor: "about 45 minutes",
    });
    expect(email.conversations[0].url).toBe(
      "https://app.yekis.test/#/chat?conversationId=conv-1",
    );
    expect(mockPrisma.chatEmailReminder.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          conversationId_userId: { conversationId: "conv-1", userId: "bob" },
        },
      }),
    );
  });

  it("does not remind someone who already read the thread", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [
          participant("alice", { lastReadAt: NOW }),
          participant("bob", { lastReadAt: ago(10) }),
        ],
      }),
    ]);

    const result = await sendDueChatReminders();

    expect(result.sent).toBe(0);
    expect(mockSendChatReminder).not.toHaveBeenCalled();
  });

  it("does not remind the member who sent the last message", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [
          participant("alice"),
          participant("bob", { lastReadAt: ago(5) }),
        ],
      }),
    ]);

    const result = await sendDueChatReminders();

    expect(result.sent).toBe(0);
    expect(mockSendChatReminder).not.toHaveBeenCalledWith(
      expect.objectContaining({ email: "alice@example.com" }),
    );
  });

  it("waits for the configured delay", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        minutesAgo: 10,
        participants: [participant("alice"), participant("bob")],
      }),
    ]);

    expect((await sendDueChatReminders()).sent).toBe(0);

    mockEnv.CHAT_EMAIL_REMINDER_AFTER_MINUTES = 5;
    expect((await sendDueChatReminders()).sent).toBe(1);
  });

  it("batches several unanswered conversations into ONE email", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [participant("alice"), participant("bob")],
      }),
      conversation({
        id: "conv-2",
        senderId: "carol",
        minutesAgo: 180,
        participants: [participant("carol"), participant("bob")],
      }),
    ]);

    const result = await sendDueChatReminders();

    expect(result).toEqual({ users: 1, sent: 1, conversations: 2 });
    expect(mockSendChatReminder).toHaveBeenCalledTimes(1);
    const email = mockSendChatReminder.mock.calls[0][0];
    expect(email.total).toBe(2);
    expect(email.conversations.map((c: { url: string }) => c.url)).toEqual([
      "https://app.yekis.test/#/chat?conversationId=conv-1",
      "https://app.yekis.test/#/chat?conversationId=conv-2",
    ]);
    expect(mockPrisma.chatEmailReminder.upsert).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a reminder the bookkeeping says was already sent", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [participant("alice"), participant("bob")],
      }),
    ]);
    mockPrisma.chatEmailReminder.findMany.mockResolvedValue([
      {
        conversationId: "conv-1",
        userId: "bob",
        lastNotifiedMessageId: "conv-1-latest",
        reminderCount: 1,
        lastSentAt: ago(60),
      },
    ]);

    const result = await sendDueChatReminders();

    expect(result.sent).toBe(0);
    expect(mockSendChatReminder).not.toHaveBeenCalled();
  });

  it("skips placeholder accounts with nowhere to send mail", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [
          participant("alice"),
          participant("bob", { email: "bob@yekis.local" }),
        ],
      }),
    ]);

    expect((await sendDueChatReminders()).sent).toBe(0);
  });

  it("sends nothing at all when chat email is disabled", async () => {
    mockEnv.CHAT_EMAIL_REMINDER_MAX_COUNT = 0;

    expect(await sendDueChatReminders()).toEqual({
      users: 0,
      sent: 0,
      conversations: 0,
    });
    expect(mockPrisma.conversation.findMany).not.toHaveBeenCalled();
  });

  it("records nothing when the mail transport reports failure", async () => {
    mockPrisma.conversation.findMany.mockResolvedValue([
      conversation({
        id: "conv-1",
        participants: [participant("alice"), participant("bob")],
      }),
    ]);
    mockSendChatReminder.mockResolvedValue({ success: false });

    const result = await sendDueChatReminders();

    expect(result.sent).toBe(0);
    expect(mockPrisma.chatEmailReminder.upsert).not.toHaveBeenCalled();
  });
});

describe("per-message chat email", () => {
  it("is never sent for a chat message", () => {
    expect(emailsForNotificationType("new-message")).toBe(false);
  });

  it("still applies to money, dispute and proposal events", () => {
    for (const type of [
      "escrow-released",
      "dispute-raised",
      "proposal-accepted",
      "security-breach",
      "an-event-added-next-year",
    ]) {
      expect(emailsForNotificationType(type)).toBe(true);
    }
  });

  it("keeps the in-app record and pushes, and sends no email for new-message", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "bob",
      email: "bob@example.com",
      phone: "+251911000000",
      displayName: "Bob",
      firstName: "Bob",
    });
    mockPrisma.notification.create.mockResolvedValue({
      id: "notif-1",
      createdAt: NOW,
    });

    await processNotification({
      userId: "bob",
      type: "new-message",
      message: 'New message from Alice: "hello"',
      metadata: { conversationId: "conv-1" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
    expect(mockSendMovementEmail).not.toHaveBeenCalled();
  });

  it("still emails the notification types that matter", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "bob",
      email: "bob@example.com",
      phone: "+251911000000",
      displayName: "Bob",
      firstName: "Bob",
    });
    mockPrisma.notification.create.mockResolvedValue({
      id: "notif-2",
      createdAt: NOW,
    });
    mockSendMovementEmail.mockResolvedValue({ success: true });

    await processNotification({
      userId: "bob",
      type: "escrow-released",
      message: "Escrow released to your wallet.",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockSendMovementEmail).toHaveBeenCalledTimes(1);
  });
});
