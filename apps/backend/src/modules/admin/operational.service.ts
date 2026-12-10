// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { objectStoreClient } from "../../lib/objectStore.js";
import { env } from "../../config/env.js";
import { calculateFees } from "../escrow/fees.js";
import { CHART_OF_ACCOUNTS } from "../finance/ledger.service.js";
import { hasPermission } from "./permissions.js";

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export type ReconReason = "PAID_NOT_HELD" | "AMOUNT_VARIANCE" | "PENDING_OVERDUE";
export type ReconStatus = "MATCHED" | "MISMATCH" | "PENDING" | "FAILED";

const FUNDED_OR_SETTLED_ESCROW_STATES = new Set([
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "ACCEPTED",
  "RELEASED",
  "DISPUTED",
  "REFUNDED",
  "PARTIAL_REFUND",
]);

export function classifyPaymentTransaction<
  T extends {
    id: string;
    providerTransactionId: string;
    provider: string;
    amountMinor: number;
    status: string;
    createdAt: Date;
    milestone?: {
      id: string;
      title: string;
      escrowState: string;
      amountMinor: number;
      contract?: {
        job?: { title: string };
        client?: { email: string };
        freelancer?: { kyc?: { tin: string | null } | null };
      };
    } | null;
  },
>(tx: T, now: Date = new Date(), staleHours: number = env.PENDING_PAYMENT_STALE_HOURS) {
  const expectedPaymentMinor = tx.milestone
    ? calculateFees({
        milestoneAmountMinor: tx.milestone.amountMinor,
        freelancerHasTin: Boolean(tx.milestone.contract?.freelancer?.kyc?.tin),
      }).clientTotalChargeMinor
    : null;

  const differenceMinor =
    expectedPaymentMinor !== null ? tx.amountMinor - expectedPaymentMinor : null;

  const reasons: ReconReason[] = [];
  let reconciliationStatus: ReconStatus;

  if (tx.status === "FAILED") {
    reconciliationStatus = "FAILED";
  } else if (tx.status === "SUCCESS") {
    if (!tx.milestone || !FUNDED_OR_SETTLED_ESCROW_STATES.has(tx.milestone.escrowState)) {
      reasons.push("PAID_NOT_HELD");
    }
    if (differenceMinor !== null && differenceMinor !== 0) {
      reasons.push("AMOUNT_VARIANCE");
    }
    reconciliationStatus = reasons.length > 0 ? "MISMATCH" : "MATCHED";
  } else {
    const ageHours = (now.getTime() - tx.createdAt.getTime()) / 3_600_000;
    if (ageHours >= staleHours) {
      reasons.push("PENDING_OVERDUE");
    }
    if (differenceMinor !== null && differenceMinor !== 0) {
      reasons.push("AMOUNT_VARIANCE");
    }
    reconciliationStatus = "PENDING";
  }

  return {
    ...tx,
    expectedPaymentMinor,
    reconciliationStatus,
    differenceMinor,
    reasons,
    isException: reasons.length > 0,
  };
}

interface RawReconJoinRow {
  id: string;
  milestoneId: string;
  provider: string;
  providerTransactionId: string;
  amountMinor: number;
  status: string;
  withholdingTaxMinor: number;
  rawWebhookPayload: unknown;
  createdAt: Date;
  msId: string | null;
  msTitle: string | null;
  msEscrowState: string | null;
  msAmountMinor: number | null;
  jobTitle: string | null;
  clientEmail: string | null;
  freelancerTin: string | null;
}

