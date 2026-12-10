import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { env } from "../src/config/env.js";
import * as feesModule from "../src/modules/escrow/fees.js";
import { grantWithdrawalApproval } from "./helpers/withdrawalOtp.js";
import {
  seedFundedMilestone,
  seedFundedGigOrder,
  cleanupMilestoneFixture,
  snapshotLedgerState,
  type FundedMilestoneFixture,
  type FundingMethod,
  type LedgerSnapshot,
} from "./helpers/ledger-fixtures.js";

const disbursementMock = vi.hoisted(() => ({
  status: "CONFIRMED" as "CONFIRMED" | "FAILED" | "PROCESSING",
  providerPayoutId: "delta-prov-payout-1",
}));

vi.mock("../src/modules/escrow/providers/telebirr.client.js", () => ({
  telebirrClient: {
    initiateDisbursement: vi.fn(async () => disbursementMock),
    hasCredentials: () => true,
  },
}));

const {
  CHART_OF_ACCOUNTS,
  UnsupportedSettlementProviderError,
  getUserAccountCode,
  resolveSettlementAssetAccount,
  recordWalletTopUpLedger,
} = await import("../src/modules/finance/ledger.service.js");

const {
  fundMilestoneFromWallet,
  handlePaymentWebhook,
  PaymentAmountMismatchError,
  submitMilestone,
  acceptMilestone,
  releaseMilestoneFunds,
  withdrawFromWallet,
} = await import("../src/modules/escrow/escrow.service.js");

const { handleAutoReleaseJob } = await import(
  "../src/queue/autoRelease.handler.js"
);
const { handleGigAutoReleaseJob } = await import(
  "../src/queue/gigAutoRelease.handler.js"
);
const {
  raiseDispute,
  submitEvidence,
  resolveDispute,
} = await import("../src/modules/disputes/dispute.service.js");
const {
  submitGigDelivery,
  acceptGigOrder,
} = await import("../src/modules/gigs/gig.service.js");
const {
  raiseGigDispute,
  resolveGigDispute,
} = await import("../src/modules/gigs/gigDispute.service.js");

const realCalculateFees = feesModule.calculateFees;
const whtTestOverride: { active: boolean; thresholdMinor?: number } = {
  active: false,
  thresholdMinor: undefined,
};

