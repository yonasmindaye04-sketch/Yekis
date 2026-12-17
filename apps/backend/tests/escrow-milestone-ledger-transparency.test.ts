import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import express from "express";
import { prisma } from "../src/lib/prisma.js";
import { escrowRouter } from "../src/modules/escrow/escrow.routes.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import { calculateFees } from "../src/modules/escrow/fees.js";
import { refundMilestoneToClient } from "../src/modules/escrow/escrow.service.js";
import { getUserAccountCode } from "../src/modules/finance/ledger.service.js";

/**
 * Milestone-level escrow transparency.
 *
 * A member is entitled to see the exact ledger movements on their own
 * milestones: what they were charged or paid, the fees taken from them, the
 * escrow amount, when it posted and the server's own description. They are not
 * entitled to the counterparty's fee split, raw internal account codes or
 * platform-level aggregates. These tests pin both halves.
 */

const STAMP = Date.now();
const M = 100_000; // ETB 1,000.00

let clientId: string;
let freelancerId: string;
let outsiderId: string;
const contractIds: string[] = [];
const milestoneIds: string[] = [];
const tokenCache = new Map<string, string>();

async function tokenFor(userId: string, role: "CLIENT" | "FREELANCER") {
  const cached = tokenCache.get(userId);
  if (cached) return cached;
  const { accessToken } = await createAuthTokens(
    { id: userId, role, ucid: null, sessionVersion: 0 },
    ["pwd"],
  );
  tokenCache.set(userId, accessToken);
  return accessToken;
}

const escrowApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/escrow", escrowRouter);
  return app;
};

async function authed(
  method: "get" | "post",
  url: string,
  userId: string,
  role: "CLIENT" | "FREELANCER",
  body?: unknown,
) {
  const token = await tokenFor(userId, role);
  let req = request(escrowApp())[method](url).set("Authorization", `Bearer ${token}`);
  if (body !== undefined) req = req.send(body as object);
  return req;
}

async function makeUser(
  label: string,
  role: "CLIENT" | "FREELANCER",
  balance: number,
) {
  const suffix = `${STAMP}${Math.floor(Math.random() * 1_000_000)}`.slice(-9);
  return prisma.user.create({
    data: {
      email: `m-ledger-${label}-${STAMP}@test.et`,
      phone: `+2519${suffix}`,
      passwordHash: "not-a-real-hash",
      role,
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: balance } },
    } as never,
    include: { wallet: true },
  });
}

async function makeContract(label: string, escrowState = "PAYMENT_PENDING") {
  const job = await prisma.job.create({
    data: {
      clientId,
      title: `Transparency fixture ${label} ${STAMP}`,
      category: "WEB_APP_DEVELOPMENT",
      description: "A description long enough to satisfy the schema minimum length.",
      budgetMinMinor: M,
      budgetMaxMinor: M,
      deadline: new Date(Date.now() + 86400000 * 30),
      proposedMilestones: [],
    },
  });
  const contract = await prisma.contract.create({
    data: {
      jobId: job.id,
      clientId,
      freelancerId,
      templateVersion: "test",
      documentStoragePath: "test/doc.pdf",
      clientAcceptedAt: new Date(),
      freelancerAcceptedAt: new Date(),
      milestones: {
        create: {
          title: `Milestone ${label}`,
          amountMinor: M,
          dueDate: new Date(Date.now() + 86400000 * 30),
          escrowState,
        },
      },
    },
    include: { milestones: true },
  });
  contractIds.push(contract.id);
  milestoneIds.push(contract.milestones[0].id);
  return contract.milestones[0];
}

async function cleanup() {
  const users = [clientId, freelancerId, outsiderId].filter(Boolean);
  if (!users.length) return;
  const userIds = { in: users };
  const contractFilter = { id: { in: contractIds.length ? contractIds : ["__none__"] } };
  const milestoneFilter = {
    id: { in: milestoneIds.length ? milestoneIds : ["__none__"] },
  };
  const milestoneChildFilter = {
    milestoneId: { in: milestoneIds.length ? milestoneIds : ["__none__"] },
  };
  const contractChildFilter = { contractId: contractFilter.id };

  await prisma.auditLog.deleteMany({ where: { userId: userIds } });
  await prisma.transactionFlag.deleteMany({ where: { userId: userIds } });
  await prisma.payoutTransaction.deleteMany({ where: { userId: userIds } });
  await prisma.paymentTransaction.deleteMany({ where: milestoneChildFilter });
  await prisma.ledgerEntry.deleteMany({
    where: { journal: { referenceId: { in: milestoneIds } } },
  });
  await prisma.ledgerJournal.deleteMany({
    where: { referenceId: { in: milestoneIds } },
  });
  await prisma.review.deleteMany({ where: contractChildFilter });
  await prisma.disputeEvidence.deleteMany({
    where: { dispute: contractChildFilter },
  });
  await prisma.dispute.deleteMany({ where: contractChildFilter });
  await prisma.milestone.deleteMany({ where: milestoneFilter });
  await prisma.contract.deleteMany({ where: contractFilter });
  await prisma.job.deleteMany({ where: { clientId: userIds } });
  await prisma.ledgerAccount.deleteMany({
    where: { code: { in: users.map(getUserAccountCode) } },
  });
  await prisma.wallet.deleteMany({ where: { userId: userIds } });
  await prisma.kycRecord.deleteMany({ where: { userId: userIds } });
  await prisma.user.deleteMany({ where: { id: userIds } });
}

