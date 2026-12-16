/**
 * Real-Postgres factories for integration scenarios.
 *
 * Every function takes the transaction client supplied by
 * `prisma.$transaction(async (tx) => ...)`. This keeps a multi-row scenario
 * atomic and makes it explicit that these helpers must not be replaced with a
 * Prisma mock. Unique identities are generated per call; callers still own
 * cleanup of rows committed outside their scenario transaction.
 */
import { randomInt, randomUUID } from "node:crypto";
import {
  Prisma,
  type Contract,
  type Job,
  type LedgerEntry,
  type LedgerJournal,
  type Milestone,
  type User,
} from "@prisma/client";
import {
  postJournalEntry,
  type JournalEntryLine,
} from "../../src/modules/finance/ledger.service.js";

export type IntegrationDb = Prisma.TransactionClient;

export async function createTestUser(
  db: IntegrationDb,
  data: Partial<Prisma.UserCreateInput> = {},
): Promise<User> {
  const token = randomUUID().slice(0, 8);
  return db.user.create({
    data: {
      email: `integration-${token}@test.et`,
      phone: `+2519${randomInt(10_000_000, 100_000_000)}`,
      passwordHash: "integration-test-not-a-password-hash",
      role: "CLIENT",
      wallet: { create: { balanceMinor: 0 } },
      ...data,
    },
  });
}

export interface TestContractOptions {
  /** Existing participants are reused; missing participants are created. */
  clientId?: string;
  freelancerId?: string;
  /** Reuse a job, or let the factory create one owned by the client. */
  jobId?: string;
  amountMinor?: number;
  contract?: Partial<
    Omit<
      Prisma.ContractUncheckedCreateInput,
      "jobId" | "clientId" | "freelancerId"
    >
  >;
  job?: Partial<Omit<Prisma.JobUncheckedCreateInput, "clientId">>;
}

export interface TestContractFixture {
  client: User;
  freelancer: User;
  job: Job;
  contract: Contract;
}

export async function createTestContract(
  db: IntegrationDb,
  options: TestContractOptions = {},
): Promise<TestContractFixture> {
  const client = options.clientId
    ? await db.user.findUniqueOrThrow({ where: { id: options.clientId } })
    : await createTestUser(db, { role: "CLIENT" });
  const freelancer = options.freelancerId
    ? await db.user.findUniqueOrThrow({ where: { id: options.freelancerId } })
    : await createTestUser(db, { role: "FREELANCER" });
  const amountMinor = options.amountMinor ?? 100_000;
  const now = new Date();
  const token = randomUUID().slice(0, 8);

  const job = options.jobId
    ? await db.job.findUniqueOrThrow({ where: { id: options.jobId } })
    : await db.job.create({
        data: {
          clientId: client.id,
          title: `Integration contract ${token}`,
          description: "Real-Postgres integration fixture job.",
          category: "WEB_APP_DEVELOPMENT",
          budgetMinMinor: amountMinor,
          budgetMaxMinor: amountMinor,
          deadline: new Date(now.getTime() + 30 * 86_400_000),
          proposedMilestones: [],
          ...options.job,
        },
      });

  const contract = await db.contract.create({
    data: {
      jobId: job.id,
      clientId: client.id,
      freelancerId: freelancer.id,
      templateVersion: "integration-test",
      documentStoragePath: `integration-test/${token}.pdf`,
      status: "ACTIVE",
      clientAcceptedAt: now,
      freelancerAcceptedAt: now,
      ...options.contract,
    },
  });

  return { client, freelancer, job, contract };
}

export async function createTestMilestone(
  db: IntegrationDb,
  options: {
    contractId: string;
    amountMinor?: number;
    data?: Partial<Omit<Prisma.MilestoneUncheckedCreateInput, "contractId">>;
  },
): Promise<Milestone> {
  return db.milestone.create({
    data: {
      contractId: options.contractId,
      title: `Integration milestone ${randomUUID().slice(0, 8)}`,
      amountMinor: options.amountMinor ?? 100_000,
      dueDate: new Date(Date.now() + 7 * 86_400_000),
      escrowState: "PAYMENT_PENDING",
      ...options.data,
    },
  });
}

export interface TestLedgerJournalOptions {
  referenceType?: string;
  referenceId?: string;
  idempotencyKey?: string;
  description?: string;
  amountMinor?: number;
  /** Supply real escrow entries when a scenario needs them; otherwise a
   * balanced pair of test-only ASSET/LIABILITY accounts is created. */
  entries?: JournalEntryLine[];
}

export interface TestLedgerJournalFixture {
  journal: LedgerJournal & { entries: LedgerEntry[] };
  accountCodes: string[];
}

export async function createTestLedgerJournal(
  db: IntegrationDb,
  options: TestLedgerJournalOptions = {},
): Promise<TestLedgerJournalFixture> {
  const token = randomUUID();
  const amountMinor = options.amountMinor ?? 100_000;
  const entries = options.entries ?? [
    {
      accountCode: `TEST-ASSET-${token}`,
      accountName: "Integration test asset",
      accountType: "ASSET" as const,
      debitMinor: amountMinor,
    },
    {
      accountCode: `TEST-LIABILITY-${token}`,
      accountName: "Integration test liability",
      accountType: "LIABILITY" as const,
      creditMinor: amountMinor,
    },
  ];

  const posted = await postJournalEntry(db, {
    idempotencyKey: options.idempotencyKey ?? `integration-${token}`,
    referenceType: options.referenceType ?? "INTEGRATION_TEST",
    referenceId: options.referenceId,
    description: options.description ?? "Real-Postgres integration fixture",
    entries,
  });
  const journal = await db.ledgerJournal.findUniqueOrThrow({
    where: { id: posted.id },
    include: { entries: true },
  });

  return {
    journal,
    accountCodes: Array.from(new Set(entries.map((entry) => entry.accountCode))),
  };
}
