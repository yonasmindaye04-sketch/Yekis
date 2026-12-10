import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { prisma } from "../src/lib/prisma.js";
import { handleTopUpWebhook } from "../src/modules/topups/topup.service.js";

/**
 * A payment the provider confirms must never be dropped in silence.
 *
 * The checkout webhook only credits a row that is still CHECKOUT_PENDING.
 * That is correct for double delivery, but it also swallows a SUCCESS that
 * arrives after the row was rejected (provider FAILED callback, then a retry,
 * or a staff rejection) — the provider has taken the client's money and the
 * platform records nothing at all. This suite pins what happens instead.
 */

const STAMP = Date.now();
const PROVIDER_TX = `TLB-LATE-${STAMP}`;
const AMOUNT = 75_000;

let clientId = "";
let walletId = "";
let topUpId = "";

beforeAll(async () => {
  const client = await prisma.user.create({
    data: {
      email: `late-success-${STAMP}@test.et`,
      phone: `+25193${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
    include: { wallet: true },
  });
  clientId = client.id;
  walletId = client.wallet!.id;

  const topUp = await prisma.walletTopUp.create({
    data: {
      userId: clientId,
      walletId,
      provider: "TELEBIRR",
      amountMinor: AMOUNT,
      status: "CHECKOUT_PENDING",
      providerTransactionId: PROVIDER_TX,
    },
  });
  topUpId = topUp.id;
});

afterAll(async () => {
  if (!clientId) return;
  await prisma.transactionFlag.deleteMany({ where: { userId: clientId } });
  await prisma.auditLog.deleteMany({ where: { userId: clientId } });
  await prisma.walletTopUp.deleteMany({ where: { userId: clientId } });
  await prisma.wallet.deleteMany({ where: { userId: clientId } });
  await prisma.kycRecord.deleteMany({ where: { userId: clientId } });
  await prisma.user.deleteMany({ where: { id: clientId } });
});

describe("a late provider success is recorded even when it is not credited", () => {
  it("rejects the row on a FAILED callback, then flags a later SUCCESS", async () => {
    await handleTopUpWebhook({ providerTransactionId: PROVIDER_TX, status: "FAILED", rawPayload: {} });

    const rejected = await prisma.walletTopUp.findUniqueOrThrow({ where: { id: topUpId } });
    expect(rejected.status).toBe("REJECTED");

    // The provider then confirms the money did move. The platform must not
    // credit twice-blind — but it must not lose the signal either.
    await handleTopUpWebhook({ providerTransactionId: PROVIDER_TX, status: "SUCCESS", rawPayload: {} });

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } });
    expect(wallet.balanceMinor).toBe(0);

    const flag = await prisma.transactionFlag.findFirst({
      where: { userId: clientId, relatedEntityId: topUpId, status: "PENDING_REVIEW" },
    });
    expect(flag).toBeTruthy();
    expect(flag!.type).toBe("WALLET_MISMATCH");

    // A retried callback must not open a second flag for the same transfer.
    await handleTopUpWebhook({ providerTransactionId: PROVIDER_TX, status: "SUCCESS", rawPayload: {} });
    const flags = await prisma.transactionFlag.count({
      where: { userId: clientId, relatedEntityId: topUpId },
    });
    expect(flags).toBe(1);
  });
});
