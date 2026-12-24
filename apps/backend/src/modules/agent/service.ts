import { logger } from "../../lib/logger.js";
import { generateAssistantAnswer } from "../ai/service.js";
import type { AssistantAnswerResponse } from "../ai/types.js";
import { classifyAgentQuestion } from "./router.js";
import { executeAgentTool } from "./executor.js";
import { detectEscalationTrigger } from "./escalation.js";
import { detectActionRequest } from "../ai/intent.js";
import {
  loadAgentSession,
  newAgentSessionId,
  saveAgentSession,
} from "./session.js";
import { issueTicketConfirmation } from "./tickets.js";
import type {
  AgentActor,
  AgentEvidence,
  AgentTurnResponse,
  TicketPreviewData,
  ToolExecution,
} from "./types.js";

export interface AgentTurnInput {
  question: string;
  userId: string;
  role: string;
  isStaff: boolean;
  staffRole?: string | null;
  requestId?: string;
  view?: string;
  conversationId?: string;
  sessionId?: string;
}

/** Format integer ETB minor units without doing arithmetic in prose. */
export function formatEtbMinor(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(Math.trunc(minor));
  const major = Math.floor(absolute / 100);
  const cents = absolute % 100;
  return `${sign}ETB ${major.toLocaleString("en-US")}.${String(cents).padStart(2, "0")}`;
}

const WALLET_LIMITATION =
  "The assistant can explain your wallet but cannot withdraw, transfer or move money.";
const FEE_LIMITATION =
  "The assistant can calculate and explain fees but cannot release escrow, move money or change a payment.";
const LIMITED_LIMITATION =
  "The assistant could not read the requested information. No action was taken.";
const CONTRACT_LIMITATION =
  "The assistant can explain your contracts but cannot sign, fund, release escrow, cancel or resolve a dispute.";
const VERIFICATION_LIMITATION =
  "The assistant can explain your verification status but cannot approve, reject or change a KYC decision.";
const TICKET_LIMITATION =
  "The ticket is created only after you explicitly confirm it. The assistant cannot resolve a dispute, release money or approve verification.";

