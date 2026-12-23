// === IMPORTS ===
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_BEHAVIOR,
  DEFAULT_ESCALATION,
  DEFAULT_KNOWLEDGE_SETTINGS,
  DEFAULT_MODEL_SETTINGS,
  DEFAULT_TOOL_POLICY,
  getSetting,
  serializeConfigSnapshot,
  setSetting,
} from "./defaults.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  loadAgentIdentity,
  type AgentIdentity,
} from "./shared.js";
import { auditAction } from "./helpers.js";
import { getRuntimeAgentConfig } from "./runtime.js";
import { chunkDocument, sha256 } from "../ai/chunking.js";
import { searchKnowledgeForAssistant, retrievalMode } from "../ai/retrieval.js";
import { buildToolExecutionMetrics } from "./analytics.js";

// === AGENT CONFIG ===

const TONES = ["PROFESSIONAL", "FRIENDLY", "CONCISE", "EMPATHETIC", "FORMAL"];
const PROVIDERS = ["auto", "gemini", "openai", "nvidia", "none", ""];

export interface AgentConfigInput {
  enabled?: boolean;
  name?: string;
  description?: string | null;
  instructions?: string;
  behaviorInstructions?: string;
  policyConstraints?: string;
  tone?: string;
  provider?: string;
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retrievalTopK?: number;
  confidenceThreshold?: number;
  maxSteps?: number;
  retries?: number;
  memoryEnabled?: boolean;
  memoryRetentionDays?: number;
  escalationEnabled?: boolean;
  escalationThreshold?: number;
  escalationKeywords?: string[];
  escalationNotify?: boolean;
  approvalRefundLimitMinor?: number;
  approvalRequiredRole?: string;
  approvalTimeoutMinutes?: number;
  autoEscalateOnTimeout?: boolean;
  locale?: string;
  changeNote?: string;
  behavior?: Record<string, unknown>;
  modelSettings?: Record<string, unknown>;
  toolPolicy?: Record<string, unknown>;
  escalation?: Record<string, unknown>;
}

function clampNumber(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SupportValidationError(`${field} must be a number`);
  }
  if (value < min || value > max) {
    throw new SupportValidationError(`${field} must be between ${min} and ${max}`);
  }
  return value;
}

function configDiff(
  previous: Record<string, unknown> | null,
  next: Record<string, unknown> | null,
): string[] {
  if (!next) return [];
  if (!previous) return ["Initial configuration"];
  const changes: string[] = [];
  for (const [key, value] of Object.entries(next)) {
    if (key === "version") continue;
    const before = previous[key];
    if (JSON.stringify(before) === JSON.stringify(value)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      changes.push(`${key} changed`);
    } else if (Array.isArray(value)) {
      changes.push(`${key} updated (${value.length} items)`);
    } else if (value === null) {
      changes.push(`${key} cleared`);
    } else {
      changes.push(`${key} updated`);
    }
  }
  return changes.slice(0, 12);
}

async function serializeVersions(): Promise<
  {
    id: string;
    version: number;
    label: string;
    author: string;
    date: string;
    status: "live" | "archived";
    changes: string[];
    note: string;
    config: Record<string, unknown>;
  }[]
> {
  const [rows, current] = await Promise.all([
    prisma.aiAgentConfigVersion.findMany({ orderBy: { version: "asc" } }),
    prisma.aiAgentConfig.findUnique({ where: { id: "default" } }),
  ]);
  const liveVersion = current?.version ?? 1;
  return rows
    .map((row, index) => {
      const snapshot = (row.config ?? {}) as Record<string, unknown>;
      const previous = index > 0 ? (rows[index - 1]!.config as Record<string, unknown>) : null;
      return {
        id: row.id,
        version: row.version,
        label: `Support Agent v${row.version}`,
        author: row.createdByName ?? "System",
        date: row.createdAt.toISOString(),
        status: row.version === liveVersion ? ("live" as const) : ("archived" as const),
        changes: configDiff(previous, snapshot),
        note: row.changeNote ?? "",
        config: snapshot,
      };
    })
    .reverse();
}

async function ensureConfigRow() {
  const existing = await prisma.aiAgentConfig.findUnique({ where: { id: "default" } });
  if (existing) return existing;
  return prisma.aiAgentConfig.create({
    data: { id: "default", ...DEFAULT_AGENT_CONFIG },
  });
}

export interface ToolView {
  id: string;
  name: string;
  displayName: string;
  category: string;
  description: string;
  scope: string;
  enabled: boolean;
  requireApproval: boolean;
  updatedAt: string;
  calls: number;
  success: number;
  avgMs: number;
}

export async function listToolsWithMetrics(
  start = new Date(Date.now() - 30 * 86_400_000),
  end = new Date(),
): Promise<ToolView[]> {
  const [tools, metrics] = await Promise.all([
    prisma.aiToolSetting.findMany({ orderBy: [{ category: "asc" }, { name: "asc" }] }),
    buildToolExecutionMetrics(start, end),
  ]);
  const metricByName = new Map(metrics.map((row) => [row.name, row]));
  return tools.map((tool) => {
    const metric = metricByName.get(tool.name);
    return {
      id: tool.id,
      name: tool.name,
      displayName: tool.displayName,
      category: tool.category,
      description: tool.description,
      scope: tool.scope,
      enabled: tool.enabled,
      requireApproval: tool.requireApproval,
      updatedAt: tool.updatedAt.toISOString(),
      calls: metric?.calls ?? 0,
      success: metric?.success ?? 0,
      avgMs: metric?.avgMs ?? 0,
    };
  });
}

