import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redisMock = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
      return "OK";
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    eval: vi.fn(
      async (
        _script: string,
        _numKeys: number,
        key: string,
        userId: string,
        hash: string,
      ) => {
        const raw = store.get(key);
        if (!raw) return "__missing__";
        const record = JSON.parse(raw) as { userId?: string; previewHash?: string };
        if (record.userId !== userId || record.previewHash !== hash) {
          return "__mismatch__";
        }
        store.delete(key);
        return raw;
      },
    ),
  };
});

const prismaMock = vi.hoisted(() => ({
  aiToolExecution: { create: vi.fn() },
  auditLog: { create: vi.fn() },
  aiInvocation: { create: vi.fn() },
  aiAgentConfig: { findUnique: vi.fn() },
  knowledgeDocument: { findMany: vi.fn() },
  wallet: { findUnique: vi.fn() },
  walletTopUp: { aggregate: vi.fn() },
  payoutTransaction: { aggregate: vi.fn() },
  contract: { findMany: vi.fn() },
  gig: { findMany: vi.fn() },
  gigOrder: { findMany: vi.fn() },
  job: { findMany: vi.fn() },
  proposal: { findMany: vi.fn() },
  dispute: { findMany: vi.fn() },
  kycRecord: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  aiConversationMeta: { upsert: vi.fn() },
}));

const chatMocks = vi.hoisted(() => ({
  createConversation: vi.fn(),
  sendMessage: vi.fn(),
}));

