import { Fragment, useState } from "react";
import {
  ScrollText,
  Download,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Clock,
  Bot,
  User,
  Wrench,
  FileText,
  GitBranch,
  Settings2,
  AlertTriangle,
  FilterX,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Divider,
  EmptyState,
  SearchInput,
  Select,
  Table,
  Td,
  Th,
  type Tone,
} from "../components/Shared";
import {
  PageHeader,
  Section,
  StatCard,
  FilterBar,
} from "../components/layout/Primitives";
import { ErrorState, InlineError, LoadingState } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { downloadCsv, supportApi, type LogEntryView } from "../api/controlPlane";
import { formatDateTime, formatNumber, formatRelative } from "../utils/format";

const PAGE_SIZE = 25;

const catIcon: Record<string, LucideIcon> = {
  "Agent actions": Bot,
  "Tool executions": Wrench,
  "Configuration changes": Settings2,
  "Document updates": FileText,
  "Workflow executions": GitBranch,
  "Human interventions": User,
  "Failed operations": AlertTriangle,
};

const resultTone: Record<string, Tone> = {
  success: "success",
  failed: "danger",
  pending: "warning",
};

const resultIcon: Record<string, LucideIcon> = {
  success: CheckCircle2,
  failed: XCircle,
  pending: Clock,
};

interface LogQueryFilters {
  q?: string;
  category?: string;
  result?: string;
  actor?: string;
  range?: string;
}

