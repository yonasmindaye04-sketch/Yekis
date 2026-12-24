import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ChevronRight,
  Clock,
  CreditCard,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from "lucide-react";
import {
  api,
  type AgentTurnResponse,
  type AssistantAnswerResponse,
  type ConfirmedTicket,
  type TicketCategory,
  type TicketPreviewData,
} from "../../api/client";
import { useI18n } from "../../i18n";
import { YEKIS_BOT_ASSISTANT_COPY } from "./yekisBotCopy";
import "./yekisBotAssistant.css";

/**
 * YekisBot, the platform-wide assistant.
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

export type YekisBotAudience = "client" | "freelancer" | "staff" | "guest";

export interface YekisBotAssistantProps {
  /** The screen the member is on, so the answer can name it. */
  currentView?: string;
  /** Which set of starter questions to offer. */
  audience?: YekisBotAudience;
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

/** Per-tab short-lived agent session id; the server scopes it by user id. */
const BOT_SESSION_STORAGE_KEY = "yekis-bot-session-id";

/** One icon per starter-question slot; the copy holds four per audience. */
const SUGGESTION_ICONS = [Clock, CreditCard, Zap, ShieldCheck] as const;

type Answer = AgentTurnResponse;

/** Keep the old policy endpoint usable as a fallback for an older agent API. */
function legacyToAgent(legacy: AssistantAnswerResponse): AgentTurnResponse {
  return {
    status: "answered",
    answer: legacy.answer,
    steps: legacy.steps,
    relatedQuestions: legacy.relatedQuestions,
    confidence: legacy.confidence,
    grounded: legacy.grounded,
    answeredBy: legacy.answeredBy,
    intent: legacy.intent,
    evidence: legacy.citations.map((citation, index) => ({
      ref: `E${index + 1}`,
      type: "policy" as const,
      key: `policy:${citation.id}`,
      title: citation.title,
      facts: { articleId: citation.id, title: citation.title },
      articleId: citation.id,
      ...(citation.sourceType ? { sourceType: citation.sourceType } : {}),
      ...(citation.sourceRef ? { sourceRef: citation.sourceRef } : {}),
      ...(citation.version ? { version: citation.version } : {}),
      ...(citation.updatedAt ? { updatedAt: citation.updatedAt } : {}),
    })),
    sources: legacy.sources,
    toolsUsed: [],
    actionTypes: legacy.actionTypes,
    limitations: legacy.actionRequest
      ? [
          "The assistant can explain the platform but cannot move money, approve verification or rule on a dispute.",
        ]
      : [],
    unsupportedClaims: legacy.unsupportedClaims,
  };
}

/** The Yekis mark, drawn in the current theme's status and brand colours. */
function YekisBotMark() {
  return (
    <span className="yekis-bot-logo" aria-hidden="true">
      <svg viewBox="0 0 1024 1024" focusable="false">
        <g className="yekis-bot-logo-main">
          <circle cx="737.39" cy="216.75" r="61.3" />
          <path d="M201.72 194.61H314.11A14.55 14.55 0 0 1 326.05 200.85L469.22 406.5A14.03 14.03 0 0 1 468.81 423.1L412.98 495.38A16.1 16.1 0 0 1 387 494.71L191.95 213.26A11.88 11.88 0 0 1 201.72 194.61Z" />
          <path d="M673.38 324.54A13.95 13.95 0 0 1 687.33 310.59H781.18A13.95 13.95 0 0 1 795.13 324.54V622.17A203.5 212.27 0 0 1 388.14 622.17V611.18A13.85 13.85 0 0 1 401.99 597.33H494.94A13.85 13.85 0 0 1 508.79 611.18V617.64A82.29 86.73 0 0 0 673.38 617.64Z" />
        </g>
        <path
          className="yekis-bot-logo-accent"
          d="M393.18 544.2L546.85 344.24A81.17 81.17 0 0 1 611.2 312.53L642.28 312.52A9.51 9.51 0 0 1 651.79 322.03L651.8 410.67A9.97 9.97 0 0 1 641.83 420.64H637.46A32.48 32.48 0 0 0 611.98 432.98L512.14 559.36A15.5 15.5 0 0 1 499.97 565.25L403.54 565.23A13.07 13.07 0 0 1 393.18 544.2Z"
        />
      </svg>
    </span>
  );
}

