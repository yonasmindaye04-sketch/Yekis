import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client";
import {
  errorMessage,
  supportApi,
} from "../src/features/ai-support/api/controlPlane";
import {
  formatDurationMs,
  formatPercent,
  formatScore,
  formatRelative,
  titleCase,
} from "../src/features/ai-support/utils/format";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  api.clearToken();
});

describe("supportApi control-plane request mapping", () => {
  it("sends shell, agent-config and conversation requests to /api/v1/ai-support", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse({ ok: true }));

    await supportApi.shell();
    await supportApi.replyConversation("c-1", "Hello", true);
    await supportApi.updateAgentConfig({ enabled: true, changeNote: "test" });
    await supportApi.runWorkflow("wf-1", { dryRun: true });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    const calls = fetchSpy.mock.calls.map(([url, init]) => ({
      url: String(url),
      method: (init as RequestInit | undefined)?.method ?? "GET",
      body: (init as RequestInit | undefined)?.body,
    }));

    expect(calls[0]).toMatchObject({ method: "GET" });
    expect(calls[0].url).toContain("/api/v1/ai-support/shell");

    expect(calls[1]).toMatchObject({ method: "POST" });
    expect(calls[1].url).toContain("/api/v1/ai-support/conversations/c-1/messages");
    expect(JSON.parse(String(calls[1].body))).toEqual({
      body: "Hello",
      internal: true,
    });

    expect(calls[2]).toMatchObject({ method: "PUT" });
    expect(calls[2].url).toContain("/api/v1/ai-support/agent-config");
    expect(JSON.parse(String(calls[2].body))).toEqual({
      enabled: true,
      changeNote: "test",
    });

    expect(calls[3]).toMatchObject({ method: "POST" });
    expect(calls[3].url).toContain("/api/v1/ai-support/workflows/wf-1/run");
    expect(JSON.parse(String(calls[3].body))).toEqual({ dryRun: true });
  });

  it("encodes query parameters and path ids", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse({ ok: true }));

    await supportApi.logs({ q: "refund failed", category: "Agent actions", page: 2 });
    await supportApi.knowledgeDocument("doc / 1");

    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      "/api/v1/ai-support/logs?q=refund+failed&category=Agent+actions&page=2",
    );
    expect(String(fetchSpy.mock.calls[1][0])).toContain(
      "/api/v1/ai-support/knowledge/docs/doc%20%2F%201",
    );
  });

  it("surfaces backend JSON error messages instead of fabricating data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { error: "VALIDATION_ERROR", message: "title: String must contain at least 2 character(s)" },
        400,
      ),
    );

    await expect(
      supportApi.uploadKnowledge({ title: "x", content: "not enough" }),
    ).rejects.toThrow("title: String must contain at least 2 character(s)");
  });

  it("does not fall back to offline sample data when the network fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));

    await expect(supportApi.overview("30d")).rejects.toThrow("fetch failed");
  });
});

describe("control-plane formatting helpers", () => {
  it("renders unknown or null metrics as a dash instead of inventing zero", () => {
    expect(formatPercent(null)).toBe("-");
    expect(formatScore(undefined)).toBe("-");
    expect(formatDurationMs(null)).toBe("-");
    expect(formatRelative(null)).toBe("-");
    expect(formatRelative("not-a-date")).toBe("-");
  });

  it("formats real values", () => {
    expect(formatPercent(70.94, 1)).toBe("70.9%");
    expect(formatScore(0.875)).toBe("88%");
    expect(formatDurationMs(820)).toBe("820ms");
    expect(formatDurationMs(1500)).toBe("1.5s");
    expect(titleCase("SUPPORT_AGENT")).toBe("Support Agent");
  });

  it("extracts a message from errors and falls back honestly", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage(null)).toMatch(/Request failed/);
  });
});
