import { useState } from "react";
import {
  Download,
  CalendarDays,
  Target,
  Gauge,
  Database,
  Wrench,
  Percent,
  ArrowUpRight,
  ChevronDown,
  FileSpreadsheet,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Progress,
  Table,
  Td,
  Th,
} from "../components/Shared";
import {
  PageHeader,
  Section,
  StatCard,
  LegendRow,
  InlineStat,
} from "../components/layout/Primitives";
import {
  TrendArea,
  TrendLine,
  GroupedBars,
  StackedBars,
  DonutChart,
  RadialMeter,
  toneHex,
} from "../components/charts/ChartKit";
import { ErrorState, InlineError, LoadingState } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { downloadCsv, supportApi } from "../api/controlPlane";
import {
  formatDurationMs,
  formatNumber,
  formatPercent,
} from "../utils/format";

const periods = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "12m", label: "12 months" },
] as const;
type PeriodKey = (typeof periods)[number]["value"];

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

function chartTone(value: unknown): ChartTone {
  return typeof value === "string" &&
    (CHART_TONES as readonly string[]).includes(value)
    ? (value as ChartTone)
    : "neutral";
}

function readString(value: unknown, fallback = "-"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function deltaTrend(value: number | null): "up" | "down" | "flat" {
  if (value == null || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function formatDecimal(value: number | null, digits: number): string {
  return value == null ? "-" : value.toFixed(digits);
}

function pctOf(part: number, total: number): number | null {
  if (total <= 0) return null;
  return (part / total) * 100;
}

function agentRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row, index) => {
    const resolved = readNumber(row.resolved);
    const containment = readNumber(row.containment);
    return {
      key: `${readString(row.name, "agent")}-${index}`,
      name: readString(row.name, "Unnamed agent"),
      version: readNumber(row.version),
      invocations: readNumber(row.invocations),
      resolved,
      containment,
      csat: readNumber(row.csat),
      rt: readNumber(row.rt),
    };
  });
}

