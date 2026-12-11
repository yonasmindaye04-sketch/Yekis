import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  Package,
  RefreshCw,
} from "lucide-react";
import { api, type GigOrder } from "./api/client";
import { useI18n } from "./i18n";
import { GIG_MARKETPLACE_COPY } from "./gigMarketplaceCopy";
import "./GigOrders.css";

/** The statuses the backend stores for a gig order, in lifecycle order. */
const ORDER_STATUS_ORDER = [
  "PENDING_PAYMENT",
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "DISPUTED",
  "COMPLETED",
  "CANCELLED",
] as const;

type OrderStatus = (typeof ORDER_STATUS_ORDER)[number];

const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING_PAYMENT: "Awaiting payment",
  ESCROW_HELD: "Funded - freelancer notified",
  WORK_IN_PROGRESS: "In progress",
  SUBMITTED_FOR_REVIEW: "Delivered - waiting for your review",
  DISPUTED: "Disputed",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const STATUS_TONE: Record<OrderStatus, string> = {
  PENDING_PAYMENT: "gi-order-tone-warn",
  ESCROW_HELD: "gi-order-tone-live",
  WORK_IN_PROGRESS: "gi-order-tone-live",
  SUBMITTED_FOR_REVIEW: "gi-order-tone-action",
  DISPUTED: "gi-order-tone-danger",
  COMPLETED: "gi-order-tone-done",
  CANCELLED: "gi-order-tone-muted",
};

function statusLabel(status: string): string {
  return STATUS_LABEL[status as OrderStatus] ?? status.replaceAll("_", " ").toLowerCase();
}

function toneFor(status: string): string {
  return STATUS_TONE[status as OrderStatus] ?? "gi-order-tone-muted";
}

