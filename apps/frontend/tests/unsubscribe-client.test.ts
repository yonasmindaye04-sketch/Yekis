import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../src/api/client";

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
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("/api/v1/email/unsubscribe");
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(fetchSpy.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ token: "signed-token-value", scope: "lifecycle" }),
    );
  });

  it("does not turn a missing account into a successful opt-out", async () => {    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "NOT_FOUND" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(new ApiClient().unsubscribeEmail("signed-token-value")).rejects.toThrow();
  });

  it("surfaces a network failure instead of falling back to mock data", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));

    await expect(new ApiClient().unsubscribeEmail("signed-token-value")).rejects.toThrow(
      "offline",
    );
  });
});
