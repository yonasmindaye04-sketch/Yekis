import { useCallback, useEffect, useState } from "react";
import { Clock, Package, RefreshCw } from "lucide-react";
import { api, type GigOrder } from "./api/client";
import { useI18n } from "./i18n";
import { GIG_SELLER_DASHBOARD_COPY } from "./gigSellerDashboardCopy";
import { formatEtbMajor, formatStatusLabel } from "./pages/ops/components/ui";
import "./GigOrders.css";

const ACTIVE_ORDER_STATUSES = new Set([
  "PENDING_PAYMENT",
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "DISPUTED",
]);

function formatDay(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * The seller's order book: `GET /api/v1/gigs/mine/orders`.
 *
 * The dashboard used to show "Active Orders: -" and "Total Earnings: ETB -"
 * next to live gigs, because nothing read the orders at all. Every figure here
 * is computed from the orders the API returned for this seller.
 */
export function SellerGigOrders({ onOpenGig }: { onOpenGig?: (gigId: string) => void }) {
  const { language } = useI18n();
  const copy = GIG_SELLER_DASHBOARD_COPY[language] ?? GIG_SELLER_DASHBOARD_COPY.en;

  const [orders, setOrders] = useState<GigOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    api
      .listGigOrdersForSeller({ limit: 100 })
      .then((res) => {
        setOrders(res.items ?? []);
        setError("");
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : copy.ordersLoadError);
      })
      .finally(() => setLoading(false));
  }, [copy.ordersLoadError]);

  useEffect(() => {
    load();
  }, [load]);

  const active = orders.filter((o) => ACTIVE_ORDER_STATUSES.has(o.status));
  const grossMinor = orders
    .filter((o) => o.status === "COMPLETED")
    .reduce((sum, o) => sum + o.totalChargeMinor, 0);

  return (
    <div className="gi-seller-orders">
      <div className="gi-orders-head">
        <div>
          <h3 className="gi-seller-orders-title">{copy.ordersHeading}</h3>
          <p className="sh-card-desc">{copy.ordersDescription}</p>
        </div>
        <button
          type="button"
          className="gi-order-btn gi-order-btn-secondary"
          onClick={load}
          disabled={loading}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="gi-seller-orders-summary">
        <div>
          <span>{copy.kpiActiveOrders}</span>
          <strong>{active.length}</strong>
          <small>{copy.ordersActiveCount(active.length)}</small>
        </div>
        <div>
          <span>{copy.ordersEarningsLabel}</span>
          <strong className="gi-order-mono">{formatEtbMajor(grossMinor / 100, true)}</strong>
          <small>{copy.kpiTotalEarningsSub}</small>
        </div>
      </div>

      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <p className="gi-order-muted">Loading...</p>
      ) : orders.length === 0 ? (
        <div className="empty-state">
          <Package size={24} />
          <p style={{ fontWeight: 700 }}>{copy.ordersEmptyTitle}</p>
          <p>{copy.ordersEmptyDesc}</p>
        </div>
      ) : (
        <ul className="gi-order-list">
          {orders.map((o) => (
            <li key={o.id} className="gi-seller-order">
              <div className="gi-seller-order-main">
                <strong>{o.gig?.title ?? "Gig order"}</strong>
                <span className="gi-order-muted gi-order-row-meta">
                  <Clock size={13} /> {copy.ordersOrderedAt(formatDay(o.createdAt))}
                  {" - "}
                  {o.package?.title ?? "package"}
                </span>
                <span className="gi-order-muted">
                  {o.submittedAt
                    ? copy.ordersSubmittedOn(formatDay(o.submittedAt))
                    : copy.ordersAwaitingDelivery}
                  {o.autoReleaseAt
                    ? ` - ${copy.ordersAutoReleaseOn(formatDay(o.autoReleaseAt))}`
                    : ""}
                </span>
                {o.review ? (
                  <span className="gi-order-muted">{copy.ordersReviewRating(o.review.rating)}</span>
                ) : null}
              </div>
              <div className="gi-seller-order-side">
                <span className="gi-order-status gi-order-tone-live">
                  {formatStatusLabel(o.status)}
                </span>
                <span className="gi-order-mono">{formatEtbMajor(o.totalChargeMinor / 100, true)}</span>
                {onOpenGig && o.gigId ? (
                  <button
                    type="button"
                    className="gi-order-btn gi-order-btn-secondary"
                    onClick={() => onOpenGig(o.gigId)}
                  >
                    {copy.ordersOpenGig}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
