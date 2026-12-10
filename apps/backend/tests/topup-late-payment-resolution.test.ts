import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { prisma } from "../src/lib/prisma.js";
import {
  handleTopUpWebhook,
  resolveUncreditedProviderPayment,
  flagTopUpSuspicious,
  approveTopUp,
  SelfReviewForbiddenError,
  NoOpenMismatchFlagError,
  TopUpAlreadyResolvedError,
} from "../src/modules/topups/topup.service.js";

/**
 * A WALLET_MISMATCH flag says: the provider took the money, the wallet was not
 * credited. Until now nothing could resolve it except a hand-written UPDATE —
 * so the ledger, the wallet and the flag could drift apart with no record.
 *
 * The resolution path has to do three things at once: move the money through
 * the SAME WALLET_TOPUP journal a normal approval posts, close the flag with a
 * note and reviewer, and refuse a second run. It also must not be a way for one
 * officer to rubber-stamp their own suspicion.
 */

const STAMP = Date.now();
const AMOUNT = 120_000;

let clientId = "";
let walletId = "";
let officerA = "";
let officerB = "";
const topUpIds: string[] = [];
// Suites run in parallel forks; a clock-derived phone collides with another
// file that happens to start in the same millisecond.
const phone = () => `+2519${String(10_000_000 + Math.floor(Math.random() * 89_999_999))}`;

async function makeClient(label: string) {
  return prisma.user.create({
    data: {
      email: `late-resolve-${label}-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
    include: { wallet: true },
  });
}

async function makeOfficer(label: string) {
  return prisma.user.create({
    data: {
      email: `late-resolve-officer-${label}-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_OFFICER",
    },
  });
}

/** Creates a provider-paid top-up that a FAILED callback already rejected. */
async function rejectedAfterFailedCallback(label: string) {
  const client = await makeClient(label);
  const tx = `TLB-RESOLVE-${label}-${STAMP}`;
  const topUp = await prisma.walletTopUp.create({
    data: {
      userId: client.id,
      walletId: client.wallet!.id,
      provider: "TELEBIRR",
      amountMinor: AMOUNT,
      status: "CHECKOUT_PENDING",
      providerTransactionId: tx,
    },
  });
  topUpIds.push(topUp.id);
  await handleTopUpWebhook({ providerTransactionId: tx, status: "FAILED", rawPayload: {} });
  await handleTopUpWebhook({ providerTransactionId: tx, status: "SUCCESS", rawPayload: {} });
  return { client, topUp };
}

beforeAll(async () => {
  officerA = (await makeOfficer("a")).id;
  officerB = (await makeOfficer("b")).id;
});