export async function getAgentConfigView(): Promise<{
  config: Record<string, unknown>;
  agent: AgentIdentity;
  runtime: {
    enabled: boolean;
    provider: string | null;
    model: string | null;
    aiConfigured: boolean;
    systemPrompt: string;
  };
  behavior: unknown;
  modelSettings: unknown;
  toolPolicy: unknown;
  escalation: unknown;
  tools: ToolView[];
  versions: Awaited<ReturnType<typeof serializeVersions>>;
}> {
  const [row, runtime, behavior, modelSettings, toolPolicy, escalation, tools, versions, agent] =
    await Promise.all([
      ensureConfigRow(),
      getRuntimeAgentConfig(),
      getSetting("agent.behavior", DEFAULT_BEHAVIOR),
      getSetting("agent.model", DEFAULT_MODEL_SETTINGS),
      getSetting("agent.tools.policy", DEFAULT_TOOL_POLICY),
      getSetting("agent.escalation", DEFAULT_ESCALATION),
      listToolsWithMetrics(),
      serializeVersions(),
      loadAgentIdentity(),
    ]);
  return {
    config: {
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
    agent,
    runtime: {
      enabled: runtime.enabled,
      provider: runtime.provider?.provider ?? null,
      model: runtime.provider?.model ?? null,
      aiConfigured: Boolean(runtime.provider),
      systemPrompt: runtime.systemPrompt,
    },
    behavior,
    modelSettings,
    toolPolicy,
    escalation,
    tools,
    versions,
  };
}

export async function updateAgentConfig(
  req: AuthedRequest,
  input: AgentConfigInput,
) {
  const current = await ensureConfigRow();
  const data: Prisma.AiAgentConfigUpdateInput = {};
  if (input.enabled !== undefined) {
    data.enabled = input.enabled;
    data.status = input.enabled ? "ACTIVE" : "DISABLED";
  }
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      throw new SupportValidationError("Agent name must be 2-120 characters");
    }
    data.name = name;
  }
  if (input.description !== undefined) {
    data.description = input.description?.trim().slice(0, 1000) || null;
  }
  if (input.instructions !== undefined) {
    if (input.instructions.trim().length < 10) {
      throw new SupportValidationError("Instructions must be at least 10 characters");
    }
    data.instructions = input.instructions.trim().slice(0, 20_000);
  }
  if (input.behaviorInstructions !== undefined) {
    data.behaviorInstructions = input.behaviorInstructions.trim().slice(0, 10_000);
  }
  if (input.policyConstraints !== undefined) {
    data.policyConstraints = input.policyConstraints.trim().slice(0, 10_000);
  }
  if (input.tone !== undefined) {
    const tone = input.tone.toUpperCase();
    if (!TONES.includes(tone)) throw new SupportValidationError("Invalid tone");
    data.tone = tone;
  }
  if (input.provider !== undefined) {
    const provider = input.provider.trim().toLowerCase();
    if (!PROVIDERS.includes(provider)) {
      throw new SupportValidationError("Unsupported provider");
    }
    data.provider = provider || "auto";
  }
  if (input.model !== undefined) {
    const model = input.model.trim();
    if (model.length > 100) throw new SupportValidationError("Model name too long");
    data.model = model || "auto";
  }
  if (input.temperature !== undefined) {
    data.temperature = clampNumber(input.temperature, "temperature", 0, 2);
  }
  if (input.topP !== undefined) {
    data.topP = clampNumber(input.topP, "topP", 0, 1);
  }
  if (input.maxTokens !== undefined) {
    data.maxTokens = Math.round(clampNumber(input.maxTokens, "maxTokens", 100, 16_000));
  }
  if (input.timeoutMs !== undefined) {
    data.timeoutMs = Math.round(clampNumber(input.timeoutMs, "timeoutMs", 1_000, 120_000));
  }
  if (input.retrievalTopK !== undefined) {
    data.retrievalTopK = Math.round(clampNumber(input.retrievalTopK, "retrievalTopK", 1, 20));
  }
  if (input.confidenceThreshold !== undefined) {
    data.confidenceThreshold = clampNumber(
      input.confidenceThreshold,
      "confidenceThreshold",
      0,
      1,
    );
  }
  if (input.maxSteps !== undefined) {
    data.maxSteps = Math.round(clampNumber(input.maxSteps, "maxSteps", 1, 30));
  }
  if (input.retries !== undefined) {
    data.retries = Math.round(clampNumber(input.retries, "retries", 0, 5));
  }
  if (input.memoryEnabled !== undefined) data.memoryEnabled = input.memoryEnabled;
  if (input.memoryRetentionDays !== undefined) {
    data.memoryRetentionDays = Math.round(
      clampNumber(input.memoryRetentionDays, "memoryRetentionDays", 1, 3650),
    );
  }
  if (input.escalationEnabled !== undefined) data.escalationEnabled = input.escalationEnabled;
  if (input.escalationThreshold !== undefined) {
    data.escalationThreshold = clampNumber(
      input.escalationThreshold,
      "escalationThreshold",
      0,
      1,
    );
  }
  if (input.escalationKeywords !== undefined) {
    data.escalationKeywords = input.escalationKeywords
      .map((keyword) => keyword.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 50);
  }
  if (input.escalationNotify !== undefined) data.escalationNotify = input.escalationNotify;
  if (input.approvalRefundLimitMinor !== undefined) {
    data.approvalRefundLimitMinor = Math.round(
      clampNumber(input.approvalRefundLimitMinor, "approvalRefundLimitMinor", 0, 1_000_000_000),
    );
  }
  if (input.approvalRequiredRole !== undefined) {
    const role = input.approvalRequiredRole.trim().toUpperCase();
    if (role.length < 2 || role.length > 40) {
      throw new SupportValidationError("Invalid approver role");
    }
    data.approvalRequiredRole = role;
  }
  if (input.approvalTimeoutMinutes !== undefined) {
    data.approvalTimeoutMinutes = Math.round(
      clampNumber(input.approvalTimeoutMinutes, "approvalTimeoutMinutes", 1, 1440),
    );
  }
  if (input.autoEscalateOnTimeout !== undefined) {
    data.autoEscalateOnTimeout = input.autoEscalateOnTimeout;
  }
  if (input.locale !== undefined) {
    const locale = input.locale.trim();
    if (locale.length < 2 || locale.length > 20) {
      throw new SupportValidationError("Invalid locale");
    }
    data.locale = locale;
  }

  const note = input.changeNote?.trim().slice(0, 400) || undefined;
  const hasConfigChange = Object.keys(data).length > 0;
  const hasSettingChange =
    input.behavior !== undefined ||
    input.modelSettings !== undefined ||
    input.toolPolicy !== undefined ||
    input.escalation !== undefined;
  if (!hasConfigChange && !hasSettingChange && !note) {
    throw new SupportValidationError("No changes supplied");
  }

  let updated = current;
  if (hasConfigChange) {
    const nextVersion = current.version + 1;
    const nextData = {
      ...data,
      version: nextVersion,
      updatedById: req.user!.id,
    };
    updated = await prisma.$transaction(async (tx) => {
      const row = await tx.aiAgentConfig.update({
        where: { id: "default" },
        data: nextData,
      });
      await tx.aiAgentConfigVersion.create({
        data: {
          version: nextVersion,
          config: serializeConfigSnapshot(row) as Prisma.InputJsonValue,
          changeNote: note ?? null,
          createdById: req.user!.id,
          createdByName: await resolveActorName(req),
        },
      });
      return row;
    });
  }

  const settingUpdates: [string, string, unknown][] = [];
  if (input.behavior !== undefined) {
    settingUpdates.push([
      "agent.behavior",
      "agent",
      mergeObject(await getSetting("agent.behavior", DEFAULT_BEHAVIOR), input.behavior),
    ]);
  }
  if (input.modelSettings !== undefined) {
    settingUpdates.push([
      "agent.model",
      "agent",
      mergeObject(await getSetting("agent.model", DEFAULT_MODEL_SETTINGS), input.modelSettings),
    ]);
  }
  if (input.toolPolicy !== undefined) {
    settingUpdates.push([
      "agent.tools.policy",
      "agent",
      mergeObject(await getSetting("agent.tools.policy", DEFAULT_TOOL_POLICY), input.toolPolicy),
    ]);
  }
  if (input.escalation !== undefined) {
    settingUpdates.push([
      "agent.escalation",
      "agent",
      mergeObject(await getSetting("agent.escalation", DEFAULT_ESCALATION), input.escalation),
    ]);
  }
  for (const [key, category, value] of settingUpdates) {
    await setSetting(key, category, value, req.user!.id);
  }

  await auditAction(req, {
    eventType: "AI_SUPPORT_AGENT_CONFIG_UPDATED",
    entityType: "AiAgentConfig",
    entityId: "default",
    action: "agent.config.update",
    metadata: {
      version: updated.version,
      fields: Object.keys(data),
      settings: settingUpdates.map(([key]) => key),
      changeNote: note ?? null,
    },
    previousState: serializeConfigSnapshot(current) as Record<string, unknown>,
    newState: serializeConfigSnapshot(updated) as Record<string, unknown>,
  });

  return getAgentConfigView();
}

