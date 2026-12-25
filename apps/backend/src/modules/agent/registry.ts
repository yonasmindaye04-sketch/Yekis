import type { AgentTool, AgentToolDescriptor } from "./types.js";
import { knowledgeSearchTool } from "./tools/knowledge.js";
import {
  feeCalculateTool,
  transactionsTool,
  walletSummaryTool,
} from "./tools/finance.js";
import {
  contractsTool,
  gigOrdersTool,
  gigsTool,
  jobsTool,
  proposalsTool,
} from "./tools/marketplace.js";
import {
  profileSummaryTool,
  verificationStatusTool,
} from "./tools/account.js";
import { disputeStatusTool, ticketPrepareTool } from "./tools/support.js";

/**
 * The single source of truth for what the Yekis AI Agent can execute.
 *
 * Only tools listed here exist. A database row in AiToolSetting cannot grant
 * a capability; the executor looks up this map and nothing else. Every tool
 * is read-only in PR-3; the first confirmed write (support ticket creation)
 * belongs to a later work package and must not be added by relaxing this one.
 */
const REGISTERED_TOOLS: readonly AgentTool[] = [
  knowledgeSearchTool,
  feeCalculateTool,
  walletSummaryTool,
  transactionsTool,
  contractsTool,
  gigsTool,
  gigOrdersTool,
  jobsTool,
  proposalsTool,
  verificationStatusTool,
  profileSummaryTool,
  disputeStatusTool,
  ticketPrepareTool,
];

const REGISTRY = new Map<string, AgentTool>();
for (const tool of REGISTERED_TOOLS) {
  if (REGISTRY.has(tool.name)) {
    throw new Error(`Duplicate agent tool registration: ${tool.name}`);
  }
  REGISTRY.set(tool.name, tool);
}

export function getAgentTool(name: string): AgentTool | null {
  return REGISTRY.get(name) ?? null;
}

export function listAgentTools(): AgentTool[] {
  return [...REGISTERED_TOOLS].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}

export function listAgentToolDescriptors(): AgentToolDescriptor[] {
  return listAgentTools().map((tool) => ({
    name: tool.name,
    displayName: tool.displayName,
    category: tool.category,
    description: tool.description,
    scope: tool.scope,
    readOnly: tool.readOnly,
  }));
}

export function registeredAgentToolNames(): string[] {
  return listAgentTools().map((tool) => tool.name);
}
