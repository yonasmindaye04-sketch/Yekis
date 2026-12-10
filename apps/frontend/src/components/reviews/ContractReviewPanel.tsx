// === IMPORTS ===
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Star } from "lucide-react";
import { api, type Contract, type ContractReviewSummary } from "../../api/client";
import type { WorkflowWorkspaceCopy } from "../../workflowWorkspaceCopy";

// === TYPES ===
type ReviewsCopy = WorkflowWorkspaceCopy["reviews"];

type Props = {
  contract: Contract;
  copy: ReviewsCopy;
  /** Re-fetch the contract list so the freshly written review shows up. */
  onSubmitted: () => void | Promise<void>;
};

function StaticStars({ rating }: { rating: number }) {
  return (
    <span className="contract-review-stars-static" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={14} className={n <= rating ? "is-filled" : ""} />
      ))}
    </span>
  );
}

// === MAIN COMPONENT ===
/**
 * Review panel for a contract card.
 *
 * Contract reviews are double-blind: the viewer always sees their own review,
 * and the counterparty's only after the reveal. That projection is made
 * server-side (GET /contracts), so this component never decides what is allowed
 * to be visible.
 */
export function ContractReviewPanel({ contract, copy, onSubmitted }: Props) {
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldId = useId();

  const myReview: ContractReviewSummary | null = contract.myReview ?? null;
  const theirReview: ContractReviewSummary | null = contract.counterpartyReview ?? null;
  const awaitingReveal = contract.counterpartyReviewPending === true;

  const ratingGroupName = `contract-review-rating-${contract.id}`;
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;

  // Native validation blocks onSubmit before React runs it. The `invalid`
  // event is what reveals the message in that case; it does not bubble, so the
  // listener sits on the form in the capture phase.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const onInvalid = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (target.name !== ratingGroupName) return;
      setAttempted(true);
      setError(copy.ratingRequired);
    };
    form.addEventListener("invalid", onInvalid, true);
    return () => form.removeEventListener("invalid", onInvalid, true);
  }, [copy.ratingRequired, ratingGroupName, myReview]);

  if (!contract.reviewEligible && !myReview) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rating === null) {
      setAttempted(true);
      setError(copy.ratingRequired);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await api.submitReview(contract.id, rating, comment.trim());
      setRating(null);
      setComment("");
      setAttempted(false);
      await onSubmitted();
    } catch {
      setError(copy.submitFailed);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="contract-review-panel" aria-label={copy.panelTitle}>
      <h4 className="contract-review-heading">{copy.panelTitle}</h4>

      {myReview ? (
        <div className="contract-review-summary">
          <p className="contract-review-kicker">{copy.yourReviewTitle}</p>
          <p className="contract-review-rating-line">
            <StaticStars rating={myReview.rating} />
            <span>{copy.yourRating(myReview.rating)}</span>
          </p>
          {myReview.comment ? (
            <p className="contract-review-comment">{myReview.comment}</p>
          ) : null}
        </div>
      ) : (
        <form className="contract-review-form" ref={formRef} onSubmit={handleSubmit}>
          <fieldset
            className="contract-review-fieldset"
            data-invalid={attempted && error ? "true" : "false"}
            aria-describedby={error ? errorId : undefined}
          >
            <legend className="contract-review-legend">
              {copy.ratingLegend}
              <span className="contract-review-required" aria-hidden="true">
                *
              </span>
            </legend>
            <div className="contract-review-stars">
              {[1, 2, 3, 4, 5].map((value) => (
                <label key={value} className="contract-review-star">
                  <input
                    type="radio"
                    name={ratingGroupName}
                    value={value}
                    required
                    checked={rating === value}
                    onChange={() => {
                      setRating(value);
                      setAttempted(false);
                      setError(null);
                    }}
                  />
                  <Star size={22} aria-hidden="true" />
                  <span className="sr-only">{copy.starLabel(value)}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {error ? (
            <p id={errorId} className="contract-review-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : null}

          <div className="contract-review-comment-field">
            <label className="contract-review-label" htmlFor={`${fieldId}-comment`}>
              {copy.commentLabel}
            </label>
            <textarea
              id={`${fieldId}-comment`}
              className="contract-review-textarea"
              rows={3}
              maxLength={2000}
              value={comment}
              aria-describedby={hintId}
              placeholder={copy.commentPlaceholder}
              onChange={(event) => setComment(event.target.value)}
            />
            <p id={hintId} className="contract-review-hint">
              {copy.commentHint}
            </p>
          </div>

          <div className="contract-review-actions">
            <button type="submit" className="sh-btn sh-btn-primary" disabled={submitting}>
              {submitting ? copy.submittingBtn : copy.submitBtn}
            </button>
          </div>
        </form>
      )}

      {myReview ? (
        theirReview ? (
          <div className="contract-review-summary">
            <p className="contract-review-kicker">{copy.counterpartyTitle}</p>
            <p className="contract-review-rating-line">
              <StaticStars rating={theirReview.rating} />
              <span>{copy.theirRating(theirReview.rating)}</span>
            </p>
            {theirReview.comment ? (
              <p className="contract-review-comment">{theirReview.comment}</p>
            ) : null}
          </div>
        ) : awaitingReveal ? (
          <p className="contract-review-note">{copy.counterpartyPending}</p>
        ) : (
          <p className="contract-review-note">{copy.awaitingCounterparty}</p>
        )
      ) : null}
    </section>
  );
}