function mergeObject(
  base: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const current =
    base && typeof base === "object" && !Array.isArray(base)
      ? (base as Record<string, unknown>)
      : {};
  const result: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      current[key] &&
      typeof current[key] === "object" &&
      !Array.isArray(current[key])
    ) {
      result[key] = mergeObject(current[key], value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

async function resolveActorName(req: AuthedRequest): Promise<string> {
  const user = req.user;
  if (!user) return "System";
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { email: true, displayName: true, firstName: true, lastName: true },
  });
  if (!row) return "System";
  const full = [row.firstName, row.lastName].filter(Boolean).join(" ").trim();
  return row.displayName?.trim() || full || row.email.split("@")[0] || "System";
}

export async function restoreAgentConfigVersion(
  req: AuthedRequest,
  versionId: string,
) {
  const [current, version] = await Promise.all([
    ensureConfigRow(),
    prisma.aiAgentConfigVersion.findUnique({ where: { id: versionId } }),
  ]);
  if (!version) throw new SupportNotFoundError("Configuration version not found");
  const snapshot = (version.config ?? {}) as Record<string, unknown>;
  const nextVersion = current.version + 1;
  const pick = <T>(key: string, fallback: T): T => {
    const value = snapshot[key];
    return value === undefined || value === null ? fallback : (value as T);
  };
  const data: Prisma.AiAgentConfigUpdateInput = {
    enabled: pick("enabled", current.enabled),
    name: pick("name", current.name),
    description: pick("description", current.description),
    status: pick("status", current.status),
    instructions: pick("instructions", current.instructions),
    behaviorInstructions: pick("behaviorInstructions", current.behaviorInstructions),
    policyConstraints: pick("policyConstraints", current.policyConstraints),
    tone: pick("tone", current.tone),
    provider: pick("provider", current.provider),
    model: pick("model", current.model),
    temperature: pick("temperature", current.temperature),
    topP: pick("topP", current.topP),
    maxTokens: pick("maxTokens", current.maxTokens),
    timeoutMs: pick("timeoutMs", current.timeoutMs),
    retrievalTopK: pick("retrievalTopK", current.retrievalTopK),
    confidenceThreshold: pick("confidenceThreshold", current.confidenceThreshold),
    maxSteps: pick("maxSteps", current.maxSteps),
    retries: pick("retries", current.retries),
    memoryEnabled: pick("memoryEnabled", current.memoryEnabled),
    memoryRetentionDays: pick("memoryRetentionDays", current.memoryRetentionDays),
    escalationEnabled: pick("escalationEnabled", current.escalationEnabled),
    escalationThreshold: pick("escalationThreshold", current.escalationThreshold),
    escalationKeywords: pick("escalationKeywords", current.escalationKeywords),
    escalationNotify: pick("escalationNotify", current.escalationNotify),
    approvalRefundLimitMinor: pick("approvalRefundLimitMinor", current.approvalRefundLimitMinor),
    approvalRequiredRole: pick("approvalRequiredRole", current.approvalRequiredRole),
    approvalTimeoutMinutes: pick("approvalTimeoutMinutes", current.approvalTimeoutMinutes),
    autoEscalateOnTimeout: pick("autoEscalateOnTimeout", current.autoEscalateOnTimeout),
    locale: pick("locale", current.locale),
    version: nextVersion,
    updatedById: req.user!.id,
  };
  const restored = await prisma.$transaction(async (tx) => {
    const row = await tx.aiAgentConfig.update({
      where: { id: "default" },
      data,
    });
    await tx.aiAgentConfigVersion.create({
      data: {
        version: nextVersion,
        config: serializeConfigSnapshot(row) as Prisma.InputJsonValue,
        changeNote: `Restored from v${version.version}`,
        createdById: req.user!.id,
        createdByName: await resolveActorName(req),
      },
    });
    return row;
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_AGENT_CONFIG_RESTORED",
    entityType: "AiAgentConfig",
    entityId: "default",
    action: "agent.config.restore",
    metadata: { restoredVersion: version.version, newVersion: restored.version },
    previousState: serializeConfigSnapshot(current) as Record<string, unknown>,
    newState: serializeConfigSnapshot(restored) as Record<string, unknown>,
  });
  return getAgentConfigView();
}

