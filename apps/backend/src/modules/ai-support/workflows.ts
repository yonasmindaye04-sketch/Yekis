// === IMPORTS ===
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  requireUser,
} from "./shared.js";
import { auditAction } from "./helpers.js";
import { listToolsWithMetrics } from "./agent.js";

export interface WorkflowNodeInput {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  x?: number;
  y?: number;
}

export interface WorkflowEdgeInput {
  from: string;
  to: string;
}

export interface WorkflowDefinition {
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  [key: string]: unknown;
}

const NODE_TYPES = new Set([
  "trigger",
  "condition",
  "action",
  "approval",
  "response",
  "end",
]);

function validateDefinition(raw: unknown): WorkflowDefinition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SupportValidationError("Workflow definition must be an object");
  }
  const input = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  const rawEdges = Array.isArray(input.edges) ? input.edges : [];
  if (rawNodes.length > 100) {
    throw new SupportValidationError("A workflow may contain at most 100 nodes");
  }
  if (rawEdges.length > 250) {
    throw new SupportValidationError("A workflow may contain at most 250 edges");
  }
  const seen = new Set<string>();
  const nodes: WorkflowNodeInput[] = rawNodes.map((rawNode, index) => {
    if (!rawNode || typeof rawNode !== "object") {
      throw new SupportValidationError(`Node ${index + 1} is invalid`);
    }
    const node = rawNode as Record<string, unknown>;
    const id =
      typeof node.id === "string" && node.id.trim().length > 0
        ? node.id.trim().slice(0, 80)
        : `n${index + 1}`;
    if (seen.has(id)) {
      throw new SupportValidationError(`Duplicate node id: ${id}`);
    }
    seen.add(id);
    const type =
      typeof node.type === "string" ? node.type.trim().toLowerCase() : "";
    if (!NODE_TYPES.has(type)) {
      throw new SupportValidationError(`Unsupported node type: ${type || "unknown"}`);
    }
    const title =
      typeof node.title === "string" ? node.title.trim().slice(0, 160) : "";
    if (!title) {
      throw new SupportValidationError(`Node ${id} needs a title`);
    }
    const result: WorkflowNodeInput = { id, type, title };
    if (typeof node.subtitle === "string") {
      result.subtitle = node.subtitle.trim().slice(0, 240);
    }
    if (typeof node.x === "number" && Number.isFinite(node.x)) {
      result.x = Math.max(0, Math.min(10_000, Math.round(node.x)));
    }
    if (typeof node.y === "number" && Number.isFinite(node.y)) {
      result.y = Math.max(0, Math.min(10_000, Math.round(node.y)));
    }
    return result;
  });
  const edges: WorkflowEdgeInput[] = [];
  for (const rawEdge of rawEdges) {
    if (!rawEdge || typeof rawEdge !== "object") continue;
    const edge = rawEdge as Record<string, unknown>;
    const from = typeof edge.from === "string" ? edge.from.trim() : "";
    const to = typeof edge.to === "string" ? edge.to.trim() : "";
    if (!seen.has(from) || !seen.has(to)) {
      throw new SupportValidationError(
        `Edge ${from || "?"} -> ${to || "?"} references an unknown node`,
      );
    }
    if (from === to) {
      throw new SupportValidationError("A node cannot connect to itself");
    }
    edges.push({ from, to });
  }
  return { ...input, nodes, edges };
}

function definitionOf(value: Prisma.JsonValue | null): WorkflowDefinition {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return {
      ...record,
      nodes: Array.isArray(record.nodes) ? (record.nodes as WorkflowNodeInput[]) : [],
      edges: Array.isArray(record.edges) ? (record.edges as WorkflowEdgeInput[]) : [],
    };
  }
  return { nodes: [], edges: [] };
}

function defaultDefinition(): WorkflowDefinition {
  return {
    nodes: [
      {
        id: "n1",
        type: "trigger",
        title: "Manual trigger",
        subtitle: "Trigger · staff or test run",
        x: 80,
        y: 160,
      },
      {
        id: "n2",
        type: "response",
        title: "Send reply",
        subtitle: "Response · draft from knowledge",
        x: 360,
        y: 160,
      },
    ],
    edges: [{ from: "n1", to: "n2" }],
  };
}

