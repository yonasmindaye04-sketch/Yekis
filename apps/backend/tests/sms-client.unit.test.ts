import { describe, it, expect, vi, afterEach } from "vitest";
import { env } from "../src/config/env.js";
import { sendSms, getSmsConfig } from "../src/modules/notifications/sms.client.js";

/**
 * The SMSEthiopia contract, taken from the provider's own developer docs
 * (https://smsethiopia.com/developer-docs.txt, April 2026):
 *
 *   POST https://smsethiopia.com/api/sms/send
 *   Headers: KEY: <api key>, Content-Type: application/json
 *   Body:    { "msisdn": "251911234567", "text": "..." }
 *   Success: 200 with { "sent": true, "id": 0, "description": "..." }
 *
 * The property that matters most is the last line. A 200 does not mean the
 * message went out: the provider distinguishes accepted from delivered with
 * `sent`. For phone verification, reporting a delivery that did not happen
 * locks a user out of their own account.
 *
 * The module is imported once, statically, and `env` is mutated in place. An
 * earlier draft reloaded the client with vi.resetModules(), which handed it a
 * different env instance, so the key never applied and every send short-circuited
 * as "not configured" -- which looked like a broken client rather than a broken
 * test.
 *
 * The same file covers the free Android-phone gateways (textbee, SMSGate,
 * httpSMS) and the selection order between providers.
 */

type EnvKey =
  | "SMS_ETHIOPIA_API_KEY"
  | "SMS_PROVIDER"
  | "TEXTBEE_API_KEY"
  | "TEXTBEE_GATEWAY_ID"
  | "TEXTBEE_BASE_URL"
  | "SMSGATE_USERNAME"
  | "SMSGATE_PASSWORD"
  | "SMSGATE_BASE_URL"
  | "HTTPSMS_API_KEY"
  | "HTTPSMS_FROM";

const SMS_KEYS: EnvKey[] = [
  "SMS_ETHIOPIA_API_KEY",
  "SMS_PROVIDER",
  "TEXTBEE_API_KEY",
  "TEXTBEE_GATEWAY_ID",
  "TEXTBEE_BASE_URL",
  "SMSGATE_USERNAME",
  "SMSGATE_PASSWORD",
  "SMSGATE_BASE_URL",
  "HTTPSMS_API_KEY",
  "HTTPSMS_FROM",
];

const original = Object.fromEntries(
  SMS_KEYS.map((k) => [k, (env as Record<string, unknown>)[k]]),
) as Record<EnvKey, unknown>;

function setEnv(values: Partial<Record<EnvKey, string | undefined>>) {
  const e = env as Record<string, unknown>;
  for (const key of SMS_KEYS) e[key] = undefined;
  for (const [key, value] of Object.entries(values)) e[key] = value;
}

type FetchCall = { url: string; init: RequestInit | undefined };