export async function getAgentConfigVersions() {
  return { versions: await serializeVersions() };
}

// === TOOLS ===

export interface ToolInput {
  name: string;
  displayName: string;
  category: string;
  description?: string;
  scope: string;
  enabled?: boolean;
  requireApproval?: boolean;
}

export async function patchTool(
  req: AuthedRequest,
  idOrName: string,
  patch: {
    enabled?: boolean;
    requireApproval?: boolean;
    description?: string;
    scope?: string;
    displayName?: string;
    category?: string;
  },
) {
  const tool = await prisma.aiToolSetting.findFirst({
    where: { OR: [{ id: idOrName }, { name: idOrName }] },
  });
  if (!tool) throw new SupportNotFoundError("Tool not found");
  const data: Prisma.AiToolSettingUpdateInput = { updatedById: req.user!.id };
  if (patch.enabled !== undefined) data.enabled = patch.enabled;
  if (patch.requireApproval !== undefined) data.requireApproval = patch.requireApproval;
  if (patch.description !== undefined) data.description = patch.description.trim().slice(0, 1000);
  if (patch.scope !== undefined) data.scope = patch.scope.trim().slice(0, 100);
  if (patch.displayName !== undefined) data.displayName = patch.displayName.trim().slice(0, 120);
  if (patch.category !== undefined) data.category = patch.category.trim().slice(0, 80);
  if (Object.keys(data).length === 1) {
    throw new SupportValidationError("No tool changes supplied");
  }
  const updated = await prisma.aiToolSetting.update({
    where: { id: tool.id },
    data,
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_TOOL_UPDATED",
    entityType: "AiToolSetting",
    entityId: tool.id,
    action: "tool.permission.update",
    metadata: { tool: tool.name, patch },
    previousState: {
      enabled: tool.enabled,
      requireApproval: tool.requireApproval,
      scope: tool.scope,
      description: tool.description,
    },
    newState: {
      enabled: updated.enabled,
      requireApproval: updated.requireApproval,
      scope: updated.scope,
      description: updated.description,
    },
  });
  const tools = await listToolsWithMetrics();
  return { tool: tools.find((item) => item.id === updated.id) ?? updated };
}