function formatBirr(minor: number): string {
  return `ETB ${(minor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const RATING_CRITERIA = [
  { key: "communication", label: "Communication" },
  { key: "quality", label: "Quality of work" },
  { key: "deadline", label: "Met the deadline" },
  { key: "valueForMoney", label: "Value for money" },
] as const;

type CategoryRatings = Record<(typeof RATING_CRITERIA)[number]["key"], number>;

/**
 * The review the backend accepts for a completed order:
 * `POST /gigs/orders/:orderId/review` with an overall rating, the four
 * category ratings it requires, and an optional comment. It is absent on any
 * order that is not COMPLETED, because the service rejects those with
 * "Only completed orders can be reviewed."
 */
function ReviewForm({ orderId, onSaved }: { orderId: string; onSaved: () => void }) {
  const [rating, setRating] = useState("5");
  const [categories, setCategories] = useState<CategoryRatings>({
    communication: 5,
    quality: 5,
    deadline: 5,
    valueForMoney: 5,
  });
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      await api.reviewGigOrder(orderId, {
        rating: Number(rating),
        categoryRatings: categories,
        comment: comment.trim() || undefined,
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your review.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="gi-order-review">
      <h3>Rate this order</h3>
      <p className="gi-order-muted">
        Reviews are blind: your freelancer only sees it once they have reviewed you too, or
        after the blind window closes.
      </p>
      <label className="gi-order-review-field">
        <span>Overall</span>
        <input
          type="range"
          min={1}
          max={5}
          step={1}
          value={rating}
          onChange={(e) => setRating(e.target.value)}
          aria-valuetext={`${rating} out of 5`}
        />
        <strong>{rating}/5</strong>
      </label>
      {RATING_CRITERIA.map((c) => (
        <label key={c.key} className="gi-order-review-field">
          <span>{c.label}</span>
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            value={categories[c.key]}
            onChange={(e) =>
              setCategories((prev) => ({ ...prev, [c.key]: Number(e.target.value) }))
            }
            aria-valuetext={`${categories[c.key]} out of 5`}
          />
          <strong>{categories[c.key]}/5</strong>
        </label>
      ))}
      <label className="gi-order-review-field gi-order-review-comment">
        <span>Comment (optional)</span>
        <textarea
          rows={3}
          maxLength={2000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="What went well, and what could be better?"
        />
      </label>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button
        type="button"
        className="gi-order-btn gi-order-btn-primary"
        disabled={saving}
        onClick={() => void submit()}
      >
        {saving ? "Saving..." : "Submit review"}
      </button>
    </div>
  );
}

/**
 * The order receipt.
 *
 * Every value on it comes from the order the API returned - the amount charged
 * is `totalChargeMinor`, which is what actually left the wallet after the
 * platform and provider fees, not the package price shown on the gig.
 */
function OrderReceipt({
  order,
  onBack,
  onOpenChat,
  onReviewed,
}: {
  order: GigOrder;
  onBack: () => void;
  onOpenChat?: (userId: string, name?: string) => void;
  onReviewed: () => void;
}) {
  const sellerId = order.gig?.freelancerId ?? order.gig?.freelancer?.id;
  const sellerName =
    order.gig?.freelancer?.displayName ?? "Your freelancer";
  return (
    <div className="gi-order-receipt">
      <button type="button" className="gi-order-back" onClick={onBack}>
        <ArrowLeft size={16} /> All orders
      </button>

      <header className="gi-order-receipt-head">
        <div>
          <p className="gi-order-eyebrow">Order receipt</p>
          <h2>{order.gig?.title ?? "Gig order"}</h2>
          <p className="gi-order-mono" id="gi-order-id">
            Order {order.id}
          </p>
        </div>
        <span className={`gi-order-status ${toneFor(order.status)}`}>
          {statusLabel(order.status)}
        </span>
      </header>

      <div className="gi-order-timeline" role="list" aria-label="Order progress">
        {ORDER_STATUS_ORDER.filter((s) => s !== "CANCELLED").map((s, i) => {
          const reached =
            ORDER_STATUS_ORDER.indexOf(order.status as OrderStatus) >= i &&
            order.status !== "CANCELLED";
          return (
            <div
              key={s}
              role="listitem"
              className={`gi-order-step ${reached ? "is-reached" : ""}`}
            >
              <span className="gi-order-step-dot" aria-hidden="true" />
              <span>{STATUS_LABEL[s]}</span>
            </div>
          );
        })}
      </div>

      <dl className="gi-order-facts">
        <div>
          <dt>Charged from wallet</dt>
          <dd className="gi-order-mono gi-order-amount">
            {formatBirr(order.totalChargeMinor)}
          </dd>
        </div>
        <div>
          <dt>Package</dt>
          <dd>
            {order.package?.title ?? "-"}
            {order.package ? ` (${formatBirr(order.package.priceMinor)})` : ""}
          </dd>
        </div>
        <div>
          <dt>Delivery</dt>
          <dd>
            {order.package ? `${order.package.deliveryDays} days` : "-"}
          </dd>
        </div>
        <div>
          <dt>Placed</dt>
          <dd>{formatDate(order.createdAt)}</dd>
        </div>
        <div>
          <dt>Escrow state</dt>
          <dd className="gi-order-mono">{order.escrowState.replaceAll("_", " ")}</dd>
        </div>
        <div>
          <dt>Auto-release</dt>
          <dd>
            {order.autoReleaseAt ? formatDate(order.autoReleaseAt) : "Not scheduled"}
          </dd>
        </div>
        {order.submittedAt && (
          <div>
            <dt>Delivered</dt>
            <dd>{formatDate(order.submittedAt)}</dd>
          </div>
        )}
        {order.revisionsUsed > 0 && (
          <div>
            <dt>Revisions used</dt>
            <dd>{order.revisionsUsed}</dd>
          </div>
        )}
      </dl>

      {order.review && (
        <p className="gi-order-reviewed">
          You rated this order {order.review.rating} out of 5
          {order.review.isBlind ? " (blind review)" : ""}.
        </p>
      )}

      <div className="gi-order-receipt-actions">
        {order.deliverableUrl && (
          <a
            className="gi-order-btn gi-order-btn-secondary"
            href={order.deliverableUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open delivery
          </a>
        )}
        {sellerId && onOpenChat && (
          <button
            type="button"
            className="gi-order-btn gi-order-btn-secondary"
            onClick={() => onOpenChat(sellerId, order.gig?.freelancer?.displayName ?? undefined)}
          >
            Message {sellerName}
          </button>
        )}
      </div>

      {order.status === "COMPLETED" && !order.review ? (
        <ReviewForm orderId={order.id} onSaved={onReviewed} />
      ) : null}
    </div>
  );
}

/**
 * The member's own gig orders: `GET /api/v1/gigs/orders`.
 *
 * Before this existed, an order was a notice that scrolled away. Someone who
 * placed one had no screen that showed what they had bought, what it cost, or
 * what state it was in - so the receipt and this list are the same feature.
 */
export function GigOrdersPage({
  initialOrderId,
  onOpenChat,
}: {
  /** Deep link target: `#/app/gigs/orders?orderId=...`. */
  initialOrderId?: string | null;
  onOpenChat?: (userId: string, name?: string) => void;
}) {
  const { language } = useI18n();
  const copy = GIG_MARKETPLACE_COPY[language] ?? GIG_MARKETPLACE_COPY.en;

  const [items, setItems] = useState<GigOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialOrderId ?? null);
  /** Bumped after a review so the receipt re-reads and swaps the form for the review. */
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<GigOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [filter, setFilter] = useState<"ALL" | "ACTIVE" | "DONE">("ALL");

  const load = useCallback(() => {
    setLoading(true);
    api
      .listMyGigOrders({ limit: 100 })
      .then((res) => {
        setItems(res.items ?? []);
        setError("");
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Could not load your orders.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setSelected(null);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    api
      .getGigOrder(selectedId)
      .then((order) => {
        if (alive) setSelected(order);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : "Could not load that order.");
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedId, revision]);

  const visible = items.filter((o) => {
    if (filter === "ALL") return true;
    const done = o.status === "COMPLETED" || o.status === "CANCELLED";
    return filter === "DONE" ? done : !done;
  });

  if (selectedId) {
    return (
      <section className="platform-content gi-orders">
        {detailLoading && !selected ? (
          <p className="gi-order-muted">Loading order...</p>
        ) : selected ? (
          <OrderReceipt
            order={selected}
            onBack={() => setSelectedId(null)}
            onOpenChat={onOpenChat}
            onReviewed={() => {
              setRevision((r) => r + 1);
              load();
            }}
          />
        ) : (
          <div>
            <p className="form-error">{error || "That order could not be found."}</p>
            <button type="button" className="gi-order-back" onClick={() => setSelectedId(null)}>
              <ArrowLeft size={16} /> All orders
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="platform-content gi-orders">
      <div className="gi-orders-head">
        <div>
          <h2>{copy.viewOrdersBtn}</h2>
          <p className="sh-card-desc">
            Every gig you bought, what left your wallet, and where it stands.
          </p>
        </div>
        <div className="gi-orders-head-actions">
          <div className="gi-orders-filter" role="group" aria-label="Filter orders">
            {(["ALL", "ACTIVE", "DONE"] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`gi-order-chip ${filter === f ? "is-active" : ""}`}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f === "ALL" ? "All" : f === "ACTIVE" ? "Active" : "Finished"}
              </button>
            ))}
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
      </div>

      {error ? <div className="form-error" role="alert">{error}</div> : null}

      {loading ? (
        <p className="gi-order-muted">Loading orders...</p>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <Package size={24} />
          <p style={{ fontWeight: 700 }}>
            {items.length === 0 ? "No gig orders yet" : "Nothing in this filter"}
          </p>
          <p>
            {items.length === 0
              ? "Order a fixed-price service from the marketplace and it will appear here with its receipt."
              : "Switch the filter to see your other orders."}
          </p>
        </div>
      ) : (
        <ul className="gi-order-list">
          {visible.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="gi-order-row"
                onClick={() => setSelectedId(o.id)}
              >
                <span className="gi-order-row-main">
                  <strong>{o.gig?.title ?? "Gig order"}</strong>
                  <span className="gi-order-muted gi-order-row-meta">
                    <Clock size={13} /> {formatDate(o.createdAt)}
                    {" - "}
                    {o.package?.title ?? "package"}
                  </span>
                </span>
                <span className="gi-order-row-side">
                  <span className={`gi-order-status ${toneFor(o.status)}`}>
                    {statusLabel(o.status)}
                  </span>
                  <span className="gi-order-mono">{formatBirr(o.totalChargeMinor)}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