function humanizeEnum(value: string): string {
  const lower = value.toLowerCase().replaceAll("_", " ");
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function evidenceWithRefs(
  execution: ToolExecution,
  startIndex: number,
): AgentEvidence[] {
  return execution.evidence.map((draft, index) => ({
    ref: `E${startIndex + index + 1}`,
    type: draft.type,
    key: draft.key,
    title: draft.title,
    facts: draft.facts,
    ...(draft.asOf !== undefined ? { asOf: draft.asOf } : {}),
    ...(draft.articleId ? { articleId: draft.articleId } : {}),
    ...(draft.sourceType ? { sourceType: draft.sourceType } : {}),
    ...(draft.sourceRef ? { sourceRef: draft.sourceRef } : {}),
    ...(draft.version ? { version: draft.version } : {}),
    ...(draft.updatedAt ? { updatedAt: draft.updatedAt } : {}),
  }));
}

function limitedResponse(intent: string, answer: string): AgentTurnResponse {
  return {
    status: "limited",
    answer,
    steps: [],
    relatedQuestions: [],
    confidence: "LOW",
    grounded: false,
    answeredBy: "deterministic",
    intent,
    evidence: [],
    sources: [],
    toolsUsed: [],
    actionTypes: [],
    limitations: [LIMITED_LIMITATION],
  };
}

function mapPolicyAnswer(answer: AssistantAnswerResponse): AgentTurnResponse {
  const evidence: AgentEvidence[] = answer.citations.map((citation, index) => ({
    ref: `E${index + 1}`,
    type: "policy",
    key: `policy:${citation.id}`,
    title: citation.title,
    facts: { articleId: citation.id, title: citation.title },
    articleId: citation.id,
    ...(citation.sourceType ? { sourceType: citation.sourceType } : {}),
    ...(citation.sourceRef ? { sourceRef: citation.sourceRef } : {}),
    ...(citation.version ? { version: citation.version } : {}),
    ...(citation.updatedAt ? { updatedAt: citation.updatedAt } : {}),
  }));
  return {
    status: "answered",
    answer: answer.answer,
    steps: answer.steps,
    relatedQuestions: answer.relatedQuestions,
    confidence: answer.confidence,
    grounded: answer.grounded,
    answeredBy: answer.answeredBy,
    intent: answer.intent,
    evidence,
    sources: answer.sources,
    toolsUsed: [],
    actionTypes: answer.actionTypes,
    limitations: answer.actionRequest
      ? ["The assistant can explain the platform but cannot move money, approve verification or rule on a dispute."]
      : [],
  };
}

async function policyTurn(
  input: AgentTurnInput,
  actor: AgentActor,
  sessionId: string,
): Promise<AgentTurnResponse> {
  try {
    const answer = await generateAssistantAnswer({
      question: input.question,
      ...(input.view ? { view: input.view } : {}),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      role: input.role,
      isStaff: input.isStaff,
      userId: input.userId,
    });
    const response = mapPolicyAnswer(answer);
    const trigger =
      detectEscalationTrigger(input.question) ??
      (detectActionRequest(input.question)
        ? {
            kind: "ACTION_REQUEST" as const,
            label: "requested privileged action",
            urgency: "HIGH" as const,
          }
        : null);
    if (!trigger) return response;
    try {
      const execution = await executeAgentTool(
        "support.ticket.prepare",
        { question: input.question },
        actor,
      );
      const preview = execution.output as TicketPreviewData;
      const ticket = await issueTicketConfirmation(actor, preview, sessionId);
      return {
        ...response,
        ticket,
        steps: [
          ...response.steps,
          "Review the support ticket below if you want Support to follow up.",
        ],
        toolsUsed: [...response.toolsUsed, "support.ticket.prepare"],
        limitations:
          response.limitations.length > 0
            ? response.limitations
            : [
                "The assistant can explain the platform but cannot perform that action; a Support ticket lets a human follow up.",
              ],
      };
    } catch (err) {
      logger.warn({ err }, "agent.escalation_ticket_prepare_failed");
      return response;
    }
  } catch (err) {
    logger.warn({ err }, "agent.policy_turn_failed");
    return limitedResponse(
      "POLICY",
      "I could not answer that question right now. Please try again or ask Yekis support.",
    );
  }
}

async function walletTurn(actor: AgentActor): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool("finance.wallet_summary", {}, actor);
  } catch (err) {
    logger.warn({ err }, "agent.wallet_summary_failed");
    return limitedResponse(
      "WALLET_SUMMARY",
      "I could not read your wallet right now. Please try again, or open Wallet to view your balance.",
    );
  }
  const output = execution.output as {
    balanceMinor: number;
    pendingMinor: number;
    availableMinor: number;
    asOf: string;
  };
  const evidence = evidenceWithRefs(execution, 0);
  return {
    status: "answered",
    answer:
      `Your wallet balance is ${formatEtbMinor(output.balanceMinor)}. ` +
      `Pending items (top-ups and payouts still in progress) total ${formatEtbMinor(output.pendingMinor)}, ` +
      `and your available balance is ${formatEtbMinor(output.availableMinor)}.`,
    steps: ["Open Wallet to review your balance or request a payout."],
    relatedQuestions: ["Why is my available balance different from my wallet balance?"],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "WALLET_SUMMARY",
    evidence,
    sources: [],
    toolsUsed: ["finance.wallet_summary"],
    actionTypes: ["OPEN_WALLET"],
    limitations: [WALLET_LIMITATION],
    asOf: output.asOf,
  };
}