async function fetchClassifiedReconciliationRows(
  now: Date = new Date(),
  staleHours: number = env.PENDING_PAYMENT_STALE_HOURS,
) {
  // Single atomic LEFT JOIN query avoids multi-query Prisma include races during
  // concurrent test/cleanup writes and reads a consistent PostgreSQL snapshot.
  const rawRows = await prisma.$queryRaw<RawReconJoinRow[]>`
    SELECT
      pt.id,
      pt."milestoneId",
      pt.provider::text AS provider,
      pt."providerTransactionId",
      pt."amountMinor",
      pt.status,
      pt."withholdingTaxMinor",
      pt."rawWebhookPayload",
      pt."createdAt",
      m.id AS "msId",
      m.title AS "msTitle",
      m."escrowState"::text AS "msEscrowState",
      m."amountMinor" AS "msAmountMinor",
      j.title AS "jobTitle",
      cu.email AS "clientEmail",
      fk.tin AS "freelancerTin"
    FROM "PaymentTransaction" pt
    LEFT JOIN "Milestone" m ON m.id = pt."milestoneId"
    LEFT JOIN "Contract" c ON c.id = m."contractId"
    LEFT JOIN "Job" j ON j.id = c."jobId"
    LEFT JOIN "User" cu ON cu.id = c."clientId"
    LEFT JOIN "KycRecord" fk ON fk."userId" = c."freelancerId"
    ORDER BY pt."createdAt" DESC
  `;

  return rawRows.map((r) => {
    const milestone =
      r.msId !== null && r.msTitle !== null && r.msEscrowState !== null && r.msAmountMinor !== null
        ? {
            id: r.msId,
            title: r.msTitle,
            escrowState: r.msEscrowState,
            amountMinor: Number(r.msAmountMinor),
            contract:
              r.jobTitle !== null || r.clientEmail !== null
                ? {
                    job: { title: r.jobTitle ?? "" },
                    client: { email: r.clientEmail ?? "" },
                    freelancer: {
                      kyc: r.freelancerTin ? { tin: r.freelancerTin } : null,
                    },
                  }
                : undefined,
          }
        : null;

    return classifyPaymentTransaction(
      {
        id: r.id,
        milestoneId: r.milestoneId,
        provider: r.provider,
        providerTransactionId: r.providerTransactionId,
        amountMinor: Number(r.amountMinor),
        status: r.status,
        withholdingTaxMinor: Number(r.withholdingTaxMinor),
        rawWebhookPayload: r.rawWebhookPayload,
        createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt),
        milestone,
      },
      now,
      staleHours,
    );
  });
}

function summarizeClassifiedRecon(
  classified: ReturnType<typeof classifyPaymentTransaction>[],
  now: Date,
  staleHours: number,
) {
  const exceptions = classified.filter((r) => r.isException);

  let matchedCount = 0;
  let mismatchCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  for (const r of classified) {
    if (r.reconciliationStatus === "MATCHED") matchedCount += 1;
    else if (r.reconciliationStatus === "MISMATCH") mismatchCount += 1;
    else if (r.reconciliationStatus === "PENDING") pendingCount += 1;
    else if (r.reconciliationStatus === "FAILED") failedCount += 1;
  }

  return {
    totalCount: classified.length,
    matchedCount,
    mismatchCount,
    pendingCount,
    failedCount,
    exceptionCount: exceptions.length,
    totalAbsoluteVarianceMinor: exceptions.reduce(
      (sum, r) => sum + Math.abs(r.differenceMinor ?? 0),
      0,
    ),
    exceptions,
    staleThresholdHours: staleHours,
    computedAt: now.toISOString(),
  };
}

export async function getReconciliationSummary(now: Date = new Date()) {
  const staleHours = env.PENDING_PAYMENT_STALE_HOURS;
  const classified = await fetchClassifiedReconciliationRows(now, staleHours);
  return summarizeClassifiedRecon(classified, now, staleHours);
}

function eatMonthKey(date: Date): string {
  const eat = new Date(date.getTime() + EAT_OFFSET_MS);
  return `${eat.getUTCFullYear()}-${String(eat.getUTCMonth() + 1).padStart(2, "0")}`;
}

function trailingEatMonthKeys(now: Date, count = 6): string[] {
  const eatNow = new Date(now.getTime() + EAT_OFFSET_MS);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(
      Date.UTC(eatNow.getUTCFullYear(), eatNow.getUTCMonth() - i, 1),
    );
    out.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
    );
  }
  return out;
}

// === RECONCILIATION ===
/**
 * Reconciliation between payment-provider records (PaymentTransaction) and the
 * internal escrow/ledger state (Milestone escrowState). Uses the shared
 * `classifyPaymentTransaction` / `getReconciliationSummary` aggregator so badge,
 * Overview, Reports, Reconciliation, and Action Center agree 1:1.
 */
