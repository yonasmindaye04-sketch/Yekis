// Phase C of the engagement system — the proof statistics against a real
// Postgres and the real double-entry ledger.
//
// The matrix and the anomaly scenarios are the ones in the approved plan:
//
//   M1 funded 6M released 2M (held 4M, NOT completed)
//   M2 funded 3M released 3M (completed)
//   M3 funded 8M refunded 8M
//   M7 funded 1.2M refunded 1.2M
//   M8 funded 7M released 2M + 5M (completed)
//   M10 funded 20M untouched
//   M11-M13 funded 1M/1.5M/2.5M fully released (completed)
//   excluded: M5 (staff counterparty), M6 (no journal)
//
// A negative holder balance (M4, M9), an escrow journal the whitelist does
// not know, and an escrow journal that names no holder must refuse the whole
// snapshot: no row is written and the previous snapshot remains published.
//
// The escrow pool is shared by milestones and gig orders. Reconciliation
// sums every holder, while the published figures stay milestone-only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import {
  computeProofStats,
  getProofStatsLastSuccess,
  getPublishedProofStats,
  invalidateProofStatsCache,
  proofStatCatalogue,
  proofStatDefinition,
  PROOF_STATS_STALE_AFTER_MS,
  snapshotProofStats,
  type ProofStatsAnomalyCode,
} from "../src/lib/proof/proofStats.js";
import { runProofStatsSnapshotJob } from "../src/lib/proof/snapshotJob.js";
import { CHART_OF_ACCOUNTS } from "../src/modules/finance/ledger.service.js";
import {
  createTestContract,
  createTestLedgerJournal,
  createTestMilestone,
  createTestUser,
  type IntegrationDb,
} from "./helpers/factories.js";
import { recomputeCachedBalances } from "./helpers/ledgerInvariants.js";

const ESCROW = CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code;

interface Scenario {
  userIds: string[];
  milestoneIds: string[];
  contractIds: string[];
  jobIds: string[];
  contractId: string;
  clientId: string;
  freelancerId: string;
}

async function fund(tx: IntegrationDb, milestoneId: string, amountMinor: number) {
  return createTestLedgerJournal(tx, {
    referenceType: "ESCROW_FUND",
    referenceId: milestoneId,
    amountMinor,
    entries: [
      {
        accountCode: `1000-PROOF-ASSET-${milestoneId}`,
        accountName: "Proof-stat test asset",
        accountType: "ASSET",
        debitMinor: amountMinor,
      },
      {
        accountCode: ESCROW,
        accountName: "Milestone escrow pool",
        accountType: "LIABILITY",
        creditMinor: amountMinor,
      },
    ],
  });
}

async function move(
  tx: IntegrationDb,
  milestoneId: string,
  type: "MILESTONE_RELEASE" | "DISPUTE_REFUND",
  amountMinor: number,
) {
  return createTestLedgerJournal(tx, {
    referenceType: type,
    referenceId: milestoneId,
    amountMinor,
    entries: [
      {
        accountCode: ESCROW,
        accountName: "Milestone escrow pool",
        accountType: "LIABILITY",
        debitMinor: amountMinor,
      },
      {
        accountCode: `2100-PROOF-LIABILITY-${milestoneId}-${type}`,
        accountName: "Proof-stat test liability",
        accountType: "LIABILITY",
        creditMinor: amountMinor,
      },
    ],
  });
}

async function cleanupScenario(scenario: Partial<Scenario>) {
  const milestoneIds = scenario.milestoneIds ?? [];
  const contractIds = scenario.contractIds ?? [];
  const jobIds = scenario.jobIds ?? [];
  const userIds = scenario.userIds ?? [];

  await prisma.$transaction(async (tx) => {
    const journals = await tx.ledgerJournal.findMany({
      where: { referenceId: { in: milestoneIds } },
      select: { id: true },
    });
    await tx.ledgerEntry.deleteMany({
      where: { journalId: { in: journals.map((entry) => entry.id) } },
    });
    await tx.ledgerJournal.deleteMany({
      where: { id: { in: journals.map((entry) => entry.id) } },
    });
    await tx.milestone.deleteMany({ where: { id: { in: milestoneIds } } });
    await tx.contract.deleteMany({ where: { id: { in: contractIds } } });
    await tx.job.deleteMany({ where: { id: { in: jobIds } } });
    await tx.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await tx.user.deleteMany({ where: { id: { in: userIds } } });
  });
}

