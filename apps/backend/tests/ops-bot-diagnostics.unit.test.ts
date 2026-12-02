import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnv: Record<string, unknown> = {
  NODE_ENV: "development",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret-long-enough-123456",
  TELEGRAM_API_TIMEOUT_MS: 200,
  FRONTEND_URL: "http://localhost:5173",
  API_PUBLIC_URL: "http://localhost:4000",
  TELEGRAM_POLLING_ENABLED: false,
};

vi.mock("../src/config/env.js", () => ({
  env: mockEnv,
}));

vi.mock("../src/lib/redis.js", () => {
  const noopClient = {
    status: "ready",
    get: vi.fn(async () => null),
    set: vi.fn(async () => "OK"),
    del: vi.fn(async () => 0),
    on: vi.fn(),
  };
  return {
    redis: noopClient,
    getRedisClient: () => noopClient,
  };
});

vi.mock("../src/modules/admin/permissions.js", () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../src/middleware/auth.js", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "admin-1", staffRole: "SUPER_ADMIN", role: "CLIENT" };
    req.staffUser = { id: "admin-1", staffRole: "SUPER_ADMIN" };
    next();
  },
  requireFreshAuth: () => (_req: any, _res: any, next: any) => next(),
}));

const botService = await import("../src/modules/bot/bot.service.js");
const { default: botRoutes } = await import("../src/modules/bot/bot.routes.js");

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/telegram", botRoutes);
  return app;
}

describe("OPS-14: /telegram/health and /telegram/info structured diagnostics (never 500)", () => {
  beforeEach(async () => {
    mockEnv.TELEGRAM_BOT_TOKEN = "";
    await botService.stopBot();
  });

  it("reports status='not_configured' with HTTP 200 on /health and /info when TELEGRAM_BOT_TOKEN is unset", async () => {
    const app = makeApp();

    const health = await request(app).get("/api/v1/telegram/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("not_configured");

    const info = await request(app).get("/api/v1/telegram/info");
    expect(info.status).toBe(200);
    expect(info.body.status).toBe("not_configured");
    expect(info.body.bot).toBeNull();
  });

  it("reports status='ok' when getMe and getWebhookInfo succeed in polling mode", async () => {
    mockEnv.TELEGRAM_BOT_TOKEN = "123456:valid-token";
    const bot = botService.createBot();
    vi.spyOn(bot.api, "getMe").mockResolvedValue({
      id: 777,
      is_bot: true,
      first_name: "YekisBot",
      username: "YekisTestBot",
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    } as never);
    vi.spyOn(bot.api, "getWebhookInfo").mockResolvedValue({
      url: "",
      has_custom_certificate: false,
      pending_update_count: 0,
    } as never);

    const app = makeApp();
    const health = await request(app).get("/api/v1/telegram/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    expect(health.body.transport).toBe("polling");
    expect(health.body.bot.username).toBe("YekisTestBot");

    const info = await request(app).get("/api/v1/telegram/info");
    expect(info.status).toBe(200);
    expect(info.body.status).toBe("ok");
    expect(info.body.bot.username).toBe("YekisTestBot");
  });

  it("reports status='degraded' when webhook has last_error_message", async () => {
    mockEnv.TELEGRAM_BOT_TOKEN = "123456:valid-token";
    const bot = botService.createBot();
    vi.spyOn(bot.api, "getMe").mockResolvedValue({
      id: 777,
      is_bot: true,
      first_name: "YekisBot",
      username: "YekisTestBot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    } as never);
    vi.spyOn(bot.api, "getWebhookInfo").mockResolvedValue({
      url: "https://api.yekis.test/api/v1/telegram/webhook",
      has_custom_certificate: false,
      pending_update_count: 4,
      last_error_date: 1700000000,
      last_error_message: "Wrong response from the webhook: 502 Bad Gateway",
    } as never);

    const app = makeApp();
    const health = await request(app).get("/api/v1/telegram/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("degraded");
    expect(health.body.transport).toBe("webhook");
    expect(health.body.webhook.pendingUpdateCount).toBe(4);

    const info = await request(app).get("/api/v1/telegram/info");
    expect(info.status).toBe(200);
    expect(info.body.status).toBe("degraded");
  });

  it("reports status='invalid_token' (never 500) when Bot API returns 401 Unauthorized", async () => {
    mockEnv.TELEGRAM_BOT_TOKEN = "123456:bad-token";
    const bot = botService.createBot();
    const err401 = Object.assign(new Error("Call to 'getMe' failed! (401: Unauthorized)"), {
      error_code: 401,
    });
    vi.spyOn(bot.api, "getMe").mockRejectedValue(err401);
    vi.spyOn(bot.api, "getWebhookInfo").mockRejectedValue(err401);

    const app = makeApp();
    const health = await request(app).get("/api/v1/telegram/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("invalid_token");

    const info = await request(app).get("/api/v1/telegram/info");
    expect(info.status).toBe(200);
    expect(info.body.status).toBe("invalid_token");
    expect(info.body.bot).toBeNull();
  });

  it("reports status='unreachable' (never 500) when api.telegram.org times out or errors", async () => {
    mockEnv.TELEGRAM_BOT_TOKEN = "123456:valid-token";
    const bot = botService.createBot();
    const netErr = new Error("fetch failed: ECONNREFUSED");
    vi.spyOn(bot.api, "getMe").mockRejectedValue(netErr);
    vi.spyOn(bot.api, "getWebhookInfo").mockRejectedValue(netErr);

    const app = makeApp();
    const health = await request(app).get("/api/v1/telegram/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("unreachable");

    const info = await request(app).get("/api/v1/telegram/info");
    expect(info.status).toBe(200);
    expect(info.body.status).toBe("unreachable");
    expect(info.body.bot).toBeNull();
  });
});
