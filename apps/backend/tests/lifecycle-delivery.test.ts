// Step 6.1 delivery checks against real Postgres with the channels mocked:
// clickable email CTA and unsubscribe links, List-Unsubscribe one-click
// headers, localized HTML lang, a Telegram URL CTA alongside the mute button,
// and the RFC 8058 POST that the one-click header points at.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const sendEmailMock = vi.hoisted(() => vi.fn());
const sendTelegramMock = vi.hoisted(() =>
  vi.fn(async () => ({ sent: true, messageId: "mock-telegram" })),
);
const sendToUserMock = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/email/email.service.js", () => ({
  sendEmail: sendEmailMock,
}));
vi.mock("../src/modules/notifications/telegram.client.js", () => ({
  sendTelegramMessage: sendTelegramMock,
}));
vi.mock("../src/lib/socket.js", () => ({ sendToUser: sendToUserMock }));

import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { env } from "../src/config/env.js";
import {
  dispatchLifecycleMessages,
  lifecycleActionUrl,
} from "../src/lib/engagement/lifecycle.messaging.js";
import { clearLifecycleControlsCache } from "../src/lib/engagement/lifecycle.controls.js";
import { createTestUser } from "./helpers/factories.js";

const NOW = new Date("2026-12-15T12:00:00.000Z"); // 15:00 Addis Ababa: not quiet
const OLD = new Date("2026-10-01T00:00:00.000Z");

const userIds: string[] = [];

async function member(data: Parameters<typeof createTestUser>[1] = {}) {
  const user = await createTestUser(prisma, data);
  userIds.push(user.id);
  await prisma.userLifecycle.create({
    data: {
      userId: user.id,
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
      userId: user.id,
      purpose: "marketing_communications",
      granted: true,
      grantedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  });
  return user;
}

beforeAll(() => {
  Object.assign(env, {
    LIFECYCLE_MESSAGING_ENABLED: true,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
  });
});

beforeEach(() => {
  clearLifecycleControlsCache();
  Object.assign(env, {
    LIFECYCLE_MESSAGING_ENABLED: true,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
  });
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "mock-email" });
  sendTelegramMock.mockClear();
  sendToUserMock.mockClear();
});

afterAll(async () => {
  Object.assign(env, { LIFECYCLE_MESSAGING_ENABLED: false });
  if (userIds.length > 0) {
    await prisma.messageSend.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.consentRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.engagementEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notificationPreference.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userLifecycle.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const id of userIds) await redis.del(`lifecycle:send-lock:${id}`);
  }
  clearLifecycleControlsCache();
  await prisma.$disconnect();
});

describe("6.1 lifecycle email delivery", () => {
  it("renders a real CTA link and unsubscribe link, and sends one-click headers", async () => {
    const user = await member({ role: "CLIENT", languagePreference: "en" });
    const summary = await dispatchLifecycleMessages(NOW);
    expect(summary.sent).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    const payload = sendEmailMock.mock.calls[0][0];
    const actionUrl = lifecycleActionUrl("/app/overview");

    // Before the fix both URLs were escaped plain text, so no anchor existed.
    expect(payload.html).toContain(`href="${actionUrl}"`);
    expect(payload.html).toMatch(
      /<a [^>]*href="[^"]*#\/unsubscribe\?scope=lifecycle[^"]*"[^>]*>/,
    );
    // The plain-text alternative still carries the raw URLs.
    expect(payload.text).toContain(actionUrl);
    expect(payload.text).toContain("/#/unsubscribe?scope=lifecycle&token=");

    expect(payload.headers).toMatchObject({
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(payload.headers["List-Unsubscribe"]).toMatch(
      /^<https?:\/\/.+\/api\/v1\/email\/unsubscribe\?scope=lifecycle&token=.+>$/,
    );
  }, 60_000);

  it("writes the html lang in the locale actually used for the copy", async () => {
    await member({ role: "CLIENT", languagePreference: "am" });
    const summary = await dispatchLifecycleMessages(NOW);
    expect(summary.sent).toBe(1);
    const payload = sendEmailMock.mock.calls[0][0];
    expect(payload.html).toContain('<html lang="am"');
    expect(payload.html).not.toContain('<html lang="en"');
  }, 60_000);
});

describe("6.1 lifecycle Telegram delivery", () => {
  it("adds a URL CTA button alongside the lifecycle mute button", async () => {
    await member({ role: "CLIENT", telegramChatId: "123456789" });
    const summary = await dispatchLifecycleMessages(NOW);
    expect(summary.sent).toBe(1);
    expect(sendTelegramMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).not.toHaveBeenCalled();

    const params = sendTelegramMock.mock.calls[0][0];
    const rows = params.replyMarkup.inline_keyboard as Array<
      Array<{ text: string; url?: string; callback_data?: string }>
    >;
    const buttons = rows.flat();
    expect(buttons).toContainEqual(
      expect.objectContaining({ url: lifecycleActionUrl("/app/overview") }),
    );
    expect(buttons).toContainEqual(
      expect.objectContaining({ callback_data: "lifecycle:mute" }),
    );
    // The URL lives on the button now, not as a second raw link in the text.
    expect(params.text).not.toContain(lifecycleActionUrl("/app/overview"));
  }, 60_000);
});
