import { useState } from "react";
import {
  MessagesSquare,
  Bot,
  UserRoundCheck,
  Timer,
  Star,
  Activity,
  ArrowUpRight,
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Radio,
  ShieldAlert,
  Zap,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Progress,
  StatusDot,
  Table,
  Td,
  Th,
  Avatar,
  EmptyState,
  type Tone,
} from "../components/Shared";
import {
  PageHeader,
  Section,
  StatCard,
  InlineStat,
  LegendRow,
  HealthPill,
  FilterBar,
} from "../components/layout/Primitives";
import {
  TrendArea,
  TrendLine,
  DonutChart,
  StackedBars,
  RadialMeter,
  toneHex,
} from "../components/charts/ChartKit";
import { ErrorState, InlineError, LoadingState } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { downloadCsv, supportApi } from "../api/controlPlane";
import { formatNumber, formatPercent, formatRelative } from "../utils/format";
import type { RouteId } from "../components/layout/nav";

const ranges = ["24h", "7d", "30d", "90d"] as const;
type RangeKey = (typeof ranges)[number];

const CHART_TONES = [
  "accent",
  "info",
  "warning",
  "danger",
  "success",
  "purple",
  "neutral",
] as const;
type ChartTone = (typeof CHART_TONES)[number];

const HEALTH_STATUSES = [
  "healthy",
  "stale",
  "archive",
  "failed",
  "processing",
  "indexed",
] as const;
type HealthStatus = (typeof HEALTH_STATUSES)[number];

function chartTone(value: unknown): ChartTone {
  return typeof value === "string" &&
    (CHART_TONES as readonly string[]).includes(value)
    ? (value as ChartTone)
    : "neutral";
}

function uiTone(value: unknown): Tone {
  const chart = chartTone(value);
  return chart;
}

function healthStatus(value: unknown): HealthStatus {
  return typeof value === "string" &&
    (HEALTH_STATUSES as readonly string[]).includes(value)
    ? (value as HealthStatus)
    : "stale";
}

function cssTone(value: unknown): string {
  const tone = chartTone(value);
  if (tone === "accent") return "var(--st-success)";
  return `var(--st-${tone})`;
}

function cssSoftTone(value: unknown): string {
  const tone = chartTone(value);
  if (tone === "accent") return "var(--st-success-soft)";
  return `var(--st-${tone}-soft)`;
}

function readString(value: unknown, fallback = "-"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readBoolean(value: unknown): boolean {
  return value === true;
}

function deltaTrend(value: number | null): "up" | "down" | "flat" {
  if (value == null || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function formatDecimal(value: number | null, digits: number): string {
  return value == null ? "-" : value.toFixed(digits);
}

function formatMinutes(value: number | null): string {
  if (value == null) return "-";
  const totalSeconds = Math.round(value * 60);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function sharePercent(value: number, total: number): string {
  if (total <= 0) return "—";
  return `${((value / total) * 100).toFixed(1)}%`;
}

function agentPerfRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    name: readString(row.name, "Unnamed agent"),
    resolved: readNumber(row.resolved),
    csat: readNumber(row.csat),
    rt: readNumber(row.rt),
    escalations: readNumber(row.escalations),
    containment: readNumber(row.containment),
  }));
}

function kbRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    name: readString(row.name, "Uncategorised"),
    docs: readNumber(row.docs),
    freshness: readNumber(row.freshness),
    status: healthStatus(row.status),
  }));
}

function teamRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row, index) => ({
    key: readString(row.id, `member-${index}`),
    name: readString(row.name, "Unnamed member"),
    role: readString(row.role, readString(row.staffRole, "-")),
    status: readString(row.status, "offline"),
    load: readNumber(row.load),
    csat: readNumber(row.csat),
  }));
}

function handoffRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row, index) => ({
    id: readString(row.id, `case-${index}`),
    customer: readString(row.customer, "Unknown customer"),
    company:
      typeof row.company === "string" && row.company.trim()
        ? row.company
        : null,
    reason: readString(row.reason, "-"),
    priority: readString(row.priority, "normal"),
    waiting: readString(row.waiting, "-"),
    sla: readString(row.sla, "-"),
    slaBreached: readBoolean(row.slaBreached),
  }));
}