export async function listReconciliation(params: {
  page: number;
  limit: number;
  recStatus?: string;
  provider?: string;
  q?: string;
}) {
  const { page, limit } = params;
  const now = new Date();
  const staleHours = env.PENDING_PAYMENT_STALE_HOURS;
  const allClassified = await fetchClassifiedReconciliationRows(now, staleHours);
  const summary = summarizeClassifiedRecon(allClassified, now, staleHours);

  const byProvider =
    params.provider && params.provider !== "ALL"
      ? allClassified.filter((r) => r.provider === params.provider)
      : allClassified;

  const byStatus =
    params.recStatus && params.recStatus !== "ALL"
      ? byProvider.filter((r) =>
          params.recStatus === "EXCEPTION"
            ? r.isException
            : r.reconciliationStatus === params.recStatus,
        )
      : byProvider;

  const needle = params.q?.trim().toLowerCase() ?? "";
  const filtered =
    needle.length >= 2
      ? byStatus.filter(
          (r) =>
            r.providerTransactionId.toLowerCase().includes(needle) ||
            r.id.toLowerCase().includes(needle) ||
            (r.milestone?.title?.toLowerCase().includes(needle) ?? false) ||
            (r.milestone?.contract?.job?.title?.toLowerCase().includes(needle) ?? false) ||
            (r.milestone?.contract?.client?.email?.toLowerCase().includes(needle) ?? false),
        )
      : byStatus;

  const paged = filtered.slice((page - 1) * limit, page * limit);
  return {
    items: paged,
    total: filtered.length,
    page,
    pageSize: limit,
    summary,
  };
}

