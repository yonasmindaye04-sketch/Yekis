// === IMPORTS ===
import { randomBytes } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  requireUser,
} from "./shared.js";
import { auditAction } from "./helpers.js";
import {
  DEFAULT_WORKSPACE_SETTINGS,
  getSetting,
  setSetting,
} from "./defaults.js";
import { getRuntimeAgentConfig } from "./runtime.js";

export const SETTINGS_SECTIONS = [
  { id: "general", label: "General" },
  { id: "security", label: "Security" },
  { id: "integrations", label: "Integrations" },
  { id: "notifications", label: "Notifications" },
  { id: "monitoring", label: "Monitoring" },
  { id: "retention", label: "Data Retention" },
] as const;

type WorkspaceSettings = typeof DEFAULT_WORKSPACE_SETTINGS;
type SectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

interface IntegrationRecord {
  id: string;
  name: string;
  description: string;
  status: string;
  endpoint?: string;
  updatedAt: string;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mergeObject(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      result[key] = mergeObject(
        base[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

function isSectionId(value: string): value is SectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

export async function getWorkspaceSettings(): Promise<WorkspaceSettings> {
  const stored = await getSetting<Record<string, unknown>>(
    "settings.workspace",
    DEFAULT_WORKSPACE_SETTINGS as unknown as Record<string, unknown>,
  );
  const merged = mergeObject(
    clone(DEFAULT_WORKSPACE_SETTINGS) as unknown as Record<string, unknown>,
    stored ?? {},
  );
  return merged as unknown as WorkspaceSettings;
}

function validateGeneral(input: Record<string, unknown>, current: WorkspaceSettings["general"]) {
  const next = { ...current };
  const textRules: [keyof typeof current, number, number, boolean][] = [
    ["workspaceName", 2, 100, false],
    ["workspaceIdentifier", 2, 60, false],
    ["defaultLocale", 2, 12, false],
    ["timezone", 2, 60, false],
    ["companyName", 1, 100, false],
    ["supportHours", 0, 200, false],
    ["toneDescription", 0, 500, false],
    ["signature", 0, 500, false],
    ["logoFile", 0, 200, false],
  ];
  for (const [key, min, max, allowEmpty] of textRules) {
    const raw = input[key];
    if (raw === undefined) continue;
    if (typeof raw !== "string") {
      throw new SupportValidationError(`${String(key)} must be a string`);
    }
    const value = raw.trim();
    if (!allowEmpty && value.length < min) {
      throw new SupportValidationError(`${String(key)} must be at least ${min} characters`);
    }
    if (value.length > max) {
      throw new SupportValidationError(`${String(key)} is too long (max ${max})`);
    }
    (next as unknown as Record<string, unknown>)[key] = value;
  }
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(next.workspaceIdentifier)) {
    throw new SupportValidationError(
      "workspaceIdentifier must use lowercase letters, digits and dashes",
    );
  }
  if (input.supportEmail !== undefined) {
    const email = String(input.supportEmail ?? "").trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new SupportValidationError("supportEmail must be a valid email address");
    }
    next.supportEmail = email;
  }
  if (input.primaryAccent !== undefined) {
    const accent = String(input.primaryAccent ?? "").trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(accent)) {
      throw new SupportValidationError("primaryAccent must be a 6-digit hex colour");
    }
    next.primaryAccent = accent.toLowerCase();
  }
  return next;
}

function validateSecurity(input: Record<string, unknown>, current: WorkspaceSettings["security"]) {
  const next = { ...current };
  const boolKeys = [
    "requireMfa",
    "idleTimeout",
    "blockUntrustedNetworks",
    "agentReadCustomerData",
    "redactPii",
    "agentWriteCustomerRecords",
  ] as const;
  for (const key of boolKeys) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") {
      throw new SupportValidationError(`${key} must be a boolean`);
    }
    next[key] = input[key] as boolean;
  }
  if (input.idleTimeoutMinutes !== undefined) {
    const value = Number(input.idleTimeoutMinutes);
    if (!Number.isFinite(value) || value < 5 || value > 1440) {
      throw new SupportValidationError("idleTimeoutMinutes must be between 5 and 1440");
    }
    next.idleTimeoutMinutes = Math.round(value);
  }
  if (input.sessionLifetimeHours !== undefined) {
    const value = Number(input.sessionLifetimeHours);
    if (!Number.isFinite(value) || value < 1 || value > 168) {
      throw new SupportValidationError("sessionLifetimeHours must be between 1 and 168");
    }
    next.sessionLifetimeHours = Math.round(value);
  }
  return next;
}

