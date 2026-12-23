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
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-[var(--bd-default)] bg-[var(--bg-surface)] lg:flex">
        <SidebarContent
          route={route}
          onNavigate={onNavigate}
          badges={badges}
          agent={agent}
          loading={shell.loading}
          error={shell.error}
          onRetry={shell.refetch}
        />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="drawer-in absolute inset-y-0 left-0 flex w-[268px] flex-col border-r border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-3 py-3">
              <Brand />
              <button
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)]"
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <SidebarContent
                route={route}
                onNavigate={onNavigate}
                badges={badges}
                agent={agent}
                loading={shell.loading}
                error={shell.error}
                onRetry={shell.refetch}
              />
            </div>
          </aside>
        </div>
      )}

      {/* ------------------------------ Main -------------------------------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[var(--bd-default)] bg-[var(--bg-surface)] px-3 sm:px-4">
          <button
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--tx-secondary)] hover:bg-[var(--bd-subtle)] lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-[18px] w-[18px]" />
          </button>

          <div className="hidden min-w-0 items-center gap-2 md:flex">
            <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--tx-primary)]">
              {meta.title}
            </h1>
            <span className="text-[var(--tx-disabled)]">/</span>
            <span className="truncate text-[12.5px] text-[var(--tx-tertiary)]">
              {meta.subtitle}
            </span>
            <span
              title={shell.error ?? undefined}
              className={cn(
                "ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--bd-default)] px-1.5 py-0.5 text-[10.5px] font-semibold",
                shell.error
                  ? "text-[var(--st-danger)]"
                  : shell.loading && !shellData
                    ? "text-[var(--st-warning)]"
                    : "text-[var(--st-success)]",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  shell.error
                    ? "bg-[var(--st-danger)]"
                    : shell.loading && !shellData
                      ? "bg-[var(--st-warning)]"
                      : "bg-[var(--st-success)]",
                )}
              />
              {shell.error ? "API error" : shell.loading && !shellData ? "Connecting" : "Live data"}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] pl-2.5 pr-1.5 text-[12.5px] text-[var(--tx-tertiary)] transition-colors hover:border-[var(--bd-strong)] sm:flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="pr-6">Search…</span>
              <Kbd>
                <Command className="h-2.5 w-2.5" />K
              </Kbd>
            </button>
            <button
              onClick={() => setCmdOpen(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)] sm:hidden"
              aria-label="Search"
            >
              <Search className="h-[17px] w-[17px]" />
            </button>

            <div className="relative" ref={notifRef}>
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] transition-colors hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)]"
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
                aria-expanded={notifOpen}
              >
                <Bell className="h-[17px] w-[17px]" />
                {unreadCount > 0 && (
                  <span className="absolute right-1 top-1 h-[7px] w-[7px] rounded-full bg-[var(--st-danger)] ring-2 ring-[var(--bg-surface)]" />
                )}
              </button>

              {notifOpen && (
                <div className="slide-up absolute right-0 top-10 z-50 w-[320px] overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]">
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
                                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                                style={{
                                  background:
                                    n.tone === "danger"
                                      ? "var(--st-danger-soft)"
                                      : n.tone === "warning"
                                        ? "var(--st-warning-soft)"
                                        : n.tone === "success"
                                          ? "var(--st-success-soft)"
                                          : "var(--st-info-soft)",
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
                                  <span className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                                    {n.title}
                                  </span>
                                  {n.unread && (
                                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ac-primary)]" />
                                  )}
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
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--tx-secondary)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)]"
              >
                <X className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Close</span>
              </button>
            ) : null}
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
    <div className="flex items-center gap-2.5 px-3 py-3.5">
      <span className="relative flex h-8 w-8 items-center justify-center rounded-[9px] bg-[var(--ac-primary)] text-[var(--ac-primary-fg)]">
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 4 7v6c0 4.4 3.4 7.6 8 8 4.6-.4 8-3.6 8-8V7l-8-4Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-4 tracking-[-0.01em] text-[var(--tx-primary)]">
          Yekis
        </span>
        <span className="block text-[10.5px] leading-3.5 text-[var(--tx-tertiary)]">
          AI Support Center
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
}: {
  route: RouteId;
  onNavigate: (r: RouteId) => void;
  badges: Partial<Record<RouteId, string>>;
  agent: ShellData["agent"] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <>
      <Brand />
      <nav className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {navGroups.map((group) => (
          <div key={group.title} className="mb-4 last:mb-0">
            <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--tx-disabled)]">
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
                        "group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13px] transition-colors",
                        active
                          ? "bg-[var(--ac-soft)] font-medium text-[var(--ac-text)]"
                          : "text-[var(--tx-secondary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)]",
                      )}
                    >
                      {active && (
                        <span className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r-full bg-[var(--ac-primary)]" />
                      )}
                      <item.icon
                        className={cn(
                          "h-[15px] w-[15px] shrink-0",
                          active ? "text-[var(--ac-text)]" : "text-[var(--tx-tertiary)] group-hover:text-[var(--tx-secondary)]",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                      {badge && (
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-px text-[10.5px] font-semibold tabular-nums",
                            active
                              ? "bg-[var(--ac-primary)] text-[var(--ac-primary-fg)]"
                              : "bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]",
                          )}
                        >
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
      <div className="border-t border-[var(--bd-subtle)] p-2.5">
        <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-2.5">
          {error ? (
            <div role="alert">
              <div className="flex items-center gap-1.5">
                <CircleAlert className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                <span className="text-[11.5px] font-semibold text-[var(--st-danger)]">
                  Control plane offline
                </span>
              </div>
              <p className="mt-1 break-words text-[11px] leading-4 text-[var(--tx-tertiary)]">
                {error}
              </p>
              <Button
                variant="ghost"
                size="xs"
                className="mt-1.5"
                loading={loading}
                icon={<RefreshCw className="h-3 w-3" />}
                onClick={onRetry}
              >
                Retry
              </Button>
            </div>
          ) : !agent ? (
            <p className="text-[11.5px] text-[var(--tx-tertiary)]" role="status">
              Loading agent status…
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11.5px] font-medium text-[var(--tx-secondary)]">
                  {agent.name}
                </span>
                <Badge tone={agent.enabled ? "success" : "neutral"} dot>
                  {agent.enabled ? "Enabled" : "Disabled"}
                </Badge>
              </div>
              <p className="mt-1.5 break-words text-[11px] leading-4 text-[var(--tx-tertiary)]">
                {agent.versionLabel} · {agent.provider}
                {agent.model ? ` · ${agent.model}` : ""}
              </p>
              <p className="mt-1.5 text-[11px] leading-4 text-[var(--tx-tertiary)]">
                {loading ? "Refreshing live status…" : "Live control-plane data"}
              </p>
            </>
          )}
        </div>
      </div>
    </>
  );
}
