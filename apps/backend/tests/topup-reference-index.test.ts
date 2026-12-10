import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { prisma } from "../src/lib/prisma.js";

/**
 * The service check is advisory-locked, but the lock only serialises callers
 * of that code path. The partial unique index on lower(btrim(reference)) is
 * what makes "one transfer, one credit" true for every writer — including a
 * retry that lands after the pre-check, and any future script.
 *
 * These tests bypass the service on purpose: they insert rows directly, so a
 * passing suite proves the DATABASE refuses the duplicate, not that a helper
 * remembered to look.
 */

const STAMP = Date.now();
const phone = () => `+2519${String(10_000_000 + Math.floor(Math.random() * 89_999_999))}`;

let userId = "";
let walletId = "";
const created: string[] = [];

beforeAll(async () => {
  const client = await prisma.user.create({
    data: {
      email: `ref-index-${STAMP}@test.et`,
      phone: phone(),
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_1", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
    include: { wallet: true },
  });
  userId = client.id;
  walletId = client.wallet!.id;
});

afterAll(async () => {
  if (!userId) return;
  await prisma.walletTopUp.deleteMany({ where: { userId } });
  await prisma.wallet.deleteMany({ where: { userId } });
  await prisma.kycRecord.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

async function insert(referenceNumber: string, status: "PENDING" | "REJECTED" | "CHECKOUT_PENDING") {
  const row = await prisma.walletTopUp.create({
    data: {
      userId,
      walletId,
      provider: "TELEBIRR",
      amountMinor: 10_000,
      referenceNumber,
      status,
    },
  });
  created.push(row.id);
  return row;
}

describe("the database enforces one live top-up per reference", () => {
  it("rejects a second live row that differs only by case and whitespace", async () => {
    await insert(`IDX-${STAMP}-a`, "PENDING");

    await expect(
      insert(`  idx-${STAMP}-A  `, "PENDING"),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("still allows the same reference once the earlier row was rejected", async () => {
    await insert(`IDX-${STAMP}-b`, "REJECTED");
    // A rejected receipt may be resubmitted: the rejection could have been
    // about the photograph, not the transfer.
    const second = await insert(`idx-${STAMP}-B`, "PENDING");
    expect(second.status).toBe("PENDING");
  });

  it("does not collide on checkout rows that carry no reference", async () => {
    // Checkout rows are created with an empty reference; several live ones must
    // coexist or every second card payment would fail.
    await insert("", "CHECKOUT_PENDING");
    await insert("", "CHECKOUT_PENDING");
    await insert("   ", "CHECKOUT_PENDING");
  });
});