import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { useGuide } from "./GuideContext";
import { MODULE_TOURS } from "./guideConfig";
import {
  computeOverlayPosition,
  findTourTargetElement,
  type PositionedBox,
  type RectLike,
} from "./guideStorage";

const SPOTLIGHT_PAD = 6;

export function ProductTourOverlay() {
  const {
    activeTour,
    activeModule,
    nextStep,
    prevStep,
    skipTour,
    finishTour,
  } = useGuide();

  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descId = useId();

  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [tooltipPos, setTooltipPos] = useState<PositionedBox>({
    top: 24,
    left: 24,
    placement: "center",
    maxWidth: 304,
  });

  const currentStep = activeTour ? activeTour.steps[activeTour.stepIndex] : null;
  const totalSteps = activeTour ? activeTour.steps.length : 0;
  const isLastStep = Boolean(
    activeTour && activeTour.stepIndex >= totalSteps - 1,
  );
  const moduleConfig = activeTour
    ? MODULE_TOURS[activeTour.moduleId] ?? MODULE_TOURS.overview
    : null;

  const measureAndPosition = useCallback(() => {
    if (!activeTour || !currentStep || typeof window === "undefined") return;

    const targetEl = findTourTargetElement(currentStep.target);
    let nextAnchor: RectLike | null = null;
    if (targetEl) {
      const r = targetEl.getBoundingClientRect();
      nextAnchor = {
        top: r.top,
        left: r.left,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    }

    setTargetRect(nextAnchor);

    const ttEl = tooltipRef.current;
    const overlayW = ttEl?.offsetWidth && ttEl.offsetWidth > 0 ? ttEl.offsetWidth : 296;
    const overlayH = ttEl?.offsetHeight && ttEl.offsetHeight > 0 ? ttEl.offsetHeight : 168;
    const nextPos = computeOverlayPosition({
      anchorRect: nextAnchor,
      overlaySize: {
        width: overlayW,
        height: overlayH,
      },
      viewport: {
        // The client width is the area the member can actually see;
        // `window.innerWidth` also counts the scrollbar gutter, which let the
        // tooltip hang past the right edge of a phone screen.
        width: document.documentElement.clientWidth || window.innerWidth,
        height: window.innerHeight,
      },
      preferredPlacement: currentStep.placement ?? "auto",
      offset: 16,
      padding: 12,
      isMobileSheetFallback: nextAnchor
        ? nextAnchor.height > window.innerHeight * 0.58
        : false,
    });
    setTooltipPos(nextPos);
  }, [activeTour, currentStep]);

  // Resolve target (with brief retry for module/tab transitions), scroll into view,
  // and skip missing optional targets gracefully.
  useEffect(() => {
    if (!activeTour || !currentStep) return;

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let skipTimer: number | undefined;
    let retryTimer: number | undefined;

    const attachToElement = (el: HTMLElement) => {
      try {
        el.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
      } catch {
        // Ignore in non-browser JSDOM environments
      }
      measureAndPosition();
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => measureAndPosition());
        resizeObserver.observe(el);
      }
    };

    const tryLocate = (attempt: number) => {
      if (cancelled) return;
      const el = findTourTargetElement(currentStep.target);
      if (el) {
        attachToElement(el);
        return;
      }

      if (attempt < 3) {
        retryTimer = window.setTimeout(() => tryLocate(attempt + 1), 80);
        return;
      }

      if (currentStep.optional && totalSteps > 1 && activeTour.stepIndex < totalSteps - 1) {
        skipTimer = window.setTimeout(() => {
          if (!cancelled) nextStep();
        }, 0);
        return;
      }

      // Non-optional or final step without mounted target -> show centered card
      measureAndPosition();
    };

    tryLocate(0);

    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(() => {
        const el = findTourTargetElement(currentStep.target);
        if (el) {
          measureAndPosition();
        }
      });
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    const onViewportChange = () => measureAndPosition();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      cancelled = true;
      if (skipTimer !== undefined) window.clearTimeout(skipTimer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [
    activeTour,
    activeModule,
    currentStep,
    totalSteps,
    measureAndPosition,
    nextStep,
  ]);

  // Re-measure after tooltip renders
  useLayoutEffect(() => {
    if (!activeTour || !currentStep) return;
    measureAndPosition();
  }, [activeTour?.stepIndex, activeTour?.moduleId, measureAndPosition, activeTour, currentStep]);

  // Move keyboard focus into tooltip on step change
  useEffect(() => {
    if (!activeTour) return;
    const raf = window.requestAnimationFrame(() => {
      tooltipRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeTour?.stepIndex, activeTour?.moduleId, activeTour]);

  // Tour keyboard controls (Esc, Left, Right)
  useEffect(() => {
    if (!activeTour) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        skipTour();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isLastStep) finishTour();
        else nextStep();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (activeTour.stepIndex > 0) prevStep();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeTour, isLastStep, nextStep, prevStep, skipTour, finishTour]);

  if (!activeTour || !currentStep || !moduleConfig) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;

  const spotTop = targetRect ? Math.max(0, targetRect.top - SPOTLIGHT_PAD) : 0;
  const spotLeft = targetRect ? Math.max(0, targetRect.left - SPOTLIGHT_PAD) : 0;
  const spotBottom = targetRect
    ? Math.min(vh, targetRect.bottom + SPOTLIGHT_PAD)
    : 0;
  const spotRight = targetRect
    ? Math.min(vw, targetRect.right + SPOTLIGHT_PAD)
    : 0;
  const spotW = Math.max(0, spotRight - spotLeft);
  const spotH = Math.max(0, spotBottom - spotTop);

  const bubbleW = tooltipRef.current?.offsetWidth || Math.min(304, tooltipPos.maxWidth);
  const bubbleH = tooltipRef.current?.offsetHeight || 168;
  let tailOffsetPx: string | undefined;
  if (targetRect) {
    if (tooltipPos.placement === "bottom" || tooltipPos.placement === "top") {
      const anchorCenterX = targetRect.left + targetRect.width / 2;
      const clampedX = Math.min(
        Math.max(anchorCenterX - tooltipPos.left, 24),
        Math.max(24, bubbleW - 24),
      );
      tailOffsetPx = `${Math.round(clampedX)}px`;
    } else if (
      tooltipPos.placement === "left" ||
      tooltipPos.placement === "right"
    ) {
      const anchorCenterY = targetRect.top + targetRect.height / 2;
      const clampedY = Math.min(
        Math.max(anchorCenterY - tooltipPos.top, 24),
        Math.max(24, bubbleH - 24),
      );
      tailOffsetPx = `${Math.round(clampedY)}px`;
    }
  }

  return (
    <div className="yk-tour-layer" aria-live="polite">
      {/* Subtle 4-pane cutout backdrop so highlighted UI remains crisp & unblurred */}
      {targetRect && spotW > 0 && spotH > 0 ? (
        <>
          <div
            className="yk-tour-backdrop-pane"
            style={{ top: 0, left: 0, right: 0, height: `${spotTop}px` }}
            aria-hidden="true"
          />
          <div
            className="yk-tour-backdrop-pane"
            style={{
              top: `${spotTop}px`,
              left: 0,
              width: `${spotLeft}px`,
              height: `${spotH}px`,
            }}
            aria-hidden="true"
          />
          <div
            className="yk-tour-backdrop-pane"
            style={{
              top: `${spotTop}px`,
              left: `${spotRight}px`,
              right: 0,
              height: `${spotH}px`,
            }}
            aria-hidden="true"
          />
          <div
            className="yk-tour-backdrop-pane"
            style={{
              top: `${spotBottom}px`,
              left: 0,
              right: 0,
              bottom: 0,
            }}
            aria-hidden="true"
          />
          <div
            className="yk-tour-spotlight-ring"
            style={{
              top: `${spotTop}px`,
              left: `${spotLeft}px`,
              width: `${spotW}px`,
              height: `${spotH}px`,
            }}
            aria-hidden="true"
          />
        </>
      ) : (
        <div className="yk-tour-backdrop-full" aria-hidden="true" />
      )}

      <div
        key={`${activeTour.moduleId}-${activeTour.stepIndex}`}
        ref={tooltipRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        data-placement={tooltipPos.placement}
        className="yk-tour-tooltip"
        style={
          {
            top: `${tooltipPos.top}px`,
            left: `${tooltipPos.left}px`,
            maxWidth: `${Math.min(304, tooltipPos.maxWidth)}px`,
            ...(tailOffsetPx ? { "--tour-tail-offset": tailOffsetPx } : {}),
          } as React.CSSProperties
        }
      >
        <span className="yk-tour-bubble-tail" aria-hidden="true" />

        <div className="yk-tour-head">
          <div className="yk-tour-meta">
            <span className="yk-tour-beacon" aria-hidden="true" />
            <span className="yk-tour-module-tag">{moduleConfig.shortLabel}</span>
            <span className="yk-tour-step-count sh-mono">
              {activeTour.stepIndex + 1}/{totalSteps}
            </span>
          </div>
          <button
            type="button"
            className="yk-tour-close"
            onClick={skipTour}
            aria-label="Close product tour"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>

        <div className="yk-tour-body">
          <h3 id={titleId} className="yk-tour-title">
            {currentStep.title}
          </h3>

          <p id={descId} className="yk-tour-desc">
            {currentStep.description}
          </p>
        </div>

        <div className="yk-tour-foot">
          <div className="yk-tour-dots" aria-hidden="true">
            {activeTour.steps.map((step, idx) => (
              <span
                key={step.id}
                className={`yk-tour-dot${idx === activeTour.stepIndex ? " is-active" : ""}`}
              />
            ))}
          </div>

          <div className="yk-tour-foot-right">
            <button
              type="button"
              className="yk-tour-skip-btn"
              onClick={skipTour}
            >
              Skip
            </button>

            {activeTour.stepIndex > 0 && (
              <button
                type="button"
                className="yk-tour-nav-btn"
                onClick={prevStep}
              >
                <ArrowLeft size={12} aria-hidden="true" />
                <span>Back</span>
              </button>
            )}

            {isLastStep ? (
              <button
                type="button"
                className="yk-tour-primary-btn"
                onClick={finishTour}
              >
                <Check size={12} aria-hidden="true" />
                <span>Done</span>
              </button>
            ) : (
              <button
                type="button"
                className="yk-tour-primary-btn"
                onClick={nextStep}
              >
                <span>Next</span>
                <ArrowRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
