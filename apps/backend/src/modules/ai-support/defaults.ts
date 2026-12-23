// === IMPORTS ===
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { ASSISTANT_SYSTEM_PROMPT } from "../ai/prompts.js";
import { RETRIEVAL_CASES } from "../ai/evals/golden.js";

/**
 * Defaults for the AI Support Center control plane.
 *
 * These are configuration defaults and the built-in evaluation corpus, not
 * sample activity: every metric, conversation, log and run surfaced in the
 * UI is read from real tables. Seeding is idempotent so a fresh database (or
 * the test database) becomes usable on the first request without a manual
 * seed script.
 */

export const DEFAULT_AGENT_CONFIG = {
  enabled: true,
  name: "Yekis Support Agent",
  description:
    "Grounded support assistant for Yekis members and staff. Answers from the reviewed knowledge base and never moves money.",
  status: "ACTIVE",
  instructions: ASSISTANT_SYSTEM_PROMPT,
  behaviorInstructions: "",
  policyConstraints: "",
  tone: "PROFESSIONAL",
  provider: "auto",
  model: "auto",
  temperature: 0.4,
  topP: 0.9,
  maxTokens: 1200,
  timeoutMs: 20_000,
  retrievalTopK: 4,
  confidenceThreshold: 0.55,
  maxSteps: 6,
  retries: 1,
  memoryEnabled: true,
  memoryRetentionDays: 30,
  escalationEnabled: true,
  escalationThreshold: 0.45,
  escalationKeywords: ["chargeback", "legal", "outage", "data loss"] as string[],
  escalationNotify: true,
  approvalRefundLimitMinor: 25_000,
  approvalRequiredRole: "SUPPORT",
  approvalTimeoutMinutes: 30,
  autoEscalateOnTimeout: true,
  locale: "auto",
} satisfies Omit<
  Prisma.AiAgentConfigUncheckedCreateInput,
  "id" | "createdAt" | "updatedAt"
>;

export const DEFAULT_TOOLS = [
  {
    name: "knowledge.search",
    displayName: "Search knowledge",
    category: "Retrieval",
    description: "Search approved knowledge articles and uploaded documents.",
    scope: "kb:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "workspace.get_sso_config",
    displayName: "Read SSO configuration",
    category: "Account",
    description: "Read the workspace SSO / identity provider configuration.",
    scope: "workspace:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "billing.get_invoice",
    displayName: "Read invoice",
    category: "Billing",
    description: "Read an invoice or receipt record for the customer.",
    scope: "billing:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "crm.upsert_ticket",
    displayName: "Create or update ticket",
    category: "Support",
    description: "Create or update a support ticket record.",
    scope: "tickets:write",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "usage.get_totals",
    displayName: "Read usage totals",
    category: "Reporting",
    description: "Read aggregated workspace usage totals.",
    scope: "usage:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "workflow.execute",
    displayName: "Execute workflow",
    category: "Automation",
    description: "Run a published support workflow.",
    scope: "workflow:run",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "billing.issue_refund",
    displayName: "Issue refund",
    category: "Billing",
    description: "Issue a refund against an invoice within the approval policy.",
    scope: "billing:write",
    enabled: true,
    requireApproval: true,
  },
  {
    name: "webhooks.list_deliveries",
    displayName: "List webhook deliveries",
    category: "Integration",
    description: "List recent outbound webhook delivery attempts.",
    scope: "events:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "webhooks.check_endpoint",
    displayName: "Check webhook endpoint",
    category: "Integration",
    description: "Probe an outbound webhook endpoint for reachability.",
    scope: "events:read",
    enabled: true,
    requireApproval: false,
  },
  {
    name: "crm.delete_contact",
    displayName: "Delete contact",
    category: "Support",
    description: "Delete a CRM contact record. Destructive; disabled by default.",
    scope: "crm:write",
    enabled: false,
    requireApproval: true,
  },
];

export const DEFAULT_BEHAVIOR = {
  responseBehavior: {
    suggestActions: true,
    apologizeErrors: true,
    confirmWrites: true,
    collectCsat: true,
    proactiveTicket: false,
  },
  toneStyle: {
    tonePreset: "PROFESSIONAL",
    greeting: "Hi {customer_name}, thanks for reaching out.",
    signOff: "— The Yekis Support Team",
    emojiUsage: "never",
  },
  availability: {
    autoResolve: true,
    afterHours: true,
    proactiveFollowups: false,
  },
  advanced: {
    maxConcurrent: 50,
    responseTimeoutSec: 45,
    localePriority: "auto",
    costCeilingUsd: 1.5,
  },
  guardrails: {
    refuseCrossTenant: true,
    redactPaymentDetails: true,
    requireCitations: true,
    speculativeTroubleshooting: false,
  },
};

