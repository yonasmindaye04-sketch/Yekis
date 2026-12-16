// === IMPORTS ===
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertTitle } from "@/components/base-ui/alert";
import { Avatar, AvatarFallback } from "@/components/base-ui/avatar";
import { Check } from "lucide-react";
import { api } from "../../api/client";
import { GlassCard } from "../ui-v2/GlassCard";

/**
 * The member's choices about the behavioural reminders.
 *
 * WHAT THIS CARD IS
 * Two decisions, both real and both recorded on the server:
 *
 *   1. whether the reminders are paused at all, and
 *   2. which channel they arrive on when they are not paused.
 *
 * The same two decisions can be made from the email footer or the Telegram
 * button, and they write the same two fields, so there is never more than
 * one mute.
 *
 * WHAT THIS CARD IS NOT
 * It is not the transactional notification settings. Receipts, verification
 * codes, dispute notices and security notices are not reminders and are not
 * affected by anything on this card.
 *
 * ACCESSIBILITY NOTES
 * The channel choice is a `<fieldset>` of radio buttons rather than a custom
 * control: four mutually exclusive options, all visible, all reachable with
 * the arrow keys, and announced as a group by the `<legend>`. The pause
 * switch is a real `<input type="checkbox">` so it can be toggled with the
 * space bar. Nothing auto-submits — the member presses "Save changes", so a
 * stray arrow key can never change a preference by accident.
 */

type LifecycleChannel = "TELEGRAM" | "EMAIL" | "IN_APP";

interface LifecyclePreferences {
  muted: boolean;
  channel: LifecycleChannel | null;
  updatedAt: string | null;
}

const CHANNEL_OPTIONS: Array<{
  value: LifecycleChannel | "DEFAULT";
  label: string;
  hint: string;
}> = [
  {
    value: "DEFAULT",
    label: "Platform default",
    hint: "Telegram first, then email, then in-app. We use the first one that can reach you.",
  },
  {
    value: "TELEGRAM",
    label: "Telegram",
    hint: "Only send reminders to your linked Telegram chat.",
  },
  {
    value: "EMAIL",
    label: "Email",
    hint: "Only send reminders to your account email.",
  },
  {
    value: "IN_APP",
    label: "In-app",
    hint: "Only show reminders in the Yekis notification bell.",
  },
];

export function LifecyclePreferencesCard() {
  const [preferences, setPreferences] = useState<LifecyclePreferences>({
    muted: false,
    channel: null,
    updatedAt: null,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.getLifecyclePreferences();
      setPreferences({
        muted: Boolean(result?.muted),
        channel: (result?.channel ?? null) as LifecycleChannel | null,
        updatedAt: result?.updatedAt ?? null,
      });
    } catch {
      // A failed read leaves the defaults on screen. The member is not shown
      // a mute that is not there.
      setError("We could not load your reminder settings. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.updateLifecyclePreferences({
        muted: preferences.muted,
        channel: preferences.channel,
      });
      setPreferences({
        muted: Boolean(result?.muted),
        channel: (result?.channel ?? null) as LifecycleChannel | null,
        updatedAt: result?.updatedAt ?? null,
      });
      setMessage(
        result?.muted
          ? "Reminder messages are paused."
          : "Reminder preferences saved.",
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "We could not save your reminder settings. Try again in a moment.",
      );
    } finally {
      setSaving(false);
    }
  };

  const selectedValue = preferences.channel ?? "DEFAULT";

  return (
    <GlassCard>
      <div className="sh-card-header">
        <div>
          <h3 className="sh-card-title" id="lifecycle-preferences-title">
            Reminder Messages
          </h3>
          <p className="sh-card-desc">
            Occasional notes about finishing your setup, and a heads-up if you
            have not been around for a while. Account emails such as receipts,
            sign-in codes and security notices are never affected by this
            setting.
          </p>
        </div>
      </div>

      {message && (
        <Alert variant="success" className="flex items-center gap-2.5">
          <Avatar className="size-6 rounded-[5px] shrink-0">
            <AvatarFallback className="bg-emerald-600 dark:bg-emerald-600/80 rounded-[5px] text-white">
              <Check className="size-3.5" />
            </AvatarFallback>
          </Avatar>
          <AlertTitle className="font-semibold text-emerald-800 dark:text-emerald-300">
            {message}
          </AlertTitle>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTitle className="font-semibold">{error}</AlertTitle>
        </Alert>
      )}

      <form
        aria-labelledby="lifecycle-preferences-title"
        onSubmit={handleSubmit}
        style={{ display: "grid", gap: 18 }}
      >
        <div
          style={{
            display: "flex",
            gap: 10,
            minHeight: 44,
            alignItems: "center",
          }}
        >
          <input
            type="checkbox"
            id="lifecycle-muted"
            name="lifecycleMuted"
            checked={preferences.muted}
            disabled={loading || saving}
            onChange={(event) =>
              setPreferences((current) => ({
                ...current,
                muted: event.target.checked,
              }))
            }
            style={{ width: 18, height: 18, accentColor: "var(--color-primary)" }}
          />
          <label
            htmlFor="lifecycle-muted"
            style={{ fontWeight: 700, fontSize: "0.9rem", cursor: "pointer" }}
          >
            Pause reminder messages
          </label>
        </div>

        <fieldset
          style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
          disabled={loading || saving || preferences.muted}
        >
          <legend
            style={{
              fontWeight: 700,
              fontSize: "0.9rem",
              padding: 0,
              marginBottom: 8,
            }}
          >
            Where should reminders arrive?
          </legend>

          <div style={{ display: "grid", gap: 10 }}>
            {CHANNEL_OPTIONS.map((option) => {
              const inputId = `lifecycle-channel-${option.value.toLowerCase()}`;
              const hintId = `${inputId}-hint`;
              return (
                <div key={option.value} style={{ display: "flex", gap: 10 }}>
                  <input
                    type="radio"
                    id={inputId}
                    name="lifecycleChannel"
                    value={option.value}
                    checked={selectedValue === option.value}
                    aria-describedby={hintId}
                    onChange={() =>
                      setPreferences((current) => ({
                        ...current,
                        channel:
                          option.value === "DEFAULT" ? null : option.value,
                      }))
                    }
                    style={{
                      width: 18,
                      height: 18,
                      marginTop: 3,
                      accentColor: "var(--color-primary)",
                    }}
                  />
                  <div>
                    <label
                      htmlFor={inputId}
                      style={{
                        fontWeight: 700,
                        fontSize: "0.9rem",
                        cursor: "pointer",
                      }}
                    >
                      {option.label}
                    </label>
                    <div
                      id={hintId}
                      style={{
                        fontSize: "0.8rem",
                        color: "var(--color-text-secondary)",
                      }}
                    >
                      {option.hint}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || saving}
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </GlassCard>
  );
}
