// === IMPORTS ===
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Clock, RefreshCw, ShieldCheck } from "lucide-react";
import type { GigPackageQuote } from "../../api/client";
import "../../GigOrder.css";

/**
 * The moment money leaves a wallet.
 *
 * The marketplace used to create and fund an order in one click: a button
 * labelled "Order & pay" charged the member immediately, with no summary of
 * what was being bought and no way to see the fee until after the debit. This
 * dialog is that missing step -- it names the seller and the package, prints
 * the exact charge (from the server's own fee calculation, not a client guess),
 * and will not submit until the member ticks that they understand it is a paid
 * order held in escrow.
 *
 * It is controlled: the caller owns the request, so the dialog can render the
 * funding error from the real response and stay open on failure.
 */
export interface OrderConfirmDialogProps {
  open: boolean;
  quote: GigPackageQuote | null;
  quoteLoading: boolean;
  quoteError: string | null;
  submitting: boolean;
  error: string | null;
  /**
   * Set when the order exists but the payment did not go through. The order is
   * real and saved, so the dialog changes its primary action from "Pay" to
   * "Open the order" rather than inviting a second charge.
   */
  pendingOrderId: string | null;
  onConfirm: () => void;
  onClose: () => void;
  onOpenOrder: (orderId: string) => void;
}

function formatBirr(minor: number): string {
  return `ETB ${(minor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function OrderConfirmDialog({
  open,
  quote,
  quoteLoading,
  quoteError,
  submitting,
  error,
  pendingOrderId,
  onConfirm,
  onClose,
  onOpenOrder,
}: OrderConfirmDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  // A fresh dialog starts unticked: consent to one order is not consent to the
  // next one, and a remembered tick would let a stray Enter buy something.
  useEffect(() => {
    if (open) setAcknowledged(false);
  }, [open, quote?.packageId]);

  /**
   * Native <dialog> gives the focus trap, the Escape handling and the inert
   * background for free. `showModal()` is guarded because React may unmount the
   * node while the effect is running.
   */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const canSubmit =
    acknowledged && !submitting && !quoteLoading && Boolean(quote) && !pendingOrderId;

  return (
    <dialog
      ref={dialogRef}
      className="gig-order-dialog"
      aria-labelledby="gig-order-dialog-title"
      onCancel={(event) => {
        // Escape closes the dialog; it must not also cancel the outer flow.
        event.preventDefault();
        if (!submitting) onClose();
      }}
    >
      <div className="gig-order-dialog-body">
        <header className="gig-order-dialog-header">
          <h2 id="gig-order-dialog-title">Confirm your order</h2>
          <p className="gig-order-dialog-subtitle">
            Nothing is charged until you confirm. The payment is held in escrow
            and released to the freelancer only after you accept the delivery.
          </p>
        </header>

        {quoteLoading && (
          <p className="gig-order-dialog-loading" role="status">
            <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
            Getting the exact total...
          </p>
        )}

        {quoteError && (
          <p className="gig-order-dialog-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            {quoteError}
          </p>
        )}

        {quote && !quoteLoading && (
          <>
            <section className="gig-order-dialog-summary" aria-label="What you are buying">
              <p className="gig-order-dialog-seller">{quote.gigTitle}</p>
              <p className="gig-order-dialog-package">
                {quote.title}
                <span className="gig-order-dialog-tier">{quote.tier}</span>
              </p>
              <div className="gig-order-dialog-specs">
                <span>
                  <Clock size={14} aria-hidden="true" />
                  {quote.deliveryDays} {quote.deliveryDays === 1 ? "day" : "days"} delivery
                </span>
                <span>
                  <RefreshCw size={14} aria-hidden="true" />
                  {quote.revisionsIncluded}{" "}
                  {quote.revisionsIncluded === 1 ? "revision" : "revisions"} included
                </span>
              </div>
            </section>

            <dl className="gig-order-dialog-totals">
              <div>
                <dt>Package price</dt>
                <dd>{formatBirr(quote.grossMinor)}</dd>
              </div>
              <div>
                <dt>Client service fee</dt>
                <dd>
                  {quote.clientFeeMinor === 0
                    ? "Included"
                    : formatBirr(quote.clientFeeMinor)}
                </dd>
              </div>
              <div className="gig-order-dialog-total-row">
                <dt>Total charged to your wallet</dt>
                <dd>{formatBirr(quote.totalChargeMinor)}</dd>
              </div>
            </dl>

            {!quote.acceptingOrders && (
              <p className="gig-order-dialog-error" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                This gig is not accepting new orders right now.
              </p>
            )}
          </>
        )}

        {error && (
          <p className="gig-order-dialog-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            {error}
          </p>
        )}

        {pendingOrderId ? (
          <div className="gig-order-dialog-pending" role="status">
            <ShieldCheck size={16} aria-hidden="true" />
            <p>
              The order is saved but the payment did not complete. It is waiting
              under Orders, where you can pay for it or cancel it.
            </p>
            <button
              type="button"
              className="gig-order-dialog-primary"
              onClick={() => onOpenOrder(pendingOrderId)}
            >
              Open the order
            </button>
          </div>
        ) : (
          <>
            <label className="gig-order-dialog-ack">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                disabled={submitting || !quote}
              />
              <span>
                I understand this is a paid order: the total above is debited
                from my Yekis wallet and held in escrow.
              </span>
            </label>

            <div className="gig-order-dialog-actions">
              <button
                type="button"
                className="gig-order-dialog-secondary"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="gig-order-dialog-primary"
                onClick={onConfirm}
                disabled={!canSubmit || !quote?.acceptingOrders}
              >
                {submitting
                  ? "Holding payment..."
                  : quote
                    ? `Pay ${formatBirr(quote.totalChargeMinor)} from wallet`
                    : "Confirm order"}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