export const DEFAULT_MODEL_SETTINGS = {
  fallbackModel: "none",
  rerank: true,
  minRelevanceScore: 0.35,
  knowledgeScope: [
    "Account & Access",
    "Billing & Payments",
    "Contracts & Disputes",
    "Support Operations",
    "Platform & Safety",
  ],
};

export const DEFAULT_TOOL_POLICY = {
  refundAutoApprovalLimitMinor: 25_000,
  approverRole: "SUPPORT",
  approvalTimeoutMinutes: 30,
  autoEscalateOnTimeout: true,
  grants: [] as Array<{ tool: string; limit?: string; approval: string }>,
};

export const DEFAULT_ESCALATION = {
  rules: [
    {
      id: "EX-01",
      name: "Authentication outage",
      condition: "10 or more members cannot authenticate within 15 minutes",
      route: "Enterprise Support",
      sla: "15 min",
      enabled: true,
    },
    {
      id: "EX-02",
      name: "Data loss or corruption report",
      condition: "Customer reports missing or altered records",
      route: "Security Response",
      sla: "10 min",
      enabled: true,
    },
    {
      id: "EX-03",
      name: "Refund above authority",
      condition: "Refund amount exceeds the agent approval limit",
      route: "Billing Specialist",
      sla: "2 h",
      enabled: true,
    },
    {
      id: "EX-04",
      name: "Enterprise auth outage",
      condition: "Authentication issue affecting more than 30 seats",
      route: "Enterprise Support",
      sla: "30 min",
      enabled: true,
    },
    {
      id: "EX-05",
      name: "Repeated failure",
      condition: "3 failed resolution attempts in one conversation",
      route: "Support Lead",
      sla: "1 h",
      enabled: true,
    },
    {
      id: "EX-06",
      name: "Legal or contractual threat",
      condition: "Customer references contract, SLA or legal action",
      route: "Account Management",
      sla: "4 h",
      enabled: false,
    },
  ],
  handoffPayload: {
    summary: true,
    toolLog: true,
    retrievedSources: true,
    sentimentScore: true,
    suggestedAction: false,
    fullHistory: false,
  },
};

export const DEFAULT_KNOWLEDGE_SETTINGS = {
  scopeRules: {
    restrictToBusinessCollections: true,
    excludeStaleCollections: true,
    requireTwoSourceConfirmation: true,
  },
  collectionWeights: {} as Record<string, number>,
  processing: {
    chunkSizeTokens: 1024,
    overlapPercent: 15,
    extractTables: true,
    detectLanguage: true,
    piiRedaction: false,
    autoEmbed: true,
  },
};

export const DEFAULT_MEMORY_SETTINGS = {
  toggles: {
    rememberContext: true,
    rememberResolved: true,
    learnTone: false,
    crossSessionSummary: true,
  },
  retention: {
    sessionDays: 30,
    persistentDays: 180,
    toolLogDays: 90,
    escalationDays: 365,
    evalMonths: 24,
  },
  privacy: {
    exposeContext: true,
    honourErasure: true,
    blockSensitive: true,
    requireReview: false,
  },
  limits: {
    maxMemoriesPerCustomer: 50,
    contextTokenBudget: 2048,
  },
  erasureRequests: [] as Array<{
    id: string;
    customer: string;
    scope: string;
    status: string;
    requestedAt: string;
  }>,
};

export const DEFAULT_TESTING_SETTINGS = {
  gate: {
    coreRegressionPct: 95,
    policyCompliancePct: 98,
    retrievalPct: 85,
    toolSuccessPct: 99,
    noCriticalPolicyFailures: true,
  },
  passThresholdPct: 90,
};

export const DEFAULT_APPROVAL_POLICY = {
  requireRefundApproval: true,
  twoPersonOver2500: true,
  alwaysApproveDomainClaims: true,
  allowSelfApproval: false,
};

export const DEFAULT_AUTH_SETTINGS = {
  primarySso: "none",
  enforcedDomain: "",
  requireSso: false,
  enforceMfa: true,
  allowServiceAccounts: true,
  idleTimeoutMinutes: 60,
  sessionLifetimeHours: 12,
};

