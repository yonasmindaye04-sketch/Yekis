import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import * as feesModule from "../src/modules/escrow/fees.js";
import {
  seedFundedMilestone,
  cleanupMilestoneFixture,
  type FundedMilestoneFixture,
} from "./helpers/ledger-fixtures.js";

const realCalculateFees = feesModule.calculateFees;
const whtTestOverride: { active: boolean } = { active: false };

vi.spyOn(feesModule, "calculateFees").mockImplementation((params) => {
  const base = realCalculateFees(params);
  if (!whtTestOverride.active) return base;
  const wht = Math.round(params.milestoneAmountMinor * 0.03);
  return {
    ...base,
    withholdingTaxMinor: wht,
    freelancerNetMinor:
      base.grossAmountMinor -
      base.platformFeeFromFreelancerMinor -
      base.paymentProviderFeeMinor -
      wht,
  };
});

const {
  submitMilestone,
  releaseMilestoneFunds,
} = await import("../src/modules/escrow/escrow.service.js");
const {
  recordWithdrawalDisbursementLedger,
  CHART_OF_ACCOUNTS,
} = await import("../src/modules/finance/ledger.service.js");
const {
  getReconciliationSummary,
  listReconciliation,
  getReportsSummary,
  getDashboardSummary,
} = await import("../src/modules/admin/operational.service.js");

const fixtures: FundedMilestoneFixture[] = [];
const extraPaymentIds: string[] = [];
const extraTopUpIds: string[] = [];
const extraUserIds: string[] = [];

