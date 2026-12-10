import { useCallback, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { FormEvent } from "react";
import { api } from "../api/client";

/**
 * WHY THIS EXISTS
 *
 * A number of member actions are mounted behind the server's
 * `requireFreshAuth` step-up: funding a milestone, releasing or disputing
 * escrow, changing the account type, linking Telegram, editing payout
 * details. When the last password sign-in is older than the window the API
 * answers `401 REAUTH_REQUIRED` — deliberately, not as an
 * authentication failure — and `ApiClient` asks a registered handler for a
 * password, then replays the original request with the fresh session.
 *
 * Only the Ops Console used to register that handler. In the member
 * workspace nothing did, so the first escrow funding a client attempted
 * failed with "Password confirmation cancelled or expired" — a prompt the
 * client was never shown. This gate registers one handler for the whole
 * member app and stays mounted for the whole session.
 *
 * The dialog is a native `<dialog>` opened with `showModal()`: the browser
 * supplies the top layer, focus containment, `::backdrop` and the platform
 * close request, so no `role="dialog"`, `aria-modal`, manual focus trap or
 * Escape listener is added here. Esc resolves the pending request as
 * cancelled and the caller keeps its session and its form values.
 */
export function ReauthGate() {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resolverRef = useRef<((ok: boolean) => void) | null>(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const passwordId = useId();

  const settle = useCallback((ok: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOpen(false);
    setPassword("");
    setError(null);
    setBusy(false);
    resolve?.(ok);
  }, []);

  // One handler for the member app. The registry restores whatever handler
  // was registered before this one unmounts, so entering and leaving the Ops
  // Console does not leave the workspace without a prompt.
  useEffect(
    () =>
      api.setReauthHandler(
        () =>
          new Promise<boolean>((resolve) => {
            resolverRef.current = resolve;
            setPassword("");
            setError(null);
            setBusy(false);
            setOpen(true);
          }),
      ),
    [],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // `cancel` is the platform close request (Esc, back gesture). Resolve it
    // as a cancellation so the waiting request stops instead of hanging.
    const onCancel = (event: Event) => {
      event.preventDefault();
      if (!busy) settle(false);
    };
    // Any other close still has to settle the pending promise.
    const onClose = () => settle(false);
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("close", onClose);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("close", onClose);
    };
  }, [busy, settle]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) {
      setError("Enter your password to continue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.reauthenticate(password);
      settle(true);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Could not verify your password. Try again.",
      );
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="sh-modal-backdrop"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <div className="sh-reauth-dialog">
        <div className="sh-pcd-header">
          <div className="sh-pcd-header-left">
            <span className="sh-pcd-eyebrow">Security check</span>
            <h1 id={titleId} className="sh-pcd-title">
              Confirm your password
            </h1>
            <p id={descriptionId} className="sh-pcd-subtitle">
              This action moves money or changes how your account is
              secured, so Yekis asks for your password again. What you have
              already entered stays exactly as it is.
            </p>
          </div>
          <button
            type="button"
            className="sh-icon-only-btn"
            onClick={() => settle(false)}
            disabled={busy}
            aria-label="Cancel password confirmation"
          >
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="sh-reauth-body">
            <label className="sh-pcd-field" htmlFor={passwordId}>
              <span>Password</span>
              <input
                id={passwordId}
                ref={inputRef}
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                disabled={busy}
                value={password}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) => {
                  setError(null);
                  setPassword(event.target.value);
                }}
              />
            </label>
            {error ? (
              <p id={errorId} className="sh-pcd-error-inline" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <div className="sh-reauth-actions">
            <button
              type="button"
              className="sh-btn sh-btn-secondary"
              onClick={() => settle(false)}
              disabled={busy}
            >
              Cancel
            </button>
            <button type="submit" className="sh-btn sh-btn-primary" disabled={busy}>
              {busy ? "Verifying…" : "Confirm & continue"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
