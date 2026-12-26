import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../utils/cn";
import { navGroups, routeMeta, type RouteId } from "./nav";
import { supportApi, type ShellData } from "../../api/controlPlane";
import { useSupportResource } from "../../api/hooks";
import { formatRelative } from "../../utils/format";
import {
  Search,
  Bell,
  Menu,
  X,
  ChevronRight,
  Command,
  Check,
  AlertTriangle,
  Info,
  Sparkles,
  RefreshCw,
  CircleAlert,
} from "lucide-react";
import { Badge, Button, Kbd, ThemeToggleButton } from "../Shared";
import { useTheme } from "../theme/ThemeProvider";

type ShellProps = {
  route: RouteId;
  onNavigate: (r: RouteId) => void;
  onClose?: () => void;
  active?: boolean;
  children: React.ReactNode;
};

const notificationTone = {
  danger: "danger",
  warning: "warning",
  success: "success",
  info: "info",
} as const;

const notificationIcon: Record<string, React.ComponentType<{ className?: string }>> = {
  danger: AlertTriangle,
  warning: Info,
  success: Check,
  info: Sparkles,
};

const searchTargets = [
  { label: "Overview", hint: "Dashboard", route: "overview" as RouteId },
  { label: "Conversations", hint: "Inbox", route: "conversations" as RouteId },
  { label: "Human Handoff", hint: "Escalations", route: "handoff" as RouteId },
  { label: "Analytics", hint: "Reporting", route: "analytics" as RouteId },
  { label: "Agent Configuration", hint: "Settings", route: "config" as RouteId },
  { label: "Knowledge Base", hint: "Documents", route: "knowledge" as RouteId },
  { label: "Workflows & Tools", hint: "Automation", route: "workflows" as RouteId },
  { label: "Memory & Context", hint: "Sessions", route: "memory" as RouteId },
  { label: "Testing & Evaluation", hint: "QA", route: "testing" as RouteId },
  { label: "Security & Permissions", hint: "Access", route: "security" as RouteId },
  { label: "Activity Logs", hint: "Audit", route: "logs" as RouteId },
  { label: "Settings", hint: "Workspace", route: "settings" as RouteId },
];

