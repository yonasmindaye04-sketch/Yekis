// === IMPORTS ===
import { logger } from "../../lib/logger.js";
import { env } from "../../config/env.js";

/**
 * SMS delivery, across the providers this deployment can reach.
 *
 * WHY MORE THAN ONE
 * The platform started with SMSEthiopia, a paid national aggregator. Without its
 * key there was no way at all to deliver a phone-verification code except
 * through the Telegram bot, so an account without a linked chat could not
 * prove a number and could not withdraw. The fix is not a second paid vendor:
 * it is to accept any provider the operator has, including the free
 * gateways that send through an ordinary Android phone's SIM (textbee,
 * SMSGate, httpSMS). All of them cost nothing per message; what they differ in
 * is the sign-up and the wire format, which is what this file absorbs.
 *
 * ORDER
 * `SMS_PROVIDER` decides when it is set. Otherwise the first configured one
 * wins, in the order below, and SMSEthiopia stays first so an existing
 * deployment keeps the exact behaviour it had.
 *
 * FIELDS: every provider is described by its own URLs, credential and sender.
 *   SMSEthiopia:  SMS_ETHIOPIA_API_KEY                          (KEY header)
 *   textbee:      TEXTBEE_API_KEY, TEXTBEE_GATEWAY_ID, TEXTBEE_BASE_URL
 *   SMSGate:      SMSGATE_USERNAME, SMSGATE_PASSWORD, SMSGATE_BASE_URL
 *   httpSMS:      HTTPSMS_API_KEY, HTTPSMS_FROM                 (x-api-key header)
 *
 * None of these is ever logged, returned, or echoed in an error message.
 */

export type SmsProvider = "smsethiopia" | "textbee" | "smsgate" | "httpsms";

export interface SmsConfig {
  provider: SmsProvider | null;
  /** A human-readable sentence naming the provider, for logs only. */
  label: string;
}

interface ProviderDef {
  id: SmsProvider;
  /** True when this provider has everything it needs in the environment. */
  configured: () => boolean;
  send: (params: { phone: string; message: string }) => Promise<SmsResult>;
  label: string;
}

export interface SmsResult {
  sent: boolean;
  /** Present only on failure, for logs. Never contains the message body. */
  reason?: string;
  /** Which provider carried (or refused) the message. */
  provider?: SmsProvider;
}

/**
 * A hung provider connection must not hold an HTTP request open indefinitely --
 * for phone verification the user is waiting on the response. 10s is well
 * inside a paid aggregator's own sub-second delivery claim while still bounding
 * the worst case; a phone-based gateway can take longer, so its request is
 * bounded but not waited on for delivery.
 */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * msisdn must be 251XXXXXXXXX with no plus sign; E.164 is `+251...`.
 * Sending a malformed number wastes quota and, worse, means a code the user
 * never received is treated as delivered -- which is how people lose access to
 * an account.
 */
function toMsisdn(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!/^251[1-9]\d{8}$/.test(digits)) return null;
  return digits;
}

function toE164(phone: string): string | null {
  const digits = toMsisdn(phone);
  return digits ? `+${digits}` : null;
}

/** Body text is provider-controlled; never echoed back verbatim. */
async function truncatedBody(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 200);
  } catch {
    return "";
  }
}

function networkFailure(error: unknown, provider: SmsProvider): SmsResult {
  const aborted =
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError");
  logger.error(
    { provider, error: aborted ? "timeout" : "network_or_unknown" },
    "Failed to send SMS",
  );
  return {
    sent: false,
    reason: aborted ? "timeout" : "network_error",
    provider,
  };
}

