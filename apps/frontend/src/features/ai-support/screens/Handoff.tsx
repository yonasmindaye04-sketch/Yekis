import { useEffect, useMemo, useState } from "react";
import {
  UserRoundCheck,
  AlertTriangle,
  CheckCircle2,
  Wrench,
  Send,
  Flag,
  ShieldCheck,
  Timer,
  Sparkles,
  XCircle,
  FileText,
  ClipboardList,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  SearchInput,
  Tabs,
  Textarea,
  type Tone,
} from "../components/Shared";
import { PageHeader, StatCard } from "../components/layout/Primitives";
import { ErrorState, InlineError, InlineNotice, LoadingState } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import {
  supportApi,
  type ConversationDetailResponse,
  type ConversationPriority,
  type ConversationStatus,
  type HandoffItem,
  type MessageView,
  type TeamMemberView,
} from "../api/controlPlane";
import { formatRelative, formatTime } from "../utils/format";

const priorityTone: Record<string, Tone> = {
  urgent: "danger",
  high: "warning",
  normal: "info",
  low: "neutral",
};

interface HandoffStats {
  pending: number;
  assigned: number;
  resolved: number;
  medianWaitMinutes: number | null;
  slaCompliancePct: number | null;
  breached: number;
  onlineStaff: number;
  totalStaff: number;
}

type HandoffItemView = {
  id: string;
  conversationId: string;
  customer: string;
  company: string | null;
  reason: string;
  category: string;
  priority: ConversationPriority;
  age: string;
  waiting: string;
  sla: string;
  slaMinutes: number;
  slaBreached: boolean;
  summary: string;
  aiActions: string[];
  aiActionDetails: Array<{
    name: string;
    status: "ok" | "error" | "running";
    latencyMs: number;
  }>;
  unverified: boolean;
  status: ConversationStatus;
  assignedTo: string | null;
  assignedStaffId: string | null;
  createdAt: string;
  updatedAt: string;
  escalatedAt: string | null;
  resolvedAt: string | null;
  resolutionSource: string | null;
  tags: string[];
  subject: string;
  timeline: Array<{ title: string; meta: string; tone: string; at: string }>;
};