async function feeTurn(
  amountMinor: number,
  actor: AgentActor,
): Promise<AgentTurnResponse> {
  let feeExecution: ToolExecution;
  try {
    feeExecution = await executeAgentTool(
      "finance.fees.calculate",
      { amountMinor },
      actor,
    );
  } catch (err) {
    logger.warn({ err }, "agent.fee_calculation_failed");
    return limitedResponse(
      "FEE_CALCULATION",
      "I could not calculate the fees right now. Please try again, or open Escrow to see the fee breakdown.",
    );
  }

  let policyExecution: ToolExecution | null = null;
  try {
    policyExecution = await executeAgentTool(
      "knowledge.search",
      { query: "platform fees freelancer client payment provider withholding", limit: 2 },
      actor,
    );
  } catch (err) {
    // The calculation is still useful without the citation; the limitation is
    // explicit and the fees came from the deterministic engine.
    logger.warn({ err }, "agent.fee_policy_search_failed");
  }

  const output = feeExecution.output as {
    grossAmountMinor: number;
    platformFeeFromFreelancerMinor: number;
    platformFeeFromClientMinor: number;
    paymentProviderFeeMinor: number;
    withholdingTaxMinor: number;
    freelancerNetMinor: number;
    clientTotalChargeMinor: number;
    rates: {
      freelancerPlatformFeeRate: number;
      clientPlatformFeeRate: number;
      paymentProviderFeeRate: number;
    };
    withholdingTaxInForce: boolean;
    asOf: string;
  };
  const evidence = evidenceWithRefs(feeExecution, 0);
  if (policyExecution) {
    evidence.push(...evidenceWithRefs(policyExecution, evidence.length));
  }
  const policyHits = policyExecution?.output as
    | { hits?: Array<{ id: string; title: string }> }
    | undefined;

  const lines = [
    `For a ${formatEtbMinor(output.grossAmountMinor)} milestone, the current fee breakdown is:`,
    `- Freelancer platform fee: ${formatEtbMinor(output.platformFeeFromFreelancerMinor)}`,
    `- Client platform fee (added on top of the milestone): ${formatEtbMinor(output.platformFeeFromClientMinor)}`,
    `- Payment-provider fee: ${formatEtbMinor(output.paymentProviderFeeMinor)}`,
    `- Freelancer receives: ${formatEtbMinor(output.freelancerNetMinor)}`,
    `- Client total charge: ${formatEtbMinor(output.clientTotalChargeMinor)}`,
    `- Withholding tax: ${
      output.withholdingTaxInForce
        ? formatEtbMinor(output.withholdingTaxMinor)
        : "not currently applied (ETB 0.00)"
    }`,
    "",
    "These amounts come from the current live fee configuration through Yekis's deterministic fee calculator; they are an explanation, not a charge or a payment.",
  ];

  return {
    status: "answered",
    answer: lines.join("\n\n"),
    steps: [
      "Open Escrow to see the fee breakdown on a real milestone before funding anything.",
    ],
    relatedQuestions: [
      "When does escrow release the milestone?",
      "Why is the client total higher than the milestone amount?",
    ],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "FEE_CALCULATION",
    evidence,
    sources: policyHits?.hits?.map((hit) => hit.id) ?? [],
    toolsUsed: policyExecution
      ? ["finance.fees.calculate", "knowledge.search"]
      : ["finance.fees.calculate"],
    actionTypes: ["OPEN_ESCROW", "OPEN_WALLET"],
    limitations: [FEE_LIMITATION],
    asOf: output.asOf,
  };
}