// ── SMSEthiopia ────────────────────────────────────────────────────────────
//
// API contract, from the provider's own developer docs
// (https://smsethiopia.com/developer-docs.txt, April 2026):
//
//   POST https://smsethiopia.com/api/sms/send
//   Headers: KEY: <api key>, Content-Type: application/json
//   Body:    { "msisdn": "251911234567", "text": "..." }
//   Success: 200 with { "sent": true, "id": 0, "description": "..." }
//
// Deliberately NOT used, because the provider docs call them out as the common
// hallucination: `Authorization: Bearer`, `api.smsethiopia.com`, `/api/send`,
// and `sender` / `from` / `username` / `password` body fields. Authentication
// is the custom `KEY` header and the body carries exactly two fields.

const SMSETHIOPIA_URL = "https://smsethiopia.com/api/sms/send";

async function sendViaSmsEthiopia(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const msisdn = toMsisdn(params.phone);
  if (!msisdn) {
    logger.error({ phone: params.phone }, "Refusing to send SMS to a malformed number");
    return { sent: false, reason: "invalid_msisdn", provider: "smsethiopia" };
  }

  try {
    const response = await fetch(SMSETHIOPIA_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        KEY: env.SMS_ETHIOPIA_API_KEY ?? "",
      },
      body: JSON.stringify({ msisdn, text: params.message }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await truncatedBody(response);
      logger.error(
        { provider: "smsethiopia", status: response.status, detail },
        "SMSEthiopia API error",
      );
      return { sent: false, reason: `http_${response.status}`, provider: "smsethiopia" };
    }

    /**
     * A 200 is NOT sufficient. The provider's success body carries
     * `"sent": true`, and a 200 with `"sent": false` is a rejection. Treating
     * HTTP status alone as confirmation is how a phone-verification code ends
     * up reported as delivered to a user who never received it.
     */
    const body = (await response.json().catch(() => null)) as {
      sent?: unknown;
      description?: unknown;
    } | null;

    if (body?.sent !== true) {
      logger.error(
        {
          provider: "smsethiopia",
          description:
            typeof body?.description === "string" ? body.description.slice(0, 120) : undefined,
        },
        "SMSEthiopia accepted the request but did not confirm delivery",
      );
      return { sent: false, reason: "not_confirmed", provider: "smsethiopia" };
    }

    return { sent: true, provider: "smsethiopia" };
  } catch (error) {
    return networkFailure(error, "smsethiopia");
  }
}

// ── textbee ────────────────────────────────────────────────────────────────
//
// POST {TEXTBEE_BASE_URL}/api/v1/gateway/send-sms
// Headers: x-api-key, Content-Type: application/json
// Body:    { "recipients": ["+251911234567"], "message": "...", "deviceId": "..." }
//
// The hosted service is https://api.textbee.dev and has a free plan; a
// self-hosted instance sets TEXTBEE_BASE_URL to its own origin.
//
// The device id used to sit in the path:
//   POST /api/v1/gateway/{gatewayId}/send-sms       (removed)
// TextBee renamed gateways to devices and moved the id into the body, so the
// old path now answers `404 Cannot POST /api/v1/gateway/<id>/send-sms`.
// That 404 reached members as `503 SMS_UNAVAILABLE` on the host on
// 2026-12-11. `deviceId` is optional on their side (the default device is
// used without it), so it is sent only when configured.

