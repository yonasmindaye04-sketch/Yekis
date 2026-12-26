import { api } from "../../../api/client";

// === SHARED ENVELOPES ===

function qs(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface PageMeta {
  total: number;
  page: number;
  limit: number;
}

// === SHELL / OVERVIEW / ANALYTICS ===

export interface AgentIdentity {
  enabled: boolean;
  name: string;
  version: number;
  versionLabel: string;
  label: string;
  status: string;
  tone: string;
  provider: string;
  model: string | null;
  aiConfigured: boolean;
  updatedAt: string;
}

export interface ShellNotification {
  id: string;
  tone: "danger" | "warning" | "success" | "info";
  kind: "escalation" | "approval" | "eval" | "config" | "knowledge" | "tool";
  title: string;
  body: string;
  time: string;
  unread: boolean;
  route: string;
}

export interface ShellData {
  agent: AgentIdentity;
  counts: {
    openConversations: number;
    pendingEscalations: number;
    pendingApprovals: number;
    logsToday: number;
    knowledgeDocuments: number;
    workflows: number;
  };
  notifications: ShellNotification[];
  generatedAt: string;
}

export interface MetricTrendRow {
  d: string;
  key?: string;
  ai?: number;
  human?: number;
  response?: number | null;
  csat?: number | null;
  count?: number;
}

export interface OverviewData {
  rangeKey: string;
  range?: string;
  periodKey: string;
  days: number;
  from: string;
  to: string;
  generatedAt: string;
  agent: AgentIdentity;
  summary: {
    totalConversations: number;
    totalConversationsDelta: number | null;
    aiResolved: number;
    aiResolvedShare: number | null;
    aiResolvedDelta: number | null;
    humanResolved: number;
    openConversations: number;
    escalations: number;
    escalationShare: number | null;
    escalationsDelta: number | null;
    avgResponseMinutes: number | null;
    avgResponseDelta: number | null;
    csat: number | null;
    csatDelta: number | null;
    feedbackCount: number;
    containmentRate: number | null;
    messagesPerConversation: number | null;
    avgHandleTimeMinutes: number | null;
    retrievalSuccessPct: number | null;
    toolSuccessPct: number | null;
    peakConcurrency: number;
    activeEscalations: number;
    previous: {
      totalConversations: number;
      aiResolved: number;
      humanResolved: number;
      openConversations: number;
      escalations: number;
      avgResponseMinutes: number | null;
      csat: number | null;
      feedbackCount: number;
    };
  };
  metricTrend: {
    volume: MetricTrendRow[];
    response: MetricTrendRow[];
    csat: MetricTrendRow[];
  };
  resolutionSplit: Array<{ name: string; value: number; tone: string }>;
  resolutionByTopic: Array<{ name: string; ai: number; human: number; total: number }>;
  channelMix: Array<{ name: string; value: number; tone: string }>;
  agentPerformance: Array<Record<string, unknown>>;
  kbHealth: Array<Record<string, unknown>>;
  recentActivity: Array<{
    id: string | number;
    type: string;
    title: string;
    detail: string;
    actor: string;
    time: string;
    tone: string;
  }>;
  escalationQueue: Array<Record<string, unknown>>;
  agentTeam: Array<Record<string, unknown>>;
  toolExecutions: Array<{
    name: string;
    calls: number;
    success: number | null;
    avgMs: number | null;
  }>;
  retrievalQuality: Array<{ bucket: string; pct: number | null; target: number | null }>;
  comparison: Array<{ d: string; key?: string; current: number; previous: number }>;
}

export interface AnalyticsData extends OverviewData {
  period: string;
}

// === CONVERSATIONS / HANDOFF ===

export type ConversationStatus = "open" | "pending" | "escalated" | "resolved";
export type ConversationPriority = "urgent" | "high" | "normal" | "low";
export type ConversationChannel = "chat" | "email" | "phone" | "api";

export interface MessageView {
  id: string;
  role: "customer" | "ai" | "agent" | "note" | "system";
  body: string;
  time: string;
  timeLabel: string;
  author: string;
  internal: boolean;
  sources: Array<{ title?: string; id?: string; score?: number; excerpt?: string }>;
  tools: Array<{
    name: string;
    status: string;
    result?: string;
    ms?: number;
  }>;
}

export interface ConversationView {
  id: string;
  customer: string;
  email: string;
  initials: string;
  subject: string;
  preview: string;
  status: ConversationStatus;
  priority: ConversationPriority;
  channel: ConversationChannel;
  updatedAt: string;
  createdAt: string;
  unread: number;
  assignee: string | null;
  assigneeId: string | null;
  sentiment: "positive" | "neutral" | "negative";
  sentimentScore: number;
  resolvedBy: "ai" | "human" | "none";
  messages: MessageView[];
  messageCount: number;
  tags: string[];
  company: string | null;
  plan: string | null;
  verified: boolean;
  escalationReason: string | null;
  escalatedAt: string | null;
  resolvedAt: string | null;
  slaDue: string | null;
  aiEnabled: boolean;
}

export interface ConversationListResponse extends PageMeta {
  conversations: ConversationView[];
  counts: {
    total: number;
    open: number;
    pending: number;
    escalated: number;
    resolved: number;
    unread: number;
  };
}

export interface TeamMemberView {
  id: string;
  name: string;
  email: string;
  role: string;
  staffRole: string;
  status: "online" | "away" | "offline";
  load: number;
  resolved: number;
  csat: number | null;
  lastActiveAt: string | null;
}

export interface ConversationDetailResponse {
  conversation: ConversationView;
  messages: MessageView[];
  meta: Record<string, unknown>;
  assignees: TeamMemberView[];
  toolExecutions: Array<Record<string, unknown>>;
}

export interface ConversationMetaResponse {
  assignees: TeamMemberView[];
  statuses: ConversationStatus[];
  priorities: ConversationPriority[];
  channels: ConversationChannel[];
}

export interface HandoffItem {
  id: string;
  conversationId?: string;
  customer?: string;
  company?: string | null;
  subject?: string;
  reason?: string | null;
  category?: string | null;
  priority?: ConversationPriority;
  status?: string;
  age?: string;
  waiting?: string;
  sla?: string;
  slaDue?: string | null;
  summary?: string | null;
  aiActions?: unknown[];
  messages?: MessageView[];
  tags?: string[];
  assignee?: string | null;
  assigneeId?: string | null;
  [key: string]: unknown;
}

export interface HandoffListResponse {
  items: HandoffItem[];
  counts?: Record<string, number>;
  team?: TeamMemberView[];
  assignees?: TeamMemberView[];
  generatedAt?: string;
  [key: string]: unknown;
}

// === AGENT CONFIG / TOOLS / KNOWLEDGE ===

export interface ToolView {
  id: string;
  name: string;
  displayName: string;
  category: string;
  description: string;
  scope: string;
  enabled: boolean;
  requireApproval: boolean;
  readOnly?: boolean;
  updatedAt: string;
  calls: number;
  success: number;
  avgMs: number;
}

export interface AgentConfigVersion {
  id: string;
  version: number;
  label: string;
  author: string;
  date: string;
  status: "live" | "archived";
  changes: string[];
  note: string;
  config: Record<string, unknown>;
}

export interface AgentConfigView {
  config: Record<string, unknown> & {
    id: string;
    name: string;
    description: string | null;
    enabled: boolean;
    version: number;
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
    createdAt: string;
    updatedAt: string;
  };
  agent: AgentIdentity;
  runtime: {
    enabled: boolean;
    provider: string | null;
    model: string | null;
    aiConfigured: boolean;
    systemPrompt: string;
  };
  behavior: Record<string, unknown>;
  modelSettings: Record<string, unknown>;
  toolPolicy: Record<string, unknown>;
  escalation: Record<string, unknown>;
  tools: ToolView[];
  versions: AgentConfigVersion[];
}

export interface KnowledgeDocument {
  id: string;
  articleId: string;
  title: string;
  collection: string;
  type: string;
  size: string;
  sizeBytes: number;
  chunks: number;
  status: "indexed" | "processing" | "failed" | "stale" | "archive" | "draft";
  rawStatus: string;
  updated: string;
  updatedAt: string;
  owner: string;
  coverage: number | null;
  sourceType: string;
  fileName: string | null;
  mimeType: string | null;
  contentPreview: string | null;
  archivedAt: string | null;
}

export interface KnowledgeCollection {
  name: string;
  docs: number;
  chunks: number;
  scope: boolean;
  freshness: number;
  status: "healthy" | "stale" | "failed" | "processing";
  latestUpdate?: string;
}

export interface KnowledgeResponse {
  documents: KnowledgeDocument[];
  collections: KnowledgeCollection[];
  stats: {
    documents: number;
    chunks: number;
    indexed: number;
    processing: number;
    failed: number;
    stale: number;
    /** Drafted from member questions and not retrievable until published. */
    draft: number;
    collections: number;
    collectionsInScope: number;
    collectionsExcluded: number;
  };
  settings: Record<string, unknown>;
  generatedAt: string;
}

// === QUESTION-INSIGHTS KNOWLEDGE DRAFTS ===

export interface KnowledgeDraftSourceQuestion {
  key: string;
  question: string;
  asks: number;
  members: number;
  coveredTurns: number;
  notCoveredTurns: number;
  intents: string[];
  citedArticles: string[];
  firstAskedAt: string;
  lastAskedAt: string;
}

export interface KnowledgeDraftPreview {
  title: string;
  collection: string;
  /** Plain-text body; the assistant answers members from it once published. */
  content: string;
  sourceQuestions: KnowledgeDraftSourceQuestion[];
  suggestedKeywords: string[];
  covered: boolean;
  asks: number;
}

export interface KnowledgeDraftInput {
  questionKeys?: string[];
  question?: string;
  title?: string;
  content?: string;
  collection?: string;
  notes?: string;
  publish?: boolean;
}

export interface KnowledgeDraftChunk {
  id: string;
  index: number;
  content: string;
  tokenCount: number;
  hash: string;
  createdAt: string;
}

export interface KnowledgeDraftSaved {
  document: KnowledgeDocument;
  content: string;
  chunks: KnowledgeDraftChunk[];
  sourceQuestions: KnowledgeDraftSourceQuestion[];
  suggestedKeywords: string[];
}

export interface KnowledgeDraftListResponse {
  documents: KnowledgeDocument[];
  generatedAt: string;
}

export interface KnowledgeDocumentDetail {
  document: KnowledgeDocument;
  content: string;
  chunks: Array<{
    id: string;
    index: number;
    content: string;
    tokenCount: number | null;
    hash: string;
    createdAt: string;
  }>;
}

export interface RetrievalTestResponse {
  query: string;
  topK: number;
  mode: string;
  used: boolean;
  latencyMs: number;
  vectorHits: number;
  lexicalHits: number;
  uploadedHits?: number;
  uploadedLexicalOnly?: boolean;
  error: string | null;
  results: Array<{
    id: string;
    title: string;
    score: number;
    excerpt: string;
    body: string;
    sourceType: string;
    collection: string | null;
  }>;
  generatedAt: string;
}

// === WORKFLOWS ===

export interface WorkflowNode {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  x?: number;
  y?: number;
  [key: string]: unknown;
}

export interface WorkflowEdge {
  from: string;
  to: string;
}

export interface WorkflowDefinition {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowView {
  id: string;
  name: string;
  description: string;
  category: string;
  status: "published" | "draft" | "archived";
  rawStatus: string;
  version: number;
  nodes: number;
  edges: number;
  runs: number;
  success: number | null;
  updated: string;
  updatedAt: string;
  createdAt: string;
  publishedAt: string | null;
  lastRunAt: string | null;
  owner: string;
  trigger: string;
  definition: WorkflowDefinition;
}

export interface WorkflowListResponse {
  workflows: WorkflowView[];
  categories: string[];
  summary: {
    total: number;
    published: number;
    draft: number;
    archived: number;
    runs: number;
    successRate: number | null;
    medianDurationMs: number | null;
  };
  generatedAt: string;
}

export interface WorkflowRunView {
  id: string;
  workflowId: string;
  workflow: string;
  workflowCategory?: string;
  workflowVersion: number;
  convo?: string;
  status: string;
  rawStatus?: string;
  trigger: string;
  started?: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  duration?: string;
  steps: number;
  stepDetails: Array<Record<string, unknown>>;
  error: string | null;
  input?: unknown;
  output?: Record<string, unknown> | null;
  triggeredBy?: string;
}

export interface WorkflowRunsResponse extends PageMeta {
  runs: WorkflowRunView[];
  stats: {
    total: number;
    success: number;
    failed: number;
    running: number;
    successRate: number | null;
  };
}

export interface WorkflowToolsResponse {
  tools: ToolView[];
  categories: Array<{ name: string; count: number }>;
  summary: {
    total: number;
    enabled: number;
    requireApproval: number;
    calls: number;
  };
}

// === MEMORY ===

export interface MemorySession {
  id: string;
  customer: string;
  company?: string | null;
  turns: number;
  started: string;
  ttl?: string;
  retention?: string;
  tokens: number;
  status: "active" | "closed" | "archived";
  [key: string]: unknown;
}

export interface MemoryRecordView {
  id: string;
  customer: string;
  type: "persistent" | "ephemeral" | string;
  key: string;
  value: string;
  source: string | null;
  updated: string;
  confidence: number | null;
  expiresAt?: string | null;
  expired?: boolean;
  isActive?: boolean;
  userId?: string | null;
  conversationId?: string | null;
  [key: string]: unknown;
}

export interface MemoryOverviewResponse {
  sessions: MemorySession[];
  records: MemoryRecordView[];
  settings: Record<string, unknown>;
  erasureRequests: Array<Record<string, unknown>>;
  stats: {
    activeSessions: number;
    totalSessions: number;
    persistentRecords: number;
    allRecords: number;
    customers: number;
    contextTokens: number;
    contextTokenBudget: number;
    deletionRequests: number;
    deletionRequestsPending: number;
  };
  generatedAt: string;
}

// === TESTING ===

export interface EvalSuite {
  id: string;
  name: string;
  description: string;
  scenarios: number;
  enabledScenarios: number;
  testedScenarios: number;
  passedScenarios: number;
  runs: number;
  passRate: number | null;
  lastRun: string | null;
  status: "passing" | "failing" | "attention" | "not_run";
  builtIn: boolean;
  avgLatencyMs: number | null;
}

export interface EvalScenarioView {
  id: string;
  name: string;
  suite: string;
  kind: string;
  prompt: string;
  question: string;
  expected: string;
  expectedOutcome: string | null;
  expectedKeywords: string[];
  expectedArticleIds: string[];
  severity: string;
  isEnabled: boolean;
  isBuiltIn: boolean;
  agentVersion: string | null;
  configVersion: number | null;
  result: "pass" | "fail" | "partial" | "untested";
  passed: boolean | null;
  score: number | null;
  duration: string | null;
  latencyMs: number | null;
  sources: string[];
  actualAnswer: string | null;
  failureReason: string | null;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EvalRunView {
  id: string;
  scenarioId: string;
  scenario: string;
  kind?: string;
  suite: string;
  status?: string;
  passed: boolean;
  score: number;
  result?: "pass" | "partial" | "fail";
  model: string | null;
  provider: string | null;
  answeredBy?: string | null;
  latencyMs: number;
  duration?: string;
  question: string;
  actualAnswer: string | null;
  expectedOutcome: string | null;
  failureReason: string | null;
  sources: string[];
  grounding?: Record<string, unknown>;
  configVersion: number | null;
  createdAt: string;
}

export interface TestingOverviewResponse {
  suites: EvalSuite[];
  scenarios: EvalScenarioView[];
  runs: EvalRunView[];
  suiteNames: string[];
  settings: Record<string, unknown>;
  stats: {
    suites: number;
    scenarios: number;
    tested: number;
    passed: number;
    failed: number;
    partial: number;
    untested: number;
    passRate: number | null;
    lastRunAt: string | null;
    gatePassing: boolean;
  };
  generatedAt: string;
}

export interface TestingModelsResponse {
  models: Array<{
    model: string;
    provider: string;
    accuracy: number | null;
    avgScore: number | null;
    latency: number;
    invocationLatency: number | null;
    cost: number | null;
    tools: number | null;
    csat: number | null;
    runs: number;
    invocations: number;
  }>;
  generatedAt: string;
}

export interface TestingVersionsResponse {
  versions: Array<{
    version: string;
    versionNumber: number;
    pass: number | null;
    evaluated: number;
    invocations: number;
    avgLatencyMs: number | null;
    esc: number | null;
    csat: number | null;
    tools: number | null;
    published: string | null;
    note: string | null;
  }>;
  generatedAt: string;
}

// === SECURITY ===

export interface SecurityRole {
  id: string;
  role: string;
  name: string;
  description: string;
  tone: string;
  members: number;
  perms: string[];
  permissionCount: number;
  capabilities: Record<string, "full" | "limited" | "none">;
  membersList: Array<{
    id: string;
    name: string;
    email: string;
    isSuspended: boolean;
    lastActiveAt: string | null;
    createdAt: string;
  }>;
}

export interface ApprovalRequestView {
  id: string;
  action: string;
  summary: string;
  amountMinor: number | null;
  status: "pending" | "approved" | "denied" | "other" | string;
  rawStatus: string;
  conversationId: string | null;
  conversationSubject: string | null;
  workflowRunId: string | null;
  requestedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
  createdAt: string;
  time: string;
  decidedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
}

export interface SecurityEventView {
  id: string;
  type: string;
  detail: string;
  severity: "info" | "warning" | "danger";
  time: string;
  createdAt: string;
  ip: string;
  actor: string | null;
  metadata?: Record<string, unknown>;
}

export interface ServiceAccountView {
  id: string;
  name: string;
  email: string;
  description: string;
  scopes: string[];
  status: "active" | "revoked";
  tokenPrefix: string;
  createdBy: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface SecurityOverviewResponse {
  roles: SecurityRole[];
  permissionMatrix: Record<string, Record<string, "full" | "limited" | "none">>;
  permissions: Array<{ key: string; roles: string[] }>;
  approvals: ApprovalRequestView[];
  approvalsCounts: {
    total: number;
    pending: number;
    approved: number;
    denied: number;
  };
  approvalPolicy: Record<string, boolean>;
  auth: Record<string, unknown>;
  serviceAccounts: ServiceAccountView[];
  serviceAccountScopes: string[];
  events: SecurityEventView[];
  eventsTotal: number;
  eventsCounts: {
    total: number;
    info: number;
    warning: number;
    danger: number;
    last7d: number;
  };
  stats: {
    workspaceMembers: number;
    onlineMembers: number;
    definedRoles: number;
    pendingApprovals: number;
    oldestPendingMinutes: number | null;
    securityEvents7d: number;
    serviceAccounts: number;
  };
  securitySettings: Record<string, unknown>;
  generatedAt: string;
}

// === LOGS / SETTINGS ===

export interface LogEntryView {
  id: string;
  category:
    | "Agent actions"
    | "Tool executions"
    | "Configuration changes"
    | "Document updates"
    | "Workflow executions"
    | "Human interventions"
    | "Failed operations";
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

export interface LogsResponse extends PageMeta {
  entries: LogEntryView[];
  categories: Array<{ name: string; count: number }>;
  stats: {
    totalEvents: number;
    events24h: number;
    failed24h: number;
    human24h: number;
    config24h: number;
    failed7d: number;
    lastEventAt: string | null;
  };
  generatedAt: string;
}

export interface WorkspaceSettings {
  general: {
    workspaceName: string;
    workspaceIdentifier: string;
    defaultLocale: string;
    timezone: string;
    companyName: string;
    supportEmail: string;
    signature: string;
    supportHours: string;
    toneDescription: string;
    primaryAccent: string;
    logoFile: string;
  };
  security: {
    requireMfa: boolean;
    idleTimeout: boolean;
    blockUntrustedNetworks: boolean;
    idleTimeoutMinutes: number;
    sessionLifetimeHours: number;
    agentReadCustomerData: boolean;
    redactPii: boolean;
    agentWriteCustomerRecords: boolean;
  };
  integrations: Array<{
    id: string;
    name: string;
    description: string;
    status: string;
    endpoint?: string;
    updatedAt: string;
  }>;
  notifications: {
    channels: Array<{
      id: string;
      label: string;
      description: string;
      enabled: boolean;
    }>;
    alertRules: Array<{
      id: string;
      label: string;
      description: string;
      enabled: boolean;
      badge: string;
    }>;
  };
  monitoring: {
    availabilityProbe: boolean;
    modelLatency: boolean;
    retrievalHealth: boolean;
    toolDependencyChecks: boolean;
    autoRollback: boolean;
  };
  retention: Array<{
    id: string;
    label: string;
    value: string;
    note: string;
  }>;
}

export interface SettingsOverviewResponse {
  settings: WorkspaceSettings;
  sections: Array<{ id: string; label: string }>;
  usage: {
    staffMembers: number;
    conversations: number;
    documents: number;
    chunks: number;
    workflows: number;
    publishedWorkflows: number;
    evalScenarios: number;
    evalRuns: number;
    toolExecutions: number;
  };
  system: {
    databaseOk: boolean;
    databaseLatencyMs: number;
    aiConfigured: boolean;
    provider: string | null;
    model: string | null;
    agentEnabled: boolean;
    configVersion: number;
    lastEvalAt: string | null;
    generatedAt: string;
  };
  generatedAt: string;
}

export interface CsvExport {
  filename: string;
  csv: string;
  rows?: number;
}

// === QUESTION INSIGHTS ===

export interface QuestionFeedbackSummary {
  helpful: number;
  unhelpful: number;
  comments: string[];
}

export interface QuestionInsightRow {
  key: string;
  question: string;
  count: number;
  members: number;
  firstAskedAt: string;
  lastAskedAt: string;
  intents: string[];
  answeredBy: string[];
  coveredTurns: number;
  notCoveredTurns: number;
  covered: boolean;
  groundedTurns: number;
  lowestConfidence: "HIGH" | "MEDIUM" | "LOW" | null;
  sources: string[];
  actionRequests: number;
  feedback: QuestionFeedbackSummary;
}

export interface UnhelpfulFeedbackRow {
  id: string;
  prompt: string;
  comment: string | null;
  answerExcerpt: string | null;
  sources: string[];
  createdAt: string;
}

export interface IntentInsightRow {
  intent: string;
  count: number;
  covered: number;
  notCovered: number;
}

export interface QuestionInsightsSummary {
  totalTurns: number;
  uniqueQuestions: number;
  uniqueMembers: number;
  coveredTurns: number;
  notCoveredTurns: number;
  coveredPct: number | null;
  aiAnsweredTurns: number;
  aiAnsweredPct: number | null;
  knowledgeAnsweredTurns: number;
  groundedTurns: number;
  groundedPct: number | null;
  lowConfidenceTurns: number;
  errorTurns: number;
  invalidTurns: number;
  actionRequestTurns: number;
  feedbackCount: number;
  helpfulCount: number;
  unhelpfulCount: number;
  helpfulPct: number | null;
  avgLatencyMs: number | null;
  truncated: boolean;
}

export interface QuestionInsightsData {
  range: string;
  days: number;
  from: string;
  to: string;
  generatedAt: string;
  summary: QuestionInsightsSummary;
  topIntents: IntentInsightRow[];
  questions: QuestionInsightRow[];
  uncovered: QuestionInsightRow[];
  unhelpful: UnhelpfulFeedbackRow[];
}

// === API CLIENT ===

export const supportApi = {
  // shell / overview / analytics
  shell: () => api.aiSupportRequest<ShellData>("/shell"),
  overview: (range: string) =>
    api.aiSupportRequest<OverviewData>(`/overview${qs({ range })}`),
  analytics: (period: string) =>
    api.aiSupportRequest<AnalyticsData>(`/analytics${qs({ period })}`),
  exportAnalytics: (period: string) =>
    api.aiSupportRequest<CsvExport>(`/analytics/export${qs({ period })}`),

  // question insights
  insights: (params: { range?: string; limit?: number } = {}) =>
    api.aiSupportRequest<QuestionInsightsData>(`/insights${qs(params)}`),
  exportInsights: (range: string) =>
    api.aiSupportRequest<CsvExport>(`/insights/export${qs({ range })}`),

  // question-insights knowledge drafts
  draftKnowledgePreview: (input: KnowledgeDraftInput) =>
    api.aiSupportRequest<KnowledgeDraftPreview>("/knowledge/draft/preview", {
      method: "POST",
      body: input,
    }),
  saveKnowledgeDraft: (input: KnowledgeDraftInput) =>
    api.aiSupportRequest<KnowledgeDraftSaved>("/knowledge/draft", {
      method: "POST",
      body: input,
    }),
  knowledgeDrafts: () =>
    api.aiSupportRequest<KnowledgeDraftListResponse>("/knowledge/drafts"),
  publishKnowledgeDraft: (id: string) =>
    api.aiSupportRequest<KnowledgeDraftSaved>(
      `/knowledge/drafts/${encodeURIComponent(id)}/publish`,
      { method: "POST" },
    ),

  // conversations
  conversationMeta: () =>
    api.aiSupportRequest<ConversationMetaResponse>("/conversations/meta"),
  conversations: (params: {
    status?: string;
    q?: string;
    assignment?: string;
    sort?: string;
    page?: number;
    limit?: number;
  } = {}) =>
    api.aiSupportRequest<ConversationListResponse>(
      `/conversations${qs(params)}`,
    ),
  conversation: (id: string) =>
    api.aiSupportRequest<ConversationDetailResponse>(
      `/conversations/${encodeURIComponent(id)}`,
    ),
  replyConversation: (id: string, body: string, internal?: boolean) =>
    api.aiSupportRequest<{ message: MessageView; conversation?: ConversationView }>(
      `/conversations/${encodeURIComponent(id)}/messages`,
      { method: "POST", body: { body, internal } },
    ),
  setConversationStatus: (id: string, status: ConversationStatus, reason?: string) =>
    api.aiSupportRequest<{ conversation: ConversationView }>(
      `/conversations/${encodeURIComponent(id)}/status`,
      { method: "PATCH", body: { status, reason } },
    ),
  assignConversation: (id: string, staffId: string | null) =>
    api.aiSupportRequest<{ conversation: ConversationView }>(
      `/conversations/${encodeURIComponent(id)}/assign`,
      { method: "PATCH", body: { staffId } },
    ),
  updateConversationMeta: (
    id: string,
    patch: {
      priority?: ConversationPriority;
      tags?: string[];
      topic?: string | null;
      channel?: ConversationChannel;
      aiEnabled?: boolean;
      summary?: string | null;
    },
  ) =>
    api.aiSupportRequest<{ conversation?: ConversationView; meta?: Record<string, unknown> }>(
      `/conversations/${encodeURIComponent(id)}/meta`,
      { method: "PATCH", body: patch },
    ),

  // handoff
  handoff: (params: { tab?: string; q?: string } = {}) =>
    api.aiSupportRequest<HandoffListResponse>(`/handoff${qs(params)}`),
  handoffItem: (id: string) =>
    api.aiSupportRequest<{ item: HandoffItem }>(
      `/handoff/${encodeURIComponent(id)}`,
    ),
  claimNextHandoff: () =>
    api.aiSupportRequest<{ item: HandoffItem | null; claimed?: HandoffItem | null }>(
      "/handoff/claim-next",
      { method: "POST" },
    ),
  assignHandoff: (id: string, staffId: string) =>
    api.aiSupportRequest<{ item: HandoffItem }>(
      `/handoff/${encodeURIComponent(id)}/assign`,
      { method: "POST", body: { staffId } },
    ),
  resolveHandoff: (id: string, note?: string) =>
    api.aiSupportRequest<{ item: HandoffItem }>(
      `/handoff/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: { note } },
    ),
  addHandoffNote: (id: string, note: string) =>
    api.aiSupportRequest<{ message: MessageView; item: HandoffItem }>(
      `/handoff/${encodeURIComponent(id)}/notes`,
      { method: "POST", body: { note } },
    ),

  // agent config + tools
  agentConfig: () => api.aiSupportRequest<AgentConfigView>("/agent-config"),
  updateAgentConfig: (input: Record<string, unknown>) =>
    api.aiSupportRequest<AgentConfigView>("/agent-config", {
      method: "PUT",
      body: input,
    }),
  agentConfigVersions: () =>
    api.aiSupportRequest<{ versions: AgentConfigVersion[] }>(
      "/agent-config/versions",
    ),
  restoreAgentConfigVersion: (id: string) =>
    api.aiSupportRequest<AgentConfigView>(
      `/agent-config/versions/${encodeURIComponent(id)}/restore`,
      { method: "POST" },
    ),
  agentTools: () =>
    api.aiSupportRequest<{ tools: ToolView[] }>("/agent-tools"),

  // knowledge
  knowledge: (params: { q?: string; collection?: string } = {}) =>
    api.aiSupportRequest<KnowledgeResponse>(`/knowledge${qs(params)}`),
  knowledgeDiagnostics: () =>
    api.aiSupportRequest<Record<string, unknown>>("/knowledge/diagnostics"),
  knowledgeSettings: () =>
    api.aiSupportRequest<{ settings: Record<string, unknown> }>(
      "/knowledge/settings",
    ),
  updateKnowledgeSettings: (patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ settings: Record<string, unknown> }>(
      "/knowledge/settings",
      { method: "PUT", body: patch },
    ),
  uploadKnowledge: (input: {
    title: string;
    content: string;
    collection?: string;
    fileName?: string;
    mimeType?: string;
    sourceType?: string;
  }) =>
    api.aiSupportRequest<{ document: KnowledgeDocument }>("/knowledge/upload", {
      method: "POST",
      body: input,
    }),
  reindexAllKnowledge: () =>
    api.aiSupportRequest<{ documents: number; chunks: number }>(
      "/knowledge/reindex",
      { method: "POST" },
    ),
  reindexKnowledge: (id: string) =>
    api.aiSupportRequest<KnowledgeDocumentDetail>(
      `/knowledge/reindex/${encodeURIComponent(id)}`,
      { method: "POST" },
    ),
  retrievalTest: (input: { query: string; topK?: number }) =>
    api.aiSupportRequest<RetrievalTestResponse>("/knowledge/retrieval-test", {
      method: "POST",
      body: input,
    }),
  knowledgeDocument: (id: string) =>
    api.aiSupportRequest<KnowledgeDocumentDetail>(
      `/knowledge/docs/${encodeURIComponent(id)}`,
    ),
  deleteKnowledgeDocument: (id: string) =>
    api.aiSupportRequest<{ ok: boolean; document?: KnowledgeDocument }>(
      `/knowledge/docs/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  setCollectionScope: (name: string, inScope: boolean) =>
    api.aiSupportRequest<KnowledgeResponse>(
      `/knowledge/collections/${encodeURIComponent(name)}/scope`,
      { method: "PATCH", body: { inScope } },
    ),

  // workflows
  workflows: (params: { status?: string; q?: string; category?: string } = {}) =>
    api.aiSupportRequest<WorkflowListResponse>(`/workflows${qs(params)}`),
  workflow: (id: string) =>
    api.aiSupportRequest<{ workflow: WorkflowView; runs: WorkflowRunView[] }>(
      `/workflows/${encodeURIComponent(id)}`,
    ),
  createWorkflow: (input: Record<string, unknown>) =>
    api.aiSupportRequest<{ workflow: WorkflowView }>("/workflows", {
      method: "POST",
      body: input,
    }),
  updateWorkflow: (id: string, input: Record<string, unknown>) =>
    api.aiSupportRequest<{ workflow: WorkflowView }>(
      `/workflows/${encodeURIComponent(id)}`,
      { method: "PUT", body: input },
    ),
  deleteWorkflow: (id: string) =>
    api.aiSupportRequest<{ ok: boolean }>(
      `/workflows/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  publishWorkflow: (id: string) =>
    api.aiSupportRequest<{ workflow: WorkflowView }>(
      `/workflows/${encodeURIComponent(id)}/publish`,
      { method: "POST" },
    ),
  archiveWorkflow: (id: string) =>
    api.aiSupportRequest<{ workflow: WorkflowView }>(
      `/workflows/${encodeURIComponent(id)}/archive`,
      { method: "POST" },
    ),
  duplicateWorkflow: (id: string) =>
    api.aiSupportRequest<{ workflow: WorkflowView }>(
      `/workflows/${encodeURIComponent(id)}/duplicate`,
      { method: "POST" },
    ),
  runWorkflow: (id: string, input: { conversationId?: string; dryRun?: boolean } = {}) =>
    api.aiSupportRequest<{ run: WorkflowRunView; workflow: WorkflowView }>(
      `/workflows/${encodeURIComponent(id)}/run`,
      { method: "POST", body: input },
    ),
  workflowTools: () =>
    api.aiSupportRequest<WorkflowToolsResponse>("/workflows/tools"),
  workflowRuns: (params: {
    workflowId?: string;
    status?: string;
    q?: string;
    page?: number;
    limit?: number;
  } = {}) =>
    api.aiSupportRequest<WorkflowRunsResponse>(`/workflows/runs${qs(params)}`),
  workflowRun: (id: string) =>
    api.aiSupportRequest<WorkflowRunView>(
      `/workflows/runs/${encodeURIComponent(id)}`,
    ),

  // memory
  memory: (params: { q?: string; type?: string } = {}) =>
    api.aiSupportRequest<MemoryOverviewResponse>(`/memory${qs(params)}`),
  exportMemory: () => api.aiSupportRequest<CsvExport>("/memory/export"),
  updateMemorySettings: (patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ settings: Record<string, unknown> }>(
      "/memory/settings",
      { method: "PUT", body: patch },
    ),
  requestMemoryErasure: (input: {
    userId?: string;
    conversationId?: string;
    scope?: string;
    reason?: string;
  }) =>
    api.aiSupportRequest<Record<string, unknown>>("/memory/erasure", {
      method: "POST",
      body: input,
    }),
  deleteMemorySession: (conversationId: string) =>
    api.aiSupportRequest<{ ok: boolean; recordsRemoved: number }>(
      `/memory/sessions/${encodeURIComponent(conversationId)}`,
      { method: "DELETE" },
    ),
  createMemoryRecord: (input: {
    userId?: string;
    conversationId?: string;
    key: string;
    content: string;
    scope?: string;
    expiresAt?: string;
  }) =>
    api.aiSupportRequest<{ record: MemoryRecordView }>("/memory/records", {
      method: "POST",
      body: input,
    }),
  updateMemoryRecord: (id: string, patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ record: MemoryRecordView }>(
      `/memory/records/${encodeURIComponent(id)}`,
      { method: "PATCH", body: patch },
    ),
  deleteMemoryRecord: (id: string) =>
    api.aiSupportRequest<{ ok: boolean }>(
      `/memory/records/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  // testing
  testing: (params: { suite?: string; result?: string; q?: string } = {}) =>
    api.aiSupportRequest<TestingOverviewResponse>(`/testing${qs(params)}`),
  testingSettings: () =>
    api.aiSupportRequest<{ settings: Record<string, unknown> }>(
      "/testing/settings",
    ),
  updateTestingSettings: (patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ settings: Record<string, unknown> }>(
      "/testing/settings",
      { method: "PUT", body: patch },
    ),
  testingModels: () =>
    api.aiSupportRequest<TestingModelsResponse>("/testing/models"),
  testingVersions: () =>
    api.aiSupportRequest<TestingVersionsResponse>("/testing/versions"),
  testingRuns: (params: {
    suite?: string;
    scenarioId?: string;
    page?: number;
    limit?: number;
  } = {}) =>
    api.aiSupportRequest<PageMeta & { runs: EvalRunView[] }>(
      `/testing/runs${qs(params)}`,
    ),
  testingRun: (id: string) =>
    api.aiSupportRequest<EvalRunView>(
      `/testing/runs/${encodeURIComponent(id)}`,
    ),
  runSuites: (input: { suite?: string; scenarioIds?: string[] } = {}) =>
    api.aiSupportRequest<{
      summary: {
        total: number;
        passed: number;
        failed: number;
        passRate: number | null;
        durationMs: number;
        startedAt: string;
        finishedAt: string;
        suite: string;
      };
      runs: EvalRunView[];
    }>("/testing/suites/run", { method: "POST", body: input }),
  createScenario: (input: Record<string, unknown>) =>
    api.aiSupportRequest<{ scenario: EvalScenarioView; id: string }>(
      "/testing/scenarios",
      { method: "POST", body: input },
    ),
  updateScenario: (id: string, patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ scenario: EvalScenarioView }>(
      `/testing/scenarios/${encodeURIComponent(id)}`,
      { method: "PATCH", body: patch },
    ),
  deleteScenario: (id: string) =>
    api.aiSupportRequest<{ ok: boolean; id: string }>(
      `/testing/scenarios/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  runScenario: (id: string) =>
    api.aiSupportRequest<{ run: EvalRunView }>(
      `/testing/scenarios/${encodeURIComponent(id)}/run`,
      { method: "POST" },
    ),

  // security
  security: (params: { range?: string; severity?: string; q?: string } = {}) =>
    api.aiSupportRequest<SecurityOverviewResponse>(`/security${qs(params)}`),
  approvalPolicy: () =>
    api.aiSupportRequest<{ approvalPolicy: Record<string, boolean> }>(
      "/security/approval-policy",
    ),
  updateApprovalPolicy: (patch: Record<string, boolean>) =>
    api.aiSupportRequest<{ approvalPolicy: Record<string, boolean> }>(
      "/security/approval-policy",
      { method: "PUT", body: patch },
    ),
  authSettings: () =>
    api.aiSupportRequest<{ auth: Record<string, unknown> }>("/security/auth"),
  updateAuthSettings: (patch: Record<string, unknown>) =>
    api.aiSupportRequest<{ auth: Record<string, unknown> }>("/security/auth", {
      method: "PUT",
      body: patch,
    }),
  serviceAccounts: () =>
    api.aiSupportRequest<{
      serviceAccounts: ServiceAccountView[];
      scopes: string[];
    }>("/security/service-accounts"),
  createServiceAccount: (input: {
    name: string;
    email?: string;
    description?: string;
    scopes?: string[];
  }) =>
    api.aiSupportRequest<{
      serviceAccount: ServiceAccountView;
      token: string;
    }>("/security/service-accounts", { method: "POST", body: input }),
  revokeServiceAccount: (id: string) =>
    api.aiSupportRequest<{ serviceAccount: ServiceAccountView }>(
      `/security/service-accounts/${encodeURIComponent(id)}/revoke`,
      { method: "POST" },
    ),
  createApproval: (input: {
    action: string;
    summary: string;
    amountMinor?: number;
    conversationId?: string;
    workflowRunId?: string;
    expiresInMinutes?: number;
  }) =>
    api.aiSupportRequest<{ approval: ApprovalRequestView }>(
      "/security/approvals",
      { method: "POST", body: input },
    ),
  decideApproval: (id: string, decision: "approved" | "denied", note?: string) =>
    api.aiSupportRequest<{ approval: ApprovalRequestView }>(
      `/security/approvals/${encodeURIComponent(id)}/decide`,
      { method: "POST", body: { decision, note } },
    ),
  securityEvents: (params: { range?: string; severity?: string; q?: string; limit?: number } = {}) =>
    api.aiSupportRequest<{
      events: SecurityEventView[];
      total: number;
      counts: SecurityOverviewResponse["eventsCounts"];
      range: string;
      generatedAt: string;
    }>(`/security/events${qs(params)}`),
  exportSecurity: (range = "30d") =>
    api.aiSupportRequest<CsvExport>(`/security/export${qs({ range })}`),
  inviteStaff: (input: { email: string; staffRole: string; fullName?: string }) =>
    api.aiSupportRequest<{ user: { id: string; email: string; staffRole: string } }>(
      "/security/invite",
      { method: "POST", body: input },
    ),

  // logs
  logs: (params: {
    q?: string;
    category?: string;
    result?: string;
    actor?: string;
    range?: string;
    page?: number;
    limit?: number;
  } = {}) => api.aiSupportRequest<LogsResponse>(`/logs${qs(params)}`),
  exportLogs: (params: {
    q?: string;
    category?: string;
    result?: string;
    actor?: string;
    range?: string;
  } = {}) => api.aiSupportRequest<CsvExport>(`/logs/export${qs(params)}`),

  // settings
  settings: () => api.aiSupportRequest<SettingsOverviewResponse>("/settings"),
  updateSettings: (body: Record<string, unknown>) =>
    api.aiSupportRequest<SettingsOverviewResponse>("/settings", {
      method: "PUT",
      body,
    }),
  resetSettingsSection: (section: string) =>
    api.aiSupportRequest<SettingsOverviewResponse>("/settings/reset", {
      method: "POST",
      body: { section },
    }),
  monitoring: () =>
    api.aiSupportRequest<{
      monitoring: WorkspaceSettings["monitoring"];
      system: SettingsOverviewResponse["system"];
      usage: SettingsOverviewResponse["usage"];
      generatedAt: string;
    }>("/settings/monitoring"),
  addIntegration: (input: {
    name: string;
    description?: string;
    endpoint?: string;
  }) =>
    api.aiSupportRequest<{ integration: WorkspaceSettings["integrations"][number]; settings: WorkspaceSettings }>(
      "/settings/integrations",
      { method: "POST", body: input },
    ),
  updateIntegration: (id: string, input: Record<string, unknown>) =>
    api.aiSupportRequest<{ integration: WorkspaceSettings["integrations"][number]; settings: WorkspaceSettings }>(
      `/settings/integrations/${encodeURIComponent(id)}`,
      { method: "PATCH", body: input },
    ),
  deleteIntegration: (id: string) =>
    api.aiSupportRequest<{ ok: boolean; id: string; settings: WorkspaceSettings }>(
      `/settings/integrations/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
};

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return "Request failed. Check the API connection and try again.";
}

/** Triggers a browser download for a CSV export returned by the backend. */
export function downloadCsv(file: CsvExport): void {
  const blob = new Blob([file.csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