function slugStatus(status: string): "published" | "draft" | "archived" {
  const value = status.toUpperCase();
  if (value === "PUBLISHED") return "published";
  if (value === "ARCHIVED") return "archived";
  return "draft";
}

function displayNameOf(user: {
  email: string;
  displayName: string | null;
  firstName: string;
  lastName: string;
} | null): string {
  if (!user) return "System";
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return user.displayName?.trim() || full || user.email.split("@")[0] || "System";
}

interface WorkflowStats {
  runs: number;
  successRate: number | null;
  lastRunAt: Date | null;
}

async function loadWorkflowStats(
  workflowIds: string[],
): Promise<Map<string, WorkflowStats>> {
  const map = new Map<string, WorkflowStats>();
  if (workflowIds.length === 0) return map;
  const runs = await prisma.aiWorkflowRun.findMany({
    where: { workflowId: { in: workflowIds } },
    select: { workflowId: true, status: true, startedAt: true },
  });
  for (const run of runs) {
    const row = map.get(run.workflowId) ?? {
      runs: 0,
      successRate: null,
      lastRunAt: null,
    };
    row.runs += 1;
    map.set(run.workflowId, row);
  }
  const completed = await prisma.aiWorkflowRun.groupBy({
    by: ["workflowId", "status"],
    where: { workflowId: { in: workflowIds } },
    _count: { _all: true },
  });
  const successByWorkflow = new Map<string, { success: number; total: number }>();
  for (const row of completed) {
    if (row.status === "RUNNING") continue;
    const entry = successByWorkflow.get(row.workflowId) ?? { success: 0, total: 0 };
    entry.total += row._count._all;
    if (row.status === "SUCCESS") entry.success += row._count._all;
    successByWorkflow.set(row.workflowId, entry);
  }
  for (const [id, entry] of successByWorkflow) {
    const row = map.get(id) ?? { runs: 0, successRate: null, lastRunAt: null };
    row.successRate =
      entry.total === 0
        ? null
        : Math.round((entry.success / entry.total) * 1000) / 10;
    map.set(id, row);
  }
  const lastRuns = await prisma.aiWorkflowRun.groupBy({
    by: ["workflowId"],
    where: { workflowId: { in: workflowIds } },
    _max: { startedAt: true },
  });
  for (const row of lastRuns) {
    const entry = map.get(row.workflowId) ?? {
      runs: 0,
      successRate: null,
      lastRunAt: null,
    };
    entry.lastRunAt = row._max.startedAt ?? null;
    map.set(row.workflowId, entry);
  }
  return map;
}

function serializeWorkflow(
  workflow: Prisma.AiWorkflowGetPayload<Record<string, never>>,
  ownerName: string,
  stats: WorkflowStats,
  publishedAtFallback: boolean,
) {
  const definition = definitionOf(workflow.definition);
  const effectiveLastRun = stats.lastRunAt ?? workflow.lastRunAt;
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    category: workflow.category,
    status: slugStatus(workflow.status),
    rawStatus: workflow.status,
    version: workflow.version,
    nodes: definition.nodes.length,
    edges: definition.edges.length,
    runs: stats.runs,
    success: stats.successRate,
    updated: workflow.updatedAt.toISOString(),
    updatedAt: workflow.updatedAt.toISOString(),
    createdAt: workflow.createdAt.toISOString(),
    publishedAt:
      workflow.publishedAt?.toISOString() ??
      (publishedAtFallback ? workflow.updatedAt.toISOString() : null),
    lastRunAt: effectiveLastRun ? effectiveLastRun.toISOString() : null,
    owner: ownerName,
    trigger: workflow.trigger,
    definition,
  };
}

async function ownerNames(workflows: { createdById: string | null }[]) {
  const ids = Array.from(
    new Set(
      workflows
        .map((workflow) => workflow.createdById)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const users = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
        },
      })
    : [];
  return new Map(users.map((user) => [user.id, displayNameOf(user)]));
}

