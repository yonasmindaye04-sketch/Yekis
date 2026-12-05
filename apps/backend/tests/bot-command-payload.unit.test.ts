import { describe, it, expect } from "vitest";
import {
  readCommandPayload,
  isTelegramLinkCommandText,
} from "../src/modules/bot/utils/commandPayload.js";

/**
 * Regression cover for the Telegram account link never reaching the bot.
 *
 * grammY stores a command's argument as a plain STRING on `ctx.match`:
 *
 *   ctx.match = txt.substring(cmd.length + 1).trimStart();
 *
 * The handler read it as an array (`ctx.match?.[0]`), so `/start lk_<sid>`
 * was seen as the single character `"l"`. The link branch never matched, the
 * bot fell through to the generic welcome, and the member's account was never
 * linked — the dashboard just waited until it timed out.
 */
describe("bot command payload", () => {
  it("reads a command argument that grammY stored as a string", () => {
    expect(readCommandPayload("lk_abcdefghijklmnop")).toBe("lk_abcdefghijklmnop");
    expect(readCommandPayload(" web_auth ")).toBe("web_auth");
  });

  it("never returns only the first character of a payload", () => {
    const payload = "lk_abcdefghijklmnop";
    expect(readCommandPayload(payload)).not.toBe("l");
    expect(readCommandPayload(payload).startsWith("lk_")).toBe(true);
  });

  it("returns an empty payload when there is no argument", () => {
    expect(readCommandPayload(undefined)).toBe("");
    expect(readCommandPayload("")).toBe("");
    expect(readCommandPayload("   ")).toBe("");
  });

  it("also understands a regex match array", () => {
    const match = /^\/start (\w+)$/.exec("/start lk_abcdefghijklmnop") as RegExpExecArray;
    expect(readCommandPayload(match)).toBe("lk_abcdefghijklmnop");
  });
});

describe("bot link command detection", () => {
  it("recognises the settings link deep link", () => {
    expect(isTelegramLinkCommandText("/start lk_abcdefghijklmnop")).toBe(true);
    expect(isTelegramLinkCommandText("/start@YekisJobsBot lk_abcdefghijklmnop")).toBe(true);
  });

  it("does not mistake other commands for a link", () => {
    expect(isTelegramLinkCommandText("/start")).toBe(false);
    expect(isTelegramLinkCommandText("/start web_auth")).toBe(false);
    expect(isTelegramLinkCommandText("/login")).toBe(false);
    expect(isTelegramLinkCommandText("hello")).toBe(false);
    expect(isTelegramLinkCommandText(undefined)).toBe(false);
  });
});