async function contractStatusTurn(
  actor: AgentActor,
): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool("marketplace.contracts", {}, actor);
  } catch (err) {
    logger.warn({ err }, "agent.contract_status_failed");
    return limitedResponse(
      "CONTRACT_STATUS",
      "I could not read your contracts right now. Please try again, or open Contracts to view them.",
    );
  }
  const output = execution.output as {
    contracts: Array<{
      id: string;
      title: string;
      status: string;
      role: "CLIENT" | "FREELANCER";
      fullyExecuted: boolean;
      milestones: Array<{
        title: string;
        amountMinor: number;
        escrowState: string;
        dueDate: string;
      }>;
    }>;
    asOf: string;
  };
  const evidence = evidenceWithRefs(execution, 0);
  if (output.contracts.length === 0) {
    return {
      status: "answered",
      answer:
        "You do not have any contracts yet. Contracts appear here after a client accepts a proposal and both parties sign.",
      steps: ["Browse your proposals or posted jobs to continue."],
      relatedQuestions: ["How do contracts and milestones work?"],
      confidence: "HIGH",
      grounded: true,
      answeredBy: "deterministic",
      intent: "CONTRACT_STATUS",
      evidence,
      sources: [],
      toolsUsed: ["marketplace.contracts"],
      actionTypes: ["OPEN_CONTRACTS"],
      limitations: [CONTRACT_LIMITATION],
      asOf: output.asOf,
    };
  }

  const lines: string[] = ["Your most recent contracts:"];
  for (const contract of output.contracts) {
    lines.push(
      `- ${contract.title} — ${humanizeEnum(contract.status)}. You are the ${contract.role.toLowerCase()}. ${
        contract.fullyExecuted
          ? "Both parties have signed."
          : "Signatures are not complete yet."
      }`,
    );
    const shown = contract.milestones.slice(0, 5);
    for (const milestone of shown) {
      lines.push(
        `  - ${milestone.title}: ${formatEtbMinor(milestone.amountMinor)} — ${humanizeEnum(
          milestone.escrowState,
        )}, due ${milestone.dueDate.slice(0, 10)}.`,
      );
    }
    if (contract.milestones.length > shown.length) {
      lines.push(
        `  - …and ${contract.milestones.length - shown.length} more milestone(s).`,
      );
    }
  }
  return {
    status: "answered",
    answer: lines.join("\n\n"),
    steps: ["Open Contracts to review a contract or its milestones."],
    relatedQuestions: [
      "What does each escrow state mean?",
      "When does escrow release automatically?",
    ],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "CONTRACT_STATUS",
    evidence,
    sources: [],
    toolsUsed: ["marketplace.contracts"],
    actionTypes: ["OPEN_CONTRACTS"],
    limitations: [CONTRACT_LIMITATION],
    asOf: output.asOf,
  };
}

async function verificationStatusTurn(
  actor: AgentActor,
): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool(
      "account.verification_status",
      {},
      actor,
    );
  } catch (err) {
    logger.warn({ err }, "agent.verification_status_failed");
    return limitedResponse(
      "VERIFICATION_STATUS",
      "I could not read your verification status right now. Please try again, or open Verification to view it.",
    );
  }
  const output = execution.output as {
    tier: string;
    status: string;
    nextReviewDueAt: string | null;
    rejectionReason: string | null;
    documentsSubmitted: string[];
    periodicReviewPending: boolean;
    asOf: string;
  };
  const lines = [
    `Your verification tier is ${humanizeEnum(output.tier)} and your KYC status is ${humanizeEnum(output.status)}.`,
  ];
  if (output.periodicReviewPending) {
    lines.push("A periodic review is currently pending.");
  }
  if (output.nextReviewDueAt) {
    lines.push(`The next review is due on ${output.nextReviewDueAt.slice(0, 10)}.`);
  }
  if (output.documentsSubmitted.length > 0) {
    lines.push(
      `Documents submitted: ${output.documentsSubmitted.map(humanizeEnum).join(", ")}.`,
    );
  }
  if (output.rejectionReason) {
    lines.push(`The recorded rejection reason is: ${output.rejectionReason}`);
  }
  return {
    status: "answered",
    answer: lines.join(" "),
    steps: ["Open Verification to review your status or submit documents."],
    relatedQuestions: ["How do I verify with Fayda?"],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "VERIFICATION_STATUS",
    evidence: evidenceWithRefs(execution, 0),
    sources: [],
    toolsUsed: ["account.verification_status"],
    actionTypes: ["OPEN_VERIFICATION"],
    limitations: [VERIFICATION_LIMITATION],
    asOf: output.asOf,
  };
}

