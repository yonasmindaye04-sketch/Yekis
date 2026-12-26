// === IMPORTS ===
import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { requirePermission } from "../admin/permissions.js";
import { logger } from "../../lib/logger.js";
import { ensureAiSupportDefaults } from "./defaults.js";
import {
  SupportForbiddenError,
  SupportNotFoundError,
  SupportValidationError,
} from "./shared.js";
import {
  ConversationAccessError,
  ConversationNotFoundError,
  InvalidMessageError,
} from "../chat/chat.service.js";
import {
  assignConversation,
  addHandoffNote,
  claimNextEscalation,
  getConversationDetail,
  getHandoffItem,
  getShellData,
  listConversations,
  listHandoff,
  resolveEscalation,
  sendStaffReply,
  updateConversationMeta,
  updateConversationStatus,
} from "./conversations.js";
import {
  exportAnalyticsCsv,
  getAnalytics,
  getOverview,
} from "./analytics.js";
import {
  exportQuestionInsightsCsv,
  getQuestionInsights,
} from "./insights.js";
import {
  buildDraftPreview,
  listKnowledgeDrafts,
  publishKnowledgeDraft,
  saveKnowledgeDraft,
} from "./knowledgeDraft.js";
import {
  deleteKnowledgeDocument,
  getAgentConfigVersions,
  getAgentConfigView,
  getAgentTools,
  getKnowledgeDocument,
  getKnowledgeSettings,
  knowledgeDiagnostics,
  listKnowledge,
  reindexAllKnowledge,
  reindexKnowledgeDocument,
  restoreAgentConfigVersion,
  retrievalTest,
  setCollectionScope,
  updateAgentConfig,
  updateKnowledgeSettings,
  uploadKnowledgeDocument,
} from "./agent.js";
import {
  archiveWorkflow,
  createWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
  getWorkflow,
  getWorkflowRun,
  getWorkflowTools,
  listWorkflowRuns,
  listWorkflows,
  publishWorkflow,
  runWorkflow,
  updateWorkflow,
} from "./workflows.js";
import {
  createMemoryRecord,
  deleteMemoryRecord,
  deleteMemorySession,
  exportMemoryCsv,
  getMemoryOverview,
  requestMemoryErasure,
  updateMemoryRecord,
  updateMemorySettings,
} from "./memory.js";
import {
  compareModels,
  compareVersions,
  createScenario,
  deleteScenario,
  getEvalRun,
  getTestingOverview,
  getTestingSettings,
  listEvalRuns,
  runScenario,
  runSuites,
  updateScenario,
  updateTestingSettings,
} from "./testing.js";
import {
  createApproval,
  createServiceAccount,
  decideApproval,
  exportSecurityCsv,
  getApprovalPolicy,
  getAuthSettings,
  getSecurityEvents,
  getSecurityOverview,
  grantStaffRole,
  listServiceAccounts,
  revokeServiceAccount,
  updateApprovalPolicy,
  updateAuthSettings,
} from "./security.js";
import { exportLogsCsv, getLogs } from "./logs.js";
import {
  addIntegration,
  deleteIntegration,
  getMonitoringOverview,
  getSettingsOverview,
  resetWorkspaceSection,
  updateIntegration,
  updateWorkspaceSettings,
} from "./settings.js";

/**
 * AI Support Center control plane.
 *
 * Every response in this router is read from persisted tables. There is no
 * mock/sample fallback on the server: an empty workspace returns empty arrays
 * and null rates so the console can show honest loading/empty/error states.
 *
 * Guard ladder:
 *  - every route requires an authenticated staff session with `support.handle`
 *  - every control-plane write additionally requires `settings.manage`
 */
export const aiSupportRouter = Router();

aiSupportRouter.use(requireAuth);

aiSupportRouter.use((req: AuthedRequest, res: Response, next: NextFunction) => {
  // Defaults are idempotent and only seed configuration + the built-in
  // evaluation corpus; they never fabricate activity.
  ensureAiSupportDefaults()
    .then(() => next())
    .catch(next);
});

aiSupportRouter.use(requirePermission("support.handle"));

const requireManage = requirePermission("settings.manage");

function parseBody<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.join(".") || "body";
    throw new SupportValidationError(
      issue ? `${path}: ${issue.message}` : "Invalid request body",
    );
  }
  return parsed.data;
}

