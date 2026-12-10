/**
 * Every balance change must be backed by a ledger entry.
 *
 * The platform keeps two caches (`LedgerAccount.balanceMinor` and the
 * member-visible `Wallet.balanceMinor`). This suite is the guard the
 * `ledger:check` script applies to a database, expressed as an assertion:
 * after a money path runs, each cache must still equal the sum of the entries
 * that justify it — and the detector itself is tested, so a green run means
 * something.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  seedFundedMilestone,
  cleanupMilestoneFixture,
  type FundedMilestoneFixture,
} from "./helpers/ledger-fixtures.js";
import {
  findAccountDrift,
  findWalletDrift,
  recomputeCachedBalances,
} from "./helpers/ledgerInvariants.js";

const { submitMilestone, releaseMilestoneFunds } = await import(
  "../src/modules/escrow/escrow.service.js"
);
const { recordWithdrawalDisbursementLedger, CHART_OF_ACCOUNTS, getUserAccountCode } =
  await import("../src/modules/finance/ledger.service.js");
const { approveTopUp } = await import("../src/modules/topups/topup.service.js");

const fixtures: FundedMilestoneFixture[] = [];

/**
 * Shared accounts are, by definition, shared with every other suite running
 * against the same test database. A cleanup elsewhere deletes a journal and
 * then recomputes the cache, so for a few milliseconds the account cache is
 * legitimately ahead of its entries. Polling until the invariant settles keeps
 * that window from turning a real assertion into a flaky one: a genuine
 * unjournaled write never settles, so the test still fails after the timeout.
 */
async function settleAccountDrift(codes: string[], timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let drift = await findAccountDrift(codes);
  while (drift.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    drift = await findAccountDrift(codes);
  }
  return drift;
}

/** The account cache minus its entries; 0 means the cache is justified. */
async function accountDriftValue(code: string) {
  const [row] = await findAccountDrift([code]);
  return row ? row.cachedBalanceMinor - row.computedBalanceMinor : 0;
}
const extraUserIds: string[] = [];
const extraTopUpIds: string[] = [];

async function cleanup() {
  if (extraTopUpIds.length > 0) {
    await prisma.walletTopUp.deleteMany({
      where: { id: { in: extraTopUpIds.splice(0, extraTopUpIds.length) } },
    });
  }
  for (const fx of fixtures.splice(0, fixtures.length)) {
    await cleanupMilestoneFixture(fx, extraUserIds);
  }
  if (extraUserIds.length > 0) {
    const codes = extraUserIds.map(getUserAccountCode);
    // Delete whole journals, never single lines: a partial delete trips the
    // `ledger_balance_guard` trigger, which is exactly the guarantee this
    // suite is asserting.
    const touched = await prisma.ledgerEntry.findMany({
      where: { account: { code: { in: codes } } },
      select: { journalId: true },
    });
    const journalIds = Array.from(new Set(touched.map((r) => r.journalId)));
    if (journalIds.length > 0) {
      await prisma.ledgerEntry.deleteMany({
        where: { journalId: { in: journalIds } },
      });
      await prisma.ledgerJournal.deleteMany({
        where: { id: { in: journalIds } },
      });
    }
    await prisma.ledgerAccount.deleteMany({ where: { code: { in: codes } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: extraUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds.splice(0) } } });
  }
  // Deleting the journals above removed entries but not the account caches;
  // restore them so this suite leaves the shared database exactly as it found
  // it. (This is the same bookkeeping any fixture that deletes journals needs.)
  await recomputeCachedBalances([
    CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.ASSET_CBE_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.ASSET_MPESA_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code,
    CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code,
    CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code,
    CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code,
  ]);
}

