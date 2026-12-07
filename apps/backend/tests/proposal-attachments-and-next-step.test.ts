import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/lib/password.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";

// The object store and the PDF contract storage are not part of the suite's
// dependencies (CI runs Postgres and Redis only), so both are mocked. The
// proposal attachment upload and the contract generation are what these
// tests drive.
const mocks = vi.hoisted(() => ({
  uploadProposalAttachment: vi.fn(),
  getProposalAttachmentStream: vi.fn(),
  notificationAdd: vi.fn(),
}));

mocks.uploadProposalAttachment.mockImplementation(
  async (params: { jobId: string; userId: string; fileName: string }) =>
    `proposal-attachments/${params.jobId}/${params.userId}/11111111-2222-3333-4444-555555555555/${params.fileName}`,
);

const ATTACHMENT_BODY = "%PDF-1.4 attachment";

mocks.getProposalAttachmentStream.mockImplementation(async () => ({
  // A fresh stream per call: a consumed Readable cannot be piped twice.
  stream: Readable.from(Buffer.from(ATTACHMENT_BODY)),
  contentType: "application/pdf",
  contentLength: Buffer.byteLength(ATTACHMENT_BODY),
}));

mocks.notificationAdd.mockResolvedValue({ id: "notif-1" });

vi.mock("../src/lib/objectStore.js", () => ({
  uploadProposalAttachment: mocks.uploadProposalAttachment,
  getProposalAttachmentStream: mocks.getProposalAttachmentStream,
  uploadEvidenceBundle: vi.fn().mockResolvedValue("disputes/evidence-bundle-mock.json"),
  uploadKycDocument: vi.fn().mockResolvedValue("kyc/mock-doc.jpg"),
  uploadTopUpReceipt: vi.fn().mockResolvedValue("topup/mock-receipt.jpg"),
  getPresignedObjectUrl: vi.fn().mockResolvedValue("https://mock-s3.local/file"),
}));

vi.mock("../src/modules/contracts/contractStorage.js", () => ({
  newContractDocumentKey: (jobId: string) =>
    `contracts/${jobId}/service-agreement-test.pdf`,
  contractDocumentExists: vi.fn().mockResolvedValue(true),
  uploadContractDocument: vi.fn().mockResolvedValue("contracts/test-contract-mock.pdf"),
  getContractDocumentUrl: vi.fn().mockResolvedValue("https://mock-s3.local/contract.pdf"),
}));

vi.mock("../src/queue/queues.js", () => ({
  autoReleaseQueue: { add: vi.fn().mockResolvedValue({ id: "job-1" }), remove: vi.fn().mockResolvedValue(true) },
  notificationQueue: { add: mocks.notificationAdd },
  kycRefreshQueue: { add: vi.fn().mockResolvedValue({ id: "kyc-1" }) },
  reviewRevealQueue: { add: vi.fn().mockResolvedValue({ id: "review-1" }) },
  featuredRefreshQueue: { add: vi.fn().mockResolvedValue({ id: "featured-1" }) },
  paymentReconcileQueue: { add: vi.fn().mockResolvedValue({ id: "payment-1" }) },
  tmsScanQueue: { add: vi.fn().mockResolvedValue({ id: "tms-1" }) },
  gigAutoReleaseQueue: { add: vi.fn().mockResolvedValue({ id: "gig-release-1" }), remove: vi.fn().mockResolvedValue(true) },
  auditPurgeQueue: { add: vi.fn().mockResolvedValue({ id: "audit-1" }) },
  telegramBroadcastQueue: { add: vi.fn().mockResolvedValue({ id: "broadcast-1" }) },
}));

import { Readable } from "node:stream";

const app = buildApp();

const STAMP = Date.now();
const VERIFIED_AT = new Date();

let clientId = "";
let freelancerId = "";
let strangerId = "";
let staffId = "";
let jobId = "";
let proposalId = "";
let clientToken = "";
let freelancerToken = "";
let strangerToken = "";
let staffToken = "";
let gigId = "";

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
  await prisma.kycRecord.createMany({
    data: [{ userId: user.id, status: "VERIFIED", tier: "TIER_1" }],
  });
  const session = await createAuthTokens(
    { id: user.id, role: user.role, ucid: user.ucid, sessionVersion: user.sessionVersion },
    ["pwd"],
  );
  return { user, token: session.accessToken };
}