export function AppShell({
  route,
  onNavigate,
  onClose,
  active = true,
  children,
}: ShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const notifRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const shell = useSupportResource(() => supportApi.shell(), [active, route]);
  const shellData = shell.data;

  const meta = routeMeta[route];
  const notifications = useMemo(
    () =>
      (shellData?.notifications ?? []).map((n) => ({
        ...n,
        unread: n.unread && !readIds.has(n.id),
      })),
    [shellData, readIds],
  );
  const unreadCount = notifications.filter((n) => n.unread).length;
  const badges: Partial<Record<RouteId, string>> = shellData
    ? {
        conversations:
          shellData.counts.openConversations > 0
            ? String(shellData.counts.openConversations)
            : undefined,
        handoff:
          shellData.counts.pendingEscalations > 0
            ? String(shellData.counts.pendingEscalations)
            : undefined,
        security:
          shellData.counts.pendingApprovals > 0
            ? String(shellData.counts.pendingApprovals)
            : undefined,
      }
    : {};
  const agent = shellData?.agent;

  useEffect(() => {
    setMobileOpen(false);
  }, [route]);

  useEffect(() => {
    if (!active) {
      setCmdOpen(false);
      setNotifOpen(false);
      setMobileOpen(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setNotifOpen(false);
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
        setNotifOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const filtered = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return searchTargets;
    return searchTargets.filter(
      (t) => t.label.toLowerCase().includes(q) || t.hint.toLowerCase().includes(q),
    );
  }, [cmdQuery]);

  return (
    <div className="bg-[var(--bg-app)] text-[var(--tx-primary)] flex h-full min-h-screen w-full overflow-hidden">
      {/* ------------------------------ Sidebar ------------------------------ */}
      <aside
        id="ai-support-sidebar"
        className={cn(
          "w-[260px] shrink-0 flex-col border-r border-[var(--sb-border)] bg-[var(--sb-bg)] text-[var(--sb-text)]",
          sidebarCollapsed ? "hidden" : "hidden lg:flex",
        )}
      >
        <SidebarContent
          route={route}
          onNavigate={onNavigate}
          badges={badges}
          agent={agent}
          loading={shell.loading}
          error={shell.error}
          onRetry={shell.refetch}
          brandAction={
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--sb-text)] transition-colors hover:bg-[var(--sb-hover)] hover:text-white"
              aria-label="Collapse navigation"
              aria-controls="ai-support-sidebar"
              aria-expanded="true"
            >
              <Menu className="h-[18px] w-[18px]" />
            </button>
          }
        />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            id="ai-support-mobile-nav"
            aria-label="Navigation"
            className="drawer-in absolute inset-y-0 left-0 flex w-[272px] max-w-[86vw] flex-col border-r border-[var(--sb-border)] bg-[var(--sb-bg)] text-[var(--sb-text)] shadow-[var(--sh-pop)]"
          >
            <SidebarContent
              route={route}
              onNavigate={onNavigate}
              badges={badges}
              agent={agent}
              loading={shell.loading}
              error={shell.error}
              onRetry={shell.refetch}
              brandAction={
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--sb-text)] transition-colors hover:bg-[var(--sb-hover)] hover:text-white"
                  aria-label="Close navigation"
                >
                  <X className="h-4 w-4" />
                </button>
              }
            />
          </aside>
        </div>
      )}

      {/* ------------------------------ Main -------------------------------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="h-14 shrink-0 border-b border-[var(--bd-default)] bg-[var(--bg-surface)]">
          <div
            className={cn(
              "mx-auto flex h-full w-full items-center gap-3 px-4",
              route === "conversations" ? "max-w-none" : "max-w-[1440px]",
            )}
          >
          <button
            onClick={() => {
              if (window.matchMedia("(min-width: 1024px)").matches) {
                setSidebarCollapsed(false);
              } else {
                setMobileOpen(true);
              }
            }}
            className={cn(
              "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)]",
              sidebarCollapsed ? "inline-flex" : "lg:hidden",
            )}
            aria-label="Open navigation"
            aria-controls={sidebarCollapsed ? "ai-support-sidebar" : "ai-support-mobile-nav"}
            aria-expanded={mobileOpen}
          >
            <Menu className="h-[17px] w-[17px]" />
          </button>

          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 items-center gap-2 text-[13px]"
          >
            <span className="hidden shrink-0 font-medium text-[var(--tx-tertiary)] sm:inline">
              Ops Console
            </span>
            <span className="hidden shrink-0 text-[var(--bd-strong)] sm:inline">/</span>
            <h1
              aria-current="page"
              className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[var(--tx-primary)]"
            >
              {meta.title}
            </h1>
            <span className="hidden shrink-0 text-[var(--bd-strong)] xl:inline">/</span>
            <span className="hidden truncate text-[12.5px] text-[var(--tx-tertiary)] xl:inline">
              {meta.subtitle}
            </span>
          </nav>
          <span
            title={shell.error ?? undefined}
            className={cn(
              "hidden shrink-0 items-center text-[11.5px] font-semibold lg:inline-flex",
              shell.error
                ? "text-[var(--st-danger)]"
                : shell.loading && !shellData
                  ? "text-[var(--st-warning)]"
                  : "text-[var(--st-success)]",
            )}
          >
            {shell.error ? "API error" : shell.loading && !shellData ? "Connecting" : "Live data"}
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden h-[34px] items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)] sm:flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search…</span>
              <Kbd>
                <Command className="h-2.5 w-2.5" />K
              </Kbd>
            </button>
            <button
              onClick={() => setCmdOpen(true)}
              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)] sm:hidden"
              aria-label="Search"
            >
              <Search className="h-[17px] w-[17px]" />
            </button>

            <div className="relative" ref={notifRef}>
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)]"
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
                aria-expanded={notifOpen}
                title={unreadCount ? `${unreadCount} unread notifications` : "Notifications"}
              >
                <Bell className="h-[17px] w-[17px]" />
              </button>

              {notifOpen && (
                <div className="slide-up absolute right-0 top-[42px] z-50 w-[340px] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]">
                  <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-3.5 py-2.5">
                    <span className="text-[13px] font-semibold text-[var(--tx-primary)]">
                      Notifications
                    </span>
                    <button
                      onClick={() => setReadIds(new Set(notifications.map((n) => n.id)))}
                      disabled={unreadCount === 0}
                      className="text-[11.5px] font-medium text-[var(--ac-text)] hover:underline disabled:opacity-40"
                    >
                      Mark all read
                    </button>
                  </div>
                  {shell.error && notifications.length === 0 ? (
                    <div className="px-3.5 py-5 text-center" role="alert">
                      <CircleAlert className="mx-auto h-4 w-4 text-[var(--st-danger)]" />
                      <p className="mt-1.5 text-[12px] font-medium text-[var(--st-danger)]">
                        Could not load notifications
                      </p>
                      <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                        {shell.error}
                      </p>
                    </div>
                  ) : notifications.length === 0 ? (
                    <p className="px-3.5 py-6 text-center text-[12px] text-[var(--tx-tertiary)]">
                      {shell.loading ? "Loading notifications…" : "No notifications yet."}
                    </p>
                  ) : (
                    <ul className="max-h-[320px] overflow-y-auto scroll-thin">
                      {notifications.map((n) => {
                        const Icon = notificationIcon[notificationTone[n.tone]] ?? Info;
                        const target = n.route as RouteId;
                        return (
                          <li key={n.id}>
                            <button
                              onClick={() => {
                                setReadIds((prev) => {
                                  const next = new Set(prev);
                                  next.add(n.id);
                                  return next;
                                });
                                setNotifOpen(false);
                                if (target in routeMeta) onNavigate(target);
                              }}
                              className="flex w-full gap-2.5 border-b border-[var(--bd-subtle)] px-3.5 py-2.5 text-left transition-colors last:border-0 hover:bg-[var(--bd-subtle)]"
                            >
                              <span
                                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bg-inset)]"
                                style={{
                                  color:
                                    n.tone === "danger"
                                      ? "var(--st-danger)"
                                      : n.tone === "warning"
                                        ? "var(--st-warning)"
                                        : n.tone === "success"
                                          ? "var(--st-success)"
                                          : "var(--st-info)",
                                }}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span
                                    className={cn(
                                      "truncate text-[12.5px] text-[var(--tx-primary)]",
                                      n.unread ? "font-semibold" : "font-medium",
                                    )}
                                  >
                                    {n.title}
                                  </span>
                                </span>
                                <span className="mt-0.5 block text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                                  {n.body}
                                </span>
                                <span className="mt-1 block text-[10.5px] text-[var(--tx-disabled)]">
                                  {n.time}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <div className="flex items-center justify-between gap-2 border-t border-[var(--bd-subtle)] p-2">
                    <span className="pl-1.5 text-[10.5px] text-[var(--tx-disabled)]">
                      {shellData
                        ? `Synced ${formatRelative(shellData.generatedAt)}`
                        : shell.loading
                          ? "Syncing…"
                          : "Not synced"}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={shell.loading}
                      icon={<RefreshCw className="h-3 w-3" />}
                      onClick={() => shell.refetch()}
                    >
                      Refresh
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <ThemeToggleButton />

            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                title="Close AI Support Center"
                aria-label="Close AI Support Center"
                className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-semibold text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)]"
              >
                <X className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Close</span>
              </button>
            ) : null}
          </div>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto scroll-thin">{children}</main>
      </div>

      {/* --------------------------- Command palette -------------------------- */}
      {cmdOpen && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]">
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setCmdOpen(false)}
          />
          <div className="slide-up relative w-full max-w-lg overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]">
            <div className="flex items-center gap-2.5 border-b border-[var(--bd-subtle)] px-3.5">
              <Search className="h-4 w-4 text-[var(--tx-tertiary)]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to a section, conversation or setting…"
                className="h-12 flex-1 bg-transparent text-[13.5px] text-[var(--tx-primary)] outline-none placeholder:text-[var(--tx-disabled)]"
              />
              <Kbd>ESC</Kbd>
            </div>
            <div className="max-h-[340px] overflow-y-auto scroll-thin p-1.5">
              {filtered.length === 0 ? (
                <p className="px-3 py-8 text-center text-[12.5px] text-[var(--tx-tertiary)]">
                  No results for “{cmdQuery}”
                </p>
              ) : (
                filtered.map((t) => (
                  <button
                    key={t.route}
                    onClick={() => {
                      onNavigate(t.route);
                      setCmdOpen(false);
                      setCmdQuery("");
                    }}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--bd-subtle)]"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-[var(--tx-primary)]">
                        {t.label}
                      </span>
                      <span className="block text-[11px] text-[var(--tx-tertiary)]">{t.hint}</span>
                    </span>
                    <Badge tone="neutral">Go</Badge>
                  </button>
                ))
              )}
            </div>
            <div className="flex items-center gap-3 border-t border-[var(--bd-subtle)] px-3.5 py-2 text-[11px] text-[var(--tx-disabled)]">
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> open
              </span>
              <span className="flex items-center gap-1">
                <Kbd>ESC</Kbd> close
              </span>
              <span className="ml-auto">Yekis AI Support Center · {theme === "dark" ? "Dark" : "Light"}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Brand() {
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-4 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.12] bg-white text-[#1a1a1a] shadow-[0_1px_2px_rgba(0,0,0,0.25)]">
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 4 7v6c0 4.4 3.4 7.6 8 8 4.6-.4 8-3.6 8-8V7l-8-4Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      </span>
      <span className="min-w-0">
        <span className="block text-[16px] font-extrabold leading-5 tracking-[-0.02em] text-white">
          Yekis
        </span>
        <span className="block text-[9.5px] font-extrabold uppercase leading-3 tracking-[0.08em] text-[#4ade80]">
          AI Support
        </span>
      </span>
    </div>
  );
}

