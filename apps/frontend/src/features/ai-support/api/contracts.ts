import type { Edge, Node } from "@xyflow/react";

export type SupportMode = "demo" | "api";

export type Priority =
  | "low"
  | "normal"
  | "high"
  | "urgent";

export type ConversationStatus =
  | "open"
  | "waiting"
  | "escalated"
  | "resolved";

export type MessageRole =
  | "customer"
  | "assistant"
  | "human"
  | "internal";

export type ResolutionSource =
  | "ai"
  | "human"
  | null;

export type DateRange = "7d" | "30d" | "90d";

export interface Customer {
  id: string;
  name: string;
  verified: boolean;
  previousCases: number;
}

export interface SupportMessage {
  id: string;
  role: MessageRole;
  body: string;
  createdAt: string;
  authorName?: string;
}

export interface KnowledgeReference {
  id: string;
  title: string;
  relevance: number;
  page?: number;
}

export interface ToolExecution {
  id: string;
  name: string;
  status: "success" | "failed" | "pending";
  summary: string;
  executedAt: string;
}

export interface Conversation {
  id: string;
  customer: Customer;
  status: ConversationStatus;
  priority: Priority;
  updatedAt: string;
  createdAt: string;

  assignedTo: string | null;

  resolutionSource: ResolutionSource;
  resolvedAt: string | null;

  messages: SupportMessage[];
  references: KnowledgeReference[];
  toolExecutions: ToolExecution[];

  taskStatus?: string;
  escalationReason?: string;
  caseSummary?: string;
}

export interface DailyMetric {
  date: string;
  conversations: number;
  aiResolved: number;
  humanResolved: number;
  escalated: number;
}

export interface DashboardData {
  totalConversations: number;
  aiResolved: number;
  humanResolved: number;
  escalations: number;

  averageResponseMs: number | null;
  satisfaction: number | null;
  availability: number | null;

  firstContactResolution: number | null;
  toolSuccessRate: number | null;
  retrievalPrecision: number | null;

  trends: DailyMetric[];
}

export interface KnowledgeDocument {
  id: string;
  name: string;
  category: string;

  status:
    | "uploaded"
    | "processing"
    | "indexed"
    | "failed";

  pages: number | null;
  chunks: number | null;

  extractionStatus: string;
  embeddingStatus: string;
  indexingStatus: string;

  updatedAt: string;
  error?: string;
}

export interface AgentConfiguration {
  version: number;
  name: string;
  description: string;
  enabled: boolean;

  systemInstructions: string;
  behaviorInstructions: string;
  tone: string;
  policyConstraints: string;

  provider: string;
  model: string;
  temperature: number;
  maximumTokens: number;

  responseStyle: string;
  fallbackBehavior: string;
  confidenceThreshold: number;
  maximumSteps: number;
  retries: number;

  memoryEnabled: boolean;
  retentionDays: number;

  escalationThreshold: number;
  escalationNotifications: boolean;
}

export interface Workflow {
  id: string;
  name: string;
  version: number;
  published: boolean;
  nodes: Node[];
  edges: Edge[];
}

export interface MemoryRecord {
  id: string;
  sessionId: string;

  // The server must return an authorized, redacted summary.
  summary: string;

  createdAt: string;
  expiresAt: string;
}

export interface EvaluationScenario {
  id: string;
  name: string;
  input: string;
  expectedOutcome: string;
}

export interface EvaluationResult {
  id: string;
  scenarioId: string;
  passed: boolean;
  response: string;
  failureReason?: string;
  createdAt: string;
}

export interface ActivityEvent {
  id: string;
  type: string;
  actor: string;
  description: string;
  status: "success" | "failed" | "pending";
  createdAt: string;
}

export interface SupportNotification {
  id: string;
  title: string;
  read: boolean;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  name: string;
}

export interface SupportServices {
  getDashboard(range: DateRange): Promise<DashboardData>;

  listConversations(): Promise<Conversation[]>;

  sendMessage(
    conversationId: string,
    body: string,
    internal: boolean,
  ): Promise<SupportMessage>;

  assignConversation(
    conversationId: string,
    staffId: string,
  ): Promise<void>;

  resolveConversation(
    conversationId: string,
  ): Promise<void>;

  listStaff(): Promise<StaffMember[]>;

  getConfiguration(): Promise<AgentConfiguration>;

  saveConfiguration(
    configuration: AgentConfiguration,
  ): Promise<AgentConfiguration>;

  listDocuments(): Promise<KnowledgeDocument[]>;

  uploadDocument(
    file: File,
    category: string,
  ): Promise<KnowledgeDocument>;

  deleteDocument(id: string): Promise<void>;

  reprocessDocument(id: string): Promise<void>;

  retrieveKnowledge(
    question: string,
  ): Promise<KnowledgeReference[]>;

  listWorkflows(): Promise<Workflow[]>;

  saveWorkflow(workflow: Workflow): Promise<Workflow>;

  publishWorkflow(id: string): Promise<Workflow>;

  listMemory(): Promise<MemoryRecord[]>;

  clearMemory(id: string): Promise<void>;

  listScenarios(): Promise<EvaluationScenario[]>;

  createScenario(
    scenario: Omit<EvaluationScenario, "id">,
  ): Promise<EvaluationScenario>;

  runEvaluation(id: string): Promise<EvaluationResult>;

  listActivity(): Promise<ActivityEvent[]>;
}

export interface SupportRealtime {
  connected(): boolean;

  subscribe(
    event:
      | "chat:message"
      | "chat:new_message"
      | "chat:typing",
    listener: (payload: unknown) => void,
  ): () => void;

  subscribeConversation?(
    conversationId: string,
  ): () => void;
}

export interface SupportHost {
  mode: SupportMode;

  services: Partial<SupportServices>;

  user: {
    id: string;
    name: string;
    role: string;
  };

  can: (capability: string) => boolean;

  theme: "dark" | "light";
  toggleTheme: () => void;

  realtime?: SupportRealtime;

  openProfile?: () => void;
  openNotifications?: () => void;

  unreadNotifications?: number;
}

export function isAIResolved(
  conversation: Conversation,
): boolean {
  return (
    conversation.status === "resolved" &&
    conversation.resolutionSource === "ai" &&
    conversation.resolvedAt !== null
  );
}
