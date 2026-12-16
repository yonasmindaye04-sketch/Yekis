// === IMPORTS ===
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type UnsubscribeScope } from "./api/client";

export type UnsubscribeState = "working" | "done" | "invalid" | "transient";
export type UnsubscribeErrorKind = "invalid" | "transient";
export type UnsubscribeTransientReason = "network" | "rate-limit" | "server";

interface UnsubscribeErrorClassification {
  kind: UnsubscribeErrorKind;
  transientReason?: UnsubscribeTransientReason;
}

/**
 * Classifies a failed public opt-out without treating a temporary outage as
 * proof that the signed link was invalid.
 */
export function classifyUnsubscribeError(
  error: unknown,
): UnsubscribeErrorClassification {
  const value =
    error && typeof error === "object"
      ? (error as { status?: number; code?: string })
      : {};
  const status = typeof value.status === "number" ? value.status : undefined;
  const code = value.code;

  if (status === 429) return { kind: "transient", transientReason: "rate-limit" };
  if (status === 408 || code === "API_OFFLINE") {
    return { kind: "transient", transientReason: "server" };
  }
  if (status !== undefined && status >= 500) {
    return { kind: "transient", transientReason: "server" };
  }
  if (status === undefined || status === 0) {
    // A request that never received an HTTP response is a network failure,
    // not evidence that the recipient's token or account is invalid.
    return { kind: "transient", transientReason: "network" };
  }

  // The API returns INVALID_TOKEN for a malformed/tampered/expired token and
  // NOT_FOUND when the token is valid but its account no longer exists. Both
  // need a fresh link or support, and retrying the same request cannot help.
  if (
    (status === 400 && code === "INVALID_TOKEN") ||
    (status === 404 && code === "NOT_FOUND")
  ) {
    return { kind: "invalid" };
  }
  return { kind: "invalid" };
}

/**
 * Public opt-out page reached from a broadcast email or SMS.
 *
 * It reads the signed token from the hash query and posts it once. The page
 * has to work without a session: the recipient is in their inbox, not signed
 * in.
 *
 * The `scope` parameter decides which decision is being made:
 *
 *   "broadcast"  stop product announcement emails (the default, and what the
 *                old links did).
 *   "lifecycle"  pause the behavioural reminders — the onboarding nudges and
 *                the "come back" notes.
 *   "sms"        stop product announcement SMS.
 *
 * The three are separate decisions with separate signed tokens. The page says
 * which one it is, so the member is never left wondering what they just
 * turned off.
 */
export function UnsubscribePage() {
  const [state, setState] = useState<UnsubscribeState>("working");
  const [scope, setScope] = useState<UnsubscribeScope>("broadcast");
  const [transientReason, setTransientReason] =
    useState<UnsubscribeTransientReason>("network");
  const started = useRef(false);
  const requestRef = useRef<{
    token: string;
    scope: UnsubscribeScope;
  } | null>(null);

  const submit = useCallback(
    async (token: string, requestedScope: UnsubscribeScope) => {
      setState("working");
      try {
        await api.unsubscribePreference(token, requestedScope);
        setState("done");
      } catch (error) {
        const classification = classifyUnsubscribeError(error);
        if (classification.kind === "transient") {
          setTransientReason(classification.transientReason ?? "network");
          setState("transient");
        } else {
          setState("invalid");
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const query = window.location.hash.split("?")[1] ?? "";
    const params = new URLSearchParams(query);
    const token = params.get("token") ?? "";
    const requestedScopeParam = params.get("scope");
    const requestedScope: UnsubscribeScope =
      requestedScopeParam === "lifecycle" || requestedScopeParam === "sms"
        ? requestedScopeParam
        : "broadcast";
    setScope(requestedScope);

    document.title =
      requestedScope === "lifecycle"
        ? "Reminder preferences · Yekis"
        : requestedScope === "sms"
          ? "SMS preferences · Yekis"
          : "Email preferences · Yekis";

    if (token.length < 10) {
      setState("invalid");
      return;
    }

    requestRef.current = { token, scope: requestedScope };
    void submit(token, requestedScope);
  }, [submit]);

  const isLifecycle = scope === "lifecycle";
  const isSms = scope === "sms";

  const title =
    state === "done"
      ? isLifecycle
        ? "Your reminder messages are paused"
        : isSms
          ? "You are unsubscribed from SMS"
          : "You are unsubscribed"
      : state === "invalid"
        ? "This link did not work"
        : state === "transient"
          ? "We could not update your preference"
          : "Updating your preferences…";

  const body =
    state === "working"
      ? "One moment while we record your choice."
      : state === "done"
        ? isLifecycle
          ? "We will no longer send you onboarding nudges or “come back” notes. Account emails such as sign-in codes, receipts and security notices are unaffected, and you can turn the reminders back on in Settings at any time."
          : isSms
            ? "You will no longer receive broadcast SMS from Yekis. Verification codes, security notices and other account messages are unaffected."
            : "You will no longer receive broadcast emails from Yekis. Account emails such as sign-in codes, receipts and security notices are unaffected."
        : state === "transient"
          ? transientReason === "rate-limit"
            ? "Too many attempts were made from this network, so your preference was not changed. Wait a moment and try again."
            : transientReason === "server"
              ? "Yekis could not record your preference right now, so your preference was not changed. Try again in a moment."
              : "We could not reach Yekis, so your preference was not changed. Check your connection and try again."
          : "This unsubscribe link is invalid or its account is no longer available. If you still receive these messages, open a recent one and use its unsubscribe link, or contact support.";

  return (
    <main className="unsub-page">
      <section
        className="unsub-card"
        aria-labelledby="unsub-title"
        aria-busy={state === "working"}
      >
        <img src="/svgviewer-output.svg" alt="Yekis" className="unsub-logo" />
        <p className="eyebrow">
          {isLifecycle
            ? "Reminder preferences"
            : isSms
              ? "SMS preferences"
              : "Email preferences"}
        </p>
        <h1 id="unsub-title">{title}</h1>
        <p
          className="unsub-body"
          role={state === "invalid" || state === "transient" ? "alert" : "status"}
          aria-live="polite"
        >
          {body}
        </p>
        {state === "transient" ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              const request = requestRef.current;
              if (request) void submit(request.token, request.scope);
            }}
          >
            Try again
          </button>
        ) : null}
        <a className="btn btn-primary" href="/">
          Back to Yekis
        </a>
      </section>
    </main>
  );
}