async function createStaffUser(): Promise<string> {
  const staff = await prisma.user.create({
    data: {
      email: `cinv-staff-${Date.now()}@test.et`,
      phone: `+25197${String(Date.now()).slice(-7)}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_ADMIN",
    } as never,
  });
  extraUserIds.push(staff.id);
  return staff.id;
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("cached balances are always justified by ledger entries", () => {
  it("top-up approval credits the wallet and posts a journal in one step", async () => {
    const staffUserId = await createStaffUser();
    const client = await prisma.user.create({
      data: {
        email: `cinv-topup-${Date.now()}@test.et`,
        phone: `+25196${String(Date.now()).slice(-7)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        wallet: { create: { balanceMinor: 0 } },
      } as never,
    });
    extraUserIds.push(client.id);
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });

    const topUp = await prisma.walletTopUp.create({
      data: {
        userId: client.id,
        walletId: wallet.id,
        provider: "CBE_BIRR",
        amountMinor: 750_000,
        referenceNumber: `CINV-TOPUP-${Date.now()}`,
        status: "PENDING",
      },
    });
    extraTopUpIds.push(topUp.id);

    await approveTopUp({ staffUserId, topUpId: topUp.id });

    const after = await prisma.wallet.findUniqueOrThrow({
      where: { id: wallet.id },
    });
    expect(after.balanceMinor).toBe(750_000);

    // The credit is visible to the member and backed by a journal.
    expect(
      await findWalletDrift([client.id]),
    ).toEqual([]);

    // And the settlement account's cache moved with its entries.
    expect(
      await settleAccountDrift([
        CHART_OF_ACCOUNTS.ASSET_CBE_SETTLEMENT.code,
        getUserAccountCode(client.id),
      ]),
    ).toEqual([]);

    const journals = await prisma.ledgerJournal.findMany({
      where: { referenceType: "WALLET_TOPUP", referenceId: topUp.id },
      select: { idempotencyKey: true },
    });
    expect(journals).toHaveLength(1);
    expect(journals[0]!.idempotencyKey).toBe(`topup-${topUp.id}`);
  });

  it("wallet funding, release and withdrawal keep every cache equal to its entries", async () => {
    const fx = await seedFundedMilestone({
      method: "WALLET",
      amountMinor: 500_000,
      freelancerTin: "TIN-CINV-1",
      tag: "cinv-flow",
    });
    fixtures.push(fx);

    await submitMilestone({
      freelancerId: fx.freelancerId,
      milestoneId: fx.milestoneId,
      deliverableUrl: "https://example.test/cinv.pdf",
    });
    await releaseMilestoneFunds(fx.milestoneId, fx.freelancerId, 500_000);

    const freelancerWallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: fx.freelancerId },
    });
    const payout = await prisma.payoutTransaction.create({
      data: {
        userId: fx.freelancerId,
        walletId: freelancerWallet.id,
        amountMinor: 100_000,
        feeMinor: 1_500,
        netAmountMinor: 98_500,
        provider: "TELEBIRR",
        payoutAccountIdentifier: "+251900000002",
        status: "CONFIRMED",
        settledAt: new Date(),
      },
    });
    await prisma.$transaction(async (tx) => {
      // Mirrors `requestWithdrawal`: the wallet is debited when the payout is
      // requested. That debit is deliberately outside the ledger — the journal
      // is posted when the payout settles (see the assertion below).
      await tx.wallet.update({
        where: { id: freelancerWallet.id },
        data: { balanceMinor: { decrement: payout.amountMinor } },
      });
    });

    // While a payout is in flight the wallet cache is ahead of the ledger by
    // exactly the withdrawn amount: the money has left the member's spendable
    // balance but has not been recognised in the general ledger yet. The gap is
    // bounded by the PayoutTransaction row and closes at settlement, so this is
    // asserted rather than ignored — if the model ever changes, this is where
    // it shows up.
    const inFlight = await findWalletDrift([fx.clientId, fx.freelancerId]);
    expect(inFlight).toHaveLength(1);
    expect(inFlight[0]!.userId).toBe(fx.freelancerId);
    expect(
      inFlight[0]!.walletBalanceMinor - inFlight[0]!.ledgerBalanceMinor,
    ).toBe(-100_000);

    await prisma.$transaction((tx) =>
      recordWithdrawalDisbursementLedger(tx, {
        userId: fx.freelancerId,
        payoutId: payout.id,
        grossAmountMinor: 100_000,
        feeMinor: 1_500,
        netAmountMinor: 98_500,
        provider: "TELEBIRR",
      }),
    );

    expect(await findWalletDrift([fx.clientId, fx.freelancerId])).toEqual([]);

    // Member accounts belong to this fixture alone, so their caches must match
    // their entries exactly. The settlement, escrow and revenue accounts are
    // shared with every other suite in this database: a cleanup elsewhere makes
    // their cache transiently (or, until its own recompute, persistently)
    // disagree, and that drift is not this fixture's. What this fixture owes the
    // shared accounts is a balanced set of journals, asserted below; the
    // whole-database version of this invariant is `scripts/check-ledger-balance.ts`.
    expect(
      await findAccountDrift([
        getUserAccountCode(fx.clientId),
        getUserAccountCode(fx.freelancerId),
      ]),
    ).toEqual([]);

    const fixtureJournals = await prisma.ledgerJournal.findMany({
      where: { referenceId: { in: [fx.milestoneId, payout.id] } },
      select: { id: true, referenceType: true },
    });
    expect(fixtureJournals.length).toBeGreaterThanOrEqual(3);
    for (const journal of fixtureJournals) {
      const legs = await prisma.ledgerEntry.findMany({
        where: { journalId: journal.id },
        select: { debitMinor: true, creditMinor: true },
      });
      const debit = legs.reduce((sum, e) => sum + e.debitMinor, 0);
      const credit = legs.reduce((sum, e) => sum + e.creditMinor, 0);
      expect(debit, `journal ${journal.referenceType} must balance`).toBe(credit);
      expect(debit).toBeGreaterThan(0);
    }

    // The escrow pool keeps nothing from a completed lifecycle: what this
    // milestone credited on funding must equal what its release debited.
    // Scoped to this fixture's journals, because the pool account itself is
    // shared with every other suite running against the same database.
    const escrowLegs = await prisma.ledgerEntry.findMany({
      where: {
        account: { code: CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code },
        journal: { referenceId: fx.milestoneId },
      },
      select: { debitMinor: true, creditMinor: true },
    });
    expect(escrowLegs.length).toBeGreaterThanOrEqual(2);
    expect(
      escrowLegs.reduce((sum, e) => sum + e.creditMinor - e.debitMinor, 0),
    ).toBe(0);
  });

  it("fails when a wallet balance changes without a ledger entry", async () => {
    const user = await prisma.user.create({
      data: {
        email: `cinv-inject-wallet-${Date.now()}@test.et`,
        phone: `+25195${String(Date.now()).slice(-7)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        wallet: { create: { balanceMinor: 0 } },
      } as never,
    });
    extraUserIds.push(user.id);

    const clean = await findWalletDrift([user.id]);
    expect(clean).toEqual([]);

    // Exactly what a "credit the wallet, forget the journal" bug does.
    await prisma.wallet.update({
      where: { userId: user.id },
      data: { balanceMinor: { increment: 42_000 } },
    });

    const drifted = await findWalletDrift([user.id]);
    expect(drifted).toEqual([
      { userId: user.id, walletBalanceMinor: 42_000, ledgerBalanceMinor: 0 },
    ]);
  });

  it("fails when a LedgerAccount cached balance changes without entries", async () => {
    const code = CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.code;
    const before = await prisma.ledgerAccount.findUnique({
      where: { code },
      select: { balanceMinor: true },
    });
    if (!before) {
      // The account is created by the first posting; make sure it exists so the
      // injection is about the cache, not about a missing row.
      await prisma.ledgerAccount.create({
        data: { code, name: "Telebirr Settlement", type: "ASSET", currency: "ETB" },
      });
    }

    expect(await settleAccountDrift([code])).toEqual([]);

    await prisma.ledgerAccount.update({
      where: { code },
      data: { balanceMinor: { increment: 1_000 } },
    });

    // The delta, not an absolute list: another suite may be settling its own
    // cleanup on this shared account at the same moment.
    expect(await accountDriftValue(code)).toBe(1_000);

    // Restore: the suite must not leave the shared database drifted.
    await recomputeCachedBalances([code]);
    expect(await settleAccountDrift([code])).toEqual([]);
  });
});