beforeAll(async () => {
  clientId = (await makeUser("client", "CLIENT", 5_000_000)).id;
  freelancerId = (await makeUser("freelancer", "FREELANCER", 0)).id;
  outsiderId = (await makeUser("outsider", "CLIENT", 0)).id;
});

afterAll(async () => {
  await cleanup();
});

async function listFor(userId: string, role: "CLIENT" | "FREELANCER") {
  const res = await authed("get", "/api/v1/escrow/milestones", userId, role);
  expect(res.status).toBe(200);
  return res.body as Array<{
    id: string;
    ledgerEntries: Array<{
      journalId: string;
      kind: string;
      postedAt: string;
      description: string;
      escrowAmountMinor: number;
      memberAmountMinor: number | null;
      platformFeeMinor: number | null;
      providerFeeMinor: number | null;
      withholdingMinor: number | null;
    }>;
  }>;
}

describe("milestone ledger transparency is member-scoped and exact", () => {
  it("returns an empty ledger entry list for an unfunded milestone", async () => {
    const milestone = await makeContract("unfunded");
    const clientRows = await listFor(clientId, "CLIENT");
    const row = clientRows.find((m) => m.id === milestone.id);
    expect(row).toBeDefined();
    expect(row!.ledgerEntries).toEqual([]);

    const freelancerRows = await listFor(freelancerId, "FREELANCER");
    expect(
      freelancerRows.find((m) => m.id === milestone.id)!.ledgerEntries,
    ).toEqual([]);
  });

  it("shows the client their funding charge and hides the counterparty fee split from the freelancer", async () => {
    const milestone = await makeContract("funded");
    const fees = calculateFees({
      milestoneAmountMinor: M,
      freelancerHasTin: false,
    });

    const funded = await authed(
      "post",
      "/api/v1/escrow/fund-from-wallet",
      clientId,
      "CLIENT",
      { milestoneId: milestone.id },
    );
    expect(funded.status).toBe(200);

    const journal = await prisma.ledgerJournal.findFirstOrThrow({
      where: { referenceType: "ESCROW_FUND", referenceId: milestone.id },
    });

    const clientRow = (await listFor(clientId, "CLIENT")).find(
      (m) => m.id === milestone.id,
    )!;
    expect(clientRow.ledgerEntries).toHaveLength(1);
    const clientEntry = clientRow.ledgerEntries[0];
    expect(clientEntry.kind).toBe("ESCROW_FUND");
    expect(clientEntry.postedAt).toBe(journal.postedAt.toISOString());
    expect(clientEntry.description).toBe(journal.description);
    expect(clientEntry.escrowAmountMinor).toBe(M);
    expect(clientEntry.memberAmountMinor).toBe(fees.clientTotalChargeMinor);
    expect(clientEntry.platformFeeMinor).toBe(fees.platformFeeFromClientMinor);
    expect(clientEntry.providerFeeMinor).toBeNull();
    expect(clientEntry.withholdingMinor).toBeNull();

    const freelancerRow = (await listFor(freelancerId, "FREELANCER")).find(
      (m) => m.id === milestone.id,
    )!;
    expect(freelancerRow.ledgerEntries).toHaveLength(1);
    const freelancerEntry = freelancerRow.ledgerEntries[0];
    expect(freelancerEntry.kind).toBe("ESCROW_FUND");
    expect(freelancerEntry.escrowAmountMinor).toBe(M);
    // The client's charge and client-side fee belong to the client.
    expect(freelancerEntry.memberAmountMinor).toBeNull();
    expect(freelancerEntry.platformFeeMinor).toBeNull();
    expect(freelancerEntry.providerFeeMinor).toBeNull();
    expect(freelancerEntry.withholdingMinor).toBeNull();

    // No raw internal account codes leak into the payload.
    const serialized = JSON.stringify(clientRow);
    expect(serialized).not.toContain("2100-USER-");
    expect(serialized).not.toContain("2000-LIABILITY-ESCROW");
    expect(serialized).not.toContain("4000-REVENUE");
  });

  it("shows the freelancer their release net and fee deductions, and only the escrow amount to the client", async () => {
    const milestone = await makeContract("released");
    const fees = calculateFees({
      milestoneAmountMinor: M,
      freelancerHasTin: false,
    });

    expect(
      (
        await authed(
          "post",
          "/api/v1/escrow/fund-from-wallet",
          clientId,
          "CLIENT",
          { milestoneId: milestone.id },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await authed(
          "post",
          `/api/v1/escrow/milestones/${milestone.id}/submit`,
          freelancerId,
          "FREELANCER",
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await authed(
          "post",
          `/api/v1/escrow/milestones/${milestone.id}/accept`,
          clientId,
          "CLIENT",
        )
      ).status,
    ).toBe(200);

    const releaseJournal = await prisma.ledgerJournal.findFirstOrThrow({
      where: { referenceType: "MILESTONE_RELEASE", referenceId: milestone.id },
    });

    const clientRow = (await listFor(clientId, "CLIENT")).find(
      (m) => m.id === milestone.id,
    )!;
    expect(clientRow.ledgerEntries.map((e) => e.kind)).toEqual([
      "ESCROW_FUND",
      "MILESTONE_RELEASE",
    ]);
    const clientRelease = clientRow.ledgerEntries[1];
    expect(clientRelease.escrowAmountMinor).toBe(M);
    expect(clientRelease.memberAmountMinor).toBeNull();
    expect(clientRelease.platformFeeMinor).toBeNull();
    expect(clientRelease.providerFeeMinor).toBeNull();
    expect(clientRelease.withholdingMinor).toBeNull();
    expect(clientRelease.description).toBe(releaseJournal.description);

    const freelancerRow = (await listFor(freelancerId, "FREELANCER")).find(
      (m) => m.id === milestone.id,
    )!;
    expect(freelancerRow.ledgerEntries.map((e) => e.kind)).toEqual([
      "ESCROW_FUND",
      "MILESTONE_RELEASE",
    ]);
    const freelancerRelease = freelancerRow.ledgerEntries[1];
    expect(freelancerRelease.postedAt).toBe(releaseJournal.postedAt.toISOString());
    expect(freelancerRelease.description).toBe(releaseJournal.description);
    expect(freelancerRelease.escrowAmountMinor).toBe(M);
    expect(freelancerRelease.memberAmountMinor).toBe(fees.freelancerNetMinor);
    expect(freelancerRelease.platformFeeMinor).toBe(
      fees.platformFeeFromFreelancerMinor,
    );
    expect(freelancerRelease.providerFeeMinor).toBe(fees.paymentProviderFeeMinor);
    expect(freelancerRelease.withholdingMinor).toBe(fees.withholdingTaxMinor);
    // Gross minus the freelancer's deductions equals the net credited.
    expect(
      freelancerRelease.escrowAmountMinor! -
        freelancerRelease.platformFeeMinor! -
        freelancerRelease.providerFeeMinor! -
        freelancerRelease.withholdingMinor!,
    ).toBe(freelancerRelease.memberAmountMinor);
  });

  it("records the refund to the client and shows a non-party nothing", async () => {
    const milestone = await makeContract("refunded");
    expect(
      (
        await authed(
          "post",
          "/api/v1/escrow/fund-from-wallet",
          clientId,
          "CLIENT",
          { milestoneId: milestone.id },
        )
      ).status,
    ).toBe(200);
    await refundMilestoneToClient(milestone.id, clientId, M);

    const refundJournal = await prisma.ledgerJournal.findFirstOrThrow({
      where: { referenceType: "DISPUTE_REFUND", referenceId: milestone.id },
    });

    const clientRow = (await listFor(clientId, "CLIENT")).find(
      (m) => m.id === milestone.id,
    )!;
    expect(clientRow.ledgerEntries.map((e) => e.kind)).toEqual([
      "ESCROW_FUND",
      "DISPUTE_REFUND",
    ]);
    const clientRefund = clientRow.ledgerEntries[1];
    expect(clientRefund.escrowAmountMinor).toBe(M);
    expect(clientRefund.memberAmountMinor).toBe(M);
    expect(clientRefund.platformFeeMinor).toBeNull();
    expect(clientRefund.providerFeeMinor).toBeNull();
    expect(clientRefund.withholdingMinor).toBeNull();
    expect(clientRefund.description).toBe(refundJournal.description);
    expect(clientRefund.postedAt).toBe(refundJournal.postedAt.toISOString());

    const freelancerRow = (await listFor(freelancerId, "FREELANCER")).find(
      (m) => m.id === milestone.id,
    )!;
    const freelancerRefund = freelancerRow.ledgerEntries[1];
    expect(freelancerRefund.kind).toBe("DISPUTE_REFUND");
    expect(freelancerRefund.escrowAmountMinor).toBe(M);
    expect(freelancerRefund.memberAmountMinor).toBeNull();

    const outsiderRows = await listFor(outsiderId, "CLIENT");
    expect(outsiderRows.map((m) => m.id)).not.toContain(milestone.id);
    expect(JSON.stringify(outsiderRows)).not.toContain(milestone.id);
  });
});
