import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles, Send, X, ThumbsUp, ThumbsDown } from "lucide-react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n";
import { MINI_ME_ASSISTANT_COPY } from "./miniMeAssistantCopy";
import "./miniMeAssistant.css";

/**
 * Mini-Me, the platform-wide assistant.
 *
 * WHY A LAUNCHER RATHER THAN ANOTHER PAGE
 * A member meets a question at the moment they are looking at the thing the
 * question is about — the wallet screen when the money has not arrived, the
 * verification screen when Fayda will not go through. An assistant that has
 * to be visited is an assistant that is not there when it is needed, so the
 * assistant lives in the corner of every screen and answers in place.
 *
 * WHY A POPOVER AND NOT A MODAL
 * The member keeps working while the answer appears: the answer names a
 * screen, and the screen is one click away. A modal would make the page
 * inert and hide the thing they were doing. `<dialog popover>` gives the
 * panel the top layer, an accessible name and Escape-to-close without
 * rebuilding a focus trap by hand.
 *
 * WHAT IT MAY DO
 * It explains the platform and drafts text. It cannot move money, approve a
 * verification or rule on a dispute, and the copy on the panel says so.
 */

export type MiniMeAudience = "client" | "freelancer" | "staff" | "guest";

export interface MiniMeAssistantProps {
  /** The screen the member is on, so the answer can name it. */
  currentView?: string;
  /** Which set of starter questions to offer. */
  audience?: MiniMeAudience;
  /** Called when the member picks a next screen from an answer. */
  onNavigate?: (view: string) => void;
  /**
   * Overrides where each assistant action leads. The member workspace and the
   * operations console have different screens for the same thing — "escrow"
   * is a workspace view and a console page — so each host supplies its own.
   */
  actionViews?: Record<string, string>;
}

/** The screen each assistant action leads to. */
const ACTION_VIEWS: Record<string, string> = {
  OPEN_ESCROW: "escrow",
  OPEN_WALLET: "wallet",
  OPEN_VERIFICATION: "verification",
  OPEN_DISPUTES: "cases",
  OPEN_CONTRACTS: "contracts",
  OPEN_GIGS: "gigs",
  OPEN_JOBS: "jobs",
  OPEN_PROFILE: "profile",
  OPEN_SUPPORT: "chat",
  OPEN_SETTINGS: "settings",
  OPEN_NOTIFICATIONS: "overview",
};

type Answer = Awaited<ReturnType<typeof api.askAssistant>>;