export function LogsScreen() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [actor, setActor] = useState("all");
  const [result, setResult] = useState("all");
  const [range, setRange] = useState("all");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const apiFilters: LogQueryFilters = {
    q: query.trim() || undefined,
    category: category === "all" ? undefined : category,
    result: result === "all" ? undefined : result,
    actor: actor === "all" ? undefined : actor,
    range: range === "all" ? undefined : range,
  };

  const resource = useSupportResource(
    () => supportApi.logs({ ...apiFilters, page, limit: PAGE_SIZE }),
    [query, category, result, actor, range, page],
  );
  const exportAction = useSupportAction((filters: LogQueryFilters) =>
    supportApi.exportLogs(filters),
  );

  const data = resource.data;
  const entries = data?.entries ?? [];
  const categories = data?.categories ?? [];
  const stats = data?.stats ?? null;
  const hasFilters =
    query.trim() !== "" ||
    category !== "all" ||
    actor !== "all" ||
    result !== "all" ||
    range !== "all";
  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / Math.max(1, data.limit)))
    : 1;
  const latestFailure =
    entries.find((entry) => entry.result === "failed") ?? null;
  const hasCategoryCounts = categories.some((category) => category.count > 0);

  const resetFilters = () => {
    setQuery("");
    setCategory("all");
    setActor("all");
    setResult("all");
    setRange("all");
    setPage(1);
    setExpanded(null);
  };

  const updateQuery = (value: string) => {
    setQuery(value);
    setPage(1);
    setExpanded(null);
  };

  const updateFilter = (
    setter: (value: string) => void,
    value: string,
  ) => {
    setter(value);
    setPage(1);
    setExpanded(null);
  };

  const exportLog = async () => {
    const file = await exportAction.run(apiFilters);
    if (file) downloadCsv(file);
  };

  const toggleExpanded = (entry: LogEntryView) => {
    setExpanded((current) => (current === entry.id ? null : entry.id));
  };

  return (
    <div className="pb-12">
      <PageHeader
        title="Activity Logs"
        description="A complete, searchable audit of every action taken by the agent, by workflows, and by your team."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<FilterX className="h-3.5 w-3.5" />}
              disabled={!hasFilters}
              onClick={resetFilters}
            >
              Reset filters
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Download className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              onClick={exportLog}
            >
              Export log
            </Button>
          </>
        }
      >
        <FilterBar>
          <SearchInput
            placeholder="Search actions, actors or targets…"
            aria-label="Search activity logs"
            value={query}
            onChange={(e) => updateQuery(e.target.value)}
            className="w-full max-w-sm"
          />
          <Select
            value={category}
            onChange={(e) => updateFilter(setCategory, e.target.value)}
            aria-label="Filter by category"
            className="w-auto min-w-[190px]"
          >
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({formatNumber(c.count)})
              </option>
            ))}
          </Select>
          <Select
            value={actor}
            onChange={(e) => updateFilter(setActor, e.target.value)}
            aria-label="Filter by actor"
            className="w-auto min-w-[130px]"
          >
            <option value="all">All actors</option>
            <option value="ai">Yekis AI</option>
            <option value="human">Humans</option>
            <option value="system">System</option>
          </Select>
          <Select
            value={result}
            onChange={(e) => updateFilter(setResult, e.target.value)}
            aria-label="Filter by result"
            className="w-auto min-w-[125px]"
          >
            <option value="all">All results</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
            <option value="pending">Pending</option>
          </Select>
          <Select
            value={range}
            onChange={(e) => updateFilter(setRange, e.target.value)}
            aria-label="Filter by time range"
            className="w-auto min-w-[130px]"
          >
            <option value="all">All time</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </Select>
          <span className="ml-auto text-[11.5px] tabular-nums text-[var(--tx-tertiary)]">
            {data
              ? resource.loading
                ? "Updating…"
                : `Showing ${entries.length} of ${formatNumber(data.total)} events`
              : resource.loading
                ? "Loading events…"
                : "—"}
          </span>
        </FilterBar>
      </PageHeader>

      {exportAction.error && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineError message={exportAction.error} />
        </div>
      )}

      {resource.loading && !data && (
        <LoadingState label="Loading activity logs..." rows={5} />
      )}
      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={resource.error} onRetry={resource.refetch} />
        </div>
      )}

      {data && stats && !resource.error && (
        <>
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Events (24h)"
                value={formatNumber(stats.events24h)}
                deltaLabel={`${formatNumber(stats.totalEvents)} total recorded`}
                tone="neutral"
                icon={<ScrollText className="h-3.5 w-3.5" />}
              />
              <StatCard
                label="Failed operations"
                value={formatNumber(stats.failed24h)}
                deltaLabel={`${formatNumber(stats.failed7d)} in last 7 days`}
                tone="danger"
                icon={<AlertTriangle className="h-3.5 w-3.5" />}
              />
              <StatCard
                label="Human interventions"
                value={formatNumber(stats.human24h)}
                tone="purple"
                icon={<User className="h-3.5 w-3.5" />}
                footnote={
                  stats.events24h > 0
                    ? `${((stats.human24h / stats.events24h) * 100).toFixed(1)}% of all events in 24h`
                    : "No events in the last 24h"
                }
              />
              <StatCard
                label="Config changes"
                value={formatNumber(stats.config24h)}
                tone="warning"
                icon={<Settings2 className="h-3.5 w-3.5" />}
                footnote={
                  stats.lastEventAt
                    ? `Latest event ${formatRelative(stats.lastEventAt)}`
                    : "No events recorded yet"
                }
              />
            </div>
          </div>

          <div className="px-4 pt-4 sm:px-6">
            <Section title="Events" description="Newest first">
              <Card padded={false}>
                {entries.length === 0 ? (
                  <EmptyState
                    icon={<ScrollText className="h-5 w-5" />}
                    title={
                      hasFilters
                        ? "No events match your filters"
                        : "No events recorded yet"
                    }
                    description={
                      hasFilters
                        ? "Try widening the category, result, actor or time range, or clearing your search."
                        : "Agent, tool, workflow and team activity will appear here once recorded."
                    }
                    action={
                      hasFilters ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={resetFilters}
                        >
                          Reset filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <>
                    <Table>
                      <thead>
                        <tr>
                          <Th className="w-[140px]">Time</Th>
                          <Th>Event</Th>
                          <Th>Category</Th>
                          <Th>Actor</Th>
                          <Th>Target</Th>
                          <Th align="right">Duration</Th>
                          <Th>Result</Th>
                          <Th align="right"></Th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((e) => {
                          const Icon = catIcon[e.category] ?? Bot;
                          const RIcon = resultIcon[e.result] ?? Clock;
                          const isOpen = expanded === e.id;
                          return (
                            <Fragment key={e.id}>
                              <tr
                                onClick={() => toggleExpanded(e)}
                                aria-expanded={isOpen}
                                className="cursor-pointer transition-colors hover:bg-[var(--bd-subtle)]"
                              >
                                <Td title={formatDateTime(e.createdAt)}>
                                  <span className="font-mono text-[11px] tabular-nums text-[var(--tx-tertiary)]">
                                    {e.time}
                                  </span>
                                </Td>
                                <Td>
                                  <div className="flex items-center gap-2.5">
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]">
                                      <Icon className="h-3 w-3" />
                                    </span>
                                    <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                                      {e.action}
                                    </code>
                                  </div>
                                </Td>
                                <Td>
                                  <span className="text-[11.5px] text-[var(--tx-secondary)]">
                                    {e.category}
                                  </span>
                                </Td>
                                <Td>
                                  <div className="flex items-center gap-1.5">
                                    {e.actorKind === "ai" ? (
                                      <Bot className="h-3 w-3 shrink-0 text-[var(--ac-text)]" />
                                    ) : e.actorKind === "system" ? (
                                      <Settings2 className="h-3 w-3 shrink-0 text-[var(--tx-tertiary)]" />
                                    ) : (
                                      <User className="h-3 w-3 shrink-0 text-[var(--st-purple)]" />
                                    )}
                                    <span className="truncate text-[12px] text-[var(--tx-secondary)]">
                                      {e.actor}
                                    </span>
                                  </div>
                                </Td>
                                <Td>
                                  <span className="block max-w-[280px] truncate text-[12px] text-[var(--tx-secondary)]">
                                    {e.target}
                                  </span>
                                </Td>
                                <Td align="right">
                                  <span className="font-mono text-[11px] tabular-nums text-[var(--tx-tertiary)]">
                                    {e.duration}
                                  </span>
                                </Td>
                                <Td>
                                  <Badge tone={resultTone[e.result] ?? "neutral"} dot>
                                    <RIcon className="mr-1 h-3 w-3" />
                                    {e.result}
                                  </Badge>
                                </Td>
                                <Td align="right">
                                  <ChevronRight
                                    className={cn(
                                      "h-3.5 w-3.5 text-[var(--tx-disabled)] transition-transform",
                                      isOpen && "rotate-90",
                                    )}
                                  />
                                </Td>
                              </tr>
                              {isOpen && (
                                <tr className="bg-[var(--bg-inset)]">
                                  <Td colSpan={8} className="px-4 py-4">
                                    <div className="grid gap-4 lg:grid-cols-2">
                                      <div className="space-y-3">
                                        <div>
                                          <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                            Detail
                                          </p>
                                          <p className="mt-0.5 break-words text-[12px] leading-5 text-[var(--tx-secondary)]">
                                            {e.detail ?? "No detail recorded."}
                                          </p>
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                          <div>
                                            <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                              Event ID
                                            </p>
                                            <code className="mt-0.5 block break-all font-mono text-[11px] text-[var(--tx-secondary)]">
                                              {e.id}
                                            </code>
                                          </div>
                                          <div>
                                            <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                              Recorded
                                            </p>
                                            <p className="mt-0.5 text-[12px] text-[var(--tx-secondary)]">
                                              {formatDateTime(e.createdAt)}
                                            </p>
                                          </div>
                                          <div>
                                            <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                              Actor type
                                            </p>
                                            <p className="mt-0.5 text-[12px] text-[var(--tx-secondary)]">
                                              {e.actorKind}
                                            </p>
                                          </div>
                                          <div>
                                            <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                              Duration
                                            </p>
                                            <p className="mt-0.5 font-mono text-[12px] text-[var(--tx-secondary)]">
                                              {e.duration}
                                              {e.durationMs == null
                                                ? ""
                                                : ` (${formatNumber(e.durationMs)}ms)`}
                                            </p>
                                          </div>
                                        </div>
                                      </div>
                                      <div>
                                        <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                                          Metadata
                                        </p>
                                        {e.metadata ? (
                                          <pre className="scroll-thin mt-1 max-h-56 overflow-auto rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-4 text-[var(--tx-secondary)]">
                                            {JSON.stringify(e.metadata, null, 2)}
                                          </pre>
                                        ) : (
                                          <p className="mt-0.5 text-[12px] text-[var(--tx-tertiary)]">
                                            No metadata recorded.
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                  </Td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </Table>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--bd-subtle)] px-4 py-3">
                      <p className="text-[11.5px] tabular-nums text-[var(--tx-tertiary)]">
                        Showing{" "}
                        {data.total === 0
                          ? 0
                          : (data.page - 1) * data.limit + 1}
                        –{(data.page - 1) * data.limit + entries.length} of{" "}
                        {formatNumber(data.total)} events
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={resource.loading || page <= 1}
                          onClick={() => {
                            setPage((current) => Math.max(1, current - 1));
                            setExpanded(null);
                          }}
                        >
                          Previous
                        </Button>
                        <span className="text-[11.5px] tabular-nums text-[var(--tx-tertiary)]">
                          Page {data.page} of {totalPages}
                        </span>
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={resource.loading || page >= totalPages}
                          onClick={() => {
                            setPage((current) => Math.min(totalPages, current + 1));
                            setExpanded(null);
                          }}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </Card>
            </Section>
          </div>

          {/* category breakdown */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Event volume by category"
                description="Across all recorded events"
              />
              {categories.length === 0 || !hasCategoryCounts ? (
                <EmptyState
                  compact
                  icon={<ScrollText className="h-5 w-5" />}
                  title="No category data"
                  description="Category counts will appear once events are recorded."
                />
              ) : (
                <ul className="divide-y divide-[var(--bd-subtle)]">
                  {categories.map((c) => {
                    const Icon = catIcon[c.name] ?? ScrollText;
                    const share =
                      stats.totalEvents > 0
                        ? Math.round((c.count / stats.totalEvents) * 100)
                        : null;
                    return (
                      <li key={c.name} className="flex items-center gap-3 px-4 py-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--tx-secondary)]">
                          {c.name}
                        </span>
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bd-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--ac-primary)]"
                            style={{ width: `${Math.max(0, Math.min(100, share ?? 0))}%` }}
                          />
                        </div>
                        <span className="w-20 shrink-0 text-right text-[11.5px] tabular-nums text-[var(--tx-tertiary)]">
                          {formatNumber(c.count)} · {share == null ? "—" : `${share}%`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Failure details"
                description="Latest failed operation on this page"
                action={
                  latestFailure ? (
                    <Badge tone="danger" dot>
                      Failed
                    </Badge>
                  ) : (
                    <Badge tone="neutral" dot>
                      None
                    </Badge>
                  )
                }
              />
              {latestFailure ? (
                <div className="space-y-3 p-4">
                  <div>
                    <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Action
                    </p>
                    <code className="mt-0.5 block break-all font-mono text-[12px] text-[var(--tx-primary)]">
                      {latestFailure.action}
                    </code>
                  </div>
                  <div>
                    <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Target
                    </p>
                    <p className="mt-0.5 break-words text-[12px] text-[var(--tx-secondary)]">
                      {latestFailure.target}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Detail
                    </p>
                    <p
                      className={cn(
                        "mt-0.5 break-words font-mono text-[11px] leading-4",
                        latestFailure.detail
                          ? "text-[var(--st-danger)]"
                          : "text-[var(--tx-tertiary)]",
                      )}
                    >
                      {latestFailure.detail ?? "No detail recorded."}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Actor / time
                    </p>
                    <p className="mt-0.5 text-[12px] text-[var(--tx-secondary)]">
                      {latestFailure.actor} · {latestFailure.time}
                    </p>
                  </div>
                  <Divider />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => setExpanded(latestFailure.id)}
                  >
                    View event details
                  </Button>
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<AlertTriangle className="h-5 w-5" />}
                  title="No failed operation on this page"
                  description="Adjust the filters or page to inspect a failure."
                />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