async function transactionsTurn(actor: AgentActor): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool("finance.transactions", { limit: 5 }, actor);
  } catch (err) {
    logger.warn({ err }, "agent.transactions_failed");
    return limitedResponse(
      "TRANSACTIONS",
      "I could not read your wallet transactions right now. Please try again, or open Wallet to review them.",
    );
  }
  const output = execution.output as {
    movements: Array<{
      date: string;
      category: string;
      direction: "IN" | "OUT";
      amountMinor: number;
      status: string;
      paymentRail: string | null;
      contractTitle: string | null;
      milestoneTitle: string | null;
    }>;
    asOf: string;
  };
  const lines: string[] = [];
  if (output.movements.length === 0) {
    lines.push("You do not have any wallet transactions yet.");
  } else {
    lines.push("Your most recent wallet transactions:");
    for (const movement of output.movements) {
      const sign = movement.direction === "IN" ? "+" : "-";
      const context = [movement.contractTitle, movement.milestoneTitle]
        .filter(Boolean)
        .join(" · ");
      lines.push(
        `- ${movement.date.slice(0, 10)}: ${sign}${formatEtbMinor(movement.amountMinor)} — ${humanizeEnum(
          movement.category,
        )} (${humanizeEnum(movement.status)})${context ? ` · ${context}` : ""}.`,
      );
    }
  }
  return {
    status: "answered",
    answer: lines.join("\n\n"),
    steps: ["Open Wallet to review all transactions or download a receipt."],
    relatedQuestions: ["Why is my available balance different from my wallet balance?"],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "TRANSACTIONS",
    evidence: evidenceWithRefs(execution, 0),
    sources: [],
    toolsUsed: ["finance.transactions"],
    actionTypes: ["OPEN_WALLET"],
    limitations: [WALLET_LIMITATION],
    asOf: output.asOf,
  };
}

async function profileSummaryTurn(
  actor: AgentActor,
): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool("account.profile_summary", {}, actor);
  } catch (err) {
    logger.warn({ err }, "agent.profile_summary_failed");
    return limitedResponse(
      "PROFILE_SUMMARY",
      "I could not read your profile right now. Please try again, or open Profile to view it.",
    );
  }
  const output = execution.output as {
    role: string;
    primarySkill: string | null;
    languagePreference: string;
    profileVisibility: string;
    profileCompleteness: number;
    isAvailableForWork: boolean;
    totalJobsCompleted: number;
    totalJobsPosted: number;
    ratingAverage: number | null;
    ratingCount: number;
    asOf: string;
  };
  const lines = [
    `Your profile is ${output.profileCompleteness}% complete.`,
    `You are ${output.isAvailableForWork ? "" : "not "}available for work, and your profile visibility is ${humanizeEnum(output.profileVisibility).toLowerCase()}.`,
  ];
  if (output.primarySkill) {
    lines.push(`Your primary skill is ${output.primarySkill}.`);
  }
  if (output.ratingCount > 0 && output.ratingAverage !== null) {
    lines.push(
      `Your rating is ${output.ratingAverage.toFixed(1)} from ${output.ratingCount} review${output.ratingCount === 1 ? "" : "s"}.`,
    );
  }
  lines.push(
    `You have completed ${output.totalJobsCompleted} job${output.totalJobsCompleted === 1 ? "" : "s"} and posted ${output.totalJobsPosted}.`,
  );
  return {
    status: "answered",
    answer: lines.join(" "),
    steps: ["Open Profile to update your details or availability."],
    relatedQuestions: ["What is my verification status?"],
    confidence: "HIGH",
    grounded: true,
    answeredBy: "deterministic",
    intent: "PROFILE_SUMMARY",
    evidence: evidenceWithRefs(execution, 0),
    sources: [],
    toolsUsed: ["account.profile_summary"],
    actionTypes: ["OPEN_PROFILE"],
    limitations: [
      "The assistant can explain your profile but cannot change it, verify your identity or approve an account action.",
    ],
    asOf: output.asOf,
  };
}