/**
 * Removes escrow journals whose referenced milestone or gig order no longer
 * exists.
 *
 * Several integration suites delete the entity they created but leave the
 * journal that moved its escrow money (the journal has no foreign key to the
 * entity by design). That is exactly the drift the proof service refuses to
 * publish, so on a shared test database the suite would fail on another file's
 * leftovers. Deleting the orphan rows here does not weaken the production
 * rule: it only removes debris the test database should never have kept, and
 * restores the cached balances of the accounts whose entries were deleted.
 *
 * The service's own missing-holder anomaly is still exercised explicitly by
 * the test below, against a journal created for that purpose.
 */
async function removeOrphanEscrowJournals(): Promise<number> {
  const escrow = await prisma.ledgerAccount.findUnique({
    where: { code: ESCROW },
    select: { id: true },
  });
  if (!escrow) return 0;

  const [milestones, gigOrders] = await Promise.all([
    prisma.milestone.findMany({ select: { id: true } }),
    prisma.gigOrder.findMany({ select: { id: true } }),
  ]);
  const holderIds = [
    ...milestones.map((row) => row.id),
    ...gigOrders.map((row) => row.id),
  ];

  const orphans = await prisma.ledgerJournal.findMany({
    where: {
      entries: { some: { accountId: escrow.id } },
      OR: [
        { referenceId: null },
        {
          referenceId: {
            notIn: holderIds.length > 0 ? holderIds : ["__no_holder__"],
          },
        },
      ],
    },
    select: {
      id: true,
      entries: { select: { account: { select: { code: true } } } },
    },
  });
  if (orphans.length === 0) return 0;

  const journalIds = orphans.map((row) => row.id);
  const accountCodes = [
    ...new Set(
      orphans.flatMap((row) => row.entries.map((entry) => entry.account.code)),
    ),
  ];

  await prisma.$transaction(async (tx) => {
    await tx.ledgerEntry.deleteMany({
      where: { journalId: { in: journalIds } },
    });
    await tx.ledgerJournal.deleteMany({ where: { id: { in: journalIds } } });
  });
  await recomputeCachedBalances(accountCodes);

  return orphans.length;
}

async function createMatrixScenario(): Promise<Scenario> {
  return prisma.$transaction(async (tx) => {
    const { client, freelancer, job, contract } = await createTestContract(tx);
    const staff = await createTestUser(tx, {
      staffRole: "ADMIN",
      role: "CLIENT",
    });
    const staffContract = await createTestContract(tx, {
      clientId: staff.id,
      freelancerId: freelancer.id,
    });

    const add = async (contractId: string, amountMinor: number) =>
      createTestMilestone(tx, { contractId, amountMinor });

    const m1 = await add(contract.id, 6_000_000);
    await fund(tx, m1.id, 6_000_000);
    await move(tx, m1.id, "MILESTONE_RELEASE", 2_000_000);

    const m2 = await add(contract.id, 3_000_000);
    await fund(tx, m2.id, 3_000_000);
    await move(tx, m2.id, "MILESTONE_RELEASE", 3_000_000);

    const m3 = await add(contract.id, 8_000_000);
    await fund(tx, m3.id, 8_000_000);
    await move(tx, m3.id, "DISPUTE_REFUND", 8_000_000);

    const m7 = await add(contract.id, 1_200_000);
    await fund(tx, m7.id, 1_200_000);
    await move(tx, m7.id, "DISPUTE_REFUND", 1_200_000);

    const m8 = await add(contract.id, 7_000_000);
    await fund(tx, m8.id, 7_000_000);
    await move(tx, m8.id, "MILESTONE_RELEASE", 2_000_000);
    await move(tx, m8.id, "MILESTONE_RELEASE", 5_000_000);

    const m10 = await add(contract.id, 20_000_000);
    await fund(tx, m10.id, 20_000_000);

    const m11 = await add(contract.id, 1_000_000);
    await fund(tx, m11.id, 1_000_000);
    await move(tx, m11.id, "MILESTONE_RELEASE", 1_000_000);

    const m12 = await add(contract.id, 1_500_000);
    await fund(tx, m12.id, 1_500_000);
    await move(tx, m12.id, "MILESTONE_RELEASE", 1_500_000);

    const m13 = await add(contract.id, 2_500_000);
    await fund(tx, m13.id, 2_500_000);
    await move(tx, m13.id, "MILESTONE_RELEASE", 2_500_000);

    const m6 = await add(contract.id, 500_000);

    const m5 = await add(staffContract.contract.id, 9_000_000);
    await fund(tx, m5.id, 9_000_000);

    return {
      userIds: [client.id, freelancer.id, staff.id],
      milestoneIds: [
        m1.id,
        m2.id,
        m3.id,
        m5.id,
        m6.id,
        m7.id,
        m8.id,
        m10.id,
        m11.id,
        m12.id,
        m13.id,
      ],
      contractIds: [contract.id, staffContract.contract.id],
      jobIds: [job.id, staffContract.job.id],
      contractId: contract.id,
      clientId: client.id,
      freelancerId: freelancer.id,
    };
  });
}

