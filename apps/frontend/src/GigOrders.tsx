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
 * The order receipt.
 *
 * Every value on it comes from the order the API returned - the amount charged
 * is `totalChargeMinor`, which is what actually left the wallet after the
 * platform and provider fees, not the package price shown on the gig.
 */
function OrderReceipt({
  order,
  currentUserId,
  onBack,
  onOpenChat,
  onUpdated,
}: {
  order: GigOrder;
  currentUserId?: string;
  onBack: () => void;
  onOpenChat?: (userId: string, name?: string) => void;
  onUpdated: () => void;
}) {
  const sellerId = order.gig?.freelancerId ?? order.gig?.freelancer?.id;
  const sellerName =
    order.gig?.freelancer?.displayName ?? "Your freelancer";
  const buyerName = order.client?.displayName ?? "Buyer";
  const isSeller = Boolean(currentUserId && sellerId && sellerId === currentUserId);
  const isBuyer = !isSeller;

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  const [revisionOpen, setRevisionOpen] = useState(false);
  const [revisionNote, setRevisionNote] = useState("");
  const [revisionTouched, setRevisionTouched] = useState(false);
  const [revisionSubmitted, setRevisionSubmitted] = useState(false);

  const [deliverableUrl, setDeliverableUrl] = useState("");
  const [deliveryTouched, setDeliveryTouched] = useState(false);
  const [deliverySubmitted, setDeliverySubmitted] = useState(false);

  const showRevisionError =
    (revisionTouched || revisionSubmitted) && revisionNote.trim().length < 5;
  const showDeliveryError =
    (deliveryTouched || deliverySubmitted) && !isValidHttpUrl(deliverableUrl);

  const handleFund = async () => {
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await api.fundGigOrder(order.id);
      setActionNotice("Order funded from wallet into escrow.");
      onUpdated();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not fund order.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAccept = async () => {
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await api.acceptGigOrder(order.id);
      setActionNotice("Delivery accepted and escrow released.");
      onUpdated();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not accept delivery.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequestRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    setRevisionSubmitted(true);
    const trimmed = revisionNote.trim();
    if (trimmed.length < 5) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await api.requestGigRevision(order.id, trimmed);
      setRevisionNote("");
      setRevisionOpen(false);
      setRevisionTouched(false);
      setRevisionSubmitted(false);
      setActionNotice("Revision requested from the freelancer.");
      onUpdated();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not request revision.",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleSubmitDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeliverySubmitted(true);
    const trimmed = deliverableUrl.trim();
    if (!isValidHttpUrl(trimmed)) return;
    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      await api.submitGigDelivery(order.id, trimmed);
      setDeliverableUrl("");
      setDeliveryTouched(false);
      setDeliverySubmitted(false);
      setActionNotice("Delivery submitted for buyer review.");
      onUpdated();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not submit delivery.",
      );
    } finally {
      setActionBusy(false);
    }
  };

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
          <dt>{isSeller ? "Order total" : "Charged from wallet"}</dt>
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
          <dt>{isSeller ? "Buyer" : "Freelancer"}</dt>
          <dd>{isSeller ? buyerName : sellerName}</dd>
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

      {order.revisionStatus === "REQUESTED" && order.revisionRequestNote ? (
        <div className="gi-order-revision-alert" role="status">
          <strong>Revision requested</strong>
          <p>{order.revisionRequestNote}</p>
        </div>
      ) : null}

      {order.review && (
        <p className="gi-order-reviewed">
          {isSeller
            ? `Client rated this order ${order.review.rating} out of 5`
            : `You rated this order ${order.review.rating} out of 5`}
          {order.review.isBlind ? " (blind review)" : ""}.
        </p>
      )}

      {actionNotice ? (
        <p className="gi-order-success" role="status">
          {actionNotice}
        </p>
      ) : null}
      {actionError ? (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      ) : null}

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
        {isBuyer && sellerId && onOpenChat && (
          <button
            type="button"
            className="gi-order-btn gi-order-btn-secondary"
            onClick={() => onOpenChat(sellerId, order.gig?.freelancer?.displayName ?? undefined)}
          >
            Message {sellerName}
          </button>
        )}
        {isSeller && order.clientId && onOpenChat && (
          <button
            type="button"
            className="gi-order-btn gi-order-btn-secondary"
            onClick={() => onOpenChat(order.clientId, order.client?.displayName ?? undefined)}
          >
            Message {buyerName}
          </button>
        )}
        {isBuyer && order.status === "PENDING_PAYMENT" && (
          <button
            type="button"
            className="gi-order-btn gi-order-btn-primary"
            disabled={actionBusy}
            onClick={() => void handleFund()}
          >
            {actionBusy ? "Funding..." : "Pay from wallet"}
          </button>
        )}
        {isBuyer && order.status === "SUBMITTED_FOR_REVIEW" && (
          <>
            <button
              type="button"
              className="gi-order-btn gi-order-btn-primary"
              disabled={actionBusy}
              onClick={() => void handleAccept()}
            >
              {actionBusy ? "Releasing..." : "Accept & release escrow"}
            </button>
            <button
              type="button"
              className="gi-order-btn gi-order-btn-secondary"
              disabled={actionBusy}
              onClick={() => setRevisionOpen((v) => !v)}
            >
              {revisionOpen ? "Cancel revision" : "Request revision"}
            </button>
          </>
        )}
      </div>

      {isBuyer && order.status === "SUBMITTED_FOR_REVIEW" && revisionOpen ? (
        <div className="gi-order-action-box">
          <form className="gi-order-action-form" noValidate onSubmit={(e) => void handleRequestRevision(e)}>
            <label className="gi-order-field">
              <span>What should the freelancer revise?</span>
              <textarea
                rows={3}
                minLength={5}
                maxLength={2000}
                required
                value={revisionNote}
                onChange={(e) => setRevisionNote(e.target.value)}
                onBlur={() => setRevisionTouched(true)}
                placeholder="Describe the changes needed (at least 5 characters)"
                aria-invalid={showRevisionError}
              />
            </label>
            {showRevisionError ? (
              <p className="form-error" role="alert">
                Please enter at least 5 characters explaining what needs revision.
              </p>
            ) : null}
            <div>
              <button
                type="submit"
                className="gi-order-btn gi-order-btn-primary"
                disabled={actionBusy}
              >
                {actionBusy ? "Sending..." : "Send revision request"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {isSeller && (order.status === "ESCROW_HELD" || order.status === "WORK_IN_PROGRESS") ? (
        <div className="gi-order-action-box">
          <form className="gi-order-action-form" noValidate onSubmit={(e) => void handleSubmitDelivery(e)}>
            <label className="gi-order-field">
              <span>Deliverable link (URL)</span>
              <input
                type="url"
                required
                value={deliverableUrl}
                onChange={(e) => setDeliverableUrl(e.target.value)}
                onBlur={() => setDeliveryTouched(true)}
                placeholder="https://drive.google.com/... or https://github.com/..."
                aria-invalid={showDeliveryError}
              />
            </label>
            {showDeliveryError ? (
              <p className="form-error" role="alert">
                Enter a valid http:// or https:// deliverable URL.
              </p>
            ) : null}
            <div>
              <button
                type="submit"
                className="gi-order-btn gi-order-btn-primary"
                disabled={actionBusy}
              >
                {actionBusy ? "Submitting..." : "Submit delivery"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {isBuyer && order.status === "COMPLETED" && !order.review ? (
        <ReviewForm orderId={order.id} onSaved={onUpdated} />
      ) : null}
    </div>
  );
}

/**
 * The member's gig orders (`GET /api/v1/gigs/orders` and, when enabled as a seller,
 * `GET /api/v1/gigs/mine/orders`).
 */
export function GigOrdersPage({
  initialOrderId,
  currentUserId,
  canWork = false,
  onBrowseServices,
  onOpenChat,
}: {
  /** Deep link target: `#/app/gigs/orders?orderId=...`. */
  initialOrderId?: string | null;
  currentUserId?: string;
  canWork?: boolean;
  onBrowseServices?: () => void;
  onOpenChat?: (userId: string, name?: string) => void;
} = {}) {
  const { language } = useI18n();
  const copy = GIG_MARKETPLACE_COPY[language] ?? GIG_MARKETPLACE_COPY.en;

  const [scope, setScope] = useState<"purchases" | "sales">("purchases");
  const [items, setItems] = useState<GigOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialOrderId ?? null);
  /** Bumped after a review or state transition so the receipt re-reads fresh state. */
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<GigOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [filter, setFilter] = useState<"ALL" | "ACTIVE" | "DONE">("ALL");

  const load = useCallback(() => {
    setLoading(true);
    const req =
      scope === "sales"
        ? api.listGigOrdersForSeller({ limit: 100 })
        : api.listMyGigOrders({ limit: 100 });
    req
      .then((res) => {
        setItems(res.items ?? []);
        setError("");
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Could not load your orders.");
      })
      .finally(() => setLoading(false));
  }, [scope]);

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
            currentUserId={currentUserId}
            onBack={() => setSelectedId(null)}
            onOpenChat={onOpenChat}
            onUpdated={() => {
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
            {scope === "sales"
              ? "Every order placed on your gigs, its escrow status, and deliverable actions."
              : "Every gig you bought, what left your wallet, and where it stands."}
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

      {canWork ? (
        <div
          className="gi-seller-tabs"
          role="tablist"
          aria-label="Order role"
          onKeyDown={(event) => {
            const next =
              event.key === "ArrowRight" || event.key === "ArrowLeft"
                ? scope === "purchases"
                  ? "sales"
                  : "purchases"
                : event.key === "Home"
                  ? "purchases"
                  : event.key === "End"
                    ? "sales"
                    : null;
            if (next) {
              event.preventDefault();
              setScope(next);
              document.getElementById(`gi-orders-scope-${next}`)?.focus();
            }
          }}
        >
          <button
            type="button"
            role="tab"
            id="gi-orders-scope-purchases"
            aria-selected={scope === "purchases"}
            tabIndex={scope === "purchases" ? 0 : -1}
            className={`gi-seller-tab ${scope === "purchases" ? "is-active" : ""}`}
            onClick={() => setScope("purchases")}
          >
            My purchases
          </button>
          <button
            type="button"
            role="tab"
            id="gi-orders-scope-sales"
            aria-selected={scope === "sales"}
            tabIndex={scope === "sales" ? 0 : -1}
            className={`gi-seller-tab ${scope === "sales" ? "is-active" : ""}`}
            onClick={() => setScope("sales")}
          >
            Orders on my gigs
          </button>
        </div>
      ) : null}

      {error ? <div className="form-error" role="alert">{error}</div> : null}

      {loading ? (
        <p className="gi-order-muted">Loading orders...</p>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <Package size={24} />
          <p style={{ fontWeight: 700 }}>
            {items.length === 0
              ? scope === "sales"
                ? "No incoming gig orders yet"
                : "No gig orders yet"
              : "Nothing in this filter"}
          </p>
          <p>
            {items.length === 0
              ? scope === "sales"
                ? "When a client buys one of your gig packages, the funded order will appear here."
                : "Order a fixed-price service from the marketplace and it will appear here with its receipt."
              : "Switch the filter to see your other orders."}
          </p>
          {items.length === 0 && scope === "purchases" && onBrowseServices ? (
            <button
              type="button"
              className="gi-order-btn gi-order-btn-primary"
              onClick={onBrowseServices}
            >
              Browse services
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="gi-order-list">
          {visible.map((o) => {
            const counterpart =
              scope === "sales"
                ? o.client?.displayName
                : o.gig?.freelancer?.displayName;
            return (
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
                      {counterpart ? ` - ${counterpart}` : ""}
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
            );
          })}
        </ul>
      )}
    </section>
  );
}
