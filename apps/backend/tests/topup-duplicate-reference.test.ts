import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";

// The duplicate-reference guard runs before the receipt is uploaded, so the
// queue can be exercised without an S3-compatible object store. The happy
// path still needs an upload to succeed, hence the stub.
vi.mock("../src/lib/objectStore.js", () => ({
  uploadTopUpReceipt: vi.fn(async () => "test-receipts/repro.png"),
  getSignedObjectUrl: vi.fn(async () => "https://example.invalid/repro.png"),
}));

import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import { PNG_RECEIPT } from "./helpers/receiptFiles.js";

/**
 * One bank transfer must be creditable once.
 *
 * A manual top-up is identified by the provider reference printed on the
 * receipt. Nothing stopped the same reference being submitted again: each
 * submission created a new WalletTopUp row, and each row was independently
 * approvable. Two staff approvals of the same real transfer credited the
 * wallet twice. This suite pins the duplicate guard, the race between two
 * concurrent submissions, and the "credit exactly once" property after it.
 */

const app = buildApp();
const STAMP = Date.now();
const REF = `REPRO-${STAMP}`;
const AMOUNT = 50_000;

let clientId = "";
let otherClientId = "";
let staffId = "";
let walletId = "";
const topUpIds: string[] = [];

async function tokenFor(userId: string) {
  const { accessToken } = await createAuthTokens(
    { id: userId, role: "CLIENT", ucid: null, sessionVersion: 0 },
    ["pwd"],
  );
  return `Bearer ${accessToken}`;
}

function submit(reference: string, token: string) {
  return request(app)
    .post("/api/v1/wallet/topups")
    .set("Authorization", token)
    .field("amountMinor", String(AMOUNT))
    .field("provider", "TELEBIRR")
    .field("referenceNumber", reference)
    .attach("receipt", PNG_RECEIPT, {
      filename: "receipt.png",
      contentType: "image/png",
    });
}

beforeAll(async () => {
  const client = await prisma.user.create({
    data: {
      email: `dup-ref-client-${STAMP}@test.et`,
      phone: `+25195${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
    include: { wallet: true },
  });
  clientId = client.id;
  walletId = client.wallet!.id;

  // A second client exists only to prove the guard is scoped to one account:
  // one member's reference must neither block another member nor reveal that
  // it exists somewhere else on the platform.
  const other = await prisma.user.create({
    data: {
      email: `dup-ref-other-${STAMP}@test.et`,
      phone: `+25197${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  otherClientId = other.id;

  const staff = await prisma.user.create({
    data: {
      email: `dup-ref-staff-${STAMP}@test.et`,
      phone: `+25196${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_OFFICER",
      kyc: { create: { tier: "TIER_3", status: "VERIFIED" } },
    },
  });
  staffId = staff.id;
});

afterAll(async () => {
  const ids = [clientId, otherClientId, staffId].filter(Boolean);
  if (!ids.length) return;

  // Undo exactly the ledger movement this run posted; settlement accounts
  // are shared with the rest of the suite.
  const rows = await prisma.walletTopUp.findMany({
    where: { userId: clientId },
    select: { id: true },
  });
  const journals = await prisma.ledgerJournal.findMany({
    where: { idempotencyKey: { in: rows.map((r) => `topup-${r.id}`) } },
    select: { id: true },
  });
  if (journals.length) {
    const journalIds = journals.map((j) => j.id);
    const entries = await prisma.ledgerEntry.findMany({
      where: { journalId: { in: journalIds } },
      select: { accountId: true, debitMinor: true, creditMinor: true, account: { select: { type: true } } },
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

  await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await prisma.walletTopUp.deleteMany({ where: { userId: { in: [clientId, otherClientId].filter(Boolean) } } });
  await prisma.wallet.deleteMany({ where: { userId: { in: [clientId, otherClientId].filter(Boolean) } } });
  await prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("a manual top-up reference can be credited only once", () => {
  it("rejects a second submission of the same reference, including case and whitespace variants", async () => {
    const clientToken = await tokenFor(clientId);

    const first = await submit(REF, clientToken);
    expect(first.status).toBe(201);
    expect(first.body.status).toBe("PENDING");
    topUpIds.push(first.body.id);

    const walletBefore = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(walletBefore.balanceMinor).toBe(0);

    const duplicate = await submit(`  ${REF.toLowerCase()}  `, clientToken);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("DUPLICATE_REFERENCE");
    // Code only: this router must never serialise an exception message.
    expect(duplicate.body.message).toBeUndefined();

    const rows = await prisma.walletTopUp.findMany({ where: { userId: clientId } });
    expect(rows).toHaveLength(1);
  });

  it("credits exactly once when staff approve, and refuses the second approval", async () => {
    const [topUp] = await prisma.walletTopUp.findMany({ where: { userId: clientId } });
    expect(topUp).toBeTruthy();
    const staffToken = await tokenFor(staffId);

    const approve = await request(app)
      .post(`/api/v1/wallet/topups/${topUp.id}/approve`)
      .set("Authorization", staffToken);
    expect(approve.status).toBe(200);

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(wallet.balanceMinor).toBe(AMOUNT);

    const again = await request(app)
      .post(`/api/v1/wallet/topups/${topUp.id}/approve`)
      .set("Authorization", staffToken);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("ALREADY_RESOLVED");

    const after = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(after.balanceMinor).toBe(AMOUNT);

    const journals = await prisma.ledgerJournal.count({
      where: { idempotencyKey: `topup-${topUp.id}` },
    });
    expect(journals).toBe(1);
  });

  it("serialises two concurrent submissions of a fresh reference", async () => {
    const clientToken = await tokenFor(clientId);
    const fresh = `RACE-${STAMP}`;

    const [a, b] = await Promise.all([submit(fresh, clientToken), submit(fresh, clientToken)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);

    const rows = await prisma.walletTopUp.count({
      where: { userId: clientId, referenceNumber: fresh },
    });
    expect(rows).toBe(1);
  });

  it("allows a previously rejected reference to be submitted again", async () => {
    // A rejected receipt may be a photograph problem rather than a fake
    // transfer. The reviewer rejected that submission, not the money.
    const rejectedRef = `REJECTED-${STAMP}`;
    await prisma.walletTopUp.create({
      data: {
        userId: clientId,
        walletId,
        provider: "TELEBIRR",
        amountMinor: AMOUNT,
        referenceNumber: rejectedRef,
        status: "REJECTED",
      },
    });

    const res = await submit(rejectedRef, await tokenFor(clientId));
    expect(res.status).toBe(201);
  });

  it("refuses the same reference from a second account", async () => {
    // One deposit, two accounts, two approvable rows: the double credit this
    // guard exists to prevent, only spread across two people. The refusal is
    // worded identically either way, so the second account learns nothing
    // about who else is on the platform.
    const shared = `SHARED-${STAMP}`;
    const mine = await submit(shared, await tokenFor(clientId));
    expect(mine.status).toBe(201);

    const theirs = await submit(shared, await tokenFor(otherClientId));
    expect(theirs.status).toBe(409);
    expect(theirs.body.error).toBe("DUPLICATE_REFERENCE");

    const rows = await prisma.walletTopUp.count({ where: { userId: otherClientId } });
    expect(rows).toBe(0);
  });
});