export function YekisBotAssistant({
  currentView,
  audience = "client",
  onNavigate,
  actionViews,
}: YekisBotAssistantProps) {
  const { language } = useI18n();
  const copy = YEKIS_BOT_ASSISTANT_COPY[language] ?? YEKIS_BOT_ASSISTANT_COPY.en;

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
  const [sessionId, setSessionId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return window.sessionStorage.getItem(BOT_SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [ticketDraft, setTicketDraft] = useState<TicketPreviewData | null>(null);
  const [ticketState, setTicketState] = useState<
    "editing" | "submitting" | "created" | "cancelled" | "error"
  >("editing");
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [ticketResult, setTicketResult] = useState<ConfirmedTicket | null>(null);

  const panelRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  const suggestions = useMemo(
    () => copy.suggestions[audience] ?? copy.suggestions.client,
    [copy.suggestions, audience],
  );

  /**
   * Prepare the panel as a popover.
   *
   * The attributes are set imperatively rather than through JSX: React
   * renders `popover` as an over-loaded boolean in some versions, and
   * `popover="true"` is an invalid popover value — the browser then refuses
   * to show the element at all. `closedby="any"` adds click-outside dismissal
   * on top of Escape.
   *
   * Native toggle events are the source of truth for light dismiss (Escape,
   * outside click, or the launcher `popovertarget`), so React state follows
   * the browser instead of trying to keep the `open` attribute in step. The
   * imperative show/hide effect below promotes the panel into the top layer.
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

    const onToggle = (event: Event) => {
      const state = (event as Event & { newState?: string }).newState;
      if (state === "open") setOpen(true);
      else if (state === "closed") setOpen(false);
    };
    panel.addEventListener("toggle", onToggle);
    return () => panel.removeEventListener("toggle", onToggle);
  }, []);

  /**
   * Keep the native popover state in step with React. `showPopover()` is what
   * actually promotes the dialog into the top layer and enables light dismiss;
   * browsers without the Popover API fall back to the dialog `open` attribute.
   */
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const supportsPopover = typeof panel.showPopover === "function";
    const usePopover = supportsPopover && panel.hasAttribute("popover");

    if (open) {
      if (usePopover) {
        try {
          if (!panel.matches(":popover-open")) panel.showPopover();
        } catch {
          panel.setAttribute("open", "");
        }
      } else {
        panel.setAttribute("open", "");
      }
      return;
    }

    if (usePopover) {
      try {
        if (panel.matches(":popover-open")) panel.hidePopover();
      } catch {
        // The dialog's open attribute is still cleared below.
      }
    }
    panel.removeAttribute("open");
  }, [open]);

  /** Move the caret to the question box when the panel opens. */
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  /**
   * The Messages screen already carries the in-thread YekisBot co-pilot dock.
   * On a phone the floating launcher sat on top of the composer's send button,
   * so the global launcher stands down there and closes any open panel.
   */
  useEffect(() => {
    if (currentView === "chat") setOpen(false);
  }, [currentView]);

  /**
   * Light dismiss and Escape fallback.
   *
   * Auto popovers dismiss natively in browsers that support them. Browsers
   * without `closedby` (and without the Popover API) still need the outside
   * press-and-release check, using pointer coordinates rather than
   * `event.target` — the panel can be the target for its own padding and gaps.
   * A press that lands on the launcher is ignored so its native toggle closes
   * the panel instead of closing and reopening it in the same click.
   */
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const supportsPopover = typeof panel.showPopover === "function";
    const supportsClosedBy =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype;
    if (supportsPopover && supportsClosedBy) return;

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
      const target = event.target as Node | null;
      if (launcherRef.current?.contains(target)) {
        pressedOutside = false;
        return;
      }
      pressedOutside = outside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) {
        setOpen(false);
      }
      pressedOutside = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!supportsPopover && event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const closePanel = useCallback(() => {
    setOpen(false);
    launcherRef.current?.focus({ preventScroll: true });
  }, []);

  const ask = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (trimmed.length < 3) return;
      setLoading(true);
      setError(null);
      setFeedbackState(null);
      try {
        let response: AgentTurnResponse;
        try {
          response = await api.turnAgent(trimmed, currentView, sessionId ?? undefined);
        } catch (agentError) {
          const status = (agentError as { status?: number }).status;
          const code = (agentError as { code?: string }).code;
          if (status === 429 || code === "AI_BUDGET_EXCEEDED") {
            throw agentError;
          }
          // An older backend without /api/v1/agent/turn (or a transient agent
          // failure) still gets the member the grounded policy answer.
          try {
            response = legacyToAgent(
              await api.askAssistant(trimmed, currentView),
            );
          } catch {
            throw agentError;
          }
        }
        setAnswer(response);
        if (response.sessionId) {
          setSessionId(response.sessionId);
          try {
            window.sessionStorage.setItem(
              BOT_SESSION_STORAGE_KEY,
              response.sessionId,
            );
          } catch {
            // Storage can be unavailable in private contexts; the in-memory
            // sessionId still carries follow-up turns for this panel.
          }
        }
        setTicketDraft(response.ticket?.preview ?? null);
        setTicketResult(null);
        setTicketError(null);
        setTicketState(response.ticket ? "editing" : "editing");
        setLastQuestion(trimmed);
        setQuestion("");
      } catch (err) {
        const status = (err as { status?: number }).status;
        setError(
          status === 429 && err instanceof Error ? err.message : copy.errorMessage,
        );
      } finally {
        setLoading(false);
      }
    },
    [copy.errorMessage, currentView, sessionId],
  );

  const newChat = useCallback(() => {
    const previous = sessionId;
    setAnswer(null);
    setError(null);
    setFeedbackState(null);
    setLastQuestion("");
    setQuestion("");
    setSessionId(null);
    setTicketDraft(null);
    setTicketResult(null);
    setTicketError(null);
    setTicketState("editing");
    try {
      window.sessionStorage.removeItem(BOT_SESSION_STORAGE_KEY);
    } catch {
      // Nothing else to clear when storage is unavailable.
    }
    if (previous) {
      void api.resetAgentSession(previous).catch(() => {
        // The session expires by itself; a failed clear must not block a new chat.
      });
    }
    inputRef.current?.focus({ preventScroll: true });
  }, [sessionId]);

  const confirmTicketDraft = useCallback(async () => {
    if (!ticketDraft) return;
    setTicketState("submitting");
    setTicketError(null);
    try {
      // Always refresh the confirmation from the current editable fields so
      // edits made after the initial preview are bound to a new preview hash.
      const issued = await api.previewAgentTicket({
        subject: ticketDraft.subject.trim(),
        body: ticketDraft.body.trim(),
        category: ticketDraft.category,
        ...(sessionId ? { sessionId } : {}),
      });
      const result = await api.confirmAgentTicket({
        confirmationId: issued.confirmationId,
        subject: issued.preview.subject.trim(),
        body: issued.preview.body.trim(),
        category: issued.preview.category,
      });
      setTicketResult(result);
      setTicketState("created");
    } catch (err) {
      setTicketState("error");
      setTicketError(err instanceof Error ? err.message : copy.errorMessage);
    }
  }, [copy.errorMessage, sessionId, ticketDraft]);

  const cancelTicketDraft = useCallback(() => {
    setTicketState("cancelled");
    setTicketDraft(null);
    setTicketError(null);
  }, []);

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

  if (currentView === "chat") return null;

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        className="yekis-bot-launcher"
        aria-expanded={open}
        aria-controls="yekis-bot-panel"
        popoverTarget="yekis-bot-panel"
        onClick={() => {
          const panel = panelRef.current;
          const nativePopover =
            panel !== null &&
            typeof panel.showPopover === "function" &&
            panel.hasAttribute("popover");
          // Native `popoverTarget` toggles the panel and emits a toggle event;
          // only older browsers need React to flip the state here.
          if (!nativePopover) {
            setOpen((value) => !value);
          }
        }}
      >
        <Sparkles size={18} aria-hidden="true" />
        <span>{copy.launcherLabel}</span>
      </button>

      <dialog
        id="yekis-bot-panel"
        ref={panelRef}
        className={`yekis-bot-panel${open ? " is-open" : ""}`}
        aria-labelledby="yekis-bot-panel-title"
        onClose={() => setOpen(false)}
      >
        <span className="yekis-bot-glow yekis-bot-glow-1" aria-hidden="true" />
        <span className="yekis-bot-glow yekis-bot-glow-2" aria-hidden="true" />
        <span className="yekis-bot-glow yekis-bot-glow-3" aria-hidden="true" />

        <header className="yekis-bot-panel-header">
          <YekisBotMark />
          <div className="yekis-bot-panel-heading">
            <h2 id="yekis-bot-panel-title" className="yekis-bot-panel-title">
              {copy.panelTitle}
            </h2>
            <p className="yekis-bot-panel-subtitle">{copy.panelSubtitle}</p>
          </div>
          <button
            type="button"
            className="yekis-bot-new-chat"
            onClick={newChat}
          >
            {copy.newChat}
          </button>
          <button
            type="button"
            className="yekis-bot-panel-close"
            onClick={closePanel}
            aria-label={copy.closeBtn}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="yekis-bot-panel-body" aria-busy={loading}>
          {loading && (
            <p className="yekis-bot-status" role="status">
              {copy.thinking}
            </p>
          )}

          {error && (
            <p className="yekis-bot-status yekis-bot-status-error" role="alert">
              {error}
            </p>
          )}

          {answer && !loading && (
            <article className="yekis-bot-answer">
              <div className="yekis-bot-answer-text">
                {answer.answer.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>

              <p className="yekis-bot-meta">
                <span
                  className={`yekis-bot-confidence yekis-bot-confidence-${answer.confidence.toLowerCase()}`}
                >
                  {confidenceLabel}
                </span>
                <span className="yekis-bot-meta-source">
                  {answer.answeredBy === "ai"
                    ? copy.aiMode
                    : answer.answeredBy === "knowledge"
                      ? copy.knowledgeMode
                      : copy.recordsMode}
                </span>
              </p>

              {!answer.grounded && (answer.unsupportedClaims?.length ?? 0) > 0 && (
                <p className="yekis-bot-status yekis-bot-status-warning">
                  {copy.unverifiedClaims}
                </p>
              )}

              {answer.steps.length > 0 && (
                <section className="yekis-bot-section">
                  <h3 className="yekis-bot-section-title">{copy.nextSteps}</h3>
                  <ol className="yekis-bot-steps">
                    {answer.steps.map((step, index) => (
                      <li key={index}>{step}</li>
                    ))}
                  </ol>
                </section>
              )}

              {(answer.answeredBy === "ai" ||
                answer.answeredBy === "deterministic") &&
                answer.relatedQuestions.length > 0 && (
                <section className="yekis-bot-section">
                  <h3 className="yekis-bot-section-title">{copy.relatedQuestions}</h3>
                  <div className="yekis-bot-related">
                    {answer.relatedQuestions.map((related) => (
                      <button
                        key={related}
                        type="button"
                        className="yekis-bot-related-chip"
                        onClick={() => {
                          setQuestion(related);
                          void ask(related);
                        }}
                      >
                        {related}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {answer.evidence.length > 0 && (
                <section className="yekis-bot-section">
                  <h3 className="yekis-bot-section-title">{copy.groundedIn}</h3>
                  <ul className="yekis-bot-citations">
                    {answer.evidence.map((item) => (
                      <li key={item.ref}>
                        {item.type === "policy"
                          ? (copy.sourceTitles?.[item.articleId ?? ""] ?? item.title)
                          : item.title}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {answer.limitations.length > 0 && (
                <section className="yekis-bot-section">
                  <p className="yekis-bot-status yekis-bot-status-warning">
                    {answer.limitations.join(" ")}
                  </p>
                </section>
              )}

              {ticketDraft && ticketState !== "cancelled" && (
                <section className="yekis-bot-section">
                  {ticketState === "created" && ticketResult ? (
                    <p className="yekis-bot-status" role="status">
                      {copy.ticketCreatedMessage}
                    </p>
                  ) : (
                    <>
                      <h3 className="yekis-bot-section-title">
                        {copy.ticketReviewTitle}
                      </h3>
                      <p className="yekis-bot-status">{copy.ticketPreparedHint}</p>
                      <label className="yekis-bot-status" htmlFor="yekis-ticket-subject">
                        {copy.ticketSubjectLabel}
                      </label>
                      <input
                        id="yekis-ticket-subject"
                        className="yekis-bot-input"
                        style={{
                          border:
                            "1px solid color-mix(in srgb, var(--yekis-bot-muted) 30%, var(--yekis-bot-bg))",
                          borderRadius: "10px",
                          padding: "8px 10px",
                          background: "var(--yekis-bot-bg)",
                          marginBottom: "8px",
                        }}
                        value={ticketDraft.subject}
                        maxLength={160}
                        disabled={ticketState === "submitting"}
                        onChange={(event) =>
                          setTicketDraft((draft) =>
                            draft ? { ...draft, subject: event.target.value } : draft,
                          )
                        }
                      />
                      <label className="yekis-bot-status" htmlFor="yekis-ticket-details">
                        {copy.ticketDetailsLabel}
                      </label>
                      <textarea
                        id="yekis-ticket-details"
                        className="yekis-bot-input"
                        style={{
                          border:
                            "1px solid color-mix(in srgb, var(--yekis-bot-muted) 30%, var(--yekis-bot-bg))",
                          borderRadius: "10px",
                          padding: "8px 10px",
                          background: "var(--yekis-bot-bg)",
                          minHeight: "84px",
                          resize: "vertical",
                          marginBottom: "8px",
                        }}
                        value={ticketDraft.body}
                        maxLength={4000}
                        disabled={ticketState === "submitting"}
                        onChange={(event) =>
                          setTicketDraft((draft) =>
                            draft ? { ...draft, body: event.target.value } : draft,
                          )
                        }
                      />
                      <label className="yekis-bot-status" htmlFor="yekis-ticket-category">
                        {copy.ticketCategoryLabel}
                      </label>
                      <select
                        id="yekis-ticket-category"
                        className="yekis-bot-input"
                        style={{
                          border:
                            "1px solid color-mix(in srgb, var(--yekis-bot-muted) 30%, var(--yekis-bot-bg))",
                          borderRadius: "10px",
                          padding: "8px 10px",
                          background: "var(--yekis-bot-bg)",
                          marginBottom: "8px",
                        }}
                        value={ticketDraft.category}
                        disabled={ticketState === "submitting"}
                        onChange={(event) =>
                          setTicketDraft((draft) =>
                            draft
                              ? {
                                  ...draft,
                                  category: event.target.value as TicketCategory,
                                }
                              : draft,
                          )
                        }
                      >
                        {(
                          [
                            "GENERAL",
                            "PAYMENT",
                            "CONTRACT",
                            "KYC",
                            "ACCOUNT",
                            "DISPUTE",
                            "OTHER",
                          ] as TicketCategory[]
                        ).map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                      {ticketError && (
                        <p className="yekis-bot-status yekis-bot-status-error" role="alert">
                          {ticketError}
                        </p>
                      )}
                      <div className="yekis-bot-feedback-buttons">
                        <button
                          type="button"
                          className="yekis-bot-feedback-btn yekis-bot-feedback-btn-confirm"
                          disabled={ticketState === "submitting"}
                          onClick={() => void confirmTicketDraft()}
                        >
                          {copy.ticketConfirmBtn}
                        </button>
                        <button
                          type="button"
                          className="yekis-bot-feedback-btn"
                          disabled={ticketState === "submitting"}
                          onClick={cancelTicketDraft}
                        >
                          {copy.ticketCancelBtn}
                        </button>
                      </div>
                    </>
                  )}
                </section>
              )}

              {answer.actionTypes.length > 0 && onNavigate && (
                <section className="yekis-bot-section">
                  <div className="yekis-bot-actions">
                    {answer.actionTypes.map((action) => (
                      <button
                        key={action}
                        type="button"
                        className="yekis-bot-action"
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

              <section className="yekis-bot-section yekis-bot-feedback">
                <h3 className="yekis-bot-section-title">{copy.didThisHelp}</h3>
                {feedbackState ? (
                  <p className="yekis-bot-status">{copy.feedbackThanks}</p>
                ) : (
                  <div className="yekis-bot-feedback-buttons">
                    <button
                      type="button"
                      className="yekis-bot-feedback-btn yekis-bot-feedback-btn-yes"
                      onClick={() => void sendFeedback(true)}
                    >
                      <ThumbsUp size={14} aria-hidden="true" />
                      <span>{copy.helpfulBtn}</span>
                    </button>
                    <button
                      type="button"
                      className="yekis-bot-feedback-btn yekis-bot-feedback-btn-no"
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
            <>
              <h3 className="yekis-bot-hero-title yekis-bot-rise">
                {copy.heroTitle}
              </h3>
              <div className="yekis-bot-suggestions">
                {suggestions.map((suggestion, index) => {
                  const SuggestionIcon =
                    SUGGESTION_ICONS[index % SUGGESTION_ICONS.length];
                  return (
                    <button
                      key={suggestion}
                      type="button"
                      className={`yekis-bot-suggestion yekis-bot-rise yekis-bot-suggestion-tone-${index % SUGGESTION_ICONS.length}`}
                      style={
                        {
                          "--yekis-bot-delay": `${0.15 + index * 0.07}s`,
                        } as CSSProperties
                      }
                      onClick={() => void ask(suggestion)}
                    >
                      <span
                        className={`yekis-bot-suggestion-icon yekis-bot-suggestion-icon-${index % SUGGESTION_ICONS.length}`}
                        aria-hidden="true"
                      >
                        <SuggestionIcon size={14} aria-hidden="true" />
                      </span>
                      <span className="yekis-bot-suggestion-label">
                        {suggestion}
                      </span>
                      <ChevronRight
                        className="yekis-bot-suggestion-chevron"
                        size={14}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <footer className="yekis-bot-footer">
          <form
            className="yekis-bot-form"
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <label className="yekis-bot-visually-hidden" htmlFor="yekis-bot-question">
              {copy.inputLabel}
            </label>
            <input
              id="yekis-bot-question"
              ref={inputRef}
              className="yekis-bot-input"
              type="text"
              value={question}
              placeholder={copy.inputPlaceholder}
              maxLength={600}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button
              type="submit"
              className="yekis-bot-send"
              disabled={loading || question.trim().length < 3}
              aria-label={copy.sendBtn}
            >
              <Send size={16} aria-hidden="true" />
            </button>
          </form>
          <p className="yekis-bot-disclaimer">{copy.disclaimer}</p>
        </footer>
      </dialog>
    </>
  );
}

export default YekisBotAssistant;