export function MiniMeAssistant({
  currentView,
  audience = "client",
  onNavigate,
  actionViews,
}: MiniMeAssistantProps) {
  const { language } = useI18n();
  const copy = MINI_ME_ASSISTANT_COPY[language] ?? MINI_ME_ASSISTANT_COPY.en;

  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  /**
   * The question the visible answer was written for. The input is cleared
   * once the answer arrives, so the feedback row has to keep its own copy of
   * what was asked — a feedback row without the question cannot be turned
   * into the next eval case.
   */
  const [lastQuestion, setLastQuestion] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedbackState, setFeedbackState] = useState<"yes" | "no" | null>(null);

  const panelRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions = useMemo(
    () => copy.suggestions[audience] ?? copy.suggestions.client,
    [copy.suggestions, audience],
  );

  /**
   * Prepare the panel as a popover.
   *
   * The attributes are set imperatively rather than through JSX: React
   * renders `popover` as an over-loaded boolean, and `popover="true"` is an
   * invalid popover value — the browser then refuses to show the element at
   * all. `closedby="any"` adds click-outside dismissal on top of Escape.
   *
   * The visible state is React's `open` attribute, which is exactly what a
   * popover reflects: React sets it, the browser mirrors it into the top
   * layer, and the browser's own `close` event is what tells React the
   * member dismissed the panel with Escape or a click outside. There is no
   * imperative show/hide to keep in step with the state.
   */
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (panel.getAttribute("popover") !== "auto") {
      panel.setAttribute("popover", "auto");
    }
    if (!panel.hasAttribute("closedby")) {
      panel.setAttribute("closedby", "any");
    }
  }, []);

  /** Move the caret to the question box when the panel opens. */
  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  /**
   * Light dismiss for browsers without `closedby` support.
   *
   * The press AND the release have to land outside the panel, so a text
   * selection that ends on the backdrop does not close the answer the member
   * was reading.
   */
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const outside = (event: PointerEvent) => {
      const rect = panel.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) setOpen(false);
      pressedOutside = false;
    };

    panel.addEventListener("pointerdown", onPointerDown);
    panel.addEventListener("pointerup", onPointerUp);
    return () => {
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const ask = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (trimmed.length < 3) return;
      setLoading(true);
      setError(null);
      setFeedbackState(null);
      try {
        const response = await api.askAssistant(trimmed, currentView);
        setAnswer(response);
        setLastQuestion(trimmed);
        setQuestion("");
      } catch {
        setError(copy.errorMessage);
      } finally {
        setLoading(false);
      }
    },
    [copy.errorMessage, currentView],
  );

  const sendFeedback = useCallback(
    async (helpful: boolean) => {
      if (!answer) return;
      setFeedbackState(helpful ? "yes" : "no");
      try {
        await api.sendAssistantFeedback({
          kind: "answer",
          helpful,
          prompt: lastQuestion || undefined,
          answerExcerpt: answer.answer.slice(0, 600),
          sources: answer.sources,
        });
      } catch {
        // A lost feedback row must never interrupt the member.
      }
    },
    [answer, lastQuestion],
  );

  const confidenceLabel =
    answer?.confidence === "HIGH"
      ? copy.confidenceHigh
      : answer?.confidence === "MEDIUM"
        ? copy.confidenceMedium
        : copy.confidenceLow;

  return (
    <>
      <button
        type="button"
        className="mini-me-launcher"
        aria-expanded={open}
        aria-controls="mini-me-panel"
        onClick={() => setOpen((value) => !value)}
      >
        <Sparkles size={16} aria-hidden="true" />
        <span>{copy.launcherLabel}</span>
      </button>

      <dialog
        id="mini-me-panel"
        ref={panelRef}
        className="mini-me-panel"
        open={open}
        aria-labelledby="mini-me-panel-title"
        onClose={() => setOpen(false)}
      >
        <header className="mini-me-panel-header">
          <div>
            <h2 id="mini-me-panel-title" className="mini-me-panel-title">
              {copy.panelTitle}
            </h2>
            <p className="mini-me-panel-subtitle">{copy.panelSubtitle}</p>
          </div>
          <button
            type="button"
            className="mini-me-panel-close"
            onClick={() => setOpen(false)}
            aria-label={copy.closeBtn}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="mini-me-panel-body" aria-busy={loading}>
          {loading && (
            <p className="mini-me-status" role="status">
              {copy.thinking}
            </p>
          )}

          {error && (
            <p className="mini-me-status mini-me-status-error" role="alert">
              {error}
            </p>
          )}

          {answer && !loading && (
            <article className="mini-me-answer">
              <div className="mini-me-answer-text">
                {answer.answer.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>

              <p className="mini-me-meta">
                <span
                  className={`mini-me-confidence mini-me-confidence-${answer.confidence.toLowerCase()}`}
                >
                  {confidenceLabel}
                </span>
                <span className="mini-me-meta-source">
                  {answer.answeredBy === "ai" ? copy.aiMode : copy.knowledgeMode}
                </span>
              </p>

              {!answer.grounded && answer.unsupportedClaims.length > 0 && (
                <p className="mini-me-status mini-me-status-warning">
                  {copy.unverifiedClaims}
                </p>
              )}

              {answer.steps.length > 0 && (
                <section className="mini-me-section">
                  <h3 className="mini-me-section-title">{copy.nextSteps}</h3>
                  <ol className="mini-me-steps">
                    {answer.steps.map((step, index) => (
                      <li key={index}>{step}</li>
                    ))}
                  </ol>
                </section>
              )}

              {answer.answeredBy === "ai" && answer.relatedQuestions.length > 0 && (
                <section className="mini-me-section">
                  <h3 className="mini-me-section-title">{copy.relatedQuestions}</h3>
                  <div className="mini-me-related">
                    {answer.relatedQuestions.map((question) => (
                      <button
                        key={question}
                        type="button"
                        className="mini-me-related-chip"
                        onClick={() => {
                          setQuestion(question);
                          void ask(question);
                        }}
                      >
                        {question}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {answer.citations.length > 0 && (
                <section className="mini-me-section">
                  <h3 className="mini-me-section-title">{copy.groundedIn}</h3>
                  <ul className="mini-me-citations">
                    {answer.citations.map((citation) => (
                      <li key={citation.id}>
                        {copy.sourceTitles?.[citation.id] ?? citation.title}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {answer.actionTypes.length > 0 && onNavigate && (
                <section className="mini-me-section">
                  <div className="mini-me-actions">
                    {answer.actionTypes.map((action) => (
                      <button
                        key={action}
                        type="button"
                        className="mini-me-action"
                        onClick={() => {
                          const target =
                            actionViews?.[action] ?? ACTION_VIEWS[action];
                          if (target) onNavigate(target);
                          setOpen(false);
                        }}
                      >
                        {copy.openActions[action] ?? action}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              <section className="mini-me-section mini-me-feedback">
                <h3 className="mini-me-section-title">{copy.didThisHelp}</h3>
                {feedbackState ? (
                  <p className="mini-me-status">{copy.feedbackThanks}</p>
                ) : (
                  <div className="mini-me-feedback-buttons">
                    <button
                      type="button"
                      className="mini-me-feedback-btn"
                      onClick={() => void sendFeedback(true)}
                    >
                      <ThumbsUp size={14} aria-hidden="true" />
                      <span>{copy.helpfulBtn}</span>
                    </button>
                    <button
                      type="button"
                      className="mini-me-feedback-btn"
                      onClick={() => void sendFeedback(false)}
                    >
                      <ThumbsDown size={14} aria-hidden="true" />
                      <span>{copy.notHelpfulBtn}</span>
                    </button>
                  </div>
                )}
              </section>
            </article>
          )}

          {!answer && !loading && !error && (
            <div className="mini-me-suggestions">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="mini-me-suggestion"
                  onClick={() => void ask(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </div>

        <form
          className="mini-me-form"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(question);
          }}
        >
          <label className="mini-me-visually-hidden" htmlFor="mini-me-question">
            {copy.inputLabel}
          </label>
          <input
            id="mini-me-question"
            ref={inputRef}
            className="mini-me-input"
            type="text"
            value={question}
            placeholder={copy.inputPlaceholder}
            maxLength={600}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button
            type="submit"
            className="mini-me-send"
            disabled={loading || question.trim().length < 3}
            aria-label={copy.sendBtn}
          >
            <Send size={16} aria-hidden="true" />
          </button>
        </form>

        <p className="mini-me-disclaimer">{copy.disclaimer}</p>
      </dialog>
    </>
  );
}

export default MiniMeAssistant;
