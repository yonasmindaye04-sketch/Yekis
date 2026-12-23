// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  buildDayBuckets,
  deltaPct,
  pct,
  round,
  rangeDays,
  rangeStart,
  parseRange,
  relativeTime,
  type RangeKey,
} from "./helpers.js";
import { listSupportTeam, loadAgentIdentity } from "./shared.js";
import { getSetting } from "./defaults.js";
import { DEFAULT_TESTING_SETTINGS } from "./defaults.js";
import { listHandoff } from "./conversations.js";
import { userDisplayName } from "./helpers.js";

type ResolutionKind = "ai" | "human" | "open";

function resolutionKind(
  conversation: { status: string },
  meta: { resolutionSource?: string | null } | undefined,
): ResolutionKind {
  if (meta?.resolutionSource === "AI") return "ai";
  if (meta?.resolutionSource === "HUMAN") return "human";
  if (conversation.status === "CLOSED") return "human";
  return "open";
}

interface Bucket {
  key: string;
  label: string;
  start: Date;
  end: Date;
}

function hourlyBuckets(hours: number, now: Date): Bucket[] {
  const end = new Date(now);
  const startBase = new Date(now.getTime() - hours * 3_600_000);
  const buckets: Bucket[] = [];
  for (let i = 0; i < hours; i += 1) {
    const start = new Date(startBase.getTime() + i * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    buckets.push({
      key: start.toISOString(),
      label: `${String(start.getUTCHours()).padStart(2, "0")}:00`,
      start,
      end,
    });
  }
  return buckets;
}

function monthlyBuckets(months: number, now: Date): Bucket[] {
  const buckets: Bucket[] = [];
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const start = new Date(
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - offset, 1),
    );
    const end = new Date(
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - offset + 1, 1),
    );
    buckets.push({
      key: start.toISOString().slice(0, 7),
      label: start.toLocaleString("en-US", {
        month: "short",
        timeZone: "UTC",
      }),
      start,
      end,
    });
  }
  return buckets;
}

