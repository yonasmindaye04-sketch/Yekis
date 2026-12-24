import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType } from "react";
import {
  MessageSquare,
  Bot,
  User,
  UserRoundCheck,
  StickyNote,
  Paperclip,
  Send,
  Smile,
  MoreHorizontal,
  ShieldCheck,
  ShieldAlert,
  CircleDot,
  Clock,
  PanelRightClose,
  PanelRightOpen,
  CheckCircle2,
  XCircle,
  Wrench,
  FileText,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Phone,
  Mail,
  Globe,
  Flag,
  Tag,
  Copy,
  ThumbsUp,
  ThumbsDown,
  RotateCcw,
  Inbox,
  ListFilter,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Avatar,
  Badge,
  Button,
  Divider,
  EmptyState,
  Input,
  SearchInput,
  Select,
  Switch,
  Tabs,
  Textarea,
  Tooltip,
  type Tone,
} from "../components/Shared";
import { ErrorState, InlineError, InlineNotice, LoadingState } from "../components/DataState";
import { PageHeader } from "../components/layout/Primitives";
import { useSupportAction, useSupportResource } from "../api/hooks";
import {
  supportApi,
  type ConversationChannel,
  type ConversationDetailResponse,
  type ConversationListResponse,
  type ConversationMetaResponse,
  type ConversationPriority,
  type ConversationStatus,
  type ConversationView,
  type MessageView,
  type TeamMemberView,
} from "../api/controlPlane";
import { formatDateTime, formatRelative, formatTime } from "../utils/format";

const priorityTone: Record<string, Tone> = {
  urgent: "danger",
  high: "warning",
  normal: "info",
  low: "neutral",
};

const statusTone: Record<string, Tone> = {
  open: "accent",
  pending: "warning",
  escalated: "danger",
  resolved: "neutral",
};

const statusLabel: Record<string, string> = {
  open: "Open",
  pending: "Pending",
  escalated: "Escalated",
  resolved: "Resolved",
};

const channelIcon: Record<string, ComponentType<{ className?: string }>> = {
  chat: MessageSquare,
  email: Mail,
  phone: Phone,
  api: Globe,
};

const PAGE_SIZE = 25;

interface ConversationMetaPatch {
  priority?: ConversationPriority;
  tags?: string[];
  topic?: string | null;
  channel?: ConversationChannel;
  aiEnabled?: boolean;
  summary?: string | null;
}

/** Backend listConversations returns `items`; shared type names it `conversations`. */
function conversationRows(data: ConversationListResponse | null): ConversationView[] {
  if (!data) return [];
  const raw = data as unknown as {
    conversations?: ConversationView[];
    items?: ConversationView[];
  };
  return raw.conversations ?? raw.items ?? [];
}