export async function listWorkflows(params?: {
  status?: string;
  q?: string;
  category?: string;
}) {
  const rows = await prisma.aiWorkflow.findMany({
    where: {
      ...(params?.status && params.status !== "all"
        ? { status: params.status.toUpperCase() }
        : {}),
      ...(params?.category && params.category !== "all"
        ? { category: params.category }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  const [stats, owners, categories] = await Promise.all([
    loadWorkflowStats(rows.map((row) => row.id)),
    ownerNames(rows),
    prisma.aiWorkflow.findMany({
      distinct: ["category"],
      select: { category: true },
      orderBy: { category: "asc" },
    }),
  ]);
  const q = params?.q?.trim().toLowerCase() ?? "";
  const workflows = rows
    .map((row) =>
      serializeWorkflow(
        row,
        row.createdById ? owners.get(row.createdById) ?? "System" : "System",
        stats.get(row.id) ?? { runs: 0, successRate: null, lastRunAt: null },
        false,
      ),
    )
    .filter(
      (row) =>
        !q ||
        row.name.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.trigger.toLowerCase().includes(q) ||
        row.id.toLowerCase().includes(q),
    );

  const runRows = await prisma.aiWorkflowRun.findMany({
    where: { workflowId: { in: rows.map((row) => row.id) } },
    select: { status: true, durationMs: true },
  });
  const finished = runRows.filter((run) => run.status !== "RUNNING");
  const successes = finished.filter((run) => run.status === "SUCCESS").length;
  const durations = finished
    .map((run) => run.durationMs)
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => a - b);
  const medianDurationMs =
    durations.length === 0
      ? null
      : durations[Math.floor(durations.length / 2)] ?? null;

  return {
    workflows,
    categories: categories.map((row) => row.category),
    summary: {
      total: rows.length,
      published: rows.filter((row) => row.status === "PUBLISHED").length,
      draft: rows.filter((row) => row.status === "DRAFT").length,
      archived: rows.filter((row) => row.status === "ARCHIVED").length,
      runs: runRows.length,
      successRate:
        finished.length === 0
          ? null
          : Math.round((successes / finished.length) * 1000) / 10,
      medianDurationMs,
    },
    generatedAt: new Date().toISOString(),
  };
}

async function getWorkflowRow(id: string) {
  const row = await prisma.aiWorkflow.findUnique({ where: { id } });
  if (!row) throw new SupportNotFoundError("Workflow not found");
  return row;
}

export async function getWorkflow(id: string) {
  const row = await getWorkflowRow(id);
  const [stats, owners, runs] = await Promise.all([
    loadWorkflowStats([row.id]),
    ownerNames([row]),
    prisma.aiWorkflowRun.findMany({
      where: { workflowId: row.id },
      orderBy: { startedAt: "desc" },
      take: 25,
    }),
  ]);
  return {
    workflow: serializeWorkflow(
      row,
      row.createdById ? owners.get(row.createdById) ?? "System" : "System",
      stats.get(row.id) ?? { runs: 0, successRate: null, lastRunAt: null },
      false,
    ),
    runs: runs.map((run) => ({
      id: run.id,
      workflowId: run.workflowId,
      workflow: row.name,
      workflowVersion: run.workflowVersion,
      status: run.status.toLowerCase(),
      trigger: run.trigger,
      started: run.startedAt.toISOString(),
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      durationMs: run.durationMs,
      stepCount: Array.isArray(run.steps) ? run.steps.length : 0,
      error: run.error,
      input: run.input,
      output: run.output,
    })),
  };
}

export interface WorkflowInput {
  name?: string;
  description?: string;
  category?: string;
  trigger?: string;
  definition?: unknown;
}

export async function createWorkflow(req: AuthedRequest, input: WorkflowInput) {
  const user = requireUser(req);
  const name = (input.name ?? "").trim();
  if (name.length < 2 || name.length > 120) {
    throw new SupportValidationError("Workflow name must be 2-120 characters");
  }
  const description = (input.description ?? "").trim().slice(0, 2000);
  const category = (input.category ?? "Support").trim().slice(0, 60) || "Support";
  const trigger = (input.trigger ?? "manual").trim().slice(0, 200) || "manual";
  if (trigger.length < 2 && input.trigger !== undefined) {
    throw new SupportValidationError("Trigger must be at least 2 characters");
  }
  const definition =
    input.definition === undefined
      ? defaultDefinition()
      : validateDefinition(input.definition);
  const created = await prisma.aiWorkflow.create({
    data: {
      name,
      description,
      category,
      trigger,
      status: "DRAFT",
      definition: definition as unknown as Prisma.InputJsonValue,
      createdById: user.id,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_CREATED",
    entityType: "AiWorkflow",
    entityId: created.id,
    action: "workflow.create",
    metadata: { name, category, nodes: definition.nodes.length },
  });
  return getWorkflow(created.id);
}

export async function updateWorkflow(
  req: AuthedRequest,
  id: string,
  input: WorkflowInput,
) {
  const existing = await getWorkflowRow(id);
  const data: Prisma.AiWorkflowUpdateInput = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      throw new SupportValidationError("Workflow name must be 2-120 characters");
    }
    data.name = name;
  }
  if (input.description !== undefined) {
    data.description = input.description.trim().slice(0, 2000);
  }
  if (input.category !== undefined) {
    data.category = input.category.trim().slice(0, 60) || "Support";
  }
  if (input.trigger !== undefined) {
    const trigger = input.trigger.trim().slice(0, 200);
    if (trigger.length < 2) {
      throw new SupportValidationError("Trigger must be at least 2 characters");
    }
    data.trigger = trigger;
  }
  let nextDefinition: WorkflowDefinition | null = null;
  if (input.definition !== undefined) {
    nextDefinition = validateDefinition(input.definition);
    data.definition = nextDefinition as unknown as Prisma.InputJsonValue;
  }
  if (Object.keys(data).length === 0) {
    throw new SupportValidationError("No workflow changes supplied");
  }
  data.version = existing.version; // version changes only on publish
  const updated = await prisma.aiWorkflow.update({
    where: { id },
    data,
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_UPDATED",
    entityType: "AiWorkflow",
    entityId: id,
    action: "workflow.update",
    metadata: {
      fields: Object.keys(data).filter((key) => key !== "version"),
      nodes: nextDefinition?.nodes.length,
    },
    previousState: {
      name: existing.name,
      status: existing.status,
      version: existing.version,
      nodes: definitionOf(existing.definition).nodes.length,
    },
    newState: {
      name: updated.name,
      status: updated.status,
      version: updated.version,
      nodes: definitionOf(updated.definition).nodes.length,
    },
  });
  return getWorkflow(id);
}

export async function deleteWorkflow(req: AuthedRequest, id: string) {
  const existing = await getWorkflowRow(id);
  await prisma.aiWorkflow.delete({ where: { id } });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_DELETED",
    entityType: "AiWorkflow",
    entityId: id,
    action: "workflow.delete",
    metadata: { name: existing.name, status: existing.status },
  });
  return { ok: true, id };
}

