// === IMPORTS ===
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { relativeTime, userDisplayName } from "./helpers.js";

export const LOG_CATEGORIES = [
  "Agent actions",
  "Tool executions",
  "Configuration changes",
  "Document updates",
  "Workflow executions",
  "Human interventions",
  "Failed operations",
] as const;

export type LogCategory = (typeof LOG_CATEGORIES)[number];

interface LogEntryView {
  id: string;
  category: LogCategory;
  actor: string;
  actorKind: "ai" | "human" | "system";
  action: string;
  target: string;
  result: "success" | "failed" | "pending";
  duration: string;
  durationMs: number | null;
  time: string;
  createdAt: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
}

function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "-";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function classifyAudit(eventType: string, action: string): LogCategory {
  const text = `${eventType} ${action}`.toUpperCase();
  if (/FAILED|DENIED|ERROR/.test(text)) return "Failed operations";
  if (/KNOWLEDGE|DOCUMENT|COLLECTION/.test(text)) return "Document updates";
  if (/WORKFLOW/.test(text)) return "Workflow executions";
  if (/TOOL/.test(text)) return "Tool executions";
  if (
    /REPLY|NOTE|ASSIGN|CLAIM|RESOLVE|HANDOFF|ESCALAT|CONVERSATION|MESSAGE|STATUS/.test(
      text,
    )
  ) {
    return "Human interventions";
  }
  if (/ANSWER|SUGGEST|DIGEST|DEAL|INVOCATION|ASSISTANT/.test(text)) {
    return "Agent actions";
  }
  return "Configuration changes";
}

function mapAuditResult(
  eventType: string,
  metadata: Record<string, unknown>,
): "success" | "failed" | "pending" {
  const text = eventType.toUpperCase();
  if (/FAILED|DENIED|ERROR/.test(text)) return "failed";
  if (/REQUEST|PENDING/.test(text)) return "pending";
  if (metadata.result === "failed" || metadata.result === "error") return "failed";
  return "success";
}

function auditActionName(eventType: string, action: string | null): string {
  if (action) return action;
  return eventType.toLowerCase();
}