async function cleanup() {
  whtTestOverride.active = false;
  if (extraPaymentIds.length > 0) {
    await prisma.paymentTransaction.deleteMany({
      where: { id: { in: extraPaymentIds.splice(0, extraPaymentIds.length) } },
    });
  }
  if (extraTopUpIds.length > 0) {
    await prisma.walletTopUp.deleteMany({
      where: { id: { in: extraTopUpIds.splice(0, extraTopUpIds.length) } },
    });
  }
  for (const fx of fixtures.splice(0, fixtures.length)) {
    await cleanupMilestoneFixture(fx, extraUserIds);
  }
  if (extraUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: extraUserIds.splice(0, extraUserIds.length) } },
    });
  }
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("Cross-page reconciliation, GL 4000/4010/2050 revenue, WHT, and legacy rail rollup", () => {
  it("classifies DEMO-PAY-0009 shape as ONE exception with PENDING_OVERDUE + AMOUNT_VARIANCE across every surface", async () => {
    const fx = await seedFundedMilestone({
      method: "TELEBIRR",
      amountMinor: 900_000,
      tag: "xrecon-demo9",
    });
    fixtures.push(fx);

    const financeUser = await prisma.user.create({
      data: {
        email: `xrecon-fin-${Date.now()}@test.et`,
        phone: `+25198${String(Date.now()).slice(-7)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        staffRole: "FINANCE_ADMIN",
      } as never,
    });
    extraUserIds.push(financeUser.id);

    const supportUser = await prisma.user.create({
      data: {
        email: `xrecon-sup-${Date.now()}@test.et`,
        phone: `+25199${String(Date.now()).slice(-7)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        staffRole: "SUPPORT",
      } as never,
    });
    extraUserIds.push(supportUser.id);

    // Extra milestones on the same contract (PaymentTransaction has unique milestoneId)
    const [mStale, mFresh] = await Promise.all([
      prisma.milestone.create({
        data: {
          contractId: fx.contractId,
          title: "Stale mismatched pending milestone",
          amountMinor: 900_000,
          dueDate: new Date(Date.now() + 7 * 86_400_000),
          escrowState: "DISPUTED",
        },
      }),
      prisma.milestone.create({
        data: {
          contractId: fx.contractId,
          title: "Fresh matching pending milestone",
          amountMinor: 900_000,
          dueDate: new Date(Date.now() + 7 * 86_400_000),
          escrowState: "PAYMENT_PENDING",
        },
      }),
    ]);

    // 1. Stale + mismatched pending payment (DEMO-PAY-0009 case: 3,500,000 vs milestone 900,000, 26h old)
    const staleOverdueTx = await prisma.paymentTransaction.create({
      data: {
        milestoneId: mStale.id,
        provider: "CHAPA",
        providerTransactionId: `XRECON-DEMO9-${Date.now()}`,
        amountMinor: 3_500_000,
        status: "PENDING",
        createdAt: new Date(Date.now() - 26 * 3_600_000),
      },
    });
    extraPaymentIds.push(staleOverdueTx.id);

    // 2. Fresh matching pending payment (2h old, exact 900,000) -> NOT an exception
    const freshPendingTx = await prisma.paymentTransaction.create({
      data: {
        milestoneId: mFresh.id,
        provider: "TELEBIRR",
        providerTransactionId: `XRECON-FRESH-${Date.now()}`,
        amountMinor: 900_000,
        status: "PENDING",
        createdAt: new Date(Date.now() - 2 * 3_600_000),
      },
    });
    extraPaymentIds.push(freshPendingTx.id);

    const [summary, listRes, reportsRes, finDash, supDash] = await Promise.all([
      getReconciliationSummary(),
      listReconciliation({ page: 1, limit: 50 }),
      getReportsSummary(),
      getDashboardSummary({ staffUserId: financeUser.id }),
      getDashboardSummary({ staffUserId: supportUser.id }),
    ]);

    // Exact same summary across all 4 surfaces (badge/dashboard, reports, list, summary helper)
    expect(finDash.reconSummary?.exceptionCount).toBe(summary.exceptionCount);
    expect(finDash.metrics.reconExceptions).toBe(summary.exceptionCount);
    expect(reportsRes.reconciliationSummary?.exceptionCount).toBe(summary.exceptionCount);
    expect(listRes.summary.exceptionCount).toBe(summary.exceptionCount);
    expect(finDash.reconSummary?.totalAbsoluteVarianceMinor).toBe(summary.totalAbsoluteVarianceMinor);
    expect(reportsRes.reconciliationSummary?.totalAbsoluteVarianceMinor).toBe(
      summary.totalAbsoluteVarianceMinor,
    );

    // Role without reconciliation.view does not receive reconSummary
    expect(supDash.reconSummary).toBeNull();

    // ONE exception entry for staleOverdueTx carrying BOTH reasons
    const demo9Exceptions = summary.exceptions.filter((e) => e.id === staleOverdueTx.id);
    expect(demo9Exceptions).toHaveLength(1);
    expect(demo9Exceptions[0]!.reasons).toEqual(["PENDING_OVERDUE", "AMOUNT_VARIANCE"]);
    expect(demo9Exceptions[0]!.expectedPaymentMinor).toBe(900_000);
    expect(demo9Exceptions[0]!.differenceMinor).toBe(2_600_000);

    // Fresh pending payment is NOT flagged as an exception
    expect(summary.exceptions.some((e) => e.id === freshPendingTx.id)).toBe(false);
    // Settled TELEBIRR payment on ESCROW_HELD milestone is MATCHED, NOT an exception
    expect(summary.exceptions.some((e) => e.id === fx.paymentTransactionId)).toBe(false);
  });

  it("computes GL 4000, GL 4010, and non-zero GL 2050 WHT live from LedgerEntry and rolls legacy CHAPA into SUM(rails) == transactionVolumeMinor", async () => {
    const fx = await seedFundedMilestone({
      method: "CBE_BIRR",
      amountMinor: 500_000,
      freelancerTin: "TIN-XRECON-1",
      tag: "xrecon-wht",
    });
    fixtures.push(fx);

    // Wallet-funded client deposits do not create PaymentTransaction rows, so
    // reports must include them as a separate funding source.
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: fx.clientId } });
    const topUp = await prisma.walletTopUp.create({
      data: {
        userId: fx.clientId,
        walletId: wallet.id,
        provider: "CBE_BIRR",
        amountMinor: 250_000,
        referenceNumber: `XRECON-TOPUP-${Date.now()}`,
        status: "APPROVED",
      },
    });
    extraTopUpIds.push(topUp.id);

    await submitMilestone({
      freelancerId: fx.freelancerId,
      milestoneId: fx.milestoneId,
      deliverableUrl: "https://example.test/xrecon.pdf",
    });

    whtTestOverride.active = true;
    try {
      await releaseMilestoneFunds(fx.milestoneId, fx.freelancerId, 500_000);
    } finally {
      whtTestOverride.active = false;
    }

    // Legacy CHAPA settled payment + payout fee (4010) to verify both live GL 4010 & CHAPA legacy rail rollup
    const mLegacy = await prisma.milestone.create({
      data: {
        contractId: fx.contractId,
        title: "Legacy Chapa milestone",
        amountMinor: 120_000,
        dueDate: new Date(Date.now() + 7 * 86_400_000),
        escrowState: "RELEASED",
      },
    });
    const legacyPay = await prisma.paymentTransaction.create({
      data: {
        milestoneId: mLegacy.id,
        provider: "CHAPA",
        providerTransactionId: `XRECON-CHAPA-${Date.now()}`,
        amountMinor: 120_000,
        status: "SUCCESS",
      },
    });
    extraPaymentIds.push(legacyPay.id);

    const disbursementPayout = await prisma.payoutTransaction.create({
      data: {
        userId: fx.freelancerId,
        walletId: (
          await prisma.wallet.findUniqueOrThrow({ where: { userId: fx.freelancerId } })
        ).id,
        amountMinor: 100_000,
        feeMinor: 1_500,
        netAmountMinor: 98_500,
        provider: "TELEBIRR",
        payoutAccountIdentifier: "+251900000001",
        status: "CONFIRMED",
        settledAt: new Date(),
      },
    });
    await prisma.$transaction((tx) =>
      recordWithdrawalDisbursementLedger(tx, {
        userId: fx.freelancerId,
        payoutId: disbursementPayout.id,
        grossAmountMinor: 100_000,
        feeMinor: 1_500,
        netAmountMinor: 98_500,
        provider: "TELEBIRR",
      }),
    );

    try {
      const [reportsRes, gl4000Row, gl4010Row, gl2050Row] = await Promise.all([
        getReportsSummary(),
        prisma.$queryRaw<Array<{ net: number }>>`
          SELECT COALESCE(SUM(e."creditMinor" - e."debitMinor"), 0)::int AS net
          FROM "LedgerEntry" e
          JOIN "LedgerAccount" a ON a.id = e."accountId"
          WHERE a.code = ${CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code}
        `,
        prisma.$queryRaw<Array<{ net: number }>>`
          SELECT COALESCE(SUM(e."creditMinor" - e."debitMinor"), 0)::int AS net
          FROM "LedgerEntry" e
          JOIN "LedgerAccount" a ON a.id = e."accountId"
          WHERE a.code = ${CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code}
        `,
        prisma.$queryRaw<Array<{ net: number }>>`
          SELECT COALESCE(SUM(e."creditMinor" - e."debitMinor"), 0)::int AS net
          FROM "LedgerEntry" e
          JOIN "LedgerAccount" a ON a.id = e."accountId"
          WHERE a.code = ${CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code}
        `,
      ]);

      expect(reportsRes.financial.approvedWalletTopUpsMinor).toBeGreaterThanOrEqual(250_000);
      expect(reportsRes.financial.platformFeesMinor).toBe(gl4000Row[0]!.net);
      expect(reportsRes.financial.disbursementFeesMinor).toBe(gl4010Row[0]!.net);
      expect(reportsRes.financial.disbursementFeesMinor).toBeGreaterThanOrEqual(1_500);
      expect(reportsRes.financial.withholdingMinor).toBe(gl2050Row[0]!.net);
      expect(reportsRes.financial.withholdingMinor).toBeGreaterThanOrEqual(15_000);

      // Rails sum MUST equal total transactionVolumeMinor (including CHAPA in LEGACY bucket)
      const railsSum = reportsRes.rails.reduce((s, r) => s + r.volumeMinor, 0);
      expect(railsSum).toBe(reportsRes.financial.transactionVolumeMinor);
      const legacyRail = reportsRes.rails.find((r) => r.provider === "LEGACY");
      expect(legacyRail?.label).toBe("CHAPA (legacy)");
      expect(legacyRail?.volumeMinor).toBeGreaterThanOrEqual(120_000);
    } finally {
      await prisma.ledgerEntry.deleteMany({
        where: { journal: { idempotencyKey: `payout-${disbursementPayout.id}` } },
      });
      await prisma.ledgerJournal.deleteMany({
        where: { idempotencyKey: `payout-${disbursementPayout.id}` },
      });
      await prisma.payoutTransaction.deleteMany({ where: { id: disbursementPayout.id } });
    }
  });
});
