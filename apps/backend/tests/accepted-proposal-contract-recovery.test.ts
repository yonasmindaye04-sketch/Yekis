import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/lib/password.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";

/**
 * Regression cover for the report "it says Accepted but the Service Agreement
 * does not show anywhere".
 *
 * The accept transaction flips the proposal and the job, then creates the
 * contract *outside* it (PDF rendering and object-store upload must not hold a
 * DB transaction open). When either of those steps threw, no Contract row was
 * ever written — and the Contracts page lists Contract rows, so the accepted
 * proposal was invisible on both sides with no way to repair it.
 *
 * These tests drive that failure on purpose and assert the three recovery
 * paths: the contract is created anyway, the PDF is regenerated on download,
 * and an acceptance already stranded in the database is healed on read.
 */
const mocks = vi.hoisted(() => ({
  uploadContractDocument: vi.fn(),
  contractDocumentExists: vi.fn(),
  notificationAdd: vi.fn().mockResolvedValue({ id: "notification-1" }),
}));

vi.mock("../src/modules/contracts/contractStorage.js", () => ({
  newContractDocumentKey: (jobId: string) =>
    `contracts/${jobId}/service-agreement-test.pdf`,
  contractDocumentExists: mocks.contractDocumentExists,
  uploadContractDocument: mocks.uploadContractDocument,
}));

vi.mock("../src/queue/queues.js", () => ({
  autoReleaseQueue: {
    add: vi.fn().mockResolvedValue({ id: "job-1" }),
    remove: vi.fn().mockResolvedValue(true),
  },
  notificationQueue: { add: mocks.notificationAdd },
  kycRefreshQueue: { add: vi.fn().mockResolvedValue({ id: "kyc-1" }) },
  reviewRevealQueue: { add: vi.fn().mockResolvedValue({ id: "review-1" }) },
  featuredRefreshQueue: { add: vi.fn().mockResolvedValue({ id: "featured-1" }) },
  paymentReconcileQueue: { add: vi.fn().mockResolvedValue({ id: "payment-1" }) },
  tmsScanQueue: { add: vi.fn().mockResolvedValue({ id: "tms-1" }) },
  gigAutoReleaseQueue: {
    add: vi.fn().mockResolvedValue({ id: "gig-release-1" }),
    remove: vi.fn().mockResolvedValue(true),
  },
  auditPurgeQueue: { add: vi.fn().mockResolvedValue({ id: "audit-1" }) },
  telegramBroadcastQueue: { add: vi.fn().mockResolvedValue({ id: "broadcast-1" }) },
  withholdingRemittanceQueue: { add: vi.fn().mockResolvedValue({ id: "withhold-1" }) },
  pushReminderQueue: { add: vi.fn().mockResolvedValue({ id: "push-1" }) },
}));

const app = buildApp();

const STAMP = Date.now();
const VERIFIED_AT = new Date();
const MILESTONE_DUE = new Date(Date.now() + 10 * 86400 * 1000)
  .toISOString()
  .slice(0, 10);

let clientId = "";
let freelancerId = "";
let clientToken = "";
let freelancerToken = "";
let jobId = "";
let proposalId = "";
let contractId = "";
let strandedJobId = "";
let strandedProposalId = "";
let fallbackJobId = "";
let fallbackProposalId = "";

async function makeUser(
  email: string,
  phone: string,
  role: "CLIENT" | "FREELANCER",
  pwHash: string,
) {
  const user = await prisma.user.create({
    data: {
      email,
      phone,
      passwordHash: pwHash,
      role,
      emailVerifiedAt: VERIFIED_AT,
      phoneVerifiedAt: VERIFIED_AT,
    },
  });
  await prisma.kycRecord.create({
    data: { userId: user.id, status: "VERIFIED", tier: "TIER_1" },
  });
  const session = await createAuthTokens(
    {
      id: user.id,
      role: user.role,
      ucid: user.ucid,
      sessionVersion: user.sessionVersion,
    },
    ["pwd"],
  );
  return { id: user.id, token: session.accessToken };
}

