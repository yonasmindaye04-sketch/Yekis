// === IMPORTS ===
import { logger } from "../../lib/logger.js";
import { env } from "../../config/env.js";

/**
 * SMS delivery.
 *
 * Four transports are supported. Three of them are free, self-hosted or
 * bring-your-own-Android-phone gateways, which is what lets phone verification
 * work without a paid Ethiopian aggregator key:
 *
 *  - `textbee`       https://textbee.dev/docs/sending-sms/sending-sms
 *  - `httpsms`       https://docs.httpsms.com/introduction/getting-started
 *  - `smsgate`       https://docs.sms-gate.app/features/sending-messages/
 *  - `smsethiopia`   https://smsethiopia.com/developer-docs.txt
 *
 * Every endpoint, header and body below was taken from the provider's own
 * documentation, not from memory. The shapes that are most often hallucinated
 * are called out in each transport.
 *
 * Which one runs is `SMS_PROVIDER` when set, otherwise the first configured
 * transport in the order above (free gateways first, the paid aggregator last).
 * When none is configured the caller gets `not_configured` and can decide what
 * that means -- the phone routes turn it into a 503 rather than pretending a
 * code was delivered.
 *
 * Only used for CRITICAL_NOTIFICATION_TYPES (see notification.service.ts) and
 * for phone-verification codes -- events that matter even if the user is not
 * looking at the app.
 */

/**
 * A hung provider connection must not hold an HTTP request open indefinitely --
 * for phone verification the user is waiting on the response. 10s is well
 * inside every provider's own sub-second delivery claim while still bounding
 * the worst case.
 */
const REQUEST_TIMEOUT_MS = 10_000;

export type SmsProviderName = "textbee" | "httpsms" | "smsgate" | "smsethiopia";

export interface SmsResult {
  sent: boolean;
  /** Present only on failure, for logs. Never contains the message body. */
  reason?: string;
  /** The transport that handled (or refused) the message. */
  provider?: SmsProviderName;
}

/**
 * E.164 with the plus, as every one of these APIs documents it
 * (`+251911234567`). A malformed number wastes quota and, worse, means a code
 * the user never received is treated as delivered -- which is how people lose
 * access to an account.
 */
function toE164(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!/^251[1-9]\d{8}$/.test(digits)) return null;
  return `+${digits}`;
}

/** SMSEthiopia wants the number without the plus (`251...`). */
function toMsisdn(e164: string): string {
  return e164.replace(/\D/g, "");
}

interface SmsTransport {
  name: SmsProviderName;
  /** Human label for the "how will I get this code" copy. */
  label: string;
  isConfigured(): boolean;
  /** Missing configuration, for the start-up warning. */
  describeConfiguration(): string;
  send(e164: string, message: string): Promise<SmsResult>;
}

/** Reads a provider error body without echoing anything user-controlled. */
async function readErrorDetail(response: Response): Promise<string> {
  return (await response.text().catch(() => "")).slice(0, 200);
}

/**
 * textbee (free tier; self-hostable).
 *
 *   POST https://api.textbee.dev/api/v1/gateway/send-sms
 *   Header: x-api-key
 *   Body:   { "recipients": ["+251911234567"], "message": "..." }
 *   Success: 200 { "data": { "success": true, "smsBatchId": "..." } }
 *
 * A 200 only means textbee queued the batch for the phone -- the docs say so
 * explicitly ("This is not delivery"). That is still the strongest claim the
 * API supports, and it is far stronger than the previous "assume it worked".
 */