function dailyBuckets(days: number, now: Date): Bucket[] {
  return buildDayBuckets(days, now).map((bucket) => ({
    ...bucket,
    label: bucket.start.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
  }));
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function freshnessScore(latestUpdate: Date, now: Date): number {
  const days = Math.max(0, (now.getTime() - latestUpdate.getTime()) / 86_400_000);
  if (days <= 14) return 100;
  return clampPct(100 - (days - 14) * 0.9);
}

interface FeedbackStats {
  count: number;
  helpful: number;
  csat: number | null;
}

async function feedbackBetween(start: Date, end: Date): Promise<FeedbackStats> {
  const rows = await prisma.aiAssistantFeedback.findMany({
    where: { createdAt: { gte: start, lt: end } },
    select: { helpful: true },
  });
  const helpful = rows.filter((row) => row.helpful).length;
  return {
    count: rows.length,
    helpful,
    csat: rows.length === 0 ? null : round((helpful / rows.length) * 5, 2),
  };
}

interface WindowConversation {
  id: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  firstRespondedAt: Date | null;
  creatorId: string;
  assignedStaffId: string | null;
}

interface WindowMeta {
  conversationId: string;
  status: string;
  topic: string | null;
  channel: string;
  resolutionSource: string | null;
  escalatedAt: Date | null;
  resolvedAt: Date | null;
}

interface WindowData {
  conversations: WindowConversation[];
  metas: Map<string, WindowMeta>;
  messages: Map<string, { conversationId: string; senderId: string; createdAt: Date }[]>;
  feedback: FeedbackStats;
}

async function loadWindow(start: Date, end: Date): Promise<WindowData> {
  const conversations = await prisma.conversation.findMany({
    where: { type: "SUPPORT", createdAt: { gte: start, lt: end } },
    select: {
      id: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      resolvedAt: true,
      firstRespondedAt: true,
      creatorId: true,
      assignedStaffId: true,
    },
  });
  const ids = conversations.map((conversation) => conversation.id);
  const [metaRows, messageRows, feedback] = await Promise.all([
    ids.length
      ? prisma.aiConversationMeta.findMany({
          where: { conversationId: { in: ids } },
          select: {
            conversationId: true,
            status: true,
            topic: true,
            channel: true,
            resolutionSource: true,
            escalatedAt: true,
            resolvedAt: true,
          },
        })
      : Promise.resolve([]),
    ids.length
      ? prisma.chatMessage.findMany({
          where: { conversationId: { in: ids } },
          orderBy: { createdAt: "asc" },
          select: { conversationId: true, senderId: true, createdAt: true },
        })
      : Promise.resolve([]),
    feedbackBetween(start, end),
  ]);
  const metas = new Map(metaRows.map((row) => [row.conversationId, row]));
  const messages = new Map<
    string,
    { conversationId: string; senderId: string; createdAt: Date }[]
  >();
  for (const message of messageRows) {
    const list = messages.get(message.conversationId) ?? [];
    list.push(message);
    messages.set(message.conversationId, list);
  }
  return { conversations, metas, messages, feedback };
}

interface SummaryMetrics {
  totalConversations: number;
  aiResolved: number;
  humanResolved: number;
  openConversations: number;
  escalations: number;
  avgResponseMinutes: number | null;
  csat: number | null;
  feedbackCount: number;
}

function firstResponseDate(
  conversation: WindowConversation,
  messages: { senderId: string; createdAt: Date }[] | undefined,
): Date | null {
  if (conversation.firstRespondedAt) return conversation.firstRespondedAt;
  const reply = messages?.find((message) => message.senderId !== conversation.creatorId);
  return reply?.createdAt ?? null;
}

function computeSummary(data: WindowData): SummaryMetrics {
  let aiResolved = 0;
  let humanResolved = 0;
  let openConversations = 0;
  let escalations = 0;
  const responseMinutes: number[] = [];
  for (const conversation of data.conversations) {
    const meta = data.metas.get(conversation.id);
    const kind = resolutionKind(conversation, meta);
    if (kind === "ai") aiResolved += 1;
    else if (kind === "human") humanResolved += 1;
    else openConversations += 1;
    if (meta?.status === "ESCALATED" || meta?.escalatedAt) escalations += 1;
    const first = firstResponseDate(conversation, data.messages.get(conversation.id));
    if (first) {
      const minutes = (first.getTime() - conversation.createdAt.getTime()) / 60_000;
      if (minutes >= 0) responseMinutes.push(minutes);
    }
  }
  return {
    totalConversations: data.conversations.length,
    aiResolved,
    humanResolved,
    openConversations,
    escalations,
    avgResponseMinutes:
      responseMinutes.length === 0
        ? null
        : round(
            responseMinutes.reduce((sum, value) => sum + value, 0) /
              responseMinutes.length,
            1,
          ),
    csat: data.feedback.csat,
    feedbackCount: data.feedback.count,
  };
}

interface AnalyticsWindow {
  rangeKey: RangeKey | null;
  periodKey: string;
  days: number;
  start: Date;
  end: Date;
  previousStart: Date;
  previousEnd: Date;
  bucketKind: "hourly" | "daily" | "monthly";
}

function buildAnalyticsWindow(
  period: string,
  now: Date,
): AnalyticsWindow {
  if (period === "24h") {
    return {
      rangeKey: "24h",
      periodKey: "24h",
      days: 1,
      start: new Date(now.getTime() - 24 * 3_600_000),
      end: now,
      previousStart: new Date(now.getTime() - 48 * 3_600_000),
      previousEnd: new Date(now.getTime() - 24 * 3_600_000),
      bucketKind: "hourly",
    };
  }
  const days =
    period === "7d" || period === "7 days"
      ? 7
      : period === "90d" || period === "90 days"
        ? 90
        : period === "12m" || period === "12 months" || period === "365d"
          ? 365
          : 30;
  const start = new Date(now.getTime() - days * 86_400_000);
  return {
    rangeKey: days === 7 ? "7d" : days === 90 ? "90d" : days === 365 ? null : "30d",
    periodKey:
      days === 7 ? "7d" : days === 90 ? "90d" : days === 365 ? "12m" : "30d",
    days,
    start,
    end: now,
    previousStart: new Date(start.getTime() - days * 86_400_000),
    previousEnd: start,
    bucketKind: days === 365 ? "monthly" : "daily",
  };
}

function bucketsFor(window: AnalyticsWindow, now: Date): Bucket[] {
  if (window.bucketKind === "hourly") return hourlyBuckets(24, now);
  if (window.bucketKind === "monthly") return monthlyBuckets(12, now);
  return dailyBuckets(window.days, now);
}

function bucketFor(date: Date, buckets: Bucket[]): Bucket | undefined {
  return buckets.find(
    (bucket) => date >= bucket.start && date < bucket.end,
  );
}

function buildTopicRows(
  data: WindowData,
): { name: string; ai: number; human: number; open: number; total: number }[] {
  const map = new Map<
    string,
    { name: string; ai: number; human: number; open: number }
  >();
  for (const conversation of data.conversations) {
    const meta = data.metas.get(conversation.id);
    const name = meta?.topic?.trim() || "Uncategorised";
    const row = map.get(name) ?? { name, ai: 0, human: 0, open: 0 };
    const kind = resolutionKind(conversation, meta);
    if (kind === "ai") row.ai += 1;
    else if (kind === "human") row.human += 1;
    else row.open += 1;
    map.set(name, row);
  }
  return Array.from(map.values())
    .map((row) => ({ ...row, total: row.ai + row.human + row.open }))
    .sort((left, right) => right.total - left.total || left.name.localeCompare(right.name))
    .slice(0, 8);
}

function buildChannelRows(
  data: WindowData,
): { name: string; value: number; tone: string; channel: string }[] {
  const tones: Record<string, string> = {
    chat: "accent",
    email: "info",
    api: "purple",
    phone: "warning",
  };
  const labels: Record<string, string> = {
    chat: "Live chat",
    email: "Email",
    api: "API / webhook",
    phone: "Phone",
  };
  const counts = new Map<string, number>();
  for (const conversation of data.conversations) {
    const meta = data.metas.get(conversation.id);
    const channel = (meta?.channel ?? "chat").toLowerCase();
    counts.set(channel, (counts.get(channel) ?? 0) + 1);
  }
  const channels = ["chat", "email", "api", "phone"];
  return channels.map((channel) => ({
    name: labels[channel]!,
    channel,
    value: counts.get(channel) ?? 0,
    tone: tones[channel]!,
  }));
}

function buildResolutionSplit(data: WindowData) {
  let ai = 0;
  let human = 0;
  let open = 0;
  for (const conversation of data.conversations) {
    const kind = resolutionKind(conversation, data.metas.get(conversation.id));
    if (kind === "ai") ai += 1;
    else if (kind === "human") human += 1;
    else open += 1;
  }
  return [
    { name: "AI resolved", value: ai, tone: "accent" },
    { name: "Human resolved", value: human, tone: "info" },
    { name: "Open / pending", value: open, tone: "warning" },
  ];
}

async function buildAgentPerformance(
  start: Date,
  end: Date,
): Promise<
  {
    name: string;
    version: number | null;
    resolved: number;
    csat: number | null;
    rt: number;
    escalations: number;
    containment: number;
    invocations: number;
  }[]
> {
  const invocations = await prisma.aiInvocation.findMany({
    where: { createdAt: { gte: start, lt: end } },
    select: {
      configVersion: true,
      latencyMs: true,
      conversationId: true,
    },
  });
  if (invocations.length === 0) return [];
  const conversationIds = Array.from(
    new Set(
      invocations
        .map((row) => row.conversationId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const metas = conversationIds.length
    ? await prisma.aiConversationMeta.findMany({
        where: { conversationId: { in: conversationIds } },
        select: { conversationId: true, resolutionSource: true, status: true },
      })
    : [];
  const metaByConversation = new Map(metas.map((row) => [row.conversationId, row]));

  const groups = new Map<
    number | -1,
    {
      latencyTotal: number;
      count: number;
      conversations: Set<string>;
    }
  >();
  for (const row of invocations) {
    const key = row.configVersion ?? -1;
    const group = groups.get(key) ?? {
      latencyTotal: 0,
      count: 0,
      conversations: new Set<string>(),
    };
    group.count += 1;
    group.latencyTotal += row.latencyMs;
    if (row.conversationId) group.conversations.add(row.conversationId);
    groups.set(key, group);
  }

  const rows: {
    name: string;
    version: number | null;
    resolved: number;
    csat: number | null;
    rt: number;
    escalations: number;
    containment: number;
    invocations: number;
  }[] = [];
  for (const [version, group] of groups) {
    let resolved = 0;
    let escalations = 0;
    for (const conversationId of group.conversations) {
      const meta = metaByConversation.get(conversationId);
      if (meta?.resolutionSource === "AI") resolved += 1;
      if (meta?.status === "ESCALATED") escalations += 1;
    }
    rows.push({
      name: version > 0 ? `Support Agent v${version}` : "Support Agent",
      version: version > 0 ? version : null,
      resolved,
      csat: null,
      rt: round(group.latencyTotal / group.count / 1000, 2),
      escalations,
      containment:
        group.conversations.size === 0
          ? 0
          : round(resolved / group.conversations.size, 3),
      invocations: group.count,
    });
  }
  return rows.sort((left, right) => right.invocations - left.invocations);
}

async function buildKbHealth(now: Date) {
  const documents = await prisma.knowledgeDocument.findMany({
    where: { archivedAt: null },
    select: {
      id: true,
      category: true,
      status: true,
      updatedAt: true,
      _count: { select: { chunks: true } },
    },
  });
  const groups = new Map<
    string,
    {
      name: string;
      docs: number;
      chunks: number;
      latest: Date;
      indexed: number;
      processing: number;
      failed: number;
      stale: number;
    }
  >();
  for (const doc of documents) {
    const name = doc.category?.trim() || "Uncategorised";
    const group =
      groups.get(name) ??
      {
        name,
        docs: 0,
        chunks: 0,
        latest: doc.updatedAt,
        indexed: 0,
        processing: 0,
        failed: 0,
        stale: 0,
      };
    group.docs += 1;
    group.chunks += doc._count.chunks;
    if (doc.updatedAt > group.latest) group.latest = doc.updatedAt;
    const status = doc.status.toUpperCase();
    if (status === "FAILED") group.failed += 1;
    else if (status === "PROCESSING") group.processing += 1;
    else if (status === "INDEXED") {
      const ageDays = (now.getTime() - doc.updatedAt.getTime()) / 86_400_000;
      if (ageDays > 90) group.stale += 1;
      else group.indexed += 1;
    }
    groups.set(name, group);
  }
  return Array.from(groups.values())
    .map((group) => {
      const freshness = freshnessScore(group.latest, now);
      const coverage = clampPct((group.indexed / group.docs) * 100);
      let status: "healthy" | "stale" | "failed" | "processing" = "healthy";
      if (group.failed > 0 && group.failed >= group.docs / 2) status = "failed";
      else if (group.processing > 0) status = "processing";
      else if (group.stale > 0 || coverage < 60 || freshness < 60) status = "stale";
      return {
        name: group.name,
        docs: group.docs,
        chunks: group.chunks,
        freshness,
        coverage,
        status,
        latestUpdate: group.latest.toISOString(),
      };
    })
    .sort((left, right) => right.docs - left.docs || left.name.localeCompare(right.name));
}

async function buildRecentActivity(now: Date) {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const [auditRows, toolRows, workflowRuns, docRows] = await Promise.all([
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 40,
      include: {
        user: {
          select: {
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    }),
    prisma.aiToolExecution.findMany({
      orderBy: { createdAt: "desc" },
      take: 15,
    }),
    prisma.aiWorkflowRun.findMany({
      orderBy: { startedAt: "desc" },
      take: 10,
      include: { workflow: { select: { name: true } } },
    }),
    prisma.knowledgeDocument.findMany({
      where: { updatedAt: { gte: since } },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
  ]);

  type ActivityView = {
    id: string;
    type: string;
    title: string;
    detail: string;
    actor: string;
    time: string;
    createdAt: string;
    tone: string;
  };
  const items: ActivityView[] = [];

  function classifyAudit(eventType: string, action: string): {
    type: string;
    tone: string;
  } {
    const text = `${eventType} ${action}`.toUpperCase();
    if (text.includes("TOOL")) return { type: "tool", tone: "info" };
    if (text.includes("ESCALAT") || text.includes("HANDOFF")) {
      return { type: "escalation", tone: "danger" };
    }
    if (text.includes("KNOWLEDGE") || text.includes("DOCUMENT")) {
      return { type: "knowledge", tone: "accent" };
    }
    if (text.includes("WORKFLOW")) return { type: "workflow", tone: "success" };
    if (text.includes("CONFIG") || text.includes("SETTING") || text.includes("SECURITY") || text.includes("APPROVAL")) {
      return { type: "config", tone: "warning" };
    }
    if (text.includes("REPLY") || text.includes("NOTE") || text.includes("ASSIGN") || text.includes("RESOLVE") || text.includes("CLAIM") || text.includes("CONVERSATION")) {
      return { type: "human", tone: "purple" };
    }
    if (text.includes("TEST") || text.includes("EVAL")) {
      return { type: "workflow", tone: "success" };
    }
    return { type: "config", tone: "info" };
  }

  for (const row of auditRows) {
    const { type, tone } = classifyAudit(row.eventType, row.action ?? "");
    const actor = row.user ? userDisplayName(row.user) : "System";
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const reason =
      typeof metadata.reason === "string"
        ? metadata.reason
        : typeof metadata.note === "string"
          ? metadata.note
          : null;
    items.push({
      id: `audit:${row.id}`,
      type,
      title: (row.action ?? row.eventType).replace(/[._]/g, " "),
      detail: `${row.entityType} ${row.entityId}${reason ? ` · ${reason}` : ""}`,
      actor,
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      tone,
    });
  }
  for (const row of toolRows) {
    const failed = row.status !== "success";
    items.push({
      id: `tool:${row.id}`,
      type: "tool",
      title: failed
        ? `Tool call failed: ${row.toolName}`
        : `Executed ${row.toolName}`,
      detail: `${row.conversationId ?? "workflow"} · ${row.latencyMs}ms${row.error ? ` · ${row.error}` : ""}`,
      actor: "Yekis AI",
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      tone: failed ? "danger" : "info",
    });
  }
  for (const run of workflowRuns) {
    const failed = run.status === "FAILED" || run.status === "FAILED" || run.status === "ERROR";
    items.push({
      id: `workflow:${run.id}`,
      type: "workflow",
      title: `${run.workflow.name} ${failed ? "failed" : "executed"}`,
      detail: `${run.id.slice(-8)} · ${run.status.toLowerCase()}${run.durationMs != null ? ` · ${run.durationMs}ms` : ""}`,
      actor: "Workflow",
      time: relativeTime(run.startedAt, now),
      createdAt: run.startedAt.toISOString(),
      tone: failed ? "danger" : "success",
    });
  }
  for (const doc of docRows) {
    items.push({
      id: `doc:${doc.id}`,
      type: "knowledge",
      title: `${doc.status.toLowerCase() === "indexed" ? "Indexed" : doc.status.toLowerCase()} ${doc.title}`,
      detail: `${doc.category ?? "Uncategorised"} · ${doc.sourceType}`,
      actor: "System",
      time: relativeTime(doc.updatedAt, now),
      createdAt: doc.updatedAt.toISOString(),
      tone: "accent",
    });
  }
  return items
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 30);
}

export async function buildToolExecutionMetrics(start: Date, end: Date) {
  const rows = await prisma.aiToolExecution.groupBy({
    by: ["toolName", "status"],
    where: { createdAt: { gte: start, lt: end } },
    _count: { _all: true },
    _avg: { latencyMs: true },
  });
  const grouped = new Map<
    string,
    { name: string; calls: number; success: number; failure: number; latencyTotal: number; latencyCount: number }
  >();
  for (const row of rows) {
    const entry =
      grouped.get(row.toolName) ??
      {
        name: row.toolName,
        calls: 0,
        success: 0,
        failure: 0,
        latencyTotal: 0,
        latencyCount: 0,
      };
    const count = row._count._all;
    entry.calls += count;
    if (row.status === "success") entry.success += count;
    else entry.failure += count;
    entry.latencyTotal += (row._avg.latencyMs ?? 0) * count;
    entry.latencyCount += count;
    grouped.set(row.toolName, entry);
  }
  return Array.from(grouped.values())
    .map((row) => ({
      name: row.name,
      calls: row.calls,
      success: row.calls === 0 ? 0 : round((row.success / row.calls) * 100, 1),
      avgMs: row.latencyCount === 0 ? 0 : Math.round(row.latencyTotal / row.latencyCount),
    }))
    .sort((left, right) => right.calls - left.calls);
}

async function buildRetrievalQuality(now: Date) {
  const testingSettings = await getSetting("testing.settings", DEFAULT_TESTING_SETTINGS);
  const windowStart = new Date(now.getTime() - 30 * 86_400_000);
  const [groundedTotal, groundedTrue, withSources, invocationCount, goldenRuns] =
    await Promise.all([
      prisma.aiInvocation.count({
        where: { createdAt: { gte: windowStart }, grounded: { not: null } },
      }),
      prisma.aiInvocation.count({
        where: { createdAt: { gte: windowStart }, grounded: true },
      }),
      prisma.aiInvocation.count({
        where: {
          createdAt: { gte: windowStart },
          grounded: { not: null },
          sources: { isEmpty: false },
        },
      }),
      prisma.aiInvocation.count({
        where: { createdAt: { gte: windowStart }, grounded: { not: null } },
      }),
      prisma.aiEvalRun.findMany({
        where: { suite: "Golden Retrieval" },
        select: { passed: true, score: true, sources: true },
      }),
    ]);
  const goldenPassed = goldenRuns.filter((run) => run.passed).length;
  return [
    {
      bucket: "Grounded answers",
      pct: groundedTotal === 0 ? null : round((groundedTrue / groundedTotal) * 100, 1),
      target: null,
      sampleSize: groundedTotal,
    },
    {
      bucket: "Citation coverage",
      pct: invocationCount === 0 ? null : round((withSources / invocationCount) * 100, 1),
      target: null,
      sampleSize: invocationCount,
    },
    {
      bucket: "Golden retrieval pass rate",
      pct: goldenRuns.length === 0 ? null : round((goldenPassed / goldenRuns.length) * 100, 1),
      target: testingSettings.gate.retrievalPct,
      sampleSize: goldenRuns.length,
    },
  ];
}

/**
 * Shared analytics builder used by both the Overview (`/overview`) and the
 * Analytics screen (`/analytics`). Every figure is derived from persisted
 * rows in the requested window; with no activity the arrays are empty or zero
 * and rates are `null` so the UI can show an honest empty state.
 */
export async function buildAnalytics(
  period: string,
  now = new Date(),
): Promise<Record<string, unknown>> {
  const window = buildAnalyticsWindow(period, now);
  const [current, previous, agent, toolExecutions, retrievalQuality] =
    await Promise.all([
      loadWindow(window.start, window.end),
      loadWindow(window.previousStart, window.previousEnd),
      loadAgentIdentity(),
      buildToolExecutionMetrics(window.start, window.end),
      buildRetrievalQuality(now),
    ]);
  const cur = computeSummary(current);
  const prev = computeSummary(previous);
  const buckets = bucketsFor(window, now);

  const volume = buckets.map((bucket) => ({
    d: bucket.label,
    key: bucket.key,
    ai: 0,
    human: 0,
  }));
  const volumeByKey = new Map(volume.map((row) => [row.key, row]));
  const responseBuckets = new Map<string, number[]>();
  const csatBuckets = new Map<string, number[]>();

  for (const conversation of current.conversations) {
    const bucket = bucketFor(conversation.createdAt, buckets);
    if (!bucket) continue;
    const row = volumeByKey.get(bucket.key);
    if (!row) continue;
    const meta = current.metas.get(conversation.id);
    if (resolutionKind(conversation, meta) === "ai") row.ai += 1;
    else row.human += 1;
    const first = firstResponseDate(conversation, current.messages.get(conversation.id));
    if (first) {
      const minutes = (first.getTime() - conversation.createdAt.getTime()) / 60_000;
      if (minutes >= 0) {
        const list = responseBuckets.get(bucket.key) ?? [];
        list.push(minutes);
        responseBuckets.set(bucket.key, list);
      }
    }
  }
  const feedbackRows = await prisma.aiAssistantFeedback.findMany({
    where: { createdAt: { gte: window.start, lt: window.end } },
    select: { helpful: true, createdAt: true },
  });
  for (const row of feedbackRows) {
    const bucket = bucketFor(row.createdAt, buckets);
    if (!bucket) continue;
    const list = csatBuckets.get(bucket.key) ?? [];
    list.push(row.helpful ? 5 : 1);
    csatBuckets.set(bucket.key, list);
  }
  const responseTrend = buckets.map((bucket) => {
    const values = responseBuckets.get(bucket.key) ?? [];
    return {
      d: bucket.label,
      key: bucket.key,
      response:
        values.length === 0
          ? null
          : round(values.reduce((sum, value) => sum + value, 0) / values.length, 1),
      count: values.length,
    };
  });
  const csatTrend = buckets.map((bucket) => {
    const values = csatBuckets.get(bucket.key) ?? [];
    return {
      d: bucket.label,
      key: bucket.key,
      csat:
        values.length === 0
          ? null
          : round(values.reduce((sum, value) => sum + value, 0) / values.length, 2),
      count: values.length,
    };
  });

  // Comparison of current vs previous period volume aligned by bucket index.
  const prevStart = window.previousStart;
  const prevBuckets = buckets.map((bucket, index) => {
    const duration = bucket.end.getTime() - bucket.start.getTime();
    return {
      index,
      start: new Date(prevStart.getTime() + index * duration),
      end: new Date(prevStart.getTime() + (index + 1) * duration),
    };
  });
  const prevVolume = prevBuckets.map((bucket) => ({
    current: 0,
    previous: 0,
  }));
  for (const conversation of current.conversations) {
    const bucket = bucketFor(conversation.createdAt, buckets);
    if (!bucket) continue;
    const index = buckets.indexOf(bucket);
    if (index >= 0) prevVolume[index]!.current += 1;
  }
  for (const conversation of previous.conversations) {
    const index = prevBuckets.findIndex(
      (bucket) =>
        conversation.createdAt >= bucket.start && conversation.createdAt < bucket.end,
    );
    if (index >= 0) prevVolume[index]!.previous += 1;
  }
  const comparison = buckets.map((bucket, index) => ({
    d: bucket.label,
    key: bucket.key,
    current: prevVolume[index]!.current,
    previous: prevVolume[index]!.previous,
  }));

  const totalMessages = Array.from(current.messages.values()).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const handleTimes: number[] = [];
  const escalationsByConversation = new Map<string, Date>();
  for (const conversation of current.conversations) {
    const meta = current.metas.get(conversation.id);
    if (meta?.status === "ESCALATED" || meta?.escalatedAt) {
      escalationsByConversation.set(
        conversation.id,
        meta.escalatedAt ?? conversation.createdAt,
      );
    }
    if (conversation.status === "CLOSED") {
      const closedAt = conversation.resolvedAt ?? meta?.resolvedAt ?? conversation.updatedAt;
      const minutes = (closedAt.getTime() - conversation.createdAt.getTime()) / 60_000;
      if (minutes >= 0) handleTimes.push(minutes);
    }
  }
  const avgHandleMinutes =
    handleTimes.length === 0
      ? null
      : round(handleTimes.reduce((sum, value) => sum + value, 0) / handleTimes.length, 1);

  const totalCalls = toolExecutions.reduce((sum, row) => sum + row.calls, 0);
  const toolSuccessRate =
    totalCalls === 0
      ? null
      : round(
          toolExecutions.reduce((sum, row) => sum + row.success * row.calls, 0) /
            totalCalls,
          1,
        );

  const peakConcurrency = (() => {
    const events: { at: number; delta: number }[] = [];
    for (const conversation of current.conversations) {
      events.push({ at: conversation.createdAt.getTime(), delta: 1 });
      if (conversation.status === "CLOSED") {
        const closedAt =
          conversation.resolvedAt ??
          current.metas.get(conversation.id)?.resolvedAt ??
          conversation.updatedAt;
        events.push({ at: closedAt.getTime(), delta: -1 });
      }
    }
    events.sort((left, right) => left.at - right.at || left.delta - right.delta);
    let running = 0;
    let peak = 0;
    for (const event of events) {
      running += event.delta;
      if (running > peak) peak = running;
    }
    return peak;
  })();

  const summary = {
    totalConversations: cur.totalConversations,
    totalConversationsDelta: deltaPct(cur.totalConversations, prev.totalConversations),
    aiResolved: cur.aiResolved,
    aiResolvedShare: pct(cur.aiResolved, cur.totalConversations),
    aiResolvedDelta: deltaPct(cur.aiResolved, prev.aiResolved),
    humanResolved: cur.humanResolved,
    openConversations: cur.openConversations,
    escalations: cur.escalations,
    escalationShare: pct(cur.escalations, cur.totalConversations),
    escalationsDelta: deltaPct(cur.escalations, prev.escalations),
    avgResponseMinutes: cur.avgResponseMinutes,
    avgResponseDelta:
      cur.avgResponseMinutes != null && prev.avgResponseMinutes != null
        ? deltaPct(cur.avgResponseMinutes, prev.avgResponseMinutes)
        : null,
    csat: cur.csat,
    csatDelta:
      cur.csat != null && prev.csat != null ? deltaPct(cur.csat, prev.csat) : null,
    feedbackCount: cur.feedbackCount,
    containmentRate: pct(cur.aiResolved, cur.aiResolved + cur.humanResolved),
    messagesPerConversation:
      cur.totalConversations === 0
        ? null
        : round(totalMessages / cur.totalConversations, 1),
    avgHandleTimeMinutes: avgHandleMinutes,
    retrievalSuccessPct:
      invocationCountFromRetrieval(retrievalQuality, "Grounded answers"),
    toolSuccessPct: toolSuccessRate,
    peakConcurrency,
    activeEscalations: escalationsByConversation.size,
    previous: {
      totalConversations: prev.totalConversations,
      aiResolved: prev.aiResolved,
      humanResolved: prev.humanResolved,
      openConversations: prev.openConversations,
      escalations: prev.escalations,
      avgResponseMinutes: prev.avgResponseMinutes,
      csat: prev.csat,
      feedbackCount: prev.feedbackCount,
    },
  };

  const agentPerformance = await buildAgentPerformance(window.start, window.end);
  const kbHealth = await buildKbHealth(now);
  const recentActivity = await buildRecentActivity(now);
  const handoff = await listHandoff({ req: {} as AuthedRequest, tab: "pending" }).catch(
    () => ({ items: [] as unknown[] }),
  );
  const agentTeam = await listSupportTeam(now);

  return {
    rangeKey: window.rangeKey,
    periodKey: window.periodKey,
    days: window.days,
    from: window.start.toISOString(),
    to: window.end.toISOString(),
    generatedAt: now.toISOString(),
    agent,
    summary,
    metricTrend: {
      volume,
      response: responseTrend,
      csat: csatTrend,
    },
    resolutionSplit: buildResolutionSplit(current),
    resolutionByTopic: buildTopicRows(current),
    channelMix: buildChannelRows(current),
    agentPerformance,
    kbHealth,
    recentActivity,
    escalationQueue: "items" in handoff ? handoff.items : [],
    agentTeam,
    toolExecutions,
    retrievalQuality,
    comparison,
  };
}

function invocationCountFromRetrieval(
  rows: { bucket: string; pct: number | null }[],
  bucket: string,
): number | null {
  const row = rows.find((item) => item.bucket === bucket);
  return row?.pct ?? null;
}

export async function getOverview(params: {
  req: AuthedRequest;
  range?: unknown;
}) {
  const range = parseRange(params.range) as RangeKey;
  const data = await buildAnalytics(range, new Date());
  return {
    ...data,
    range,
  };
}

export async function getAnalytics(params: {
  req: AuthedRequest;
  period?: unknown;
}) {
  const raw =
    typeof params.period === "string" ? params.period.toLowerCase().trim() : "30d";
  const normalized =
    raw === "24h"
      ? "24h"
      : raw === "7d" || raw === "7 days" || raw === "7"
        ? "7d"
        : raw === "90d" || raw === "90 days" || raw === "90"
          ? "90d"
          : raw === "12m" || raw === "12 months" || raw === "365d" || raw === "365"
            ? "12m"
            : "30d";
  const data = await buildAnalytics(normalized, new Date());
  return { ...data, period: normalized };
}

function csvEscape(value: unknown): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function exportAnalyticsCsv(period: string): Promise<{
  filename: string;
  csv: string;
}> {
  const raw =
    typeof period === "string" ? period.toLowerCase().trim() : "30d";
  const normalized =
    raw === "7d" || raw === "7 days"
      ? "7d"
      : raw === "90d" || raw === "90 days"
        ? "90d"
        : raw === "12m" || raw === "12 months"
          ? "12m"
          : "30d";
  const data = await buildAnalytics(normalized, new Date());
  const summary = data.summary as Record<string, unknown>;
  const volume = ((data.metricTrend as { volume: { d: string; ai: number; human: number }[] })
    .volume ?? []);
  const lines: string[] = [];
  lines.push("section,metric,value");
  for (const [key, value] of Object.entries(summary)) {
    if (typeof value === "object" && value !== null) continue;
    lines.push(["summary", key, value].map(csvEscape).join(","));
  }
  lines.push("");
  lines.push("date,ai_handled,human_handled,total");
  for (const row of volume) {
    lines.push(
      [row.d, row.ai, row.human, row.ai + row.human].map(csvEscape).join(","),
    );
  }
  lines.push("");
  lines.push("topic,ai_resolved,human_resolved,open,total");
  for (const row of (data.resolutionByTopic as {
    name: string;
    ai: number;
    human: number;
    open: number;
    total: number;
  }[])) {
    lines.push(["", row.name, row.ai, row.human, row.open, row.total].slice(1).map(csvEscape).join(","));
  }
  return {
    filename: `ai-support-analytics-${normalized}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: lines.join("\n"),
  };
}

// Keep unused import guards for the helper module's range functions.
void rangeStart;
void rangeDays;
