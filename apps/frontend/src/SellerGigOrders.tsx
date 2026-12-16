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

function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The seller's order book: `GET /api/v1/gigs/mine/orders`.
 *
 * The dashboard used to show "Active Orders: -" and "Total Earnings: ETB -"
 * next to live gigs, because nothing read the orders at all. Every figure here
 * is computed from the orders the API returned for this seller.
 */
export function SellerGigOrders({
  onOpenGig,
  onOpenChat,
  onSummaryChange,
}: {
  onOpenGig?: (gigId: string) => void;
  onOpenChat?: (userId: string, name?: string) => void;
  onSummaryChange?: (summary: { activeCount: number; completedGrossMinor: number }) => void;
}) {
  const { language } = useI18n();
  const copy = GIG_SELLER_DASHBOARD_COPY[language] ?? GIG_SELLER_DASHBOARD_COPY.en;

  const [orders, setOrders] = useState<GigOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deliverableUrls, setDeliverableUrls] = useState<Record<string, string>>({});
  const [touchedOrders, setTouchedOrders] = useState<Record<string, boolean>>({});
  const [submittedOrders, setSubmittedOrders] = useState<Record<string, boolean>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [deliveryErrors, setDeliveryErrors] = useState<Record<string, string>>({});
  const [deliveryNotice, setDeliveryNotice] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    api
      .listGigOrdersForSeller({ limit: 100 })
      .then((res) => {
        const items = res.items ?? [];
        setOrders(items);
        setError("");
        const activeCount = items.filter((o) => ACTIVE_ORDER_STATUSES.has(o.status)).length;
        const completedGrossMinor = items
          .filter((o) => o.status === "COMPLETED")
          .reduce((sum, o) => sum + o.totalChargeMinor, 0);
        onSummaryChange?.({ activeCount, completedGrossMinor });
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : copy.ordersLoadError);
      })
      .finally(() => setLoading(false));
  }, [copy.ordersLoadError, onSummaryChange]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDeliver = async (orderId: string, e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedOrders((prev) => ({ ...prev, [orderId]: true }));
    const raw = (deliverableUrls[orderId] ?? "").trim();
    if (!isValidHttpUrl(raw)) return;
    setSubmittingId(orderId);
    setDeliveryErrors((prev) => ({ ...prev, [orderId]: "" }));
    setDeliveryNotice("");
    try {
      await api.submitGigDelivery(orderId, raw);
      setDeliverableUrls((prev) => ({ ...prev, [orderId]: "" }));
      setTouchedOrders((prev) => ({ ...prev, [orderId]: false }));
      setSubmittedOrders((prev) => ({ ...prev, [orderId]: false }));
      setDeliveryNotice("Delivery submitted for buyer review.");
      load();
    } catch (err) {
      setDeliveryErrors((prev) => ({
        ...prev,
        [orderId]: err instanceof Error ? err.message : "Could not submit delivery.",
      }));
    } finally {
      setSubmittingId(null);
    }
  };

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

      {deliveryNotice ? (
        <p className="gi-order-success" role="status">
          {deliveryNotice}
        </p>
      ) : null}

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
          {orders.map((o) => {
            const canSubmitDelivery =
              o.status === "ESCROW_HELD" || o.status === "WORK_IN_PROGRESS";
            const urlVal = deliverableUrls[o.id] ?? "";
            const showUrlError =
              Boolean(touchedOrders[o.id] || submittedOrders[o.id]) &&
              !isValidHttpUrl(urlVal);
            const buyerName = o.client?.displayName;
            return (
              <li key={o.id} className="gi-seller-order">
                <div className="gi-seller-order-main">
                  <strong>{o.gig?.title ?? "Gig order"}</strong>
                  <span className="gi-order-muted gi-order-row-meta">
                    <Clock size={13} /> {copy.ordersOrderedAt(formatDay(o.createdAt))}
                    {" - "}
                    {o.package?.title ?? "package"}
                    {buyerName ? ` - ${copy.ordersBuyerLabel}: ${buyerName}` : ""}
                  </span>
                  <span className="gi-order-muted">
                    {o.submittedAt
                      ? copy.ordersSubmittedOn(formatDay(o.submittedAt))
                      : copy.ordersAwaitingDelivery}
                    {o.autoReleaseAt
                      ? ` - ${copy.ordersAutoReleaseOn(formatDay(o.autoReleaseAt))}`
                      : ""}
                  </span>
                  {o.revisionStatus === "REQUESTED" && o.revisionRequestNote ? (
                    <span className="gi-order-muted" role="status">
                      Revision requested: {o.revisionRequestNote}
                    </span>
                  ) : null}
                  {o.review ? (
                    <span className="gi-order-muted">{copy.ordersReviewRating(o.review.rating)}</span>
                  ) : null}
                </div>
                <div className="gi-seller-order-side">
                  <span className="gi-order-status gi-order-tone-live">
                    {formatStatusLabel(o.status)}
                  </span>
                  <span className="gi-order-mono">{formatEtbMajor(o.totalChargeMinor / 100, true)}</span>
                  {o.deliverableUrl ? (
                    <a
                      className="gi-order-btn gi-order-btn-secondary"
                      href={o.deliverableUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open delivery
                    </a>
                  ) : null}
                  {onOpenChat && o.clientId ? (
                    <button
                      type="button"
                      className="gi-order-btn gi-order-btn-secondary"
                      onClick={() => onOpenChat(o.clientId, buyerName ?? undefined)}
                    >
                      Message {buyerName || "buyer"}
                    </button>
                  ) : null}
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
                {canSubmitDelivery ? (
                  <form
                    className="gi-seller-delivery-form"
                    noValidate
                    onSubmit={(e) => void handleDeliver(o.id, e)}
                  >
                    <label className="gi-order-field">
                      <span>Deliverable link (URL)</span>
                      <input
                        type="url"
                        required
                        value={urlVal}
                        onChange={(e) =>
                          setDeliverableUrls((prev) => ({
                            ...prev,
                            [o.id]: e.target.value,
                          }))
                        }
                        onBlur={() =>
                          setTouchedOrders((prev) => ({ ...prev, [o.id]: true }))
                        }
                        placeholder="https://..."
                        aria-invalid={showUrlError}
                      />
                    </label>
                    <button
                      type="submit"
                      className="gi-order-btn gi-order-btn-primary"
                      disabled={submittingId === o.id}
                    >
                      {submittingId === o.id ? "Submitting..." : "Submit delivery"}
                    </button>
                    {showUrlError ? (
                      <p className="form-error" role="alert" style={{ flexBasis: "100%", margin: 0 }}>
                        Enter a valid http:// or https:// URL.
                      </p>
                    ) : null}
                    {deliveryErrors[o.id] ? (
                      <p className="form-error" role="alert" style={{ flexBasis: "100%", margin: 0 }}>
                        {deliveryErrors[o.id]}
                      </p>
                    ) : null}
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