// === REPORTS SUMMARY ===
export async function getReportsSummary() {
  const now = new Date();
  const monthKeys = trailingEatMonthKeys(now, 6);
  const firstMonth = monthKeys[0] ?? "2026-01";
  const [startY = 2026, startM = 1] = firstMonth.split("-").map(Number);
  const windowStart = new Date(Date.UTC(startY, startM - 1, 1) - EAT_OFFSET_MS);

  const [
    paymentsAgg,
    approvedWalletTopUpsAgg,
    milestonesAgg,
    refundsAgg,
    payoutsAgg,
    platformAccount,
    feeCreditsAgg,
    glRevenueSums,
    windowGl4000Entries,
    clientCount,
    freelancerCount,
    contractAgg,
    disputeAgg,
    flagCount,
    failedPayments,
    failedPayouts,
    windowPayments,
    windowPayouts,
    windowRefundedMilestones,
    paymentByRail,
    payoutByRail,
    completedContracts,
    completedGigOrders,
    reconciliationSummary,
  ] = await Promise.all([
    prisma.paymentTransaction.aggregate({
      _sum: { amountMinor: true },
      where: { status: "SUCCESS" },
    }),
    prisma.walletTopUp.aggregate({
      _sum: { amountMinor: true },
      where: { status: "APPROVED" },
    }),
    prisma.milestone.aggregate({
      _sum: { amountMinor: true },
      where: { escrowState: "RELEASED" },
    }),
    prisma.milestone.aggregate({
      _sum: { amountMinor: true },
      where: { escrowState: { in: ["REFUNDED", "PARTIAL_REFUND"] } },
    }),
    prisma.payoutTransaction.aggregate({
      _sum: { netAmountMinor: true },
      where: { status: "CONFIRMED" },
    }),
    prisma.platformOperatingAccount.findUnique({ where: { id: "singleton" } }),
    prisma.platformFeeCredit.aggregate({
      _sum: {
        feeFromFreelancerMinor: true,
        feeFromClientMinor: true,
        withholdingMinor: true,
      },
    }),
    prisma.$queryRaw<Array<{ code: string; netCredit: number }>>`
      SELECT
        a.code,
        COALESCE(SUM(e."creditMinor" - e."debitMinor"), 0)::int AS "netCredit"
      FROM "LedgerAccount" a
      LEFT JOIN "LedgerEntry" e ON e."accountId" = a.id
      WHERE a.code IN (
        ${CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code},
        ${CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code},
        ${CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code}
      )
      GROUP BY a.code
    `,
    prisma.ledgerEntry.findMany({
      where: {
        account: { code: CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code },
        postedAt: { gte: windowStart },
      },
      select: { creditMinor: true, debitMinor: true, postedAt: true },
    }),
    prisma.user.count({ where: { role: { in: ["CLIENT", "BOTH"] } } }),
    prisma.user.count({ where: { role: { in: ["FREELANCER", "BOTH"] } } }),
    prisma.contract.groupBy({
      by: ["status"],
      _count: { status: true },
    }),
    prisma.dispute.count({ where: { stage: { not: "RESOLVED" } } }),
    prisma.transactionFlag.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.paymentTransaction.count({ where: { status: "FAILED" } }),
    prisma.payoutTransaction.count({
      where: { status: { in: ["FAILED", "REVERSED"] } },
    }),
    prisma.paymentTransaction.findMany({
      where: { createdAt: { gte: windowStart } },
      select: { provider: true, status: true, amountMinor: true, createdAt: true },
    }),
    prisma.payoutTransaction.findMany({
      where: { createdAt: { gte: windowStart }, status: "CONFIRMED" },
      select: { provider: true, netAmountMinor: true, createdAt: true },
    }),
    prisma.milestone.findMany({
      where: {
        createdAt: { gte: windowStart },
        escrowState: { in: ["REFUNDED", "PARTIAL_REFUND"] },
      },
      select: { amountMinor: true, createdAt: true },
    }),
    prisma.paymentTransaction.groupBy({
      by: ["provider", "status"],
      _sum: { amountMinor: true },
      _count: { id: true },
    }),
    prisma.payoutTransaction.groupBy({
      by: ["provider", "status"],
      _sum: { netAmountMinor: true },
      _count: { id: true },
    }),
    prisma.contract.findMany({
      where: { status: "COMPLETED" },
      select: {
        job: { select: { category: true } },
        milestones: { select: { amountMinor: true, escrowState: true } },
      },
    }),
    prisma.gigOrder.findMany({
      where: { status: "COMPLETED" },
      select: {
        totalChargeMinor: true,
        gig: { select: { category: true } },
      },
    }),
    getReconciliationSummary(now),
  ]);

  const glByCode = new Map(glRevenueSums.map((r) => [r.code, r.netCredit]));
  const gl4000PlatformFeesMinor =
    glByCode.get(CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code) ?? 0;
  const gl4010DisbursementFeesMinor =
    glByCode.get(CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code) ?? 0;
  const gl2050WithholdingMinor =
    glByCode.get(CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code) ?? 0;

  const poaFeeMinor = platformAccount?.accumulatedFeeMinor ?? 0;
  const poaWithholdingMinor = platformAccount?.accumulatedWithholdingMinor ?? 0;
  const platformFeeCreditFeeMinor =
    (feeCreditsAgg._sum.feeFromFreelancerMinor ?? 0) +
    (feeCreditsAgg._sum.feeFromClientMinor ?? 0);
  const platformFeeCreditWhtMinor = feeCreditsAgg._sum.withholdingMinor ?? 0;

  const contractCounts: Record<string, number> = {};
  for (const row of contractAgg) contractCounts[row.status] = row._count.status;
  const totalContracts = Object.values(contractCounts).reduce((a, b) => a + b, 0);

  const monthMap = new Map(
    monthKeys.map((month) => [
      month,
      {
        month,
        label: month.slice(2),
        volumeMinor: 0,
        payoutMinor: 0,
        refundMinor: 0,
        feeMinor: 0,
        telebirrMinor: 0,
        cbeBirrMinor: 0,
        mpesaMinor: 0,
        legacyMinor: 0,
      },
    ]),
  );

  for (const p of windowPayments) {
    if (p.status !== "SUCCESS") continue;
    const bucket = monthMap.get(eatMonthKey(p.createdAt));
    if (!bucket) continue;
    bucket.volumeMinor += p.amountMinor;
    if (p.provider === "TELEBIRR") bucket.telebirrMinor += p.amountMinor;
    else if (p.provider === "CBE_BIRR") bucket.cbeBirrMinor += p.amountMinor;
    else if (p.provider === "M_PESA") bucket.mpesaMinor += p.amountMinor;
    else bucket.legacyMinor += p.amountMinor;
  }

  for (const po of windowPayouts) {
    const bucket = monthMap.get(eatMonthKey(po.createdAt));
    if (bucket) bucket.payoutMinor += po.netAmountMinor;
  }

  for (const m of windowRefundedMilestones) {
    const bucket = monthMap.get(eatMonthKey(m.createdAt));
    if (bucket) bucket.refundMinor += m.amountMinor;
  }

  for (const e of windowGl4000Entries) {
    const bucket = monthMap.get(eatMonthKey(e.postedAt));
    if (bucket) {
      bucket.feeMinor += e.creditMinor - e.debitMinor;
    }
  }

  type RailKey = "TELEBIRR" | "CBE_BIRR" | "M_PESA" | "LEGACY";
  const railMap: Record<
    RailKey,
    {
      provider: RailKey;
      label: string;
      volumeMinor: number;
      payoutMinor: number;
      count: number;
      failedCount: number;
    }
  > = {
    TELEBIRR: {
      provider: "TELEBIRR",
      label: "Telebirr",
      volumeMinor: 0,
      payoutMinor: 0,
      count: 0,
      failedCount: 0,
    },
    CBE_BIRR: {
      provider: "CBE_BIRR",
      label: "CBE Birr",
      volumeMinor: 0,
      payoutMinor: 0,
      count: 0,
      failedCount: 0,
    },
    M_PESA: {
      provider: "M_PESA",
      label: "M-Pesa",
      volumeMinor: 0,
      payoutMinor: 0,
      count: 0,
      failedCount: 0,
    },
    LEGACY: {
      provider: "LEGACY",
      label: "CHAPA (legacy)",
      volumeMinor: 0,
      payoutMinor: 0,
      count: 0,
      failedCount: 0,
    },
  };
  const resolveRailBucket = (provider: string): RailKey =>
    provider === "TELEBIRR" || provider === "CBE_BIRR" || provider === "M_PESA"
      ? provider
      : "LEGACY";

  for (const row of paymentByRail) {
    const target = railMap[resolveRailBucket(row.provider)];
    if (row.status === "SUCCESS") {
      target.volumeMinor += row._sum.amountMinor ?? 0;
      target.count += row._count.id;
    } else if (row.status === "FAILED") {
      target.failedCount += row._count.id;
    }
  }
  for (const row of payoutByRail) {
    const target = railMap[resolveRailBucket(row.provider)];
    if (row.status === "CONFIRMED") {
      target.payoutMinor += row._sum.netAmountMinor ?? 0;
    } else if (row.status === "FAILED" || row.status === "REVERSED") {
      target.failedCount += row._count.id;
    }
  }

  const categoryMap = new Map<string, { category: string; count: number; volumeMinor: number }>();
  for (const c of completedContracts) {
    const cat = c.job.category;
    const cur = categoryMap.get(cat) ?? { category: cat, count: 0, volumeMinor: 0 };
    cur.count += 1;
    cur.volumeMinor += c.milestones.reduce((s, m) => s + m.amountMinor, 0);
    categoryMap.set(cat, cur);
  }
  for (const o of completedGigOrders) {
    const cat = o.gig.category;
    const cur = categoryMap.get(cat) ?? { category: cat, count: 0, volumeMinor: 0 };
    cur.count += 1;
    cur.volumeMinor += o.totalChargeMinor;
    categoryMap.set(cat, cur);
  }
  const categories = [...categoryMap.values()]
    .sort((a, b) => b.count - a.count || b.volumeMinor - a.volumeMinor)
    .slice(0, 8);

  return {
    financial: {
      // PaymentTransaction covers provider-funded escrow only. Client wallet
      // top-ups are a separate source of client funds and never create that row;
      // report them explicitly so approved deposits are visible to finance.
      transactionVolumeMinor: paymentsAgg._sum.amountMinor ?? 0,
      approvedWalletTopUpsMinor: approvedWalletTopUpsAgg._sum.amountMinor ?? 0,
      releasedFundsMinor: milestonesAgg._sum.amountMinor ?? 0,
      refundedFundsMinor: refundsAgg._sum.amountMinor ?? 0,
      payoutsMinor: payoutsAgg._sum.netAmountMinor ?? 0,
      platformFeesMinor: gl4000PlatformFeesMinor,
      disbursementFeesMinor: gl4010DisbursementFeesMinor,
      withholdingMinor: gl2050WithholdingMinor,
      ledgerReconciliation: {
        gl4000Minor: gl4000PlatformFeesMinor,
        gl4010Minor: gl4010DisbursementFeesMinor,
        gl2050Minor: gl2050WithholdingMinor,
        platformFeeCreditFeeMinor,
        poaFeeMinor,
        platformFeeCreditWhtMinor,
        poaWithholdingMinor,
        feesAligned:
          gl4000PlatformFeesMinor === platformFeeCreditFeeMinor &&
          gl4000PlatformFeesMinor === poaFeeMinor,
        whtAligned:
          gl2050WithholdingMinor === platformFeeCreditWhtMinor &&
          gl2050WithholdingMinor === poaWithholdingMinor,
      },
      failedPaymentCount: failedPayments,
      failedPayoutCount: failedPayouts,
    },
    marketplace: {
      clientCount,
      freelancerCount,
      totalContracts,
      contractsByStatus: contractCounts,
      openDisputes: disputeAgg,
      openRiskFlags: flagCount,
    },
    feeConfiguration: {
      freelancerFeeRate: env.PLATFORM_FEE_RATE_FREELANCER,
      clientFeeRate: env.PLATFORM_FEE_RATE_CLIENT,
      providerFeeRate: env.PAYMENT_PROVIDER_FEE_RATE,
      withholdingEnabled: env.TIN_FEATURE_ENABLED,
      partialSplitEnabled: env.PARTIAL_SPLIT_ENABLED,
    },
    months: [...monthMap.values()],
    rails: Object.values(railMap),
    categories,
    reconciliationSummary,
    generatedAt: now.toISOString(),
  };
}

