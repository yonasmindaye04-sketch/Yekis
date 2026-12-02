/**
 * Hermetic ledger test fixtures and before/after snapshot helpers.
 *
 * Unlike direct-Prisma fixture helpers that insert milestones straight into
 * ESCROW_HELD or DISPUTED without posting an ESCROW_FUND journal,
 * `seedFundedMilestone()` drives the real funding path (`fundMilestoneFromWallet`
 * or `handlePaymentWebhook`), so `2000-LIABILITY-ESCROW` starts properly backed.
 */
import { prisma } from "../../src/lib/prisma.js";
import { env } from "../../src/config/env.js";
import { calculateFees } from "../../src/modules/escrow/fees.js";
import {
  fundMilestoneFromWallet,
  handlePaymentWebhook,
} from "../../src/modules/escrow/escrow.service.js";
import {
  fundGigOrderFromWallet,
  createGigOrder,
} from "../../src/modules/gigs/gig.service.js";
import {
  CHART_OF_ACCOUNTS,
  getUserAccountCode,
  recordWalletTopUpLedger,
} from "../../src/modules/finance/ledger.service.js";

export type FundingMethod = "WALLET" | "TELEBIRR" | "CBE_BIRR" | "M_PESA";

let fixtureSeq = 0;

export interface AccountSnapshot {
  code: string;
  type: string;
  cachedBalanceMinor: number;
  entryBalanceMinor: number;
}

export interface LedgerSnapshot {
  takenAt: Date;
  accounts: Map<string, AccountSnapshot>;
  existingJournalIds: Set<string>;
  existingFeeCreditIds: Set<string>;
  poaFeeMinor: number;
  poaWithholdingMinor: number;
  fcFeeMinor: number;
  fcWithholdingMinor: number;
}

export async function snapshotLedgerState(
  extraAccountCodes: string[] = [],
): Promise<LedgerSnapshot> {
  const takenAt = new Date();
  const codes = Array.from(
    new Set([
      CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.code,
      CHART_OF_ACCOUNTS.ASSET_CBE_SETTLEMENT.code,
      CHART_OF_ACCOUNTS.ASSET_MPESA_SETTLEMENT.code,
      CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code,
      CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code,
      CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code,
      CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code,
      ...extraAccountCodes,
    ]),
  );

  const [accounts, entrySums, journalIds, feeCreditIds, poa, fcAgg] =
    await Promise.all([
      prisma.ledgerAccount.findMany({
        where: { code: { in: codes } },
        select: { id: true, code: true, type: true, balanceMinor: true },
      }),
      prisma.$queryRaw<
        Array<{ code: string; debits: number; credits: number }>
      >`
        SELECT
          a.code,
          COALESCE(SUM(e."debitMinor"), 0)::int AS debits,
          COALESCE(SUM(e."creditMinor"), 0)::int AS credits
        FROM "LedgerAccount" a
        LEFT JOIN "LedgerEntry" e ON e."accountId" = a.id
        WHERE a.code = ANY(${codes})
        GROUP BY a.code
      `,
      prisma.ledgerJournal.findMany({ select: { id: true } }),
      prisma.platformFeeCredit.findMany({ select: { id: true } }),
      prisma.platformOperatingAccount.findUnique({ where: { id: "singleton" } }),
      prisma.platformFeeCredit.aggregate({
        _sum: {
          feeFromFreelancerMinor: true,
          feeFromClientMinor: true,
          withholdingMinor: true,
        },
      }),
    ]);

  const sumsByCode = new Map(entrySums.map((r) => [r.code, r]));
  const map = new Map<string, AccountSnapshot>();
  for (const code of codes) {
    const acc = accounts.find((a) => a.code === code);
    const sums = sumsByCode.get(code);
    const debits = sums?.debits ?? 0;
    const credits = sums?.credits ?? 0;
    const type = acc?.type ?? (code.startsWith("1") ? "ASSET" : "LIABILITY");
    const entryBalance =
      type === "ASSET" || type === "EXPENSE"
        ? debits - credits
        : credits - debits;
    map.set(code, {
      code,
      type,
      cachedBalanceMinor: acc?.balanceMinor ?? 0,
      entryBalanceMinor: entryBalance,
    });
  }

  return {
    takenAt,
    accounts: map,
    existingJournalIds: new Set(journalIds.map((j) => j.id)),
    existingFeeCreditIds: new Set(feeCreditIds.map((f) => f.id)),
    poaFeeMinor: poa?.accumulatedFeeMinor ?? 0,
    poaWithholdingMinor: poa?.accumulatedWithholdingMinor ?? 0,
    fcFeeMinor:
      (fcAgg._sum.feeFromFreelancerMinor ?? 0) +
      (fcAgg._sum.feeFromClientMinor ?? 0),
    fcWithholdingMinor: fcAgg._sum.withholdingMinor ?? 0,
  };
}

export interface FundedMilestoneFixture {
  clientId: string;
  freelancerId: string;
  jobId: string;
  contractId: string;
  milestoneId: string;
  paymentTransactionId?: string;
}

