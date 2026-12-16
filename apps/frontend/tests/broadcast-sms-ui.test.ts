import { describe, expect, it } from "vitest";
import {
  broadcastCopyBudgets,
  broadcastReachCounts,
  buildBroadcastSendConfirmation,
  describeSmsProviderEvidence,
  deriveSmsLegStatus,
  exceedsSmsBroadcastLimit,
  exceedsTelegramBroadcastLimit,
  formatBroadcastTestToast,
  hasTelegramBroadcastDestination,
  SMS_CONTENT_LIMIT,
  smsComposedLength,
  type BroadcastSendPlan,
  type FormState,
} from "../src/pages/ops/pages/BroadcastCenter";

const baseForm: FormState = {
  name: "SMS-only notice",
  heading: "",
  body: "",
  imageUrl: "",
  linkUrl: "",
  linkLabel: "",
  audience: "ALL",
  sendToUsers: false,
  channelTarget: "",
  sendToEmail: false,
  emailSubject: "",
  sendToSms: true,
};

describe("SMS-only broadcast limits", () => {
  it("accepts exactly 1,600 visible SMS characters", () => {
    const form = { ...baseForm, body: "x".repeat(SMS_CONTENT_LIMIT) };

    expect(smsComposedLength(form)).toBe(1600);
    expect(exceedsSmsBroadcastLimit(form)).toBe(false);
    expect(broadcastCopyBudgets(form)).toEqual([
      {
        channel: "sms",
        label: "Visible SMS copy",
        used: 1600,
        limit: 1600,
        over: false,
      },
    ]);
  });

  it("rejects 1,601 visible SMS characters", () => {
    const form = { ...baseForm, body: "x".repeat(SMS_CONTENT_LIMIT + 1) };

    expect(smsComposedLength(form)).toBe(1601);
    expect(exceedsSmsBroadcastLimit(form)).toBe(true);
    expect(broadcastCopyBudgets(form)[0]?.over).toBe(true);
  });

  it("does not apply or display a Telegram budget to an SMS-only draft", () => {
    const form = {
      ...baseForm,
      imageUrl: "https://cdn.example.com/notice.png",
      body: "x".repeat(4200),
    };

    expect(hasTelegramBroadcastDestination(form)).toBe(false);
    expect(exceedsTelegramBroadcastLimit(form)).toBe(false);
    expect(exceedsSmsBroadcastLimit(form)).toBe(true);
    expect(broadcastCopyBudgets(form).map((budget) => budget.channel)).toEqual(["sms"]);
  });

  it("keeps both budgets for a mixed Telegram and SMS draft", () => {
    const form = {
      ...baseForm,
      sendToUsers: true,
      body: "x".repeat(1601),
    };

    expect(exceedsTelegramBroadcastLimit(form)).toBe(false);
    expect(exceedsSmsBroadcastLimit(form)).toBe(true);
    expect(broadcastCopyBudgets(form).map((budget) => budget.channel)).toEqual([
      "telegram",
      "sms",
    ]);
  });
});

describe("Telegram image caption budget", () => {
  it("uses the 1,024-character caption limit only when an image is selected", () => {
    const withoutImage = {
      ...baseForm,
      sendToUsers: true,
      sendToSms: false,
      body: "x".repeat(1025),
    };
    const withImage = { ...withoutImage, imageUrl: "https://cdn.example.com/notice.png" };

    expect(broadcastCopyBudgets(withoutImage)[0]).toMatchObject({
      channel: "telegram",
      label: "Telegram text",
      limit: 4096,
      over: false,
    });
    expect(broadcastCopyBudgets(withImage)[0]).toMatchObject({
      channel: "telegram",
      label: "Telegram caption",
      limit: 1024,
      over: true,
    });
  });
});