const SNAPSHOT_DAY = new Date("2030-01-15T12:00:00.000Z");
const STALE_DAY = new Date("2030-01-19T12:00:00.000Z");
const ANOMALY_DAY = new Date("2030-01-16T12:00:00.000Z");
const M9_DAY = new Date("2030-01-17T12:00:00.000Z");
const UNKNOWN_DAY = new Date("2030-01-18T12:00:00.000Z");
const SUSPEND_BEFORE_DAY = new Date("2030-01-20T12:00:00.000Z");
const SUSPEND_AFTER_DAY = new Date("2030-01-21T12:00:00.000Z");
const LOCK_DAY = new Date("2030-01-22T12:00:00.000Z");
const GIG_DAY = new Date("2030-01-23T12:00:00.000Z");
const MISSING_HOLDER_DAY = new Date("2030-01-24T12:00:00.000Z");

let matrix: Scenario;
let baseline: Awaited<ReturnType<typeof computeProofStats>>;

function valueOf(stats: Awaited<ReturnType<typeof computeProofStats>>, key: string) {
  return stats.find((entry) => entry.key === key)?.rawValue ?? 0;
}

function anomalyCodes(
  result: Awaited<ReturnType<typeof snapshotProofStats>>,
): ProofStatsAnomalyCode[] {
  return (result.anomalies ?? []).map((entry) => entry.code);
}