function SidebarContent({
  route,
  onNavigate,
  badges,
  agent,
  loading,
  error,
  onRetry,
  brandAction,
}: {
  route: RouteId;
  onNavigate: (r: RouteId) => void;
  badges: Partial<Record<RouteId, string>>;
  agent: ShellData["agent"] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  brandAction?: React.ReactNode;
}) {
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--sb-divider)] pr-3">
        <Brand />
        {brandAction}
      </div>
      <nav aria-label="AI Support Center" className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-2">
        {navGroups.map((group) => (
          <div
            key={group.title}
            className="mb-2 [&+&]:mt-2 [&+&]:border-t [&+&]:border-[var(--sb-divider)] [&+&]:pt-2"
          >
            <p className="px-3.5 pb-1.5 pt-2.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sb-muted)]">
              {group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.id === route;
                const badge = badges[item.id];
                return (
                  <li key={item.id}>
                    <button
                      onClick={() => onNavigate(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group flex min-h-11 w-full items-center gap-3.5 rounded-[10px] px-3.5 py-2.5 text-left text-[13px] transition-colors",
                        active
                          ? "bg-[var(--sb-active)] font-semibold text-white"
                          : "font-medium text-[var(--sb-text)] hover:bg-[var(--sb-hover)] hover:text-white",
                      )}
                    >
                      <item.icon className="h-[18px] w-[18px] shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {badge && (
                        <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-[10px] bg-[#d97706] px-[7px] py-0.5 text-[10px] font-bold leading-[1.4] tabular-nums text-white">
                          {badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="mx-3 mb-1 shrink-0 border-t border-[var(--sb-divider)] pt-2.5">
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.05] p-3">
          {error ? (
            <div role="alert">
              <div className="flex items-center gap-1.5">
                <CircleAlert className="h-3.5 w-3.5 shrink-0 text-[#fb7185]" />
                <span className="text-[11.5px] font-semibold text-[#fb7185]">
                  Control plane offline
                </span>
              </div>
              <p className="mt-1 break-words text-[11px] leading-4 text-white/50">
                {error}
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:border-white/25 hover:bg-white/15"
              >
                <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
                Retry
              </button>
            </div>
          ) : !agent ? (
            <p className="text-[11.5px] text-white/50" role="status">
              Loading agent status…
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[12.5px] font-semibold text-white">
                  {agent.name}
                </span>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center text-[11px] font-semibold",
                    agent.enabled ? "text-[#4ade80]" : "text-white/50",
                  )}
                >
                  {agent.enabled ? "Enabled" : "Disabled"}
                </span>
              </div>
              <p className="mt-1.5 break-words text-[11px] leading-4 text-white/50">
                {agent.versionLabel} · {agent.provider}
                {agent.model ? ` · ${agent.model}` : ""}
              </p>
              <p className="mt-1.5 text-[11px] leading-4 text-white/40">
                {loading ? "Refreshing live status…" : "Live control-plane data"}
              </p>
            </>
          )}
        </div>
      </div>
    </>
  );
}