// === DASHBOARD SUMMARY (Phase 8 overview) ===
export async function getDashboardSummary(params?: { staffUserId?: string }) {
  const actor = params?.staffUserId
    ? await prisma.user.findUnique({
        where: { id: params.staffUserId },
        select: { staffRole: true },
      })
    : null;
  const scoped = Boolean(params?.staffUserId);
  const can = (perm: Parameters<typeof hasPermission>[1]) =>
    !scoped || hasPermission(actor?.staffRole, perm);

  const canViewRecon = can("reconciliation.view");
  const canViewEscrow = can("escrow.view");
  const canViewPayouts = can("payouts.view");
  const canViewDisputes = can("disputes.view");
  const canViewKyc = can("kyc.review");
  const canViewSupport = can("support.handle");
  const canViewPayments = can("payments.view");
  const canViewTopups = can("topups.review");
  const canViewAudit = can("audit.view");
  const canViewContracts = can("contracts.view");
  const canViewLedgerIntegrity = can("ledger.view") || can("monitoring.view");

  const [
    totalUsers,
    activeContracts,
    escrowHeld,
    pendingPayouts,
    openDisputes,
    pendingKyc,
    openChats,
    pendingPayments,
    pendingTopups,
    recentActivity,
    reconSummary,
    ledgerTotals,
  ] = await Promise.all([
    prisma.user.count(),
    canViewContracts
      ? prisma.contract.count({ where: { status: "ACTIVE" } })
      : Promise.resolve(0),
    canViewEscrow
      ? prisma.milestone.aggregate({
          _sum: { amountMinor: true },
          where: {
            escrowState: {
              in: ["ESCROW_HELD", "SUBMITTED_FOR_REVIEW", "WORK_IN_PROGRESS"],
            },
          },
        })
      : Promise.resolve({ _sum: { amountMinor: 0 } }),
    canViewPayouts
      ? prisma.payoutTransaction.count({
          where: { status: { in: ["PENDING", "PROCESSING"] } },
        })
      : Promise.resolve(0),
    canViewDisputes
      ? prisma.dispute.count({ where: { stage: { not: "RESOLVED" } } })
      : Promise.resolve(0),
    // Only records a Compliance Officer can actually decide on. PENDING means
    // "registered, never uploaded a document" — no evidence exists, so there
    // is nothing to review. Counting it reported bare signups as pending KYC
    // (128 users => 10 "pending KYC" whose documentNumber was null), and the
    // review queue it was meant to mirror does not list them either. Keep this
    // in lockstep with getReviewQueue's default filter.
    canViewKyc
      ? prisma.kycRecord.count({ where: { status: "UNDER_REVIEW" } })
      : Promise.resolve(0),
    canViewSupport
      ? prisma.conversation.count({ where: { status: "OPEN", type: "SUPPORT" } })
      : Promise.resolve(0),
    canViewPayments
      ? prisma.paymentTransaction.count({ where: { status: "PENDING" } })
      : Promise.resolve(0),
    canViewTopups
      ? prisma.walletTopUp.count({ where: { status: "PENDING" } })
      : Promise.resolve(0),
    canViewAudit
      ? prisma.auditLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 12,
          select: {
            id: true,
            eventType: true,
            action: true,
            entityType: true,
            entityId: true,
            createdAt: true,
            actorRole: true,
            amountMinor: true,
          },
        })
      : Promise.resolve([]),
    canViewRecon ? getReconciliationSummary() : Promise.resolve(null),
    canViewLedgerIntegrity
      ? prisma.ledgerEntry.aggregate({
          _sum: { debitMinor: true, creditMinor: true },
        })
      : Promise.resolve(null),
  ]);

  const debitsMinor = ledgerTotals?._sum.debitMinor ?? 0;
  const creditsMinor = ledgerTotals?._sum.creditMinor ?? 0;
  const ledgerIntegrity = canViewLedgerIntegrity
    ? {
        debitsMinor,
        creditsMinor,
        discrepancyMinor: debitsMinor - creditsMinor,
        isBalanced: debitsMinor === creditsMinor,
      }
    : null;

  return {
    metrics: {
      totalUsers,
      activeContracts,
      fundsInEscrowMinor: escrowHeld._sum.amountMinor ?? 0,
      pendingPayouts,
      openDisputes,
      pendingIdentity: pendingKyc,
      openSupportTickets: openChats,
      pendingPayments,
      pendingTopUps: pendingTopups,
      ...(reconSummary ? { reconExceptions: reconSummary.exceptionCount } : {}),
    },
    restricted: {
      contracts: !canViewContracts,
      escrow: !canViewEscrow,
      payouts: !canViewPayouts,
      disputes: !canViewDisputes,
      kyc: !canViewKyc,
      support: !canViewSupport,
      payments: !canViewPayments,
      topUps: !canViewTopups,
      audit: !canViewAudit,
      reconciliation: !canViewRecon,
      ledgerIntegrity: !canViewLedgerIntegrity,
    },
    ledgerIntegrity,
    reconSummary,
    feeConfiguration: {
      freelancerFeeRate: env.PLATFORM_FEE_RATE_FREELANCER,
      clientFeeRate: env.PLATFORM_FEE_RATE_CLIENT,
      providerFeeRate: env.PAYMENT_PROVIDER_FEE_RATE,
      withholdingEnabled: env.TIN_FEATURE_ENABLED,
      partialSplitEnabled: env.PARTIAL_SPLIT_ENABLED,
    },
    recentActivity,
  };
}

