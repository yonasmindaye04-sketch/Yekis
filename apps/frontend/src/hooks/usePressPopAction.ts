import { useCallback, useEffect, useRef, useState } from "react";

const PRESS_POP_MS = 220;

/**
 * Plays a short press-pop acknowledgement before running a button's action.
 * A single active key lets a list of buttons share one timer and one pressed
 * state; reduced-motion users get the colour change and run immediately.
 */
export function usePressPopAction() {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  const triggerPressPop = useCallback((key: string, action: () => void) => {
    if (timerRef.current !== null) return;
    setActiveKey(key);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setActiveKey(null);
      action();
    }, prefersReducedMotion ? 0 : PRESS_POP_MS);
  }, []);

  return { activeKey, triggerPressPop };
}
