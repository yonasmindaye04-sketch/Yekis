import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/lib/password.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";

// The app factory is `buildApp()` — this file still imported the old
// `createApp` name, so the whole suite failed to load with
// "createApp is not a function".
const app = buildApp();

describe("GET /api/v1/jobs/:jobId/proposals — freelancer review fields", () => {
  const stamp = Date.now();
  const VERIFIED_AT = new Date();
  let clientId = "";
  let verifiedFreelancerId = "";
  let newFreelancerId = "";
  let jobId = "";
  let clientToken = "";

  beforeAll(async () => {
    const pwHash = await hashPassword("ProposalReviewTest!123");
    const [client, verifiedFl, newFl] = await Promise.all([
      prisma.user.create({
        data: {
          email: `prop-review-client-${stamp}@test.et`,
          phone: `+251911${String(100000 + (stamp % 1000))}`,
          passwordHash: pwHash,
          role: "CLIENT",
          displayName: "Client Reviewer",
          emailVerifiedAt: VERIFIED_AT,
          phoneVerifiedAt: VERIFIED_AT,
        },
      }),
      prisma.user.create({
        data: {
          email: `prop-review-fl1-${stamp}@test.et`,
          phone: `+251912${String(100000 + (stamp % 1000))}`,
          passwordHash: pwHash,
          role: "FREELANCER",
          displayName: "Selam Tesfaye",
          firstName: "Selam",
          lastName: "Tesfaye",
          avatarUrl: "https://cdn.yekis.et/avatars/selam.png",
          profileCompleteness: 95,
          ratingAverage: 4.8,
          ratingCount: 5,
          totalJobsCompleted: 7,
          emailVerifiedAt: VERIFIED_AT,
          phoneVerifiedAt: VERIFIED_AT,
        },
      }),
      prisma.user.create({
        data: {
          email: `prop-review-fl2-${stamp}@test.et`,
          phone: `+251913${String(100000 + (stamp % 1000))}`,
          passwordHash: pwHash,
          role: "FREELANCER",
          firstName: "Dawit",
          lastName: "Bekele",
          profileCompleteness: 40,
          ratingAverage: 0,
          ratingCount: 0,
          totalJobsCompleted: 0,
          emailVerifiedAt: VERIFIED_AT,
          phoneVerifiedAt: VERIFIED_AT,
        },
      }),
    ]);

    clientId = client.id;
    verifiedFreelancerId = verifiedFl.id;
    newFreelancerId = newFl.id;

    // The KYC record owns the foreign key, so it is created on its own
    // rather than nested under the user.
    await prisma.kycRecord.createMany({
      data: [
        { userId: client.id, status: "VERIFIED", tier: "TIER_1" },
        { userId: verifiedFl.id, status: "VERIFIED", tier: "TIER_2" },
      ],
    });
    const session = await createAuthTokens(
      {
        id: client.id,
        role: client.role,
        ucid: client.ucid,
        sessionVersion: client.sessionVersion,
      },
      ["pwd"],
    );
    clientToken = session.accessToken;

    const job = await prisma.job.create({
      data: {
        clientId,
        title: "Build Ethiopian Birr Checkout Widget",
        description:
          "Design and build a mobile-first Telebirr checkout flow with clear milestones.",
        category: "WEB_APP_DEVELOPMENT",
        budgetMinMinor: 500000,
        budgetMaxMinor: 900000,
        proposedMilestones: [],
        deadline: new Date(Date.now() + 14 * 86400 * 1000),
        status: "OPEN",
      },
    });
    jobId = job.id;

    await prisma.proposal.createMany({
      data: [
        {
          jobId,
          freelancerId: verifiedFreelancerId,
          coverLetter: "I have built 7 Ethiopian fintech checkouts.",
          quotedAmountMinor: 750000,
          estimatedDays: 10,
          milestoneBreakdown: [
            {
              title: "Prototype & Payment Flow",
              amount: { amountMinor: 750000, currency: "ETB" },
              dueDate: new Date(Date.now() + 10 * 86400 * 1000).toISOString(),
            },
          ],
        },
        {
          jobId,
          freelancerId: newFreelancerId,
          coverLetter: "Ready to start immediately with clean TypeScript.",
          quotedAmountMinor: 650000,
          estimatedDays: 12,
          milestoneBreakdown: [
            {
              title: "Full Delivery",
              amount: { amountMinor: 650000, currency: "ETB" },
              dueDate: new Date(Date.now() + 12 * 86400 * 1000).toISOString(),
            },
          ],
        },
      ],
    });
  });

  afterAll(async () => {
    const userIds = [clientId, verifiedFreelancerId, newFreelancerId].filter(Boolean);
    if (jobId) {
      await prisma.proposal.deleteMany({ where: { jobId } });
      await prisma.job.deleteMany({ where: { id: jobId } });
    }
    if (userIds.length > 0) {
      await prisma.kycRecord.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  });

  it("returns freelancer name, avatar, normalized rating, completed jobs, and KYC status", async () => {
    const res = await request(app)
      .get(`/api/v1/jobs/${jobId}/proposals`)
      .set("Authorization", `Bearer ${clientToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(2);

    const verifiedProposal = res.body[0];
    expect(verifiedProposal.freelancer).toMatchObject({
      id: verifiedFreelancerId,
      displayName: "Selam Tesfaye",
      firstName: "Selam",
      lastName: "Tesfaye",
      avatarUrl: "https://cdn.yekis.et/avatars/selam.png",
      ratingAverage: 4.8,
      ratingCount: 5,
      totalJobsCompleted: 7,
      kyc: { status: "VERIFIED", tier: "TIER_2" },
    });

    const newProposal = res.body[1];
    expect(newProposal.freelancer).toMatchObject({
      id: newFreelancerId,
      displayName: null,
      firstName: "Dawit",
      lastName: "Bekele",
      avatarUrl: null,
      ratingAverage: null,
      ratingCount: 0,
      totalJobsCompleted: 0,
      kyc: null,
    });
  });
});
