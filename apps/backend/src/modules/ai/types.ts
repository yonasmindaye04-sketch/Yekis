/**
 * Contracts shared by the AI module, the chat service that calls it, and the
 * eval harness.
 *
 * The response shapes mirror `apps/frontend/src/api/client.ts`
 * (`SmartRepliesResponse`, `ConversationSummaryResponse`,
 * `DealTermsResponse`) with one addition: `sources` carries the knowledge-base
 * ids the answer was grounded in. It is optional, so an older client ignores
 * it and a newer one can show citations.
 */

export type AssistantTone =
  | "PROFESSIONAL"
  | "FRIENDLY"
  | "NEGOTIATION"
  | "CONCISE";

export type ReplyCategory =
  | "APPROVAL"
  | "NEGOTIATION"
  | "DELIVERY"
  | "CLARIFICATION"
  | "FOLLOW_UP";

export type ActionChipType =
  | "EXTRACT_DEAL"
  | "SUMMARIZE"
  | "OPEN_CONTRACTS"
  | "INSERT_MILESTONE_UPDATE"
  | "ASK_YEKIS_BOT";

/** The screens the assistant can point a member at. */
export type AssistantActionType =
  | "OPEN_ESCROW"
  | "OPEN_WALLET"
  | "OPEN_VERIFICATION"
  | "OPEN_DISPUTES"
  | "OPEN_CONTRACTS"
  | "OPEN_GIGS"
  | "OPEN_JOBS"
  | "OPEN_PROFILE"
  | "OPEN_SUPPORT"
  | "OPEN_SETTINGS"
  | "OPEN_NOTIFICATIONS";

/** A knowledge article an answer was grounded in. */
export interface AssistantCitation {
  id: string;
  title: string;
  sourceType?: string;
  sourceRef?: string;
  /** First 16 chars of the content hash; a human-usable revision marker. */
  version?: string;
  updatedAt?: string;
}

/** A question asked from anywhere in the platform. */
export interface AssistantQuestion {
  question: string;
  /** The screen the member asked from, when the client knows it. */
  view?: string;
  role?: string;
  isStaff?: boolean;
  conversationId?: string;
  /** Signed-in asker, when available, for invocation attribution. */
  userId?: string;
}

export interface AssistantAnswerResponse {
  answer: string;
  /** Ordered, concrete next steps. */
  steps: string[];
  /** Other questions this answer makes obvious. */
  relatedQuestions: string[];
  confidence: "HIGH" | "MEDIUM" | "LOW";
  /** True when every number in the answer is traceable to the corpus. */
  grounded: boolean;
  /** The claims that could not be traced, if any. */
  unsupportedClaims: string[];
  /** Knowledge-base ids the answer was grounded in. */
  sources: string[];
  citations: AssistantCitation[];
  /** The detected intent, used by the client to label the answer. */
  intent: string;
  /** True when the member asked the assistant to perform an action. */
  actionRequest: boolean;
  /** Screens the member can go to next. */
  actionTypes: AssistantActionType[];
  /**
   * `ai` when a model wrote the answer, `knowledge` when the platform quoted
   * its own policy articles because no provider is configured.
   */
  answeredBy: "ai" | "knowledge";
}

export interface AssistantMessage {
  senderRole: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface AssistantMilestone {
  id: string;
  title: string;
  /** Minor units as a string, so the prompt never receives a JSON big integer. */
  amountMinor: string;
  escrowState: string;
  dueDate: string;
}

export interface AssistantContract {
  id: string;
  title: string;
  status: string;
  milestones: AssistantMilestone[];
}

export interface AssistantGig {
  id: string;
  title: string;
  category: string;
  status: string;
}

/**
 * Everything the assistant may see about one thread. Built by the caller
 * (`chat.service.ts`) after it has already proved the caller's access, so the
 * AI module never queries the database and never decides authorization.
 */
export interface AssistantContext {
  conversationId: string;
  subject: string;
  role: string;
  isStaff: boolean;
  isSupport: boolean;
  tone: AssistantTone;
  customPrompt: string;
  currentDraft: string;
  messages: AssistantMessage[];
  contracts: AssistantContract[];
  gigs: AssistantGig[];
  /** Total messages in the thread, when the caller knows it. */
  messageCount?: number;
  /** ISO timestamp of the last thread activity. */
  lastActivity?: string;
}

export interface SmartReplyItem {
  id: string;
  label: string;
  text: string;
  rationale?: string;
  category?: ReplyCategory;
}

export interface YekisBotContextBadge {
  stage: string;
  contractId?: string | null;
  contractTitle?: string | null;
  milestoneId?: string | null;
  milestoneTitle?: string | null;
  milestoneAmountETB?: string | null;
  escrowState?: string | null;
  gigTitle?: string | null;
}

export interface YekisBotActionChip {
  id: string;
  label: string;
  actionType: ActionChipType;
  payload?: string;
}

export interface SmartRepliesResponse {
  suggestions: string[];
  items: SmartReplyItem[];
  context?: YekisBotContextBadge;
  actionChips?: YekisBotActionChip[];
  agentNote?: string;
  toneUsed: AssistantTone;
  sources: string[];
}

export interface ConversationSummaryResponse {
  topic: string;
  keyPoints: string[];
  agreedBudgetETB: string | null;
  detectedTimeline: string;
  nextStep: string;
  messageCount: number;
  lastActivity: string;
  sources: string[];
}

export interface DealTermsResponse {
  suggestedTitle: string;
  /** `null` when the thread never states a budget. Never a placeholder. */
  suggestedBudgetETB: number | null;
  /** `null` when the thread never states a timeline. Never a placeholder. */
  estimatedDays: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  readyForEscrow: boolean;
  sources: string[];
}
