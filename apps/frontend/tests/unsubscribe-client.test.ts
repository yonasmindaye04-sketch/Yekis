import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../src/api/client";
import { classifyUnsubscribeError } from "../src/UnsubscribePage";

describe("public email unsubscribe client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts the signed token and returns the opt-out result", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ unsubscribed: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await new ApiClient().unsubscribeEmail("signed-token-value");

    expect(result).toEqual({ unsubscribed: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("/api/v1/email/unsubscribe");
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ token: "signed-token-value" }),
    );
  });

  it("posts the lifecycle scope when the member is pausing the reminders", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ unsubscribed: true, scope: "lifecycle" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await new ApiClient().unsubscribeEmail(
      "signed-token-value",
      "lifecycle",
    );

    expect(result).toEqual({ unsubscribed: true, scope: "lifecycle" });
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ token: "signed-token-value", scope: "lifecycle" }),
    );
  });

  it("posts the SMS scope when the member opts out of broadcast texts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ unsubscribed: true, scope: "sms" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await new ApiClient().unsubscribeEmail(
      "signed-token-value",
      "sms",
    );

    expect(result).toEqual({ unsubscribed: true, scope: "sms" });
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ token: "signed-token-value", scope: "sms" }),
    );
  });

  it("does not turn a missing account into a successful opt-out", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "NOT_FOUND" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value", "sms"),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("preserves the invalid-token response for an unusable signed link", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "INVALID_TOKEN" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value"),
    ).rejects.toMatchObject({ code: "INVALID_TOKEN", status: 400 });
  });

  it("surfaces a network failure instead of falling back to mock data", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value", "sms"),
    ).rejects.toMatchObject({ code: "API_NETWORK_ERROR", status: 0 });
  });

  it("treats an HTTP 200 offline proxy response as a failed opt-out", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ unsubscribed: true, scope: "sms" }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Yekis-Offline": "1",
        },
      }),
    );

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value", "sms"),
    ).rejects.toMatchObject({ code: "API_OFFLINE", status: 503 });
  });

  it("preserves rate-limit metadata for a retryable opt-out failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "RATE_LIMITED" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value", "sms"),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
  });

  it("preserves server-error metadata for a retryable opt-out failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "INTERNAL_ERROR" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      new ApiClient().unsubscribePreference("signed-token-value", "sms"),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR", status: 503 });
  });
});

describe("unsubscribe failure classification", () => {
  it("keeps an invalid signed token separate from temporary failures", () => {
    expect(
      classifyUnsubscribeError({ status: 400, code: "INVALID_TOKEN" }),
    ).toEqual({ kind: "invalid" });
    expect(classifyUnsubscribeError({ status: 404, code: "NOT_FOUND" })).toEqual({
      kind: "invalid",
    });
  });

  it("marks rate limiting, network failures, and server outages as transient", () => {
    expect(classifyUnsubscribeError({ status: 429, code: "RATE_LIMITED" })).toEqual({
      kind: "transient",
      transientReason: "rate-limit",
    });
    expect(classifyUnsubscribeError({ status: 0, code: "API_NETWORK_ERROR" })).toEqual({
      kind: "transient",
      transientReason: "network",
    });
    expect(classifyUnsubscribeError({ status: 503, code: "API_OFFLINE" })).toEqual({
      kind: "transient",
      transientReason: "server",
    });
  });
});