export function HandoffScreen() {
  const [tab, setTab] = useState("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [showTeam, setShowTeam] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const list = useSupportResource(
    () => supportApi.handoff({ tab, q: debouncedQuery || undefined }),
    [tab, debouncedQuery],
  );

  const detail = useSupportResource<{ item: HandoffItem } | null>(
    () => (selectedId ? supportApi.handoffItem(selectedId) : Promise.resolve(null)),
    [selectedId],
  );

  const conversationDetail = useSupportResource<ConversationDetailResponse | null>(
    () => (selectedId ? supportApi.conversation(selectedId) : Promise.resolve(null)),
    [selectedId],
  );

  const claimAction = useSupportAction(supportApi.claimNextHandoff);
  const assignAction = useSupportAction(supportApi.assignHandoff);
  const resolveAction = useSupportAction(supportApi.resolveHandoff);
  const noteAction = useSupportAction(supportApi.addHandoffNote);

  const rows = useMemo(
    () => (list.data?.items ?? []) as unknown as HandoffItemView[],
    [list.data],
  );

  const team = useMemo<TeamMemberView[]>(() => {
    const raw = list.data?.team ?? list.data?.assignees ?? [];
    return Array.isArray(raw) ? raw : [];
  }, [list.data]);

  const stats = (list.data?.stats as HandoffStats | undefined) ?? null;

  useEffect(() => {
    if (!list.data) return;
    if (selectedId && rows.some((item) => item.id === selectedId)) return;
    setSelectedId(rows[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  useEffect(() => {
    setNote("");
    claimAction.clearError();
    assignAction.clearError();
    resolveAction.clearError();
    noteAction.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const matchingDetail =
    detail.data && detail.data.item.id === selectedId
      ? (detail.data.item as unknown as HandoffItemView)
      : null;
  const matchingConversation =
    conversationDetail.data && conversationDetail.data.conversation.id === selectedId
      ? conversationDetail.data
      : null;
  const active = matchingDetail ?? rows.find((item) => item.id === selectedId) ?? null;
  const activeMessages = matchingConversation?.messages ?? [];
  const messagesLoading = conversationDetail.loading && !matchingConversation;
  const messagesError = !matchingConversation ? conversationDetail.error : null;

  const actionDetails =
    active && Array.isArray(active.aiActionDetails) ? active.aiActionDetails : [];
  const fallbackActions =
    active && Array.isArray(active.aiActions) && actionDetails.length === 0
      ? active.aiActions.map((name) => ({ name, status: null, latencyMs: null }))
      : [];
  const actions: Array<{ name: string; status: string | null; latencyMs: number | null }> =
    actionDetails.length > 0 ? actionDetails : fallbackActions;
  const timeline = active && Array.isArray(active.timeline) ? active.timeline : [];

  const countFor = (key: string): number | undefined => {
    const value = list.data?.counts?.[key];
    return typeof value === "number" ? value : undefined;
  };

  const refreshAll = () => {
    list.refetch();
    if (selectedId) {
      detail.refetch();
      conversationDetail.refetch();
    }
  };

  const claimNext = async () => {
    setNotice(null);
    const result = await claimAction.run();
    if (!result) return;
    const claimed = result.item ?? result.claimed ?? null;
    if (!claimed) {
      setNotice("No pending escalations are available to claim.");
      list.refetch();
      return;
    }
    if (tab === "resolved") setTab("pending");
    setSelectedId(claimed.id);
    setNotice("Case claimed for review.");
    list.refetch();
    if (claimed.id === selectedId) {
      detail.refetch();
      conversationDetail.refetch();
    }
  };

  const assignTo = async (staffId: string) => {
    if (!active) return;
    setNotice(null);
    const result = await assignAction.run(active.id, staffId);
    if (!result) return;
    setNotice("Case assigned.");
    refreshAll();
  };

  const saveNote = async () => {
    const text = note.trim();
    if (!active || !text) return;
    setNotice(null);
    const result = await noteAction.run(active.id, text);
    if (!result) return;
    setNote("");
    setNotice("Internal note saved.");
    refreshAll();
  };

  const resolveCase = async () => {
    if (!active) return;
    setNotice(null);
    const result = await resolveAction.run(active.id, note.trim() || undefined);
    if (!result) return;
    setNote("");
    setNotice("Case marked resolved.");
    list.refetch();
    detail.refetch();
    conversationDetail.refetch();
  };

  const hasBanner =
    Boolean(
      claimAction.error ||
        assignAction.error ||
        resolveAction.error ||
        noteAction.error ||
        detail.error ||
        notice,
    );

  return (
    <div className="pb-12">
      <PageHeader
        title="Human Handoff"
        description="Cases the AI could not close alone — with context, prior actions and a clear path to resolution."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              aria-expanded={showTeam}
              onClick={() => setShowTeam((value) => !value)}
            >
              Team workload
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<UserRoundCheck className="h-3.5 w-3.5" />}
              loading={claimAction.pending}
              disabled={claimAction.pending}
              onClick={() => void claimNext()}
            >
              Claim next case
            </Button>
          </>
        }
      />

      {hasBanner && (
        <div className="px-4 pt-4 sm:px-6">
          <Card className="space-y-1">
            <InlineError message={claimAction.error} />
            <InlineError message={assignAction.error} />
            <InlineError message={resolveAction.error} />
            <InlineError message={noteAction.error} />
            <InlineError message={detail.error} />
            <InlineNotice message={notice} />
          </Card>
        </div>
      )}

      <div className="px-4 pt-4 sm:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Pending escalations"
            value={stats ? stats.pending : "-"}
            tone="danger"
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            footnote={stats ? `${stats.breached} SLA breached` : undefined}
          />
          <StatCard
            label="Median wait time"
            value={stats?.medianWaitMinutes ?? "-"}
            unit={stats?.medianWaitMinutes != null ? "min" : undefined}
            tone="warning"
            icon={<Timer className="h-3.5 w-3.5" />}
            footnote="Across pending escalations"
          />
          <StatCard
            label="SLA compliance"
            value={
              stats?.slaCompliancePct != null ? stats.slaCompliancePct.toFixed(1) : "-"
            }
            unit={stats?.slaCompliancePct != null ? "%" : undefined}
            tone="success"
            icon={<ShieldCheck className="h-3.5 w-3.5" />}
            footnote={stats ? `${stats.breached} breached` : undefined}
          />
          <StatCard
            label="Agent capacity"
            value={stats ? `${stats.onlineStaff} / ${stats.totalStaff}` : "-"}
            tone="accent"
            icon={<UserRoundCheck className="h-3.5 w-3.5" />}
            footnote="Support staff online now"
          />
        </div>
      </div>

      {showTeam && (
        <div className="px-4 pt-4 sm:px-6">
          <Card padded={false} className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-3 py-2">
              <p className="text-[12px] font-semibold text-[var(--tx-primary)]">Team workload</p>
              <p className="text-[11px] text-[var(--tx-tertiary)]">
                {team.length} support staff
              </p>
            </div>
            {team.length === 0 ? (
              <p className="px-3 py-3 text-[12px] text-[var(--tx-tertiary)]">
                No support team members found.
              </p>
            ) : (
              <ul className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
                {team.map((member) => (
                  <li
                    key={member.id}
                    className="flex items-center gap-2.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
                  >
                    <Avatar name={member.name} size={28} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-[var(--tx-primary)]">
                        {member.name}
                      </p>
                      <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                        {member.role} · {member.load} open · {member.status}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-[320px_1fr]">
        {/* ---------------------------- QUEUE LIST ---------------------------- */}
        <Card padded={false} className="overflow-hidden">
          <div className="space-y-2.5 border-b border-[var(--bd-subtle)] p-3">
            <Tabs
              tabs={[
                { id: "pending", label: "Pending", count: countFor("pending") },
                { id: "assigned", label: "Assigned", count: countFor("assigned") },
                { id: "resolved", label: "Resolved", count: countFor("resolved") },
              ]}
              value={tab}
              onChange={setTab}
              size="sm"
            />
            <SearchInput
              placeholder="Search escalations…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {list.loading && !list.data ? (
            <LoadingState label="Loading handoff queue..." rows={3} />
          ) : list.error && !list.data ? (
            <ErrorState
              title="Could not load handoff queue"
              message={list.error}
              onRetry={list.refetch}
            />
          ) : rows.length === 0 ? (
            <EmptyState
              compact
              icon={<CheckCircle2 className="h-5 w-5" />}
              title={debouncedQuery ? "No cases match" : "Queue is clear"}
              description={
                debouncedQuery
                  ? "Try a different search term."
                  : tab === "resolved"
                    ? "Resolved escalations will appear here."
                    : tab === "assigned"
                      ? "Escalations assigned to a team member will appear here."
                      : "No escalations are waiting for a human right now."
              }
            />
          ) : (
            <>
              {list.error && (
                <div className="px-3 py-2">
                  <InlineError message={list.error} />
                </div>
              )}
              <ul className="scroll-thin max-h-[560px] divide-y divide-[var(--bd-subtle)] overflow-y-auto">
                {rows.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(e.id)}
                      className={cn(
                        "relative w-full px-3 py-3 text-left transition-colors",
                        active?.id === e.id
                          ? "bg-[var(--ac-soft)]"
                          : "hover:bg-[var(--bd-subtle)]",
                      )}
                    >
                      {active?.id === e.id && (
                        <span className="absolute left-0 top-0 h-full w-[2.5px] bg-[var(--ac-primary)]" />
                      )}
                      <div className="flex items-start gap-2.5">
                        <span
                          className={cn(
                            "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                            e.priority === "urgent"
                              ? "bg-[var(--st-danger-soft)] text-[var(--st-danger)]"
                              : e.priority === "high"
                                ? "bg-[var(--st-warning-soft)] text-[var(--st-warning)]"
                                : "bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]",
                          )}
                        >
                          {e.priority === "urgent" ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : (
                            <Flag className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-semibold text-[var(--tx-primary)]">
                              {e.customer || "-"}
                            </span>
                            <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                              {e.age || "-"}
                            </span>
                          </div>
                          <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">
                            {e.company ?? "-"} · {e.id}
                          </p>
                          <p className="mt-1 line-clamp-2 text-[11.5px] leading-4 text-[var(--tx-secondary)]">
                            {e.reason || "-"}
                          </p>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <Badge tone={priorityTone[e.priority] ?? "neutral"}>
                              {e.priority ?? "-"}
                            </Badge>
                            <Badge tone="neutral">{e.category || "-"}</Badge>
                            <span className="ml-auto inline-flex items-center gap-1 text-[10.5px] tabular-nums text-[var(--tx-tertiary)]">
                              <Timer className="h-3 w-3" />
                              SLA {e.sla || "-"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        {active ? (
          <div className="space-y-4">
            <Card padded={false}>
              {/* case header */}
              <div className="flex flex-wrap items-start gap-3 border-b border-[var(--bd-subtle)] p-4">
                <Avatar name={active.customer || "-"} size={40} square />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--tx-primary)]">
                      {active.customer || "-"}
                    </h2>
                    <Badge tone={priorityTone[active.priority] ?? "neutral"} dot>
                      {active.priority ?? "-"}
                    </Badge>
                    <Badge tone="neutral">{active.category || "-"}</Badge>
                    {active.unverified && (
                      <Badge tone="warning">
                        <ShieldCheck className="mr-1 h-3 w-3" />
                        Unverified
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--tx-tertiary)]">
                    {active.company ?? "-"} · {active.id} · opened{" "}
                    {active.age && active.age !== "—" ? `${active.age} ago` : "-"} · updated{" "}
                    {formatRelative(active.updatedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <div className="text-right">
                    <p className="text-[10.5px] text-[var(--tx-tertiary)]">Waiting</p>
                    <p className="text-[14px] font-semibold tabular-nums text-[var(--tx-primary)]">
                      {active.waiting || "-"}
                    </p>
                  </div>
                  <Divider vertical className="h-8" />
                  <div className="text-right">
                    <p className="text-[10.5px] text-[var(--tx-tertiary)]">SLA target</p>
                    <p
                      className="text-[14px] font-semibold tabular-nums"
                      style={{
                        color:
                          active.slaBreached || active.sla === "Breached"
                            ? "var(--st-danger)"
                            : "var(--tx-primary)",
                      }}
                    >
                      {active.sla || "-"}
                    </p>
                  </div>
                </div>
              </div>

              {/* reason */}
              <div className="border-b border-[var(--bd-subtle)] p-4">
                <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                  Escalation reason
                </p>
                <div className="flex items-start gap-2.5 rounded-lg border border-[var(--st-danger)]/25 bg-[var(--st-danger-soft)] px-3 py-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--st-danger)]" />
                  <p className="text-[12.5px] leading-[18px] text-[var(--tx-primary)]">
                    {active.reason || "-"}
                  </p>
                </div>
              </div>

              {/* summary */}
              <div className="border-b border-[var(--bd-subtle)] p-4">
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                    <Sparkles className="h-3 w-3" />
                  </span>
                  <p className="text-[12px] font-semibold text-[var(--tx-primary)]">
                    Case summary
                  </p>
                </div>
                <p className="text-[12.5px] leading-[19px] text-[var(--tx-secondary)]">
                  {active.summary || "-"}
                </p>
              </div>

              {/* conversation messages */}
              <div className="border-b border-[var(--bd-subtle)] p-4">
                <div className="mb-2.5 flex items-center gap-2">
                  <MessageSquareIcon className="h-3.5 w-3.5 text-[var(--tx-tertiary)]" />
                  <p className="text-[12px] font-semibold text-[var(--tx-primary)]">
                    Conversation messages
                  </p>
                  <span className="text-[11px] text-[var(--tx-tertiary)]">
                    {activeMessages.length} messages
                  </span>
                </div>
                {messagesLoading ? (
                  <LoadingState label="Loading messages..." rows={2} />
                ) : messagesError ? (
                  <ErrorState
                    title="Could not load messages"
                    message={messagesError}
                    onRetry={conversationDetail.refetch}
                  />
                ) : activeMessages.length === 0 ? (
                  <p className="text-[12px] text-[var(--tx-tertiary)]">
                    No messages recorded for this conversation.
                  </p>
                ) : (
                  <div className="scroll-thin max-h-[320px] space-y-2 overflow-y-auto pr-1">
                    {activeMessages.map((m) => (
                      <MessageRow key={m.id} message={m} />
                    ))}
                  </div>
                )}
              </div>

              {/* previous actions */}
              <div className="border-b border-[var(--bd-subtle)] p-4">
                <div className="mb-2.5 flex items-center gap-2">
                  <Wrench className="h-3.5 w-3.5 text-[var(--tx-tertiary)]" />
                  <p className="text-[12px] font-semibold text-[var(--tx-primary)]">
                    Previous agent actions
                  </p>
                  <span className="text-[11px] text-[var(--tx-tertiary)]">
                    {actions.length} tool calls
                  </span>
                </div>
                {actions.length === 0 ? (
                  <p className="text-[12px] text-[var(--tx-tertiary)]">
                    No tool calls recorded for this escalation.
                  </p>
                ) : (
                  <ol className="space-y-1.5">
                    {actions.map((a, i) => (
                      <li
                        key={`${a.name}-${i}`}
                        className="flex items-center gap-2.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bd-subtle)] text-[10px] font-semibold tabular-nums text-[var(--tx-tertiary)]">
                          {i + 1}
                        </span>
                        <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--tx-primary)]">
                          {a.name || "-"}
                        </code>
                        {typeof a.latencyMs === "number" && Number.isFinite(a.latencyMs) && (
                          <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                            {a.latencyMs}ms
                          </span>
                        )}
                        {a.status === "error" ? (
                          <Badge tone="danger">
                            <XCircle className="mr-1 h-3 w-3" />
                            Failed
                          </Badge>
                        ) : a.status === "running" ? (
                          <Badge tone="warning">Running</Badge>
                        ) : a.status === "ok" ? (
                          <Badge tone="success">
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Success
                          </Badge>
                        ) : (
                          <Badge tone="neutral">-</Badge>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              {/* resolution controls */}
              <div className="p-4">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Assign to
                    </p>
                    {team.length === 0 ? (
                      <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                        No support team members available.
                      </p>
                    ) : (
                      <div className="scroll-thin max-h-[240px] space-y-1.5 overflow-y-auto pr-1">
                        {team.map((m) => {
                          const selected = active.assignedStaffId === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={assignAction.pending}
                              onClick={() => void assignTo(m.id)}
                              className={cn(
                                "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                                selected
                                  ? "border-[var(--ac-primary)] bg-[var(--ac-soft)]"
                                  : "border-[var(--bd-default)] bg-[var(--bg-inset)] hover:border-[var(--bd-strong)]",
                              )}
                            >
                              <span className="relative shrink-0">
                                <Avatar name={m.name} size={26} />
                                <span
                                  className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-surface)]"
                                  style={{
                                    background:
                                      m.status === "online"
                                        ? "var(--st-success)"
                                        : m.status === "away"
                                          ? "var(--st-warning)"
                                          : "var(--tx-disabled)",
                                  }}
                                />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-medium text-[var(--tx-primary)]">
                                  {m.name}
                                </span>
                                <span className="block truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                  {m.role}
                                </span>
                              </span>
                              <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--tx-tertiary)]">
                                {selected ? "Assigned · " : ""}
                                {m.load} open
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Internal note
                    </p>
                    <Textarea
                      value={note}
                      disabled={noteAction.pending || resolveAction.pending}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Record what you tried or what the customer told you…"
                      className="min-h-[104px]"
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button
                        variant="primary"
                        size="md"
                        icon={<Send className="h-3.5 w-3.5" />}
                        loading={noteAction.pending}
                        disabled={!note.trim() || noteAction.pending}
                        onClick={() => void saveNote()}
                      >
                        Save note
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                        loading={resolveAction.pending}
                        disabled={resolveAction.pending || active.status === "resolved"}
                        onClick={() => void resolveCase()}
                      >
                        {active.status === "resolved" ? "Resolved" : "Mark resolved"}
                      </Button>
                    </div>
                    <p className="mt-2 text-[11px] text-[var(--tx-disabled)]">
                      Marking resolved closes the case and records a human resolution.
                    </p>
                  </div>
                </div>
              </div>
            </Card>

            {/* handover timeline */}
            <Card>
              <div className="mb-3 flex items-center gap-2">
                <ClipboardList className="h-3.5 w-3.5 text-[var(--tx-tertiary)]" />
                <p className="text-[13px] font-semibold text-[var(--tx-primary)]">
                  Handover timeline
                </p>
              </div>
              {timeline.length === 0 ? (
                <p className="text-[12px] text-[var(--tx-tertiary)]">
                  No timeline events recorded for this escalation.
                </p>
              ) : (
                <ol className="relative space-y-4 pl-5">
                  <span className="absolute left-[5px] top-1.5 bottom-1.5 w-px bg-[var(--bd-subtle)]" />
                  {timeline.map((event, index) => (
                    <li key={`${event.at}-${index}`} className="relative">
                      <span
                        className="absolute -left-5 top-0.5 flex h-[11px] w-[11px] items-center justify-center rounded-full ring-4 ring-[var(--bg-surface)]"
                        style={{ background: timelineColor(event.tone) }}
                      />
                      <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                        {event.title || "-"}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                        {event.meta || "-"}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>
        ) : list.loading || detail.loading ? (
          <Card>
            <LoadingState label="Loading case..." rows={3} />
          </Card>
        ) : (
          <Card>
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title="Nothing to review"
              description="Every escalation has been handled. New cases will appear here automatically."
            />
          </Card>
        )}
      </div>
    </div>
  );
}

function MessageSquareIcon({ className }: { className?: string }) {
  return <FileText className={className} />;
}

function messageRole(role: MessageView["role"]): string {
  switch (role) {
    case "customer":
      return "Customer";
    case "ai":
      return "AI assistant";
    case "agent":
      return "Support agent";
    case "note":
      return "Internal note";
    default:
      return "System";
  }
}

function MessageRow({ message }: { message: MessageView }) {
  const isNote = message.role === "note";
  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2",
        isNote
          ? "border-dashed border-[var(--st-warning)]/40 bg-[var(--st-warning-soft)]"
          : "border-[var(--bd-default)] bg-[var(--bg-inset)]",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold text-[var(--tx-primary)]">
          {messageRole(message.role)}
        </span>
        <span className="text-[10.5px] text-[var(--tx-tertiary)]">
          {message.author || "-"}
        </span>
        {message.internal && <Badge tone="warning">Internal</Badge>}
        <span className="ml-auto text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
          {formatTime(message.time)}
        </span>
      </div>
      <p className="mt-1 whitespace-pre-line text-[12px] leading-[18px] text-[var(--tx-secondary)]">
        {message.body}
      </p>
    </div>
  );
}

function timelineColor(tone: string): string {
  switch (tone) {
    case "accent":
      return "var(--ac-primary)";
    case "danger":
      return "var(--st-danger)";
    case "success":
      return "var(--st-success)";
    case "warning":
      return "var(--st-warning)";
    default:
      return "var(--tx-disabled)";
  }
}