export function ConversationsScreen() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [assignment, setAssignment] = useState("all");
  const [sort, setSort] = useState("updated");
  const [page, setPage] = useState(1);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobilePanel, setMobilePanel] = useState<"list" | "thread" | "context">("list");
  const [draft, setDraft] = useState("");
  const [noteMode, setNoteMode] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, debouncedQuery, assignment, sort]);

  const list = useSupportResource(
    () =>
      supportApi.conversations({
        status: statusFilter,
        q: debouncedQuery || undefined,
        assignment: assignment === "all" ? undefined : assignment,
        sort,
        page,
        limit: PAGE_SIZE,
      }),
    [statusFilter, debouncedQuery, assignment, sort, page],
  );

  const meta = useSupportResource(() => supportApi.conversationMeta(), []);

  const detail = useSupportResource<ConversationDetailResponse | null>(
    () => (selectedId ? supportApi.conversation(selectedId) : Promise.resolve(null)),
    [selectedId],
  );

  const replyAction = useSupportAction(supportApi.replyConversation);
  const statusAction = useSupportAction(supportApi.setConversationStatus);
  const assignAction = useSupportAction(supportApi.assignConversation);
  const metaAction = useSupportAction(supportApi.updateConversationMeta);

  const rows = useMemo(() => conversationRows(list.data), [list.data]);

  useEffect(() => {
    if (!list.data) return;
    if (selectedId && rows.some((conversation) => conversation.id === selectedId)) return;
    setSelectedId(rows[0]?.id ?? null);
  }, [list.data, rows, selectedId]);

  useEffect(() => {
    setDraft("");
    setNoteMode(false);
    setNotice(null);
    replyAction.clearError();
    statusAction.clearError();
    assignAction.clearError();
    metaAction.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const matchingDetail =
    detail.data && detail.data.conversation.id === selectedId ? detail.data : null;
  const active =
    matchingDetail?.conversation ??
    rows.find((conversation) => conversation.id === selectedId) ??
    null;
  const activeMessages: MessageView[] = matchingDetail?.messages ?? [];
  const activeLoading = detail.loading && !matchingDetail;
  const detailError = !matchingDetail ? detail.error : null;

  const assignees: TeamMemberView[] =
    matchingDetail?.assignees ?? meta.data?.assignees ?? [];

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [selectedId, activeMessages.length]);

  const counts = list.data?.counts;
  // Backend returns counts keyed `all`; the shared type names that total.
  const countRows = counts as unknown as Record<string, number | undefined> | undefined;
  const countFor = (id: string): number | undefined => {
    if (!countRows) return undefined;
    if (id === "all") return countRows.all ?? countRows.total;
    const value = countRows[id];
    return typeof value === "number" ? value : undefined;
  };
  const total = list.data?.total ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activeCount =
    counts && typeof counts.open === "number"
      ? (counts.open ?? 0) + (counts.pending ?? 0) + (counts.escalated ?? 0)
      : null;

  const refreshAll = () => {
    list.refetch();
    detail.refetch();
  };

  const openConversation = (id: string) => {
    setSelectedId(id);
    setMobilePanel("thread");
  };

  const resetFilters = () => {
    setQuery("");
    setDebouncedQuery("");
    setStatusFilter("all");
    setAssignment("all");
    setSort("updated");
    setPage(1);
  };

  const sendReply = async () => {
    const body = draft.trim();
    if (!body || !selectedId) return;
    setNotice(null);
    const result = await replyAction.run(selectedId, body, noteMode);
    if (!result) return;
    setDraft("");
    setNotice(noteMode ? "Internal note added." : "Reply sent.");
    refreshAll();
  };

  const changeStatus = async (status: ConversationStatus) => {
    if (!active) return;
    setNotice(null);
    const result = await statusAction.run(active.id, status);
    if (!result) return;
    setNotice(`Status updated to ${statusLabel[status] ?? status}.`);
    refreshAll();
  };

  const changeAssignee = async (staffId: string) => {
    if (!active) return;
    setNotice(null);
    const result = await assignAction.run(active.id, staffId || null);
    if (!result) return;
    setNotice(staffId ? "Assignee updated." : "Conversation unassigned.");
    refreshAll();
  };

  const patchMeta = async (patch: ConversationMetaPatch): Promise<boolean> => {
    if (!active) return false;
    setNotice(null);
    const result = await metaAction.run(active.id, patch);
    if (!result) return false;
    setNotice("Conversation details saved.");
    refreshAll();
    return true;
  };

  return (
    <div className="flex h-[calc(100vh-3.5rem)] min-h-0 flex-col">
      <PageHeader
        className="shrink-0"
        title="Conversations"
        description="Read, reply and resolve every AI and human support thread, with full customer context."
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--tx-tertiary)]">
          <span className="tabular-nums">
            {activeCount !== null ? `${activeCount} active` : "-"}
          </span>
          <span className="text-[var(--bd-strong)]">·</span>
          <span className="tabular-nums">
            {counts?.escalated ?? 0} escalated
          </span>
          <span className="text-[var(--bd-strong)]">·</span>
          <span>Replies are reviewed against policy before sending</span>
        </div>
      </PageHeader>
      <div className="flex min-h-0 flex-1 border-t border-[var(--bd-default)]">
      {/* --------------------------- LEFT: INBOX --------------------------- */}
      <aside
        className={cn(
          "flex min-h-0 w-full shrink-0 flex-col border-r border-[var(--bd-default)] bg-[var(--bg-surface)] md:w-[300px] lg:w-[320px]",
          mobilePanel === "list" ? "flex" : "hidden md:flex",
        )}
      >
        <div className="shrink-0 space-y-2.5 border-b border-[var(--bd-subtle)] p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[13.5px] font-semibold text-[var(--tx-primary)]">Inbox</h2>
              <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                {activeCount !== null
                  ? `${activeCount} active · ${counts?.escalated ?? 0} escalated`
                  : "-"}
              </p>
            </div>
            <Tooltip label="Refresh conversations">
              <button
                type="button"
                onClick={() => list.refetch()}
                aria-label="Refresh conversations"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)]"
              >
                <ListFilter className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>

          <SearchInput
            placeholder="Search conversations…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(
              [
                { id: "all", label: "All" },
                { id: "open", label: "Open" },
                { id: "escalated", label: "Escalated" },
                { id: "pending", label: "Pending" },
                { id: "resolved", label: "Resolved" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={cn(
                  "shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors",
                  statusFilter === f.id
                    ? "bg-[var(--ac-soft)] text-[var(--ac-text)]"
                    : "text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {f.label}
                <span className="ml-1 tabular-nums opacity-70">{countFor(f.id) ?? "-"}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Filter by assignment"
              value={assignment}
              onChange={(e) => setAssignment(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-1.5 text-[11px] text-[var(--tx-secondary)] focus:border-[var(--ac-primary)] focus:outline-none"
            >
              <option value="all">All assignments</option>
              <option value="mine">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
            </select>
            <select
              aria-label="Sort conversations"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-1.5 text-[11px] text-[var(--tx-secondary)] focus:border-[var(--ac-primary)] focus:outline-none"
            >
              <option value="updated">Newest activity</option>
              <option value="oldest">Oldest activity</option>
              <option value="waiting">Waiting longest</option>
            </select>
          </div>
        </div>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          {list.loading && !list.data ? (
            <LoadingState label="Loading conversations..." rows={4} />
          ) : list.error && !list.data ? (
            <div className="p-2">
              <ErrorState
                title="Could not load conversations"
                message={list.error}
                onRetry={list.refetch}
              />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              compact
              icon={<Inbox className="h-5 w-5" />}
              title="No conversations match"
              description="Adjust your search or status filter."
              action={
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset filters
                </Button>
              }
            />
          ) : (
            <>
              {list.error && (
                <div className="px-3 py-2">
                  <InlineError message={list.error} />
                </div>
              )}
              <ul className="divide-y divide-[var(--bd-subtle)]">
                {rows.map((c) => {
                  const isActive = c.id === selectedId;
                  const ChIcon = channelIcon[c.channel] ?? MessageSquare;
                  return (
                    <li key={c.id}>
                      <div
                        className={cn(
                          "group relative cursor-pointer px-3 py-2.5 transition-colors",
                          isActive
                            ? "bg-[var(--ac-soft)]"
                            : "hover:bg-[var(--bd-subtle)]",
                        )}
                        onClick={() => openConversation(c.id)}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-0 h-full w-[2.5px] bg-[var(--ac-primary)]" />
                        )}
                        <div className="flex items-start gap-2.5">
                          <span className="relative mt-0.5 shrink-0">
                            <Avatar name={c.customer || "-"} size={30} />
                            {c.unread > 0 && (
                              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--ac-primary)] px-1 text-[9.5px] font-bold text-[var(--ac-primary-fg)] ring-2 ring-[var(--bg-surface)]">
                                {c.unread}
                              </span>
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "truncate text-[12.5px] font-medium",
                                  c.unread > 0
                                    ? "text-[var(--tx-primary)]"
                                    : "text-[var(--tx-secondary)]",
                                )}
                              >
                                {c.customer || "-"}
                              </span>
                              {c.priority === "urgent" && (
                                <Flag className="h-3 w-3 shrink-0 text-[var(--st-danger)]" />
                              )}
                              {c.priority === "high" && (
                                <Flag className="h-3 w-3 shrink-0 text-[var(--st-warning)]" />
                              )}
                              <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                                {formatTime(c.updatedAt)}
                              </span>
                            </div>

                            <p
                              className={cn(
                                "mt-0.5 truncate text-[12px]",
                                c.unread > 0
                                  ? "font-medium text-[var(--tx-primary)]"
                                  : "text-[var(--tx-secondary)]",
                              )}
                            >
                              {c.subject || "-"}
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                              {c.preview || "-"}
                            </p>

                            <div className="mt-1.5 flex items-center gap-1.5">
                              <Badge tone={statusTone[c.status] ?? "neutral"} dot>
                                {statusLabel[c.status] ?? c.status}
                              </Badge>
                              {c.resolvedBy === "ai" && (
                                <Badge tone="accent">
                                  <Bot className="mr-0.5 h-3 w-3" />
                                  AI
                                </Badge>
                              )}
                              {c.assignee && (
                                <Badge tone="purple">{c.assignee.split(" ")[0]}</Badge>
                              )}
                              <span className="ml-auto flex items-center gap-1 text-[10.5px] text-[var(--tx-disabled)]">
                                <ChIcon className="h-3 w-3" />
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {list.data && total > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--bd-subtle)] px-3 py-2 text-[11px] text-[var(--tx-tertiary)]">
            <span className="tabular-nums">{total} total</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bd-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={page >= totalPages}
                onClick={() => setPage((value) => value + 1)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md hover:bg-[var(--bd-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* -------------------------- CENTER: THREAD ------------------------- */}
      <section
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-app)]",
          mobilePanel === "thread" ? "flex" : "hidden md:flex",
        )}
      >
        {!active ? (
          selectedId && activeLoading ? (
            <LoadingState label="Loading conversation..." rows={4} />
          ) : detailError ? (
            <ErrorState
              title="Could not load conversation"
              message={detailError}
              onRetry={detail.refetch}
            />
          ) : !selectedId && list.loading && !list.data ? (
            <LoadingState label="Loading conversations..." rows={4} />
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <EmptyState
                icon={<MessageSquare className="h-5 w-5" />}
                title="Select a conversation"
                description="Choose a conversation from the inbox to read and reply."
              />
            </div>
          )
        ) : (
          <>
            {/* thread header */}
            <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--bd-default)] bg-[var(--bg-surface)] px-3 py-2.5 sm:px-4">
              <button
                type="button"
                onClick={() => setMobilePanel("list")}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] text-[var(--tx-secondary)] hover:bg-[var(--bd-subtle)] md:hidden"
              >
                <ChevronDown className="h-3.5 w-3.5 rotate-90" />
                Inbox
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[13.5px] font-semibold text-[var(--tx-primary)]">
                    {active.subject || "-"}
                  </h2>
                  <Badge tone={statusTone[active.status] ?? "neutral"} dot>
                    {statusLabel[active.status] ?? active.status}
                  </Badge>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[var(--tx-tertiary)]">
                  <span className="font-mono text-[11px]">{active.id}</span>
                  <span className="text-[var(--tx-disabled)]">·</span>
                  <span>{active.customer || "-"}</span>
                  <span className="text-[var(--tx-disabled)]">·</span>
                  <span>{active.company ?? "-"}</span>
                  <span className="text-[var(--tx-disabled)]">·</span>
                  <span className="inline-flex items-center gap-1">
                    {(() => {
                      const I = channelIcon[active.channel] ?? MessageSquare;
                      return <I className="h-3 w-3" />;
                    })()}
                    {active.channel || "-"}
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Badge tone={priorityTone[active.priority] ?? "neutral"}>
                  {active.priority ?? "-"}
                </Badge>
                {active.slaDue && (
                  <Badge tone={isOverdue(active.slaDue) ? "danger" : "warning"}>
                    <Clock className="mr-1 h-3 w-3" />
                    SLA {formatDateTime(active.slaDue)}
                  </Badge>
                )}
                <Divider vertical className="mx-1 h-5" />
                <Tooltip label={rightOpen ? "Hide context panel" : "Show context panel"}>
                  <button
                    type="button"
                    onClick={() => setRightOpen((v) => !v)}
                    aria-label={rightOpen ? "Hide context panel" : "Show context panel"}
                    className="hidden h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)] lg:inline-flex"
                  >
                    {rightOpen ? (
                      <PanelRightClose className="h-4 w-4" />
                    ) : (
                      <PanelRightOpen className="h-4 w-4" />
                    )}
                  </button>
                </Tooltip>
                <Tooltip label="Refresh conversation">
                  <button
                    type="button"
                    onClick={() => {
                      detail.refetch();
                      list.refetch();
                    }}
                    aria-label="Refresh conversation"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </Tooltip>
                <Button
                  variant="secondary"
                  size="sm"
                  className="lg:hidden"
                  onClick={() => setMobilePanel("context")}
                  iconRight={<PanelRightOpen className="h-3.5 w-3.5" />}
                >
                  Context
                </Button>
              </div>
            </header>

            {/* assignment bar */}
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] bg-[var(--bg-inset)] px-3 py-2 sm:px-4">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--tx-tertiary)]">
                <UserRoundCheck className="h-3.5 w-3.5" />
                Assigned to
              </span>
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2 py-1">
                <User className="h-3.5 w-3.5 text-[var(--st-purple)]" />
                <span className="text-[12px] font-medium text-[var(--tx-primary)]">
                  {active.assignee ?? "Unassigned"}
                </span>
              </div>
              <select
                aria-label="Assign conversation"
                value={active.assigneeId ?? ""}
                disabled={assignAction.pending || assignees.length === 0}
                onChange={(e) => void changeAssignee(e.target.value)}
                className="h-7 rounded-md border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--tx-secondary)] focus:border-[var(--ac-primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                <option value="">Unassigned</option>
                {active.assigneeId && !assignees.some((m) => m.id === active.assigneeId) && (
                  <option value={active.assigneeId}>
                    {active.assignee ?? active.assigneeId}
                  </option>
                )}
                {assignees.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
              <Divider vertical className="hidden h-4 sm:block" />
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--tx-tertiary)]">
                <Tag className="h-3.5 w-3.5" />
                {active.tags.length > 0 ? (
                  active.tags.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-[var(--bd-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--tx-secondary)]"
                    >
                      {t}
                    </span>
                  ))
                ) : (
                  <span className="text-[10.5px] text-[var(--tx-disabled)]">No tags</span>
                )}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <select
                  aria-label="Change status"
                  value={active.status}
                  disabled={statusAction.pending || !meta.data?.statuses?.length}
                  onChange={(e) => void changeStatus(e.target.value as ConversationStatus)}
                  className="h-7 rounded-md border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--tx-secondary)] focus:border-[var(--ac-primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {(meta.data?.statuses ?? [active.status]).map((status) => (
                    <option key={status} value={status}>
                      {statusLabel[status] ?? status}
                    </option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<RotateCcw className="h-3 w-3" />}
                  disabled={statusAction.pending || active.status === "resolved"}
                  onClick={() => void changeStatus("resolved")}
                >
                  Resolve
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<UserRoundCheck className="h-3 w-3" />}
                  disabled={statusAction.pending || active.status === "escalated"}
                  onClick={() => void changeStatus("escalated")}
                >
                  Escalate
                </Button>
              </div>
            </div>

            {(notice || statusAction.error || assignAction.error || replyAction.error) && (
              <div className="shrink-0 space-y-1 border-b border-[var(--bd-subtle)] bg-[var(--bg-surface)] px-3 py-2 sm:px-4">
                <InlineError message={statusAction.error} />
                <InlineError message={assignAction.error} />
                <InlineError message={replyAction.error} />
                <InlineNotice message={notice} />
              </div>
            )}

            {/* message thread */}
            <div ref={threadRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
              <div className="mx-auto max-w-3xl space-y-3">
                <div className="flex items-center gap-3 py-1">
                  <div className="h-px flex-1 bg-[var(--bd-subtle)]" />
                  <span className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[var(--tx-disabled)]">
                    Conversation started {formatDateTime(active.createdAt)}
                  </span>
                  <div className="h-px flex-1 bg-[var(--bd-subtle)]" />
                </div>

                {activeLoading ? (
                  <LoadingState label="Loading messages..." rows={4} />
                ) : detailError ? (
                  <ErrorState
                    title="Could not load conversation"
                    message={detailError}
                    onRetry={detail.refetch}
                  />
                ) : activeMessages.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Inbox className="h-5 w-5" />}
                    title="No messages yet"
                    description="Be the first to reply to this conversation."
                  />
                ) : (
                  activeMessages.map((m) => <MessageBubble key={m.id} m={m} />)
                )}
              </div>
            </div>

            {/* composer */}
            <div className="shrink-0 border-t border-[var(--bd-default)] bg-[var(--bg-surface)] px-3 py-3 sm:px-4">
              <div className="mx-auto max-w-3xl">
                <div
                  className={cn(
                    "rounded-xl border bg-[var(--bg-inset)] transition-colors",
                    noteMode
                      ? "border-[var(--st-warning)]"
                      : "border-[var(--bd-default)] focus-within:border-[var(--ac-primary)]",
                  )}
                >
                  {noteMode && (
                    <div className="flex items-center gap-2 border-b border-[var(--bd-subtle)] px-3 py-1.5">
                      <StickyNote className="h-3.5 w-3.5 text-[var(--st-warning)]" />
                      <span className="text-[11.5px] font-medium text-[var(--st-warning)]">
                        Internal note — not visible to customer
                      </span>
                      <button
                        type="button"
                        onClick={() => setNoteMode(false)}
                        className="ml-auto text-[11px] text-[var(--tx-tertiary)] hover:underline"
                      >
                        Switch to reply
                      </button>
                    </div>
                  )}
                  <Textarea
                    value={draft}
                    disabled={replyAction.pending}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        void sendReply();
                      }
                    }}
                    placeholder={
                      noteMode
                        ? "Add a note for your team…"
                        : `Reply as ${active.assignee ?? "support agent"}…`
                    }
                    className="min-h-[62px] border-0 bg-transparent focus:ring-0 focus:outline-none"
                  />
                  <div className="flex items-center gap-1 border-t border-[var(--bd-subtle)] px-2 py-1.5">
                    <Tooltip label="Attachments are not supported by the API">
                      <button
                        type="button"
                        disabled
                        aria-label="Attachments are not supported by the API"
                        className="inline-flex h-7 w-7 cursor-not-allowed items-center justify-center rounded-md text-[var(--tx-disabled)] opacity-50"
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip label="Saved replies are not available in the API">
                      <button
                        type="button"
                        disabled
                        aria-label="Saved replies are not available in the API"
                        className="inline-flex h-7 w-7 cursor-not-allowed items-center justify-center rounded-md text-[var(--tx-disabled)] opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip label="Emoji picker is not available">
                      <button
                        type="button"
                        disabled
                        aria-label="Emoji picker is not available"
                        className="inline-flex h-7 w-7 cursor-not-allowed items-center justify-center rounded-md text-[var(--tx-disabled)] opacity-50"
                      >
                        <Smile className="h-3.5 w-3.5" />
                      </button>
                    </Tooltip>
                    <div className="ml-auto flex items-center gap-2">
                      <span className="hidden text-[11px] text-[var(--tx-disabled)] sm:inline">
                        Ctrl / ⌘ + Enter to send
                      </span>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={replyAction.pending}
                        icon={noteMode ? <StickyNote className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                        disabled={!draft.trim() || replyAction.pending}
                        onClick={() => void sendReply()}
                      >
                        {noteMode ? "Add note" : "Send"}
                      </Button>
                    </div>
                  </div>
                </div>
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--tx-disabled)]">
                  <ShieldCheck className="h-3 w-3" />
                  Replies are reviewed against policy before sending. Sensitive actions require approval.
                </p>
              </div>
            </div>
          </>
        )}
      </section>

      {/* -------------------------- RIGHT: CONTEXT ------------------------- */}
      {rightOpen && (
        <aside
          className={cn(
            "scroll-thin min-h-0 w-full shrink-0 overflow-y-auto border-l border-[var(--bd-default)] bg-[var(--bg-surface)] xl:w-[336px]",
            mobilePanel === "context"
              ? "fixed inset-y-0 right-0 z-40 xl:static"
              : "hidden xl:block",
          )}
        >
          {mobilePanel === "context" && (
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--bd-default)] bg-[var(--bg-surface)] px-4 py-2.5">
              <span className="text-[13px] font-semibold text-[var(--tx-primary)]">
                Customer context
              </span>
              <button
                type="button"
                onClick={() => setMobilePanel("thread")}
                className="text-[12px] text-[var(--tx-secondary)] hover:underline"
              >
                Back to conversation
              </button>
            </div>
          )}

          {active ? (
            <ContextPanel
              conversation={active}
              messages={activeMessages}
              meta={meta.data}
              metaLoading={meta.loading}
              metaError={meta.error}
              detailMeta={matchingDetail?.meta ?? null}
              onPatch={patchMeta}
              patchPending={metaAction.pending}
              patchError={metaAction.error}
            />
          ) : (
            <div className="p-4 text-[12px] text-[var(--tx-tertiary)]">
              Select a conversation to inspect its context.
            </div>
          )}
        </aside>
      )}
      </div>
    </div>
  );
}