async function makeJob(title: string) {
  const job = await prisma.job.create({
    data: {
      clientId,
      title,
      description:
        "A brief used to verify that accepting a proposal always produces the Service Agreement the member is told to sign.",
      category: "WEB_APP_DEVELOPMENT",
      budgetMinMinor: 300000,
      budgetMaxMinor: 600000,
      proposedMilestones: [],
      deadline: new Date(Date.now() + 14 * 86400 * 1000),
      status: "OPEN",
    },
  });
  return job.id;
}

function milestonePlan() {
  return [
    {
      title: "Design and build",
      amount: { amountMinor: 500000, currency: "ETB" },
      dueDate: MILESTONE_DUE,
    },
  ];
}

async function makeProposal(params: {
  jobId: string;
  status?: "SUBMITTED" | "ACCEPTED";
  milestoneBreakdown?: unknown;
}) {
  const proposal = await prisma.proposal.create({
    data: {
      jobId: params.jobId,
      freelancerId,
      coverLetter:
        "I can build this brief with a clear, milestone-based delivery plan.",
      quotedAmountMinor: 500000,
      estimatedDays: 10,
      milestoneBreakdown: (params.milestoneBreakdown ?? milestonePlan()) as never,
      attachmentPaths: [],
      status: params.status ?? "SUBMITTED",
    },
  });
  return proposal.id;
}

