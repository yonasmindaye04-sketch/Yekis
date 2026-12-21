import { describe, expect, it } from "vitest";
import {
  broadcastSmsUnsubscribeUrl,
  classifySmsFailure,
  createBroadcastSmsUnsubscribeToken,
  describeSmsProviderFailure,
  fitsSmsLimits,
  renderBroadcastSms,
  SMS_COMPLIANCE_SKIP_PREFIX,
  SMS_CONTENT_LIMIT,
  SMS_UNCONFIRMED_PREFIX,
  verifyBroadcastSmsUnsubscribeToken,
} from "../src/modules/bot/broadcast.sms.js";
import {
  resolveBroadcastStatus,
  smsAudienceWhere,
} from "../src/modules/bot/broadcast.message.js";
import {
  verifyBroadcastUnsubscribeToken,
  verifyLifecycleUnsubscribeToken,
} from "../src/modules/bot/broadcast.email.js";

describe("broadcast SMS opt-out token", () => {
  it("round-trips the member id", () => {
    const token = createBroadcastSmsUnsubscribeToken("user_123");
    expect(verifyBroadcastSmsUnsubscribeToken(token)).toBe("user_123");
  });

  it("cannot be replayed as an email or lifecycle token", () => {
    const token = createBroadcastSmsUnsubscribeToken("user_123");
    expect(verifyBroadcastUnsubscribeToken(token)).toBeNull();
    expect(verifyLifecycleUnsubscribeToken(token)).toBeNull();
  });

  it("rejects a tampered payload or signature", () => {
    const token = createBroadcastSmsUnsubscribeToken("user_123");
    const [, , signature] = token.split(".");
    expect(verifyBroadcastSmsUnsubscribeToken(`v1.user_456.${signature}`)).toBeNull();
    expect(verifyBroadcastSmsUnsubscribeToken(`${token}x`)).toBeNull();
    expect(verifyBroadcastSmsUnsubscribeToken("not-a-token")).toBeNull();
  });

  it("builds the signed-out SMS preference URL", () => {
    const url = broadcastSmsUnsubscribeUrl("user_123");
    expect(url).toContain("/#/unsubscribe?scope=sms&token=");
    const token = decodeURIComponent(url.split("token=")[1] ?? "");
    expect(verifyBroadcastSmsUnsubscribeToken(token)).toBe("user_123");
  });
});

describe("broadcast SMS rendering", () => {
  const content = {
    heading: "Service update",
    body: "A maintenance window is open.",
    linkUrl: "https://yekis.example/releases",
    linkLabel: "Read the update",
  };

  it("renders plain text with a labelled link and signed opt-out", () => {
    const rendered = renderBroadcastSms(content, {
      unsubscribeUrl: "https://yekis.example/#/unsubscribe?scope=sms&token=t",
    });
    expect(rendered).toContain("Service update");
    expect(rendered).toContain("A maintenance window is open.");
    expect(rendered).toContain("Read the update: https://yekis.example/releases");
    expect(rendered).toContain("Stop SMS announcements:");
  });

  it("marks a test and does not expose an opt-out token", () => {
    const rendered = renderBroadcastSms(content, {
      test: true,
      unsubscribeUrl: "https://yekis.example/#/unsubscribe?scope=sms&token=t",
    });
    expect(rendered).toContain("[Test] Service update");
    expect(rendered).toContain("This test was requested");
    expect(rendered).not.toContain("Stop SMS announcements");
    expect(rendered).not.toContain("token=t");
  });

  it("marks a headingless test as a test", () => {
    const rendered = renderBroadcastSms(
      {
        heading: null,
        body: "A maintenance window is open.",
        linkUrl: null,
        linkLabel: null,
      },
      { test: true },
    );
    expect(rendered.startsWith("[Test] A maintenance window is open.")).toBe(true);
    expect(rendered).toContain("This test was requested");
    expect(rendered).not.toContain("Stop SMS announcements");
  });

  it("drops a link that is not a public web URL", () => {
    const rendered = renderBroadcastSms({
      ...content,
      linkUrl: "javascript:alert(1)",
    });
    expect(rendered).not.toContain("javascript:");
  });

  it("enforces the visible SMS copy limit", () => {
    expect(
      fitsSmsLimits({
        heading: null,
        body: "x".repeat(SMS_CONTENT_LIMIT),
        linkUrl: null,
        linkLabel: null,
      }).ok,
    ).toBe(true);
    const over = fitsSmsLimits({
      heading: null,
      body: "x".repeat(SMS_CONTENT_LIMIT + 1),
      linkUrl: null,
      linkLabel: null,
    });
    expect(over.ok).toBe(false);
    expect(over.reason).toContain(String(SMS_CONTENT_LIMIT));
  });
});

describe("SMS failure evidence", () => {
  it("distinguishes provider failures, compliance skips and unconfirmed worker stops", () => {
    expect(classifySmsFailure("The SMS provider timed out.")).toBe("PROVIDER_FAILURE");
    expect(classifySmsFailure(`${SMS_COMPLIANCE_SKIP_PREFIX} opted out`)).toBe(
      "COMPLIANCE_SKIP",
    );
    expect(classifySmsFailure(`${SMS_UNCONFIRMED_PREFIX} before delivery was recorded`)).toBe(
      "UNCONFIRMED",
    );
  });

  it("turns provider refusal codes into useful recipient errors", () => {
    expect(describeSmsProviderFailure("network_error")).toContain("could not be reached");
    expect(describeSmsProviderFailure("http_503")).toContain("http_503");
    expect(describeSmsProviderFailure()).toContain("refused");
  });
});

describe("SMS audience and final status", () => {
  it("requires a verified phone and an active SMS opt-in", () => {
    expect(smsAudienceWhere("ALL")).toEqual({
      isSuspended: false,
      isGuestContact: false,
      phoneVerifiedAt: { not: null },
      smsBroadcastOptOutAt: null,
    });
    expect(smsAudienceWhere("CLIENTS").role).toEqual({ in: ["CLIENT", "BOTH"] });
    expect(smsAudienceWhere("STAFF").staffRole).toEqual({ not: null });
  });

  it("reports an SMS-only run as sent, partial or failed", () => {
    const base = {
      sendToUsers: false,
      delivered: 0,
      failed: 0,
      channelTarget: null,
      channelStatus: null,
      sendToEmail: false,
      sendToSms: true,
    };
    expect(resolveBroadcastStatus({ ...base, smsDelivered: 2, smsFailed: 0 })).toBe("SENT");
    expect(resolveBroadcastStatus({ ...base, smsDelivered: 2, smsFailed: 1 })).toBe("PARTIAL");
    expect(resolveBroadcastStatus({ ...base, smsDelivered: 0, smsFailed: 2 })).toBe("FAILED");
  });
});