async function supportTicketTurn(
  input: AgentTurnInput,
  actor: AgentActor,
  sessionId: string,
): Promise<AgentTurnResponse> {
  let execution: ToolExecution;
  try {
    execution = await executeAgentTool(
      "support.ticket.prepare",
      { question: input.question },
      actor,
    );
  } catch (err) {
    logger.warn({ err }, "agent.ticket_prepare_failed");
    return limitedResponse(
      "SUPPORT_TICKET",
      "I could not prepare a support ticket right now. Please try again or open Support to create one.",
    );
  }
  const preview = execution.output as TicketPreviewData;
  try {
    const issued = await issueTicketConfirmation(actor, preview, sessionId);
    return {
      status: "confirmation_required",
      answer:
        "Please review this support-ticket summary before I create it. Nothing has been sent yet. You can edit the subject, details or category, then confirm.",
      steps: [
        "Review and edit the ticket details if needed.",
        "Confirm to create the ticket.",
      ],
      relatedQuestions: [],
      confidence: "HIGH",
      grounded: true,
      answeredBy: "deterministic",
      intent: "SUPPORT_TICKET",
      evidence: [],
      sources: [],
      toolsUsed: ["support.ticket.prepare"],
      actionTypes: [],
      limitations: [TICKET_LIMITATION],
      ticket: issued,
    };
  } catch (err) {
    logger.warn({ err }, "agent.ticket_confirmation_issue_failed");
    return limitedResponse(
      "SUPPORT_TICKET",
      "I could not prepare a ticket confirmation right now. Please try again, or open Support to create the ticket.",
    );
  }
}

/**
 * Run one agent turn. Tool-backed flows are deterministic in PR-3 because
 * member facts are not approved for hosting yet; public policy questions use
 * the existing grounded answer path, which has its own data-policy gate.
 */
export async function runAgentTurn(
  input: AgentTurnInput,
): Promise<AgentTurnResponse> {
  const actor: AgentActor = {
    userId: input.userId,
    role: input.role,
    isStaff: input.isStaff,
    staffRole: input.staffRole ?? null,
    requestId: input.requestId,
    conversationId: input.conversationId ?? null,
  };
  const sessionId = input.sessionId ?? newAgentSessionId();
  const prior = input.sessionId
    ? await loadAgentSession(input.userId, input.sessionId)
    : null;
  const route = classifyAgentQuestion(input.question, {
    pendingFeeAmount: prior?.pending?.kind === "fee_amount",
    lastIntent: prior?.lastIntent ?? undefined,
  });
  let response: AgentTurnResponse;
  if (route.kind === "wallet_summary") {
    response = await walletTurn(actor);
  } else if (route.kind === "transactions") {
    response = await transactionsTurn(actor);
  } else if (route.kind === "profile_summary") {
    response = await profileSummaryTurn(actor);
  } else if (route.kind === "contract_status") {
    response = await contractStatusTurn(actor);
  } else if (route.kind === "verification_status") {
    response = await verificationStatusTurn(actor);
  } else if (route.kind === "fee_calculation") {
    response = await feeTurn(route.amountMinor, actor);
  } else if (route.kind === "support_ticket") {
    response = await supportTicketTurn(input, actor, sessionId);
  } else if (route.kind === "fee_clarification") {
    const question = "What is the milestone amount in ETB?";
    response = {
      status: "clarification",
      answer: question,
      steps: [],
      relatedQuestions: [],
      confidence: "LOW",
      grounded: false,
      answeredBy: "deterministic",
      intent: "FEE_CALCULATION",
      evidence: [],
      sources: [],
      toolsUsed: [],
      actionTypes: [],
      limitations: [],
      clarification: {
        question,
        reason: "A fee calculation needs the milestone amount in ETB.",
      },
    };
  } else {
    response = await policyTurn(input, actor, sessionId);
  }

  const now = new Date().toISOString();
  const pending =
    response.status === "clarification" && route.kind === "fee_clarification"
      ? { kind: "fee_amount" as const, createdAt: now }
      : null;
  const turns = [
    ...(prior?.turns ?? []),
    { role: "user" as const, text: input.question.slice(0, 500), at: now },
    { role: "assistant" as const, text: response.answer.slice(0, 500), at: now },
  ].slice(-6);
  await saveAgentSession(input.userId, sessionId, {
    turns,
    pending,
    lastIntent: response.intent,
  });
  return { ...response, sessionId };
}