describe("proof statistics on a real ledger", () => {
  beforeAll(async () => {
    // Only this suite's keys: the queue DB is shared with the other tests.
    await redis.del("proof:stats:published:v1");
    await redis.del("proof:stats:last-success");
    // Other suites leave journals behind when they delete a milestone or gig
    // order. The proof service is right to refuse that debris; remove it so
    // this file measures the ledger it creates.
    await removeOrphanEscrowJournals();
    baseline = await computeProofStats();
    matrix = await createMatrixScenario();
  }, 60_000);

  afterAll(async () => {
    await cleanupScenario(matrix);
    await redis.del("proof:stats:published:v1");
    await redis.del("proof:stats:last-success");
    await prisma.$disconnect();
  }, 60_000);

  it("counts the approved matrix: full releases only, eligible milestones only", async () => {
    const after = await computeProofStats();

    expect(valueOf(after, "escrow_held") - valueOf(baseline, "escrow_held")).toBe(
      24_000_000,
    );
    expect(
      valueOf(after, "refunds_processed") - valueOf(baseline, "refunds_processed"),
    ).toBe(9_200_000);
    expect(
      valueOf(after, "milestones_completed") -
        valueOf(baseline, "milestones_completed"),
    ).toBe(5);
  });

  it("reconciles the eligible and ineligible milestones with the pool balance", async () => {
    // The staff milestone (9M) is in the pool but excluded from the published
    // figure; the reconciliation covers all milestones, the stat only eligible
    // ones. The matrix test above already proves the published split.
    const pool = await prisma.ledgerEntry.aggregate({
      where: { account: { code: ESCROW } },
      _sum: { debitMinor: true, creditMinor: true },
    });
    const poolBalance =
      (pool._sum.creditMinor ?? 0) - (pool._sum.debitMinor ?? 0);
    expect(poolBalance).toBeGreaterThan(0);

    // A snapshot would refuse if the per-holder sum disagreed with this.
    const summary = await snapshotProofStats(SNAPSHOT_DAY);
    expect(summary.ok).toBe(true);
    expect(summary.anomalies).toBeUndefined();
  });

  it("reconciles gig-order escrow without publishing it as milestone escrow", async () => {
    const before = await computeProofStats();

    const gig = await prisma.$transaction(async (tx) => {
      const createdGig = await tx.gig.create({
        data: {
          freelancerId: matrix.freelancerId,
          title: `proof gig ${randomUUID().slice(0, 8)}`,
          category: "WEB_APP_DEVELOPMENT",
          description:
            "A gig description long enough to satisfy the schema minimum.",
          tags: [],
          requirements: [],
          mediaUrls: [],
          status: "ACTIVE",
        },
      });
      const pkg = await tx.gigPackage.create({
        data: {
          gigId: createdGig.id,
          tier: "BASIC",
          title: "Basic",
          description: "The basic package.",
          deliveryDays: 7,
          revisionsIncluded: 1,
          priceMinor: 4_000_000,
        },
      });
      const order = await tx.gigOrder.create({
        data: {
          gigId: createdGig.id,
          packageId: pkg.id,
          clientId: matrix.clientId,
          status: "PENDING_PAYMENT",
          escrowState: "PAYMENT_PENDING",
          totalChargeMinor: 4_000_000,
        },
      });

      // The gig funding path uses the same pool, journal type and reference
      // field as a milestone; only the referenced entity is different.
      await createTestLedgerJournal(tx, {
        referenceType: "ESCROW_FUND",
        referenceId: order.id,
        amountMinor: 4_000_000,
        entries: [
          {
            accountCode: "1000-PROOF-ASSET-GIG",
            accountName: "Proof-stat test gig asset",
            accountType: "ASSET",
            debitMinor: 4_000_000,
          },
          {
            accountCode: ESCROW,
            accountName: "Milestone escrow pool",
            accountType: "LIABILITY",
            creditMinor: 4_000_000,
          },
        ],
      });

      return { gigId: createdGig.id, packageId: pkg.id, orderId: order.id };
    });

    try {
      const after = await computeProofStats();
      expect(valueOf(after, "escrow_held")).toBe(valueOf(before, "escrow_held"));
      expect(valueOf(after, "refunds_processed")).toBe(
        valueOf(before, "refunds_processed"),
      );
      expect(valueOf(after, "milestones_completed")).toBe(
        valueOf(before, "milestones_completed"),
      );

      const summary = await snapshotProofStats(GIG_DAY);
      expect(summary.ok).toBe(true);
      expect(summary.anomalies).toBeUndefined();
    } finally {
      await prisma.$transaction(async (tx) => {
        const journals = await tx.ledgerJournal.findMany({
          where: { referenceId: gig.orderId },
          select: { id: true },
        });
        await tx.ledgerEntry.deleteMany({
          where: { journalId: { in: journals.map((entry) => entry.id) } },
        });
        await tx.ledgerJournal.deleteMany({
          where: { id: { in: journals.map((entry) => entry.id) } },
        });
        await tx.gigOrder.deleteMany({ where: { id: gig.orderId } });
        await tx.gigPackage.deleteMany({ where: { id: gig.packageId } });
        await tx.gig.deleteMany({ where: { id: gig.gigId } });
      });
      await recomputeCachedBalances(["1000-PROOF-ASSET-GIG", ESCROW]);
    }
  });

  it("stores the published value and keeps the exact value for audit", async () => {
    const summary = await snapshotProofStats(SNAPSHOT_DAY);
    const rows = await prisma.proofStatSnapshot.findMany({
      where: { snapshotDate: new Date("2030-01-15T00:00:00.000Z") },
    });

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const definition = proofStatDefinition(row.statKey as never);
      expect(definition).not.toBeNull();
      expect(row.value).not.toBeNull();
      expect(row.value).toBe(
        Math.floor(row.rawValue! / definition!.bucket) * definition!.bucket,
      );
      expect(row.rawValue).toBeGreaterThanOrEqual(row.value!);
    }
    expect(summary.snapshotDate).toBe("2030-01-15T00:00:00.000Z");
  });

  it("has a nullable value column, so withheld is not a zero", async () => {
    const columns = await prisma.$queryRaw<
      Array<{ is_nullable: string }>
    >`SELECT is_nullable FROM information_schema.columns
       WHERE table_name = 'ProofStatSnapshot' AND column_name = 'value'`;
    expect(columns[0]?.is_nullable).toBe("YES");
  });

  it("hides a snapshot older than three days and shows a fresh one", async () => {
    const fresh = new Date("2030-01-16T12:00:00.000Z");
    expect(
      STALE_DAY.getTime() - SNAPSHOT_DAY.getTime(),
    ).toBeGreaterThan(PROOF_STATS_STALE_AFTER_MS);

    await invalidateProofStatsCache();
    const stale = await getPublishedProofStats(STALE_DAY);
    expect(stale.stats).toHaveLength(0);

    await invalidateProofStatsCache();
    const current = await getPublishedProofStats(fresh);
    expect(current.stats.length).toBeGreaterThan(0);
    expect(current.stats[0].definition.length).toBeGreaterThan(20);
  });

  it("refuses the day on a negative held balance and keeps the previous snapshot", async () => {
    const m4 = await prisma.$transaction(async (tx) => {
      const milestone = await createTestMilestone(tx, {
        contractId: matrix.contractId,
        amountMinor: 2_000_000,
      });
      await fund(tx, milestone.id, 2_000_000);
      await move(tx, milestone.id, "MILESTONE_RELEASE", 1_000_000);
      await move(tx, milestone.id, "DISPUTE_REFUND", 1_500_000);
      return milestone;
    });

    const summary = await snapshotProofStats(ANOMALY_DAY);
    expect(summary.ok).toBe(false);
    expect(summary.stats).toHaveLength(0);
    expect(anomalyCodes(summary)).toContain("NEGATIVE_HELD");

    const written = await prisma.proofStatSnapshot.count({
      where: { snapshotDate: new Date("2030-01-16T00:00:00.000Z") },
    });
    expect(written).toBe(0);

    // The previous day's rows are still there.
    const previous = await prisma.proofStatSnapshot.count({
      where: { snapshotDate: new Date("2030-01-15T00:00:00.000Z") },
    });
    expect(previous).toBe(3);

    // The queue sees a failure, and the last-success timestamp does not move.
    const lastSuccess = await getProofStatsLastSuccess();
    await expect(runProofStatsSnapshotJob()).rejects.toThrow(/Proof stat snapshot failed/);
    expect(await getProofStatsLastSuccess()).toBe(lastSuccess);

    await cleanupScenario({
      userIds: [],
      milestoneIds: [m4.id],
      contractIds: [],
      jobIds: [],
    });
  });

  it("refuses a release with no funding journal as a separate anomaly", async () => {
    const m9 = await prisma.$transaction(async (tx) => {
      const milestone = await createTestMilestone(tx, {
        contractId: matrix.contractId,
        amountMinor: 1_000_000,
      });
      await move(tx, milestone.id, "MILESTONE_RELEASE", 1_000_000);
      return milestone;
    });

    const summary = await snapshotProofStats(M9_DAY);
    expect(summary.ok).toBe(false);
    expect(anomalyCodes(summary)).toContain("NEGATIVE_HELD");

    await cleanupScenario({
      userIds: [],
      milestoneIds: [m9.id],
      contractIds: [],
      jobIds: [],
    });
  });

  it("refuses an escrow journal with an unknown reference type", async () => {
    const unknown = await prisma.$transaction(async (tx) => {
      const milestone = await createTestMilestone(tx, {
        contractId: matrix.contractId,
        amountMinor: 1_000_000,
      });
      await createTestLedgerJournal(tx, {
        referenceType: "WALLET_TOPUP",
        referenceId: milestone.id,
        amountMinor: 1_000_000,
        entries: [
          {
            accountCode: "1000-PROOF-ASSET-UNKNOWN",
            accountName: "Proof-stat test asset",
            accountType: "ASSET",
            debitMinor: 1_000_000,
          },
          {
            accountCode: ESCROW,
            accountName: "Milestone escrow pool",
            accountType: "LIABILITY",
            creditMinor: 1_000_000,
          },
        ],
      });
      return milestone;
    });

    const summary = await snapshotProofStats(UNKNOWN_DAY);
    expect(summary.ok).toBe(false);
    expect(anomalyCodes(summary)).toContain("ESCROW_REFERENCE_TYPE_UNKNOWN");
    expect(anomalyCodes(summary)).toContain("ESCROW_RECONCILIATION_DRIFT");
    expect(
      await prisma.proofStatSnapshot.count({
        where: { snapshotDate: new Date("2030-01-18T00:00:00.000Z") },
      }),
    ).toBe(0);

    await cleanupScenario({
      userIds: [],
      milestoneIds: [unknown.id],
      contractIds: [],
      jobIds: [],
    });
  });

  it("refuses an escrow journal that names no existing holder", async () => {
    const missingReferenceId = randomUUID();
    const journal = await prisma.$transaction((tx) =>
      createTestLedgerJournal(tx, {
        referenceType: "ESCROW_FUND",
        referenceId: missingReferenceId,
        amountMinor: 1_000_000,
        entries: [
          {
            accountCode: "1000-PROOF-ASSET-MISSING",
            accountName: "Proof-stat test asset",
            accountType: "ASSET",
            debitMinor: 1_000_000,
          },
          {
            accountCode: ESCROW,
            accountName: "Milestone escrow pool",
            accountType: "LIABILITY",
            creditMinor: 1_000_000,
          },
        ],
      }),
    );

    const summary = await snapshotProofStats(MISSING_HOLDER_DAY);
    expect(summary.ok).toBe(false);
    expect(anomalyCodes(summary)).toContain("ESCROW_REFERENCE_NOT_A_HOLDER");
    expect(anomalyCodes(summary)).toContain("ESCROW_RECONCILIATION_DRIFT");
    expect(
      await prisma.proofStatSnapshot.count({
        where: { snapshotDate: new Date("2030-01-24T00:00:00.000Z") },
      }),
    ).toBe(0);

    await prisma.$transaction(async (tx) => {
      await tx.ledgerEntry.deleteMany({ where: { journalId: journal.journal.id } });
      await tx.ledgerJournal.deleteMany({ where: { id: journal.journal.id } });
    });
    await recomputeCachedBalances(["1000-PROOF-ASSET-MISSING", ESCROW]);
  });

  it("recomputes escrow without a member who is later suspended", async () => {
    // A dedicated pair, so suspending them cannot change the matrix's
    // eligibility. Only this pair's milestone leaves the published figure.
    const isolated = await prisma.$transaction(async (tx) => {
      const { client, freelancer, job, contract } = await createTestContract(tx);
      const milestone = await createTestMilestone(tx, {
        contractId: contract.id,
        amountMinor: 10_000_000,
      });
      await fund(tx, milestone.id, 10_000_000);
      return {
        clientId: client.id,
        freelancerId: freelancer.id,
        jobId: job.id,
        contractId: contract.id,
        milestoneId: milestone.id,
      };
    });

    const before = await snapshotProofStats(SUSPEND_BEFORE_DAY);
    const beforeHeld = before.stats.find((entry) => entry.key === "escrow_held");
    expect(before.ok).toBe(true);
    expect(beforeHeld?.rawValue).toBeGreaterThanOrEqual(10_000_000);

    await prisma.user.update({
      where: { id: isolated.freelancerId },
      data: { isSuspended: true },
    });

    try {
      const after = await snapshotProofStats(SUSPEND_AFTER_DAY);
      const afterHeld = after.stats.find((entry) => entry.key === "escrow_held");
      expect(after.ok).toBe(true);
      expect(beforeHeld!.rawValue - afterHeld!.rawValue).toBe(10_000_000);
    } finally {
      await prisma.user.update({
        where: { id: isolated.freelancerId },
        data: { isSuspended: false },
      });
      await cleanupScenario({
        userIds: [isolated.clientId, isolated.freelancerId],
        milestoneIds: [isolated.milestoneId],
        contractIds: [isolated.contractId],
        jobIds: [isolated.jobId],
      });
    }
  });

  it("skips when another worker holds the day's single-flight lock", async () => {
    const lockKey = "proof:stats:snapshot-lock:2030-01-22";
    await redis.set(lockKey, "held-by-another-worker", "PX", 60_000);
    try {
      const summary = await snapshotProofStats(LOCK_DAY);
      expect(summary.ok).toBe(true);
      expect(summary.skipped).toBe(true);
      expect(summary.stats).toHaveLength(0);
      expect(
        await prisma.proofStatSnapshot.count({
          where: { snapshotDate: new Date("2030-01-22T00:00:00.000Z") },
        }),
      ).toBe(0);
    } finally {
      await redis.del(lockKey);
    }
  });

  it("publishes a definition with every figure", () => {
    for (const definition of proofStatCatalogue()) {
      expect(definition.definition).toMatch(/member|released/i);
    }
    expect(proofStatDefinition("escrow_held")?.definition).toMatch(/suspended/i);
    expect(proofStatDefinition("milestones_completed")?.definition).toMatch(
      /released/i,
    );
  });
});