export async function publishWorkflow(req: AuthedRequest, id: string) {
  const existing = await getWorkflowRow(id);
  const definition = definitionOf(existing.definition);
  if (definition.nodes.length === 0) {
    throw new SupportValidationError("Cannot publish a workflow with no nodes");
  }
  if (!definition.nodes.some((node) => node.type === "trigger")) {
    throw new SupportValidationError("A published workflow needs a trigger node");
  }
  if (!definition.nodes.some((node) => node.type === "end" || node.type === "response")) {
    throw new SupportValidationError(
      "A published workflow needs an end or response node",
    );
  }
  const updated = await prisma.aiWorkflow.update({
    where: { id },
    data: {
      status: "PUBLISHED",
      publishedAt: new Date(),
      version: existing.version + 1,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_PUBLISHED",
    entityType: "AiWorkflow",
    entityId: id,
    action: "workflow.publish",
    metadata: {
      name: updated.name,
      version: updated.version,
      nodes: definition.nodes.length,
    },
    previousState: { status: existing.status, version: existing.version },
    newState: { status: updated.status, version: updated.version },
  });
  return getWorkflow(id);
}

export async function archiveWorkflow(req: AuthedRequest, id: string) {
  const existing = await getWorkflowRow(id);
  if (existing.status === "ARCHIVED") return getWorkflow(id);
  const updated = await prisma.aiWorkflow.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_ARCHIVED",
    entityType: "AiWorkflow",
    entityId: id,
    action: "workflow.archive",
    previousState: { status: existing.status },
    newState: { status: updated.status },
  });
  return getWorkflow(id);
}

