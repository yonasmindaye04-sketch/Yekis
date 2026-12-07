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
  | "INSERT_MILESTONE_UPDATE";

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

export interface MiniMeContextBadge {
  stage: string;
  contractId?: string | null;
  contractTitle?: string | null;
  milestoneId?: string | null;
  milestoneTitle?: string | null;
  milestoneAmountETB?: string | null;
  escrowState?: string | null;
  gigTitle?: string | null;
}

export interface MiniMeActionChip {
  id: string;
  label: string;
  actionType: ActionChipType;
  payload?: string;
}

export interface SmartRepliesResponse {
  suggestions: string[];
  items: SmartReplyItem[];
  context?: MiniMeContextBadge;
  actionChips?: MiniMeActionChip[];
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
  suggestedBudgetETB: number;
  estimatedDays: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  readyForEscrow: boolean;
  sources: string[];
}
