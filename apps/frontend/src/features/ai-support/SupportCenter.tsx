import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "../../theme/ThemeContext";
import { ThemeProvider } from "./components/theme/ThemeProvider";
import { AppShell } from "./components/layout/AppShell";
import type { RouteId } from "./components/layout/nav";
import { OverviewScreen } from "./screens/Overview";
import { ConversationsScreen } from "./screens/Conversations";
import { HandoffScreen } from "./screens/Handoff";
import { AnalyticsScreen } from "./screens/Analytics";
import { AgentConfigScreen } from "./screens/AgentConfig";
import { KnowledgeScreen } from "./screens/Knowledge";
import { WorkflowsScreen } from "./screens/Workflows";
import { MemoryScreen } from "./screens/Memory";
import { TestingScreen } from "./screens/Testing";
import { SecurityScreen } from "./screens/Security";
import { LogsScreen } from "./screens/Logs";
import { SettingsScreen } from "./screens/Settings";
import "./support.css";

/**
 * Full-screen AI Support Center window.
 *
 * Mirrors Asella Organic's Team Performance panel: it renders through a portal
 * over the Operations Console with a blurred backdrop, slides in from the
 * right, closes from the header Close button or Escape, and restores the
 * console's body scroll when closed.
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

export function SupportCenter({ open, onClose }: SupportCenterProps) {
  const { theme } = useTheme();
  const [route, setRoute] = useState<RouteId>("overview");

  // Escape closes the window and the console behind it cannot scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const main = document.querySelector<HTMLElement>(".yekis-ai main");
    main?.scrollTo({ top: 0 });
  }, [route, open]);

  if (typeof document === "undefined") return null;

  const navigate = (next: RouteId) => setRoute(next);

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
