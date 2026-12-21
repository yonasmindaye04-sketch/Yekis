import {
  useMemo,
  useState,
  type ComponentType,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Bell,
  LayoutDashboard,
  Menu,
  Moon,
  Sun,
  User,
  X,
} from "lucide-react";
import { useTheme } from "../../theme/ThemeContext";
import { realtimeSocket } from "../../api/socket";
import {
  bindProductionSupport,
} from "./api/production";
import { SupportProvider } from "./SupportProvider";
import { SUPPORT_NAV_ITEMS } from "./navigation";
import { StatusBadge } from "./components/Shared";
import type { SupportHost } from "./api/contracts";
import "./support.css";

import { OverviewPage } from "./pages/OverviewPage";
import { ConversationsPage } from "./pages/ConversationsPage";
import { HumanHandoffPage } from "./pages/HumanHandoffPage";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConfigurationPage } from "./pages/ConfigurationPage";
import { KnowledgePage } from "./pages/KnowledgePage";
import { WorkflowsPage } from "./pages/WorkflowsPage";
import { MemoryPage } from "./pages/MemoryPage";
import { EvaluationPage } from "./pages/EvaluationPage";
import { SecurityPage } from "./pages/SecurityPage";
import { ActivityPage } from "./pages/ActivityPage";
import { SettingsPage } from "./pages/SettingsPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: false,
    },
  },
});

/** The sub-sections reachable inside the AI Support page, keyed by nav path. */
const PAGE_COMPONENTS: Record<string, ComponentType<{}>> = {
  overview: OverviewPage,
  conversations: ConversationsPage,
  handoff: HumanHandoffPage,
  analytics: AnalyticsPage,
  configuration: ConfigurationPage,
  knowledge: KnowledgePage,
  workflows: WorkflowsPage,
  memory: MemoryPage,
  evaluation: EvaluationPage,
  security: SecurityPage,
  activity: ActivityPage,
  settings: SettingsPage,
};

interface SupportCenterProps {
  /** Signed-in staff account driving identity, permissions and theme. */
  user: {
    id: string;
    name: string;
    email: string;
    staffRole: string | null;
    role: string;
  };
  /** Ops shell services the SupportCenter delegates to. */
  ops: {
    toast: (msg: string) => void;
    hasPermission: (key: string) => boolean;
    account: { id: string; email: string; staffRole: string | null } | null;
  };
}

export function SupportCenter({ user, ops }: SupportCenterProps) {
  const { theme, toggleTheme } = useTheme();

  const host: SupportHost = useMemo(
    () => ({
      mode: "api",
      services: bindProductionSupport(),
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
      },
      can: (capability: string) => {
        switch (capability) {
          case "conversations.view":
          case "escalations.view":
            return ops.hasPermission("support.handle");
          default:
            return false;
        }
      },
      theme,
      toggleTheme,
      realtime: {
        connected: () => realtimeSocket.isConnected,
        subscribe: (event, listener) => {
          realtimeSocket.on(event, listener as (data: unknown) => void);
          return () =>
            realtimeSocket.off(
              event,
              listener as (data: unknown) => void,
            );
        },
      },
      openProfile: () => {
        void ops.toast("Profile is managed in the Operations Console.");
      },
      openNotifications: () => {
        void ops.toast("Notifications are managed in the Operations Console.");
      },
      unreadNotifications: 0,
    }),
    [user, theme, toggleTheme, ops],
  );

  const [activeSection, setActiveSection] = useState<string>("overview");
  const [menuOpen, setMenuOpen] = useState(false);

  const visibleNav = SUPPORT_NAV_ITEMS.filter(
    (item) => !item.capability || host.can(item.capability),
  );

  const Page = PAGE_COMPONENTS[activeSection];

  return (
    <QueryClientProvider client={queryClient}>
      <SupportProvider host={host}>
        <div
          className="yekis-ai flex min-h-screen flex-col lg:flex-row"
          data-theme={theme}
        >
          {/* Mobile overlay */}
          {menuOpen && (
            <div
              className="fixed inset-0 z-30 bg-black/40 lg:hidden"
              onClick={() => setMenuOpen(false)}
              aria-hidden="true"
            />
          )}

          {/* Sidebar */}
          <aside
            className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r p-4 transition-transform lg:static lg:translate-x-0 ${
              menuOpen ? "translate-x-0" : "-translate-x-full"
            }`}
            style={{
              background: "var(--ai-surface)",
              borderColor: "var(--ai-border)",
            }}
          >
            <div className="flex items-center justify-between px-2 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#047857] text-sm font-bold text-white">
                  Y
                </div>
                <div>
                  <div className="text-sm font-semibold leading-tight">
                    Yekis AI Support
                  </div>
                  <div className="mt-0.5">
                    <StatusBadge label="Production API" tone="success" />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="ai-control p-1.5 lg:hidden"
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto" aria-label="AI Support Center">
              {visibleNav.map((item) => {
                const Icon = item.icon as typeof LayoutDashboard;
                const active = activeSection === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.path);
                      setMenuOpen(false);
                    }}
                    className={`ai-nav-item ${active ? "bg-[var(--ai-primary-soft)] text-[var(--ai-primary)]" : ""}`}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div
              className="mt-4 border-t pt-4 text-xs"
              style={{ borderColor: "var(--ai-border)" }}
            >
              <div className="font-medium">{host.user.name}</div>
              <div className="ai-muted">{host.user.role}</div>
            </div>
          </aside>

          {/* Main area */}
          <div className="flex min-w-0 flex-1 flex-col">
            <header
              className="sticky top-0 z-20 flex h-14 items-center justify-between border-b px-4 sm:px-6"
              style={{
                background: "var(--ai-surface)",
                borderColor: "var(--ai-border)",
              }}
            >
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMenuOpen(true)}
                  className="ai-control p-2 lg:hidden"
                  aria-label="Open navigation"
                >
                  <Menu className="h-4 w-4" />
                </button>
                <span className="ai-muted hidden text-xs sm:inline">
                  AI Support Center A� Production API
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="ai-control"
                  aria-label="Toggle theme"
                >
                  {theme === "dark" ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">
                    {theme === "dark" ? "Light" : "Dark"}
                  </span>
                </button>

                <button
                  type="button"
                  className="ai-control relative"
                  aria-label="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ai-danger)] px-1 text-[10px] font-semibold text-white">
                    0
                  </span>
                </button>

                <button type="button" className="ai-control" aria-label="Profile">
                  <User className="h-4 w-4" />
                </button>
              </div>
            </header>

            <main className="flex-1 p-4 sm:p-6">
              <div className="mx-auto max-w-7xl space-y-6">
                {Page ? (
                  <Page />
                ) : (
                  <div className="ai-card p-10 text-center">
                    <p className="ai-muted text-sm">
                      Section “{activeSection}” is not available.
                    </p>
                  </div>
                )}
              </div>
            </main>
          </div>
        </div>
      </SupportProvider>
    </QueryClientProvider>
  );
}

export default SupportCenter;