export function AnalyticsScreen() {
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const [compare, setCompare] = useState(true);
  const [tab, setTab] = useState("volume");

  const resource = useSupportResource(
    () => supportApi.analytics(period),
    [period],
  );
  const exportAction = useSupportAction((value: string) =>
    supportApi.exportAnalytics(value),
  );

  const data = resource.data;
  const summary = data?.summary ?? null;
  const isStale = data != null && data.period !== period;
  const showLoading = resource.loading && (!data || isStale);
  const showData = Boolean(data) && !isStale && !resource.error;
  const periodLabel =
    periods.find((item) => item.value === period)?.label ?? period;

  const metricTrend = data?.metricTrend ?? {
    volume: [],
    response: [],
    csat: [],
  };
  const comparison = data?.comparison ?? [];
  const resolutionByTopic = data?.resolutionByTopic ?? [];
  const channelMix = (data?.channelMix ?? []).map((row) => ({
    ...row,
    tone: chartTone(row.tone),
  }));
  const retrievalQuality = data?.retrievalQuality ?? [];
  const toolExecutions = data?.toolExecutions ?? [];
  const performances = agentRows(data?.agentPerformance ?? []);

  const responseSeries = metricTrend.response.map((row, index) => ({
    name: row.d || `#${index + 1}`,
    response: row.response ?? null,
  }));
  const hasResponseSeries = responseSeries.some(
    (row) => row.response != null,
  );
  const hasCsatSeries = metricTrend.csat.some((row) => row.csat != null);
  const hasVolumeTrend = metricTrend.volume.some(
    (row) => (row.ai ?? 0) + (row.human ?? 0) > 0,
  );
  const hasComparisonData = comparison.some(
    (row) => row.current + row.previous > 0,
  );
  const channelTotal = channelMix.reduce((sum, row) => sum + row.value, 0);
  const hasChannelMix = channelMix.length > 0 && channelTotal > 0;

  const topicsWithData = resolutionByTopic.filter((row) => row.total > 0);
  const lowestTopic =
    topicsWithData.length > 0
      ? [...topicsWithData].sort(
          (left, right) => left.ai / left.total - right.ai / right.total,
        )[0]!
      : null;
  const lowestRatio =
    lowestTopic && lowestTopic.total > 0
      ? lowestTopic.ai / lowestTopic.total
      : null;

  const totalResolved =
    summary ? summary.aiResolved + summary.humanResolved : 0;

  const outcomes = summary
    ? [
        {
          stage: "Conversations started",
          count: summary.totalConversations,
          pct: summary.totalConversations > 0 ? 100 : null,
          tone: "neutral" as const,
        },
        {
          stage: "AI resolved",
          count: summary.aiResolved,
          pct: pctOf(summary.aiResolved, summary.totalConversations),
          tone: "accent" as const,
        },
        {
          stage: "Human resolved",
          count: summary.humanResolved,
          pct: pctOf(summary.humanResolved, summary.totalConversations),
          tone: "info" as const,
        },
        {
          stage: "Open / pending",
          count: summary.openConversations,
          pct: pctOf(summary.openConversations, summary.totalConversations),
          tone: "neutral" as const,
        },
        {
          stage: "Escalations recorded",
          count: summary.escalations,
          pct: pctOf(summary.escalations, summary.totalConversations),
          tone: "warning" as const,
        },
      ]
    : [];

  const volumeChartData = compare ? comparison : metricTrend.volume;
  const volumeChartKeys = compare
    ? [
        { key: "current", name: "Current period", color: "var(--ac-primary)" },
        { key: "previous", name: "Previous period", color: "var(--st-neutral)" },
      ]
    : [
        { key: "ai", name: "AI handled", color: "var(--ac-primary)" },
        { key: "human", name: "Human handled", color: "var(--st-info)" },
      ];

  const exportCsv = async () => {
    const file = await exportAction.run(period);
    if (file) downloadCsv(file);
  };

  const scrollToTopics = () => {
    document
      .getElementById("analytics-topic-breakdown")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="pb-12">
      <PageHeader
        title="Analytics"
        description="Quality, containment and efficiency reporting across every conversation the agent has handled."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<FileSpreadsheet className="h-3.5 w-3.5" />}
              disabled
              title="Scheduled report delivery is not provided by the control-plane API."
            >
              Schedule report
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Download className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              onClick={exportCsv}
            >
              Export CSV
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-2 shadow-[var(--sh-card)]">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 px-1 text-[12px] font-medium text-[var(--tx-tertiary)]">
              <CalendarDays className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Period</span>
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
              {periods.map((p) => (
                <button
                  key={p.value}
                  onClick={() => setPeriod(p.value)}
                  aria-pressed={period === p.value}
                  className={cn(
                    "h-7 rounded-[6px] px-2.5 text-[12px] font-semibold transition-colors",
                    period === p.value
                      ? "bg-[var(--bg-surface)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                      : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <Divider />
            <button
              type="button"
              onClick={() => setCompare((v) => !v)}
              aria-pressed={compare}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-[12px] font-semibold shadow-[var(--sh-card)] transition-colors",
                compare
                  ? "border-[var(--bd-strong)] bg-[var(--bg-inset)] text-[var(--tx-primary)]"
                  : "border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)] hover:border-[var(--bd-strong)] hover:text-[var(--tx-primary)]",
              )}
            >
              <span
                className={cn(
                  "flex h-3.5 w-3.5 items-center justify-center rounded-[4px] border transition-colors",
                  compare
                    ? "border-[var(--ac-primary)] bg-[var(--ac-primary)] text-[var(--ac-primary-fg)]"
                    : "border-[var(--bd-strong)] bg-[var(--bg-surface)]",
                )}
              >
                {compare && (
                  <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m5 12 5 5 9-9" />
                  </svg>
                )}
              </span>
              <span className="hidden xl:inline">Compare to previous period</span>
              <span className="xl:hidden">Compare period</span>
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              iconRight={<ChevronDown className="h-3 w-3" />}
              disabled
              title="Channel filtering is not supported by the analytics endpoint."
            >
              All channels
            </Button>
            <Button
              variant="secondary"
              size="sm"
              iconRight={<ChevronDown className="h-3 w-3" />}
              disabled
              title="Agent filtering is not supported by the analytics endpoint."
            >
              All agents
            </Button>
          </div>
        </div>
      </PageHeader>

      {exportAction.error && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineError message={exportAction.error} />
        </div>
      )}

      {showLoading && <LoadingState label="Loading live analytics..." rows={5} />}
      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={resource.error} onRetry={resource.refetch} />
        </div>
      )}

      {showData && data && summary && (
        <>
          {/* ------------------------------ KPI GRID ----------------------------- */}
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard
                label="Conversation volume"
                value={formatNumber(summary.totalConversations)}
                delta={summary.totalConversationsDelta ?? undefined}
                trend={deltaTrend(summary.totalConversationsDelta)}
                deltaLabel={
                  summary.totalConversationsDelta == null
                    ? "vs previous period: —"
                    : "vs previous period"
                }
                tone="neutral"
              />
              <StatCard
                label="AI resolution rate"
                value={formatDecimal(summary.aiResolvedShare, 1)}
                unit={summary.aiResolvedShare == null ? undefined : "%"}
                delta={summary.aiResolvedDelta ?? undefined}
                trend={deltaTrend(summary.aiResolvedDelta)}
                deltaLabel={`${formatNumber(summary.aiResolved)} conversations`}
                tone="accent"
              />
              <StatCard
                label="Escalation rate"
                value={formatDecimal(summary.escalationShare, 1)}
                unit={summary.escalationShare == null ? undefined : "%"}
                delta={summary.escalationsDelta ?? undefined}
                trend={deltaTrend(summary.escalationsDelta)}
                deltaLabel={`${formatNumber(summary.escalations)} escalations`}
                tone="warning"
              />
              <StatCard
                label="Avg. response time"
                value={formatDecimal(summary.avgResponseMinutes, 1)}
                unit={summary.avgResponseMinutes == null ? undefined : "min"}
                delta={summary.avgResponseDelta ?? undefined}
                trend={deltaTrend(summary.avgResponseDelta)}
                deltaLabel="first response"
                tone="info"
              />
              <StatCard
                label="Containment rate"
                value={formatDecimal(summary.containmentRate, 1)}
                unit={summary.containmentRate == null ? undefined : "%"}
                deltaLabel={`${formatNumber(summary.aiResolved)} AI-resolved conversations`}
                tone="success"
              />
              <StatCard
                label="Customer satisfaction"
                value={formatDecimal(summary.csat, 1)}
                unit={summary.csat == null ? undefined : "/ 5"}
                delta={summary.csatDelta ?? undefined}
                trend={deltaTrend(summary.csatDelta)}
                deltaLabel={`${formatNumber(summary.feedbackCount)} responses`}
                tone="success"
              />
            </div>
          </div>

          {/* --------------------------- MAIN TREND ------------------------------ */}
          <div className="px-4 pt-4 sm:px-6">
            <Card>
              <CardHeader
                title={
                  tab === "volume"
                    ? "Conversation volume"
                    : tab === "resolution"
                      ? "AI vs human resolution"
                      : "Quality indicators"
                }
                description={`Breakdown for the selected ${periodLabel.toLowerCase()} window`}
                action={
                  <div className="flex items-center gap-3">
                    {tab === "volume" && compare && (
                      <LegendRow
                        items={[
                          { label: "Current", color: toneHex.accent },
                          { label: "Previous", color: toneHex.neutral },
                        ]}
                      />
                    )}
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
                      {[
                        { id: "volume", label: "Volume" },
                        { id: "resolution", label: "Resolution" },
                        { id: "quality", label: "Quality" },
                      ].map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setTab(t.id)}
                          className={cn(
                            "h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors",
                            tab === t.id
                              ? "bg-[var(--bg-raised)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                              : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                          )}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                }
              />
              <div className="px-2 py-4">
                {tab === "volume" &&
                  ((compare ? !hasComparisonData : !hasVolumeTrend) ? (
                    <EmptyState
                      compact
                      icon={<CalendarDays className="h-5 w-5" />}
                      title="No volume data"
                      description="Conversation volume for this window will appear here."
                    />
                  ) : (
                    <TrendArea
                      data={volumeChartData}
                      height={280}
                      keys={volumeChartKeys}
                    />
                  ))}
                {tab === "resolution" &&
                  (!hasVolumeTrend ? (
                    <EmptyState
                      compact
                      icon={<CalendarDays className="h-5 w-5" />}
                      title="No resolution trend data"
                      description="Daily AI and human outcomes will appear here."
                    />
                  ) : (
                    <TrendArea
                      data={metricTrend.volume}
                      height={280}
                      stacked
                      keys={[
                        { key: "ai", name: "AI resolved", color: "var(--ac-primary)" },
                        {
                          key: "human",
                          name: "Human resolved",
                          color: "var(--st-info)",
                        },
                      ]}
                    />
                  ))}
                {tab === "quality" &&
                  (!hasCsatSeries ? (
                    <EmptyState
                      compact
                      icon={<CalendarDays className="h-5 w-5" />}
                      title="No quality trend data"
                      description="Customer satisfaction scores will appear once feedback is collected in this period."
                    />
                  ) : (
                    <TrendLine
                      data={metricTrend.csat}
                      height={280}
                      yDomain={[0, 5]}
                      keys={[
                        { key: "csat", name: "CSAT score", color: "var(--st-success)" },
                      ]}
                    />
                  ))}
              </div>
            </Card>
          </div>

          {/* --------------------- RESOLUTION BREAKDOWN + FUNNEL ------------------ */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-3">
            <Card className="xl:col-span-2" id="analytics-topic-breakdown">
              <CardHeader
                title="Resolution by topic"
                description="AI containment and human involvement per topic area"
              />
              {resolutionByTopic.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Percent className="h-5 w-5" />}
                  title="No topic resolution data"
                  description="Conversations in this window will be grouped by topic here."
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-2">
                  <StackedBars
                    data={resolutionByTopic}
                    height={230}
                    keys={[
                      { key: "ai", name: "AI resolved", color: "var(--ac-primary)" },
                      { key: "human", name: "Human resolved", color: "var(--st-info)" },
                    ]}
                  />
                  <div className="space-y-2">
                    {resolutionByTopic.map((t) => {
                      const ratio = t.total > 0 ? t.ai / t.total : null;
                      const aiPct = ratio == null ? null : Math.round(ratio * 100);
                      return (
                        <div
                          key={t.name}
                          className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
                        >
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--tx-primary)]">
                              {t.name}
                            </span>
                            <span className="shrink-0 text-[12px] font-semibold tabular-nums text-[var(--tx-primary)]">
                              {aiPct == null ? "—" : `${aiPct}%`}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <Progress
                              value={aiPct ?? 0}
                              size="sm"
                              className="flex-1"
                              tone={
                                aiPct == null
                                  ? "neutral"
                                  : aiPct > 80
                                    ? "accent"
                                    : aiPct > 70
                                      ? "warning"
                                      : "danger"
                              }
                            />
                            <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--tx-tertiary)]">
                              {formatNumber(t.total)} conv
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Resolution funnel"
                description="Conversation outcomes in the selected window"
              />
              <div className="space-y-3 px-4 py-4">
                {outcomes.map((s, index) => (
                  <div key={s.stage}>
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate text-[var(--tx-secondary)]">
                        {s.stage}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-[var(--tx-primary)]">
                        {formatNumber(s.count)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div
                        className="h-2.5 rounded-full transition-all"
                        style={{
                          width: `${Math.max(0, Math.min(100, s.pct ?? 0))}%`,
                          background:
                            s.tone === "accent"
                              ? "var(--ac-primary)"
                              : s.tone === "info"
                                ? "var(--st-info)"
                                : s.tone === "warning"
                                  ? "var(--st-warning)"
                                  : "var(--st-neutral)",
                          opacity: 1 - index * 0.12,
                        }}
                      />
                      <span className="w-11 shrink-0 text-right text-[10.5px] tabular-nums text-[var(--tx-tertiary)]">
                        {s.pct == null ? "—" : `${s.pct.toFixed(1)}%`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* ---------------------- RETRIEVAL + TOOL HEALTH --------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-2">
            <Card padded={false}>
              <CardHeader
                title="Retrieval performance"
                description="Grounded answers, citation coverage and golden retrieval over the last 30 days"
                icon={<Database className="h-3.5 w-3.5" />}
              />
              {retrievalQuality.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Database className="h-5 w-5" />}
                  title="No retrieval metrics"
                  description="Grounded answers and citation coverage will appear once invocations are recorded."
                />
              ) : (
                <>
                  <div className="px-4 py-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {retrievalQuality.slice(0, 4).map((r, index) => {
                        const colors = [
                          "var(--ac-primary)",
                          "var(--st-info)",
                          "var(--st-purple)",
                          "var(--st-warning)",
                        ];
                        return r.pct == null ? (
                          <div
                            key={r.bucket}
                            className="flex flex-col items-center justify-center text-[var(--tx-tertiary)]"
                            style={{ width: 92, height: 92 }}
                          >
                            <span className="text-[18px] font-semibold tabular-nums text-[var(--tx-primary)]">
                              —
                            </span>
                            <span className="text-[10.5px]">{r.bucket}</span>
                          </div>
                        ) : (
                          <RadialMeter
                            key={r.bucket}
                            value={r.pct}
                            label={r.bucket}
                            color={colors[index % colors.length]}
                            size={92}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <Table>
                    <thead>
                      <tr>
                        <Th>Metric</Th>
                        <Th align="right">Current</Th>
                        <Th align="right">Target</Th>
                        <Th align="right">Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {retrievalQuality.map((r) => (
                        <tr key={r.bucket} className="hover:bg-[var(--bd-subtle)]">
                          <Td className="font-medium text-[var(--tx-primary)]">
                            {r.bucket}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {r.pct == null ? "—" : `${r.pct.toFixed(1)}%`}
                          </Td>
                          <Td align="right" className="tabular-nums text-[var(--tx-tertiary)]">
                            {r.target == null ? "—" : `${r.target.toFixed(1)}%`}
                          </Td>
                          <Td align="right">
                            {r.pct == null ? (
                              <Badge tone="neutral">No data</Badge>
                            ) : r.target == null ? (
                              <Badge tone="neutral">No target</Badge>
                            ) : r.pct >= r.target ? (
                              <Badge tone="success">On target</Badge>
                            ) : (
                              <Badge tone="warning">Below target</Badge>
                            )}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </>
              )}
            </Card>

            <Card padded={false}>
              <CardHeader
                title="Tool execution health"
                description="Reliability of every tool the agent can call"
                icon={<Wrench className="h-3.5 w-3.5" />}
              />
              {toolExecutions.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Wrench className="h-5 w-5" />}
                  title="No tool executions"
                  description="Tool calls recorded in this window will appear here."
                />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tool</Th>
                      <Th align="right">Calls</Th>
                      <Th align="right">Success</Th>
                      <Th align="right">Avg latency</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {toolExecutions.map((t) => (
                      <tr key={t.name} className="hover:bg-[var(--bd-subtle)]">
                        <Td>
                          <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                            {t.name}
                          </code>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatNumber(t.calls)}
                        </Td>
                        <Td align="right">
                          <span
                            className="inline-flex items-center gap-1.5 font-medium tabular-nums"
                            style={{
                              color:
                                t.success == null
                                  ? "var(--tx-tertiary)"
                                  : t.success >= 99
                                    ? "var(--st-success)"
                                    : t.success >= 95
                                      ? "var(--st-warning)"
                                      : "var(--st-danger)",
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{
                                background:
                                  t.success == null
                                    ? "var(--tx-disabled)"
                                    : t.success >= 99
                                      ? "var(--st-success)"
                                      : t.success >= 95
                                        ? "var(--st-warning)"
                                        : "var(--st-danger)",
                              }}
                            />
                            {t.success == null ? "—" : `${t.success}%`}
                          </span>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatDurationMs(t.avgMs)}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>

          {/* --------------------------- AGENT TABLE ---------------------------- */}
          <div className="px-4 pt-4 sm:px-6">
            <Section
              title="Agent comparison"
              description="Side-by-side outcomes for agent versions invoked in this period"
              action={
                <Button
                  variant="ghost"
                  size="xs"
                  iconRight={<ArrowUpRight className="h-3.5 w-3.5" />}
                  disabled
                  title="Agent drill-down is not provided by the analytics endpoint."
                >
                  Full breakdown
                </Button>
              }
            >
              <Card padded={false}>
                {performances.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Gauge className="h-5 w-5" />}
                    title="No agent invocations in this period"
                    description="Agent-level outcome comparisons will appear once the agent handles conversations."
                  />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Agent</Th>
                        <Th align="right">Invocations</Th>
                        <Th align="right">Resolved</Th>
                        <Th align="right">Containment</Th>
                        <Th align="right">CSAT</Th>
                        <Th align="right">Response</Th>
                        <Th align="right">Version</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {performances.map((a) => (
                        <tr key={a.key} className="hover:bg-[var(--bd-subtle)]">
                          <Td className="font-medium text-[var(--tx-primary)]">
                            {a.name}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(a.invocations)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(a.resolved)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {a.containment == null
                              ? "-"
                              : `${Math.round(a.containment * 100)}%`}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatDecimal(a.csat, 1)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {a.rt == null ? "-" : `${a.rt}s`}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {a.version == null ? "—" : `v${a.version}`}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>
            </Section>
          </div>

          {/* --------------------------- SUMMARY CARDS -------------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-3">
            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ac-soft)] text-[var(--ac-text)]">
                  <Target className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                    Containment rate
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                    AI-resolved share of closed conversations in this period.
                  </p>
                  <div className="mt-2.5">
                    <Progress
                      value={summary.containmentRate ?? 0}
                      tone="accent"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] tabular-nums text-[var(--tx-tertiary)]">
                    {summary.containmentRate == null
                      ? "No closed conversations to measure containment yet."
                      : `Currently ${formatPercent(summary.containmentRate)} · ${formatNumber(summary.aiResolved)} of ${formatNumber(totalResolved)} closed conversations.`}
                  </p>
                </div>
              </div>
            </Card>

            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--st-info-soft)] text-[var(--st-info)]">
                  <Gauge className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                    Operational health
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
                    <InlineStat
                      label="Retrieval success"
                      value={formatPercent(summary.retrievalSuccessPct)}
                      tone={
                        summary.retrievalSuccessPct == null ? undefined : "success"
                      }
                    />
                    <InlineStat
                      label="Tool success rate"
                      value={formatPercent(summary.toolSuccessPct)}
                      tone={summary.toolSuccessPct == null ? undefined : "success"}
                    />
                    <InlineStat
                      label="Peak concurrency"
                      value={formatNumber(summary.peakConcurrency)}
                    />
                    <InlineStat
                      label="Active escalations"
                      value={formatNumber(summary.activeEscalations)}
                    />
                  </div>
                </div>
              </div>
            </Card>

            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--st-warning-soft)] text-[var(--st-warning)]">
                  <Percent className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                    Biggest opportunity
                  </p>
                  {lowestTopic && lowestRatio != null ? (
                    <>
                      <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                        {lowestTopic.name} has the lowest AI resolution share:{" "}
                        {formatPercent(lowestRatio * 100)} of{" "}
                        {formatNumber(lowestTopic.total)} conversations were resolved
                        by AI.
                      </p>
                      <div className="mt-2.5">
                        <Progress value={lowestRatio * 100} tone="warning" />
                      </div>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="mt-2 px-0"
                        iconRight={<ArrowUpRight className="h-3 w-3" />}
                        onClick={scrollToTopics}
                      >
                        View topic breakdown
                      </Button>
                    </>
                  ) : (
                    <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                      No topic outcomes are available for this period.
                    </p>
                  )}
                </div>
              </div>
            </Card>
          </div>

          {/* ------------------------------ CHANNEL ----------------------------- */}
          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Channel distribution"
                description="Conversation volume by channel"
              />
              {!hasChannelMix ? (
                <EmptyState
                  compact
                  icon={<Percent className="h-5 w-5" />}
                  title="No channel data"
                  description="Conversation channels in this period will appear here."
                />
              ) : (
                <div className="grid grid-cols-1 items-center gap-4 px-4 py-4 sm:grid-cols-2">
                  <DonutChart
                    data={channelMix}
                    height={170}
                    totalLabel={formatNumber(summary.totalConversations)}
                    totalSub="conversations"
                  />
                  <ul className="space-y-2">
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
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Response time by period"
                description="Average minutes to first response per bucket"
              />
              {hasResponseSeries ? (
                <div className="px-2 py-4">
                  <GroupedBars
                    data={responseSeries}
                    height={220}
                    keys={[
                      {
                        key: "response",
                        name: "Avg response (min)",
                        color: "var(--st-info)",
                      },
                    ]}
                    layout="horizontal"
                  />
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<CalendarDays className="h-5 w-5" />}
                  title="No response time samples"
                  description="Response times will appear once conversations receive a first reply."
                />
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Divider() {
  return <div className="hidden h-5 w-px shrink-0 bg-[var(--bd-default)] sm:block" />;
}
