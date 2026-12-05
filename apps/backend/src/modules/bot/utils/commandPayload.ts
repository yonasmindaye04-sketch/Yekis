/**
 * Reading the argument that followed a Telegram command.
 *
 * WHY THIS EXISTS
 * grammY stores a command's argument as a plain STRING on `ctx.match`:
 *
 *   ctx.match = txt.substring(cmd.length + 1).trimStart();
 *                                               ^ grammY/out/context.js
 *
 * The handlers used to read it as an array (`ctx.match?.[0]`), which yields
 * only the FIRST CHARACTER of the argument. `/start lk_<sid>` therefore looked
 * like `"l"`, so every deep-link branch (`lk_`, `web_auth`) was skipped and the
 * member got the generic welcome instead of the account they asked to link.
 * Regex filters expose a `RegExpExecArray` instead, so both shapes are
 * normalised here.
 */

/** The command that starts a settings → Telegram account link. */
const LINK_COMMAND = /^\/start(?:@[A-Za-z0-9_]+)?[\s]+lk_[A-Za-z0-9_-]*/;

/**
 * Returns the argument that followed a command, trimmed, or "" when there is
 * none. Never throws and never returns a partial first character.
 */
export function readCommandPayload(
  match: string | RegExpExecArray | undefined,
): string {
  if (typeof match === "string") return match.trim();
  if (Array.isArray(match)) return String(match[1] ?? "").trim();
  return "";
}

/**
 * True when the incoming message is the `/start lk_…` deep link the dashboard
 * uses to attach a Telegram identity to the account that is signed in on the
 * web.
 *
 * The bot middleware needs this BEFORE any command filter runs (filters set
 * `ctx.match` only when their handler is reached), so it matches the raw
 * message text instead.
 */
export function isTelegramLinkCommandText(text: string | undefined | null): boolean {
  if (!text) return false;
  return LINK_COMMAND.test(text.trim());
}