export const DEFAULT_WORKSPACE_SETTINGS = {
  general: {
    workspaceName: "Yekis Support",
    workspaceIdentifier: "yekis-support",
    defaultLocale: "en",
    timezone: "Africa/Addis_Ababa",
    companyName: "Yekis",
    supportEmail: "",
    signature: "— The Yekis Support Team",
    supportHours: "",
    toneDescription: "",
    primaryAccent: "#31c07d",
    logoFile: "",
  },
  security: {
    requireMfa: true,
    idleTimeout: true,
    blockUntrustedNetworks: false,
    idleTimeoutMinutes: 60,
    sessionLifetimeHours: 12,
    agentReadCustomerData: true,
    redactPii: true,
    agentWriteCustomerRecords: true,
  },
  integrations: [] as Array<{
    id: string;
    name: string;
    description: string;
    status: string;
    endpoint?: string;
    updatedAt: string;
  }>,
  notifications: {
    channels: [
      { id: "in-app", label: "In-app", description: "Notifications in the Yekis dashboard", enabled: true },
      { id: "email", label: "Email digest", description: "Daily summary in your timezone", enabled: false },
      { id: "slack", label: "Slack", description: "Escalations to a connected channel", enabled: false },
      { id: "webhook", label: "Webhook", description: "POST to an incident endpoint", enabled: false },
    ],
    alertRules: [
      { id: "urgent-escalation", label: "Urgent escalation raised", description: "A case exceeds its SLA or hits an outage policy", enabled: true, badge: "Always" },
      { id: "eval-fail", label: "Evaluation suite fails", description: "Pass rate drops below the configured threshold", enabled: true, badge: "Threshold" },
      { id: "agent-published", label: "Agent published", description: "A new version goes live in production", enabled: true, badge: "" },
      { id: "tool-failure", label: "Tool failure rate spike", description: "More than 5% of tool calls fail in an hour", enabled: true, badge: "Threshold" },
      { id: "daily-summary", label: "Daily performance summary", description: "Containment, CSAT and escalation metrics", enabled: true, badge: "" },
      { id: "kb-freshness", label: "Knowledge freshness warning", description: "A collection has no update in 90 days", enabled: false, badge: "" },
    ],
  },
  monitoring: {
    availabilityProbe: true,
    modelLatency: true,
    retrievalHealth: true,
    toolDependencyChecks: true,
    autoRollback: false,
  },
  retention: [
    { id: "conversations", label: "Conversations", value: "24 months", note: "Full transcripts including AI and human messages" },
    { id: "escalations", label: "Escalation records", value: "36 months", note: "Retained for dispute and legal defence" },
    { id: "audit", label: "Audit logs", value: "7 years", note: "Immutable, exportable evidence of every action" },
    { id: "tool-logs", label: "Tool execution logs", value: "90 days", note: "Input, output and timing for each call" },
    { id: "eval", label: "Evaluation transcripts", value: "24 months", note: "Used as regression baselines" },
    { id: "analytics", label: "Analytics aggregates", value: "Indefinite", note: "Rolled-up counts only, no customer content" },
  ],
};

export const DEFAULT_SETTINGS: Array<{ key: string; category: string; value: unknown }> = [
  { key: "agent.behavior", category: "agent", value: DEFAULT_BEHAVIOR },
  { key: "agent.model", category: "agent", value: DEFAULT_MODEL_SETTINGS },
  { key: "agent.tools.policy", category: "agent", value: DEFAULT_TOOL_POLICY },
  { key: "agent.escalation", category: "agent", value: DEFAULT_ESCALATION },
  { key: "knowledge.settings", category: "knowledge", value: DEFAULT_KNOWLEDGE_SETTINGS },
  { key: "memory.settings", category: "memory", value: DEFAULT_MEMORY_SETTINGS },
  { key: "testing.settings", category: "testing", value: DEFAULT_TESTING_SETTINGS },
  { key: "security.approvalPolicy", category: "security", value: DEFAULT_APPROVAL_POLICY },
  { key: "security.auth", category: "security", value: DEFAULT_AUTH_SETTINGS },
  { key: "security.serviceAccounts", category: "security", value: [] },
  { key: "settings.workspace", category: "settings", value: DEFAULT_WORKSPACE_SETTINGS },
];

export const BUILT_IN_SUITE = "Golden Retrieval";

