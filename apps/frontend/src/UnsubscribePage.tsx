// === IMPORTS ===
import { useEffect, useRef, useState } from "react";
import { api } from "./api/client";

type UnsubscribeState = "working" | "done" | "error";

/**
 * Public opt-out page reached from a broadcast email.
 *
 * It reads the signed token from the hash query and posts it once. The page has
 * to work without a session: the recipient is in their inbox, not signed in.
 */
export function UnsubscribePage() {
  const [state, setState] = useState<UnsubscribeState>("working");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    document.title = "Email preferences · Yekis";

    const query = window.location.hash.split("?")[1] ?? "";
    const token = new URLSearchParams(query).get("token") ?? "";
    if (token.length < 10) {
      setState("error");
      return;
    }

    api
      .unsubscribeEmail(token)
      .then(() => setState("done"))
      .catch(() => setState("error"));
  }, []);

  return (
    <main className="unsub-page">
      <section className="unsub-card" aria-labelledby="unsub-title">
        <img src="/svgviewer-output.svg" alt="Yekis" className="unsub-logo" />
        <p className="eyebrow">Email preferences</p>
        <h1 id="unsub-title">
          {state === "done"
            ? "You are unsubscribed"
            : state === "error"
              ? "This link did not work"
              : "Updating your preferences…"}
        </h1>
        <p className="unsub-body" role="status" aria-live="polite">
          {state === "working"
            ? "One moment while we record your choice."
            : state === "done"
              ? "You will no longer receive broadcast emails from Yekis. Account emails such as sign-in codes, receipts and security notices are unaffected."
              : "This unsubscribe link is not valid. If you still receive broadcasts, open a recent email and use its unsubscribe link, or contact support."}
        </p>
        <a className="btn btn-primary" href="/">
          Back to Yekis
        </a>
      </section>
    </main>
  );
}
