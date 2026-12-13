// === IMPORTS ===
import { useEffect, useRef, useState } from "react";
import { api } from "./api/client";

type UnsubscribeState = "working" | "done" | "error";

/**
 * Public opt-out page reached from an email.
 *
 * It reads the signed token from the hash query and posts it once. The page
 * has to work without a session: the recipient is in their inbox, not signed
 * in.
 *
 * The `scope` parameter decides which decision is being made:
 *
 *   "broadcast"  stop product announcements (the default, and what the old
 *                links did).
 *   "lifecycle"  pause the behavioural reminders — the onboarding nudges and
 *                the "come back" notes.
 *
 * The two are separate decisions with separate signed tokens. The page says
 * which one it is, so the member is never left wondering what they just
 * turned off.
 */
export function UnsubscribePage() {
  const [state, setState] = useState<UnsubscribeState>("working");
  const [scope, setScope] = useState<"broadcast" | "lifecycle">("broadcast");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const query = window.location.hash.split("?")[1] ?? "";
    const params = new URLSearchParams(query);
    const token = params.get("token") ?? "";
    const requestedScope = params.get("scope") === "lifecycle" ? "lifecycle" : "broadcast";
    setScope(requestedScope);

    if (token.length < 10) {
      setState("error");
      return;
    }

    document.title =
      requestedScope === "lifecycle"
        ? "Reminder preferences · Yekis"
        : "Email preferences · Yekis";

    api
      .unsubscribeEmail(token, requestedScope)
      .then(() => setState("done"))
      .catch(() => setState("error"));
  }, []);

  const isLifecycle = scope === "lifecycle";

  const title =
    state === "done"
      ? isLifecycle
        ? "Your reminder messages are paused"
        : "You are unsubscribed"
      : state === "error"
        ? "This link did not work"
        : "Updating your preferences…";

  const body =
    state === "working"
      ? "One moment while we record your choice."
      : state === "done"
        ? isLifecycle
          ? "We will no longer send you onboarding nudges or “come back” notes. Account emails such as sign-in codes, receipts and security notices are unaffected, and you can turn the reminders back on in Settings at any time."
          : "You will no longer receive broadcast emails from Yekis. Account emails such as sign-in codes, receipts and security notices are unaffected."
        : "This unsubscribe link is not valid. If you still receive these emails, open a recent one and use its unsubscribe link, or contact support.";

  return (
    <main className="unsub-page">
      <section className="unsub-card" aria-labelledby="unsub-title">
        <img src="/svgviewer-output.svg" alt="Yekis" className="unsub-logo" />
        <p className="eyebrow">
          {isLifecycle ? "Reminder preferences" : "Email preferences"}
        </p>
        <h1 id="unsub-title">{title}</h1>
        <p className="unsub-body" role="status" aria-live="polite">
          {body}
        </p>
        <a className="btn btn-primary" href="/">
          Back to Yekis
        </a>
      </section>
    </main>
  );
}