const escrowMocks = vi.hoisted(() => ({
  getUserTransactionMovements: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/lib/redis.js", () => ({ redis: redisMock }));
vi.mock("../src/modules/chat/chat.service.js", () => ({
  createConversation: chatMocks.createConversation,
  sendMessage: chatMocks.sendMessage,
}));
vi.mock("../src/modules/escrow/escrow.service.js", () => ({
  getUserTransactionMovements: escrowMocks.getUserTransactionMovements,
}));

import {
  getAgentTool,
  listAgentToolDescriptors,
  listAgentTools,
} from "../src/modules/agent/registry.js";
import {
  AgentToolError,
  executeAgentTool,
} from "../src/modules/agent/executor.js";
import {
  classifyAgentQuestion,
  parseEtbAmountMinor,
  parsePendingFeeAmount,
} from "../src/modules/agent/router.js";
import {
  formatEtbMinor,
  runAgentTurn,
} from "../src/modules/agent/service.js";
import type { AgentActor } from "../src/modules/agent/types.js";
import { env } from "../src/config/env.js";
import {
  clearAgentSession,
  loadAgentSession,
  saveAgentSession,
} from "../src/modules/agent/session.js";
import {
  buildTicketPreview,
  ticketPreviewHash,
} from "../src/modules/agent/ticketPreview.js";
import { detectEscalationTrigger } from "../src/modules/agent/escalation.js";
import {
  confirmTicket,
  prepareTicket,
  TicketConfirmationError,
} from "../src/modules/agent/tickets.js";

const actor: AgentActor = {
  userId: "user_member_1",
  role: "FREELANCER",
  isStaff: false,
};

beforeEach(() => {
  redisMock.store.clear();
  prismaMock.aiToolExecution.create.mockReset();
  prismaMock.aiToolExecution.create.mockResolvedValue({ id: "exec-1" });
  prismaMock.auditLog.create.mockReset();
  prismaMock.auditLog.create.mockResolvedValue({ id: "audit-1" });
  prismaMock.aiInvocation.create.mockReset();
  prismaMock.aiInvocation.create.mockResolvedValue({ id: "inv-1" });
  prismaMock.aiAgentConfig.findUnique.mockReset();
  prismaMock.aiAgentConfig.findUnique.mockResolvedValue(null);
  prismaMock.knowledgeDocument.findMany.mockReset();
  prismaMock.knowledgeDocument.findMany.mockResolvedValue([]);
  prismaMock.wallet.findUnique.mockReset();
  prismaMock.wallet.findUnique.mockResolvedValue({ balanceMinor: 125_050 });
  prismaMock.walletTopUp.aggregate.mockReset();
  prismaMock.walletTopUp.aggregate.mockResolvedValue({ _sum: { amountMinor: 1_000 } });
  prismaMock.payoutTransaction.aggregate.mockReset();
  prismaMock.payoutTransaction.aggregate.mockResolvedValue({ _sum: { amountMinor: 2_000 } });
  prismaMock.contract.findMany.mockReset();
  prismaMock.contract.findMany.mockResolvedValue([]);
  prismaMock.gig.findMany.mockReset();
  prismaMock.gig.findMany.mockResolvedValue([]);
  prismaMock.gigOrder.findMany.mockReset();
  prismaMock.gigOrder.findMany.mockResolvedValue([]);
  prismaMock.job.findMany.mockReset();
  prismaMock.job.findMany.mockResolvedValue([]);
  prismaMock.proposal.findMany.mockReset();
  prismaMock.proposal.findMany.mockResolvedValue([]);
  prismaMock.dispute.findMany.mockReset();
  prismaMock.dispute.findMany.mockResolvedValue([]);
  prismaMock.kycRecord.findUnique.mockReset();
  prismaMock.kycRecord.findUnique.mockResolvedValue(null);
  prismaMock.user.findUnique.mockReset();
  prismaMock.user.findUnique.mockResolvedValue({ id: actor.userId });
  prismaMock.aiConversationMeta.upsert.mockReset();
  prismaMock.aiConversationMeta.upsert.mockResolvedValue({});
  chatMocks.createConversation.mockReset();
  chatMocks.createConversation.mockResolvedValue({
    id: "conversation-1",
    subject: "my failed Telebirr payout",
  });
  chatMocks.sendMessage.mockReset();
  chatMocks.sendMessage.mockResolvedValue({
    id: "message-1",
    createdAt: new Date("2026-12-24T00:00:00.000Z"),
  });
  escrowMocks.getUserTransactionMovements.mockReset();
  escrowMocks.getUserTransactionMovements.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("agent tool registry", () => {
  it("lists only the code-registered read-only tools", () => {
    expect(listAgentToolDescriptors().map((tool) => tool.name)).toEqual([
      "account.profile_summary",
      "account.verification_status",
      "finance.fees.calculate",
      "finance.transactions",
      "finance.wallet_summary",
      "knowledge.search",
      "marketplace.contracts",
      "marketplace.gigs",
      "marketplace.job_orders",
      "marketplace.jobs",
      "marketplace.proposals",
      "support.dispute_status",
      "support.ticket.prepare",
    ]);
    expect(listAgentTools().every((tool) => tool.readOnly)).toBe(true);
    expect(getAgentTool("billing.issue_refund")).toBeNull();
    expect(getAgentTool("finance.wallet_summary")?.scope).toBe(
      "finance:wallet:read",
    );
  });
});

describe("agent deterministic router", () => {
  it("routes wallet balance questions to the wallet tool", () => {
    expect(classifyAgentQuestion("What is my wallet balance?")).toEqual({
      kind: "wallet_summary",
    });
    expect(classifyAgentQuestion("how much is in my wallet")).toEqual({
      kind: "wallet_summary",
    });
  });

  it("routes fee questions with an ETB amount to the fee calculator", () => {
    expect(
      classifyAgentQuestion("What would the fees be on a 10,000 ETB milestone?"),
    ).toEqual({ kind: "fee_calculation", amountMinor: 1_000_000 });
    expect(parseEtbAmountMinor("ETB 12,500.50")).toBe(1_250_050);
    expect(parseEtbAmountMinor("0 ETB")).toBeNull();
  });

  it("asks a clarification for a fee calculation without an amount", () => {
    expect(classifyAgentQuestion("How much will I receive after fees?")).toEqual({
      kind: "fee_clarification",
    });
    expect(parsePendingFeeAmount("10,000")).toBe(1_000_000);
    expect(parsePendingFeeAmount("ETB 12,500.50")).toBe(1_250_050);
    expect(parsePendingFeeAmount("about 10,000")).toBeNull();
  });

  it("keeps policy and how-to questions on the grounded policy path", () => {
    expect(classifyAgentQuestion("What are Yekis fees?")).toEqual({
      kind: "policy",
    });
    expect(classifyAgentQuestion("How do I top up my wallet?")).toEqual({
      kind: "policy",
    });
    expect(classifyAgentQuestion("How do contracts and milestones work?")).toEqual({
      kind: "policy",
    });
    expect(
      classifyAgentQuestion("How do I verify my identity with Fayda?"),
    ).toEqual({ kind: "policy" });
  });

  it("routes contract and verification questions to their read-only tools", () => {
    expect(classifyAgentQuestion("What is the status of my contract?")).toEqual({
      kind: "contract_status",
    });
    expect(classifyAgentQuestion("What is my KYC status?")).toEqual({
      kind: "verification_status",
    });
    expect(classifyAgentQuestion("Show me my recent transactions")).toEqual({
      kind: "transactions",
    });
    expect(classifyAgentQuestion("How complete is my profile?")).toEqual({
      kind: "profile_summary",
    });
    expect(classifyAgentQuestion("How do I update my profile?")).toEqual({
      kind: "policy",
    });
    expect(classifyAgentQuestion("How do transactions work?")).toEqual({
      kind: "policy",
    });
  });

  it("routes gigs, gig orders, jobs, proposals and disputes to their read tools", () => {
    expect(classifyAgentQuestion("Show me my gigs")).toEqual({ kind: "gigs" });
    expect(classifyAgentQuestion("What are my gig orders?")).toEqual({
      kind: "gig_orders",
    });
    expect(classifyAgentQuestion("What are my orders?")).toEqual({
      kind: "gig_orders",
    });
    expect(classifyAgentQuestion("Show me my job orders")).toEqual({
      kind: "gig_orders",
    });
    expect(classifyAgentQuestion("my job order status")).toEqual({
      kind: "gig_orders",
    });
    expect(classifyAgentQuestion("Show me my jobs")).toEqual({
      kind: "jobs",
    });
    expect(classifyAgentQuestion("Show me my job postings")).toEqual({
      kind: "jobs",
    });
    expect(classifyAgentQuestion("What jobs have I posted?")).toEqual({
      kind: "jobs",
    });
    expect(classifyAgentQuestion("Show me my proposals")).toEqual({
      kind: "proposals",
    });
    expect(classifyAgentQuestion("What is the status of my dispute?")).toEqual({
      kind: "dispute_status",
    });
    expect(classifyAgentQuestion("Do I have any disputes?")).toEqual({
      kind: "dispute_status",
    });
    expect(classifyAgentQuestion("How do gigs and proposals work?")).toEqual({
      kind: "policy",
    });
    expect(classifyAgentQuestion("What is a dispute?")).toEqual({
      kind: "policy",
    });
  });
});

describe("agent tool executor", () => {
  it("rejects a wallet tool call that tries to supply a userId", async () => {
    await expect(
      executeAgentTool(
        "finance.wallet_summary",
        { userId: "another_user" },
        actor,
      ),
    ).rejects.toMatchObject({ name: "AgentToolError", code: "INVALID_ARGUMENT" });
    expect(prismaMock.wallet.findUnique).not.toHaveBeenCalled();
  });

  it("calculates fees through the deterministic engine and records only a hash", async () => {
    const result = await executeAgentTool(
      "finance.fees.calculate",
      { amountMinor: 1_000_000 },
      actor,
    );
    const output = result.output as {
      grossAmountMinor: number;
      platformFeeFromFreelancerMinor: number;
      clientTotalChargeMinor: number;
      freelancerNetMinor: number;
      withholdingTaxMinor: number;
    };
    expect(output.grossAmountMinor).toBe(1_000_000);
    expect(output.withholdingTaxMinor).toBe(0);
    expect(output.freelancerNetMinor).toBeGreaterThan(0);
    expect(output.clientTotalChargeMinor).toBeGreaterThanOrEqual(1_000_000);
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]?.type).toBe("calculation");

    const data = prismaMock.aiToolExecution.create.mock.calls[0]?.[0]?.data;
    expect(data.toolName).toBe("finance.fees.calculate");
    expect(data.userId).toBe(actor.userId);
    expect(data.input).toHaveProperty("argumentHash");
    expect(data.input).not.toHaveProperty("amountMinor");
    expect(data.output).toEqual({ ok: true, evidenceCount: 1 });
    expect(prismaMock.auditLog.create.mock.calls[0]?.[0]?.data.eventType).toBe(
      "AI_AGENT_TOOL_INVOKED",
    );
  });

  it("rejects invalid arguments before calling the tool", async () => {
    await expect(
      executeAgentTool("finance.fees.calculate", { amountMinor: -1 }, actor),
    ).rejects.toBeInstanceOf(AgentToolError);
    expect(prismaMock.aiToolExecution.create).not.toHaveBeenCalled();
  });
});

describe("agent turn service", () => {
  it("answers a wallet question from the actor's own summary deterministically", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await runAgentTurn({
      question: "What is my wallet balance?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.answeredBy).toBe("deterministic");
    expect(response.intent).toBe("WALLET_SUMMARY");
    expect(response.toolsUsed).toEqual(["finance.wallet_summary"]);
    expect(response.answer).toContain("ETB 1,250.50");
    expect(response.answer).toContain("available balance is ETB 1,230.50");
    expect(response.evidence[0]).toMatchObject({
      ref: "E1",
      type: "account",
      key: "account:wallet.summary",
    });
    expect(response.limitations.join(" ")).toMatch(/cannot withdraw/i);
    expect(prismaMock.wallet.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: actor.userId } }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("explains a fee calculation with calculation evidence and a policy citation", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    let response: Awaited<ReturnType<typeof runAgentTurn>>;
    try {
      env.AI_RETRIEVAL_MODE = "lexical";
      response = await runAgentTurn({
        question: "What are the fees on 10,000 ETB?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
    } finally {
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("FEE_CALCULATION");
    expect(response.toolsUsed).toEqual([
      "finance.fees.calculate",
      "knowledge.search",
    ]);
    expect(response.evidence.some((item) => item.type === "calculation")).toBe(true);
    expect(response.evidence.some((item) => item.type === "policy")).toBe(true);
    expect(response.answer).toContain("ETB 10,000.00");
    expect(response.answer).toMatch(/withholding tax: not currently applied/i);
    expect(response.answer).not.toMatch(/(^|\n)\s*[-*]\s/);
    expect(response.answer).not.toContain("**");
    expect(response.limitations.join(" ")).toMatch(/cannot release escrow/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for the amount instead of guessing on a fee question", async () => {
    const response = await runAgentTurn({
      question: "How much will I receive after fees?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("clarification");
    expect(response.clarification?.question).toMatch(/amount in ETB/i);
    expect(response.toolsUsed).toEqual([]);
    expect(prismaMock.aiToolExecution.create).not.toHaveBeenCalled();
  });

  it("explains the member's own contract and milestone status with contract evidence", async () => {
    prismaMock.contract.findMany.mockResolvedValue([
      {
        id: "contract-1",
        clientId: "someone_else",
        freelancerId: actor.userId,
        status: "ACTIVE",
        clientAcceptedAt: new Date("2026-12-01T00:00:00.000Z"),
        freelancerAcceptedAt: new Date("2026-12-01T00:00:00.000Z"),
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        job: { title: "Landing page redesign" },
        milestones: [
          {
            id: "milestone-1",
            title: "Homepage design",
            amountMinor: 1_200_000,
            escrowState: "ESCROW_HELD",
            dueDate: new Date("2026-12-20T00:00:00.000Z"),
            submittedAt: null,
            autoReleaseAt: null,
            releasedAt: null,
          },
        ],
      },
    ]);
    const response = await runAgentTurn({
      question: "What is the status of my contract?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("CONTRACT_STATUS");
    expect(response.toolsUsed).toEqual(["marketplace.contracts"]);
    expect(response.evidence[0]).toMatchObject({
      type: "contract",
      key: "contract:contract-1",
      title: "Landing page redesign",
    });
    expect(response.answer).toContain("Landing page redesign");
    expect(response.answer).toContain("Active");
    expect(response.answer).toContain("Homepage design");
    expect(response.answer).toContain("ETB 12,000.00");
    expect(response.limitations.join(" ")).toMatch(/cannot sign/i);
    expect(prismaMock.contract.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ clientId: actor.userId }, { freelancerId: actor.userId }],
        },
      }),
    );
  });

  it("explains the member's own verification status with account evidence", async () => {
    prismaMock.kycRecord.findUnique.mockResolvedValue({
      tier: "TIER_1",
      status: "PENDING",
      nextReviewDueAt: null,
      rejectionReason: null,
      periodicReviewPending: false,
      documents: [{ documentType: "FAYDA" }],
    });
    const response = await runAgentTurn({
      question: "What is my KYC status?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("VERIFICATION_STATUS");
    expect(response.toolsUsed).toEqual(["account.verification_status"]);
    expect(response.evidence[0]).toMatchObject({
      type: "account",
      key: "account:verification.status",
    });
    expect(response.answer).toContain("Tier 1");
    expect(response.answer).toContain("Pending");
    expect(response.answer).toContain("Fayda");
    expect(response.limitations.join(" ")).toMatch(/cannot approve/i);
    expect(prismaMock.kycRecord.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: actor.userId } }),
    );
  });

  it("delegates public policy questions to the existing grounded answer", async () => {
    const originalProvider = env.AI_PROVIDER;
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_PROVIDER = "none";
      env.AI_RETRIEVAL_MODE = "lexical";
      const response = await runAgentTurn({
        question: "When does escrow release automatically?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      expect(response.status).toBe("answered");
      expect(response.answeredBy).toBe("knowledge");
      expect(response.evidence.every((item) => item.type === "policy")).toBe(true);
      expect(response.answer.length).toBeGreaterThan(20);
    } finally {
      env.AI_PROVIDER = originalProvider;
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });

  it("returns a limitation when the wallet read fails", async () => {
    prismaMock.wallet.findUnique.mockRejectedValue(new Error("database down"));
    const response = await runAgentTurn({
      question: "What is my wallet balance?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("limited");
    expect(response.toolsUsed).toEqual([]);
    expect(response.answer).toMatch(/could not read your wallet/i);
    expect(response.limitations[0]).toMatch(/No action was taken/);
  });

  it("formats minor units without floating-point arithmetic", () => {
    expect(formatEtbMinor(125_050)).toBe("ETB 1,250.50");
    expect(formatEtbMinor(0)).toBe("ETB 0.00");
  });

  it("carries a fee clarification into the next turn using the user-scoped session", async () => {
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_RETRIEVAL_MODE = "lexical";
      const first = await runAgentTurn({
        question: "How much will I receive after fees?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      expect(first.status).toBe("clarification");
      expect(first.sessionId).toBeTruthy();

      const second = await runAgentTurn({
        question: "10,000",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
        sessionId: first.sessionId,
      });
      expect(second.status).toBe("answered");
      expect(second.intent).toBe("FEE_CALCULATION");
      expect(second.toolsUsed).toContain("finance.fees.calculate");
      expect(second.answer).toContain("ETB 10,000.00");
      const key = [...redisMock.store.keys()].find((entry) =>
        entry.startsWith(`agent:session:web:${actor.userId}:`),
      );
      expect(key).toBeTruthy();
      const stored = JSON.parse(redisMock.store.get(key!) ?? "{}");
      expect(stored.pending).toBeNull();
      expect(stored.lastIntent).toBe("FEE_CALCULATION");
      expect(JSON.stringify(stored)).not.toContain("balanceMinor");
    } finally {
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });

  it("uses lastIntent to answer a fee follow-up such as 'what about 20,000?'", async () => {
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_RETRIEVAL_MODE = "lexical";
      const first = await runAgentTurn({
        question: "What are the fees on 10,000 ETB?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      expect(first.intent).toBe("FEE_CALCULATION");
      const followUp = await runAgentTurn({
        question: "what about 20,000?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
        sessionId: first.sessionId,
      });
      expect(followUp.intent).toBe("FEE_CALCULATION");
      expect(followUp.answer).toContain("ETB 20,000.00");
      expect(followUp.toolsUsed).toContain("finance.fees.calculate");
    } finally {
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });

  it("does not let another user read or answer from someone else's session", async () => {
    const originalProvider = env.AI_PROVIDER;
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_PROVIDER = "none";
      env.AI_RETRIEVAL_MODE = "lexical";
      const first = await runAgentTurn({
        question: "How much will I receive after fees?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      const otherUserTurn = await runAgentTurn({
        question: "10,000",
        userId: "user_member_2",
        role: actor.role,
        isStaff: false,
        sessionId: first.sessionId,
      });
      expect(otherUserTurn.intent).not.toBe("FEE_CALCULATION");
      expect(otherUserTurn.toolsUsed).not.toContain("finance.fees.calculate");
    } finally {
      env.AI_PROVIDER = originalProvider;
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });

  it("creates, loads and clears a session under the user-scoped Redis key", async () => {
    const state = {
      turns: [
        {
          role: "user" as const,
          text: "hello",
          at: "2026-12-24T00:00:00.000Z",
        },
      ],
      pending: null,
      lastIntent: "POLICY",
    };
    await saveAgentSession(actor.userId, "11111111-1111-4111-8111-111111111111", state);
    const loaded = await loadAgentSession(
      actor.userId,
      "11111111-1111-4111-8111-111111111111",
    );
    expect(loaded?.turns[0]?.text).toBe("hello");
    expect(
      await loadAgentSession("other_user", "11111111-1111-4111-8111-111111111111"),
    ).toBeNull();
    await clearAgentSession(actor.userId, "11111111-1111-4111-8111-111111111111");
    expect(
      await loadAgentSession(
        actor.userId,
        "11111111-1111-4111-8111-111111111111",
      ),
    ).toBeNull();
  });
});

describe("support ticket confirmation workflow", () => {
  it("builds an editable preview from the member's own words", () => {
    const preview = buildTicketPreview({
      question: "I need to open a support ticket about my failed Telebirr payout",
    });
    expect(preview.subject).toBe("my failed Telebirr payout");
    expect(preview.body).toContain("failed Telebirr payout");
    expect(preview.category).toBe("PAYMENT");
    expect(preview.urgency).toBe("NORMAL");
    expect(ticketPreviewHash(preview)).toMatch(/^[a-f0-9]{64}$/);
    const urgent = buildTicketPreview({
      question: "Please open a ticket for unauthorized access to my account",
    });
    expect(urgent.category).toBe("ACCOUNT");
    expect(urgent.urgency).toBe("HIGH");
  });

  it("returns a confirmation-required turn and stores a preview-bound confirmation", async () => {
    const response = await runAgentTurn({
      question: "Please open a support ticket about my failed Telebirr payout",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("confirmation_required");
    expect(response.intent).toBe("SUPPORT_TICKET");
    expect(response.toolsUsed).toEqual(["support.ticket.prepare"]);
    expect(response.ticket?.confirmationId).toBeTruthy();
    expect(response.ticket?.preview.subject).toBe("my failed Telebirr payout");
    expect(response.ticket?.preview.category).toBe("PAYMENT");
    const storedKey = `agent:confirm:ticket:${actor.userId}:${response.ticket!.confirmationId}`;
    const stored = JSON.parse(redisMock.store.get(storedKey) ?? "{}");
    expect(stored.tool).toBe("support.ticket.create");
    expect(stored.userId).toBe(actor.userId);
    expect(stored.previewHash).toBe(ticketPreviewHash(response.ticket!.preview));
    // Preparing a ticket is not creating one.
    expect(chatMocks.createConversation).not.toHaveBeenCalled();
    expect(chatMocks.sendMessage).not.toHaveBeenCalled();
  });

  it("creates a ticket only after confirming the exact preview, with a support origin", async () => {
    const issued = await prepareTicket(actor, {
      question: "Please open a support ticket about my failed Telebirr payout",
    });
    const result = await confirmTicket(actor, {
      confirmationId: issued.confirmationId,
      ...issued.preview,
    });
    expect(result.conversationId).toBe("conversation-1");
    expect(result.alreadyConfirmed).toBe(false);
    expect(chatMocks.createConversation).toHaveBeenCalledWith({
      userId: actor.userId,
      subject: issued.preview.subject,
    });
    expect(chatMocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conversation-1",
        userId: actor.userId,
        origin: "AI_PREPARED_CONFIRMED",
      }),
    );
    expect(chatMocks.sendMessage.mock.calls[0]?.[0]?.body).toContain(
      "AI-prepared summary — confirmed by the member:",
    );
    expect(prismaMock.aiConversationMeta.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { conversationId: "conversation-1" },
        create: expect.objectContaining({ tags: ["ai-prepared"] }),
      }),
    );
    expect(
      prismaMock.auditLog.create.mock.calls.some(
        (call) => call[0]?.data?.eventType === "AI_SUPPORT_TICKET_CREATED",
      ),
    ).toBe(true);

    // Replaying the same confirmation returns the existing ticket without a
    // second conversation.
    const replay = await confirmTicket(actor, {
      confirmationId: issued.confirmationId,
      ...issued.preview,
    });
    expect(replay.alreadyConfirmed).toBe(true);
    expect(replay.conversationId).toBe(result.conversationId);
    expect(chatMocks.createConversation).toHaveBeenCalledTimes(1);
  });

  it("rejects a changed preview without consuming the confirmation", async () => {
    const issued = await prepareTicket(actor, {
      question: "Please open a support ticket about my failed Telebirr payout",
    });
    await expect(
      confirmTicket(actor, {
        confirmationId: issued.confirmationId,
        subject: issued.preview.subject,
        body: "A completely different issue I did not preview",
        category: issued.preview.category,
      }),
    ).rejects.toMatchObject({
      code: "PREVIEW_CHANGED",
    });
    expect(chatMocks.createConversation).not.toHaveBeenCalled();
    const accepted = await confirmTicket(actor, {
      confirmationId: issued.confirmationId,
      ...issued.preview,
    });
    expect(accepted.alreadyConfirmed).toBe(false);
  });

  it("rejects a missing or expired confirmation", async () => {
    await expect(
      confirmTicket(actor, {
        confirmationId: "22222222-2222-4222-8222-222222222222",
        subject: "Something",
        body: "Nothing was confirmed for this id",
        category: "GENERAL",
      }),
    ).rejects.toMatchObject({ code: "EXPIRED" });
  });
});

describe("transactions, escalation and citation metadata", () => {
  it("answers a profile-summary question from the member's own profile facts", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      role: "FREELANCER",
      languagePreference: "en",
      timezone: "Africa/Addis_Ababa",
      profileVisibility: "PUBLIC",
      profileCompleteness: 80,
      isAvailableForWork: true,
      totalJobsCompleted: 3,
      totalJobsPosted: 0,
      ratingAverage: 4.5,
      ratingCount: 2,
      primarySkill: { nameEn: "Web Development" },
    });
    const response = await runAgentTurn({
      question: "How complete is my profile?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("PROFILE_SUMMARY");
    expect(response.toolsUsed).toEqual(["account.profile_summary"]);
    expect(response.answer).toContain("80% complete");
    expect(response.answer).toContain("Web Development");
    expect(response.answer).toContain("4.5");
    expect(response.evidence[0]).toMatchObject({
      type: "account",
      key: "account:profile.summary",
    });
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: actor.userId } }),
    );
  });

  it("answers recent transactions from the member's own movements", async () => {
    escrowMocks.getUserTransactionMovements.mockResolvedValue([
      {
        id: "m-1",
        date: "2026-12-23T10:00:00.000Z",
        title: "Top-up",
        description: "Avoid leaking this description",
        category: "TOP_UP",
        direction: "IN",
        amountMinor: 50_000,
        feeMinor: 0,
        netAmountMinor: 50_000,
        currency: "ETB",
        status: "COMPLETED",
        paymentRail: "TELEBIRR",
        contractTitle: null,
        milestoneTitle: null,
        counterpartyName: "Do not expose",
        accountIdentifier: "0912345678",
      },
    ]);
    const response = await runAgentTurn({
      question: "Show me my recent transactions",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("TRANSACTIONS");
    expect(response.toolsUsed).toEqual(["finance.transactions"]);
    expect(response.answer).toContain("+ETB 500.00");
    expect(response.answer).toContain("Top up");
    expect(response.evidence[0]?.type).toBe("finance");
    expect(JSON.stringify(response)).not.toContain("Do not expose");
    expect(JSON.stringify(response)).not.toContain("0912345678");
    expect(escrowMocks.getUserTransactionMovements).toHaveBeenCalledWith(
      actor.userId,
    );
  });

  it("detects deterministic escalation signals but not how-to questions", () => {
    expect(
      detectEscalationTrigger("My payout has not arrived yet"),
    ).toMatchObject({ kind: "MISSING_MONEY" });
    expect(
      detectEscalationTrigger("My account is locked and I did not request that"),
    ).toMatchObject({ kind: "ACCOUNT_LOCKED" });
    expect(
      detectEscalationTrigger("How do I withdraw my money?"),
    ).toBeNull();
    expect(
      detectEscalationTrigger("What is a dispute?"),
    ).toBeNull();
  });

  it("offers a confirmation-required support ticket with a high-risk policy answer", async () => {
    const originalProvider = env.AI_PROVIDER;
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_PROVIDER = "none";
      env.AI_RETRIEVAL_MODE = "lexical";
      const response = await runAgentTurn({
        question: "My payout has not arrived yet",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      expect(response.status).toBe("answered");
      expect(response.ticket?.confirmationId).toBeTruthy();
      expect(response.ticket?.preview.category).toBe("PAYMENT");
      expect(response.toolsUsed).toContain("support.ticket.prepare");
      expect(response.steps.join(" ")).toMatch(/support ticket/i);
      expect(response.limitations.join(" ")).toMatch(/cannot/i);
      expect(
        redisMock.store.has(
          `agent:confirm:ticket:${actor.userId}:${response.ticket!.confirmationId}`,
        ),
      ).toBe(true);
    } finally {
      env.AI_PROVIDER = originalProvider;
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });

  it("returns citation provenance metadata from the deterministic policy answer", async () => {
    const originalProvider = env.AI_PROVIDER;
    const originalRetrieval = env.AI_RETRIEVAL_MODE;
    try {
      env.AI_PROVIDER = "none";
      env.AI_RETRIEVAL_MODE = "lexical";
      const response = await runAgentTurn({
        question: "When does escrow release automatically?",
        userId: actor.userId,
        role: actor.role,
        isStaff: false,
      });
      expect(response.evidence[0]).toMatchObject({
        type: "policy",
        articleId: expect.any(String),
      });
      expect(response.evidence.some((item) => item.articleId === "auto-release")).toBe(true);
    } finally {
      env.AI_PROVIDER = originalProvider;
      env.AI_RETRIEVAL_MODE = originalRetrieval;
    }
  });
});

describe("marketplace and dispute read tools", () => {
  it("answers with the member's own gigs, package prices and order count", async () => {
    prismaMock.gig.findMany.mockResolvedValue([
      {
        id: "gig-1",
        title: "Landing page design",
        category: "WEB_APP_DEVELOPMENT",
        status: "ACTIVE",
        ratingAverage: 4.8,
        ratingCount: 3,
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        packages: [
          {
            tier: "BASIC",
            title: "Basic",
            priceMinor: 500_000,
            deliveryDays: 3,
          },
        ],
        _count: { orders: 4 },
      },
    ]);
    const response = await runAgentTurn({
      question: "Show me my gigs",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("GIG_SUMMARY");
    expect(response.toolsUsed).toEqual(["marketplace.gigs"]);
    expect(response.answer).toContain("Landing page design");
    expect(response.answer).toContain("Active");
    expect(response.answer).toContain("ETB 5,000.00");
    expect(response.answer).toContain("4 orders");
    expect(response.evidence[0]).toMatchObject({
      type: "gig",
      key: "gig:gig-1",
    });
    expect(response.limitations.join(" ")).toMatch(/cannot publish/i);
    expect(prismaMock.gig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { freelancerId: actor.userId },
      }),
    );
  });

  it("answers gig orders from both the buyer and seller side without counterparties", async () => {
    prismaMock.gigOrder.findMany
      .mockResolvedValueOnce([
        {
          id: "order-1",
          status: "WORK_IN_PROGRESS",
          escrowState: "ESCROW_HELD",
          totalChargeMinor: 750_000,
          revisionStatus: "NONE",
          revisionsUsed: 0,
          createdAt: new Date("2026-12-21T00:00:00.000Z"),
          submittedAt: null,
          autoReleaseAt: null,
          releasedAt: null,
          gig: { title: "Logo design" },
          package: { title: "Standard" },
          dispute: null,
          review: null,
        },
      ])
      .mockResolvedValueOnce([]);
    const response = await runAgentTurn({
      question: "What are my gig orders?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("GIG_ORDERS");
    expect(response.toolsUsed).toEqual(["marketplace.job_orders"]);
    expect(response.answer).toContain("Logo design (Standard)");
    expect(response.answer).toContain("as buyer");
    expect(response.answer).toContain("ETB 7,500.00");
    expect(response.evidence[0]).toMatchObject({
      type: "gig_order",
      key: "gig_order:order-1",
    });
    expect(prismaMock.gigOrder.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { clientId: actor.userId } }),
    );
    expect(prismaMock.gigOrder.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { gig: { freelancerId: actor.userId } },
      }),
    );
  });

  it("answers the member's own job postings with budget and proposal count", async () => {
    prismaMock.job.findMany.mockResolvedValue([
      {
        id: "job-1",
        title: "Website redesign",
        category: "WEB_APP_DEVELOPMENT",
        status: "OPEN",
        budgetMinMinor: 100_000,
        budgetMaxMinor: 200_000,
        deadline: new Date("2027-01-10T00:00:00.000Z"),
        createdAt: new Date("2026-12-19T00:00:00.000Z"),
        _count: { proposals: 2 },
        contract: null,
      },
    ]);
    const response = await runAgentTurn({
      question: "Show me my job postings",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("JOB_POSTINGS");
    expect(response.toolsUsed).toEqual(["marketplace.jobs"]);
    expect(response.answer).toContain("Website redesign");
    expect(response.answer).toContain("ETB 1,000.00");
    expect(response.answer).toContain("2 proposals");
    expect(response.answer).toContain("deadline 2027-01-10");
    expect(response.evidence[0]).toMatchObject({
      type: "job",
      key: "job:job-1",
    });
    expect(prismaMock.job.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: actor.userId },
      }),
    );
  });

  it("answers the member's own submitted proposals", async () => {
    prismaMock.proposal.findMany.mockResolvedValue([
      {
        id: "proposal-1",
        status: "SHORTLISTED",
        quotedAmountMinor: 450_000,
        estimatedDays: 5,
        createdAt: new Date("2026-12-18T00:00:00.000Z"),
        job: {
          title: "Mobile app",
          status: "OPEN",
          contract: null,
        },
      },
    ]);
    const response = await runAgentTurn({
      question: "Show me my proposals",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("PROPOSALS");
    expect(response.toolsUsed).toEqual(["marketplace.proposals"]);
    expect(response.answer).toContain("Mobile app");
    expect(response.answer).toContain("Shortlisted");
    expect(response.answer).toContain("ETB 4,500.00");
    expect(response.answer).toContain("5 estimated days");
    expect(response.answer).toContain("job Open");
    expect(response.evidence[0]).toMatchObject({
      type: "proposal",
      key: "proposal:proposal-1",
    });
    expect(prismaMock.proposal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { freelancerId: actor.userId },
      }),
    );
  });

  it("answers the member's own dispute stage without evidence or free text", async () => {
    prismaMock.dispute.findMany.mockResolvedValue([
      {
        id: "dispute-1",
        category: "NON_DELIVERY",
        stage: "STAGE_1_NEGOTIATION",
        resolutionOutcome: null,
        createdAt: new Date("2026-12-22T00:00:00.000Z"),
        updatedAt: new Date("2026-12-22T00:00:00.000Z"),
        resolvedAt: null,
        negotiationDeadlineAt: new Date("2027-01-03T00:00:00.000Z"),
        mediationDeadlineAt: null,
        assignedMediatorStaffId: null,
        contract: { job: { title: "Landing page redesign" } },
        gigOrder: null,
      },
    ]);
    const response = await runAgentTurn({
      question: "What is the status of my dispute?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    expect(response.status).toBe("answered");
    expect(response.intent).toBe("DISPUTE_STATUS");
    expect(response.toolsUsed).toEqual(["support.dispute_status"]);
    expect(response.answer).toContain("Landing page redesign");
    expect(response.answer).toContain("Stage 1 negotiation");
    expect(response.answer).toContain("Non delivery");
    expect(response.answer).toContain("Negotiation deadline: 2027-01-03");
    expect(response.answer).toMatch(/direct negotiation/i);
    expect(response.evidence[0]).toMatchObject({
      type: "dispute",
      key: "dispute:dispute-1",
    });
    expect(response.limitations.join(" ")).toMatch(/cannot submit evidence/i);
    expect(prismaMock.dispute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              contract: {
                OR: [{ clientId: actor.userId }, { freelancerId: actor.userId }],
              },
            },
            {
              gigOrder: {
                OR: [
                  { clientId: actor.userId },
                  { gig: { freelancerId: actor.userId } },
                ],
              },
            },
          ],
        },
      }),
    );
  });
});