export async function createTool(req: AuthedRequest, input: ToolInput) {
  const name = input.name.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_.-]{2,79}$/.test(name)) {
    throw new SupportValidationError(
      "Tool name must start with a letter and contain lowercase letters, digits, dots, underscores or dashes",
    );
  }
  const existing = await prisma.aiToolSetting.findUnique({ where: { name } });
  if (existing) throw new SupportValidationError("A tool with this name already exists");
  const created = await prisma.aiToolSetting.create({
    data: {
      name,
      displayName: input.displayName.trim().slice(0, 120) || name,
      category: input.category.trim().slice(0, 80) || "Custom",
      description: input.description?.trim().slice(0, 1000) ?? "",
      scope: input.scope.trim().slice(0, 100) || "custom:read",
      enabled: input.enabled ?? false,
      requireApproval: input.requireApproval ?? false,
      updatedById: req.user!.id,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_TOOL_CREATED",
    entityType: "AiToolSetting",
    entityId: created.id,
    action: "tool.register",
    metadata: { tool: created.name, scope: created.scope },
  });
  const tools = await listToolsWithMetrics();
  return { tool: tools.find((item) => item.id === created.id) ?? created };
}

export async function deleteTool(req: AuthedRequest, idOrName: string) {
  const tool = await prisma.aiToolSetting.findFirst({
    where: { OR: [{ id: idOrName }, { name: idOrName }] },
  });
  if (!tool) throw new SupportNotFoundError("Tool not found");
  await prisma.aiToolSetting.delete({ where: { id: tool.id } });
  await auditAction(req, {
    eventType: "AI_SUPPORT_TOOL_DELETED",
    entityType: "AiToolSetting",
    entityId: tool.id,
    action: "tool.delete",
    metadata: { tool: tool.name },
    previousState: { name: tool.name, enabled: tool.enabled, scope: tool.scope },
  });
  return { ok: true };
}

export async function getAgentTools() {
  return { tools: await listToolsWithMetrics() };
}