async function buildLogEntries(limitPerSource = 400): Promise<LogEntryView[]> {
  const now = new Date();
  const [
    invocations,
    tools,
    workflowRuns,
    auditRows,
    approvals,
    evalRuns,
  ] = await Promise.all([
    prisma.aiInvocation.findMany({
      orderBy: { createdAt: "desc" },
      take: limitPerSource,
    }),
    prisma.aiToolExecution.findMany({
      orderBy: { createdAt: "desc" },
      take: limitPerSource,
    }),
    prisma.aiWorkflowRun.findMany({
      orderBy: { startedAt: "desc" },
      take: Math.min(limitPerSource, 200),
      include: { workflow: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limitPerSource,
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
    prisma.aiApprovalRequest.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.aiEvalRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { scenario: { select: { name: true } } },
    }),
  ]);

  const entries: LogEntryView[] = [];

  for (const row of invocations) {
    const failed = row.outcome !== "ok";
    const action =
      row.kind === "answer"
        ? "answer.generated"
        : row.kind === "suggest-replies"
          ? "suggest_replies.generated"
          : row.kind === "digest"
            ? "thread.digested"
            : row.kind === "deal"
              ? "deal_terms.generated"
              : `${row.kind}.generated`;
    const target = row.conversationId ?? row.userId ?? "platform";
    entries.push({
      id: `inv:${row.id}`,
      category: failed ? "Failed operations" : "Agent actions",
      actor: "Yekis AI",
      actorKind: "ai",
      action,
      target,
      result: failed ? "failed" : "success",
      duration: formatDuration(row.latencyMs),
      durationMs: row.latencyMs,
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      detail: failed
        ? row.error ?? `Outcome: ${row.outcome}`
        : row.answer
          ? row.answer.slice(0, 240)
          : row.question,
      metadata: {
        kind: row.kind,
        provider: row.provider,
        model: row.model,
        intent: row.intent,
        answeredBy: row.answeredBy,
        confidence: row.confidence,
        grounded: row.grounded,
        sources: row.sources,
        configVersion: row.configVersion,
        question: row.question,
      },
    });
  }

  for (const row of tools) {
    const failed = row.status !== "success";
    entries.push({
      id: `tool:${row.id}`,
      category: failed ? "Failed operations" : "Tool executions",
      actor: "Yekis AI",
      actorKind: "ai",
      action: row.toolName,
      target:
        row.conversationId ??
        (row.workflowRunId ? `workflow:${row.workflowRunId}` : "manual"),
      result: failed ? "failed" : "success",
      duration: formatDuration(row.latencyMs),
      durationMs: row.latencyMs,
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      detail: failed
        ? row.error ?? "Tool call failed"
        : "Tool call completed",
      metadata: {
        status: row.status,
        input: row.input,
        output: row.output,
        error: row.error,
      },
    });
  }

  for (const run of workflowRuns) {
    const failed = run.status === "FAILED" || run.status === "ERROR";
    const pending = run.status === "RUNNING";
    const inputRecord =
      run.input && typeof run.input === "object" && !Array.isArray(run.input)
        ? (run.input as Record<string, unknown>)
        : {};
    entries.push({
      id: `workflow:${run.id}`,
      category: failed ? "Failed operations" : "Workflow executions",
      actor: "Workflow",
      actorKind: "ai",
      action: failed ? "workflow.run.failed" : "workflow.run",
      target: `${run.workflow.name} · ${typeof inputRecord.conversationId === "string" ? inputRecord.conversationId : run.id}`,
      result: failed ? "failed" : pending ? "pending" : "success",
      duration: formatDuration(run.durationMs),
      durationMs: run.durationMs,
      time: relativeTime(run.startedAt, now),
      createdAt: run.startedAt.toISOString(),
      detail: run.error ?? `v${run.workflowVersion} · trigger ${run.trigger}`,
      metadata: {
        workflowId: run.workflowId,
        workflowVersion: run.workflowVersion,
        status: run.status,
        trigger: run.trigger,
        output: run.output,
      },
    });
  }

  for (const row of auditRows) {
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const result = mapAuditResult(row.eventType, metadata);
    const category = classifyAudit(row.eventType, row.action ?? "");
    const reason =
      typeof metadata.reason === "string"
        ? metadata.reason
        : typeof metadata.note === "string"
          ? metadata.note
          : typeof metadata.title === "string"
            ? metadata.title
            : typeof metadata.name === "string"
              ? metadata.name
              : null;
    const durationMs =
      typeof metadata.durationMs === "number" ? metadata.durationMs : null;
    entries.push({
      id: `audit:${row.id}`,
      category: result === "failed" ? "Failed operations" : category,
      actor: row.user ? userDisplayName(row.user) : "System",
      actorKind: row.user ? "human" : "system",
      action: auditActionName(row.eventType, row.action),
      target: `${row.entityType} ${row.entityId}`,
      result,
      duration: formatDuration(durationMs),
      durationMs,
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      detail: reason ?? row.eventType,
      metadata: { ...metadata, eventType: row.eventType },
    });
  }

  for (const approval of approvals) {
    const status = approval.status.toUpperCase();
    const failed = status === "DENIED";
    const pending = status === "PENDING";
    entries.push({
      id: `approval:${approval.id}`,
      category: failed ? "Failed operations" : "Human interventions",
      actor: "Approval policy",
      actorKind: "system",
      action: pending ? "approval.requested" : `approval.${status.toLowerCase()}`,
      target: approval.conversationId ?? approval.id,
      result: failed ? "failed" : pending ? "pending" : "success",
      duration: "-",
      durationMs: null,
      time: relativeTime(approval.createdAt, now),
      createdAt: approval.createdAt.toISOString(),
      detail: `${approval.action}: ${approval.summary}`.slice(0, 400),
      metadata: {
        approvalId: approval.id,
        amountMinor: approval.amountMinor,
        decisionNote: approval.decisionNote,
      },
    });
  }

  for (const run of evalRuns) {
    const failed = !run.passed;
    entries.push({
      id: `eval:${run.id}`,
      category: failed ? "Failed operations" : "Agent actions",
      actor: "Evaluation harness",
      actorKind: "system",
      action: "evaluation.scenario.run",
      target: `${run.suite} · ${run.scenario.name}`,
      result: failed ? "failed" : "success",
      duration: formatDuration(run.latencyMs),
      durationMs: run.latencyMs,
      time: relativeTime(run.createdAt, now),
      createdAt: run.createdAt.toISOString(),
      detail: failed
        ? run.failureReason ?? `Score ${(run.score * 100).toFixed(1)}%`
        : `Score ${(run.score * 100).toFixed(1)}%`,
      metadata: {
        scenarioId: run.scenarioId,
        score: run.score,
        configVersion: run.configVersion,
        model: run.model,
      },
    });
  }

  return entries.sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
}

export interface LogFilters {
  q?: string;
  category?: string;
  result?: string;
  actor?: string;
  range?: string;
  page?: number;
  limit?: number;
}

function filterEntries(
  entries: LogEntryView[],
  filters: LogFilters,
  now = new Date(),
): LogEntryView[] {
  const q = filters.q?.trim().toLowerCase() ?? "";
  const category = filters.category?.trim();
  const result = filters.result?.trim().toLowerCase();
  const actor = filters.actor?.trim().toLowerCase();
  const range = filters.range?.trim().toLowerCase();
  const since =
    range === "24h"
      ? new Date(now.getTime() - 86_400_000)
      : range === "7d"
        ? new Date(now.getTime() - 7 * 86_400_000)
        : range === "30d"
          ? new Date(now.getTime() - 30 * 86_400_000)
          : null;
  return entries.filter((entry) => {
    if (category && category !== "all" && entry.category !== category) return false;
    if (result && result !== "all" && entry.result !== result) return false;
    if (actor && actor !== "all") {
      if (actor === "ai" && entry.actorKind !== "ai") return false;
      if (actor === "human" && entry.actorKind !== "human") return false;
      if (actor === "system" && entry.actorKind !== "system") return false;
    }
    if (since && new Date(entry.createdAt) < since) return false;
    if (
      q &&
      !entry.action.toLowerCase().includes(q) &&
      !entry.actor.toLowerCase().includes(q) &&
      !entry.target.toLowerCase().includes(q) &&
      !entry.id.toLowerCase().includes(q) &&
      !(entry.detail ?? "").toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });
}

export async function getLogs(filters: LogFilters = {}) {
  const now = new Date();
  const entries = await buildLogEntries();
  const filtered = filterEntries(entries, filters, now);
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.max(1, Math.min(200, filters.limit ?? 50));
  const start = (page - 1) * limit;
  const categoryCounts: Record<string, number> = {};
  for (const category of LOG_CATEGORIES) categoryCounts[category] = 0;
  for (const entry of entries) {
    categoryCounts[entry.category] = (categoryCounts[entry.category] ?? 0) + 1;
  }
  const since24h = now.getTime() - 86_400_000;
  const last24h = entries.filter(
    (entry) => new Date(entry.createdAt).getTime() >= since24h,
  );
  const since7d = now.getTime() - 7 * 86_400_000;
  return {
    entries: filtered.slice(start, start + limit),
    total: filtered.length,
    page,
    limit,
    categories: LOG_CATEGORIES.map((name) => ({
      name,
      count: categoryCounts[name] ?? 0,
    })),
    stats: {
      totalEvents: entries.length,
      events24h: last24h.length,
      failed24h: last24h.filter((entry) => entry.result === "failed").length,
      human24h: last24h.filter((entry) => entry.category === "Human interventions").length,
      config24h: last24h.filter((entry) => entry.category === "Configuration changes").length,
      failed7d: entries.filter(
        (entry) =>
          entry.result === "failed" &&
          new Date(entry.createdAt).getTime() >= since7d,
      ).length,
      lastEventAt: entries[0]?.createdAt ?? null,
    },
    generatedAt: now.toISOString(),
  };
}

export async function exportLogsCsv(filters: LogFilters = {}) {
  const entries = await buildLogEntries();
  const filtered = filterEntries(entries, filters, new Date());
  const escape = (value: unknown) => {
    if (value == null) return "";
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = ["id,createdAt,category,actor,actorKind,action,target,result,duration,detail"];
  for (const entry of filtered.slice(0, 5000)) {
    lines.push(
      [
        entry.id,
        entry.createdAt,
        entry.category,
        entry.actor,
        entry.actorKind,
        entry.action,
        entry.target,
        entry.result,
        entry.duration,
        entry.detail ?? "",
      ]
        .map(escape)
        .join(","),
    );
  }
  return {
    filename: `ai-support-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: lines.join("\n"),
    rows: Math.min(filtered.length, 5000),
  };
}
