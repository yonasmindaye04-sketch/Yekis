// === IMPORTS ===
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { isPublishableWebUrl } from "./utils/deepLink.js";

// === TYPES ===
export interface BroadcastSmsContent {
  heading: string | null;
  body: string;
  linkUrl?: string | null;
  linkLabel?: string | null;
}

export interface BroadcastSmsOptions {
  /** Signed one-click opt-out URL. Omitted from a test preview. */
  unsubscribeUrl?: string | null;
  test?: boolean;
}

/**
 * Maximum visible copy carried by the SMS leg before the opt-out line is
 * added. This is deliberately below the common Telegram/email body cap so a
 * staff-authored announcement does not become an unexpectedly expensive
 * multipart SMS.
 */
export const SMS_CONTENT_LIMIT = 1600;

/** Prefix used by delivery evidence for a recipient skipped by a final safety check. */
export const SMS_COMPLIANCE_SKIP_PREFIX = "Skipped before SMS delivery:";

/** Prefix used when the worker died before an SMS delivery could be confirmed. */
export const SMS_UNCONFIRMED_PREFIX = "Not confirmed: the broadcast worker stopped";

/** Prefix used when an admin cancelled the run before a recipient was processed. */
export const SMS_CANCELLED_PREFIX = "Cancelled before SMS delivery:";

/** Provider-availability error used in aggregate and per-recipient evidence. */
export const SMS_PROVIDER_UNAVAILABLE_ERROR =
  "SMS delivery is not configured on this server (SMS_ETHIOPIA_API_KEY, TEXTBEE_*, SMSGATE_* or HTTPSMS_*), so this SMS could not be sent.";

/** Why an SMS delivery row is in the failed state. */
export type SmsFailureCategory =
  | "PROVIDER_FAILURE"
  | "COMPLIANCE_SKIP"
  | "UNCONFIRMED"
  | "CANCELLED";

/**
 * Classifies a failed SMS row from its stable evidence prefix.
 *
 * The delivery table has only SENT/FAILED, so a post-queue opt-out is stored
 * as FAILED to keep delivered + failed equal to the recipient total. The
 * prefix lets the final status and audit row say that it was a compliance skip
 * rather than an SMS provider failure.
 */
export function classifySmsFailure(error: string | null | undefined): SmsFailureCategory {
  if (error?.startsWith(SMS_COMPLIANCE_SKIP_PREFIX)) return "COMPLIANCE_SKIP";
  if (error?.startsWith(SMS_UNCONFIRMED_PREFIX)) return "UNCONFIRMED";
  if (error?.startsWith(SMS_CANCELLED_PREFIX)) return "CANCELLED";
  return "PROVIDER_FAILURE";
}

/** Turns a provider refusal code into a useful per-recipient reason. */
export function describeSmsProviderFailure(reason?: string): string {
  switch (reason) {
    case "not_configured":
      return SMS_PROVIDER_UNAVAILABLE_ERROR;
    case "timeout":
      return "The SMS provider timed out while accepting this message.";
    case "network_error":
      return "The SMS provider could not be reached.";
    case "invalid_msisdn":
      return "The SMS provider rejected the verified phone number as invalid.";
    case "not_confirmed":
      return "The SMS provider did not confirm that it accepted this message.";
    default:
      if (reason?.startsWith("http_")) {
        return `The SMS provider rejected this message (${reason}).`;
      }
      return reason
        ? `The SMS provider refused this message: ${reason}.`
        : "The SMS provider refused this message.";
  }
}

// === UNSUBSCRIBE TOKEN ===
/**
 * A signed, SMS-specific opt-out token.
 *
 * It is signed over a different message from the email broadcast token, so a
 * link copied from one channel cannot make the other channel's decision.
 */
export function createBroadcastSmsUnsubscribeToken(userId: string): string {
  const payload = `v1.${userId}`;
  const signature = createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`sms-broadcast-unsubscribe:${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}

/** The user id inside a valid SMS token, or null for anything tampered with. */
export function verifyBroadcastSmsUnsubscribeToken(token: string): string | null {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, userId, supplied] = parts;
  if (!userId || !supplied) return null;
  const expected = createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`sms-broadcast-unsubscribe:v1.${userId}`)
    .digest("base64url");
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return userId;
}

export function broadcastSmsUnsubscribeUrl(userId: string): string {
  const token = createBroadcastSmsUnsubscribeToken(userId);
  const base = env.FRONTEND_URL.replace(/\/+$/, "");
  return `${base}/#/unsubscribe?scope=sms&token=${encodeURIComponent(token)}`;
}

// === RENDERING ===
/**
 * Renders the plain-text SMS body.
 *
 * SMS has no subject, rich text or inline button. The optional heading is a
 * first line, the optional public link is a labelled final line, and real
 * sends carry a signed opt-out URL. Admin copy is never interpreted.
 */
export function renderBroadcastSms(
  content: BroadcastSmsContent,
  options: BroadcastSmsOptions = {},
): string {
  const heading = content.heading?.trim() || "";
  const body = content.body.trim();
  const link =
    content.linkUrl && isPublishableWebUrl(content.linkUrl) ? content.linkUrl : null;
  const label = content.linkLabel?.trim() || "Open";
  const test = options.test === true;
  const unsubscribeUrl = test ? null : options.unsubscribeUrl ?? null;

  const parts = [heading, body, link ? `${label}: ${link}` : ""].filter(Boolean);
  if (test && parts.length > 0) {
    parts[0] = `[Test] ${parts[0]}`;
  }
  if (test) {
    parts.push("This test was requested from the Yekis Broadcast Center.");
  } else if (unsubscribeUrl) {
    parts.push(`Stop SMS announcements: ${unsubscribeUrl}`);
  }

  return parts.join("\n\n");
}

/**
 * True when the visible SMS copy fits the configured content budget.
 */
export function fitsSmsLimits(content: BroadcastSmsContent): {
  ok: boolean;
  reason?: string;
} {
  const rendered = renderBroadcastSms({
    heading: content.heading,
    body: content.body,
    linkUrl: content.linkUrl,
    linkLabel: content.linkLabel,
  });
  if (rendered.length <= SMS_CONTENT_LIMIT) return { ok: true };
  return {
    ok: false,
    reason: `The SMS copy is ${rendered.length} characters; this broadcast limit is ${SMS_CONTENT_LIMIT}. Shorten the message before sending it by SMS.`,
  };
}