function param(req: AuthedRequest, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] ?? "" : String(value ?? "");
}

function queryString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function queryNumber(value: unknown): number | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

// === VALIDATION SCHEMAS ===

const ReplyInput = z.object({
  body: z.string().trim().min(1).max(5000),
  internal: z.boolean().optional(),
});

const StatusInput = z.object({
  status: z.enum(["open", "pending", "escalated", "resolved"]),
  reason: z.string().trim().max(400).optional(),
});

const AssignInput = z.object({
  staffId: z.string().trim().min(1).max(80).nullable(),
});

const MetaInput = z.object({
  priority: z.enum(["urgent", "high", "normal", "low"]).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  topic: z.string().trim().max(160).nullable().optional(),
  channel: z.enum(["chat", "email", "phone", "api"]).optional(),
  aiEnabled: z.boolean().optional(),
  summary: z.string().trim().max(2000).nullable().optional(),
});

const AgentConfigInput = z
  .object({
    enabled: z.boolean().optional(),
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    instructions: z.string().optional(),
    behaviorInstructions: z.string().optional(),
    policyConstraints: z.string().optional(),
    tone: z.string().optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    temperature: z.number().optional(),
    topP: z.number().optional(),
    maxTokens: z.number().optional(),
    timeoutMs: z.number().optional(),
    retrievalTopK: z.number().optional(),
    confidenceThreshold: z.number().optional(),
    maxSteps: z.number().optional(),
    retries: z.number().optional(),
    memoryEnabled: z.boolean().optional(),
    memoryRetentionDays: z.number().optional(),
    escalationEnabled: z.boolean().optional(),
    escalationThreshold: z.number().optional(),
    escalationKeywords: z.array(z.string()).optional(),
    escalationNotify: z.boolean().optional(),
    approvalRefundLimitMinor: z.number().optional(),
    approvalRequiredRole: z.string().optional(),
    approvalTimeoutMinutes: z.number().optional(),
    autoEscalateOnTimeout: z.boolean().optional(),
    locale: z.string().optional(),
    changeNote: z.string().optional(),
    behavior: z.record(z.string(), z.unknown()).optional(),
    modelSettings: z.record(z.string(), z.unknown()).optional(),
    toolPolicy: z.record(z.string(), z.unknown()).optional(),
    escalation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const KnowledgeUploadInput = z.object({
  title: z.string().trim().min(2).max(200),
  content: z.string().min(10).max(600_000),
  collection: z.string().trim().max(120).optional(),
  fileName: z.string().trim().max(200).optional(),
  mimeType: z.string().trim().max(100).optional(),
  sourceType: z.string().trim().max(40).optional(),
});

const KnowledgeDraftInput = z.object({
  questionKeys: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  question: z.string().trim().min(3).max(600).optional(),
  title: z.string().trim().max(200).optional(),
  content: z.string().max(600_000).optional(),
  collection: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(2000).optional(),
  publish: z.boolean().optional(),
});

const ScopeInput = z.object({ inScope: z.boolean() });

const WorkflowNodeSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.string().min(1).max(40),
  title: z.string().min(1).max(160),
  subtitle: z.string().max(240).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

const WorkflowDefinitionSchema = z.object({
  nodes: z.array(WorkflowNodeSchema).max(100),
  edges: z
    .array(z.object({ from: z.string().min(1).max(80), to: z.string().min(1).max(80) }))
    .max(250),
});

const WorkflowCreateInput = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000).optional(),
  category: z.string().trim().max(60).optional(),
  trigger: z.string().trim().max(200).optional(),
  definition: WorkflowDefinitionSchema.optional(),
});

const WorkflowUpdateInput = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().trim().max(60).optional(),
  trigger: z.string().trim().min(2).max(200).optional(),
  definition: WorkflowDefinitionSchema.optional(),
});

const WorkflowRunInput = z.object({
  conversationId: z.string().trim().min(1).max(80).optional(),
  dryRun: z.boolean().optional(),
});

const MemoryRecordCreateInput = z.object({
  userId: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().trim().min(1).max(80).optional(),
  key: z.string().trim().min(2).max(100),
  content: z.string().trim().min(1).max(4000),
  scope: z.string().trim().max(40).optional(),
  expiresAt: z.string().datetime().optional(),
});

