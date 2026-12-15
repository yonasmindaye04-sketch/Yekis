// Unsubscribe tokens expire (E3), and the public unsubscribe rate limit is
// keyed on the token hash plus the client address.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    JWT_ACCESS_SECRET: "unit-test-secret-for-hmac-signing",
    FRONTEND_URL: "https://yekis.io",
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));

import {
  createBroadcastUnsubscribeToken,
  createLifecycleUnsubscribeToken,
  verifyBroadcastUnsubscribeToken,
  verifyLifecycleUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_TTL_DAYS,
} from "../src/modules/bot/broadcast.email.js";
import { unsubscribeRateLimitKey } from "../src/modules/email/email.routes.js";

const ISSUED = new Date("2026-01-01T00:00:00.000Z");
const DAY = 86_400_000;

describe("the unsubscribe token expiry", () => {
  it("accepts a token inside its 90-day life", () => {
    const token = createLifecycleUnsubscribeToken("user_1", ISSUED);
    expect(verifyLifecycleUnsubscribeToken(token, new Date(ISSUED.getTime() + 30 * DAY))).toBe(
      "user_1",
    );
    expect(verifyLifecycleUnsubscribeToken(token, new Date(ISSUED.getTime() + 89 * DAY))).toBe(
      "user_1",
    );
  });

  it("rejects a token older than 90 days", () => {
    const token = createLifecycleUnsubscribeToken("user_1", ISSUED);
    expect(
      verifyLifecycleUnsubscribeToken(token, new Date(ISSUED.getTime() + 91 * DAY)),
    ).toBeNull();
  });

  it("rejects a token stamped in the future", () => {
    const token = createLifecycleUnsubscribeToken("user_1", ISSUED);
    expect(
      verifyLifecycleUnsubscribeToken(token, new Date(ISSUED.getTime() - 2 * DAY)),
    ).toBeNull();
  });

  it("rejects an undated v1 token", () => {
    expect(UNSUBSCRIBE_TOKEN_TTL_DAYS).toBe(90);
    expect(verifyLifecycleUnsubscribeToken("v1.user_1.some-signature", ISSUED)).toBeNull();
  });

  it("still separates the broadcast and lifecycle tokens", () => {
    const lifecycle = createLifecycleUnsubscribeToken("user_1", ISSUED);
    const broadcast = createBroadcastUnsubscribeToken("user_1", ISSUED);
    expect(verifyBroadcastUnsubscribeToken(lifecycle, ISSUED)).toBeNull();
    expect(verifyLifecycleUnsubscribeToken(broadcast, ISSUED)).toBeNull();
    expect(verifyBroadcastUnsubscribeToken(broadcast, ISSUED)).toBe("user_1");
  });
});

describe("the unsubscribe rate-limit key", () => {
  it("contains the client address but never the raw token", () => {
    const key = unsubscribeRateLimitKey("super-secret-token", "203.0.113.7");
    expect(key.startsWith("203.0.113.7:")).toBe(true);
    expect(key).not.toContain("super-secret-token");
  });

  it("separates two tokens from one address, and shares one token", () => {
    const a = unsubscribeRateLimitKey("token-a", "203.0.113.7");
    const b = unsubscribeRateLimitKey("token-b", "203.0.113.7");
    expect(a).not.toBe(b);
    expect(unsubscribeRateLimitKey("token-a", "203.0.113.7")).toBe(a);
    expect(unsubscribeRateLimitKey("token-a", "198.51.100.9")).not.toBe(a);
  });

  it("is stable for a missing token", () => {
    expect(unsubscribeRateLimitKey(undefined, "203.0.113.7")).toBe(
      unsubscribeRateLimitKey(undefined, "203.0.113.7"),
    );
  });
});