describe("Proposal attachments, the next step after acceptance, and gig moderation", () => {
  beforeAll(async () => {
    const pwHash = await hashPassword("AttachmentFlowTest!123");

    const client = await makeUser(
      `attach-client-${STAMP}@test.et`,
      `+25191${String(200000 + (STAMP % 1000))}`,
      "CLIENT",
      pwHash,
    );
    const freelancer = await makeUser(
      `attach-fl-${STAMP}@test.et`,
      `+25192${String(300000 + (STAMP % 1000))}`,
      "FREELANCER",
      pwHash,
    );
    const stranger = await makeUser(
      `attach-stranger-${STAMP}@test.et`,
      `+25193${String(400000 + (STAMP % 1000))}`,
      "FREELANCER",
      pwHash,
    );

    clientId = client.user.id;
    freelancerId = freelancer.user.id;
    strangerId = stranger.user.id;
    clientToken = client.token;
    freelancerToken = freelancer.token;
    strangerToken = stranger.token;

    // A staff account for the gig moderation queue.
    const staff = await prisma.user.create({
      data: {
        email: `attach-staff-${STAMP}@test.et`,
        phone: `+25194${String(500000 + (STAMP % 1000))}`,
        passwordHash: pwHash,
        role: "CLIENT",
        staffRole: "ADMIN",
        emailVerifiedAt: VERIFIED_AT,
        phoneVerifiedAt: VERIFIED_AT,
      },
    });
    staffId = staff.id;
    const staffSession = await createAuthTokens(
      { id: staff.id, role: staff.role, ucid: staff.ucid, sessionVersion: staff.sessionVersion },
      ["pwd"],
    );
    staffToken = staffSession.accessToken;

    const job = await prisma.job.create({
      data: {
        clientId,
        title: "Attachment flow verification brief",
        description:
          "A brief used to verify that proposal attachments are stored, listed and openable by both sides.",
        category: "WEB_APP_DEVELOPMENT",
        budgetMinMinor: 300000,
        budgetMaxMinor: 600000,
        proposedMilestones: [],
        deadline: new Date(Date.now() + 14 * 86400 * 1000),
        status: "OPEN",
      },
    });
    jobId = job.id;

    const proposal = await prisma.proposal.create({
      data: {
        jobId,
        freelancerId,
        coverLetter: "I can build this brief with a clear, mobile-first design.",
        quotedAmountMinor: 500000,
        estimatedDays: 10,
        milestoneBreakdown: [
          {
            title: "Design and build",
            amount: { amountMinor: 500000, currency: "ETB" },
            dueDate: new Date(Date.now() + 10 * 86400 * 1000).toISOString(),
          },
        ],
        attachmentPaths: [
          `proposal-attachments/${jobId}/${freelancerId}/11111111-2222-3333-4444-555555555555/dawit-cv.pdf`,
        ],
        milestoneBreakdown: [
          {
            title: "Design and build",
            amount: { amountMinor: 500000, currency: "ETB" },
            // The plan stores a date-only string (YYYY-MM-DD) — the shape
            // the shared schema accepts.
            dueDate: new Date(Date.now() + 10 * 86400 * 1000)
              .toISOString()
              .slice(0, 10),
          },
        ],
      },
    });
    proposalId = proposal.id;

    const gig = await prisma.gig.create({
      data: {
        freelancerId,
        title: "Moderation notice verification gig",
        category: "GRAPHIC_DESIGN",
        description: "A gig used to verify the moderation decision reaches the seller.",
        tags: ["test"],
        requirements: [],
        mediaUrls: [],
        packages: {
          create: [
            {
              tier: "BASIC",
              title: "Basic package",
              description: "A basic package",
              deliveryDays: 7,
              revisionsIncluded: 1,
              priceMinor: 250000,
            },
          ],
        },
      },
    });
    gigId = gig.id;
  });

  afterAll(async () => {
    if (gigId) await prisma.gig.deleteMany({ where: { id: gigId } });
    if (jobId) {
      // The accepted proposal produced a contract with a milestone, and
      // both reference the job.
      const contracts = await prisma.contract.findMany({
        where: { jobId },
        select: { id: true },
      });
      const contractIds = contracts.map((c) => c.id);
      if (contractIds.length > 0) {
        await prisma.milestone.deleteMany({ where: { contractId: { in: contractIds } } });
        await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
      }
      await prisma.proposal.deleteMany({ where: { jobId } });
      await prisma.job.deleteMany({ where: { id: jobId } });
    }
    const userIds = [clientId, freelancerId, strangerId, staffId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.kycRecord.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  });

  // ---------- Attachments ----------

  it("lists the attachment with its file name for the client and the freelancer", async () => {
    const asClient = await request(app)
      .get(`/api/v1/jobs/${jobId}/proposals`)
      .set("Authorization", `Bearer ${clientToken}`);
    expect(asClient.status).toBe(200);
    expect(asClient.body[0].attachments).toEqual([
      {
        path: `proposal-attachments/${jobId}/${freelancerId}/11111111-2222-3333-4444-555555555555/dawit-cv.pdf`,
        fileName: "dawit-cv.pdf",
        contentType: "application/pdf",
      },
    ]);

    const asFreelancer = await request(app)
      .get("/api/v1/jobs/proposals/mine")
      .set("Authorization", `Bearer ${freelancerToken}`);
    expect(asFreelancer.status).toBe(200);
    const mine = asFreelancer.body.find((p: { id: string }) => p.id === proposalId);
    expect(mine.attachments[0].fileName).toBe("dawit-cv.pdf");
  });

  it("streams the attachment to the client and the freelancer", async () => {
    for (const token of [clientToken, freelancerToken]) {
      const res = await request(app)
        .get(`/api/v1/jobs/proposals/${proposalId}/attachments/0`)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
      expect(res.headers["content-disposition"]).toContain("dawit-cv.pdf");
    }
  });

  it("refuses the attachment to anybody who is not a party to the proposal", async () => {
    const stranger = await request(app)
      .get(`/api/v1/jobs/proposals/${proposalId}/attachments/0`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(stranger.status).toBe(403);

    const anonymous = await request(app).get(
      `/api/v1/jobs/proposals/${proposalId}/attachments/0`,
    );
    expect(anonymous.status).toBe(401);
  });

  it("404s an attachment index that does not exist", async () => {
    const res = await request(app)
      .get(`/api/v1/jobs/proposals/${proposalId}/attachments/7`)
      .set("Authorization", `Bearer ${clientToken}`);
    expect(res.status).toBe(404);
  });

  it("keeps the original file name on the stored key", async () => {
    mocks.uploadProposalAttachment.mockClear();
    const res = await request(app)
      .post(`/api/v1/jobs/${jobId}/proposals/upload`)
      .set("Authorization", `Bearer ${freelancerToken}`)
      .attach("file", Buffer.from("%PDF-1.4 cv"), {
        filename: "Dawit CV.pdf",
        contentType: "application/pdf",
      });
    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe("Dawit_CV.pdf");
    expect(res.body.contentType).toBe("application/pdf");
    expect(mocks.uploadProposalAttachment.mock.calls[0][0]).toMatchObject({
      jobId,
      userId: freelancerId,
      fileName: "Dawit_CV.pdf",
    });
    expect(res.body.path.endsWith("/Dawit_CV.pdf")).toBe(true);
  });

  it("refuses a file type that is not an allowed attachment", async () => {
    const res = await request(app)
      .post(`/api/v1/jobs/${jobId}/proposals/upload`)
      .set("Authorization", `Bearer ${freelancerToken}`)
      .attach("file", Buffer.from("MZ binary"), {
        filename: "payload.exe",
        contentType: "application/octet-stream",
      });
    expect(res.status).toBe(400);
  });

  it("refuses an attachment key that was not uploaded by this freelancer for this job", async () => {
    const res = await request(app)
      .post(`/api/v1/jobs/${jobId}/proposals`)
      .set("Authorization", `Bearer ${freelancerToken}`)
      .send({
        coverLetter: "This proposal points at a file that is not mine.",
        quotedAmount: { amountMinor: 500000, currency: "ETB" },
        estimatedDays: 10,
        milestoneBreakdown: [
          {
            title: "Design and build",
            amount: { amountMinor: 500000, currency: "ETB" },
            dueDate: new Date(Date.now() + 10 * 86400 * 1000)
              .toISOString()
              .slice(0, 10),
          },
        ],
        attachmentPaths: [
          `proposal-attachments/${jobId}/${strangerId}/11111111-2222-3333-4444-555555555555/someone-else.pdf`,
        ],
      });
    expect(res.status).toBe(400);
  });

  // ---------- The next step after acceptance ----------

  it("accepts a proposal, creates the contract, and accepts again without failing", async () => {
    const first = await request(app)
      .post(`/api/v1/jobs/proposals/${proposalId}/decision`)
      .set("Authorization", `Bearer ${clientToken}`)
      .send({ decision: "ACCEPTED" });
    expect(first.status).toBe(200);
    expect(first.body.proposal.status).toBe("ACCEPTED");
    expect(first.body.contract?.id).toBeTruthy();
    expect(first.body.contract?.milestones?.length).toBe(1);

    // The client can retry the accept: the contract comes back instead of a
    // "Proposal is already ACCEPTED" conflict that left them stuck.
    const second = await request(app)
      .post(`/api/v1/jobs/proposals/${proposalId}/decision`)
      .set("Authorization", `Bearer ${clientToken}`)
      .send({ decision: "ACCEPTED" });
    expect(second.status).toBe(200);
    expect(second.body.contract?.id).toBe(first.body.contract.id);
  });

  it("tells the freelancer they were hired and points at the contract", async () => {
    const accepted = mocks.notificationAdd.mock.calls.find(
      (call) => call[0] === "proposal-accepted",
    );
    expect(accepted).toBeTruthy();
    const payload = accepted![1] as {
      userId: string;
      metadata: { proposalId: string; contractId?: string };
    };
    expect(payload.userId).toBe(freelancerId);
    expect(payload.metadata.proposalId).toBe(proposalId);
    expect(payload.metadata.contractId).toBeTruthy();
  });

  // ---------- Gig moderation ----------

  it("records the moderation reason on the gig and notifies the seller", async () => {
    const reason =
      "Please add a portfolio link and describe what the buyer receives in each package.";
    const res = await request(app)
      .post(`/api/v1/admin/gigs/${gigId}/moderation`)
      .set("Authorization", `Bearer ${staffToken}`)
      .send({ status: "REJECTED", reason });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("REJECTED");
    expect(res.body.moderationNote).toBe(reason);
    expect(res.body.moderatedAt).toBeTruthy();

    const mine = await request(app)
      .get("/api/v1/gigs/mine")
      .set("Authorization", `Bearer ${freelancerToken}`);
    expect(mine.status).toBe(200);
    const gig = mine.body.find((g: { id: string }) => g.id === gigId);
    expect(gig.moderationNote).toBe(reason);

    const notified = mocks.notificationAdd.mock.calls.find(
      (call) => call[0] === "gig-rejected",
    );
    expect(notified).toBeTruthy();
    expect((notified![1] as { userId: string }).userId).toBe(freelancerId);
  });

  it("puts a rejected gig back into review when the seller edits it", async () => {
    const res = await request(app)
      .patch(`/api/v1/gigs/${gigId}`)
      .set("Authorization", `Bearer ${freelancerToken}`)
      .send({
        title: "Moderation notice verification gig",
        category: "GRAPHIC_DESIGN",
        description:
          "A gig with a full description, deliverables and turnaround details.",
        tags: ["test"],
        requirements: [],
        autoAcceptOrders: true,
        maxRevisions: 2,
        packages: [
          {
            tier: "BASIC",
            title: "Basic package",
            description: "A basic package",
            deliveryDays: 7,
            revisionsIncluded: 1,
            priceMinor: 250000,
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("DRAFT");
    expect(res.body.moderationNote).toBeNull();
    expect(res.body.moderatedAt).toBeNull();
  });

  it("publishes the gig and tells the seller it is live", async () => {
    const res = await request(app)
      .post(`/api/v1/admin/gigs/${gigId}/moderation`)
      .set("Authorization", `Bearer ${staffToken}`)
      .send({ status: "ACTIVE" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ACTIVE");

    const search = await request(app).get("/api/v1/gigs/search?page=1&pageSize=50");
    expect(search.status).toBe(200);
    expect(
      search.body.items.some((g: { id: string }) => g.id === gigId),
    ).toBe(true);

    const notified = mocks.notificationAdd.mock.calls.find(
      (call) => call[0] === "gig-approved",
    );
    expect(notified).toBeTruthy();
    expect((notified![1] as { userId: string }).userId).toBe(freelancerId);
  });
});