const MemoryRecordPatchInput = z.object({
  key: z.string().trim().min(2).max(100).optional(),
  content: z.string().trim().min(1).max(4000).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  isActive: z.boolean().optional(),
});

const ErasureInput = z.object({
  userId: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().trim().min(1).max(80).optional(),
  scope: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(300).optional(),
});

const ScenarioCreateInput = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  suite: z.string().trim().min(2).max(80),
  kind: z.string().trim().min(2).max(40).optional(),
  question: z.string().trim().min(5).max(3000),
  expectedOutcome: z.string().trim().max(2000).optional(),
  expectedKeywords: z.array(z.string().max(100)).max(25).optional(),
  expectedArticleIds: z.array(z.string().max(100)).max(25).optional(),
  severity: z.string().trim().max(20).optional(),
  isEnabled: z.boolean().optional(),
});

const ScenarioPatchInput = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  suite: z.string().trim().min(2).max(80).optional(),
  kind: z.string().trim().min(2).max(40).optional(),
  question: z.string().trim().min(5).max(3000).optional(),
  expectedOutcome: z.string().trim().max(2000).nullable().optional(),
  expectedKeywords: z.array(z.string().max(100)).max(25).optional(),
  expectedArticleIds: z.array(z.string().max(100)).max(25).optional(),
  severity: z.string().trim().max(20).optional(),
  isEnabled: z.boolean().optional(),
});

const RunSuitesInput = z.object({
  suite: z.string().trim().min(1).max(80).optional(),
  scenarioIds: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
});

const ServiceAccountInput = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160).optional(),
  description: z.string().trim().max(300).optional(),
  scopes: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
});

const ApprovalCreateInput = z.object({
  action: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(5).max(2000),
  amountMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  conversationId: z.string().trim().min(1).max(80).optional(),
  workflowRunId: z.string().trim().min(1).max(80).optional(),
  expiresInMinutes: z.number().int().min(1).max(10_080).optional(),
});

const ApprovalDecisionInput = z.object({
  decision: z.enum(["APPROVED", "DENIED", "approved", "denied"]),
  note: z.string().trim().max(500).optional(),
});

const InviteInput = z.object({
  email: z.string().trim().email().max(160),
  staffRole: z.string().trim().min(2).max(40),
  fullName: z.string().trim().max(120).optional(),
});

// === SHELL / OVERVIEW / ANALYTICS ===

aiSupportRouter.get("/shell", async (req: AuthedRequest, res) => {
  res.json(await getShellData(req));
});

aiSupportRouter.get("/overview", async (req: AuthedRequest, res) => {
  res.json(await getOverview({ req, range: req.query.range }));
});

aiSupportRouter.get("/analytics", async (req: AuthedRequest, res) => {
  res.json(await getAnalytics({ req, period: req.query.period }));
});

aiSupportRouter.get("/analytics/export", async (req: AuthedRequest, res) => {
  res.json(await exportAnalyticsCsv(String(req.query.period ?? "30d")));
});

// === QUESTION INSIGHTS ===

