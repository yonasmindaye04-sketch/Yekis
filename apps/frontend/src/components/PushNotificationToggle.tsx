// === PUSH NOTIFICATION TOGGLE ===
import { useCallback, useEffect, useId, useState } from "react";
import { BellOff, BellRing, Check, Loader2, Send } from "lucide-react";
import { api } from "../api/client";
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushState,
  sendTestPush,
  type PushState,
} from "../lib/pushNotifications";

type UiState = PushState | "loading";

export function PushNotificationToggle({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<UiState>("loading");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const titleId = useId();

  const load = useCallback(async () => {
    try {
      const config = await api.getPushConfig();
      if (!config.enabled) {
        setState("unconfigured");
        return;
      }
      setState(await getPushState());
    } catch {
      setState("unconfigured");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enable = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const next = await enablePushNotifications();
      setState(next);
      if (next === "subscribed") {
        setNotice("Device alerts are on. This browser will get push notifications.");
      } else if (next === "blocked") {
        setNotice("Permission was not granted. Allow notifications in your browser settings, then try again.");
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setNotice(
        code === "PUSH_NOT_CONFIGURED"
          ? "Push is not configured on this server yet."
          : code === "PUSH_UNSUPPORTED"
            ? "This browser does not support device notifications."
            : "Could not turn on device alerts. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setNotice(null);
    try {
      setState(await disablePushNotifications());
      setNotice("Device alerts are off for this browser.");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await sendTestPush();
      setNotice("Test notification sent. Check your system notifications.");
    } catch {
      setNotice("The test could not be delivered. Re-enable device alerts and try again.");
    } finally {
      setBusy(false);
    }
  };

  // `blocked` is recoverable: the member can change the browser permission and
  // press the button again. Only an unsupported browser or a server with no
  // VAPID pair has nothing to retry.
  const unavailable = state === "unsupported" || state === "unconfigured";

  return (
    <section
      className={`push-alert-card${compact ? " push-alert-card--compact" : ""}`}
      aria-labelledby={titleId}
    >
      <span className="push-alert-icon" aria-hidden="true">
        {state === "subscribed" ? <BellRing size={19} /> : <BellOff size={19} />}
      </span>
      <div className="push-alert-copy">
        <h3 id={titleId} className="push-alert-title">
          Device notifications
          {state === "subscribed" && (
            <span className="push-alert-on">
              <Check size={13} aria-hidden="true" /> On
            </span>
          )}
        </h3>
        <p className="push-alert-desc">
          {state === "unsupported"
            ? "This browser cannot show device notifications. The in-app bell still works."
            : state === "blocked"
              ? "Notifications are blocked in your browser settings. Allow them for this site to turn alerts on."
              : state === "unconfigured"
                ? "Device alerts are not available on this server yet. The in-app bell still works."
              : "Get a notification on this phone or computer when a message, proposal, or payment needs you — even when Yekis is closed."}
        </p>
        {notice && (
          <p className="push-alert-notice" role="status">
            {notice}
          </p>
        )}
      </div>
      <div className="push-alert-actions">
        {state === "subscribed" ? (
          <>
            <button
              type="button"
              className="sh-btn sh-btn-outline"
              onClick={() => void test()}
              disabled={busy || unavailable}
            >
              {busy ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
              Send test
            </button>
            <button
              type="button"
              className="sh-btn sh-btn-ghost"
              onClick={() => void disable()}
              disabled={busy}
            >
              Turn off
            </button>
          </>
        ) : (
          <button
            type="button"
            className="sh-btn sh-btn-primary"
            onClick={() => void enable()}
            disabled={busy || unavailable || state === "loading"}
          >
            {busy || state === "loading" ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <BellRing size={14} />
            )}
            {state === "blocked" ? "Try again" : "Enable alerts"}
          </button>
        )}
      </div>
    </section>
  );
}