describe("send confirmation reach counts", () => {
  const plan = (
    counts: BroadcastSendPlan["counts"],
  ): BroadcastSendPlan => ({
    sendToUsers: false,
    sendToEmail: false,
    sendToSms: true,
    channelTarget: null,
    audienceLabel: "Everyone",
    counts,
  });

  it("treats an unknown count as unavailable rather than zero", () => {
    const counts = broadcastReachCounts(baseForm, {
      audience: "ALL",
      label: "Everyone",
      description: "",
      recipients: null,
      emailRecipients: null,
      smsRecipients: null,
    });
    const confirmation = buildBroadcastSendConfirmation(plan(counts));

    expect(counts.sms).toBeNull();
    expect(confirmation.ok).toBe(false);
    expect(confirmation.missing).toEqual(["SMS"]);
    expect(confirmation.description).toContain("unavailable");
    expect(confirmation.description).not.toContain("0 SMS");
  });

  it("allows a confirmed zero count and describes it honestly", () => {
    const confirmation = buildBroadcastSendConfirmation(
      plan({ telegram: null, email: null, sms: 0 }),
    );

    expect(confirmation.ok).toBe(true);
    expect(confirmation.description).toContain("no SMS messages");
  });

  it("treats an omitted counter as unavailable rather than zero", () => {
    const confirmation = buildBroadcastSendConfirmation({
      ...plan({ telegram: null, email: null, sms: undefined as unknown as number }),
      counts: {
        telegram: null,
        email: null,
        sms: undefined as unknown as number,
      },
    });

    expect(confirmation.ok).toBe(false);
    expect(confirmation.missing).toEqual(["SMS"]);
  });

  it("does not require an audience count for a channel-only post", () => {
    const confirmation = buildBroadcastSendConfirmation({
      sendToUsers: false,
      sendToEmail: false,
      sendToSms: false,
      channelTarget: "@yekis_updates",
      audienceLabel: "Everyone",
      counts: { telegram: null, email: null, sms: null },
    });

    expect(confirmation.ok).toBe(true);
    expect(confirmation.missing).toEqual([]);
    expect(confirmation.description).toContain("one Telegram channel post");
  });
});

describe("durable SMS provider status", () => {
  it("distinguishes zero accepted from provider acceptance", () => {
    expect(
      deriveSmsLegStatus({
        status: "SENT",
        recipientCount: 4,
        acceptedCount: 0,
        failedCount: 4,
        error: null,
      }).state,
    ).toBe("not-accepted");
  });

  it("does not use a missing timestamp to infer a cancelled SMS outcome", () => {
    expect(
      deriveSmsLegStatus({
        status: "CANCELLED",
        recipientCount: 4,
        acceptedCount: null,
        failedCount: null,
        error: null,
      }).state,
    ).toBe("unconfirmed");
  });

  it("reports acceptance that happened before cancellation", () => {
    expect(
      deriveSmsLegStatus({
        status: "CANCELLED",
        recipientCount: 4,
        acceptedCount: 2,
        failedCount: 2,
        error: null,
      }).state,
    ).toBe("cancelled-after-acceptance");
  });

  it("reports a cancellation with no recorded provider acceptance", () => {
    expect(
      deriveSmsLegStatus({
        status: "CANCELLED",
        recipientCount: 4,
        acceptedCount: 0,
        failedCount: 0,
        error: null,
      }).state,
    ).toBe("cancelled-before-acceptance");
  });

  it("reports a provider outage instead of claiming delivery", () => {
    const status = deriveSmsLegStatus({
      status: "FAILED",
      recipientCount: 4,
      acceptedCount: 0,
      failedCount: 4,
      error: "SMS delivery is not configured on this server.",
    });

    expect(status.state).toBe("provider-unavailable");
    expect(status.label).toContain("unavailable");
  });
});

describe("provider evidence wording", () => {
  it("does not turn a missing provider id into proof that no call was made", () => {
    expect(describeSmsProviderEvidence(null)).toBe(
      "No provider recorded for this row; a missing provider id does not prove whether a provider call was made.",
    );
  });

  it("uses provider acceptance rather than handset delivery in test copy", () => {
    const toast = formatBroadcastTestToast({
      telegramSent: true,
      emailSent: false,
      smsSent: true,
      warnings: [],
    });

    expect(toast).toContain(
      "Provider accepted the test through Telegram and the SMS provider",
    );
    expect(toast).toContain("not a handset receipt");
    expect(toast).not.toContain("Test sent");
  });
});