export async function duplicateWorkflow(req: AuthedRequest, id: string) {
  const user = requireUser(req);
  const existing = await getWorkflowRow(id);
  const name = `${existing.name} (copy)`.slice(0, 120);
  const created = await prisma.aiWorkflow.create({
    data: {
      name,
      description: existing.description,
      category: existing.category,
      trigger: existing.trigger,
      status: "DRAFT",
      definition: existing.definition as Prisma.InputJsonValue,
      createdById: user.id,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_DUPLICATED",
    entityType: "AiWorkflow",
    entityId: created.id,
    action: "workflow.duplicate",
    metadata: { sourceId: id, name },
  });
  return getWorkflow(created.id);
}

/**
 * Execute a workflow as a validation test run.
 *
 * The control plane has no external side-effect executor bound to arbitrary
 * builder nodes yet, so a run validates the definition, walks every node in
 * order, records a step per node and stores the result as a real run row. The
 * output explicitly marks `mode: "dry_run"` so nobody mistakes a test run for
 * a production side effect.
 */
export async function runWorkflow(
  req: AuthedRequest,
  id: string,
  input?: { conversationId?: string; dryRun?: boolean },
) {
  const user = requireUser(req);
  const workflow = await getWorkflowRow(id);
  const definition = definitionOf(workflow.definition);
  if (definition.nodes.length === 0) {
    throw new SupportValidationError("Workflow has no nodes to execute");
  }
  if (input?.conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: input.conversationId, type: "SUPPORT" },
      select: { id: true },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
  }
  const startedAt = new Date();
  const startMs = performance.now();
  const steps = definition.nodes.map((node) => {
    const step: Record<string, unknown> = {
      id: `step_${node.id}`,
      nodeId: node.id,
      type: node.type,
      title: node.title,
      status: "validated",
    };
    if (node.type === "action") {
      const toolName = node.subtitle?.split("·").pop()?.trim() || null;
      step.tool = toolName;
      step.note = "Dry run: external tool call skipped";
    }
    if (node.type === "approval") {
      step.note = "Dry run: no approval request created";
    }
    return step;
  });
  const finishedAt = new Date();
  const durationMs = Math.max(
    1,
    Math.round(performance.now() - startMs) +
      (finishedAt.getTime() - startedAt.getTime()),
  );
  const output = {
    mode: "dry_run",
    workflowId: workflow.id,
    workflowVersion: workflow.version,
    conversationId: input?.conversationId ?? null,
    nodesValidated: steps.length,
    edgesValidated: definition.edges.length,
    message:
      "Workflow definition validated. Dry run does not call external tools or move money.",
  };
  const run = await prisma.aiWorkflowRun.create({
    data: {
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      status: "SUCCESS",
      trigger: "test",
      input: input?.conversationId
        ? ({ conversationId: input.conversationId } as Prisma.InputJsonValue)
        : undefined,
      output: output as unknown as Prisma.InputJsonValue,
      steps: steps as unknown as Prisma.InputJsonValue,
      startedAt,
      finishedAt,
      durationMs,
      triggeredById: user.id,
    },
  });
  await prisma.aiWorkflow.update({
    where: { id: workflow.id },
    data: { lastRunAt: finishedAt },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_WORKFLOW_RUN",
    entityType: "AiWorkflowRun",
    entityId: run.id,
    action: "workflow.run",
    metadata: {
      workflowId: workflow.id,
      workflow: workflow.name,
      nodes: steps.length,
      mode: "dry_run",
      conversationId: input?.conversationId ?? null,
    },
  });
  return {
    run: {
      id: run.id,
      workflowId: workflow.id,
      workflow: workflow.name,
      workflowVersion: run.workflowVersion,
      status: "success",
      rawStatus: run.status,
      trigger: run.trigger,
      started: run.startedAt.toISOString(),
      startedAt: run.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: run.durationMs,
      duration: `${run.durationMs}ms`,
      steps: steps.length,
      stepDetails: steps,
      error: null,
      output,
    },
    workflow: (await getWorkflow(workflow.id)).workflow,
  };
}

