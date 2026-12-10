import { describe, expect, it } from "vitest";
import { toEscrow } from "../src/pages/ops/opsApi";
import { fundingCheckLabel, railLabel } from "../src/pages/ops/pages/Escrow";
import type { RawEscrow } from "../src/pages/ops/opsBackend";

/**
 * Ops Console escrow detail — say what actually happened to the money.
 *
 * The console used to render `rail: primaryTx?.provider ?? "WALLET"`, so a
 * milestone with NO provider payment claimed a "WALLET" inbound funding rail,
 * and the detail line showed `Funded <milestone.createdAt>` — the moment the
 * milestone row was created, which is typically weeks before (or, for an
 * unfunded milestone, instead of) any funding. An operator reading the
 * Escrow page therefore saw a funded escrow on a rail that never existed.
 */

const base = (over: Partial<RawEscrow> = {}): RawEscrow => ({
  id: "ms-1",
  title: "Logo concepts",
  amountMinor: 4_200_000,
  escrowState: "PAYMENT_PENDING",
  deliverableUrl: null,
  createdAt: "2026-12-07T10:00:00.000Z",
  fundedAt: null,
  contract: {
    id: "contract-1",
    job: { title: "Brand identity" },
    client: { displayName: "Client", email: "client@yekis.test" },
    freelancer: { displayName: "Freelancer", email: "freelancer@yekis.test" },
  },
  paymentTransactions: [],
  escrowHolds: [],
  ...over,
});

describe("OPS: escrow funding is reported honestly", () => {
  it("never invents a WALLET rail for a milestone with no provider payment", () => {
    const e = toEscrow(base());
    expect(e.rail).toBeNull();
    expect(e.hasPaymentTx).toBe(false);
    expect(railLabel(e)).toBe("Not funded");
    expect(fundingCheckLabel(e)).toBe("No Linked Payment TX");
  });

  it("labels wallet-funded escrow as the client wallet, not a payment rail", () => {
    const e = toEscrow(base({ escrowState: "ESCROW_HELD", fundedAt: "2026-12-09T08:30:00.000Z" }));
    expect(e.rail).toBeNull();
    expect(e.fundedFromWallet).toBe(true);
    expect(railLabel(e)).toBe("Client wallet");
    expect(fundingCheckLabel(e)).toBe("Funded From Client Wallet");
  });

  it("keeps the real provider rail when an inbound payment exists", () => {
    const e = toEscrow(
      base({
        escrowState: "ESCROW_HELD",
        paymentTransactions: [
          { provider: "TELEBIRR", providerTransactionId: "TB-778812", status: "SUCCESS" },
        ],
        fundedAt: "2026-12-09T08:30:00.000Z",
      }),
    );
    expect(e.rail).toBe("TELEBIRR");
    expect(e.fundedFromWallet).toBe(false);
    expect(railLabel(e)).toBe("TELEBIRR");
    expect(fundingCheckLabel(e)).toBe("Inbound Rail TX Recorded");
  });

  it("carries the real funding time so the detail line is not the creation date", () => {
    expect(toEscrow(base()).fundedAt).toBeNull();
    const funded = toEscrow(base({ escrowState: "ESCROW_HELD", fundedAt: "2026-12-09T08:30:00.000Z" }));
    expect(funded.fundedAt).toBe("2026-12-09T08:30:00.000Z");
    expect(funded.fundedAt).not.toBe(funded.created);
  });
});
