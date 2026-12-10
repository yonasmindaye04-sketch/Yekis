/**
 * Withdrawal preconditions and the two ways out of "blocked".
 *
 * The browser QA run stopped at `409 PHONE_NOT_VERIFIED`: a freelancer with a
 * funded wallet, KYC and a completed contract still could not withdraw, because
 * the payout destination (`user.phone`) had never been verified. That is the
 * product working — but it made the withdrawal path untestable, so it is now
 * covered here through the real HTTP routes, with a verified-phone fixture.
 *
 * The suite pins, in order:
 *   - the blockers (unverified phone, unverified KYC, compliance hold,
 *     insufficient balance) and the status code each one returns;
 *   - the amount rule (strictly positive, and *no* configured minimum —
 *     a one-minor withdrawal is legal);
 *   - the fee rule at withdrawal time (the provider fee is charged at release,
 *     so a payout disburses the full amount);
 *   - the happy path end to end, including staff settlement and the ledger.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";

vi.mock("../src/modules/notifications/sms.client.js", () => ({
  sendSms: vi.fn().mockResolvedValue({ sent: true }),
}));

const { createAuthTokens } = await import("../src/modules/auth/auth.service.js");
const { findWalletDrift, recomputeCachedBalances } = await import(
  "./helpers/ledgerInvariants.js"
);
const { CHART_OF_ACCOUNTS, getUserAccountCode, postJournalEntry } = await import(
  "../src/modules/finance/ledger.service.js"
);

const app: Express = buildApp();
const STAMP = Date.now();
const userIds: string[] = [];
const payoutIds: string[] = [];

let seq = 0;

async function createFreelancer(params?: {
  phoneVerified?: boolean;
  kyc?: boolean;
  balanceMinor?: number;
  complianceHeld?: boolean;
  /** Trailing digits of the phone number; `999` makes the sandbox rail reject. */
  phoneSuffix?: string;
}) {
  seq += 1;
  const basePhone = String(10_000_000 + (STAMP % 8_000_000) + seq * 13);
  const phone = params?.phoneSuffix
    ? `+2519${basePhone.slice(0, 8 - params.phoneSuffix.length)}${params.phoneSuffix}`
    : `+2519${basePhone}`;
  const user = await prisma.user.create({
    data: {
      email: `wd-pre-${seq}-${STAMP}@test.et`,
      phone,
      passwordHash: "not-a-real-hash",
      role: "FREELANCER",
      ...(params?.phoneVerified === false ? {} : { phoneVerifiedAt: new Date() }),
      ...(params?.complianceHeld ? { isComplianceHeld: true } : {}),
      ...(params?.kyc === false
        ? {}
        : { kyc: { create: { tier: "TIER_2", status: "VERIFIED" } } }),
      wallet: { create: { balanceMinor: params?.balanceMinor ?? 2_000_000 } },
    } as never,
    include: { wallet: true },
  });
  userIds.push(user.id);
  await seedOpeningBalance(user.id, params?.balanceMinor ?? 2_000_000);
  return user;
}

/**
 * Credits the member's wallet THROUGH the ledger.
 *
 * The fixture used to set `Wallet.balanceMinor` directly, which is the one way
 * to create a wallet whose cache has no matching journal. Every drift assertion
 * then failed for a reason that had nothing to do with withdrawals. A balance
 * that a test starts from is money the platform received, so it is posted like
 * money the platform received: settlement asset debit, member liability credit.
 */
async function seedOpeningBalance(userId: string, amountMinor: number) {
  if (amountMinor <= 0) return;
  await prisma.$transaction((tx) =>
    postJournalEntry(tx, {
      idempotencyKey: `test-opening-${userId}`,
      referenceType: "TEST_OPENING_BALANCE",
      referenceId: userId,
      description: "Test fixture: opening wallet balance",
      entries: [
        {
          accountCode: CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.code,
          accountName: CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.name,
          accountType: CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.type,
          debitMinor: amountMinor,
        },
        {
          accountCode: getUserAccountCode(userId),
          accountName: `User Wallet (${userId})`,
          accountType: CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.type,
          creditMinor: amountMinor,
        },
      ],
    }),
  );
}

async function authHeader(userId: string) {
  const session = await createAuthTokens(
    { id: userId, role: "FREELANCER", ucid: null },
    ["pwd"],
  );
  return `Bearer ${session.accessToken}`;
}

async function balanceOf(userId: string): Promise<number> {
  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId } });
  return wallet.balanceMinor;
}