// === MONITORING / SYSTEM HEALTH ===
export async function getSystemHealth() {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};

  // Database
  try {
    await prisma.$queryRawUnsafe("SELECT 1");
    checks.database = { ok: true };
  } catch (err) {
    checks.database = { ok: false, detail: String(err) };
  }

  // Redis
  try {
    await redis.ping();
    checks.redis = { ok: true };
  } catch (err) {
    checks.redis = { ok: false, detail: String(err) };
  }

  // Object store reachability (best-effort S3 HeadBucket)
  try {
    await objectStoreClient.send(
      new HeadBucketCommand({ Bucket: env.OBJECT_STORE_BUCKET }),
    );
    checks.objectStore = { ok: true };
  } catch (err) {
    checks.objectStore = { ok: false, detail: String(err) };
  }

  // Payment provider configuration presence (no outbound call — signals whether
  // the rails are wired, not whether the PSP is reachable).
  checks.telebirrConfigured = {
    ok: Boolean(
      env.TELEBIRR_APP_SECRET &&
        env.TELEBIRR_FABRIC_APP_ID &&
        env.TELEBIRR_MERCHANT_APP_ID,
    ),
  };
  checks.cbeConfigured = {
    ok: Boolean(env.CBE_BIRR_CHECKOUT_ENABLED || env.CBE_WEBHOOK_ENABLED),
    detail: env.CBE_BIRR_CHECKOUT_ENABLED
      ? "CBE checkout enabled"
      : env.CBE_WEBHOOK_ENABLED
        ? "CBE webhook enabled"
        : "Disabled via config",
  };
  checks.mpesaConfigured = {
    ok: Boolean(env.MPESA_CHECKOUT_ENABLED),
    detail: env.MPESA_CHECKOUT_ENABLED ? "M-Pesa checkout enabled" : "Disabled via config",
  };

  const integrity = await prisma.ledgerEntry.aggregate({
    _sum: { debitMinor: true, creditMinor: true },
  });

  return {
    checks,
    ledger: {
      debitsMinor: integrity._sum.debitMinor ?? 0,
      creditsMinor: integrity._sum.creditMinor ?? 0,
      isBalanced:
        (integrity._sum.debitMinor ?? 0) === (integrity._sum.creditMinor ?? 0),
    },
    checkedAt: new Date().toISOString(),
  };
}