export async function seedFundedMilestone(params?: {
  method?: FundingMethod;
  amountMinor?: number;
  freelancerTin?: string;
  tag?: string;
}): Promise<FundedMilestoneFixture> {
  fixtureSeq += 1;
  const seq = fixtureSeq;
  const method = params?.method ?? "WALLET";
  const amountMinor = params?.amountMinor ?? 100_000;
  const tag = params?.tag ?? "lfx";
  const now = new Date();
  const stamp = Date.now();
  const phoneSuffix = String((stamp % 10_000_000) + seq * 37).padStart(8, "0").slice(-8);

  const client = await prisma.user.create({
    data: {
      email: `${tag}-client-${seq}-${stamp}@test.et`,
      phone: `+25191${phoneSuffix}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    } as never,
    include: { wallet: true },
  });

  const flPhoneSuffix = String((stamp % 10_000_000) + seq * 53 + 11).padStart(8, "0").slice(-8);
  const freelancer = await prisma.user.create({
    data: {
      email: `${tag}-fl-${seq}-${stamp}@test.et`,
      phone: `+25192${flPhoneSuffix}`,
      passwordHash: "not-a-real-hash",
      role: "FREELANCER",
      phoneVerifiedAt: now,
      kyc: {
        create: {
          tier: "TIER_2",
          status: "VERIFIED",
          ...(params?.freelancerTin ? { tin: params.freelancerTin } : {}),
        },
      },
      wallet: { create: { balanceMinor: 0 } },
    } as never,
    include: { wallet: true },
  });

  const job = await prisma.job.create({
    data: {
      clientId: client.id,
      title: `Ledger Fixture Job ${seq}`,
      description: "Service-funded escrow test fixture job.",
      category: "WEB_APP_DEVELOPMENT",
      budgetMinMinor: amountMinor,
      budgetMaxMinor: amountMinor,
      deadline: new Date(now.getTime() + 30 * 86_400_000),
      proposedMilestones: [],
    },
  });

  const contract = await prisma.contract.create({
    data: {
      jobId: job.id,
      clientId: client.id,
      freelancerId: freelancer.id,
      templateVersion: "test",
      documentStoragePath: "test/doc.pdf",
      status: "ACTIVE",
      clientAcceptedAt: now,
      freelancerAcceptedAt: now,
    },
  });

  const milestone = await prisma.milestone.create({
    data: {
      contractId: contract.id,
      title: `Milestone ${seq}`,
      amountMinor,
      dueDate: new Date(now.getTime() + 7 * 86_400_000),
      escrowState: "PAYMENT_PENDING",
    },
  });

  const fees = calculateFees({
    milestoneAmountMinor: amountMinor,
    freelancerHasTin: Boolean(params?.freelancerTin),
  });

  let paymentTransactionId: string | undefined;

  if (method === "WALLET") {
    const topUpId = `fx-topup-${milestone.id}`;
    await prisma.$transaction(async (tx) => {
      await tx.wallet.update({
        where: { userId: client.id },
        data: { balanceMinor: { increment: fees.clientTotalChargeMinor } },
      });
      await recordWalletTopUpLedger(tx, {
        userId: client.id,
        topUpId,
        amountMinor: fees.clientTotalChargeMinor,
        provider: "TELEBIRR",
      });
    });
    await fundMilestoneFromWallet({ clientId: client.id, milestoneId: milestone.id });
  } else {
    const providerTxId = `FX-${method}-${seq}-${stamp}`;
    const payment = await prisma.paymentTransaction.create({
      data: {
        milestoneId: milestone.id,
        provider: method as never,
        providerTransactionId: providerTxId,
        amountMinor: fees.clientTotalChargeMinor,
        status: "PENDING",
        withholdingTaxMinor: fees.withholdingTaxMinor,
      },
    });
    paymentTransactionId = payment.id;
    await handlePaymentWebhook({
      provider: method as never,
      providerTransactionId: providerTxId,
      status: "SUCCESS",
      rawPayload: { fixture: true },
    });
  }

  return {
    clientId: client.id,
    freelancerId: freelancer.id,
    jobId: job.id,
    contractId: contract.id,
    milestoneId: milestone.id,
    paymentTransactionId,
  };
}

export async function cleanupMilestoneFixture(
  fx: FundedMilestoneFixture,
  extraUserIds: string[] = [],
) {
  const userIds = Array.from(
    new Set([fx.clientId, fx.freelancerId, ...extraUserIds].filter(Boolean)),
  );
  const contractMilestones = await prisma.milestone.findMany({
    where: { contractId: fx.contractId },
    select: { id: true },
  });
  const milestoneIds = Array.from(
    new Set([fx.milestoneId, ...contractMilestones.map((m) => m.id)]),
  );
  const disputes = await prisma.dispute.findMany({
    where: { OR: [{ milestoneId: { in: milestoneIds } }, { contractId: fx.contractId }] },
    select: { id: true },
  });
  const disputeIds = disputes.map((d) => d.id);
  const payouts = userIds.length
    ? await prisma.payoutTransaction.findMany({
        where: { userId: { in: userIds } },
        select: { id: true },
      })
    : [];
  const payoutIds = payouts.map((p) => p.id);

  await prisma.platformFeeCredit.deleteMany({ where: { milestoneId: { in: milestoneIds } } });
  const journalFilter = {
    OR: [
      { referenceId: { in: [...milestoneIds, ...payoutIds] } },
      ...milestoneIds.map((id) => ({ idempotencyKey: `topup-fx-topup-${id}` })),
      ...payoutIds.map((id) => ({ idempotencyKey: `payout-${id}` })),
    ],
  };
  await prisma.ledgerEntry.deleteMany({ where: { journal: journalFilter } });
  await prisma.ledgerJournal.deleteMany({ where: journalFilter });
  if (disputeIds.length > 0) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: disputeIds } } });
    await prisma.disputeEvidence.deleteMany({ where: { disputeId: { in: disputeIds } } });
    await prisma.dispute.deleteMany({ where: { id: { in: disputeIds } } });
  }
  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        { entityId: { in: milestoneIds } },
        ...(userIds.length > 0 ? [{ userId: { in: userIds } }] : []),
      ],
    },
  });
  await prisma.notification.deleteMany({
    where: userIds.length > 0 ? { userId: { in: userIds } } : { id: "__none__" },
  });
  await prisma.paymentTransaction.deleteMany({ where: { milestoneId: { in: milestoneIds } } });
  await prisma.milestone.deleteMany({ where: { id: { in: milestoneIds } } });
  await prisma.contract.deleteMany({ where: { id: fx.contractId } });
  await prisma.job.deleteMany({ where: { id: fx.jobId } });
  if (userIds.length > 0) {
    const userAccountCodes = userIds.map(getUserAccountCode);
    const lingeringEntries = await prisma.ledgerEntry.findMany({
      where: { account: { code: { in: userAccountCodes } } },
      select: { journalId: true },
    });
    if (lingeringEntries.length > 0) {
      const jIds = Array.from(new Set(lingeringEntries.map((e) => e.journalId)));
      await prisma.ledgerEntry.deleteMany({ where: { journalId: { in: jIds } } });
      await prisma.ledgerJournal.deleteMany({ where: { id: { in: jIds } } });
    }
    await prisma.payoutTransaction.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.phoneVerificationCode.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.ledgerAccount.deleteMany({
      where: { code: { in: userAccountCodes } },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

export async function seedFundedGigOrder(params?: {
  amountMinor?: number;
  freelancerTin?: string;
  tag?: string;
}) {
  fixtureSeq += 1;
  const seq = fixtureSeq;
  const amountMinor = params?.amountMinor ?? 100_000;
  const tag = params?.tag ?? "gfx";
  const stamp = Date.now();
  const phoneA = String((stamp % 10_000_000) + seq * 61).padStart(8, "0").slice(-8);
  const phoneB = String((stamp % 10_000_000) + seq * 71 + 19).padStart(8, "0").slice(-8);

  const client = await prisma.user.create({
    data: {
      email: `${tag}-client-${seq}-${stamp}@test.et`,
      phone: `+25193${phoneA}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  const freelancer = await prisma.user.create({
    data: {
      email: `${tag}-fl-${seq}-${stamp}@test.et`,
      phone: `+25194${phoneB}`,
      passwordHash: "not-a-real-hash",
      role: "FREELANCER",
      kyc: {
        create: {
          tier: "TIER_2",
          status: "VERIFIED",
          ...(params?.freelancerTin ? { tin: params.freelancerTin } : {}),
        },
      },
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });

  const gig = await prisma.gig.create({
    data: {
      freelancerId: freelancer.id,
      title: `Ledger Gig Fixture ${seq}`,
      category: "WEB_APP_DEVELOPMENT",
      description: "Service-funded gig escrow test fixture description long enough.",
      tags: [],
      requirements: [],
      mediaUrls: [],
      status: "ACTIVE",
    } as never,
  });
  const pkg = await prisma.gigPackage.create({
    data: {
      gigId: gig.id,
      tier: "BASIC",
      title: "Basic",
      description: "Basic package.",
      deliveryDays: 7,
      revisionsIncluded: 1,
      priceMinor: amountMinor,
    } as never,
  });
  const order = await createGigOrder({
    clientId: client.id,
    input: { packageId: pkg.id },
  });

  const fees = calculateFees({
    milestoneAmountMinor: amountMinor,
    freelancerHasTin: Boolean(params?.freelancerTin),
  });
  const topUpId = `fx-gig-topup-${order.id}`;
  await prisma.$transaction(async (tx) => {
    await tx.wallet.update({
      where: { userId: client.id },
      data: { balanceMinor: { increment: fees.clientTotalChargeMinor } },
    });
    await recordWalletTopUpLedger(tx, {
      userId: client.id,
      topUpId,
      amountMinor: fees.clientTotalChargeMinor,
      provider: "TELEBIRR",
    });
  });

  await fundGigOrderFromWallet({ clientId: client.id, orderId: order.id });

  return {
    clientId: client.id,
    freelancerId: freelancer.id,
    gigId: gig.id,
    packageId: pkg.id,
    orderId: order.id,
    amountMinor,
    feeRateClient: env.PLATFORM_FEE_RATE_CLIENT,
  };
}
