// === IMPORTS ===
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Star,
  Truck,
} from "lucide-react";
import {
  api,
  type GigOrderRecord,
  type GigOrderSummary,
} from "./api/client";
import "./GigOrder.css";

/**
 * Orders: the record of what was bought, what was paid, and what happened next.
 *
 * Before this screen an order existed only as a wallet debit and a notification
 * deep link that went nowhere: there was no list, no receipt and no way to pay
 * for or cancel an order whose funding had failed. Both sides of a sale use this
 * one view -- the actions offered on an order depend on whether the viewer is
 * the buyer or the seller, never on a separate screen with its own copy of the
 * rules.
 */

function formatBirr(minor: number): string {
  return `ETB ${(minor / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

type StatusTone = "progress" | "action" | "done" | "stopped" | "bad";

/**
 * What the state means to the person looking at it.
 *
 * The raw enum is a database value; "SUBMITTED_FOR_REVIEW" tells a buyer
 * nothing about whether they have to do something. The label is phrased from
 * the viewer's side and the tone says whether it is waiting on them.
 */
function describeStatus(
  order: { status: string; escrowState: string },
  viewerRole: "CLIENT" | "FREELANCER",
): { label: string; tone: StatusTone } {
  switch (order.status) {
    case "PENDING_PAYMENT":
      return viewerRole === "CLIENT"
        ? { label: "Awaiting payment", tone: "action" }
        : { label: "Awaiting payment", tone: "stopped" };
    case "ESCROW_HELD":
      return viewerRole === "CLIENT"
        ? { label: "Paid - waiting for the freelancer", tone: "progress" }
        : { label: "Paid - ready to start", tone: "action" };
    case "WORK_IN_PROGRESS":
      return { label: "In progress", tone: "progress" };
    case "SUBMITTED_FOR_REVIEW":
      return viewerRole === "CLIENT"
        ? { label: "Delivered - your review", tone: "action" }
        : { label: "Delivered - awaiting the client", tone: "progress" };
    case "COMPLETED":
      return { label: "Completed", tone: "done" };
    case "DISPUTED":
      return { label: "In dispute", tone: "bad" };
    case "CANCELLED":
      return { label: "Cancelled", tone: "stopped" };
    default:
      return { label: order.status.replaceAll("_", " ").toLowerCase(), tone: "stopped" };
  }
}

interface OrdersWorkspaceProps {
  /** Deep link target: the order a notification pointed at. */
  initialOrderId?: string | null;
  onOpenChat?: (userId: string, userName?: string) => void;
}

export function OrdersWorkspace({
  initialOrderId = null,
  onOpenChat,
}: OrdersWorkspaceProps) {
  const [orders, setOrders] = useState<GigOrderSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<"ALL" | "CLIENT" | "FREELANCER">(
    "ALL",
  );

  const [selectedId, setSelectedId] = useState<string | null>(initialOrderId);
  const [record, setRecord] = useState<GigOrderRecord | null>(null);
  const [recordLoading, setRecordLoading] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  /** The order a notification asked for; kept selectable even if the first page
   * of the list does not contain it. */
  const pinnedIdRef = useRef<string | null>(initialOrderId);
  /** Sequence guard so a slow record fetch cannot overwrite a newer selection. */
  const recordRequestRef = useRef(0);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const rows = await api.listGigOrders({ role: roleFilter });
      setOrders(rows);
      setSelectedId((current) => {
        if (!current) return rows[0]?.id ?? null;
        // Keep what the reader chose, and keep a deep-linked order even when it
        // falls outside the first page: replacing it would silently break the
        // notification's link and fetch some other order instead.
        if (rows.some((row) => row.id === current)) return current;
        if (current === pinnedIdRef.current) return current;
        return rows[0]?.id ?? null;
      });
    } catch (err) {
      setListError(
        err instanceof Error && err.message
          ? err.message
          : "Could not load your orders.",
      );
    } finally {
      setListLoading(false);
    }
  }, [roleFilter]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadRecord = useCallback(async (orderId: string) => {
    // Selecting A then B can have A answer last; only the newest may write.
    const token = ++recordRequestRef.current;
    setRecordLoading(true);
    setRecordError(null);
    try {
      const result = await api.getGigOrder(orderId);
      if (recordRequestRef.current !== token) return;
      setRecord(result);
    } catch (err) {
      if (recordRequestRef.current !== token) return;
      setRecord(null);
      setRecordError(
        err instanceof Error && err.message
          ? err.message
          : "Could not load this order.",
      );
    } finally {
      if (recordRequestRef.current === token) setRecordLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      recordRequestRef.current += 1;
      setRecord(null);
      return;
    }
    void loadRecord(selectedId);
  }, [selectedId, loadRecord]);

  /** A notification can arrive while this view is already open. */
  useEffect(() => {
    if (!initialOrderId) return;
    pinnedIdRef.current = initialOrderId;
    setSelectedId(initialOrderId);
  }, [initialOrderId]);

  /**
   * Applies one transition, then re-reads both the order and the list.
   *
   * Re-reading rather than patching local state means the screen can only show
   * what the server now says -- a failed accept cannot leave a "Completed"
   * label behind.
   */
  const runAction = async (
    action: string,
    fn: () => Promise<unknown>,
    successMessage: string,
  ) => {
    setBusyAction(action);
    setFeedback(null);
    try {
      await fn();
      if (selectedId) await loadRecord(selectedId);
      await loadList();
      setFeedback({ tone: "success", message: successMessage });
    } catch (err) {
      setFeedback({
        tone: "error",
        message:
          err instanceof Error && err.message
            ? err.message
            : "That action did not go through. Try again.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const selectedSummary = useMemo(
    () => orders.find((order) => order.id === selectedId) ?? null,
    [orders, selectedId],
  );

  return (
    <section className="gig-orders" aria-labelledby="gig-orders-title">
      <header className="gig-orders-header">
        <div>
          <h1 className="gig-orders-title" id="gig-orders-title">
            Orders
          </h1>
          <p className="gig-orders-subtitle">
            Every gig order you bought or sold, with its payment and its history.
          </p>
        </div>
        <div className="gig-orders-filters" role="group" aria-label="Filter orders">
          {(["ALL", "CLIENT", "FREELANCER"] as const).map((role) => (
            <button
              key={role}
              type="button"
              className="gig-orders-filter"
              aria-pressed={roleFilter === role}
              onClick={() => {
                // A new filter is a new list: the previously selected order
                // need not belong to it.
                pinnedIdRef.current = null;
                setRoleFilter(role);
                setSelectedId(null);
              }}
            >
              {role === "ALL" ? "All" : role === "CLIENT" ? "I bought" : "I sold"}
            </button>
          ))}
        </div>
      </header>

      {listError && (
        <p className="gig-order-feedback" data-tone="error" role="alert">
          {listError}
        </p>
      )}

      <div className="gig-orders-layout">
        <div>
          {listLoading && orders.length === 0 ? (
            <p className="gig-orders-empty" role="status">
              <RefreshCw size={16} className="animate-spin" aria-hidden="true" />
              Loading your orders...
            </p>
          ) : orders.length === 0 ? (
            <p className="gig-orders-empty">
              No orders yet. When you buy a gig package it appears here with its
              receipt and its delivery trail.
            </p>
          ) : (
            <ul className="gig-orders-list">
              {orders.map((order) => {
                const status = describeStatus(order, order.viewerRole);
                return (
                  <li key={order.id}>
                    <button
                      type="button"
                      className="gig-orders-list-item"
                      aria-current={order.id === selectedId}
                      onClick={() => {
                        setSelectedId(order.id);
                        setFeedback(null);
                      }}
                    >
                      <span className="gig-orders-list-top">
                        <span className="gig-orders-list-title">
                          {order.package?.title ?? order.gig.title}
                        </span>
                        <span className="gig-orders-amount">
                          {formatBirr(
                            order.totalChargeMinor || order.package?.priceMinor || 0,
                          )}
                        </span>
                      </span>
                      <span className="gig-orders-list-meta">
                        <span
                          className="gig-order-status"
                          data-tone={status.tone}
                        >
                          {status.label}
                        </span>
                        <span>{formatDate(order.createdAt)}</span>
                      </span>
                      <span className="gig-orders-list-ref">{order.reference}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          {recordError && (
            <p className="gig-order-feedback" data-tone="error" role="alert">
              {recordError}
            </p>
          )}

          {recordLoading && !record ? (
            <p className="gig-orders-empty" role="status">
              <RefreshCw size={16} className="animate-spin" aria-hidden="true" />
              Loading the order...
            </p>
          ) : record ? (
            <OrderRecord
              record={record}
              summary={selectedSummary}
              busyAction={busyAction}
              feedback={feedback}
              onAction={runAction}
              onOpenChat={onOpenChat}
            />
          ) : (
            <p className="gig-orders-empty">
              Select an order to see its receipt and history.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

// === ONE ORDER ===========================================================

interface OrderRecordProps {
  record: GigOrderRecord;
  summary: GigOrderSummary | null;
  busyAction: string | null;
  feedback: { tone: "error" | "success"; message: string } | null;
  onAction: (
    action: string,
    fn: () => Promise<unknown>,
    successMessage: string,
  ) => Promise<void>;
  onOpenChat?: (userId: string, userName?: string) => void;
}

function OrderRecord({
  record,
  summary,
  busyAction,
  feedback,
  onAction,
  onOpenChat,
}: OrderRecordProps) {
  const status = describeStatus(record, record.viewerRole);
  const isClient = record.viewerRole === "CLIENT";
  const counterparty = isClient ? record.gig.freelancer : record.client;
  const [deliverableUrl, setDeliverableUrl] = useState("");
  const [revisionNote, setRevisionNote] = useState("");

  return (
    <article className="gig-order-record" aria-labelledby="gig-order-record-title">
      <div className="gig-order-record-head">
        <div>
          <h2 className="gig-order-record-title" id="gig-order-record-title">
            {record.package?.title ?? record.gig.title}
          </h2>
          <p className="gig-order-record-ref">
            {record.receipt.reference} - placed {formatDate(record.createdAt)}
          </p>
        </div>
        <span className="gig-order-status" data-tone={status.tone}>
          {status.label}
        </span>
      </div>

      <dl className="gig-order-record-grid">
        <div className="gig-order-record-field">
          <dt>{isClient ? "Freelancer" : "Client"}</dt>
          <dd>{counterparty?.displayName ?? "Yekis member"}</dd>
        </div>
        <div className="gig-order-record-field">
          <dt>Delivery</dt>
          <dd>
            {record.package?.deliveryDays ?? "-"}{" "}
            {record.package?.deliveryDays === 1 ? "day" : "days"}
          </dd>
        </div>
        <div className="gig-order-record-field">
          <dt>Revisions used</dt>
          <dd>
            {record.revisionsUsed} of {record.package?.revisionsIncluded ?? 0}
          </dd>
        </div>
        <div className="gig-order-record-field">
          <dt>Payment</dt>
          <dd>{record.receipt.paidFromWallet ? "Paid from wallet" : "Not paid"}</dd>
        </div>
      </dl>

      <section className="gig-order-record-receipt" aria-label="Receipt">
        <h3>Receipt</h3>
        <dl className="gig-order-dialog-totals">
          <div>
            <dt>Package price</dt>
            <dd>{formatBirr(record.receipt.grossMinor)}</dd>
          </div>
          <div>
            <dt>Client service fee</dt>
            {/* While unpaid the server sends the quote; after funding it sends
                the fee that was actually charged. */}
            <dd>
              {record.receipt.clientFeeMinor === 0
                ? "Included"
                : formatBirr(record.receipt.clientFeeMinor)}
              {record.receipt.feePending ? " (quoted)" : ""}
            </dd>
          </div>
          <div className="gig-order-dialog-total-row">
            <dt>{record.receipt.feePending ? "Total to pay" : "Total charged"}</dt>
            <dd>{formatBirr(record.receipt.totalDueMinor)}</dd>
          </div>
        </dl>
        {record.receipt.releasedAt && (
          <p className="gig-orders-subtitle">
            Released to the freelancer on {formatDate(record.receipt.releasedAt)}.
          </p>
        )}
      </section>

      {"requirementsAnswer" in record && record.requirementsAnswer ? (
        <section aria-label="Your brief">
          <h3 className="gig-order-record-receipt" style={{ borderTop: 0, paddingTop: 0 }}>
            Brief
          </h3>
          <pre
            style={{
              margin: 0,
              maxHeight: 160,
              overflow: "auto",
              padding: 12,
              borderRadius: 10,
              background: "var(--color-bg-subtle)",
              fontSize: "0.8rem",
              whiteSpace: "pre-wrap",
            }}
          >
            {typeof record.requirementsAnswer === "string"
              ? record.requirementsAnswer
              : JSON.stringify(record.requirementsAnswer, null, 2)}
          </pre>
        </section>
      ) : null}

      {record.deliverableUrl && (
        <p className="gig-orders-subtitle">
          Delivery submitted:{" "}
          <a href={record.deliverableUrl} target="_blank" rel="noreferrer noopener">
            open the delivered work
          </a>
        </p>
      )}

      <section aria-label="Order history">
        <h3 className="gig-order-record-receipt" style={{ borderTop: 0, paddingTop: 0 }}>
          History
        </h3>
        <ol className="gig-order-trail">
          {record.trail.map((entry) => (
            <li key={`${entry.eventType}-${entry.at}`}>
              <span className="gig-order-trail-dot" aria-hidden="true" />
              <span>
                <span className="gig-order-trail-label">{entry.label}</span>
                <br />
                <span className="gig-order-trail-time">
                  {new Date(entry.at).toLocaleString()}
                  {entry.amountMinor
                    ? ` - ${formatBirr(entry.amountMinor)}`
                    : ""}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {feedback && (
        <p className="gig-order-feedback" data-tone={feedback.tone} role="alert">
          {feedback.message}
        </p>
      )}

      <div className="gig-order-actions">
        {isClient && record.status === "PENDING_PAYMENT" && (
          <>
            <button
              type="button"
              className="gig-order-btn gig-order-btn--primary"
              disabled={busyAction !== null}
              onClick={() =>
                void onAction(
                  "fund",
                  () => api.fundGigOrder(record.id),
                  "Payment held in escrow. The freelancer has been notified.",
                )
              }
            >
              {busyAction === "fund" ? "Holding payment..." : "Pay from wallet"}
            </button>
            <button
              type="button"
              className="gig-order-btn gig-order-btn--danger"
              disabled={busyAction !== null}
              onClick={() =>
                void onAction(
                  "cancel",
                  () => api.cancelGigOrder(record.id),
                  "Order cancelled. Nothing was charged.",
                )
              }
            >
              {busyAction === "cancel" ? "Cancelling..." : "Cancel order"}
            </button>
          </>
        )}

        {!isClient && record.status === "ESCROW_HELD" && (
          <button
            type="button"
            className="gig-order-btn gig-order-btn--primary"
            disabled={busyAction !== null}
            onClick={() =>
              void onAction(
                "acknowledge",
                () => api.acknowledgeGigOrder(record.id),
                "Order acknowledged. The client can see that work has started.",
              )
            }
          >
            <CheckCircle2 size={15} aria-hidden="true" />
            {busyAction === "acknowledge" ? "Starting..." : "Acknowledge and start work"}
          </button>
        )}

        {!isClient &&
          (record.status === "WORK_IN_PROGRESS" ||
            (record.status === "SUBMITTED_FOR_REVIEW" &&
              record.escrowState === "WORK_IN_PROGRESS")) && (
            <div style={{ display: "grid", gap: 8, width: "100%" }}>
              <label
                htmlFor="gig-deliverable-url"
                style={{ fontSize: "0.8rem", fontWeight: 700 }}
              >
                Link to the delivered work
              </label>
              <input
                id="gig-deliverable-url"
                type="url"
                className="sh-input"
                placeholder="https://..."
                value={deliverableUrl}
                onChange={(event) => setDeliverableUrl(event.target.value)}
                style={{ width: "100%" }}
              />
              <button
                type="button"
                className="gig-order-btn gig-order-btn--primary"
                disabled={busyAction !== null || deliverableUrl.trim().length === 0}
                onClick={() =>
                  void onAction(
                    "submit",
                    () => api.submitGigDelivery(record.id, deliverableUrl.trim()),
                    "Delivery submitted. The client has the review window to accept it.",
                  )
                }
              >
                <Truck size={15} aria-hidden="true" />
                {busyAction === "submit" ? "Submitting..." : "Submit delivery"}
              </button>
            </div>
          )}

        {isClient && record.status === "SUBMITTED_FOR_REVIEW" && (
          <>
            <button
              type="button"
              className="gig-order-btn gig-order-btn--primary"
              disabled={busyAction !== null}
              onClick={() =>
                void onAction(
                  "accept",
                  () => api.acceptGigOrder(record.id),
                  "Delivery accepted. The escrow has been released to the freelancer.",
                )
              }
            >
              {busyAction === "accept" ? "Releasing..." : "Accept delivery"}
            </button>
            <div style={{ display: "grid", gap: 8, width: "100%" }}>
              <label
                htmlFor="gig-revision-note"
                style={{ fontSize: "0.8rem", fontWeight: 700 }}
              >
                Ask for a revision instead
              </label>
              <textarea
                id="gig-revision-note"
                value={revisionNote}
                onChange={(event) => setRevisionNote(event.target.value)}
                placeholder="Say exactly what needs to change."
                style={{
                  width: "100%",
                  minHeight: 72,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--color-border-strong)",
                  background: "var(--color-bg-elevated)",
                  color: "var(--color-text)",
                  font: "inherit",
                  fontSize: "0.85rem",
                }}
              />
              <button
                type="button"
                className="gig-order-btn"
                disabled={busyAction !== null || revisionNote.trim().length === 0}
                onClick={() =>
                  void onAction(
                    "revision",
                    () => api.requestGigRevision(record.id, revisionNote.trim()),
                    "Revision requested. The freelancer has been notified.",
                  )
                }
              >
                {busyAction === "revision" ? "Sending..." : "Request revision"}
              </button>
            </div>
          </>
        )}

        {isClient && record.status === "COMPLETED" && !record.review && (
          <ReviewForm
            busy={busyAction === "review"}
            onSubmit={(input) =>
              onAction(
                "review",
                () => api.reviewGigOrder(record.id, input),
                "Review submitted. Thank you.",
              )
            }
          />
        )}

        {record.deliverableUrl && (
          <a
            className="gig-order-btn"
            href={record.deliverableUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            Open delivery
          </a>
        )}

        {onOpenChat && counterparty && (
          <button
            type="button"
            className="gig-order-btn"
            onClick={() =>
              onOpenChat(counterparty.id, counterparty.displayName ?? undefined)
            }
          >
            Message {isClient ? "the freelancer" : "the client"}
          </button>
        )}

        {summary?.viewerRole === "CLIENT" && record.status === "DISPUTED" && (
          <p className="gig-order-feedback">
            <AlertTriangle size={14} aria-hidden="true" /> This order is with the
            dispute team. Follow it from Contracts.
          </p>
        )}
      </div>
    </article>
  );
}

// === REVIEW ==============================================================

const CATEGORY_KEYS = [
  ["communication", "Communication"],
  ["quality", "Quality"],
  ["deadline", "Deadline"],
  ["valueForMoney", "Value for money"],
] as const;

function StarRow({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div style={{ display: "grid", gap: 2 }}>
      <span style={{ fontSize: "0.78rem", fontWeight: 700 }}>{label}</span>
      <div className="gig-order-rating" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            className="gig-order-star"
            aria-pressed={value >= star}
            aria-label={`${star} out of 5`}
            disabled={disabled}
            onClick={() => onChange(star)}
          >
            <Star size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

function ReviewForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (input: {
    rating: number;
    categoryRatings: {
      communication: number;
      quality: number;
      deadline: number;
      valueForMoney: number;
    };
    comment?: string;
  }) => Promise<void>;
}) {
  const [rating, setRating] = useState(0);
  const [categories, setCategories] = useState({
    communication: 0,
    quality: 0,
    deadline: 0,
    valueForMoney: 0,
  });
  const [comment, setComment] = useState("");

  /**
   * Picking the overall score pre-fills each dimension with the same value.
   * The member can then change any one of them. The alternative -- defaulting
   * every dimension to 5 and hoping nobody notices -- would publish ratings the
   * reviewer never gave.
   */
  const setOverall = (value: number) => {
    setRating(value);
    setCategories({
      communication: value,
      quality: value,
      deadline: value,
      valueForMoney: value,
    });
  };

  const ready = rating > 0;

  return (
    <div className="gig-order-review">
      <h3>Review this delivery</h3>
      <p className="gig-orders-subtitle" style={{ margin: 0 }}>
        Your rating counts towards this freelancer's average as soon as you submit
        it. Gig reviews are written by the client alone; there is no counterparty
        review to wait for.
      </p>
      <StarRow label="Overall" value={rating} onChange={setOverall} disabled={busy} />
      {CATEGORY_KEYS.map(([key, label]) => (
        <StarRow
          key={key}
          label={label}
          value={categories[key]}
          onChange={(value) =>
            setCategories((current) => ({ ...current, [key]: value }))
          }
          disabled={busy}
        />
      ))}
      <label htmlFor="gig-review-comment" style={{ fontSize: "0.8rem", fontWeight: 700 }}>
        Comment (optional)
      </label>
      <textarea
        id="gig-review-comment"
        value={comment}
        maxLength={2000}
        onChange={(event) => setComment(event.target.value)}
        placeholder="What went well, and what could be better?"
      />
      <button
        type="button"
        className="gig-order-btn gig-order-btn--primary"
        disabled={!ready || busy}
        onClick={() =>
          void onSubmit({
            rating,
            categoryRatings: categories,
            ...(comment.trim() ? { comment: comment.trim() } : {}),
          })
        }
      >
        {busy ? "Submitting..." : "Submit review"}
      </button>
    </div>
  );
}

export default OrdersWorkspace;