function stubFetch(
  respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  vi.stubGlobal("fetch", async (url: unknown, init: unknown) => {
    calls.push({ url: String(url), init: init as RequestInit });
    return respond(String(url), init as RequestInit);
  });
  return calls;
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const OK = () => jsonResponse({ sent: true, id: 0, description: "Accepted" });

const PHONE = "+251911234567";

afterEach(() => {
  const e = env as Record<string, unknown>;
  for (const key of SMS_KEYS) e[key] = original[key];
  vi.unstubAllGlobals();
});

describe("sendSms against the SMSEthiopia documented contract", () => {
  it("sends to the documented URL with the KEY header and exactly two body fields", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    const calls = stubFetch(() => OK());

    await sendSms({ phone: PHONE, message: "Your code is 123456" });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://smsethiopia.com/api/sms/send");

    const headers = calls[0].init?.headers as Record<string, string>;
    // The provider rejects Authorization: Bearer in favour of KEY.
    expect(headers.KEY).toBe("test-key");
    expect(headers["Authorization"]).toBeUndefined();

    const body = JSON.parse(calls[0].init?.body as string);
    // sender / from / username / password are all documented as wrong.
    expect(Object.keys(body).sort()).toEqual(["msisdn", "text"]);
    expect(body.msisdn).toBe("251911234567");
    expect(body.text).toBe("Your code is 123456");
  });

  it("treats a 200 carrying sent:false as a failure, not a delivery", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    stubFetch(() => jsonResponse({ sent: false, description: "Invalid destination" }));
    const result = await sendSms({ phone: PHONE, message: "hello" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("treats a 200 with an unparseable body as a failure", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    stubFetch(
      () =>
        ({
          ok: true,
          status: 200,
          json: async () => {
            throw new Error("not json");
          },
          text: async () => "not json",
        }) as unknown as Response,
    );
    const result = await sendSms({ phone: PHONE, message: "hello" });
    expect(result.sent).toBe(false);
  });

  it("reports a non-2xx as a failure without echoing the message back", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    stubFetch(() => jsonResponse({ error: "bad key" }, 401));
    const result = await sendSms({ phone: PHONE, message: "secret code 123456" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("http_401");
    expect(JSON.stringify(result)).not.toContain("123456");
  });

  it("refuses to send to a malformed number rather than wasting a send", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    const calls = stubFetch(() => OK());
    const result = await sendSms({ phone: "+15551234567", message: "hello" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("invalid_msisdn");
    expect(calls).toHaveLength(0);
  });

  it("does not claim delivery when no provider is configured", async () => {
    setEnv({});
    const calls = stubFetch(() => OK());
    const result = await sendSms({ phone: PHONE, message: "hello" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_configured");
    expect(calls).toHaveLength(0);
  });

  it("bounds the request with a timeout so a hung provider cannot hang the caller", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    const calls = stubFetch(() => OK());
    await sendSms({ phone: PHONE, message: "hello" });
    expect(calls[0].init?.signal).toBeDefined();
  });

  it("reports a network failure rather than throwing at the caller", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    stubFetch(() => {
      throw new Error("ECONNRESET");
    });
    const result = await sendSms({ phone: PHONE, message: "hello" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("network_error");
  });

  it("reports a timeout distinctly from a generic network failure", async () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "test-key" });
    stubFetch(() => {
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    });
    const result = await sendSms({ phone: PHONE, message: "hello" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("timeout");
  });
});

describe("provider selection", () => {
  it("reports no provider when nothing is configured", () => {
    setEnv({});
    expect(getSmsConfig().provider).toBeNull();
  });

  it("prefers SMSEthiopia when it and a free gateway are both configured", () => {
    setEnv({ SMS_ETHIOPIA_API_KEY: "k", TEXTBEE_API_KEY: "t", TEXTBEE_GATEWAY_ID: "g" });
    expect(getSmsConfig().provider).toBe("smsethiopia");
  });

  it("falls through to a free gateway when the paid key is absent", () => {
    setEnv({ HTTPSMS_API_KEY: "h", HTTPSMS_FROM: PHONE });
    expect(getSmsConfig().provider).toBe("httpsms");
  });

  it("honours SMS_PROVIDER over the default order", () => {
    setEnv({
      SMS_ETHIOPIA_API_KEY: "k",
      SMS_PROVIDER: "smsgate",
      SMSGATE_USERNAME: "u",
      SMSGATE_PASSWORD: "p",
    });
    expect(getSmsConfig().provider).toBe("smsgate");
  });

  it("fails closed when the forced SMS provider is not fully configured", () => {
    setEnv({
      SMS_PROVIDER: "textbee",
      TEXTBEE_API_KEY: "t",
      SMS_ETHIOPIA_API_KEY: "paid-key",
    });
    expect(getSmsConfig().provider).toBeNull();
  });
});

describe("textbee", () => {
  it("posts recipients and message to the send endpoint with the device id and x-api-key", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    const calls = stubFetch(() =>
      jsonResponse({ data: { success: true, smsBatchId: "b1" } }),
    );

    const result = await sendSms({ phone: PHONE, message: "Your code is 654321" });

    expect(result.sent).toBe(true);
    expect(result.provider).toBe("textbee");
    expect(calls[0].url).toBe("https://api.textbee.dev/api/v1/gateway/send-sms");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("tb-key");
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body).toEqual({
      recipients: [PHONE],
      message: "Your code is 654321",
      deviceId: "gw123",
    });
  });

  it("uses TEXTBEE_BASE_URL for a self-hosted instance and trims a trailing slash", async () => {
    setEnv({
      TEXTBEE_API_KEY: "tb-key",
      TEXTBEE_GATEWAY_ID: "gw123",
      TEXTBEE_BASE_URL: "https://sms.example.et/",
    });
    const calls = stubFetch(() => jsonResponse({ data: { success: true } }));
    await sendSms({ phone: PHONE, message: "hi" });
    expect(calls[0].url).toBe("https://sms.example.et/api/v1/gateway/send-sms");
  });

  it("treats an error body as a failure", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    stubFetch(() => jsonResponse({ error: "device offline" }));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("treats data.success:false as a failure even on a 200", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    stubFetch(() =>
      jsonResponse({ data: { success: false, message: "device offline" } }),
    );
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("does not accept a 200 without an explicit data.success acknowledgement", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    stubFetch(() => jsonResponse({ data: {} }));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("does not accept an unparseable TextBee response", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    stubFetch(
      () =>
        ({
          ok: true,
          status: 200,
          json: async () => {
            throw new Error("not json");
          },
          text: async () => "not json",
        }) as unknown as Response,
    );
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("reports a non-2xx status", async () => {
    setEnv({ TEXTBEE_API_KEY: "tb-key", TEXTBEE_GATEWAY_ID: "gw123" });
    stubFetch(() => jsonResponse({ error: "unauthorized" }, 401));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.reason).toBe("http_401");
  });
});

describe("SMSGate", () => {
  it("posts a textMessage with Basic auth to the third-party API", async () => {
    setEnv({ SMSGATE_USERNAME: "user", SMSGATE_PASSWORD: "pass" });
    const calls = stubFetch(() => jsonResponse([{ id: "m1", state: "Pending" }]));

    const result = await sendSms({ phone: PHONE, message: "Your code is 111222" });

    expect(result.sent).toBe(true);
    expect(result.provider).toBe("smsgate");
    expect(calls[0].url).toBe("https://api.sms-gate.app/3rdparty/v1/messages?deviceActiveWithin=12");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("user:pass").toString("base64")}`);
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.textMessage).toEqual({ text: "Your code is 111222" });
    expect(body.phoneNumbers).toEqual([PHONE]);
    // Priority 100 bypasses the device's own pacing so a code is not queued
    // behind scheduled sends.
    expect(body.priority).toBe(100);
  });

  it("treats a Failed message state as a failure", async () => {
    setEnv({ SMSGATE_USERNAME: "user", SMSGATE_PASSWORD: "pass" });
    stubFetch(() => jsonResponse([{ id: "m1", state: "Failed" }]));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(result.reason).toBe("not_confirmed");
  });

  it("does not accept an empty or non-array SMSGate response", async () => {
    setEnv({ SMSGATE_USERNAME: "user", SMSGATE_PASSWORD: "pass" });
    stubFetch(() => jsonResponse([]));
    const empty = await sendSms({ phone: PHONE, message: "hi" });
    expect(empty.sent).toBe(false);
    expect(empty.reason).toBe("not_confirmed");

    stubFetch(() => jsonResponse({ message: "accepted" }));
    const malformed = await sendSms({ phone: PHONE, message: "hi" });
    expect(malformed.sent).toBe(false);
    expect(malformed.reason).toBe("not_confirmed");
  });

  it("does not accept SMSGate entries without a message id and explicit state", async () => {
    setEnv({ SMSGATE_USERNAME: "user", SMSGATE_PASSWORD: "pass" });
    for (const body of [
      [{}],
      [{ id: "m1" }],
      [{ state: "Pending" }],
      [{ id: "  ", state: "Pending" }],
      [{ id: "m1", state: "" }],
      [null],
      [{ id: "m1", state: "Pending" }, { id: "m2", state: "Rejected" }],
    ]) {
      stubFetch(() => jsonResponse(body));
      const result = await sendSms({ phone: PHONE, message: "hi" });
      expect(result.sent).toBe(false);
      expect(result.reason).toBe("not_confirmed");
    }
  });

  it("uses SMSGATE_BASE_URL for a private server", async () => {
    setEnv({
      SMSGATE_USERNAME: "user",
      SMSGATE_PASSWORD: "pass",
      SMSGATE_BASE_URL: "https://sms.example.et/api/3rdparty/v1/",
    });
    const calls = stubFetch(() => jsonResponse([]));
    await sendSms({ phone: PHONE, message: "hi" });
    expect(calls[0].url).toBe(
      "https://sms.example.et/api/3rdparty/v1/messages?deviceActiveWithin=12",
    );
  });
});

describe("httpSMS", () => {
  it("posts content, from and to with the x-api-key header", async () => {
    setEnv({ HTTPSMS_API_KEY: "hs-key", HTTPSMS_FROM: "+251900000000" });
    const calls = stubFetch(() => jsonResponse({ status: "success", data: {} }));

    const result = await sendSms({ phone: PHONE, message: "Your code is 999000" });

    expect(result.sent).toBe(true);
    expect(result.provider).toBe("httpsms");
    expect(calls[0].url).toBe("https://api.httpsms.com/v1/messages/send");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("hs-key");
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body).toEqual({
      content: "Your code is 999000",
      from: "+251900000000",
      to: PHONE,
    });
  });

  it("does not send when the sending number is missing", async () => {
    setEnv({ HTTPSMS_API_KEY: "hs-key", HTTPSMS_FROM: "" });
    const calls = stubFetch(() => jsonResponse({ status: "success" }));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("does not accept a response without an explicit success status", async () => {
    setEnv({ HTTPSMS_API_KEY: "hs-key", HTTPSMS_FROM: "+251900000000" });
    stubFetch(() => jsonResponse({ data: {} }));
    const missing = await sendSms({ phone: PHONE, message: "hi" });
    expect(missing.sent).toBe(false);
    expect(missing.reason).toBe("not_confirmed");

    stubFetch(() => jsonResponse(null));
    const nullBody = await sendSms({ phone: PHONE, message: "hi" });
    expect(nullBody.sent).toBe(false);
    expect(nullBody.reason).toBe("not_confirmed");
  });

  it("treats a non-success status as a failure", async () => {
    setEnv({ HTTPSMS_API_KEY: "hs-key", HTTPSMS_FROM: "+251900000000" });
    stubFetch(() => jsonResponse({ status: "error" }));
    const result = await sendSms({ phone: PHONE, message: "hi" });
    expect(result.sent).toBe(false);
  });
});
