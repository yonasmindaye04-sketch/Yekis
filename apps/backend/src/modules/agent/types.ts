import type { z } from "zod";

/**
 * Types for the Yekis AI Agent orchestrator (PR-3).
 *
 * The model never carries authorisation. Every tool takes the immutable actor
 * context from the authenticated request and re-derives any ownership check
 * inside the existing service it wraps.
 */

export interface AgentActor {
  userId: string;
  role: string;
  isStaff: boolean;
  staffRole?: string | null;
  requestId?: string;
  conversationId?: string | null;
}

export type AgentEvidenceType =
  | "policy"
  | "account"
  | "calculation"
  | "contract"
  | "finance"
  | "gig"
  | "gig_order"
  | "job"
  | "proposal"
  | "dispute";

/** One typed fact backing the agent's deterministic answer. */
export interface AgentEvidence {
  ref: string;
  type: AgentEvidenceType;
  key: string;
  title: string;
  facts: Record<string, unknown>;
  asOf?: string | null;
  articleId?: string;
  sourceType?: string;
  sourceRef?: string;
  version?: string;
  updatedAt?: string;
}

/** What a tool may attach before the executor assigns stable E1/E2 refs. */
export interface EvidenceDraft {
  type: AgentEvidenceType;
  key: string;
  title: string;
  facts: Record<string, unknown>;
  asOf?: string | null;
  articleId?: string;
  sourceType?: string;
  sourceRef?: string;
  version?: string;
  updatedAt?: string;
}

export interface AgentToolDescriptor {
  name: string;
  displayName: string;
  category: string;
  description: string;
  scope: string;
  readOnly: boolean;
}

export type TicketCategory =
  | "GENERAL"
  | "PAYMENT"
  | "CONTRACT"
  | "KYC"
  | "ACCOUNT"
  | "DISPUTE"
  | "OTHER";

export interface TicketPreviewData {
  subject: string;
  body: string;
  category: TicketCategory;
  urgency: "NORMAL" | "HIGH";
}

export interface IssuedTicketPreview {
  confirmationId: string;
  expiresAt: string;
  preview: TicketPreviewData;
}

/**
 * Tool definition with typed input and output. The registry wraps this into
 * an untyped `AgentTool` so the executor can parse/validate at runtime.
 */
export interface AgentToolDefinition<TInput, TOutput> {
  name: string;
  displayName: string;
  category: string;
  description: string;
  scope: string;
  readOnly: true;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  timeoutMs?: number;
  execute(input: TInput, actor: AgentActor): Promise<TOutput>;
}

/** The runtime-facing tool shape kept in the registry. */
export interface AgentTool {
  name: string;
  displayName: string;
  category: string;
  description: string;
  scope: string;
  readOnly: boolean;
  inputSchema: z.ZodType<unknown>;
  outputSchema: z.ZodType<unknown>;
  timeoutMs: number;
  execute(input: unknown, actor: AgentActor): Promise<unknown>;
}

export interface ToolExecution {
  toolName: string;
  latencyMs: number;
  evidence: EvidenceDraft[];
  output: unknown;
}

export type AgentTurnStatus =
  | "answered"
  | "clarification"
  | "confirmation_required"
  | "limited"
  | "refused";

export interface AgentTurnResponse {
  status: AgentTurnStatus;
  answer: string;
  steps: string[];
  relatedQuestions: string[];
  confidence: "HIGH" | "MEDIUM" | "LOW";
  grounded: boolean;
  answeredBy: "ai" | "knowledge" | "deterministic";
  intent: string;
  evidence: AgentEvidence[];
  sources: string[];
  toolsUsed: string[];
  actionTypes: string[];
  limitations: string[];
  clarification?: {
    question: string;
    reason: string;
  };
  asOf?: string;
  /** Opaque UUID for the short-lived Redis conversation session. */
  sessionId?: string;
  /** Present when the deterministic router prepared a support ticket. */
  ticket?: IssuedTicketPreview;
}
