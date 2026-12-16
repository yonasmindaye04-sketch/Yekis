import { describe, expect, it } from "vitest";
import { ApiClient } from "../src/api/client";
import { mockStore } from "../src/api/mockData";
import {
  toBroadcastAudienceOption,
  toBroadcastChannels,
  toBroadcastDetail,
  toBroadcastSummary,
} from "../src/pages/ops/opsApi";

const validSummary = {
  id: "broadcast-1",
  name: "Notice",
  heading: null,
  body: "Body",
  imageUrl: null,
  linkUrl: null,
  linkLabel: null,
  audience: "ALL",
  sendToUsers: false,
  channelTarget: null,
  channelStatus: null,
  channelMessageId: null,
  channelError: null,
  channelSentAt: null,
  sendToEmail: false,
  emailSubject: null,
  emailRecipientCount: 0,
  emailDeliveredCount: 0,
  emailFailedCount: 0,
  emailError: null,
  emailSentAt: null,
  sendToSms: true,
  smsRecipientCount: 5,
  smsDeliveredCount: 3,
  smsFailedCount: 1,
  smsError: null,
  smsSentAt: null,
  status: "SENDING",
  recipientCount: 0,
  deliveredCount: 0,
  failedCount: 0,
  lastError: null,
  queuedAt: null,
  startedAt: null,
  sentAt: null,
  createdAt: "2026-12-16T00:00:00.000Z",
  updatedAt: "2026-12-16T00:00:00.000Z",
  createdBy: { id: "admin-1", email: "admin@yekis.et", displayName: "Admin" },
  sentBy: null,
} as const;

describe("broadcast response mapping guards", () => {
  it("keeps missing audience counts unavailable instead of coercing them to zero", () => {
    const mapped = toBroadcastAudienceOption({
      audience: "ALL",
      label: "Everyone",
      description: "",
    } as unknown as Parameters<typeof toBroadcastAudienceOption>[0]);

    expect(mapped.recipients).toBeNull();
    expect(mapped.emailRecipients).toBeNull();
    expect(mapped.smsRecipients).toBeNull();
  });

  it("rejects a generic empty broadcast payload", () => {
    expect(() =>
      toBroadcastSummary({} as unknown as Parameters<typeof toBroadcastSummary>[0]),
    ).toThrow(/invalid or incomplete/i);
    expect(() =>
      toBroadcastChannels({} as unknown as Parameters<typeof toBroadcastChannels>[0]),
    ).toThrow(/invalid/i);
  });

  it("maps the legacy SMS delivered wire field to provider acceptance", () => {
    const mapped = toBroadcastSummary(
      validSummary as unknown as Parameters<typeof toBroadcastSummary>[0],
    );

    expect(mapped.smsAcceptedCount).toBe(3);
    expect(mapped.smsFailedCount).toBe(1);
  });

  it("keeps a missing SMS failure counter unavailable", () => {
    const mapped = toBroadcastSummary({
      ...validSummary,
      smsFailedCount: undefined,
    } as unknown as Parameters<typeof toBroadcastSummary>[0]);

    expect(mapped.smsAcceptedCount).toBe(3);
    expect(mapped.smsFailedCount).toBeNull();
  });

  it("drops malformed delivery rows while preserving a null provider id", () => {
    const mapped = toBroadcastDetail({
      ...validSummary,
      deliveries: [null, {}, { id: "bad" }],
      emailDeliveries: null,
      smsDeliveries: [
        null,
        {},
        {
          id: "sms-1",
          userId: "user-1",
          phone: "+251900000000",
          status: "FAILED",
          provider: null,
          error: "Provider refused the message.",
          sentAt: null,
          createdAt: "2026-12-16T00:01:00.000Z",
        },
      ],
    } as unknown as Parameters<typeof toBroadcastDetail>[0]);

    expect(mapped.deliveries).toEqual([]);
    expect(mapped.emailDeliveries).toEqual([]);
    expect(mapped.smsDeliveries).toHaveLength(1);
    expect(mapped.smsDeliveries[0]?.provider).toBeNull();
    expect(mapped.smsFailureCount).toBe(1);
  });
});

describe("offline broadcast mock", () => {
  it("fails explicitly instead of returning a generic empty broadcast object", () => {
    let thrown: unknown;
    try {
      mockStore.handleApiFallback("/api/v1/broadcasts", "GET");
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({
      code: "MOCK_BROADCAST_UNSUPPORTED",
      status: 501,
    });
  });

  it("blocks a mock-session broadcast call before it can fabricate a draft", async () => {
    const client = new ApiClient();
    client.setToken("mock-jwt-access-token");

    await expect(client.listBroadcasts()).rejects.toMatchObject({
      code: "MOCK_BROADCAST_UNSUPPORTED",
      status: 501,
    });
  });
});
