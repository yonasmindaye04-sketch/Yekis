import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { prisma } from "../src/lib/prisma.js";
import {
  approveTopUp,
  flagTopUpSuspicious,
  rejectTopUp,
} from "../src/modules/topups/topup.service.js";

/**
 * A flag is a hold, not a verdict.
 *
 * docs/SYSTEM_DESIGN.md documents FLAGGED -> APPROVED (compliance clearance)
 * and FLAGGED -> REJECTED (compliance dismissal), but both decision endpoints
 * required status PENDING exactly. A top-up flagged by mistake — or flagged
 * while an officer was still working — could never be credited or rejected:
 * the client's money sat in a row no staff action could move.
 */

const STAMP = Date.now();
const AMOUNT = 30_000;
// Suites run in parallel forks; a clock-derived phone collides with another
// file that happens to start in the same millisecond. Random keeps them apart.
const phone = () => `+2519${String(10_000_000 + Math.floor(Math.random() * 89_999_999))}`;

let clientId = "";
let walletId = "";
let staffId = "";
// Clearing a flag needs a second pair of eyes (see the self-review suite), so
// this suite has a flagger and a different officer who clears.
let clearingOfficerId = "";
const topUpIds: string[] = [];

beforeAll(async () => {
  const client = await prisma.user.create({
    data: {
      email: `flag-clear-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
    include: { wallet: true },
  });
  clientId = client.id;
  walletId = client.wallet!.id;

  const staff = await prisma.user.create({
    data: {
      email: `flag-clear-staff-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_OFFICER",
      kyc: { create: { tier: "TIER_3", status: "VERIFIED" } },
    },
  });
  staffId = staff.id;

  const clearingOfficer = await prisma.user.create({
    data: {
      email: `flag-clear-officer-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_OFFICER",
    },
  });
  clearingOfficerId = clearingOfficer.id;

  for (const suffix of ["A", "B"]) {
    const topUp = await prisma.walletTopUp.create({
      data: {
        userId: clientId,
        walletId,
        provider: "TELEBIRR",
        amountMinor: AMOUNT,
        referenceNumber: `FLAGCLEAR-${suffix}-${STAMP}`,
        status: "PENDING",
      },
    });
    topUpIds.push(topUp.id);
  }
});

afterAll(async () => {
  if (!clientId) return;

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

  const ids = [clientId, staffId, clearingOfficerId].filter(Boolean);
  await prisma.transactionFlag.deleteMany({ where: { userId: clientId } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.walletTopUp.deleteMany({ where: { userId: clientId } });
  await prisma.wallet.deleteMany({ where: { userId: clientId } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("a flagged top-up can still be cleared or dismissed", () => {
  it("credits the wallet once when compliance clears the flag", async () => {
    const [topUpId] = topUpIds;
    await flagTopUpSuspicious({
      staffUserId: staffId,
      topUpId: topUpId!,
      reason: "Name on receipt does not match",
    });

    const flagged = await prisma.walletTopUp.findUniqueOrThrow({ where: { id: topUpId! } });
    expect(flagged.status).toBe("FLAGGED");

    // The officer who flagged it cannot be the one who clears it.
    await expect(
      approveTopUp({ staffUserId: staffId, topUpId: topUpId! }),
    ).rejects.toThrow(/cannot clear it/i);

    const approved = await approveTopUp({
      staffUserId: clearingOfficerId,
      topUpId: topUpId!,
    });
    expect(approved.status).toBe("APPROVED");

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(wallet.balanceMinor).toBe(AMOUNT);

    const journals = await prisma.ledgerJournal.count({
      where: { idempotencyKey: `topup-${topUpId}` },
    });
    expect(journals).toBe(1);

    await expect(
      approveTopUp({ staffUserId: clearingOfficerId, topUpId: topUpId! }),
    ).rejects.toThrow();
  });

  it("rejects on compliance dismissal", async () => {
    const topUpId = topUpIds[1]!;
    await flagTopUpSuspicious({
      staffUserId: staffId,
      topUpId,
      reason: "Amount does not match the receipt",
    });

    const rejected = await rejectTopUp({
      staffUserId: clearingOfficerId,
      topUpId,
      rejectionReason: "Receipt does not match the transfer",
    });
    expect(rejected.status).toBe("REJECTED");

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(wallet.balanceMinor).toBe(AMOUNT);
  });
});