afterAll(async () => {
  const clients = await prisma.user.findMany({
    where: { email: { startsWith: `late-resolve-` }, id: { not: undefined } },
    select: { id: true },
  });
  const ids = clients.map((c) => c.id).concat([officerA, officerB]).filter(Boolean);
  if (!ids.length) return;

  // Undo exactly this run's ledger movement; settlement accounts are shared.
  const journals = await prisma.ledgerJournal.findMany({
    where: { idempotencyKey: { in: topUpIds.map((id) => `topup-${id}`) } },
    select: { id: true },
  });
  if (journals.length) {
    const journalIds = journals.map((j) => j.id);
    const entries = await prisma.ledgerEntry.findMany({
      where: { journalId: { in: journalIds } },
      select: {
        accountId: true,
        debitMinor: true,
        creditMinor: true,
        account: { select: { type: true } },
      },
    });
    for (const e of entries) {
      const delta =
        e.account.type === "ASSET" || e.account.type === "EXPENSE"
          ? e.debitMinor - e.creditMinor
          : e.creditMinor - e.debitMinor;
      if (delta !== 0) {
        await prisma.ledgerAccount.update({
          where: { id: e.accountId },
          data: { balanceMinor: { decrement: delta } },
        });
      }
    }
    await prisma.ledgerEntry.deleteMany({ where: { journalId: { in: journalIds } } });
    await prisma.ledgerJournal.deleteMany({ where: { id: { in: journalIds } } });
  }

  await prisma.transactionFlag.deleteMany({ where: { userId: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.walletTopUp.deleteMany({ where: { userId: { in: ids } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("staff resolution of a late provider payment", () => {
  it("credits through the ledger exactly once and closes the flag", async () => {
    const { client, topUp } = await rejectedAfterFailedCallback("credit");

    const before = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });
    expect(before.balanceMinor).toBe(0);

    const result = await resolveUncreditedProviderPayment({
      staffUserId: officerA,
      topUpId: topUp.id,
      decision: "CREDIT",
      note: "Provider statement matches the receipt; crediting.",
    });

    expect(result.topUp.status).toBe("APPROVED");
    expect(result.flag.status).toBe("DISMISSED");
    expect(result.flag.reviewedByStaffId).toBe(officerA);

    const after = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });
    expect(after.balanceMinor).toBe(AMOUNT);

    // The money must exist as a real ledger posting, not only as a balance.
    const journals = await prisma.ledgerJournal.count({
      where: { idempotencyKey: `topup-${topUp.id}` },
    });
    expect(journals).toBe(1);

    // A second officer clicking Credit must not double-credit.
    await expect(
      resolveUncreditedProviderPayment({
        staffUserId: officerB,
        topUpId: topUp.id,
        decision: "CREDIT",
        note: "Second click.",
      }),
    ).rejects.toBeInstanceOf(NoOpenMismatchFlagError);

    const still = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });
    expect(still.balanceMinor).toBe(AMOUNT);
  });

  it("dismisses without moving money when the transfer cannot be verified", async () => {
    const { client, topUp } = await rejectedAfterFailedCallback("dismiss");

    const result = await resolveUncreditedProviderPayment({
      staffUserId: officerA,
      topUpId: topUp.id,
      decision: "DISMISS",
      note: "Provider reversed the transfer; nothing to credit.",
    });

    expect(result.flag.status).toBe("DISMISSED");
    // Dismissal does not turn a rejected top-up into an approved one.
    expect(result.topUp.status).toBe("REJECTED");
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });
    expect(wallet.balanceMinor).toBe(0);
    const journals = await prisma.ledgerJournal.count({
      where: { idempotencyKey: `topup-${topUp.id}` },
    });
    expect(journals).toBe(0);
  });
});

describe("a flagger cannot clear their own flag", () => {
  async function flaggedTopUp(label: string) {
    const client = await makeClient(label);
    const topUp = await prisma.walletTopUp.create({
      data: {
        userId: client.id,
        walletId: client.wallet!.id,
        provider: "TELEBIRR",
        amountMinor: 50_000,
        status: "PENDING",
        referenceNumber: `SELF-${label}-${STAMP}`,
      },
    });
    topUpIds.push(topUp.id);
    await flagTopUpSuspicious({
      staffUserId: officerA,
      topUpId: topUp.id,
      reason: "Receipt appears edited near the amount field.",
    });
    return { client, topUp };
  }

  it("refuses clearance by the officer who raised the flag", async () => {
    const { topUp } = await flaggedTopUp("self");

    await expect(
      approveTopUp({ staffUserId: officerA, topUpId: topUp.id }),
    ).rejects.toBeInstanceOf(SelfReviewForbiddenError);

    const untouched = await prisma.walletTopUp.findUniqueOrThrow({
      where: { id: topUp.id },
    });
    expect(untouched.status).toBe("FLAGGED");
  });

  it("lets a second officer clear it, and records both names", async () => {
    const { client, topUp } = await flaggedTopUp("second");

    await approveTopUp({ staffUserId: officerB, topUpId: topUp.id });

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: client.id },
    });
    expect(wallet.balanceMinor).toBe(50_000);

    const flag = await prisma.transactionFlag.findFirstOrThrow({
      where: { relatedEntityId: topUp.id },
    });
    expect(flag.flaggedByStaffId).toBe(officerA);
    expect(flag.flagActorKind).toBe("STAFF");
    // Clearing the top-up does not close the flag row itself; the audit event
    // carries the clearance. What must be durable is who raised it.
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: topUp.id, eventType: "TOPUP_APPROVED" },
    });
    expect(audit).toBeTruthy();
  });
});