aiSupportRouter.get("/insights", async (req: AuthedRequest, res) => {
  res.json(
    await getQuestionInsights({
      range: queryString(req.query.range),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/insights/export", async (req: AuthedRequest, res) => {
  res.json(
    await exportQuestionInsightsCsv(String(req.query.range ?? "30d")),
  );
});

// === CONVERSATIONS ===

aiSupportRouter.get("/conversations/meta", async (_req: AuthedRequest, res) => {
  const { listSupportTeam } = await import("./shared.js");
  res.json({
    assignees: await listSupportTeam(),
    statuses: ["open", "pending", "escalated", "resolved"],
    priorities: ["urgent", "high", "normal", "low"],
    channels: ["chat", "email", "phone", "api"],
  });
});

aiSupportRouter.get("/conversations", async (req: AuthedRequest, res) => {
  res.json(
    await listConversations({
      req,
      status: queryString(req.query.status),
      q: queryString(req.query.q),
      assignment: queryString(req.query.assignment),
      sort: queryString(req.query.sort),
      page: queryNumber(req.query.page),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/conversations/:id", async (req: AuthedRequest, res) => {
  res.json(
    await getConversationDetail({ req, conversationId: param(req, "id") }),
  );
});

aiSupportRouter.post("/conversations/:id/messages", async (req: AuthedRequest, res) => {
  const input = parseBody(ReplyInput, req.body);
  res.status(201).json(
    await sendStaffReply({
      req,
      conversationId: param(req, "id"),
      body: input.body,
      internal: input.internal,
    }),
  );
});

aiSupportRouter.patch("/conversations/:id/status", async (req: AuthedRequest, res) => {
  const input = parseBody(StatusInput, req.body);
  res.json(
    await updateConversationStatus({
      req,
      conversationId: param(req, "id"),
      status: input.status,
      reason: input.reason,
    }),
  );
});

aiSupportRouter.patch("/conversations/:id/assign", async (req: AuthedRequest, res) => {
  const input = parseBody(AssignInput, req.body);
  res.json(
    await assignConversation({
      req,
      conversationId: param(req, "id"),
      staffId: input.staffId,
    }),
  );
});

aiSupportRouter.patch("/conversations/:id/meta", async (req: AuthedRequest, res) => {
  const input = parseBody(MetaInput, req.body);
  res.json(
    await updateConversationMeta({
      req,
      conversationId: param(req, "id"),
      patch: input,
    }),
  );
});

// === HANDOFF ===

aiSupportRouter.get("/handoff", async (req: AuthedRequest, res) => {
  const { listSupportTeam } = await import("./shared.js");
  const [data, team] = await Promise.all([
    listHandoff({
      req,
      tab: queryString(req.query.tab),
      q: queryString(req.query.q),
    }),
    listSupportTeam(),
  ]);
  res.json({ ...data, team });
});

aiSupportRouter.post("/handoff/claim-next", async (req: AuthedRequest, res) => {
  res.json(await claimNextEscalation(req));
});

aiSupportRouter.get("/handoff/:id", async (req: AuthedRequest, res) => {
  res.json({ item: await getHandoffItem(param(req, "id")) });
});

aiSupportRouter.post("/handoff/:id/assign", async (req: AuthedRequest, res) => {
  const input = parseBody(AssignInput, req.body);
  if (!input.staffId) throw new SupportValidationError("staffId is required");
  const conversationId = param(req, "id");
  await assignConversation({ req, conversationId, staffId: input.staffId });
  res.json({ item: await getHandoffItem(conversationId) });
});

aiSupportRouter.post("/handoff/:id/resolve", async (req: AuthedRequest, res) => {
  const input = parseBody(z.object({ note: z.string().trim().max(2000).optional() }), req.body);
  const conversationId = param(req, "id");
  await resolveEscalation({ req, conversationId, note: input.note });
  res.json({ item: await getHandoffItem(conversationId) });
});

aiSupportRouter.post("/handoff/:id/notes", async (req: AuthedRequest, res) => {
  const input = parseBody(z.object({ note: z.string().trim().min(1).max(4000) }), req.body);
  const conversationId = param(req, "id");
  const message = await addHandoffNote({ req, conversationId, note: input.note });
  res.status(201).json({ message, item: await getHandoffItem(conversationId) });
});

// === AGENT CONFIG ===

aiSupportRouter.get("/agent-config", async (_req: AuthedRequest, res) => {
  res.json(await getAgentConfigView());
});

aiSupportRouter.put("/agent-config", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(AgentConfigInput, req.body);
  res.json(await updateAgentConfig(req, input));
});

aiSupportRouter.get("/agent-config/versions", async (_req: AuthedRequest, res) => {
  res.json(await getAgentConfigVersions());
});

aiSupportRouter.post(
  "/agent-config/versions/:id/restore",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await restoreAgentConfigVersion(req, param(req, "id")));
  },
);

// === TOOLS ===

aiSupportRouter.get("/agent-tools", async (_req: AuthedRequest, res) => {
  res.json(await getAgentTools());
});

// === KNOWLEDGE ===

aiSupportRouter.get("/knowledge", async (req: AuthedRequest, res) => {
  res.json(
    await listKnowledge({
      q: queryString(req.query.q),
      collection: queryString(req.query.collection),
    }),
  );
});

aiSupportRouter.get("/knowledge/diagnostics", async (_req: AuthedRequest, res) => {
  res.json(await knowledgeDiagnostics());
});

aiSupportRouter.get("/knowledge/settings", async (_req: AuthedRequest, res) => {
  res.json(await getKnowledgeSettings());
});

aiSupportRouter.put(
  "/knowledge/settings",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(z.record(z.string(), z.unknown()), req.body);
    res.json(await updateKnowledgeSettings(req, input));
  },
);

aiSupportRouter.post(
  "/knowledge/upload",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(KnowledgeUploadInput, req.body);
    res.status(201).json(await uploadKnowledgeDocument(req, input));
  },
);

// Question Insights → knowledge draft: build, review queue and publish.
// A draft is `status: DRAFT` and is not retrievable until a staff member
// publishes it, so nothing here reaches a member without a human decision.
aiSupportRouter.post("/knowledge/draft/preview", async (req: AuthedRequest, res) => {
  const input = parseBody(KnowledgeDraftInput, req.body);
  res.json(await buildDraftPreview(input));
});

aiSupportRouter.post("/knowledge/draft", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(KnowledgeDraftInput, req.body);
  res.status(201).json(await saveKnowledgeDraft(req, input));
});