async function sendViaTextbee(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const e164 = toE164(params.phone);
  if (!e164) {
    return { sent: false, reason: "invalid_msisdn", provider: "textbee" };
  }
  const base = (env.TEXTBEE_BASE_URL ?? "https://api.textbee.dev").replace(/\/+$/, "");
  const deviceId = env.TEXTBEE_GATEWAY_ID;

  try {
    const response = await fetch(`${base}/api/v1/gateway/send-sms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.TEXTBEE_API_KEY ?? "",
      },
      body: JSON.stringify({
        recipients: [e164],
        message: params.message,
        ...(deviceId ? { deviceId } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await truncatedBody(response);
      logger.error(
        { provider: "textbee", status: response.status, detail },
        "textbee API error",
      );
      return { sent: false, reason: `http_${response.status}`, provider: "textbee" };
    }

    // The gateway accepts the message and the phone sends it afterwards, so
    // "accepted" is the strongest claim available at request time. TextBee's
    // explicit acknowledgement is `data.success: true`; an HTTP 200, a proxy
    // HTML page, or a response without that field is not acceptance evidence.
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
      message?: unknown;
      data?: { success?: unknown; message?: unknown };
    } | null;
    if (!body || typeof body !== "object" || body.data?.success !== true) {
      logger.error({ provider: "textbee" }, "textbee did not confirm acceptance");
      return { sent: false, reason: "not_confirmed", provider: "textbee" };
    }

    return { sent: true, provider: "textbee" };
  } catch (error) {
    return networkFailure(error, "textbee");
  }
}

// ── SMSGate (Android SMS Gateway) ──────────────────────────────────────────
//
// POST {SMSGATE_BASE_URL}/3rdparty/v1/messages
// Headers: Authorization: Basic base64(user:password)
// Body:    { "textMessage": { "text": "..." }, "phoneNumbers": ["+251..."],
//            "ttl": 3600, "priority": 100 }
//
// Public cloud: https://api.sms-gate.app/3rdparty/v1. A private server uses
// https://<domain>/api/3rdparty/v1, which SMSGATE_BASE_URL holds whole.

async function sendViaSmsGate(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const e164 = toE164(params.phone);
  if (!e164) {
    return { sent: false, reason: "invalid_msisdn", provider: "smsgate" };
  }
  const base = (env.SMSGATE_BASE_URL ?? "https://api.sms-gate.app/3rdparty/v1").replace(
    /\/+$/,
    "",
  );
  const basic = Buffer.from(
    `${env.SMSGATE_USERNAME ?? ""}:${env.SMSGATE_PASSWORD ?? ""}`,
  ).toString("base64");

  try {
    const response = await fetch(`${base}/messages?deviceActiveWithin=12`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basic}`,
      },
      body: JSON.stringify({
        textMessage: { text: params.message },
        phoneNumbers: [e164],
        // A verification code has no value after ten minutes, and `priority`
        // 100 bypasses the device's own pacing so the member is not waiting
        // behind a scheduled send.
        ttl: 3600,
        priority: 100,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await truncatedBody(response);
      logger.error(
        { provider: "smsgate", status: response.status, detail },
        "SMSGate API error",
      );
      return { sent: false, reason: `http_${response.status}`, provider: "smsgate" };
    }

    // 202/200 with a non-empty array of {id, state} is an acceptance only when
    // every entry carries a message id and an explicit non-failure state.
    // A null body, a non-array body, an empty array, or a malformed entry does
    // not prove that SMSGate accepted anything.
    const body = (await response.json().catch(() => null)) as
      | Array<{ id?: unknown; state?: unknown }>
      | { message?: unknown }
      | null;
    const hasMessageId = (value: unknown): boolean =>
      (typeof value === "string" && value.trim().length > 0) ||
      (typeof value === "number" && Number.isFinite(value));
    const isAcceptedMessage = (message: unknown): boolean => {
      if (!message || typeof message !== "object" || Array.isArray(message)) return false;
      const entry = message as { id?: unknown; state?: unknown };
      if (!hasMessageId(entry.id)) return false;
      if (typeof entry.state !== "string") return false;
      const state = entry.state.trim().toLowerCase();
      if (state.length === 0) return false;
      return state !== "failed" && state !== "rejected" && state !== "error";
    };
    if (
      !Array.isArray(body) ||
      body.length === 0 ||
      !body.every(isAcceptedMessage)
    ) {
      logger.error({ provider: "smsgate" }, "SMSGate did not confirm acceptance");
      return { sent: false, reason: "not_confirmed", provider: "smsgate" };
    }

    return { sent: true, provider: "smsgate" };
  } catch (error) {
    return networkFailure(error, "smsgate");
  }
}

// ── httpSMS ────────────────────────────────────────────────────────────────
//
// POST https://api.httpsms.com/v1/messages/send
// Headers: x-api-key, Content-Type: application/json
// Body:    { "content": "...", "from": "+251...", "to": "+251..." }
// Success: 200 with { "status": "success", "data": { ... } }

const HTTPSMS_URL = "https://api.httpsms.com/v1/messages/send";

async function sendViaHttpSms(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const to = toE164(params.phone);
  const from = (env.HTTPSMS_FROM ?? "").trim();
  if (!to) {
    return { sent: false, reason: "invalid_msisdn", provider: "httpsms" };
  }
  if (!from) {
    // httpSMS sends from the phone's own SIM, and the API needs that number.
    logger.error({ provider: "httpsms" }, "HTTPSMS_FROM is not set");
    return { sent: false, reason: "not_configured", provider: "httpsms" };
  }

  try {
    const response = await fetch(HTTPSMS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.HTTPSMS_API_KEY ?? "",
      },
      body: JSON.stringify({ content: params.message, from, to }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await truncatedBody(response);
      logger.error(
        { provider: "httpsms", status: response.status, detail },
        "httpSMS API error",
      );
      return { sent: false, reason: `http_${response.status}`, provider: "httpsms" };
    }

    const body = (await response.json().catch(() => null)) as {
      status?: unknown;
    } | null;
    if (!body || String(body.status).toLowerCase() !== "success") {
      logger.error({ provider: "httpsms" }, "httpSMS did not accept the message");
      return { sent: false, reason: "not_confirmed", provider: "httpsms" };
    }

    return { sent: true, provider: "httpsms" };
  } catch (error) {
    return networkFailure(error, "httpsms");
  }
}

/**
 * The providers, in preference order. `configured()` reads the environment on
 * every call rather than at import: the test suite rewrites variables between
 * cases and a cached answer would leak one case's key into the next.
 */
const PROVIDERS: ProviderDef[] = [
  {
    id: "smsethiopia",
    label: "SMSEthiopia",
    configured: () => Boolean(env.SMS_ETHIOPIA_API_KEY),
    send: sendViaSmsEthiopia,
  },
  {
    id: "textbee",
    label: "textbee",
    configured: () =>
      Boolean(env.TEXTBEE_API_KEY) && Boolean(env.TEXTBEE_GATEWAY_ID),
    send: sendViaTextbee,
  },
  {
    id: "smsgate",
    label: "SMSGate",
    configured: () =>
      Boolean(env.SMSGATE_USERNAME) && Boolean(env.SMSGATE_PASSWORD),
    send: sendViaSmsGate,
  },
  {
    id: "httpsms",
    label: "httpSMS",
    configured: () =>
      Boolean(env.HTTPSMS_API_KEY) && Boolean(env.HTTPSMS_FROM),
    send: sendViaHttpSms,
  },
];

/**
 * Which provider will carry a message -- the value the verification-channels
 * endpoint reports so a screen can tell a member how their code will arrive.
 */
export function getSmsConfig(): SmsConfig {
  const forced = (env.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (forced) {
    const match = PROVIDERS.find((p) => p.id === forced);
    // An explicit provider is a routing decision, not a preference. If its
    // credentials are incomplete, fail closed instead of silently sending via
    // another gateway the operator did not choose.
    if (match?.configured()) return { provider: match.id, label: match.label };
    return { provider: null, label: "none" };
  }
  const first = PROVIDERS.find((p) => p.configured());
  return first ? { provider: first.id, label: first.label } : { provider: null, label: "none" };
}

export async function sendSms(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const { provider } = getSmsConfig();

  if (!provider) {
    logger.warn(
      { phone: params.phone },
      "No SMS provider configured (SMS_ETHIOPIA_API_KEY, TEXTBEE_*, SMSGATE_*, HTTPSMS_*) - logging instead of sending.",
    );
    return { sent: false, reason: "not_configured" };
  }

  const def = PROVIDERS.find((p) => p.id === provider)!;
  return def.send(params);
}
