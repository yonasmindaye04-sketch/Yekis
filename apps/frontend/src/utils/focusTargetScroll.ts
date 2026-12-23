import { useEffect, useRef, type RefObject } from "react";

/**
 * Whether the visitor asked the browser to minimise motion.
 *
 * Kept as a plain read rather than a hook subscription: the value is only
 * needed at the moment a focused destination is scrolled into view.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Bring a focused destination item into view.
 *
 * `Element.scrollIntoView()` returns a promise that settles when scrolling
 * finishes in browsers that implement scroll method promises; older browsers
 * return `undefined`, and `await` resolves on the next microtask, so the call
 * degrades gracefully. Reduced-motion visitors get an instant jump.
 */
export async function scrollFocusTargetIntoView(
  element: HTMLElement | null,
): Promise<void> {
  if (!element || typeof element.scrollIntoView !== "function") return;
  const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
  try {
    await element.scrollIntoView({ behavior, block: "center", inline: "nearest" });
  } catch {
    try {
      element.scrollIntoView();
    } catch {
      // Detached node or a non-scrolling test DOM; the highlight still applies.
    }
  }
}

/**
 * Returns a ref for the single item matching `focusId`, and scrolls it into
 * view the first time it is rendered for that id.
 *
 * `ready` must be true only when the matching item is actually mounted (after
 * async data has loaded and any list filter would let it render). The id is
 * remembered so rebuilds of the same list do not yank the viewport again.
 */
export function useFocusTargetScroll<T extends HTMLElement>(
  focusId: string | null | undefined,
  ready: boolean,
): RefObject<T | null> {
  const targetRef = useRef<T | null>(null);
  const scrolledIdRef = useRef<string | null>(null);

  useEffect(() => {
    const wanted = focusId?.trim();
    if (!wanted) {
      scrolledIdRef.current = null;
      return;
    }
    if (!ready || scrolledIdRef.current === wanted) return;
    const target = targetRef.current;
    if (!target) return;
    scrolledIdRef.current = wanted;
    void scrollFocusTargetIntoView(target);
  }, [focusId, ready]);

  return targetRef;
}