aiSupportRouter.get("/knowledge/drafts", async (_req: AuthedRequest, res) => {
  res.json(await listKnowledgeDrafts());
});

aiSupportRouter.post(
  "/knowledge/drafts/:id/publish",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await publishKnowledgeDraft(req, param(req, "id")));
  },
);

aiSupportRouter.post("/knowledge/reindex", requireManage, async (req: AuthedRequest, res) => {
  res.json(await reindexAllKnowledge(req));
});

aiSupportRouter.post(
  "/knowledge/reindex/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await reindexKnowledgeDocument(req, param(req, "id")));
  },
);

aiSupportRouter.post("/knowledge/retrieval-test", async (req: AuthedRequest, res) => {
  const input = parseBody(
    z.object({
      query: z.string().trim().min(2).max(600),
      topK: z.number().int().min(1).max(20).optional(),
    }),
    req.body,
  );
  res.json(await retrievalTest({ req, query: input.query, topK: input.topK }));
});

aiSupportRouter.get("/knowledge/docs/:id", async (req: AuthedRequest, res) => {
  res.json(await getKnowledgeDocument(param(req, "id")));
});

aiSupportRouter.delete(
  "/knowledge/docs/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await deleteKnowledgeDocument(req, param(req, "id")));
  },
);

aiSupportRouter.patch(
  "/knowledge/collections/:name/scope",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(ScopeInput, req.body);
    res.json(await setCollectionScope(req, param(req, "name"), input.inScope));
  },
);

// === WORKFLOWS ===

aiSupportRouter.get("/workflows", async (req: AuthedRequest, res) => {
  res.json(
    await listWorkflows({
      status: queryString(req.query.status),
      q: queryString(req.query.q),
      category: queryString(req.query.category),
    }),
  );
});

aiSupportRouter.post("/workflows", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(WorkflowCreateInput, req.body);
  res.status(201).json(await createWorkflow(req, input));
});

aiSupportRouter.get("/workflows/tools", async (_req: AuthedRequest, res) => {
  res.json(await getWorkflowTools());
});

aiSupportRouter.get("/workflows/runs", async (req: AuthedRequest, res) => {
  res.json(
    await listWorkflowRuns({
      workflowId: queryString(req.query.workflowId),
      status: queryString(req.query.status),
      q: queryString(req.query.q),
      page: queryNumber(req.query.page),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/workflows/runs/:id", async (req: AuthedRequest, res) => {
  res.json(await getWorkflowRun(param(req, "id")));
});

aiSupportRouter.get("/workflows/:id", async (req: AuthedRequest, res) => {
  res.json(await getWorkflow(param(req, "id")));
});

aiSupportRouter.put("/workflows/:id", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(WorkflowUpdateInput, req.body);
  res.json(await updateWorkflow(req, param(req, "id"), input));
});

aiSupportRouter.delete("/workflows/:id", requireManage, async (req: AuthedRequest, res) => {
  res.json(await deleteWorkflow(req, param(req, "id")));
});

aiSupportRouter.post(
  "/workflows/:id/publish",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await publishWorkflow(req, param(req, "id")));
  },
);

aiSupportRouter.post(
  "/workflows/:id/archive",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await archiveWorkflow(req, param(req, "id")));
  },
);

aiSupportRouter.post(
  "/workflows/:id/duplicate",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await duplicateWorkflow(req, param(req, "id")));
  },
);