/** Issues the approval code the way the app does and returns the dev code. */
async function issueApproval(userId: string): Promise<string> {
  const res = await request(app)
    .post("/api/v1/escrow/wallet/withdraw/otp")
    .set("Authorization", await authHeader(userId));
  expect(res.status).toBe(200);
  expect(typeof res.body.devCode).toBe("string");
  return res.body.devCode as string;
}

async function cleanup() {
  if (payoutIds.length > 0) {
    const ids = payoutIds.splice(0);
    await prisma.ledgerEntry.deleteMany({
      where: { journal: { referenceId: { in: ids } } },
    });
    await prisma.ledgerJournal.deleteMany({ where: { referenceId: { in: ids } } });
    await prisma.payoutTransaction.deleteMany({ where: { id: { in: ids } } });
  }
  const ids = userIds.splice(0);
  if (ids.length === 0) {
    await recomputeSettlementBalances();
    return;
  }
  // Delete whole journals: a single-line delete trips `ledger_balance_guard`,
  // which is exactly the invariant this platform relies on.
  const touched = await prisma.ledgerEntry.findMany({
    where: { account: { code: { in: ids.map((id) => `2100-USER-${id}`) } } },
    select: { journalId: true },
  });
  const journalIds = Array.from(new Set(touched.map((r) => r.journalId)));
  if (journalIds.length > 0) {
    await prisma.ledgerEntry.deleteMany({ where: { journalId: { in: journalIds } } });
    await prisma.ledgerJournal.deleteMany({ where: { id: { in: journalIds } } });
  }
  // A payout row left behind by a failed assertion references the wallet by
  // foreign key, so it has to go before the wallet does — not only the ids this
  // run happened to record.
  await prisma.payoutTransaction.deleteMany({
    where: { wallet: { userId: { in: ids } } },
  });
  await prisma.phoneVerificationCode.deleteMany({ where: { userId: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.transactionFlag.deleteMany({ where: { userId: { in: ids } } });
  await prisma.ledgerAccount.deleteMany({
    where: { code: { in: ids.map((id) => `2100-USER-${id}`) } },
  });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await recomputeSettlementBalances();
}

/**
 * Deleting a payout journal removes entries from the shared settlement
 * accounts; their cached balances have to be restored or this suite would
 * leave behind the very drift `ledger:check` looks for.
 */
async function recomputeSettlementBalances() {
  await recomputeCachedBalances([
    CHART_OF_ACCOUNTS.ASSET_TELEBIRR_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.ASSET_CBE_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.ASSET_MPESA_SETTLEMENT.code,
    CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code,
    CHART_OF_ACCOUNTS.REVENUE_PLATFORM_FEES.code,
    CHART_OF_ACCOUNTS.REVENUE_DISBURSEMENT_FEES.code,
  ]);
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("withdrawal preconditions", () => {
  it("refuses to issue an approval code when the phone is not verified", async () => {
    const user = await createFreelancer({ phoneVerified: false });

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw/otp")
      .set("Authorization", await authHeader(user.id));

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("PHONE_NOT_VERIFIED");
    expect(res.body.message).toContain("Verify your phone number before withdrawing");
  });

  it("refuses the withdrawal itself when the phone is not verified, and says where to fix it", async () => {
    const user = await createFreelancer({ phoneVerified: false });
    const before = await balanceOf(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 100_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: "123456",
      });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("PHONE_NOT_VERIFIED");
    expect(res.body.verifyAt).toBe("/api/v1/auth/phone/code");
    expect(await balanceOf(user.id)).toBe(before);
    expect(
      await prisma.payoutTransaction.count({ where: { userId: user.id } }),
    ).toBe(0);
  });

  it("refuses a withdrawal from an account whose KYC is not verified", async () => {
    const user = await createFreelancer({ kyc: false });

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw/otp")
      .set("Authorization", await authHeader(user.id));

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("KYC_NOT_VERIFIED");
  });

  it("refuses a compliance-held account with a 409 rather than a 500", async () => {
    const user = await createFreelancer({ complianceHeld: true });
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 100_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    // Used to be a bare `Error` -> 500 INTERNAL_ERROR: the member was told the
    // platform had broken when their account was simply under review.
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ACCOUNT_COMPLIANCE_HOLD");
  });

  it("refuses more than the wallet holds", async () => {
    const user = await createFreelancer({ balanceMinor: 50_000 });
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 60_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe("INSUFFICIENT_BALANCE");
    expect(await balanceOf(user.id)).toBe(50_000);
  });
});

describe("withdrawal amounts and fees", () => {
  it("rejects zero and negative amounts at the schema", async () => {
    const user = await createFreelancer();
    const code = await issueApproval(user.id);

    for (const amountMinor of [0, -5_000]) {
      const res = await request(app)
        .post("/api/v1/escrow/wallet/withdraw")
        .set("Authorization", await authHeader(user.id))
        .send({
          amountMinor,
          provider: "TELEBIRR",
          payoutAccountIdentifier: user.phone,
          otpCode: code,
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("VALIDATION_ERROR");
    }

    expect(
      await prisma.payoutTransaction.count({ where: { userId: user.id } }),
    ).toBe(0);
  });

  it("has no configured minimum: a one-minor withdrawal is accepted", async () => {
    const user = await createFreelancer({ balanceMinor: 10_000 });
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 1,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    expect(res.status).toBe(200);
    if (res.body.payout?.id) payoutIds.push(res.body.payout.id);
    expect(await balanceOf(user.id)).toBe(9_999);
  });

  it("charges no fee at withdrawal: the provider fee was taken at release", async () => {
    const user = await createFreelancer({ balanceMinor: 500_000 });
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 250_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    expect(res.status).toBe(200);
    const payout = await prisma.payoutTransaction.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    payoutIds.push(payout.id);
    expect(payout.amountMinor).toBe(250_000);
    expect(payout.feeMinor).toBe(0);
    expect(payout.netAmountMinor).toBe(250_000);
    // The local sandbox rail confirms synchronously (telebirr.client.ts returns
    // CONFIRMED outside production), so a withdrawal here lands settled. The
    // asynchronous PROCESSING path is exercised in
    // ledger-cached-balance-invariant.test.ts, which holds a payout in flight
    // and shows the ledger catching up at settlement.
    expect(payout.status).toBe("CONFIRMED");
  });
});

describe("withdrawal happy path, settlement and ledger", () => {
  it("moves the money, lets one code approve one payout, and posts the journal at settlement", async () => {
    const user = await createFreelancer({ balanceMinor: 400_000 });
    const before = await balanceOf(user.id);
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 150_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    expect(res.status).toBe(200);
    const payout = await prisma.payoutTransaction.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    payoutIds.push(payout.id);

    expect(payout.status).toBe("CONFIRMED");
    expect(await balanceOf(user.id)).toBe(before - 150_000);

    // The settlement journal is posted by the same call that confirmed the
    // payout, so the member's wallet and its ledger account agree immediately.
    expect(
      await prisma.ledgerJournal.count({ where: { referenceId: payout.id } }),
    ).toBe(1);

    // The same code cannot approve a second payout.
    const replay = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 150_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });
    expect([400, 403]).toContain(replay.status);
    expect(await balanceOf(user.id)).toBe(before - 150_000);

    // And now the wallet cache and its ledger account agree again.
    expect(await findWalletDrift([user.id])).toEqual([]);
  });

  it("reverses the wallet debit and leaves no journal when the rail rejects the payout", async () => {
    // The sandbox rail rejects numbers ending in 999 (telebirr.client.ts), which
    // is the only way to reach the payout FAILED branch locally.
    const user = await createFreelancer({ balanceMinor: 300_000, phoneSuffix: "999" });
    const before = await balanceOf(user.id);
    const code = await issueApproval(user.id);

    const res = await request(app)
      .post("/api/v1/escrow/wallet/withdraw")
      .set("Authorization", await authHeader(user.id))
      .send({
        amountMinor: 100_000,
        provider: "TELEBIRR",
        payoutAccountIdentifier: user.phone,
        otpCode: code,
      });

    expect(res.status).toBe(502);
    expect(res.body.error).toBe("PAYOUT_RAIL_REJECTED");

    // The debit was reversed, so the member has exactly what they had before.
    expect(await balanceOf(user.id)).toBe(before);

    const payout = await prisma.payoutTransaction.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    payoutIds.push(payout.id);
    expect(payout.status).toBe("FAILED");
    expect(payout.errorMessage).toBeTruthy();

    // Nothing was posted for a payout that never happened, and the wallet still
    // matches its ledger account (both sides of the failed attempt are outside
    // the ledger, so they cancel).
    expect(
      await prisma.ledgerJournal.count({ where: { referenceId: payout.id } }),
    ).toBe(0);
    expect(await findWalletDrift([user.id])).toEqual([]);
  });
});
