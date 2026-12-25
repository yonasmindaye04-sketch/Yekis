import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { executeAgentTool } from "../src/modules/agent/executor.js";
import { clearAgentSession } from "../src/modules/agent/session.js";
import { runAgentTurn } from "../src/modules/agent/service.js";
import type { AgentActor } from "../src/modules/agent/types.js";

/**
 * Real-Postgres coverage for the marketplace and dispute read tools.
 *
 * The unit suite proves the answer templates and the router against mocks.
 * This suite proves the ownership predicates against the actual schema: two
 * members each get rows, and each tool must return only the signed-in actor's
 * rows without any of the free-text/attachment fields the projection omits.
 * Redis is real too, because runAgentTurn persists its short-lived session.
 */

const STAMP = randomUUID().slice(0, 8);
const userIds: string[] = [];
const gigIds: string[] = [];
const jobIds: string[] = [];
const contractIds: string[] = [];
const disputeIds: string[] = [];
const sessionIds: Array<{ userId: string; sessionId: string }> = [];

function uniquePhone(): string {
  return `+2519${String(randomInt(10_000_000, 100_000_000))}`;
}

async function makeUser(label: string, role: "CLIENT" | "FREELANCER") {
  const token = randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: {
      email: `agent-it-${label}-${token}@test.et`,
      phone: uniquePhone(),
      passwordHash: "integration-test-not-a-password-hash",
      role,
      displayName: `Agent IT ${label}`,
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  userIds.push(user.id);
  return user;
}

function actorFor(user: { id: string; role: string }): AgentActor {
  return { userId: user.id, role: user.role, isStaff: false };
}

let actor: AgentActor;
let other: AgentActor;
let actorGigId: string;
let otherGigId: string;
let actorJobId: string;
let otherJobId: string;
let actorBuyerOrderId: string;
let actorSellerOrderId: string;
let unrelatedOrderId: string;
let actorProposalId: string;
let actorDisputeId: string;

beforeAll(async () => {
  const actorUser = await makeUser("actor", "FREELANCER");
  const otherUser = await makeUser("other", "CLIENT");
  const thirdUser = await makeUser("third", "FREELANCER");
  actor = actorFor(actorUser);
  other = actorFor(otherUser);

  const deadline = new Date(Date.now() + 14 * 86_400_000);

  // --- Gigs and packages -------------------------------------------------
  const gigData = (freelancerId: string, title: string) => ({
    freelancerId,
    title,
    category: "WEB_APP_DEVELOPMENT" as const,
    description: `SECRET_GIG_DESCRIPTION ${title}`,
    tags: [],
    requirements: [{ secret: "SECRET_GIG_REQUIREMENT" }],
    mediaUrls: [],
    status: "ACTIVE" as const,
  });
  const actorGig = await prisma.gig.create({
    data: gigData(actorUser.id, `Actor gig ${STAMP}`),
  });
  const otherGig = await prisma.gig.create({
    data: gigData(otherUser.id, `Other gig ${STAMP}`),
  });
  const thirdGig = await prisma.gig.create({
    data: gigData(thirdUser.id, `Third gig ${STAMP}`),
  });
  gigIds.push(actorGig.id, otherGig.id, thirdGig.id);
  actorGigId = actorGig.id;
  otherGigId = otherGig.id;

  const packageData = (gigId: string, title: string, priceMinor: number) => ({
    gigId,
    tier: "BASIC" as const,
    title,
    description: "SECRET_PACKAGE_DESCRIPTION",
    deliveryDays: 3,
    priceMinor,
  });
  const actorPackage = await prisma.gigPackage.create({
    data: packageData(actorGig.id, "Actor basic", 500_000),
  });
  const otherPackage = await prisma.gigPackage.create({
    data: packageData(otherGig.id, "Other basic", 600_000),
  });
  const thirdPackage = await prisma.gigPackage.create({
    data: packageData(thirdGig.id, "Third basic", 700_000),
  });

  const order = (clientId: string, gigId: string, packageId: string) =>
    prisma.gigOrder.create({
      data: {
        clientId,
        gigId,
        packageId,
        totalChargeMinor: 500_000,
        status: "WORK_IN_PROGRESS",
        escrowState: "ESCROW_HELD",
        requirementsAnswer: { secret: "SECRET_REQUIREMENT_ANSWER" },
        deliverableUrl: "https://example.invalid/SECRET_DELIVERABLE",
        revisionRequestNote: "SECRET_REVISION_NOTE",
      },
    });
  // The actor buys on the other member's gig...
  const actorBuyerOrder = await order(actorUser.id, otherGig.id, otherPackage.id);
  // ...and sells on their own gig.
  const actorSellerOrder = await order(otherUser.id, actorGig.id, actorPackage.id);
  // An order between the other two members must never appear for the actor.
  const unrelatedOrder = await order(otherUser.id, thirdGig.id, thirdPackage.id);
  actorBuyerOrderId = actorBuyerOrder.id;
  actorSellerOrderId = actorSellerOrder.id;
  unrelatedOrderId = unrelatedOrder.id;

  // --- Jobs, proposals and contracts ------------------------------------
  const jobData = (clientId: string, title: string) => ({
    clientId,
    title,
    category: "WEB_APP_DEVELOPMENT" as const,
    description: `SECRET_JOB_DESCRIPTION ${title}`,
    budgetMinMinor: 100_000,
    budgetMaxMinor: 200_000,
    deadline,
    proposedMilestones: [{ secret: "SECRET_MILESTONE_PLAN" }],
    screeningQuestions: ["SECRET_SCREENING_QUESTION"],
  });
  const actorJob = await prisma.job.create({
    data: jobData(actorUser.id, `Actor job ${STAMP}`),
  });
  const otherJob = await prisma.job.create({
    data: jobData(otherUser.id, `Other job ${STAMP}`),
  });
  const otherJobForContract = await prisma.job.create({
    data: jobData(otherUser.id, `Other contract job ${STAMP}`),
  });
  jobIds.push(actorJob.id, otherJob.id, otherJobForContract.id);
  actorJobId = actorJob.id;
  otherJobId = otherJob.id;

  const proposalData = (
    jobId: string,
    freelancerId: string,
    amountMinor: number,
  ) => ({
    jobId,
    freelancerId,
    coverLetter: "SECRET_COVER_LETTER",
    quotedAmountMinor: amountMinor,
    estimatedDays: 5,
    milestoneBreakdown: [{ secret: "SECRET_PROPOSAL_BREAKDOWN" }],
    screeningAnswers: { secret: "SECRET_SCREENING_ANSWER" },
    attachmentPaths: ["proposals/SECRET_ATTACHMENT.pdf"],
    status: "SUBMITTED" as const,
  });
  const actorProposal = await prisma.proposal.create({
    data: proposalData(otherJob.id, actorUser.id, 150_000),
  });
  await prisma.proposal.create({
    data: proposalData(actorJob.id, otherUser.id, 160_000),
  });
  actorProposalId = actorProposal.id;

  const contractData = (
    jobId: string,
    clientId: string,
    freelancerId: string,
  ) => ({
    jobId,
    clientId,
    freelancerId,
    templateVersion: "integration-test",
    documentStoragePath: "contracts/SECRET_CONTRACT.pdf",
    status: "ACTIVE" as const,
  });
  const actorContract = await prisma.contract.create({
    data: contractData(actorJob.id, actorUser.id, otherUser.id),
  });
  const otherContract = await prisma.contract.create({
    data: contractData(otherJobForContract.id, otherUser.id, thirdUser.id),
  });
  contractIds.push(actorContract.id, otherContract.id);

  // --- Disputes ---------------------------------------------------------
  const actorDispute = await prisma.dispute.create({
    data: {
      contractId: actorContract.id,
      category: "NON_DELIVERY",
      stage: "STAGE_1_NEGOTIATION",
      raisedByUserId: actorUser.id,
      description: "SECRET_DISPUTE_DESCRIPTION",
      negotiationDeadlineAt: deadline,
      mediatorRecommendation: "SECRET_MEDIATOR_NOTE",
      awardReferenceNumber: "SECRET_AWARD_REFERENCE",
    },
  });
  const otherDispute = await prisma.dispute.create({
    data: {
      contractId: otherContract.id,
      category: "QUALITY_ISSUE",
      stage: "STAGE_3_MEDIATION",
      raisedByUserId: otherUser.id,
      description: "SECRET_OTHER_DISPUTE_DESCRIPTION",
      mediationDeadlineAt: deadline,
      mediatorRecommendation: "SECRET_OTHER_MEDIATOR_NOTE",
    },
  });
  disputeIds.push(actorDispute.id, otherDispute.id);
  actorDisputeId = actorDispute.id;
  await prisma.disputeEvidence.create({
    data: {
      disputeId: actorDispute.id,
      submittedByUserId: actorUser.id,
      statement: "SECRET_EVIDENCE_STATEMENT",
    },
  });
});

async function cleanup() {
  const disputeRows = disputeIds.splice(0);
  const contractRows = contractIds.splice(0);
  const jobRows = jobIds.splice(0);
  const gigRows = gigIds.splice(0);
  const users = userIds.splice(0);
  const sessions = sessionIds.splice(0);

  for (const session of sessions) {
    await clearAgentSession(session.userId, session.sessionId).catch(() => undefined);
  }
  if (users.length > 0) {
    await prisma.aiToolExecution.deleteMany({ where: { userId: { in: users } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: users } } });
    await prisma.aiInvocation.deleteMany({ where: { userId: { in: users } } });
    await prisma.notification.deleteMany({ where: { userId: { in: users } } });
  }
  if (disputeRows.length > 0) {
    await prisma.disputeEvidence.deleteMany({
      where: { disputeId: { in: disputeRows } },
    });
    await prisma.dispute.deleteMany({ where: { id: { in: disputeRows } } });
  }
  if (users.length > 0) {
    // Disputes may also be matched through a party's raisedByUserId.
    await prisma.dispute.deleteMany({
      where: { raisedByUserId: { in: users } },
    });
  }
  if (contractRows.length > 0) {
    await prisma.milestone.deleteMany({
      where: { contractId: { in: contractRows } },
    });
    await prisma.contract.deleteMany({ where: { id: { in: contractRows } } });
  }
  if (jobRows.length > 0) {
    await prisma.proposal.deleteMany({ where: { jobId: { in: jobRows } } });
  }
  if (users.length > 0) {
    await prisma.proposal.deleteMany({
      where: { freelancerId: { in: users } },
    });
  }
  if (jobRows.length > 0) {
    await prisma.job.deleteMany({ where: { id: { in: jobRows } } });
  }
  if (gigRows.length > 0) {
    await prisma.gigOrder.deleteMany({ where: { gigId: { in: gigRows } } });
    await prisma.gigPackage.deleteMany({ where: { gigId: { in: gigRows } } });
    await prisma.gig.deleteMany({ where: { id: { in: gigRows } } });
  }
  if (users.length > 0) {
    await prisma.gigOrder.deleteMany({ where: { clientId: { in: users } } });
    await prisma.gig.deleteMany({ where: { freelancerId: { in: users } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
}

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("agent read tools against real Postgres", () => {
  it("returns only the actor's gigs, orders, jobs, proposals and dispute", async () => {
    const gigs = await executeAgentTool("marketplace.gigs", {}, actor);
    const gigIdsOut = (gigs.output as { gigs: Array<{ id: string }> }).gigs.map(
      (gig) => gig.id,
    );
    expect(gigIdsOut).toEqual([actorGigId]);

    const orders = await executeAgentTool("marketplace.job_orders", {}, actor);
    const orderIds = (
      orders.output as { orders: Array<{ id: string }> }
    ).orders.map((order) => order.id);
    expect(orderIds.sort()).toEqual([actorBuyerOrderId, actorSellerOrderId].sort());
    expect(orderIds).not.toContain(unrelatedOrderId);

    const jobs = await executeAgentTool("marketplace.jobs", {}, actor);
    expect(
      (jobs.output as { jobs: Array<{ id: string }> }).jobs.map((job) => job.id),
    ).toEqual([actorJobId]);
    expect((jobs.output as { jobs: Array<{ id: string }> }).jobs[0]?.id).not.toBe(
      otherJobId,
    );

    const proposals = await executeAgentTool("marketplace.proposals", {}, actor);
    expect(
      (proposals.output as { proposals: Array<{ id: string }> }).proposals.map(
        (proposal) => proposal.id,
      ),
    ).toEqual([actorProposalId]);

    const disputes = await executeAgentTool("support.dispute_status", {}, actor);
    expect(
      (disputes.output as { disputes: Array<{ id: string }> }).disputes.map(
        (dispute) => dispute.id,
      ),
    ).toEqual([actorDisputeId]);
  });

  it("never projects free text, attachments, evidence or counterparties", async () => {
    const outputs = await Promise.all([
      executeAgentTool("marketplace.gigs", {}, actor),
      executeAgentTool("marketplace.job_orders", {}, actor),
      executeAgentTool("marketplace.jobs", {}, actor),
      executeAgentTool("marketplace.proposals", {}, actor),
      executeAgentTool("support.dispute_status", {}, actor),
    ]);
    const serialized = JSON.stringify(outputs.map((execution) => execution.output));
    expect(serialized).not.toContain("SECRET_");
    expect(serialized).not.toContain("Agent IT");
  });

  it("records one tool execution and audit event per call for the actor", async () => {
    const toolNames = [
      "marketplace.gigs",
      "marketplace.job_orders",
      "marketplace.jobs",
      "marketplace.proposals",
      "support.dispute_status",
    ];
    const executions = await prisma.aiToolExecution.findMany({
      where: { userId: actor.userId, toolName: { in: toolNames } },
      select: { toolName: true, userId: true, status: true },
    });
    expect(new Set(executions.map((execution) => execution.toolName))).toEqual(
      new Set(toolNames),
    );
    expect(executions.every((execution) => execution.status === "success")).toBe(true);

    const audits = await prisma.auditLog.findMany({
      where: { userId: actor.userId, eventType: "AI_AGENT_TOOL_INVOKED" },
      select: { metadata: true },
    });
    expect(audits.length).toBeGreaterThanOrEqual(toolNames.length);
  });

  it("runs the deterministic turn from the actor's own rows and isolates another member", async () => {
    const actorTurn = await runAgentTurn({
      question: "Show me my gigs",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    if (actorTurn.sessionId) {
      sessionIds.push({ userId: actor.userId, sessionId: actorTurn.sessionId });
    }
    expect(actorTurn.intent).toBe("GIG_SUMMARY");
    expect(actorTurn.toolsUsed).toEqual(["marketplace.gigs"]);
    expect(actorTurn.answer).toContain(`Actor gig ${STAMP}`);
    expect(actorTurn.answer).not.toContain(`Other gig ${STAMP}`);

    const otherTurn = await runAgentTurn({
      question: "Show me my gigs",
      userId: other.userId,
      role: other.role,
      isStaff: false,
    });
    if (otherTurn.sessionId) {
      sessionIds.push({ userId: other.userId, sessionId: otherTurn.sessionId });
    }
    expect(otherTurn.answer).toContain(`Other gig ${STAMP}`);
    expect(otherTurn.answer).not.toContain(`Actor gig ${STAMP}`);

    const actorDisputeTurn = await runAgentTurn({
      question: "What is the status of my dispute?",
      userId: actor.userId,
      role: actor.role,
      isStaff: false,
    });
    if (actorDisputeTurn.sessionId) {
      sessionIds.push({
        userId: actor.userId,
        sessionId: actorDisputeTurn.sessionId,
      });
    }
    expect(actorDisputeTurn.intent).toBe("DISPUTE_STATUS");
    expect(actorDisputeTurn.answer).toContain(`Actor job ${STAMP}`);
    expect(actorDisputeTurn.answer).toContain("Stage 1 negotiation");
    expect(actorDisputeTurn.answer).not.toContain("SECRET_");
  });
});