aiSupportRouter.post("/workflows/:id/run", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(WorkflowRunInput, req.body);
  res.status(201).json(await runWorkflow(req, param(req, "id"), input));
});

// === MEMORY ===

aiSupportRouter.get("/memory", async (req: AuthedRequest, res) => {
  res.json(
    await getMemoryOverview({
      q: queryString(req.query.q),
      type: queryString(req.query.type),
    }),
  );
});

aiSupportRouter.get("/memory/export", async (_req: AuthedRequest, res) => {
  res.json(await exportMemoryCsv());
});

aiSupportRouter.put("/memory/settings", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(z.record(z.string(), z.unknown()), req.body);
  res.json(await updateMemorySettings(req, input));
});

aiSupportRouter.post("/memory/erasure", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(ErasureInput, req.body);
  res.json(await requestMemoryErasure(req, input));
});

aiSupportRouter.delete(
  "/memory/sessions/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await deleteMemorySession(req, param(req, "id")));
  },
);

aiSupportRouter.post("/memory/records", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(MemoryRecordCreateInput, req.body);
  res.status(201).json(await createMemoryRecord(req, input));
});

aiSupportRouter.patch(
  "/memory/records/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(MemoryRecordPatchInput, req.body);
    res.json(await updateMemoryRecord(req, param(req, "id"), input));
  },
);

aiSupportRouter.delete(
  "/memory/records/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await deleteMemoryRecord(req, param(req, "id")));
  },
);

// === TESTING ===

aiSupportRouter.get("/testing", async (req: AuthedRequest, res) => {
  res.json(
    await getTestingOverview({
      suite: queryString(req.query.suite),
      result: queryString(req.query.result),
      q: queryString(req.query.q),
    }),
  );
});

aiSupportRouter.get("/testing/settings", async (_req: AuthedRequest, res) => {
  res.json({ settings: await getTestingSettings() });
});

aiSupportRouter.put("/testing/settings", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(z.record(z.string(), z.unknown()), req.body);
  res.json(await updateTestingSettings(req, input));
});

aiSupportRouter.get("/testing/models", async (_req: AuthedRequest, res) => {
  res.json(await compareModels());
});

aiSupportRouter.get("/testing/versions", async (_req: AuthedRequest, res) => {
  res.json(await compareVersions());
});

aiSupportRouter.get("/testing/runs", async (req: AuthedRequest, res) => {
  res.json(
    await listEvalRuns({
      suite: queryString(req.query.suite),
      scenarioId: queryString(req.query.scenarioId),
      page: queryNumber(req.query.page),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/testing/runs/:id", async (req: AuthedRequest, res) => {
  res.json(await getEvalRun(param(req, "id")));
});

aiSupportRouter.post("/testing/suites/run", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(RunSuitesInput, req.body);
  res.status(201).json(await runSuites(req, input));
});

aiSupportRouter.post("/testing/scenarios", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(ScenarioCreateInput, req.body);
  res.status(201).json(await createScenario(req, input));
});

aiSupportRouter.patch(
  "/testing/scenarios/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(ScenarioPatchInput, req.body);
    res.json(await updateScenario(req, param(req, "id"), input));
  },
);

aiSupportRouter.delete(
  "/testing/scenarios/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await deleteScenario(req, param(req, "id")));
  },
);

aiSupportRouter.post(
  "/testing/scenarios/:id/run",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.status(201).json(await runScenario(req, param(req, "id")));
  },
);

// === SECURITY ===

aiSupportRouter.get("/security", async (req: AuthedRequest, res) => {
  res.json(
    await getSecurityOverview({
      range: queryString(req.query.range),
      severity: queryString(req.query.severity),
      q: queryString(req.query.q),
    }),
  );
});

aiSupportRouter.get("/security/approval-policy", async (_req: AuthedRequest, res) => {
  res.json({ approvalPolicy: await getApprovalPolicy() });
});

aiSupportRouter.put(
  "/security/approval-policy",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(z.record(z.string(), z.unknown()), req.body);
    res.json(await updateApprovalPolicy(req, input));
  },
);

aiSupportRouter.get("/security/auth", async (_req: AuthedRequest, res) => {
  res.json({ auth: await getAuthSettings() });
});

aiSupportRouter.put("/security/auth", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(z.record(z.string(), z.unknown()), req.body);
  res.json(await updateAuthSettings(req, input));
});