function validateNotifications(
  input: Record<string, unknown>,
  current: WorkspaceSettings["notifications"],
) {
  const next = clone(current);
  if (input.channels !== undefined) {
    if (!Array.isArray(input.channels)) {
      throw new SupportValidationError("channels must be an array");
    }
    for (const raw of input.channels) {
      if (!raw || typeof raw !== "object") {
        throw new SupportValidationError("Invalid channel entry");
      }
      const entry = raw as Record<string, unknown>;
      const id = String(entry.id ?? "");
      const target = next.channels.find((channel) => channel.id === id);
      if (!target) throw new SupportValidationError(`Unknown notification channel: ${id}`);
      if (typeof entry.enabled !== "boolean") {
        throw new SupportValidationError("Channel enabled must be a boolean");
      }
      target.enabled = entry.enabled;
    }
  }
  if (input.alertRules !== undefined) {
    if (!Array.isArray(input.alertRules)) {
      throw new SupportValidationError("alertRules must be an array");
    }
    for (const raw of input.alertRules) {
      if (!raw || typeof raw !== "object") {
        throw new SupportValidationError("Invalid alert rule entry");
      }
      const entry = raw as Record<string, unknown>;
      const id = String(entry.id ?? "");
      const target = next.alertRules.find((rule) => rule.id === id);
      if (!target) throw new SupportValidationError(`Unknown alert rule: ${id}`);
      if (typeof entry.enabled !== "boolean") {
        throw new SupportValidationError("Alert rule enabled must be a boolean");
      }
      target.enabled = entry.enabled;
    }
  }
  return next;
}

function validateMonitoring(
  input: Record<string, unknown>,
  current: WorkspaceSettings["monitoring"],
) {
  const next = { ...current };
  for (const key of [
    "availabilityProbe",
    "modelLatency",
    "retrievalHealth",
    "toolDependencyChecks",
    "autoRollback",
  ] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") {
      throw new SupportValidationError(`${key} must be a boolean`);
    }
    next[key] = input[key] as boolean;
  }
  return next;
}

function validateRetention(
  input: unknown,
  current: WorkspaceSettings["retention"],
): WorkspaceSettings["retention"] {
  if (!Array.isArray(input)) {
    throw new SupportValidationError("retention must be an array");
  }
  const next = clone(current);
  for (const raw of input) {
    if (!raw || typeof raw !== "object") {
      throw new SupportValidationError("Invalid retention entry");
    }
    const entry = raw as Record<string, unknown>;
    const id = String(entry.id ?? "");
    const target = next.find((item) => item.id === id);
    if (!target) throw new SupportValidationError(`Unknown retention policy: ${id}`);
    if (typeof entry.value !== "string" || entry.value.trim().length < 1 || entry.value.trim().length > 80) {
      throw new SupportValidationError("Retention value must be 1-80 characters");
    }
    target.value = entry.value.trim();
  }
  return next;
}

function applySectionPatch(
  section: SectionId,
  patch: Record<string, unknown>,
  current: WorkspaceSettings,
): WorkspaceSettings {
  const next = clone(current);
  if (section === "general") {
    next.general = validateGeneral(patch, current.general);
  } else if (section === "security") {
    next.security = validateSecurity(patch, current.security);
  } else if (section === "notifications") {
    next.notifications = validateNotifications(patch, current.notifications);
  } else if (section === "monitoring") {
    next.monitoring = validateMonitoring(patch, current.monitoring);
  } else if (section === "retention") {
    const retentionPatch =
      patch.retention !== undefined ? patch.retention : Array.isArray(patch) ? patch : null;
    if (retentionPatch == null) {
      throw new SupportValidationError("retention patch requires an array of policies");
    }
    next.retention = validateRetention(retentionPatch, current.retention);
  } else if (section === "integrations") {
    throw new SupportValidationError(
      "Integrations are managed individually via /settings/integrations",
    );
  }
  return next;
}

