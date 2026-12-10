import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "../src/api/client";

function reauthResponse() {
  return new Response(JSON.stringify({ error: "REAUTH_REQUIRED", code: "REAUTH_REQUIRED" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
}

function ok(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("F-A: member step-up routes replay after a password confirmation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("funds a milestone after the handler confirms the password", async () => {
    const client = new ApiClient();
    client.setSession({ accessToken: "stale-jwt", refreshToken: "refresh-jwt" });
    const client2 = client as unknown as {
      request: (path: string, init: RequestInit, opts?: { strictHttpErrors?: boolean }) => Promise<unknown>;
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(reauthResponse())
      .mockResolvedValueOnce(ok({ ok: true, milestoneId: "ms-1" }));
    client.setReauthHandler(async () => {
      client.setSession({ accessToken: "fresh-jwt", refreshToken: "fresh-refresh" });
      return true;
    });
    const result = await client2.request(
      "/api/v1/escrow/fund-from-wallet",
      { method: "POST", body: JSON.stringify({ milestoneId: "ms-1" }) },
      { strictHttpErrors: true },
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ok: true, milestoneId: "ms-1" });
  });

  it("surfaces a cancellation instead of a false success when the prompt is dismissed", async () => {
    const client = new ApiClient();
    client.setSession({ accessToken: "stale-jwt", refreshToken: "refresh-jwt" });
    const client2 = client as unknown as {
      request: (path: string, init: RequestInit, opts?: { strictHttpErrors?: boolean }) => Promise<unknown>;
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reauthResponse());
    client.setReauthHandler(async () => false);
    await expect(
      client2.request("/api/v1/escrow/fund-from-wallet", { method: "POST" }, { strictHttpErrors: true }),
    ).rejects.toThrow(/cancelled|expired/i);
  });

  it("reuses one open prompt for parallel step-up requests (single confirm)", async () => {
    const client = new ApiClient();
    client.setSession({ accessToken: "stale-jwt", refreshToken: "refresh-jwt" });
    const client2 = client as unknown as {
      request: (path: string, init: RequestInit, opts?: { strictHttpErrors?: boolean }) => Promise<unknown>;
    };
    let prompts = 0;
    client.setReauthHandler(async () => {
      prompts += 1;
      await new Promise((r) => setTimeout(r, 10));
      client.setSession({ accessToken: "fresh-jwt", refreshToken: "fresh-refresh" });
      return true;
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      return auth === "Bearer stale-jwt" ? reauthResponse() : ok({ ok: true });
    });
    const results = await Promise.all([
      client2.request("/api/v1/escrow/fund-from-wallet", { method: "POST" }, { strictHttpErrors: true }),
      client2.request("/api/v1/escrow/milestones/release", { method: "POST" }, { strictHttpErrors: true }),
    ]);
    expect(results).toHaveLength(2);
    expect(prompts).toBe(1);
  });
});
