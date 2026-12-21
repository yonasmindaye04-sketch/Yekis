import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BASELINE_PUBLIC_ROUTES } from "./fixtures/publicRoutes.js";
import { UNAUTHENTICATED_BY_DESIGN } from "./fixtures/unauthenticatedByDesign.js";

/**
 * The Telegram PKCE web-login flow was removed. This test pins the removal so
 * it cannot creep back as a half-built flow.
 *
 * Why it was removed: `POST /auth/telegram/web-login/start` was live,
 * unauthenticated, and returned a `t.me/...?start=wl_<sid>` link on the real
 * host. The bot never handled `wl_` — `commands.ts` and `callbacks.ts` imported
 * `approveWebLogin`/`denyWebLogin` and called neither — so a session could only
 * ever be `pending`, then `expired`. `redeemWebLogin` required `approved`. The
 * SPA contained no caller at all.
 *
 * The risk was not a silent dead flow: it was an unauthenticated endpoint that
 * minted a bot deep link and wrote a Redis record per call, with no member able
 * to reach the end of it.
 */

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("Telegram PKCE web-login is fully removed", () => {
  it("has no web-login routes in auth.routes.ts", () => {
    const source = read("src/modules/auth/auth.routes.ts");
    // Only real registrations count; prose explaining the removal is fine.
    expect(source).not.toMatch(/authRouter\.(post|get)\(\s*"\/telegram\/web-login/);
  });

  it("exports none of the PKCE service functions", () => {
    const source = read("src/modules/auth/telegram-code.service.ts");
    for (const fn of [
      "startWebLogin",
      "approveWebLogin",
      "denyWebLogin",
      "getWebLoginStatus",
      "redeemWebLogin",
    ]) {
      expect(source, `${fn} should be gone`).not.toMatch(
        new RegExp(`export\\s+async\\s+function\\s+${fn}\\b`),
      );
    }
  });

  it("leaves no importer of the removed functions", () => {
    for (const rel of [
      "src/modules/bot/handlers/commands.ts",
      "src/modules/bot/handlers/callbacks.ts",
      "src/modules/auth/auth.routes.ts",
    ]) {
      const source = read(rel);
      expect(source, `${rel} still imports a removed function`).not.toMatch(
        /\b(approveWebLogin|denyWebLogin|startWebLogin|getWebLoginStatus|redeemWebLogin)\b/,
      );
    }
  });

  it("drops the routes from both route allowlists", () => {
    for (const key of [
      "POST /api/v1/auth/telegram/web-login/start",
      "POST /api/v1/auth/telegram/web-login/redeem",
    ]) {
      expect(UNAUTHENTICATED_BY_DESIGN.has(key), `${key} still allowlisted`).toBe(false);
    }
    for (const route of BASELINE_PUBLIC_ROUTES) {
      expect(route).not.toContain("web-login");
    }
  });

  it("keeps the Telegram *link* flow, which is the supported one", () => {
    const source = read("src/modules/auth/auth.routes.ts");
    expect(source).toMatch(/\/telegram\/link\/start/);
    expect(source).toMatch(/\/telegram\/link\/:sid\/status/);
  });
});
