import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "../../theme/ThemeContext";
import { ThemeProvider } from "./components/theme/ThemeProvider";
import { AppShell } from "./components/layout/AppShell";
import type { RouteId } from "./components/layout/nav";
import { OverviewScreen } from "./screens/Overview";
import { ConversationsScreen } from "./screens/Conversations";
import { HandoffScreen } from "./screens/Handoff";
import { AnalyticsScreen } from "./screens/Analytics";
import { QuestionInsightsScreen } from "./screens/QuestionInsights";
import { AgentConfigScreen } from "./screens/AgentConfig";
import { KnowledgeScreen } from "./screens/Knowledge";
import { WorkflowsScreen } from "./screens/Workflows";
import { MemoryScreen } from "./screens/Memory";
import { TestingScreen } from "./screens/Testing";
import { SecurityScreen } from "./screens/Security";
import { LogsScreen } from "./screens/Logs";
import { SettingsScreen } from "./screens/Settings";
import "./support.css";

const ROUTE_STORAGE_KEY = "yekis-ai-support-route";
const ROUTE_URL_PARAM = "ai-screen";

/**
 * Full-screen AI Support Center window.
 *
 * Mirrors Asella Organic's Team Performance panel: it renders through a portal
 * over the Operations Console with a blurred backdrop, slides in from the
 * right, closes from the header Close button or Escape, and restores the
 * console's body scroll when closed.
 *
 * Accessibility:
 * - Focus is trapped inside the dialog while open and restored to the element
 *   that opened it on close.
 * - The active screen is persisted (sessionStorage + the `ai-screen` URL param)
 *   so a refresh or direct link reopens the same screen instead of always
 *   resetting to Overview.
 */
interface SupportCenterProps {
  open: boolean;
  onClose: () => void;
  user?: {
    id: string;
    name: string;
    email: string;
    staffRole: string | null;
    role: string;
  };
}

function initialRoute(): RouteId {
  const fromUrl =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get(ROUTE_URL_PARAM)
      : null;
  const valid =
    fromUrl === "overview" ||
    fromUrl === "conversations" ||
    fromUrl === "handoff" ||
    fromUrl === "analytics" ||
    fromUrl === "insights" ||
    fromUrl === "config" ||
    fromUrl === "knowledge" ||
    fromUrl === "workflows" ||
    fromUrl === "memory" ||
    fromUrl === "testing" ||
    fromUrl === "security" ||
    fromUrl === "logs" ||
    fromUrl === "settings";
  if (valid) return fromUrl as RouteId;
  try {
    const stored = sessionStorage.getItem(ROUTE_STORAGE_KEY);
    if (stored && valid) return stored as RouteId;
  } catch {
    // sessionStorage may be unavailable in private/locked-down contexts.
  }
  return "overview";
}

function persistRoute(next: RouteId): void {
  try {
    sessionStorage.setItem(ROUTE_STORAGE_KEY, next);
  } catch {
    // sessionStorage unavailable; URL param still works for the current tab.
  }
  if (typeof window !== "undefined") {
    const url = new URL(window.location.href);
    url.searchParams.set(ROUTE_URL_PARAM, next);
    window.history.replaceState({}, "", url.toString());
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selectors = [
    'button:not([disabled])',
    'a[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(", ");
  return Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => el.offsetParent !== null || el.getAttribute("tabindex") !== null,
  );
}

export function SupportCenter({ open, onClose }: SupportCenterProps) {
  const { theme } = useTheme();
  const [route, setRoute] = useState<RouteId>(initialRoute);
  const triggerRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);

  // Remember the element that had focus before the window opened so focus can
  // be restored to it on close.
  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  // Escape closes the window; Tab cycles focus inside it (focus trap); the
  // console behind it cannot scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) return;
        const current = document.activeElement as HTMLElement | null;
        const currentIndex = focusables.indexOf(current as HTMLElement);
        let nextIndex: number;
        if (event.shiftKey) {
          nextIndex = currentIndex <= 0 ? focusables.length - 1 : currentIndex - 1;
        } else {
          nextIndex = currentIndex >= focusables.length - 1 ? 0 : currentIndex + 1;
        }
        focusables[nextIndex]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  // Focus the dialog on open, restore focus to the trigger on close.
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.focus({ preventScroll: true });
    }
    return () => {
      triggerRef.current?.focus({ preventScroll: true });
      triggerRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const main = document.querySelector<HTMLElement>(".yekis-ai main");
    main?.scrollTo({ top: 0 });
  }, [route, open]);

  if (typeof document === "undefined") return null;

  const navigate = (next: RouteId) => {
    setRoute(next);
    persistRoute(next);
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[9998] transition-opacity duration-300 ${
        open ? "visible opacity-100" : "pointer-events-none invisible opacity-0"
      }`}
      style={{
        background: "rgba(4, 10, 8, 0.55)",
        backdropFilter: "blur(4px)",
      }}
      onClick={onClose}
      aria-hidden={!open}
    >
      <aside
        ref={dialogRef}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={`absolute inset-0 flex h-full w-full flex-col overflow-hidden transition-transform duration-300 ease-out ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="AI Support Center"
      >
        <ThemeProvider>
          <div className="yekis-ai h-full w-full" data-theme={theme}>
            <AppShell
              route={route}
              onNavigate={navigate}
              onClose={onClose}
              active={open}
            >
              {route === "overview" && <OverviewScreen onNavigate={navigate} />}
              {route === "conversations" && <ConversationsScreen />}
              {route === "handoff" && <HandoffScreen />}
              {route === "analytics" && <AnalyticsScreen />}
              {route === "insights" && (
                <QuestionInsightsScreen onNavigate={navigate} />
              )}
              {route === "config" && <AgentConfigScreen />}
              {route === "knowledge" && <KnowledgeScreen />}
              {route === "workflows" && <WorkflowsScreen />}
              {route === "memory" && <MemoryScreen />}
              {route === "testing" && <TestingScreen />}
              {route === "security" && <SecurityScreen />}
              {route === "logs" && <LogsScreen />}
              {route === "settings" && <SettingsScreen />}
            </AppShell>
          </div>
        </ThemeProvider>
      </aside>
    </div>,
    document.body,
  );
}

export default SupportCenter;