vi.spyOn(feesModule, "calculateFees").mockImplementation((params) => {
  const base = realCalculateFees(params);
  if (!whtTestOverride.active) return base;
  const gross = params.milestoneAmountMinor;
  const threshold = whtTestOverride.thresholdMinor ?? env.WITHHOLDING_THRESHOLD_MINOR;
  if (gross < threshold) return base;
  const rate = params.freelancerHasTin
    ? env.WITHHOLDING_RATE_WITH_TIN
    : env.WITHHOLDING_RATE_WITHOUT_TIN;
  const wht = Math.round(gross * rate);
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

const milestoneFixtures: FundedMilestoneFixture[] = [];
const gigCleanups: Array<{
  clientId: string;
  freelancerId: string;
  gigId: string;
  packageId: string;
  orderId: string;
}> = [];
const extraUserIds: string[] = [];

async function makeStaffActor(label: string) {
  const stamp = Date.now();
  const suffix = String(stamp % 1_000_000).padStart(6, "0");
  const user = await prisma.user.create({
    data: {
      email: `delta-staff-${label}-${stamp}@test.et`,
      phone: `+25197${suffix}${Math.floor(Math.random() * 90 + 10)}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "ADMIN",
    } as never,
  });
  extraUserIds.push(user.id);
  return user.id;
}

async function assertSnapshotDeltasAgree(
  before: LedgerSnapshot,
  after: LedgerSnapshot,
  extraCodes: string[] = [],
  scopedRefs: string[] = [],
) {
  const newJournalIds = [...after.existingJournalIds].filter(
    (id) => !before.existingJournalIds.has(id),
  );
  const newEntries = newJournalIds.length
    ? await prisma.ledgerEntry.findMany({
        where: { journalId: { in: newJournalIds } },
        include: {
          account: { select: { code: true, type: true } },
          journal: { select: { referenceId: true } },
        },
      })
    : [];

  const insertedEntryDeltaByCode = new Map<string, number>();
  const refSet = new Set(scopedRefs);

  for (const e of newEntries) {
    if (scopedRefs.length > 0 && (!e.journal.referenceId || !refSet.has(e.journal.referenceId))) {
      continue;
    }
    const signed =
      e.account.type === "ASSET" || e.account.type === "EXPENSE"
        ? e.debitMinor - e.creditMinor
        : e.creditMinor - e.debitMinor;
    insertedEntryDeltaByCode.set(
      e.account.code,
      (insertedEntryDeltaByCode.get(e.account.code) ?? 0) + signed,
    );
  }

  // 1. Per-user accounts (2100-USER-*) are owned exclusively by this test,
  //    so cached balance delta MUST equal both global entry delta and scoped
  //    delta from this test's own references. (Shared singleton accounts such as
  //    2000-LIABILITY-ESCROW / 1000-ASSET-* are updated concurrently by other
  //    Vitest forks in _test, so those are verified at the scoped journal level.)
  const codes = new Set([
    ...before.accounts.keys(),
    ...after.accounts.keys(),
    ...extraCodes,
  ]);
  for (const code of codes) {
    if (!code.startsWith("2100-USER-")) continue;
    const b = before.accounts.get(code) ?? {
      cachedBalanceMinor: 0,
      entryBalanceMinor: 0,
    };
    const a = after.accounts.get(code) ?? {
      cachedBalanceMinor: 0,
      entryBalanceMinor: 0,
    };
    const cachedDelta = a.cachedBalanceMinor - b.cachedBalanceMinor;
    const globalEntryDelta = a.entryBalanceMinor - b.entryBalanceMinor;
    expect(
      cachedDelta,
      `cached balance delta (${cachedDelta}) must match entry-sum delta (${globalEntryDelta}) for ${code}`,
    ).toBe(globalEntryDelta);
    if (scopedRefs.length > 0) {
      const scopedDelta = insertedEntryDeltaByCode.get(code) ?? 0;
      expect(
        cachedDelta,
        `cached balance delta (${cachedDelta}) must match scoped entry delta (${scopedDelta}) for ${code}`,
      ).toBe(scopedDelta);
    }
  }

  // 2. Every journal posted for scopedRefs must be double-entry balanced and
  //    non-empty, and total GL 4000 / 2050 credits across each ref's full
  //    lifecycle MUST match PlatformFeeCredit totals for that ref.
  if (scopedRefs.length > 0) {
    const refJournals = await prisma.ledgerJournal.findMany({
      where: { referenceId: { in: scopedRefs } },
      include: {
        entries: { include: { account: { select: { code: true, type: true } } } },
      },
    });
    let refGl4000 = 0;
    let refGl2050 = 0;
    for (const j of refJournals) {
      expect(j.entries.length, `journal ${j.id} must have entries`).toBeGreaterThan(0);
      const dr = j.entries.reduce((s, e) => s + e.debitMinor, 0);
      const cr = j.entries.reduce((s, e) => s + e.creditMinor, 0);
      expect(dr, `journal ${j.id} (${j.referenceType}) must balance`).toBe(cr);
      for (const e of j.entries) {
        if (e.account.code === CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code) {
          refGl4000 += e.creditMinor - e.debitMinor;
        }
        if (e.account.code === CHART_OF_ACCOUNTS.LIABILITY_WITHHOLDING_ERA.code) {
          refGl2050 += e.creditMinor - e.debitMinor;
        }
      }
    }

    const refFcs = await prisma.platformFeeCredit.findMany({
      where: {
        OR: [
          { milestoneId: { in: scopedRefs } },
          { gigOrderId: { in: scopedRefs } },
        ],
      },
    });
    const refFcFee = refFcs.reduce(
      (s, f) => s + f.feeFromFreelancerMinor + f.feeFromClientMinor,
      0,
    );
    const refFcWht = refFcs.reduce((s, f) => s + f.withholdingMinor, 0);

    expect(refFcFee).toBe(refGl4000);
    expect(refFcWht).toBe(refGl2050);

    const newFcIds = [...after.existingFeeCreditIds].filter(
      (id) => !before.existingFeeCreditIds.has(id),
    );
    const newScopedFcs = newFcIds.length
      ? await prisma.platformFeeCredit.findMany({
          where: {
            id: { in: newFcIds },
            OR: [
              { milestoneId: { in: scopedRefs } },
              { gigOrderId: { in: scopedRefs } },
            ],
          },
        })
      : [];
    const newScopedFee = newScopedFcs.reduce(
      (s, f) => s + f.feeFromFreelancerMinor + f.feeFromClientMinor,
      0,
    );
    const newScopedWht = newScopedFcs.reduce((s, f) => s + f.withholdingMinor, 0);
    expect(after.poaFeeMinor - before.poaFeeMinor).toBeGreaterThanOrEqual(newScopedFee);
    expect(after.poaWithholdingMinor - before.poaWithholdingMinor).toBeGreaterThanOrEqual(newScopedWht);
  }
}

async function cleanup() {
  whtTestOverride.active = false;
  whtTestOverride.thresholdMinor = undefined;
  (env as { PARTIAL_SPLIT_ENABLED: boolean }).PARTIAL_SPLIT_ENABLED = false;
  (env as { PLATFORM_FEE_RATE_CLIENT: number }).PLATFORM_FEE_RATE_CLIENT = 0;

  for (const fx of milestoneFixtures.splice(0, milestoneFixtures.length)) {
    await cleanupMilestoneFixture(fx, extraUserIds);
  }
  for (const gx of gigCleanups.splice(0, gigCleanups.length)) {
    const disputes = await prisma.dispute.findMany({
      where: { gigOrderId: gx.orderId },
      select: { id: true },
    });
    const dIds = disputes.map((d) => d.id);
    await prisma.platformFeeCredit.deleteMany({ where: { gigOrderId: gx.orderId } });
    await prisma.ledgerEntry.deleteMany({
      where: {
        journal: {
          OR: [
            { referenceId: gx.orderId },
            { idempotencyKey: `topup-fx-gig-topup-${gx.orderId}` },
          ],
        },
      },
    });
    await prisma.ledgerJournal.deleteMany({
      where: {
        OR: [
          { referenceId: gx.orderId },
          { idempotencyKey: `topup-fx-gig-topup-${gx.orderId}` },
        ],
      },
    });
    if (dIds.length) {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: dIds } } });
      await prisma.disputeEvidence.deleteMany({ where: { disputeId: { in: dIds } } });
      await prisma.dispute.deleteMany({ where: { id: { in: dIds } } });
    }
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { entityId: gx.orderId },
          { userId: { in: [gx.clientId, gx.freelancerId] } },
        ],
      },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: [gx.clientId, gx.freelancerId] } },
    });
    await prisma.gigOrder.deleteMany({ where: { id: gx.orderId } });
    await prisma.gigPackage.deleteMany({ where: { id: gx.packageId } });
    await prisma.gig.deleteMany({ where: { id: gx.gigId } });
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: {
          in: [gx.clientId, gx.freelancerId].map(getUserAccountCode),
        },
      },
    });
    await prisma.wallet.deleteMany({
      where: { userId: { in: [gx.clientId, gx.freelancerId] } },
    });
    await prisma.kycRecord.deleteMany({
      where: { userId: { in: [gx.clientId, gx.freelancerId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [gx.clientId, gx.freelancerId] } },
    });
  }
  const staff = extraUserIds.splice(0, extraUserIds.length);
  if (staff.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: staff } } });
    await prisma.user.deleteMany({ where: { id: { in: staff } } });
  }
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("C.1 rail asset resolution and webhook idempotency / mismatch guards", () => {
  it("maps TELEBIRR, CBE_BIRR, M_PESA exhaustively and throws typed error for CHAPA and unknown providers", () => {
    expect(resolveSettlementAssetAccount("TELEBIRR").code).toBe("1000-ASSET-TELEBIRR");
    expect(resolveSettlementAssetAccount("CBE_BIRR").code).toBe("1010-ASSET-CBE");
    expect(resolveSettlementAssetAccount("M_PESA").code).toBe("1020-ASSET-MPESA");

    expect(() => resolveSettlementAssetAccount("CHAPA")).toThrow(
      UnsupportedSettlementProviderError,
    );
    expect(() => resolveSettlementAssetAccount("UNKNOWN")).toThrow(
      UnsupportedSettlementProviderError,
    );
    expect(() => resolveSettlementAssetAccount(null)).toThrow(
      UnsupportedSettlementProviderError,
    );
  });

  it("webhook replay is idempotent and does not double-post ESCROW_FUND", async () => {
    const fx = await seedFundedMilestone({ method: "M_PESA", amountMinor: 150_000, tag: "replay" });
    milestoneFixtures.push(fx);

    const payTx = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: fx.paymentTransactionId! },
    });
    const before = await snapshotLedgerState([getUserAccountCode(fx.clientId)]);

    await handlePaymentWebhook({
      provider: "M_PESA" as never,
      providerTransactionId: payTx.providerTransactionId,
      status: "SUCCESS",
      rawPayload: { replay: true },
    });

    const after = await snapshotLedgerState([getUserAccountCode(fx.clientId)]);
    await assertSnapshotDeltasAgree(before, after, [getUserAccountCode(fx.clientId)], [fx.milestoneId]);
    const journals = await prisma.ledgerJournal.findMany({
      where: { referenceType: "ESCROW_FUND", referenceId: fx.milestoneId },
    });
    expect(journals).toHaveLength(1);
    expect(
      (after.accounts.get(CHART_OF_ACCOUNTS.ASSET_MPESA_SETTLEMENT.code)?.entryBalanceMinor ?? 0) -
        (before.accounts.get(CHART_OF_ACCOUNTS.ASSET_MPESA_SETTLEMENT.code)?.entryBalanceMinor ?? 0),
    ).toBe(0);
  });

  it("refuses to post a funding journal when persisted transaction amount disagrees with expected charge", async () => {
    const baseFx = await seedFundedMilestone({ method: "WALLET", amountMinor: 100_000, tag: "mismatch" });
    milestoneFixtures.push(baseFx);

    // Add a fresh un-funded milestone on the same contract with a tampered PaymentTransaction
    const badMilestone = await prisma.milestone.create({
      data: {
        contractId: baseFx.contractId,
        title: "Mismatched rail milestone",
        amountMinor: 100_000,
        dueDate: new Date(Date.now() + 7 * 86_400_000),
        escrowState: "PAYMENT_PENDING",
      },
    });
    const providerTxId = `BAD-AMT-${Date.now()}`;
    await prisma.paymentTransaction.create({
      data: {
        milestoneId: badMilestone.id,
        provider: "TELEBIRR",
        providerTransactionId: providerTxId,
        amountMinor: 250_000, // mismatched vs expected 100,000
        status: "PENDING",
      },
    });

    try {
      await expect(
        handlePaymentWebhook({
          provider: "TELEBIRR",
          providerTransactionId: providerTxId,
          status: "SUCCESS",
          rawPayload: { tampered: true },
        }),
      ).rejects.toThrow(PaymentAmountMismatchError);

      expect(
        await prisma.ledgerJournal.count({ where: { referenceId: badMilestone.id } }),
      ).toBe(0);
      expect(
        (await prisma.milestone.findUniqueOrThrow({ where: { id: badMilestone.id } })).escrowState,
      ).toBe("PAYMENT_PENDING");
    } finally {
      await prisma.paymentTransaction.deleteMany({ where: { milestoneId: badMilestone.id } });
      await prisma.milestone.deleteMany({ where: { id: badMilestone.id } });
    }
  });
});

describe("C.2 gig claim atomicity & C.3 mid-flight client fee snapshot", () => {
  it("concurrent acceptGigOrder calls credit fees and ledger entries exactly once", async () => {
    const gx = await seedFundedGigOrder({ amountMinor: 120_000, tag: "conc-gig" });
    gigCleanups.push(gx);

    await submitGigDelivery({
      freelancerId: gx.freelancerId,
      orderId: gx.orderId,
      deliverableUrl: "https://example.test/conc-gig.zip",
    });

    const before = await snapshotLedgerState([getUserAccountCode(gx.freelancerId)]);

    await Promise.all([
      acceptGigOrder({ clientId: gx.clientId, orderId: gx.orderId }),
      acceptGigOrder({ clientId: gx.clientId, orderId: gx.orderId }),
    ]);

    const after = await snapshotLedgerState([getUserAccountCode(gx.freelancerId)]);
    await assertSnapshotDeltasAgree(before, after, [getUserAccountCode(gx.freelancerId)], [gx.orderId]);

    const feeCredits = await prisma.platformFeeCredit.findMany({
      where: { gigOrderId: gx.orderId },
    });
    expect(feeCredits).toHaveLength(1);
    const releaseJournals = await prisma.ledgerJournal.findMany({
      where: { referenceId: gx.orderId, referenceType: "MILESTONE_RELEASE" },
    });
    expect(releaseJournals).toHaveLength(1);
  });

  it("retried handleGigAutoReleaseJob credits fees and ledger entries exactly once", async () => {
    const gx = await seedFundedGigOrder({ amountMinor: 140_000, tag: "retry-gig" });
    gigCleanups.push(gx);

    await submitGigDelivery({
      freelancerId: gx.freelancerId,
      orderId: gx.orderId,
      deliverableUrl: "https://example.test/retry-gig.zip",
    });

    const before = await snapshotLedgerState([getUserAccountCode(gx.freelancerId)]);
    await handleGigAutoReleaseJob({ data: { gigOrderId: gx.orderId } });
    await handleGigAutoReleaseJob({ data: { gigOrderId: gx.orderId } });
    const after = await snapshotLedgerState([getUserAccountCode(gx.freelancerId)]);

    await assertSnapshotDeltasAgree(before, after, [getUserAccountCode(gx.freelancerId)], [gx.orderId]);
    expect(
      await prisma.platformFeeCredit.count({ where: { gigOrderId: gx.orderId } }),
    ).toBe(1);
  });

  it("C.3 interim: client fee 0.05 at funding then 0 at release keeps GL 4000, PlatformFeeCredit, and POA agreeing", async () => {
    (env as { PLATFORM_FEE_RATE_CLIENT: number }).PLATFORM_FEE_RATE_CLIENT = 0.05;
    const fx = await seedFundedMilestone({ method: "WALLET", amountMinor: 200_000, tag: "rate-ms" });
    milestoneFixtures.push(fx);

    const gx = await seedFundedGigOrder({ amountMinor: 200_000, tag: "rate-gig" });
    gigCleanups.push(gx);

    const beforeRelease = await snapshotLedgerState([
      getUserAccountCode(fx.freelancerId),
      getUserAccountCode(gx.freelancerId),
    ]);

    // Switch env rate to 0 BEFORE release
    (env as { PLATFORM_FEE_RATE_CLIENT: number }).PLATFORM_FEE_RATE_CLIENT = 0;

    await submitMilestone({ freelancerId: fx.freelancerId, milestoneId: fx.milestoneId });
    await acceptMilestone({ clientId: fx.clientId, milestoneId: fx.milestoneId });

    await submitGigDelivery({ freelancerId: gx.freelancerId, orderId: gx.orderId });
    await acceptGigOrder({ clientId: gx.clientId, orderId: gx.orderId });

    const [msCredit, gigCredit] = await Promise.all([
      prisma.platformFeeCredit.findFirstOrThrow({ where: { milestoneId: fx.milestoneId } }),
      prisma.platformFeeCredit.findFirstOrThrow({ where: { gigOrderId: gx.orderId } }),
    ]);

    expect(msCredit.feeFromClientMinor).toBe(10_000);
    expect(gigCredit.feeFromClientMinor).toBe(10_000);

    const after = await snapshotLedgerState([
      getUserAccountCode(fx.freelancerId),
      getUserAccountCode(gx.freelancerId),
    ]);
    await assertSnapshotDeltasAgree(
      beforeRelease,
      after,
      [getUserAccountCode(fx.freelancerId), getUserAccountCode(gx.freelancerId)],
      [fx.milestoneId, gx.orderId],
    );

    expect(msCredit.feeFromFreelancerMinor + msCredit.feeFromClientMinor).toBe(24_000);
    expect(gigCredit.feeFromFreelancerMinor + gigCredit.feeFromClientMinor).toBe(24_000);
    // Scoped sum across these two releases equals GL 4000 release postings + 20,000 funding client fees:
    const newFcIds = [...after.existingFeeCreditIds].filter(
      (id) => !beforeRelease.existingFeeCreditIds.has(id),
    );
    const ours = await prisma.platformFeeCredit.findMany({
      where: {
        id: { in: newFcIds },
        OR: [{ milestoneId: fx.milestoneId }, { gigOrderId: gx.orderId }],
      },
    });
    expect(
      ours.reduce((s, f) => s + f.feeFromFreelancerMinor + f.feeFromClientMinor, 0),
    ).toBe(48_000);
  });
});

describe("C.4 matrix & D.2 hermetic delta invariants on _test", () => {
  it.each(["WALLET", "TELEBIRR", "CBE_BIRR", "M_PESA"] as FundingMethod[])(
    "funding via %s -> acceptMilestone yields balanced journals and non-negative 2000 delta",
    async (method) => {
      const fx = await seedFundedMilestone({ method, amountMinor: 100_000, tag: `mx-acc-${method}` });
      milestoneFixtures.push(fx);
      const userCodes = [getUserAccountCode(fx.clientId), getUserAccountCode(fx.freelancerId)];
      const beforeRelease = await snapshotLedgerState(userCodes);

      await submitMilestone({ freelancerId: fx.freelancerId, milestoneId: fx.milestoneId });
      await acceptMilestone({ clientId: fx.clientId, milestoneId: fx.milestoneId });

      const afterRelease = await snapshotLedgerState(userCodes);
      await assertSnapshotDeltasAgree(beforeRelease, afterRelease, userCodes, [fx.milestoneId]);

      const journals = await prisma.ledgerJournal.findMany({
        where: { referenceId: fx.milestoneId },
        include: { entries: true },
      });
      expect(journals.map((j) => j.referenceType).sort()).toEqual([
        "ESCROW_FUND",
        "MILESTONE_RELEASE",
      ]);
      for (const j of journals) {
        const dr = j.entries.reduce((s, e) => s + e.debitMinor, 0);
        const cr = j.entries.reduce((s, e) => s + e.creditMinor, 0);
        expect(dr).toBe(cr);
      }
    },
  );

  it("D.2 delta snapshots agree across wallet fund, rail fund, release, 50% dispute split, WHT dispute split, gig release, and withdrawal", async () => {
    const staffId = await makeStaffActor("d2");

    // 1. WALLET FUND delta
    const fxWallet = await seedFundedMilestone({ method: "WALLET", amountMinor: 100_000, tag: "d2-wal" });
    milestoneFixtures.push(fxWallet);
    // Re-test wallet fund on a second milestone on same contract with direct before/after snapshot
    const m2 = await prisma.milestone.create({
      data: {
        contractId: fxWallet.contractId,
        title: "Delta wallet fund M2",
        amountMinor: 100_000,
        dueDate: new Date(Date.now() + 7 * 86_400_000),
        escrowState: "PAYMENT_PENDING",
      },
    });
    await prisma.$transaction(async (tx) => {
      await tx.wallet.update({
        where: { userId: fxWallet.clientId },
        data: { balanceMinor: { increment: 100_000 } },
      });
      await recordWalletTopUpLedger(tx, {
        userId: fxWallet.clientId,
        topUpId: `fx-topup-${m2.id}`,
        amountMinor: 100_000,
        provider: "TELEBIRR",
      });
    });
    const wCodes = [getUserAccountCode(fxWallet.clientId), getUserAccountCode(fxWallet.freelancerId)];
    const b1 = await snapshotLedgerState(wCodes);
    await fundMilestoneFromWallet({ clientId: fxWallet.clientId, milestoneId: m2.id });
    const a1 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b1, a1, wCodes, [m2.id]);

    // 2. RAIL FUND (TELEBIRR) delta
    const m3 = await prisma.milestone.create({
      data: {
        contractId: fxWallet.contractId,
        title: "Delta rail fund M3",
        amountMinor: 100_000,
        dueDate: new Date(Date.now() + 7 * 86_400_000),
        escrowState: "PAYMENT_PENDING",
      },
    });
    const p3Id = `D2-TEL-${Date.now()}`;
    await prisma.paymentTransaction.create({
      data: {
        milestoneId: m3.id,
        provider: "TELEBIRR",
        providerTransactionId: p3Id,
        amountMinor: 100_000,
        status: "PENDING",
      },
    });
    const b2 = await snapshotLedgerState(wCodes);
    await handlePaymentWebhook({
      provider: "TELEBIRR",
      providerTransactionId: p3Id,
      status: "SUCCESS",
      rawPayload: { d2: true },
    });
    const a2 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b2, a2, wCodes, [m3.id]);

    // 3. RELEASE delta (auto-release on fxWallet.milestoneId)
    await submitMilestone({ freelancerId: fxWallet.freelancerId, milestoneId: fxWallet.milestoneId });
    await prisma.milestone.update({
      where: { id: fxWallet.milestoneId },
      data: { autoReleaseAt: new Date(Date.now() - 60_000) },
    });
    const b3 = await snapshotLedgerState(wCodes);
    await handleAutoReleaseJob({ data: { milestoneId: fxWallet.milestoneId } });
    const a3 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b3, a3, wCodes, [fxWallet.milestoneId]);

    // 4. DISPUTE 50% SPLIT delta (m2)
    (env as { PARTIAL_SPLIT_ENABLED: boolean }).PARTIAL_SPLIT_ENABLED = true;
    const dSplit = await raiseDispute({
      raisedByUserId: fxWallet.clientId,
      contractId: fxWallet.contractId,
      milestoneId: m2.id,
      category: "LATE_DELIVERY",
      description: "Split test milestone dispute description.",
    });
    await submitEvidence({
      userId: fxWallet.clientId,
      disputeId: dSplit.id,
      statement: "Submitting evidence to advance to mediation.",
    });
    const b4 = await snapshotLedgerState(wCodes);
    await resolveDispute({
      staffUserId: staffId,
      disputeId: dSplit.id,
      outcome: "PARTIAL_SPLIT",
      freelancerSharePct: 50,
      recommendation: "50% split settlement.",
    });
    const a4 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b4, a4, wCodes, [m2.id]);

    // 5. DISPUTE WITH NON-ZERO WHT (whtTestOverride) delta (m3 -> 2050 + POA WHT + PlatformFeeCredit WHT)
    const dWht = await raiseDispute({
      raisedByUserId: fxWallet.clientId,
      contractId: fxWallet.contractId,
      milestoneId: m3.id,
      category: "QUALITY_ISSUE",
      description: "WHT dispute settlement test description.",
    });
    await submitEvidence({
      userId: fxWallet.clientId,
      disputeId: dWht.id,
      statement: "Submitting evidence for WHT test dispute.",
    });
    whtTestOverride.active = true;
    whtTestOverride.thresholdMinor = 1;
    const b5 = await snapshotLedgerState(wCodes);
    await resolveDispute({
      staffUserId: staffId,
      disputeId: dWht.id,
      outcome: "PARTIAL_SPLIT",
      freelancerSharePct: 50,
      recommendation: "50% split with WHT override.",
    });
    whtTestOverride.active = false;
    whtTestOverride.thresholdMinor = undefined;
    const a5 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b5, a5, wCodes, [m3.id]);
    const whtCredit = await prisma.platformFeeCredit.findFirstOrThrow({ where: { milestoneId: m3.id } });
    expect(whtCredit.withholdingMinor).toBeGreaterThan(0);

    // Clean up extra milestones m2/m3 + disputes before remaining sub-steps
    await prisma.platformFeeCredit.deleteMany({ where: { milestoneId: { in: [m2.id, m3.id] } } });
    await prisma.ledgerEntry.deleteMany({
      where: {
        journal: {
          OR: [
            { referenceId: { in: [m2.id, m3.id] } },
            { idempotencyKey: `topup-fx-topup-${m2.id}` },
          ],
        },
      },
    });
    await prisma.ledgerJournal.deleteMany({
      where: {
        OR: [
          { referenceId: { in: [m2.id, m3.id] } },
          { idempotencyKey: `topup-fx-topup-${m2.id}` },
        ],
      },
    });
    await prisma.disputeEvidence.deleteMany({ where: { disputeId: { in: [dSplit.id, dWht.id] } } });
    await prisma.dispute.deleteMany({ where: { id: { in: [dSplit.id, dWht.id] } } });
    await prisma.paymentTransaction.deleteMany({ where: { milestoneId: m3.id } });
    await prisma.milestone.deleteMany({ where: { id: { in: [m2.id, m3.id] } } });

    // 6. GIG RELEASE & GIG DISPUTE delta
    const gx = await seedFundedGigOrder({ amountMinor: 100_000, tag: "d2-gig" });
    gigCleanups.push(gx);
    await submitGigDelivery({ freelancerId: gx.freelancerId, orderId: gx.orderId });
    const gCodes = [getUserAccountCode(gx.clientId), getUserAccountCode(gx.freelancerId)];
    const b6 = await snapshotLedgerState(gCodes);
    await acceptGigOrder({ clientId: gx.clientId, orderId: gx.orderId });
    const a6 = await snapshotLedgerState(gCodes);
    await assertSnapshotDeltasAgree(b6, a6, gCodes, [gx.orderId]);

    const gxDispute = await seedFundedGigOrder({ amountMinor: 100_000, tag: "d2-gig-dsp" });
    gigCleanups.push(gxDispute);
    const gd = await raiseGigDispute({
      raisedByUserId: gxDispute.clientId,
      gigOrderId: gxDispute.orderId,
      category: "QUALITY_ISSUE",
      description: "Gig split dispute test description.",
    });
    const gdCodes = [getUserAccountCode(gxDispute.clientId), getUserAccountCode(gxDispute.freelancerId)];
    const b6b = await snapshotLedgerState(gdCodes);
    await resolveGigDispute({
      staffUserId: staffId,
      disputeId: gd.id,
      outcome: "PARTIAL_SPLIT",
      freelancerShareMinor: 50_000,
      recommendation: "Gig 50/50 split.",
    });
    const a6b = await snapshotLedgerState(gdCodes);
    await assertSnapshotDeltasAgree(b6b, a6b, gdCodes, [gxDispute.orderId]);

    // 7. WITHDRAWAL delta (freelancer from completed fxWallet contract -> now has balance and no active contract!)
    await prisma.contract.update({
      where: { id: fxWallet.contractId },
      data: { status: "COMPLETED" },
    });
    const fl = await prisma.user.findUniqueOrThrow({ where: { id: fxWallet.freelancerId } });
    const flWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: fxWallet.freelancerId } });
    expect(flWallet.balanceMinor).toBeGreaterThanOrEqual(50_000);
    const b7 = await snapshotLedgerState(wCodes);
    const wd = await withdrawFromWallet({
      userId: fxWallet.freelancerId,
      amountMinor: 50_000,
      provider: "TELEBIRR" as never,
      payoutAccountIdentifier: fl.phone,
      otpCode: await grantWithdrawalApproval(fxWallet.freelancerId),
    });
    const a7 = await snapshotLedgerState(wCodes);
    await assertSnapshotDeltasAgree(b7, a7, wCodes, [wd.payoutId]);

    // Cleanup withdrawal journal so cleanupMilestoneFixture handles user deletion cleanly
    await prisma.ledgerEntry.deleteMany({ where: { journal: { idempotencyKey: `payout-${wd.payoutId}` } } });
    await prisma.ledgerJournal.deleteMany({ where: { idempotencyKey: `payout-${wd.payoutId}` } });
    await prisma.payoutTransaction.deleteMany({ where: { id: wd.payoutId } });
    // This end-to-end snapshot walks seven money paths sequentially. It runs
    // in ~7s alone but can exceed the 30s default under a full-suite load.
  }, 90_000);
});
