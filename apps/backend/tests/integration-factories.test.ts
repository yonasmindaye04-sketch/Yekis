import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { databaseNameFromUrl } from "./helpers/test-database.js";
import {
  createTestContract,
  createTestLedgerJournal,
  createTestMilestone,
} from "./helpers/factories.js";

/**
 * Harness smoke test, deliberately without vi.mock(): every row below is
 * written to and read back from the Postgres server named by DATABASE_URL_TEST.
 */
let committed: {
  userIds: string[];
  jobId: string;
  contractId: string;
  milestoneId: string;
  journalId: string;
  accountCodes: string[];
} | null = null;

afterEach(async () => {
  if (!committed) return;
  const ids = committed;
  committed = null;

  // Delete only rows created by this file. Journal entries cascade with their
  // journal; the other relations are removed explicitly in dependency order.
  await prisma.ledgerJournal.deleteMany({ where: { id: ids.journalId } });
  await prisma.ledgerAccount.deleteMany({
    where: { code: { in: ids.accountCodes } },
  });
  await prisma.milestone.deleteMany({ where: { id: ids.milestoneId } });
  await prisma.contract.deleteMany({ where: { id: ids.contractId } });
  await prisma.job.deleteMany({ where: { id: ids.jobId } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: ids.userIds } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the real-Postgres integration harness", () => {
  it("connects to the configured test database, not a Prisma mock or dev DB", async () => {
    const rows = await prisma.$queryRaw<Array<{ databaseName: string }>>`
      SELECT current_database() AS "databaseName"
    `;
    const configuredName = databaseNameFromUrl(process.env.DATABASE_URL ?? "");

    expect(configuredName).toContain("_test");
    expect(rows).toEqual([{ databaseName: configuredName }]);
  });

  it("round-trips user, contract, milestone and balanced journal factories", async () => {
    const fixture = await prisma.$transaction(async (tx) => {
      const graph = await createTestContract(tx, { amountMinor: 250_000 });
      const milestone = await createTestMilestone(tx, {
        contractId: graph.contract.id,
        amountMinor: 250_000,
      });
      const ledger = await createTestLedgerJournal(tx, {
        referenceType: "ESCROW_FUND",
        referenceId: milestone.id,
        amountMinor: 250_000,
      });
      return { graph, milestone, ledger };
    });
    committed = {
      userIds: [fixture.graph.client.id, fixture.graph.freelancer.id],
      jobId: fixture.graph.job.id,
      contractId: fixture.graph.contract.id,
      milestoneId: fixture.milestone.id,
      journalId: fixture.ledger.journal.id,
      accountCodes: fixture.ledger.accountCodes,
    };

    const contract = await prisma.contract.findUniqueOrThrow({
      where: { id: fixture.graph.contract.id },
      include: {
        job: true,
        client: { include: { wallet: true } },
        freelancer: { include: { wallet: true } },
        milestones: true,
      },
    });
    expect(contract.job.id).toBe(fixture.graph.job.id);
    expect(contract.client.role).toBe("CLIENT");
    expect(contract.freelancer.role).toBe("FREELANCER");
    expect(contract.client.wallet?.balanceMinor).toBe(0);
    expect(contract.freelancer.wallet?.balanceMinor).toBe(0);
    expect(contract.milestones.map((row) => row.id)).toEqual([
      fixture.milestone.id,
    ]);

    const journal = await prisma.ledgerJournal.findUniqueOrThrow({
      where: { id: fixture.ledger.journal.id },
      include: { entries: true },
    });
    expect(journal.referenceId).toBe(fixture.milestone.id);
    expect(journal.entries).toHaveLength(2);
    expect(
      journal.entries.reduce((sum, entry) => sum + entry.debitMinor, 0),
    ).toBe(250_000);
    expect(
      journal.entries.reduce((sum, entry) => sum + entry.creditMinor, 0),
    ).toBe(250_000);
  });
});