export async function getSettingsOverview() {
  const [settings, agentRuntime] = await Promise.all([
    getWorkspaceSettings(),
    getRuntimeAgentConfig(),
  ]);
  const [
    staffCount,
    conversationCount,
    documentCount,
    chunkCount,
    workflowCount,
    publishedWorkflowCount,
    evalScenarioCount,
    evalRunCount,
    toolExecutionCount,
    lastEvalRun,
  ] = await Promise.all([
    prisma.user.count({ where: { staffRole: { not: null } } }),
    prisma.conversation.count({ where: { type: "SUPPORT" } }),
    prisma.knowledgeDocument.count({ where: { archivedAt: null } }),
    prisma.knowledgeChunk.count({ where: { document: { archivedAt: null } } }),
    prisma.aiWorkflow.count(),
    prisma.aiWorkflow.count({ where: { status: "PUBLISHED" } }),
    prisma.aiEvalScenario.count(),
    prisma.aiEvalRun.count(),
    prisma.aiToolExecution.count(),
    prisma.aiEvalRun.findFirst({
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  let databaseOk = true;
  let databaseLatencyMs = 0;
  const started = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseLatencyMs = Math.max(1, Math.round(performance.now() - started));
  } catch {
    databaseOk = false;
  }
  return {
    settings,
    sections: SETTINGS_SECTIONS,
    usage: {
      staffMembers: staffCount,
      conversations: conversationCount,
      documents: documentCount,
      chunks: chunkCount,
      workflows: workflowCount,
      publishedWorkflows: publishedWorkflowCount,
      evalScenarios: evalScenarioCount,
      evalRuns: evalRunCount,
      toolExecutions: toolExecutionCount,
    },
    system: {
      databaseOk,
      databaseLatencyMs,
      aiConfigured: Boolean(agentRuntime.provider),
      provider: agentRuntime.provider?.provider ?? null,
      model: agentRuntime.provider?.model ?? null,
      agentEnabled: agentRuntime.enabled,
      configVersion: agentRuntime.version,
      lastEvalAt: lastEvalRun?.createdAt.toISOString() ?? null,
      generatedAt: new Date().toISOString(),
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function getMonitoringOverview() {
  const data = await getSettingsOverview();
  return {
    monitoring: data.settings.monitoring,
    system: data.system,
    usage: data.usage,
    generatedAt: data.generatedAt,
  };
}

export async function updateWorkspaceSettings(
  req: AuthedRequest,
  body: Record<string, unknown>,
) {
  const current = await getWorkspaceSettings();
  let next: WorkspaceSettings = clone(current);
  let touchedSections: string[] = [];
  if (typeof body.section === "string") {
    const section = body.section.trim().toLowerCase();
    if (!isSectionId(section)) {
      throw new SupportValidationError(`Unknown settings section: ${section}`);
    }
    const values =
      body.values && typeof body.values === "object" && !Array.isArray(body.values)
        ? (body.values as Record<string, unknown>)
        : body.section === "retention" && Array.isArray(body.values)
          ? ({ retention: body.values } as Record<string, unknown>)
          : body.values === undefined
            ? {}
            : null;
    if (!values) throw new SupportValidationError("values must be an object");
    next = applySectionPatch(section, values, current);
    touchedSections = [section];
  } else {
    const raw = body.patch && typeof body.patch === "object" ? (body.patch as Record<string, unknown>) : body;
    for (const [key, value] of Object.entries(raw)) {
      if (!isSectionId(key)) continue;
      if (!value || typeof value !== "object") {
        throw new SupportValidationError(`${key} must be an object`);
      }
      next = applySectionPatch(
        key,
        key === "retention"
          ? ({ retention: value } as Record<string, unknown>)
          : (value as Record<string, unknown>),
        next,
      );
      touchedSections.push(key);
    }
    if (touchedSections.length === 0) {
      throw new SupportValidationError("No settings sections supplied");
    }
    if (touchedSections.includes("general")) {
      // Re-validate the full identifier shape after merge.
      next.general = validateGeneral(next.general as unknown as Record<string, unknown>, current.general);
    }
  }
  await setSetting("settings.workspace", "settings", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_SETTINGS_UPDATED",
    entityType: "AiSetting",
    entityId: "settings.workspace",
    action: "settings.workspace.update",
    metadata: { sections: touchedSections },
    previousState: current as unknown as Record<string, unknown>,
    newState: next as unknown as Record<string, unknown>,
  });
  return getSettingsOverview();
}

export async function resetWorkspaceSection(req: AuthedRequest, sectionRaw: string) {
  const section = sectionRaw.trim().toLowerCase();
  if (!isSectionId(section)) {
    throw new SupportValidationError(`Unknown settings section: ${section}`);
  }
  if (section === "integrations") {
    throw new SupportValidationError(
      "Integrations are removed individually via /settings/integrations/:id",
    );
  }
  const current = await getWorkspaceSettings();
  const next = clone(current);
  (next as unknown as Record<string, unknown>)[section] = clone(
    (DEFAULT_WORKSPACE_SETTINGS as unknown as Record<string, unknown>)[section],
  );
  await setSetting("settings.workspace", "settings", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_SETTINGS_SECTION_RESET",
    entityType: "AiSetting",
    entityId: `settings.workspace.${section}`,
    action: "settings.workspace.reset",
    metadata: { section },
    previousState: { [section]: (current as unknown as Record<string, unknown>)[section] },
    newState: { [section]: (next as unknown as Record<string, unknown>)[section] },
  });
  return getSettingsOverview();
}

function validateIntegrationInput(
  input: Record<string, unknown>,
  partial: boolean,
): { name?: string; description?: string; endpoint?: string } {
  const result: { name?: string; description?: string; endpoint?: string } = {};
  if (input.name !== undefined || !partial) {
    if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 80) {
      throw new SupportValidationError("Integration name must be 2-80 characters");
    }
    result.name = input.name.trim();
  }
  if (input.description !== undefined) {
    if (typeof input.description !== "string" || input.description.length > 300) {
      throw new SupportValidationError("Integration description must be at most 300 characters");
    }
    result.description = input.description.trim();
  }
  if (input.endpoint !== undefined) {
    if (typeof input.endpoint !== "string" || input.endpoint.trim().length === 0) {
      result.endpoint = "";
    } else {
      const endpoint = input.endpoint.trim();
      if (endpoint.length > 500) {
        throw new SupportValidationError("Integration endpoint is too long");
      }
      try {
        const url = new URL(endpoint);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          throw new Error("bad protocol");
        }
      } catch {
        throw new SupportValidationError("Integration endpoint must be an http(s) URL");
      }
      result.endpoint = endpoint;
    }
  }
  return result;
}

export async function addIntegration(req: AuthedRequest, input: Record<string, unknown>) {
  const user = requireUser(req);
  const validated = validateIntegrationInput(input, false);
  const current = await getWorkspaceSettings();
  if (
    current.integrations.some(
      (integration) =>
        integration.name.toLowerCase() === validated.name!.toLowerCase(),
    )
  ) {
    throw new SupportValidationError("An integration with this name already exists");
  }
  const record: IntegrationRecord = {
    id: `int_${randomBytes(5).toString("hex")}`,
    name: validated.name!,
    description: validated.description ?? "",
    status: "configured",
    endpoint: validated.endpoint,
    updatedAt: new Date().toISOString(),
  };
  const next = clone(current);
  next.integrations.push(record);
  await setSetting("settings.workspace", "settings", next, user.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_INTEGRATION_ADDED",
    entityType: "AiSetting",
    entityId: record.id,
    action: "settings.integration.add",
    metadata: { name: record.name, endpoint: record.endpoint ?? null },
  });
  return { integration: record, settings: next };
}

export async function updateIntegration(
  req: AuthedRequest,
  id: string,
  input: Record<string, unknown>,
) {
  const current = await getWorkspaceSettings();
  const target = current.integrations.find((integration) => integration.id === id);
  if (!target) throw new SupportNotFoundError("Integration not found");
  const validated = validateIntegrationInput(input, true);
  if (Object.keys(validated).length === 0) {
    throw new SupportValidationError("No integration changes supplied");
  }
  const next = clone(current);
  const editable = next.integrations.find((integration) => integration.id === id)!;
  if (validated.name !== undefined) editable.name = validated.name;
  if (validated.description !== undefined) editable.description = validated.description;
  if (validated.endpoint !== undefined) editable.endpoint = validated.endpoint;
  editable.updatedAt = new Date().toISOString();
  await setSetting("settings.workspace", "settings", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_INTEGRATION_UPDATED",
    entityType: "AiSetting",
    entityId: id,
    action: "settings.integration.update",
    metadata: { fields: Object.keys(validated) },
    previousState: target as unknown as Record<string, unknown>,
    newState: editable as unknown as Record<string, unknown>,
  });
  return { integration: editable, settings: next };
}

export async function deleteIntegration(req: AuthedRequest, id: string) {
  const current = await getWorkspaceSettings();
  const target = current.integrations.find((integration) => integration.id === id);
  if (!target) throw new SupportNotFoundError("Integration not found");
  const next = clone(current);
  next.integrations = next.integrations.filter((integration) => integration.id !== id);
  await setSetting("settings.workspace", "settings", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_INTEGRATION_REMOVED",
    entityType: "AiSetting",
    entityId: id,
    action: "settings.integration.remove",
    metadata: { name: target.name },
  });
  return { ok: true, id, settings: next };
}