// === KNOWLEDGE ===

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "json",
  "html",
  "htm",
  "xml",
  "log",
  "yaml",
  "yml",
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 1024) * 10) / 10} MB`;
}

function detectFileType(fileName: string | null, mimeType: string | null): string {
  const source = (fileName || "").trim();
  const ext = source.includes(".") ? source.split(".").pop() : null;
  if (ext) return ext.toUpperCase();
  if (mimeType?.includes("pdf")) return "PDF";
  if (mimeType?.includes("json")) return "JSON";
  if (mimeType?.includes("html")) return "HTML";
  if (mimeType?.includes("csv")) return "CSV";
  if (mimeType?.startsWith("text/")) return "TXT";
  return "DOC";
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "document"
  );
}

export interface KnowledgeDocumentView {
  id: string;
  articleId: string;
  title: string;
  collection: string;
  type: string;
  size: string;
  sizeBytes: number;
  chunks: number;
  status: "indexed" | "processing" | "failed" | "stale" | "archive";
  rawStatus: string;
  updated: string;
  updatedAt: string;
  owner: string;
  coverage: null;
  sourceType: string;
  fileName: string | null;
  mimeType: string | null;
  contentPreview: string | null;
  archivedAt: string | null;
}

type DocWithMeta = Prisma.KnowledgeDocumentGetPayload<{
  include: { _count: { select: { chunks: true } } };
}>;

function serializeDocument(
  doc: DocWithMeta,
  ownerName: string | null,
  now = new Date(),
): KnowledgeDocumentView {
  const rawStatus = doc.status.toUpperCase();
  let status: KnowledgeDocumentView["status"];
  if (doc.archivedAt) status = "archive";
  else if (rawStatus === "FAILED") status = "failed";
  else if (rawStatus === "PROCESSING") status = "processing";
  else if ((now.getTime() - doc.updatedAt.getTime()) / 86_400_000 > 180) status = "stale";
  else status = "indexed";
  const byteSize =
    doc.byteSize ??
    Buffer.byteLength(doc.content ?? "", "utf8");
  return {
    id: doc.id,
    articleId: doc.articleId,
    title: doc.title,
    collection: doc.category?.trim() || "Uncategorised",
    type: detectFileType(doc.fileName, doc.mimeType),
    size: formatBytes(byteSize),
    sizeBytes: byteSize,
    chunks: doc._count.chunks,
    status,
    rawStatus,
    updated: doc.updatedAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    owner: ownerName ?? "System",
    coverage: null,
    sourceType: doc.sourceType,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    contentPreview: doc.content ? doc.content.slice(0, 400) : null,
    archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
  };
}

async function knowledgeSettings() {
  const stored = await getSetting("knowledge.settings", DEFAULT_KNOWLEDGE_SETTINGS);
  return mergeObject(DEFAULT_KNOWLEDGE_SETTINGS, stored as Record<string, unknown>);
}

interface CollectionScopeSettings {
  collectionScopes?: Record<string, boolean>;
  collectionWeights?: Record<string, number>;
  [key: string]: unknown;
}

async function buildCollections(now = new Date()) {
  const docs = await prisma.knowledgeDocument.findMany({
    where: { archivedAt: null },
    select: {
      category: true,
      status: true,
      updatedAt: true,
      _count: { select: { chunks: true } },
    },
  });
  const settings = (await knowledgeSettings()) as CollectionScopeSettings;
  const scopeRules = (settings.scopeRules ?? {}) as {
    restrictToBusinessCollections?: boolean;
    excludeStaleCollections?: boolean;
  };
  const overrides = settings.collectionScopes ?? {};
  const groups = new Map<
    string,
    {
      name: string;
      docs: number;
      chunks: number;
      indexed: number;
      failed: number;
      processing: number;
      stale: number;
      latest: Date;
    }
  >();
  for (const doc of docs) {
    const name = doc.category?.trim() || "Uncategorised";
    const group =
      groups.get(name) ??
      {
        name,
        docs: 0,
        chunks: 0,
        indexed: 0,
        failed: 0,
        processing: 0,
        stale: 0,
        latest: doc.updatedAt,
      };
    group.docs += 1;
    group.chunks += doc._count.chunks;
    if (doc.updatedAt > group.latest) group.latest = doc.updatedAt;
    const status = doc.status.toUpperCase();
    if (status === "FAILED") group.failed += 1;
    else if (status === "PROCESSING") group.processing += 1;
    else if (status === "INDEXED") {
      if ((now.getTime() - doc.updatedAt.getTime()) / 86_400_000 > 180) group.stale += 1;
      else group.indexed += 1;
    }
    groups.set(name, group);
  }
  return Array.from(groups.values())
    .map((group) => {
      const freshness = Math.max(
        0,
        Math.min(
          100,
          Math.round(
            100 -
              Math.max(0, (now.getTime() - group.latest.getTime()) / 86_400_000 - 14) * 0.9,
          ),
        ),
      );
      const stale = (now.getTime() - group.latest.getTime()) / 86_400_000 > 180;
      const defaultInScope = scopeRules.restrictToBusinessCollections === false
        ? true
        : !(scopeRules.excludeStaleCollections !== false && stale);
      const explicit = overrides[group.name];
      const status: "healthy" | "stale" | "failed" | "processing" =
        group.failed > 0 && group.failed >= group.docs / 2
          ? "failed"
          : group.processing > 0
            ? "processing"
            : stale || freshness < 60
              ? "stale"
              : "healthy";
      return {
        name: group.name,
        docs: group.docs,
        chunks: group.chunks,
        scope: explicit ?? defaultInScope,
        freshness,
        status,
        latestUpdate: group.latest.toISOString(),
      };
    })
    .sort((left, right) => right.docs - left.docs || left.name.localeCompare(right.name));
}

export async function listKnowledge(params: {
  q?: string;
  collection?: string;
}) {
  const now = new Date();
  const [docs, collections, settings] = await Promise.all([
    prisma.knowledgeDocument.findMany({
      where: {
        archivedAt: null,
        ...(params.collection
          ? { category: params.collection === "Uncategorised" ? null : params.collection }
          : {}),
      },
      include: { _count: { select: { chunks: true } } },
      orderBy: { updatedAt: "desc" },
      take: 300,
    }),
    buildCollections(now),
    knowledgeSettings(),
  ]);
  const ownerIds = Array.from(
    new Set(docs.map((doc) => doc.uploadedById).filter((id): id is string => Boolean(id))),
  );
  const owners = ownerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: ownerIds } },
        select: { id: true, email: true, displayName: true, firstName: true, lastName: true },
      })
    : [];
  const ownerById = new Map(
    owners.map((owner) => [
      owner.id,
      owner.displayName?.trim() ||
        [owner.firstName, owner.lastName].filter(Boolean).join(" ").trim() ||
        owner.email,
    ]),
  );
  const q = params.q?.trim().toLowerCase() ?? "";
  const documents = docs
    .map((doc) => serializeDocument(doc, doc.uploadedById ? ownerById.get(doc.uploadedById) ?? null : null, now))
    .filter(
      (doc) =>
        !q ||
        doc.title.toLowerCase().includes(q) ||
        doc.collection.toLowerCase().includes(q) ||
        doc.id.toLowerCase().includes(q) ||
        doc.type.toLowerCase().includes(q),
    );
  const chunksTotal = documents.reduce((sum, doc) => sum + doc.chunks, 0);
  const stats = {
    documents: documents.length,
    chunks: chunksTotal,
    indexed: documents.filter((doc) => doc.status === "indexed").length,
    processing: documents.filter((doc) => doc.status === "processing").length,
    failed: documents.filter((doc) => doc.status === "failed").length,
    stale: documents.filter((doc) => doc.status === "stale").length,
    collections: collections.length,
    collectionsInScope: collections.filter((collection) => collection.scope).length,
    collectionsExcluded: collections.filter((collection) => !collection.scope).length,
  };
  return {
    documents,
    collections,
    stats,
    settings,
    generatedAt: now.toISOString(),
  };
}

export async function getKnowledgeDocument(id: string) {
  const doc = await prisma.knowledgeDocument.findUnique({
    where: { id },
    include: {
      _count: { select: { chunks: true } },
      chunks: { orderBy: { chunkIndex: "asc" } },
    },
  });
  if (!doc) throw new SupportNotFoundError("Document not found");
  let ownerName: string | null = null;
  if (doc.uploadedById) {
    const owner = await prisma.user.findUnique({
      where: { id: doc.uploadedById },
      select: { email: true, displayName: true, firstName: true, lastName: true },
    });
    if (owner) {
      ownerName =
        owner.displayName?.trim() ||
        [owner.firstName, owner.lastName].filter(Boolean).join(" ").trim() ||
        owner.email;
    }
  }
  return {
    document: serializeDocument(doc, ownerName),
    content: doc.content ?? doc.chunks.map((chunk) => chunk.content).join("\n\n"),
    chunks: doc.chunks.map((chunk) => ({
      id: chunk.id,
      index: chunk.chunkIndex,
      content: chunk.content,
      tokenCount: chunk.tokenCount,
      hash: chunk.contentHash,
      createdAt: chunk.createdAt.toISOString(),
    })),
  };
}

export interface UploadDocumentInput {
  title?: string;
  content?: string;
  collection?: string;
  fileName?: string;
  mimeType?: string;
  sourceType?: string;
}

export async function uploadKnowledgeDocument(
  req: AuthedRequest,
  input: UploadDocumentInput,
) {
  const title = (input.title ?? "").trim().slice(0, 200);
  const content = (input.content ?? "").trim();
  if (title.length < 2) throw new SupportValidationError("Title must be at least 2 characters");
  if (content.length < 10) {
    throw new SupportValidationError("Document content must be at least 10 characters");
  }
  if (content.length > 600_000) {
    throw new SupportValidationError("Document is too large (max 600,000 characters)");
  }
  const fileName = input.fileName?.trim().slice(0, 200) || null;
  if (fileName) {
    const ext = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase() : "";
    if (ext && !TEXT_EXTENSIONS.has(ext)) {
      throw new SupportValidationError(
        "Only text-based documents (.txt, .md, .csv, .json, .html) can be indexed",
      );
    }
  }
  const settings = (await knowledgeSettings()) as {
    processing?: { chunkSizeTokens?: number; overlapPercent?: number };
  };
  const maxTokens = Math.max(100, Math.min(4000, settings.processing?.chunkSizeTokens ?? 1024));
  const overlapTokens = Math.round(
    maxTokens * (Math.max(0, Math.min(50, settings.processing?.overlapPercent ?? 15)) / 100),
  );
  const chunks = chunkDocument({
    title,
    body: content,
    maxTokens: maxTokens >= 1024 ? 512 : maxTokens,
    overlapTokens: Math.min(overlapTokens, 128),
  });
  const category = input.collection?.trim().slice(0, 120) || null;
  const sourceType = (input.sourceType ?? "custom").trim().toLowerCase().slice(0, 40) || "custom";
  const articleId = `doc.${slugify(title)}-${randomBytes(3).toString("hex")}`;
  const contentHash = sha256(content);
  const slugSource = fileName ?? title;
  const docType = detectFileType(slugSource, input.mimeType ?? null).toLowerCase();

  const created = await prisma.$transaction(async (tx) => {
    const doc = await tx.knowledgeDocument.create({
      data: {
        articleId,
        sourceType,
        sourceRef: "admin-upload",
        title,
        locale: "en",
        contentHash,
        status: chunks.length > 0 ? "INDEXED" : "FAILED",
        category,
        content,
        fileName: fileName ?? `${slugify(title)}.${docType}`,
        mimeType: input.mimeType?.slice(0, 100) ?? "text/plain",
        byteSize: Buffer.byteLength(content, "utf8"),
        uploadedById: req.user!.id,
      },
    });
    if (chunks.length > 0) {
      await tx.knowledgeChunk.createMany({
        data: chunks.map((chunk) => ({
          documentId: doc.id,
          chunkIndex: chunk.index,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          contentHash: chunk.contentHash,
        })),
        skipDuplicates: true,
      });
    }
    return doc;
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_UPLOADED",
    entityType: "KnowledgeDocument",
    entityId: created.id,
    action: "knowledge.upload",
    metadata: {
      title: created.title,
      collection: created.category,
      chunks: chunks.length,
      sourceType: created.sourceType,
    },
  });
  return getKnowledgeDocument(created.id);
}

export async function deleteKnowledgeDocument(req: AuthedRequest, id: string) {
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id } });
  if (!doc) throw new SupportNotFoundError("Document not found");
  await prisma.knowledgeDocument.update({
    where: { id },
    data: { archivedAt: new Date(), status: "ARCHIVED" },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_ARCHIVED",
    entityType: "KnowledgeDocument",
    entityId: id,
    action: "knowledge.delete",
    metadata: { title: doc.title, articleId: doc.articleId },
  });
  return { ok: true, id };
}

async function reindexDocument(docId: string): Promise<number> {
  const doc = await prisma.knowledgeDocument.findUnique({
    where: { id: docId },
    include: { chunks: { orderBy: { chunkIndex: "asc" } } },
  });
  if (!doc) throw new SupportNotFoundError("Document not found");
  const content =
    doc.content?.trim() ||
    doc.chunks.map((chunk) => chunk.content).join("\n\n").trim();
  if (!content) {
    await prisma.knowledgeDocument.update({
      where: { id: docId },
      data: { status: "FAILED" },
    });
    return 0;
  }
  const settings = (await knowledgeSettings()) as {
    processing?: { chunkSizeTokens?: number; overlapPercent?: number };
  };
  const maxTokens = Math.max(100, Math.min(4000, settings.processing?.chunkSizeTokens ?? 1024));
  const overlapTokens = Math.round(
    maxTokens * (Math.max(0, Math.min(50, settings.processing?.overlapPercent ?? 15)) / 100),
  );
  const chunks = chunkDocument({
    title: doc.title,
    body: content,
    maxTokens: maxTokens >= 1024 ? 512 : maxTokens,
    overlapTokens: Math.min(overlapTokens, 128),
  });
  await prisma.$transaction(async (tx) => {
    await tx.knowledgeChunk.deleteMany({ where: { documentId: docId } });
    if (chunks.length > 0) {
      await tx.knowledgeChunk.createMany({
        data: chunks.map((chunk) => ({
          documentId: docId,
          chunkIndex: chunk.index,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          contentHash: chunk.contentHash,
        })),
      });
    }
    await tx.knowledgeDocument.update({
      where: { id: docId },
      data: {
        contentHash: sha256(content),
        status: chunks.length > 0 ? "INDEXED" : "FAILED",
        updatedAt: new Date(),
      },
    });
  });
  return chunks.length;
}

export async function reindexKnowledgeDocument(req: AuthedRequest, id: string) {
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id } });
  if (!doc) throw new SupportNotFoundError("Document not found");
  if (doc.archivedAt) throw new SupportValidationError("Document is archived");
  const chunks = await reindexDocument(id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_REINDEXED",
    entityType: "KnowledgeDocument",
    entityId: id,
    action: "knowledge.reindex",
    metadata: { title: doc.title, chunks },
  });
  return getKnowledgeDocument(id);
}

export async function reindexAllKnowledge(req: AuthedRequest) {
  const docs = await prisma.knowledgeDocument.findMany({
    where: { archivedAt: null },
    select: { id: true, title: true },
  });
  let totalChunks = 0;
  let reindexed = 0;
  for (const doc of docs) {
    const chunks = await reindexDocument(doc.id);
    totalChunks += chunks;
    reindexed += 1;
  }
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_REINDEXED_ALL",
    entityType: "KnowledgeDocument",
    entityId: "all",
    action: "knowledge.reindex_all",
    metadata: { documents: reindexed, chunks: totalChunks },
  });
  return { documents: reindexed, chunks: totalChunks };
}

export async function retrievalTest(params: {
  req: AuthedRequest;
  query: string;
  topK?: number;
}) {
  const query = params.query.trim();
  if (query.length < 2) throw new SupportValidationError("Query must be at least 2 characters");
  const runtime = await getRuntimeAgentConfig();
  const topK = Math.max(
    1,
    Math.min(20, params.topK ?? runtime.retrievalTopK ?? 5),
  );
  const outcome = await searchKnowledgeForAssistant(query, topK);
  const docIds = outcome.hits
    .map((hit) => hit.article.id)
    .filter((id) => id.startsWith("doc."));
  const uploadedDocs = docIds.length
    ? await prisma.knowledgeDocument.findMany({
        where: { articleId: { in: docIds } },
        select: { articleId: true, category: true, sourceType: true },
      })
    : [];
  const uploadedById = new Map(uploadedDocs.map((doc) => [doc.articleId, doc]));
  return {
    query,
    topK,
    mode: outcome.mode,
    used: outcome.used,
    latencyMs: outcome.latencyMs,
    vectorHits: outcome.vectorHits,
    lexicalHits: outcome.lexicalHits,
    error: outcome.error ?? null,
    results: outcome.hits.map((hit) => {
      const uploaded = uploadedById.get(hit.article.id);
      return {
        id: hit.article.id,
        title: hit.article.title,
        score: Number(hit.score.toFixed(4)),
        excerpt: hit.article.body.slice(0, 320),
        body: hit.article.body,
        sourceType: uploaded?.sourceType ?? "kb",
        collection: uploaded?.category ?? null,
      };
    }),
    generatedAt: new Date().toISOString(),
  };
}

export async function knowledgeDiagnostics() {
  const now = new Date();
  const [collections, settings, counts] = await Promise.all([
    buildCollections(now),
    knowledgeSettings(),
    prisma.knowledgeDocument.groupBy({
      by: ["status"],
      where: { archivedAt: null },
      _count: { _all: true },
    }),
  ]);
  const chunks = await prisma.knowledgeChunk.count({
    where: { document: { archivedAt: null } },
  });
  return {
    retrievalMode: retrievalMode(),
    chunks,
    statusCounts: Object.fromEntries(
      counts.map((row) => [row.status.toLowerCase(), row._count._all]),
    ),
    collections,
    settings,
    generatedAt: now.toISOString(),
  };
}

export async function getKnowledgeSettings() {
  return { settings: await knowledgeSettings() };
}

export async function updateKnowledgeSettings(
  req: AuthedRequest,
  patch: Record<string, unknown>,
) {
  const current = await knowledgeSettings();
  const next = mergeObject(current, patch);
  const processing = (next.processing ?? {}) as Record<string, unknown>;
  if (processing.chunkSizeTokens !== undefined) {
    const value = processing.chunkSizeTokens;
    if (typeof value !== "number" || value < 100 || value > 4000) {
      throw new SupportValidationError("chunkSizeTokens must be between 100 and 4000");
    }
  }
  if (processing.overlapPercent !== undefined) {
    const value = processing.overlapPercent;
    if (typeof value !== "number" || value < 0 || value > 50) {
      throw new SupportValidationError("overlapPercent must be between 0 and 50");
    }
  }
  await setSetting("knowledge.settings", "knowledge", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_SETTINGS_UPDATED",
    entityType: "AiSetting",
    entityId: "knowledge.settings",
    action: "knowledge.settings.update",
    metadata: { keys: Object.keys(patch) },
    previousState: current,
    newState: next,
  });
  return { settings: next };
}

export async function setCollectionScope(
  req: AuthedRequest,
  name: string,
  inScope: boolean,
) {
  const current = (await knowledgeSettings()) as CollectionScopeSettings;
  const overrides = { ...(current.collectionScopes ?? {}), [name]: inScope };
  const next = { ...current, collectionScopes: overrides };
  await setSetting("knowledge.settings", "knowledge", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_COLLECTION_SCOPE_UPDATED",
    entityType: "KnowledgeCollection",
    entityId: name,
    action: "knowledge.collection.scope",
    metadata: { collection: name, inScope },
  });
  return listKnowledge({});
}