const textbee: SmsTransport = {
  name: "textbee",
  label: "SMS",
  isConfigured: () => Boolean(env.TEXTBEE_API_KEY),
  describeConfiguration: () => "TEXTBEE_API_KEY (and optionally TEXTBEE_DEVICE_ID)",
  async send(e164, message) {
    const base = env.TEXTBEE_BASE_URL.replace(/\/+$/, "");
    const response = await fetch(`${base}/gateway/send-sms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.TEXTBEE_API_KEY as string,
      },
      body: JSON.stringify({
        recipients: [e164],
        message,
        ...(env.TEXTBEE_DEVICE_ID ? { deviceId: env.TEXTBEE_DEVICE_ID } : {}),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      logger.error({ status: response.status, detail }, "textbee API error");
      return { sent: false, reason: `http_${response.status}`, provider: "textbee" };
    }

    const body = (await response.json().catch(() => null)) as {
      data?: { success?: unknown; message?: unknown };
    } | null;
    if (body?.data?.success !== true) {
      logger.error(
        {
          detail:
            typeof body?.data?.message === "string"
              ? body.data.message.slice(0, 120)
              : undefined,
        },
        "textbee accepted the request but did not queue the message",
      );
      return { sent: false, reason: "not_confirmed", provider: "textbee" };
    }
    return { sent: true, provider: "textbee" };
  },
};

/**
 * httpSMS (open source; your own Android phone is the gateway).
 *
 *   POST https://api.httpsms.com/v1/messages/send
 *   Header: x-api-key
 *   Body:   { "from": "+251...", "to": "+251...", "content": "..." }
 *   Success: 200 { "status": "success", "data": { ... } }
 *
 * `from` is the phone running the httpSMS app, so it is required: the API has
 * no server-side sender.
 */
const httpsms: SmsTransport = {
  name: "httpsms",
  label: "SMS",
  isConfigured: () =>
    Boolean(env.HTTPSMS_API_KEY && env.HTTPSMS_FROM_PHONE),
  describeConfiguration: () => "HTTPSMS_API_KEY and HTTPSMS_FROM_PHONE",
  async send(e164, message) {
    const response = await fetch("https://api.httpsms.com/v1/messages/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.HTTPSMS_API_KEY as string,
      },
      body: JSON.stringify({
        from: env.HTTPSMS_FROM_PHONE,
        to: e164,
        content: message,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      logger.error({ status: response.status, detail }, "httpSMS API error");
      return { sent: false, reason: `http_${response.status}`, provider: "httpsms" };
    }

    const body = (await response.json().catch(() => null)) as {
      status?: unknown;
      message?: unknown;
    } | null;
    // httpSMS reports `status: "success"` on acceptance; the message body then
    // carries the per-message state (pending -> sent) which we do not poll.
    if (body?.status !== "success") {
      logger.error(
        {
          detail:
            typeof body?.message === "string" ? body.message.slice(0, 120) : undefined,
        },
        "httpSMS accepted the request without confirming it",
      );
      return { sent: false, reason: "not_confirmed", provider: "httpsms" };
    }
    return { sent: true, provider: "httpsms" };
  },
};

/**
 * SMS Gateway for Android (SMSGate) -- free and self-hostable.
 *
 *   POST https://api.sms-gate.app/3rdparty/v1/messages
 *   Auth: HTTP Basic (username:password)
 *   Body: { "textMessage": { "text": "..." }, "phoneNumbers": ["+251..."] }
 *   Success: 202 with the queued message(s)
 *
 * The legacy `{ "message": "..." }` body is deprecated upstream; the
 * `textMessage` object is the current shape. The base URL is configurable so a
 * private server works exactly like the public cloud one.
 */
const smsgate: SmsTransport = {
  name: "smsgate",
  label: "SMS",
  isConfigured: () =>
    Boolean(env.SMS_GATE_USERNAME && env.SMS_GATE_PASSWORD),
  describeConfiguration: () => "SMS_GATE_USERNAME and SMS_GATE_PASSWORD",
  async send(e164, message) {
    const base = env.SMS_GATE_BASE_URL.replace(/\/+$/, "");
    const credentials = Buffer.from(
      `${env.SMS_GATE_USERNAME}:${env.SMS_GATE_PASSWORD}`,
    ).toString("base64");
    const response = await fetch(`${base}/3rdparty/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${credentials}`,
      },
      body: JSON.stringify({
        textMessage: { text: message },
        phoneNumbers: [e164],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      logger.error({ status: response.status, detail }, "SMSGate API error");
      return { sent: false, reason: `http_${response.status}`, provider: "smsgate" };
    }
    return { sent: true, provider: "smsgate" };
  },
};

/**
 * SMSEthiopia -- the paid Ethiopian aggregator the platform was originally
 * built for.
 *
 *   POST https://smsethiopia.com/api/sms/send
 *   Headers: KEY: <api key>, Content-Type: application/json
 *   Body:    { "msisdn": "251911234567", "text": "..." }
 *   Success: 200 with { "sent": true, "id": 0, "description": "..." }
 *
 * Deliberately NOT used, because the provider docs call them out as the common
 * hallucination: `Authorization: Bearer`, `api.smsethiopia.com`, `/api/send`,
 * and `sender` / `from` / `username` / `password` body fields. Authentication
 * is the custom `KEY` header and the body carries exactly two fields.
 */
const smsEthiopia: SmsTransport = {
  name: "smsethiopia",
  label: "SMS",
  isConfigured: () => Boolean(env.SMS_ETHIOPIA_API_KEY),
  describeConfiguration: () => "SMS_ETHIOPIA_API_KEY",
  async send(e164, message) {
    const response = await fetch("https://smsethiopia.com/api/sms/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        KEY: env.SMS_ETHIOPIA_API_KEY as string,
      },
      body: JSON.stringify({ msisdn: toMsisdn(e164), text: message }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      logger.error({ status: response.status, detail }, "SMSEthiopia API error");
      return { sent: false, reason: `http_${response.status}`, provider: "smsethiopia" };
    }

    /**
     * A 200 is NOT sufficient. The provider's success body carries
     * `"sent": true`, and a 200 with `"sent": false` is a rejection.
     */
    const body = (await response.json().catch(() => null)) as {
      sent?: unknown;
      description?: unknown;
    } | null;
    if (body?.sent !== true) {
      logger.error(
        {
          detail:
            typeof body?.description === "string"
              ? body.description.slice(0, 120)
              : undefined,
        },
        "SMSEthiopia accepted the request but did not confirm delivery",
      );
      return { sent: false, reason: "not_confirmed", provider: "smsethiopia" };
    }
    return { sent: true, provider: "smsethiopia" };
  },
};

/** Free gateways first, the paid aggregator last. */
const TRANSPORTS: SmsTransport[] = [textbee, httpsms, smsgate, smsEthiopia];

/** The transport that will be used, or null when none is configured. */
export function activeSmsTransport(): SmsTransport | null {
  if (env.SMS_PROVIDER) {
    const chosen = TRANSPORTS.find((t) => t.name === env.SMS_PROVIDER);
    // An explicit choice that is not configured is still honoured: it is a
    // deployment mistake, and silently sending through a different provider
    // would hide it.
    return chosen ?? null;
  }
  return TRANSPORTS.find((t) => t.isConfigured()) ?? null;
}

/**
 * Whether a real SMS can go out right now.
 *
 * Callers use this to avoid promising a delivery channel they do not have.
 */
export function isSmsConfigured(): boolean {
  const transport = activeSmsTransport();
  return transport !== null && transport.isConfigured();
}

export async function sendSms(params: {
  phone: string;
  message: string;
}): Promise<SmsResult> {
  const transport = activeSmsTransport();

  if (!transport || !transport.isConfigured()) {
    logger.warn(
      {
        phone: params.phone,
        provider: env.SMS_PROVIDER ?? "auto",
        expected: (transport ?? textbee).describeConfiguration(),
      },
      "No SMS provider is configured - not sending. Set TEXTBEE_API_KEY, HTTPSMS_API_KEY + HTTPSMS_FROM_PHONE, SMS_GATE_USERNAME + SMS_GATE_PASSWORD, or SMS_ETHIOPIA_API_KEY.",
    );
    return {
      sent: false,
      reason: "not_configured",
      provider: transport?.name,
    };
  }

  const e164 = toE164(params.phone);
  if (!e164) {
    logger.error({ phone: params.phone }, "Refusing to send SMS to a malformed number");
    return { sent: false, reason: "invalid_msisdn", provider: transport.name };
  }

  try {
    return await transport.send(e164, params.message);
  } catch (error) {
    const aborted =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    logger.error(
      { provider: transport.name, error: aborted ? "timeout" : "network_or_unknown" },
      "Failed to send SMS",
    );
    return {
      sent: false,
      reason: aborted ? "timeout" : "network_error",
      provider: transport.name,
    };
  }
}

/**
 * One line per unconfigured transport, for the start-up log.
 *
 * A deployment that has no SMS transport is not broken -- dev and test hosts
 * rely on the disclosed dev code -- but it must be visible in the log rather
 * than discovered by a user who never receives a code.
 */
export function describeSmsConfiguration(): string {
  const active = activeSmsTransport();
  if (!active) {
    return "SMS: no provider configured (textbee, httpSMS, SMSGate, SMSEthiopia all unset)";
  }
  if (!active.isConfigured()) {
    return `SMS: SMS_PROVIDER=${active.name} but ${active.describeConfiguration()} is missing`;
  }
  return `SMS: ${active.name}`;
}