export async function ensureAiSupportDefaults(): Promise<void> {
  await prisma.aiAgentConfig.upsert({
    where: { id: "default" },
    create: { id: "default", ...DEFAULT_AGENT_CONFIG },
    update: {},
  });

  const versions = await prisma.aiAgentConfigVersion.count();
  if (versions === 0) {
    const config = await prisma.aiAgentConfig.findUnique({ where: { id: "default" } });
    if (config) {
      try {
        await prisma.aiAgentConfigVersion.create({
          data: {
            version: config.version,
            config: serializeConfigSnapshot(config) as Prisma.InputJsonValue,
            changeNote: "Initial configuration",
          },
        });
      } catch (err) {
        // A concurrent first request may have created the initial snapshot.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
          throw err;
        }
      }
    }
  }

  await prisma.aiSetting.createMany({
    data: DEFAULT_SETTINGS.map((setting) => ({
      key: setting.key,
      category: setting.category,
      value: setting.value as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });

  const toolCount = await prisma.aiToolSetting.count();
  if (toolCount === 0) {
    await prisma.aiToolSetting.createMany({
      data: DEFAULT_TOOLS,
      skipDuplicates: true,
    });
  }

  const builtInCount = await prisma.aiEvalScenario.count({ where: { isBuiltIn: true } });
  if (builtInCount === 0) {
    await prisma.aiEvalScenario.createMany({
      data: RETRIEVAL_CASES.map((testCase) => ({
        name: testCase.id,
        suite: BUILT_IN_SUITE,
        kind: "answer",
        question: testCase.query,
        expectedOutcome: `Answer grounded in: ${testCase.expectIds.join(", ")}`,
        expectedKeywords: [],
        expectedArticleIds: testCase.expectIds,
        severity: "normal",
        isEnabled: true,
        isBuiltIn: true,
      })),
      skipDuplicates: true,
    });
  }
}

export function serializeConfigSnapshot(config: {
  enabled: boolean;
  name: string;
  description: string | null;
  status: string;
  instructions: string;
  behaviorInstructions: string;
  policyConstraints: string;
  tone: string;
  provider: string;
  model: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  timeoutMs: number;
  retrievalTopK: number;
  confidenceThreshold: number;
  maxSteps: number;
  retries: number;
  memoryEnabled: boolean;
  memoryRetentionDays: number;
  escalationEnabled: boolean;
  escalationThreshold: number;
  escalationKeywords: string[];
  escalationNotify: boolean;
  approvalRefundLimitMinor: number;
  approvalRequiredRole: string;
  approvalTimeoutMinutes: number;
  autoEscalateOnTimeout: boolean;
  locale: string;
  version: number;
}): Record<string, unknown> {
  return {
    enabled: config.enabled,
    name: config.name,
    description: config.description,
    status: config.status,
    instructions: config.instructions,
    behaviorInstructions: config.behaviorInstructions,
    policyConstraints: config.policyConstraints,
    tone: config.tone,
    provider: config.provider,
    model: config.model,
    temperature: config.temperature,
    topP: config.topP,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    retrievalTopK: config.retrievalTopK,
    confidenceThreshold: config.confidenceThreshold,
    maxSteps: config.maxSteps,
    retries: config.retries,
    memoryEnabled: config.memoryEnabled,
    memoryRetentionDays: config.memoryRetentionDays,
    escalationEnabled: config.escalationEnabled,
    escalationThreshold: config.escalationThreshold,
    escalationKeywords: config.escalationKeywords,
    escalationNotify: config.escalationNotify,
    approvalRefundLimitMinor: config.approvalRefundLimitMinor,
    approvalRequiredRole: config.approvalRequiredRole,
    approvalTimeoutMinutes: config.approvalTimeoutMinutes,
    autoEscalateOnTimeout: config.autoEscalateOnTimeout,
    locale: config.locale,
    version: config.version,
  };
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.aiSetting.findUnique({ where: { key } });
  if (!row) return fallback;
  return row.value as unknown as T;
}

export async function setSetting(
  key: string,
  category: string,
  value: unknown,
  updatedById?: string,
): Promise<void> {
  await prisma.aiSetting.upsert({
    where: { key },
    create: {
      key,
      category,
      value: value as Prisma.InputJsonValue,
      updatedById: updatedById ?? null,
    },
    update: {
      value: value as Prisma.InputJsonValue,
      updatedById: updatedById ?? null,
    },
  });
}