/* ------------------------------ Message bubble ----------------------------- */

function MessageBubble({ m }: { m: MessageView }) {
  const [copied, setCopied] = useState(false);

  const copyAnswer = () => {
    if (!navigator.clipboard) return;
    void navigator.clipboard
      .writeText(m.body)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  if (m.role === "system") {
    return (
      <div className="flex items-center justify-center gap-2 py-1">
        <span className="rounded-full border border-[var(--bd-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--tx-tertiary)]">
          {m.body}
        </span>
      </div>
    );
  }

  if (m.role === "note") {
    return (
      <div className="flex gap-2.5">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--st-warning-soft)] text-[var(--st-warning)]">
          <StickyNote className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1 rounded-xl border border-dashed border-[var(--st-warning)]/40 bg-[var(--st-warning-soft)] px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold text-[var(--st-warning)]">
              Internal note
            </span>
            <span className="text-[10.5px] text-[var(--tx-tertiary)]">{m.author || "-"}</span>
            <span className="ml-auto text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
              {formatTime(m.time)}
            </span>
          </div>
          <p className="mt-1 whitespace-pre-line text-[12.5px] leading-[19px] text-[var(--tx-secondary)]">
            {m.body}
          </p>
        </div>
      </div>
    );
  }

  const isCustomer = m.role === "customer";
  const isAI = m.role === "ai";
  const isHuman = m.role === "agent";
  const sources = m.sources ?? [];
  const tools = m.tools ?? [];

  return (
    <div className={cn("flex gap-2.5", isCustomer ? "flex-row-reverse" : "flex-row")}>
      <span
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
          isAI
            ? "bg-[var(--ac-soft)] text-[var(--ac-text)]"
            : isHuman
              ? "bg-[var(--st-purple-soft)] text-[var(--st-purple)]"
              : "bg-[var(--bd-subtle)] text-[var(--tx-secondary)]",
        )}
      >
        {isAI ? <Bot className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
      </span>

      <div className={cn("min-w-0 max-w-[86%] flex-1", isCustomer && "flex flex-col items-end")}>
        <div className="mb-1 flex items-center gap-2">
          {!isCustomer && (
            <span className="text-[11.5px] font-semibold text-[var(--tx-primary)]">
              {isAI ? "AI assistant" : m.author || (isHuman ? "Agent" : "Support")}
            </span>
          )}
          {isCustomer && (
            <span className="text-[11.5px] font-semibold text-[var(--tx-primary)]">
              Customer
            </span>
          )}
          <span className="text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
            {formatTime(m.time)}
          </span>
        </div>

        <div
          className={cn(
            "rounded-xl px-3 py-2.5",
            isCustomer
              ? "bg-[var(--bg-overlay)] text-[var(--tx-primary)]"
              : isAI
                ? "border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)]"
                : "border border-[var(--st-purple)]/30 bg-[var(--st-purple-soft)] text-[var(--tx-primary)]",
          )}
        >
          <p className="whitespace-pre-line text-[13px] leading-[19px]">{m.body}</p>
        </div>

        {/* sources */}
        {sources.length > 0 && (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
              <FileText className="h-3 w-3" />
              Retrieved evidence
            </div>
            {sources.map((s, index) => {
              const score =
                typeof s.score === "number" && Number.isFinite(s.score) ? s.score : null;
              return (
                <div
                  key={s.id ?? s.title ?? index}
                  className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2 transition-colors hover:border-[var(--bd-strong)]"
                >
                  <div className="flex items-center gap-2">
                    <FileText className="h-3 w-3 shrink-0 text-[var(--tx-tertiary)]" />
                    <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[var(--tx-primary)]">
                      {s.title ?? s.id ?? "Source"}
                    </span>
                    {score !== null && (
                      <Badge tone={score > 0.9 ? "accent" : "neutral"}>
                        {score.toFixed(2)}
                      </Badge>
                    )}
                  </div>
                  {s.excerpt && (
                    <p className="mt-1 line-clamp-2 pl-5 text-[11px] leading-4 text-[var(--tx-tertiary)]">
                      {s.excerpt}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* tool activity */}
        {tools.length > 0 && (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
              <Wrench className="h-3 w-3" />
              Tool activity
            </div>
            {tools.map((t, index) => (
              <div
                key={`${t.name}-${index}`}
                className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
              >
                <div className="flex items-center gap-2">
                  {t.status === "ok" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
                  ) : t.status === "error" ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                  ) : (
                    <CircleDot className="h-3.5 w-3.5 shrink-0 text-[var(--st-info)]" />
                  )}
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--tx-primary)]">
                    {t.name || "-"}
                  </code>
                  <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                    {typeof t.ms === "number" && Number.isFinite(t.ms) ? `${t.ms}ms` : "-"}
                  </span>
                </div>
                <p className="mt-1 pl-5.5 font-mono text-[10.5px] leading-4 text-[var(--tx-tertiary)]">
                  {t.result || "-"}
                </p>
              </div>
            ))}
          </div>
        )}

        {isAI && (
          <div className="mt-1.5 flex items-center gap-1">
            <Tooltip label="Feedback is not available from this API">
              <button
                type="button"
                disabled
                aria-label="Feedback is not available from this API"
                className="inline-flex h-6 w-6 cursor-not-allowed items-center justify-center rounded text-[var(--tx-disabled)] opacity-50"
              >
                <ThumbsUp className="h-3 w-3" />
              </button>
            </Tooltip>
            <Tooltip label="Feedback is not available from this API">
              <button
                type="button"
                disabled
                aria-label="Feedback is not available from this API"
                className="inline-flex h-6 w-6 cursor-not-allowed items-center justify-center rounded text-[var(--tx-disabled)] opacity-50"
              >
                <ThumbsDown className="h-3 w-3" />
              </button>
            </Tooltip>
            <Tooltip label={copied ? "Copied" : "Copy answer"}>
              <button
                type="button"
                onClick={copyAnswer}
                aria-label="Copy answer"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--tx-disabled)] hover:bg-[var(--bd-subtle)]"
              >
                {copied ? (
                  <CheckCircle2 className="h-3 w-3 text-[var(--st-success)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </Tooltip>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Context panel ------------------------------ */

function ContextPanel({
  conversation,
  messages,
  meta,
  metaLoading,
  metaError,
  detailMeta,
  onPatch,
  patchPending,
  patchError,
}: {
  conversation: ConversationView;
  messages: MessageView[];
  meta: ConversationMetaResponse | null;
  metaLoading: boolean;
  metaError: string | null;
  detailMeta: Record<string, unknown> | null;
  onPatch: (patch: ConversationMetaPatch) => Promise<boolean>;
  patchPending: boolean;
  patchError: string | null;
}) {
  const [tab, setTab] = useState("profile");
  const topicRaw = detailMeta ? detailMeta["topic"] : undefined;
  const topic = typeof topicRaw === "string" ? topicRaw : "";
  const summaryRaw = detailMeta ? detailMeta["summary"] : undefined;
  const summary = typeof summaryRaw === "string" ? summaryRaw : "";

  const [priorityDraft, setPriorityDraft] = useState<ConversationPriority>(conversation.priority);
  const [channelDraft, setChannelDraft] = useState<ConversationChannel>(conversation.channel);
  const [aiEnabledDraft, setAiEnabledDraft] = useState(conversation.aiEnabled);
  const [tagsDraft, setTagsDraft] = useState(conversation.tags.join(", "));
  const [summaryDraft, setSummaryDraft] = useState(summary);
  const lastConversationId = useRef(conversation.id);
  const tagsKey = conversation.tags.join(",");

  useEffect(() => {
    setPriorityDraft(conversation.priority);
    setChannelDraft(conversation.channel);
    setAiEnabledDraft(conversation.aiEnabled);
  }, [conversation.id, conversation.priority, conversation.channel, conversation.aiEnabled]);

  useEffect(() => {
    setTagsDraft(conversation.tags.join(", "));
  }, [conversation.id, tagsKey]);

  useEffect(() => {
    if (lastConversationId.current !== conversation.id) {
      lastConversationId.current = conversation.id;
      setSummaryDraft(summary);
    } else if (summary) {
      setSummaryDraft(summary);
    }
  }, [conversation.id, summary]);

  const changePriority = async (value: ConversationPriority) => {
    setPriorityDraft(value);
    const ok = await onPatch({ priority: value });
    if (!ok) setPriorityDraft(conversation.priority);
  };

  const changeChannel = async (value: ConversationChannel) => {
    setChannelDraft(value);
    const ok = await onPatch({ channel: value });
    if (!ok) setChannelDraft(conversation.channel);
  };

  const changeAiEnabled = async (value: boolean) => {
    setAiEnabledDraft(value);
    const ok = await onPatch({ aiEnabled: value });
    if (!ok) setAiEnabledDraft(conversation.aiEnabled);
  };

  const parsedTags = tagsDraft
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  const tagsChanged = parsedTags.join(",") !== conversation.tags.join(",");
  const saveTags = async () => {
    const ok = await onPatch({ tags: parsedTags });
    if (ok) setTagsDraft(parsedTags.join(", "));
  };

  const summaryChanged = summaryDraft.trim() !== summary;
  const saveSummary = async () => {
    const value = summaryDraft.trim();
    const ok = await onPatch({ summary: value ? value : null });
    if (ok) setSummaryDraft(value);
  };

  const sources = messages.flatMap((m) =>
    (m.sources ?? []).map((s, index) => ({
      key: `${m.id}-${index}`,
      title: s.title ?? s.id ?? "Source",
      score: typeof s.score === "number" && Number.isFinite(s.score) ? s.score : null,
      excerpt: s.excerpt ?? "",
      author: m.author ?? "",
    })),
  );

  const toolMap = new Map<string, { key: string; name: string; status: string; ms?: number }>();
  for (const message of messages) {
    for (const tool of message.tools ?? []) {
      const key = `${tool.name}-${tool.status}-${tool.ms ?? ""}`;
      if (!toolMap.has(key)) {
        toolMap.set(key, {
          key,
          name: tool.name,
          status: tool.status,
          ms: tool.ms,
        });
      }
    }
  }
  const tools = Array.from(toolMap.values());

  const contextRows: Array<[string, string]> = [
    ["Conversation ID", conversation.id],
    ["Opened", formatDateTime(conversation.createdAt)],
    ["Updated", formatRelative(conversation.updatedAt)],
    ["Channel", conversation.channel || "-"],
    ["Plan tier", conversation.plan ?? "-"],
    ["Status", statusLabel[conversation.status] ?? conversation.status],
    ["Priority", conversation.priority ?? "-"],
    ["Topic", topic || "-"],
    ["SLA due", conversation.slaDue ? formatDateTime(conversation.slaDue) : "-"],
    ["Resolved", conversation.resolvedAt ? formatDateTime(conversation.resolvedAt) : "-"],
    ["Tags", conversation.tags.length > 0 ? conversation.tags.join(", ") : "-"],
  ];
  const sentimentScore = Number.isFinite(conversation.sentimentScore)
    ? `${conversation.sentimentScore}/100`
    : "-";

  return (
    <div className="divide-y divide-[var(--bd-subtle)]">
      {/* customer profile */}
      <div className="p-4">
        <div className="flex items-start gap-3">
          <Avatar name={conversation.customer || "-"} size={42} square />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-[13.5px] font-semibold text-[var(--tx-primary)]">
                {conversation.customer || "-"}
              </p>
              {conversation.verified ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--ac-text)]" aria-label="Verified identity" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--st-warning)]" aria-label="Identity not verified" />
              )}
            </div>
            <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">
              {conversation.email || "-"}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="info">{conversation.plan ?? "-"}</Badge>
              <Badge tone="neutral">{conversation.company ?? "-"}</Badge>
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-2.5">
          <div>
            <p className="text-[10.5px] text-[var(--tx-tertiary)]">Sentiment</p>
            <p
              className="mt-0.5 text-[12.5px] font-semibold capitalize"
              style={{
                color:
                  conversation.sentiment === "positive"
                    ? "var(--st-success)"
                    : conversation.sentiment === "negative"
                      ? "var(--st-danger)"
                      : "var(--tx-primary)",
              }}
            >
              {conversation.sentiment || "-"}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] text-[var(--tx-tertiary)]">Score</p>
            <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-[var(--tx-primary)]">
              {sentimentScore}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] text-[var(--tx-tertiary)]">Messages</p>
            <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-[var(--tx-primary)]">
              {messages.length}
            </p>
          </div>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: "profile", label: "Context" },
          { id: "knowledge", label: "Knowledge", count: sources.length },
        ]}
        value={tab}
        onChange={setTab}
        className="px-3 pt-2"
      />

      <div className="p-4 pt-3">
        {tab === "profile" && (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                Verification status
              </p>
              <div className="flex items-center gap-2.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2">
                {conversation.verified ? (
                  <>
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ac-text)]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-medium text-[var(--tx-primary)]">
                        Identity verified
                      </p>
                      <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                        {conversation.email || "-"}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--st-warning)]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-medium text-[var(--tx-primary)]">
                        Verification pending
                      </p>
                      <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                        {conversation.email || "-"}
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                Conversation context
              </p>
              <dl className="space-y-1.5">
                {contextRows.map(([k, v]) => (
                  <div key={k} className="flex items-baseline gap-2 text-[11.5px]">
                    <dt className="w-[86px] shrink-0 text-[var(--tx-tertiary)]">{k}</dt>
                    <dd className="min-w-0 flex-1 truncate text-[var(--tx-primary)]">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {conversation.escalationReason && (
              <div>
                <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                  Escalation reason
                </p>
                <div className="rounded-lg border border-[var(--st-danger)]/30 bg-[var(--st-danger-soft)] p-2.5">
                  <p className="text-[11.5px] leading-[17px] text-[var(--tx-secondary)]">
                    {conversation.escalationReason}
                  </p>
                </div>
              </div>
            )}

            <div>
              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                Conversation settings
              </p>
              {metaLoading && !meta && (
                <p className="mb-2 text-[11px] text-[var(--tx-tertiary)]">Loading options…</p>
              )}
              <InlineError message={metaError} />
              <InlineError message={patchError} />
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--tx-tertiary)]">Priority</span>
                  <Select
                    aria-label="Priority"
                    value={priorityDraft}
                    disabled={patchPending || !meta?.priorities.length}
                    onChange={(e) => void changePriority(e.target.value as ConversationPriority)}
                  >
                    {(meta?.priorities ?? [conversation.priority]).map((priority) => (
                      <option key={priority} value={priority}>
                        {priority}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--tx-tertiary)]">Channel</span>
                  <Select
                    aria-label="Channel"
                    value={channelDraft}
                    disabled={patchPending || !meta?.channels.length}
                    onChange={(e) => void changeChannel(e.target.value as ConversationChannel)}
                  >
                    {(meta?.channels ?? [conversation.channel]).map((channel) => (
                      <option key={channel} value={channel}>
                        {channel}
                      </option>
                    ))}
                  </Select>
                </label>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-medium text-[var(--tx-primary)]">
                      AI assistant
                    </p>
                    <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                      {aiEnabledDraft ? "Enabled for this conversation" : "Paused for this conversation"}
                    </p>
                  </div>
                  <Switch
                    checked={aiEnabledDraft}
                    disabled={patchPending}
                    label="AI assistant enabled"
                    onChange={(value) => void changeAiEnabled(value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] text-[var(--tx-tertiary)]">Tags (comma separated)</span>
                  <Input
                    aria-label="Tags"
                    value={tagsDraft}
                    disabled={patchPending}
                    onChange={(e) => setTagsDraft(e.target.value)}
                    placeholder="billing, urgent"
                  />
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={patchPending || !tagsChanged}
                    onClick={() => void saveTags()}
                  >
                    Save tags
                  </Button>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] text-[var(--tx-tertiary)]">Summary</span>
                  <Textarea
                    aria-label="Summary"
                    value={summaryDraft}
                    disabled={patchPending}
                    onChange={(e) => setSummaryDraft(e.target.value)}
                    placeholder="Add an internal summary…"
                    className="min-h-[72px]"
                  />
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={patchPending || !summaryChanged}
                    onClick={() => void saveSummary()}
                  >
                    Save summary
                  </Button>
                  {!detailMeta && (
                    <p className="text-[10.5px] leading-4 text-[var(--tx-disabled)]">
                      The current summary is not returned by the API; saving replaces it.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div>
              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                Agent actions
              </p>
              {tools.length === 0 ? (
                <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                  No tool activity recorded for this conversation.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {tools.map((tool) => (
                    <div
                      key={tool.key}
                      className="flex items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-1.5"
                    >
                      {tool.status === "ok" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
                      ) : tool.status === "error" ? (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                      ) : (
                        <CircleDot className="h-3.5 w-3.5 shrink-0 text-[var(--st-info)]" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-primary)]">
                        {tool.name || "-"}
                      </span>
                      <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                        {typeof tool.ms === "number" && Number.isFinite(tool.ms)
                          ? `${tool.ms}ms`
                          : "-"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "knowledge" && (
          <div className="space-y-2">
            <p className="text-[11.5px] leading-[17px] text-[var(--tx-tertiary)]">
              Sources the agent retrieved for this conversation. Lower relevance scores indicate
              retrieval gaps worth fixing.
            </p>
            {sources.length === 0 ? (
              <EmptyState
                compact
                icon={<FileText className="h-5 w-5" />}
                title="No retrieved sources"
                description="Knowledge sources cited in this conversation will appear here."
              />
            ) : (
              sources.map((source) => (
                <div
                  key={source.key}
                  className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-2.5"
                >
                  <div className="flex items-start gap-2">
                    <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tx-tertiary)]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11.5px] font-medium leading-4 text-[var(--tx-primary)]">
                        {source.title}
                      </p>
                      {source.excerpt && (
                        <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-4 text-[var(--tx-tertiary)]">
                          {source.excerpt}
                        </p>
                      )}
                    </div>
                    {source.score !== null && (
                      <Badge
                        tone={
                          source.score > 0.85
                            ? "accent"
                            : source.score > 0.6
                              ? "warning"
                              : "danger"
                        }
                      >
                        {source.score.toFixed(2)}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] text-[var(--st-success)]">
                    <CheckCircle2 className="h-3 w-3" />
                    {source.author ? `Attached to ${source.author}` : "Attached to a reply"}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------- Helpers --------------------------------- */

function isOverdue(value: string | null): boolean {
  if (!value) return false;
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time < Date.now();
}