export function OverviewScreen({
  onNavigate,
}: {
  onNavigate: (r: RouteId) => void;
}) {
  const [range, setRange] = useState<RangeKey>("30d");
  const [activityFilter, setActivityFilter] = useState("all");

  const resource = useSupportResource(
    () => supportApi.overview(range),
    [range],
  );
  const exportAction = useSupportAction((value: string) =>
    supportApi.exportAnalytics(value),
  );

  const data = resource.data;
  const summary = data?.summary ?? null;
  const agent = data?.agent ?? null;
  const isStale = data != null && data.rangeKey !== range;
  const showLoading = resource.loading && (!data || isStale);
  const showData = Boolean(data) && !isStale && !resource.error;

  const metricTrend = data?.metricTrend ?? {
    volume: [],
    response: [],
    csat: [],
  };
  const resolutionSplit = (data?.resolutionSplit ?? []).map((row) => ({
    ...row,
    tone: chartTone(row.tone),
  }));
  const resolutionByTopic = data?.resolutionByTopic ?? [];
  const channelMix = (data?.channelMix ?? []).map((row) => ({
    ...row,
    tone: chartTone(row.tone),
  }));
  const performances = agentPerfRows(data?.agentPerformance ?? []);
  const knowledgeHealth = kbRows(data?.kbHealth ?? []);
  const activities = data?.recentActivity ?? [];
  const filteredActivity = activities.filter(
    (item) => activityFilter === "all" || item.type === activityFilter,
  );
  const queue = handoffRows(data?.escalationQueue ?? []);
  const team = teamRows(data?.agentTeam ?? []);

  const volumeTotalTrend = metricTrend.volume.map((row) => ({
    ...row,
    total: (row.ai ?? 0) + (row.human ?? 0),
  }));
  const hasVolumeTrend = volumeTotalTrend.some((row) => row.total > 0);
  const hasResponseTrend = metricTrend.response.some(
    (row) => row.response != null,
  );
  const hasCsatTrend = metricTrend.csat.some((row) => row.csat != null);
  const resolutionSplitTotal = resolutionSplit.reduce(
    (sum, row) => sum + row.value,
    0,
  );
  const hasResolutionSplit =
    resolutionSplit.length > 0 && resolutionSplitTotal > 0;
  const channelMixTotal = channelMix.reduce((sum, row) => sum + row.value, 0);
  const hasChannelMix = channelMix.length > 0 && channelMixTotal > 0;

  const exportReport = async () => {
    const file = await exportAction.run(range);
    if (file) downloadCsv(file);
  };

  const previousContainment =
    summary && summary.previous.aiResolved + summary.previous.humanResolved > 0
      ? (summary.previous.aiResolved /
          (summary.previous.aiResolved + summary.previous.humanResolved)) *
        100
      : null;
  const containmentDelta =
    summary && summary.containmentRate != null && previousContainment != null
      ? summary.containmentRate - previousContainment
      : null;

  return (
    <div className="pb-12">
      <PageHeader
        title="Operations Overview"
        description={
          agent
            ? `Live health of ${agent.name} ${agent.versionLabel} across all customer conversations, escalations and knowledge sources.`
            : "Live health of your support agent across all customer conversations, escalations and knowledge sources."
        }
        actions={
          <>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
              {ranges.map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={cn(
                    "h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors",
                    range === r
                      ? "bg-[var(--bg-raised)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                      : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Button
              variant="secondary"
              size="md"
              icon={<Activity className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              disabled={range === "24h"}
              title={
                range === "24h"
                  ? "CSV export supports the 7d, 30d and 90d ranges. Select a supported range to export."
                  : undefined
              }
              onClick={exportReport}
            >
              Export report
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="flex items-center gap-2 text-[12px] text-[var(--tx-secondary)]">
            <StatusDot
              tone={agent ? uiTone(agent.tone) : "neutral"}
              pulse={Boolean(agent?.enabled)}
            />
            <span className="font-medium">
              {agent
                ? agent.enabled
                  ? "Agent live"
                  : "Agent disabled"
                : resource.loading
                  ? "Loading agent status"
                  : "Agent status unavailable"}
            </span>
            <span className="text-[var(--tx-disabled)]">·</span>
            <span className="text-[var(--tx-tertiary)]">
              {agent
                ? `${agent.name} ${agent.versionLabel} · ${agent.provider}${agent.model ? ` · ${agent.model}` : ""}`
                : resource.loading
                  ? "Loading agent identity…"
                  : "Agent identity unavailable"}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-3 text-[12px] text-[var(--tx-tertiary)]">
            <span>
              Last sync {data ? formatRelative(data.generatedAt) : "—"}
            </span>
            <Button
              variant="ghost"
              size="xs"
              iconRight={<ChevronRight className="h-3 w-3" />}
              onClick={() => onNavigate("logs")}
            >
              View logs
            </Button>
          </div>
        </FilterBar>
      </PageHeader>

      {exportAction.error && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineError message={exportAction.error} />
        </div>
      )}

      {showLoading && <LoadingState label="Loading live overview..." rows={5} />}
      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={resource.error} onRetry={resource.refetch} />
        </div>
      )}

      {showData && data && summary && (
        <>
          {/* ------------------------------ KPI ROW ------------------------------ */}
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <StatCard
                label="Total conversations"
                value={formatNumber(summary.totalConversations)}
                delta={summary.totalConversationsDelta ?? undefined}
                trend={deltaTrend(summary.totalConversationsDelta)}
                deltaLabel={
                  summary.totalConversationsDelta == null
                    ? "vs previous period: —"
                    : `vs previous ${data.days} ${data.days === 1 ? "day" : "days"}`
                }
                icon={<MessagesSquare className="h-3.5 w-3.5" />}
                tone="neutral"
                spark={volumeTotalTrend}
                sparkKey="total"
                sparkColor="var(--st-info)"
              />
              <StatCard
                label="AI-resolved"
                value={formatNumber(summary.aiResolved)}
                unit={
                  summary.aiResolvedShare == null
                    ? undefined
                    : formatPercent(summary.aiResolvedShare)
                }
                delta={summary.aiResolvedDelta ?? undefined}
                trend={deltaTrend(summary.aiResolvedDelta)}
                deltaLabel="without human touch"
                icon={<Bot className="h-3.5 w-3.5" />}
                tone="accent"
                spark={metricTrend.volume}
                sparkKey="ai"
                sparkColor="var(--ac-primary)"
              />
              <StatCard
                label="Human escalations"
                value={formatNumber(summary.escalations)}
                unit={
                  summary.escalationShare == null
                    ? undefined
                    : formatPercent(summary.escalationShare)
                }
                delta={summary.escalationsDelta ?? undefined}
                trend={deltaTrend(summary.escalationsDelta)}
                deltaLabel="vs previous period"
                icon={<UserRoundCheck className="h-3.5 w-3.5" />}
                tone="warning"
              />
              <StatCard
                label="Avg. response time"
                value={formatDecimal(summary.avgResponseMinutes, 1)}
                unit={summary.avgResponseMinutes == null ? undefined : "min"}
                delta={summary.avgResponseDelta ?? undefined}
                trend={deltaTrend(summary.avgResponseDelta)}
                deltaLabel="first response"
                icon={<Timer className="h-3.5 w-3.5" />}
                tone="info"
                spark={metricTrend.response}
                sparkKey="response"
                sparkColor="var(--st-info)"
              />
              <StatCard
                label="Customer satisfaction"
                value={formatDecimal(summary.csat, 1)}
                unit={summary.csat == null ? undefined : "/ 5"}
                delta={summary.csatDelta ?? undefined}
                trend={deltaTrend(summary.csatDelta)}
                deltaLabel={`${formatNumber(summary.feedbackCount)} responses collected`}
                icon={<Star className="h-3.5 w-3.5" />}
                tone="success"
                spark={metricTrend.csat}
                sparkKey="csat"
                sparkColor="var(--st-success)"
              />
              <StatCard
                label="Open conversations"
                value={formatNumber(summary.openConversations)}
                footnote={`${formatNumber(summary.activeEscalations)} active escalations`}
                icon={<Radio className="h-3.5 w-3.5" />}
                tone="accent"
              />
            </div>
          </div>

          {/* --------------------------- TREND + SPLIT --------------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title="Conversation volume"
                description={`AI-handled vs human-handled conversations, last ${data.days} ${data.days === 1 ? "day" : "days"}`}
                action={
                  <LegendRow
                    items={[
                      { label: "AI handled", color: toneHex.accent },
                      { label: "Human handled", color: toneHex.info },
                    ]}
                  />
                }
              />
              {hasVolumeTrend ? (
                <div className="px-2 py-3">
                  <TrendArea
                    data={metricTrend.volume}
                    height={248}
                    stacked
                    keys={[
                      { key: "ai", name: "AI handled", color: "var(--ac-primary)" },
                      { key: "human", name: "Human handled", color: "var(--st-info)" },
                    ]}
                  />
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<MessagesSquare className="h-5 w-5" />}
                  title="No conversations in this range"
                  description="New conversations will be charted here as they arrive."
                />
              )}
            </Card>

            <Card>
              <CardHeader title="Resolution split" description="Who closed the conversation" />
              {!hasResolutionSplit ? (
                <EmptyState
                  compact
                  icon={<Bot className="h-5 w-5" />}
                  title="No resolution data"
                  description="Conversation outcomes in this range will appear here."
                />
              ) : (
                <>
                  <div className="px-4 py-2">
                    <DonutChart
                      data={resolutionSplit}
                      height={182}
                      totalLabel={formatNumber(summary.totalConversations)}
                      totalSub="total conversations"
                    />
                  </div>
                  <ul className="space-y-2 px-4 pb-4">
                    {resolutionSplit.map((s) => (
                      <li key={s.name} className="flex items-center gap-2.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: toneHex[s.tone] }}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--tx-secondary)]">
                          {s.name}
                        </span>
                        <span className="text-[12.5px] font-semibold tabular-nums text-[var(--tx-primary)]">
                          {formatNumber(s.value)}
                        </span>
                        <span className="w-11 text-right text-[11.5px] tabular-nums text-[var(--tx-tertiary)]">
                          {sharePercent(s.value, summary.totalConversations)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          </div>

          {/* ------------------------ RESOLUTION + HEALTH ------------------------ */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title="Resolution by topic"
                description="Where the agent handles work alone, and where people are still needed"
              />
              {resolutionByTopic.length === 0 ? (
                <EmptyState
                  compact
                  icon={<MessagesSquare className="h-5 w-5" />}
                  title="No topic resolution data"
                  description="Conversations in this range will be grouped by topic here."
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-2">
                  <div>
                    <StackedBars
                      data={resolutionByTopic}
                      height={228}
                      keys={[
                        { key: "ai", name: "AI resolved", color: "var(--ac-primary)" },
                        { key: "human", name: "Human resolved", color: "var(--st-info)" },
                      ]}
                    />
                  </div>
                  <ul className="space-y-2.5">
                    {resolutionByTopic.map((t) => {
                      const ratio = t.total > 0 ? t.ai / t.total : null;
                      const pct = ratio == null ? null : ratio * 100;
                      return (
                        <li key={t.name} className="flex items-center gap-3">
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--tx-secondary)]">
                            {t.name}
                          </span>
                          <div className="w-[104px] shrink-0">
                            <Progress
                              value={pct ?? 0}
                              tone={
                                pct == null
                                  ? "neutral"
                                  : pct > 80
                                    ? "accent"
                                    : pct > 70
                                      ? "warning"
                                      : "danger"
                              }
                              size="sm"
                            />
                          </div>
                          <span className="w-12 shrink-0 text-right text-[12px] font-semibold tabular-nums text-[var(--tx-primary)]">
                            {pct == null ? "—" : `${Math.round(pct)}%`}
                          </span>
                          <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-[var(--tx-tertiary)]">
                            {formatNumber(t.total)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Knowledge base health"
                description="Freshness and coverage per collection"
                action={
                  <Button
                    variant="ghost"
                    size="xs"
                    iconRight={<ChevronRight className="h-3 w-3" />}
                    onClick={() => onNavigate("knowledge")}
                  >
                    Manage
                  </Button>
                }
              />
              {knowledgeHealth.length === 0 ? (
                <EmptyState
                  compact
                  icon={<BookOpen className="h-5 w-5" />}
                  title="No knowledge collections"
                  description="Indexed documents will be grouped by collection here."
                />
              ) : (
                <ul className="divide-y divide-[var(--bd-subtle)]">
                  {knowledgeHealth.map((k) => (
                    <li key={k.name} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                          {k.name}
                        </span>
                        <HealthPill status={k.status} />
                      </div>
                      <div className="mt-1.5 flex items-center gap-2.5">
                        <div className="flex-1">
                          <Progress
                            value={k.freshness ?? 0}
                            tone={
                              k.freshness == null
                                ? "neutral"
                                : k.freshness > 85
                                  ? "accent"
                                  : k.freshness > 50
                                    ? "warning"
                                    : "danger"
                            }
                            size="sm"
                          />
                        </div>
                        <span className="w-9 shrink-0 text-right text-[11px] font-medium tabular-nums text-[var(--tx-tertiary)]">
                          {k.freshness == null ? "—" : `${k.freshness}%`}
                        </span>
                        <span className="w-20 shrink-0 text-right text-[10.5px] tabular-nums text-[var(--tx-disabled)]">
                          {k.docs == null ? "—" : formatNumber(k.docs)} docs
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* ------------------------- AGENT PERFORMANCE ------------------------- */}
          <div className="px-4 pt-4 sm:px-6">
            <Section
              title="Agent performance"
              description="Comparative outcomes across agent versions invoked in this range"
              action={
                <Button
                  variant="ghost"
                  size="xs"
                  iconRight={<ChevronRight className="h-3 w-3" />}
                  onClick={() => onNavigate("analytics")}
                >
                  Full analytics
                </Button>
              }
            >
              <Card padded={false}>
                {performances.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Bot className="h-5 w-5" />}
                    title="No agent invocations in this range"
                    description="Performance metrics will appear once the agent handles conversations."
                  />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Agent</Th>
                        <Th align="right">Resolved</Th>
                        <Th align="right">CSAT</Th>
                        <Th align="right">Response</Th>
                        <Th align="right">Escalations</Th>
                        <Th className="w-[180px]">Containment</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {performances.map((a, index) => {
                        const containmentPct =
                          a.containment == null ? null : a.containment * 100;
                        return (
                          <tr
                            key={`${a.name}-${index}`}
                            className="transition-colors hover:bg-[var(--bd-subtle)]"
                          >
                            <Td>
                              <div className="flex items-center gap-2">
                                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                                  <Bot className="h-3.5 w-3.5" />
                                </span>
                                <span className="font-medium text-[var(--tx-primary)]">
                                  {a.name}
                                </span>
                              </div>
                            </Td>
                            <Td align="right" className="tabular-nums">
                              {formatNumber(a.resolved)}
                            </Td>
                            <Td align="right">
                              <span className="inline-flex items-center gap-1 font-medium tabular-nums text-[var(--tx-primary)]">
                                <Star className="h-3 w-3 fill-[var(--st-warning)] text-[var(--st-warning)]" />
                                {formatDecimal(a.csat, 1)}
                              </span>
                            </Td>
                            <Td align="right" className="tabular-nums">
                              {a.rt == null ? "-" : `${a.rt}s`}
                            </Td>
                            <Td align="right" className="tabular-nums">
                              {formatNumber(a.escalations)}
                            </Td>
                            <Td>
                              <div className="flex items-center gap-2">
                                <Progress
                                  value={containmentPct ?? 0}
                                  tone={
                                    containmentPct == null
                                      ? "neutral"
                                      : containmentPct > 80
                                        ? "accent"
                                        : containmentPct > 70
                                          ? "warning"
                                          : "danger"
                                  }
                                  size="sm"
                                  className="flex-1"
                                />
                                <span className="w-9 text-right text-[11.5px] font-medium tabular-nums text-[var(--tx-secondary)]">
                                  {containmentPct == null
                                    ? "—"
                                    : `${Math.round(containmentPct)}%`}
                                </span>
                              </div>
                            </Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </Card>
            </Section>
          </div>

          {/* --------------------- TEAM + CHANNEL + TRENDS ----------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-3">
            <Card>
              <CardHeader
                title="Support team"
                description="Human agent capacity and load"
                action={
                  <Button
                    variant="ghost"
                    size="xs"
                    iconRight={<ChevronRight className="h-3 w-3" />}
                    onClick={() => onNavigate("handoff")}
                  >
                    Queue
                  </Button>
                }
              />
              {team.length === 0 ? (
                <EmptyState
                  compact
                  icon={<UserRoundCheck className="h-5 w-5" />}
                  title="No support team members"
                  description="Staff with support roles will appear here."
                />
              ) : (
                <ul className="divide-y divide-[var(--bd-subtle)]">
                  {team.map((m) => (
                    <li key={m.key} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="relative shrink-0">
                        <Avatar name={m.name} size={30} />
                        <span
                          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-surface)]"
                          style={{
                            background:
                              m.status === "online"
                                ? "var(--st-success)"
                                : m.status === "away"
                                  ? "var(--st-warning)"
                                  : "var(--tx-disabled)",
                          }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                          {m.name}
                        </p>
                        <p className="truncate text-[11px] text-[var(--tx-tertiary)]">
                          {m.role}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[12px] font-semibold tabular-nums text-[var(--tx-primary)]">
                          {m.load == null ? "—" : formatNumber(m.load)} open
                        </p>
                        <p className="text-[10.5px] tabular-nums text-[var(--tx-tertiary)]">
                          {m.csat == null ? "—" : m.csat.toFixed(1)} CSAT
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader title="Channel mix" description="Where conversations originate" />
              {!hasChannelMix ? (
                <EmptyState
                  compact
                  icon={<MessagesSquare className="h-5 w-5" />}
                  title="No channel data"
                  description="Conversation channels will be summarized here."
                />
              ) : (
                <>
                  <div className="px-2 py-2">
                    <DonutChart
                      data={channelMix}
                      height={170}
                      totalLabel={formatNumber(summary.totalConversations)}
                      totalSub="conversations"
                    />
                  </div>
                  <ul className="space-y-1.5 px-4 pb-4">
                    {channelMix.map((c) => (
                      <li key={c.name} className="flex items-center gap-2.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: toneHex[c.tone] }}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--tx-secondary)]">
                          {c.name}
                        </span>
                        <span className="text-[12.5px] font-semibold tabular-nums text-[var(--tx-primary)]">
                          {formatNumber(c.value)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Quality trends"
                description="Response time and satisfaction over the selected range"
              />
              <div className="px-2 pt-3">
                {hasResponseTrend ? (
                  <TrendLine
                    data={metricTrend.response}
                    height={116}
                    keys={[
                      { key: "response", name: "Response (min)", color: "var(--st-info)" },
                    ]}
                  />
                ) : (
                  <div
                    className="flex items-center justify-center px-4 text-center text-[11.5px] text-[var(--tx-tertiary)]"
                    style={{ height: 116 }}
                  >
                    No response time samples in this range.
                  </div>
                )}
              </div>
              <div className="px-2 pb-2">
                {hasCsatTrend ? (
                  <TrendLine
                    data={metricTrend.csat}
                    height={116}
                    yDomain={[0, 5]}
                    keys={[{ key: "csat", name: "CSAT", color: "var(--st-success)" }]}
                  />
                ) : (
                  <div
                    className="flex items-center justify-center px-4 text-center text-[11.5px] text-[var(--tx-tertiary)]"
                    style={{ height: 116 }}
                  >
                    No satisfaction responses in this range.
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between border-t border-[var(--bd-subtle)] px-4 py-2.5">
                <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  <Zap className="h-3 w-3 text-[var(--ac-text)]" />
                  {containmentDelta == null
                    ? "Containment comparison unavailable for previous period"
                    : `Containment ${containmentDelta >= 0 ? "improved" : "declined"} ${Math.abs(containmentDelta).toFixed(1)} pts this period`}
                </div>
              </div>
            </Card>
          </div>

          {/* ------------------- ESCALATION QUEUE + ACTIVITY -------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-2">
            <Card padded={false}>
              <CardHeader
                title="Escalation queue"
                description="Cases requiring a human decision"
                action={
                  <Button
                    variant="ghost"
                    size="xs"
                    iconRight={<ChevronRight className="h-3 w-3" />}
                    onClick={() => onNavigate("handoff")}
                  >
                    Open handoff
                  </Button>
                }
              />
              {queue.length === 0 ? (
                <EmptyState
                  compact
                  icon={<ShieldAlert className="h-5 w-5" />}
                  title="No pending escalations"
                  description="Cases waiting for a human decision will appear here."
                />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Case</Th>
                      <Th>Reason</Th>
                      <Th align="right">Waiting</Th>
                      <Th align="right">SLA</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {queue.slice(0, 5).map((e) => (
                      <tr
                        key={e.id}
                        className="cursor-pointer transition-colors hover:bg-[var(--bd-subtle)]"
                        onClick={() => onNavigate("handoff")}
                      >
                        <Td>
                          <div className="flex items-center gap-2">
                            {e.priority === "urgent" ? (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                            ) : (
                              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--st-warning)]" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                                {e.customer}
                              </p>
                              <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                {e.id}
                                {e.company ? ` · ${e.company}` : ""}
                              </p>
                            </div>
                          </div>
                        </Td>
                        <Td>
                          <span className="text-[12px] text-[var(--tx-secondary)]">
                            {e.reason}
                          </span>
                        </Td>
                        <Td align="right" className="tabular-nums text-[var(--tx-secondary)]">
                          {e.waiting}
                        </Td>
                        <Td align="right">
                          <Badge
                            tone={
                              e.slaBreached
                                ? "danger"
                                : e.priority === "urgent" || e.priority === "high"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {e.sla}
                          </Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            <Card padded={false}>
              <CardHeader
                title="Recent agent activity"
                description="Latest events from the AI and human teams"
                action={
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
                    {[
                      { id: "all", label: "All" },
                      { id: "tool", label: "Tools" },
                      { id: "escalation", label: "Escalations" },
                    ].map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setActivityFilter(f.id)}
                        className={cn(
                          "h-6 rounded-[5px] px-2 text-[11px] font-medium transition-colors",
                          activityFilter === f.id
                            ? "bg-[var(--bg-raised)] text-[var(--tx-primary)]"
                            : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                }
              />
              {filteredActivity.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Activity className="h-5 w-5" />}
                  title="No activity in this category"
                  description="Try a different filter to see more events."
                />
              ) : (
                <ul className="divide-y divide-[var(--bd-subtle)]">
                  {filteredActivity.slice(0, 6).map((a, index) => (
                    <li
                      key={`${a.id}-${index}`}
                      className="flex items-start gap-3 px-4 py-2.5"
                    >
                      <span
                        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                        style={{
                          background: cssSoftTone(a.tone),
                          color: cssTone(a.tone),
                        }}
                      >
                        {a.type === "tool" ? (
                          <Zap className="h-3.5 w-3.5" />
                        ) : a.type === "escalation" ? (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        ) : a.type === "knowledge" ? (
                          <BookOpen className="h-3.5 w-3.5" />
                        ) : a.type === "human" ? (
                          <UserRoundCheck className="h-3.5 w-3.5" />
                        ) : a.type === "config" ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                          {a.title}
                        </p>
                        <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">
                          {a.detail}
                        </p>
                      </div>
                      <span className="shrink-0 pt-0.5 text-[11px] tabular-nums text-[var(--tx-disabled)]">
                        {a.time}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* --------------------------- SUMMARY STRIP -------------------------- */}
          <div className="px-4 pt-4 sm:px-6">
            <Card className="flex flex-wrap items-center gap-x-8 gap-y-4">
              <div className="flex items-center gap-4">
                {summary.containmentRate != null ? (
                  <RadialMeter
                    value={summary.containmentRate}
                    label="AI resolved"
                    color="var(--ac-primary)"
                    size={92}
                  />
                ) : (
                  <div
                    className="flex flex-col items-center justify-center text-[var(--tx-tertiary)]"
                    style={{ width: 92, height: 92 }}
                  >
                    <span className="text-[18px] font-semibold tabular-nums text-[var(--tx-primary)]">
                      —
                    </span>
                    <span className="text-[10.5px]">AI resolved</span>
                  </div>
                )}
                <div className="space-y-1.5">
                  <InlineStat
                    label="Total conversations"
                    value={formatNumber(summary.totalConversations)}
                  />
                  <InlineStat
                    label="Handled without a human"
                    value={formatNumber(summary.aiResolved)}
                    tone="accent"
                  />
                  <InlineStat
                    label="Escalated to people"
                    value={formatNumber(summary.escalations)}
                    tone="warning"
                  />
                </div>
              </div>
              <div className="hidden h-16 w-px bg-[var(--bd-subtle)] xl:block" />
              <div className="flex items-center gap-6">
                <InlineStat
                  label="Avg. handle time"
                  value={formatMinutes(summary.avgHandleTimeMinutes)}
                />
                <InlineStat
                  label="Messages per conversation"
                  value={formatDecimal(summary.messagesPerConversation, 1)}
                />
                <InlineStat
                  label="Retrieval success"
                  value={formatPercent(summary.retrievalSuccessPct)}
                  tone="success"
                />
                <InlineStat
                  label="Tool success rate"
                  value={formatPercent(summary.toolSuccessPct)}
                  tone="success"
                />
                <InlineStat
                  label="Peak concurrency"
                  value={formatNumber(summary.peakConcurrency)}
                />
              </div>
              <Button
                variant="secondary"
                size="md"
                className="ml-auto"
                iconRight={<ArrowUpRight className="h-3.5 w-3.5" />}
                onClick={() => onNavigate("analytics")}
              >
                Explore analytics
              </Button>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