export async function listWorkflowRuns(params?: {
  workflowId?: string;
  status?: string;
  q?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, params?.page ?? 1);
  const limit = Math.max(1, Math.min(100, params?.limit ?? 25));
  const where: Prisma.AiWorkflowRunWhereInput = {};
  if (params?.workflowId) where.workflowId = params.workflowId;
  if (params?.status && params.status !== "all") {
    where.status = params.status.toUpperCase();
  }
  const q = params?.q?.trim() ?? "";
  if (q) {
    where.OR = [
      { id: { contains: q, mode: "insensitive" } },
      { workflow: { name: { contains: q, mode: "insensitive" } } },
    ];
  }
  const [rows, total] = await Promise.all([
    prisma.aiWorkflowRun.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        workflow: { select: { id: true, name: true, category: true } },
      },
    }),
    prisma.aiWorkflowRun.count({ where }),
  ]);
  const userIds = Array.from(
    new Set(
      rows
        .map((row) => row.triggeredById)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
        },
      })
    : [];
  const userMap = new Map(users.map((user) => [user.id, displayNameOf(user)]));

  const runs = rows.map((run) => {
    const input = run.input as Record<string, unknown> | null;
    const stepList = Array.isArray(run.steps)
      ? (run.steps as Record<string, unknown>[])
      : [];
    return {
      id: run.id,
      workflowId: run.workflowId,
      workflow: run.workflow.name,
      workflowCategory: run.workflow.category,
      workflowVersion: run.workflowVersion,
      convo:
        (typeof input?.conversationId === "string"
          ? input.conversationId
          : null) ?? "-",
      status: run.status.toLowerCase(),
      rawStatus: run.status,
      trigger: run.trigger,
      started: run.startedAt.toISOString(),
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      durationMs: run.durationMs,
      duration:
        run.durationMs == null ? "-" : `${(run.durationMs / 1000).toFixed(1)}s`,
      steps: stepList.length,
      stepDetails: stepList,
      error: run.error,
      input: run.input,
      output: run.output,
      triggeredBy: run.triggeredById
        ? userMap.get(run.triggeredById) ?? "Staff"
        : "System",
    };
  });
  const stats = await prisma.aiWorkflowRun.groupBy({
    by: ["status"],
    _count: { _all: true },
  });
  const totalRuns = stats.reduce((sum, row) => sum + row._count._all, 0);
  const successRuns =
    stats.find((row) => row.status === "SUCCESS")?._count._all ?? 0;
  return {
    runs,
    total,
    page,
    limit,
    stats: {
      total: totalRuns,
      success: successRuns,
      failed: stats.find((row) => row.status === "FAILED")?._count._all ?? 0,
      running: stats.find((row) => row.status === "RUNNING")?._count._all ?? 0,
      successRate:
        totalRuns === 0 ? null : Math.round((successRuns / totalRuns) * 1000) / 10,
    },
  };
}

export async function getWorkflowRun(id: string) {
  const run = await prisma.aiWorkflowRun.findUnique({
    where: { id },
    include: { workflow: { select: { id: true, name: true, category: true, status: true } } },
  });
  if (!run) throw new SupportNotFoundError("Workflow run not found");
  const steps = Array.isArray(run.steps)
    ? (run.steps as Record<string, unknown>[])
    : [];
  return {
    id: run.id,
    workflowId: run.workflowId,
    workflow: run.workflow.name,
    workflowVersion: run.workflowVersion,
    status: run.status.toLowerCase(),
    rawStatus: run.status,
    trigger: run.trigger,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    durationMs: run.durationMs,
    stepDetails: steps,
    steps: steps.length,
    error: run.error,
    input: run.input,
    output: run.output,
  };
}

export async function getWorkflowTools() {
  const tools = await listToolsWithMetrics();
  const categories = Array.from(
    tools
      .reduce((map, tool) => {
        map.set(tool.category, (map.get(tool.category) ?? 0) + 1);
        return map;
      }, new Map<string, number>())
      .entries(),
  ).map(([name, count]) => ({ name, count }));
  return {
    tools,
    categories,
    summary: {
      total: tools.length,
      enabled: tools.filter((tool) => tool.enabled).length,
      requireApproval: tools.filter((tool) => tool.requireApproval).length,
      calls: tools.reduce((sum, tool) => sum + tool.calls, 0),
    },
  };
}