describe("An accepted proposal always produces a Service Agreement", () => {
  beforeAll(async () => {
    const pwHash = await hashPassword("ContractRecoveryTest!123");
    const client = await makeUser(
      `recovery-client-${STAMP}@test.et`,
      `+25191${String(100000 + (STAMP % 1000))}`,
      "CLIENT",
      pwHash,
    );
    const freelancer = await makeUser(
      `recovery-fl-${STAMP}@test.et`,
      `+25192${String(200000 + (STAMP % 1000))}`,
      "FREELANCER",
      pwHash,
    );

    clientId = client.id;
    freelancerId = freelancer.id;
    clientToken = client.token;
    freelancerToken = freelancer.token;

    jobId = await makeJob("Contract recovery brief");
    proposalId = await makeProposal({ jobId });
  });

  afterAll(async () => {
    const jobIds = [jobId, strandedJobId, fallbackJobId].filter(Boolean);
    if (jobIds.length > 0) {
      const contracts = await prisma.contract.findMany({
        where: { jobId: { in: jobIds } },
        select: { id: true },
      });
      const contractIds = contracts.map((c) => c.id);
      if (contractIds.length > 0) {
        await prisma.milestone.deleteMany({
          where: { contractId: { in: contractIds } },
        });
        await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
      }
      await prisma.proposal.deleteMany({ where: { jobId: { in: jobIds } } });
      await prisma.job.deleteMany({ where: { id: { in: jobIds } } });
    }
    const userIds = [clientId, freelancerId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.kycRecord.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  });

  it("creates the contract even when the agreement PDF cannot be stored", async () => {
    mocks.uploadContractDocument.mockRejectedValueOnce(
      new Error("object store unreachable"),
    );

    const accepted = await request(app)
      .post(`/api/v1/jobs/proposals/${proposalId}/decision`)
      .set("Authorization", `Bearer ${clientToken}`)
      .send({ decision: "ACCEPTED" });

    // The acceptance stands and the contract exists; the missing PDF is a
    // recoverable detail, not a reason to leave the member without a contract.
    expect(accepted.status).toBe(200);
    expect(accepted.body.contract?.id).toBeTruthy();
    expect(accepted.body.contract?.milestones).toHaveLength(1);
    contractId = accepted.body.contract.id;

    const asFreelancer = await request(app)
      .get("/api/v1/contracts")
      .set("Authorization", `Bearer ${freelancerToken}`);
    expect(asFreelancer.status).toBe(200);
    expect(asFreelancer.body.map((c: { id: string }) => c.id)).toContain(
      contractId,
    );

    const asClient = await request(app)
      .get("/api/v1/contracts")
      .set("Authorization", `Bearer ${clientToken}`);
    expect(asClient.body.map((c: { id: string }) => c.id)).toContain(contractId);
  });

  it("regenerates the missing PDF when a party downloads it", async () => {
    mocks.contractDocumentExists.mockResolvedValueOnce(false);
    mocks.uploadContractDocument.mockResolvedValueOnce(
      `contracts/${jobId}/service-agreement-test.pdf`,
    );

    const res = await request(app)
      .get(`/api/v1/contracts/${contractId}/document`)
      .set("Authorization", `Bearer ${freelancerToken}`);

    expect(res.status).toBe(200);
    expect(typeof res.body.url).toBe("string");
    expect(res.body.url.length).toBeGreaterThan(0);
    expect(mocks.uploadContractDocument).toHaveBeenCalled();
  });

  it("answers 503, not a dead link, when the PDF still cannot be stored", async () => {
    mocks.contractDocumentExists.mockResolvedValueOnce(false);
    mocks.uploadContractDocument.mockRejectedValueOnce(
      new Error("object store still unreachable"),
    );

    const res = await request(app)
      .get(`/api/v1/contracts/${contractId}/document`)
      .set("Authorization", `Bearer ${freelancerToken}`);

    expect(res.status).toBe(503);
    expect(res.body.error).toBe("DOCUMENT_UNAVAILABLE");
  });

  it("repairs an acceptance that was stranded in the database", async () => {
    // The state a pre-fix deployment left behind: proposal ACCEPTED, job
    // IN_PROGRESS, no Contract row anywhere.
    strandedJobId = await makeJob("Stranded acceptance brief");
    strandedProposalId = await makeProposal({
      jobId: strandedJobId,
      status: "ACCEPTED",
    });
    await prisma.job.update({
      where: { id: strandedJobId },
      data: { status: "IN_PROGRESS" },
    });

    const list = await request(app)
      .get("/api/v1/contracts")
      .set("Authorization", `Bearer ${freelancerToken}`);
    expect(list.status).toBe(200);

    const contract = await prisma.contract.findUnique({
      where: { jobId: strandedJobId },
    });
    expect(contract).not.toBeNull();
    expect(contract?.freelancerId).toBe(freelancerId);
    expect(list.body.map((c: { id: string }) => c.id)).toContain(contract!.id);

    // The freelancer's proposal listing carries job.contract.id — that is what
    // renders the "sign the Service Agreement" next step.
    const mine = await request(app)
      .get("/api/v1/jobs/proposals/mine")
      .set("Authorization", `Bearer ${freelancerToken}`);
    const recovered = mine.body.find(
      (p: { id: string }) => p.id === strandedProposalId,
    );
    expect(recovered?.job?.contract?.id).toBe(contract!.id);
  });

  it("still creates a contract when the accepted proposal has no usable milestone plan", async () => {
    fallbackJobId = await makeJob("Unusable milestone plan brief");
    fallbackProposalId = await makeProposal({
      jobId: fallbackJobId,
      status: "ACCEPTED",
      milestoneBreakdown: { not: "a milestone plan" },
    });
    await prisma.job.update({
      where: { id: fallbackJobId },
      data: { status: "IN_PROGRESS" },
    });

    await request(app)
      .get("/api/v1/contracts")
      .set("Authorization", `Bearer ${freelancerToken}`)
      .expect(200);

    const contract = await prisma.contract.findUnique({
      where: { jobId: fallbackJobId },
      include: { milestones: true },
    });
    expect(contract).not.toBeNull();
    expect(contract?.milestones).toHaveLength(1);
    expect(contract?.milestones[0].amountMinor).toBe(500000);
    expect(fallbackProposalId).toBeTruthy();
  });
});