aiSupportRouter.get("/security/service-accounts", async (_req: AuthedRequest, res) => {
  res.json(await listServiceAccounts());
});

aiSupportRouter.post(
  "/security/service-accounts",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(ServiceAccountInput, req.body);
    res.status(201).json(await createServiceAccount(req, input));
  },
);

aiSupportRouter.post(
  "/security/service-accounts/:id/revoke",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await revokeServiceAccount(req, param(req, "id")));
  },
);

aiSupportRouter.post("/security/approvals", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(ApprovalCreateInput, req.body);
  res.status(201).json(await createApproval(req, input));
});

aiSupportRouter.post(
  "/security/approvals/:id/decide",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(ApprovalDecisionInput, req.body);
    res.json(await decideApproval(req, param(req, "id"), input));
  },
);

aiSupportRouter.get("/security/events", async (req: AuthedRequest, res) => {
  res.json(
    await getSecurityEvents({
      range: queryString(req.query.range),
      severity: queryString(req.query.severity),
      q: queryString(req.query.q),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/security/export", async (req: AuthedRequest, res) => {
  res.json(await exportSecurityCsv(String(req.query.range ?? "30d")));
});

aiSupportRouter.post("/security/invite", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(InviteInput, req.body);
  res.status(201).json(await grantStaffRole(req, input));
});

// === LOGS ===

aiSupportRouter.get("/logs", async (req: AuthedRequest, res) => {
  res.json(
    await getLogs({
      q: queryString(req.query.q),
      category: queryString(req.query.category),
      result: queryString(req.query.result),
      actor: queryString(req.query.actor),
      range: queryString(req.query.range),
      page: queryNumber(req.query.page),
      limit: queryNumber(req.query.limit),
    }),
  );
});

aiSupportRouter.get("/logs/export", async (req: AuthedRequest, res) => {
  res.json(
    await exportLogsCsv({
      q: queryString(req.query.q),
      category: queryString(req.query.category),
      result: queryString(req.query.result),
      actor: queryString(req.query.actor),
      range: queryString(req.query.range),
    }),
  );
});

// === SETTINGS ===

aiSupportRouter.get("/settings", async (_req: AuthedRequest, res) => {
  res.json(await getSettingsOverview());
});

aiSupportRouter.put("/settings", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(z.record(z.string(), z.unknown()), req.body);
  res.json(await updateWorkspaceSettings(req, input));
});

aiSupportRouter.post("/settings/reset", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(z.object({ section: z.string().trim().min(1).max(40) }), req.body);
  res.json(await resetWorkspaceSection(req, input.section));
});

aiSupportRouter.get("/settings/monitoring", async (_req: AuthedRequest, res) => {
  res.json(await getMonitoringOverview());
});

aiSupportRouter.post("/settings/integrations", requireManage, async (req: AuthedRequest, res) => {
  const input = parseBody(
    z.object({
      name: z.string().trim().min(2).max(80),
      description: z.string().max(300).optional(),
      endpoint: z.string().trim().max(500).optional(),
    }),
    req.body,
  );
  res.status(201).json(await addIntegration(req, input));
});

aiSupportRouter.patch(
  "/settings/integrations/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    const input = parseBody(
      z.object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().max(300).optional(),
        endpoint: z.string().trim().max(500).optional(),
      }),
      req.body,
    );
    res.json(await updateIntegration(req, param(req, "id"), input));
  },
);

aiSupportRouter.delete(
  "/settings/integrations/:id",
  requireManage,
  async (req: AuthedRequest, res) => {
    res.json(await deleteIntegration(req, param(req, "id")));
  },
);

// === ERROR TRANSLATION ===

aiSupportRouter.use(
  (err: Error, _req: AuthedRequest, res: Response, next: NextFunction) => {
    if (err instanceof SupportValidationError || err instanceof InvalidMessageError) {
      return res.status(400).json({ error: "VALIDATION_ERROR", message: err.message });
    }
    if (err instanceof SupportNotFoundError || err instanceof ConversationNotFoundError) {
      return res.status(404).json({ error: "NOT_FOUND", message: err.message });
    }
    if (err instanceof SupportForbiddenError || err instanceof ConversationAccessError) {
      return res.status(403).json({ error: "FORBIDDEN", message: err.message });
    }
    logger.error({ err }, "AI Support control plane request failed");
    return next(err);
  },
);
