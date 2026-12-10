/**
 * What the Reports top-up metric counts, and what it refuses to count.
 *
 * `approvedWalletTopUpsMinor` answers "how much client money did we credit to
 * wallets?" — the funding source that never produces a `PaymentTransaction`,
 * because wallet-funded escrow posts an `ESCROW_FUND` journal instead. It is
 * deliberately *not* folded into `transactionVolumeMinor` (provider rails), and
 * it is an all-time figure like every other KPI in the "All-Time Verified"
 * block: `GET /admin/reports/summary` takes no date parameters and the console
 * exposes no range control, so the only period that exists there is the
 * trailing-6-month `months` series, which stays provider-only.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma.js";

const { getReportsSummary } = await import(
  "../src/modules/admin/operational.service.js"
);
const { rejectTopUp, TopUpAlreadyResolvedError } = await import(
  "../src/modules/topups/topup.service.js"
);

const createdTopUpIds: string[] = [];
const createdUserIds: string[] = [];

const DAY_MS = 86_400_000;

async function createMember(tag: string) {
  const user = await prisma.user.create({
    data: {
      email: `${tag}-${Date.now()}@test.et`,
      phone: `+25192${String(Date.now()).slice(-7)}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      wallet: { create: { balanceMinor: 0 } },
    } as never,
  });
  createdUserIds.push(user.id);
  const wallet = await prisma.wallet.findUniqueOrThrow({
    where: { userId: user.id },
  });
  return { userId: user.id, walletId: wallet.id };
}

async function createTopUp(params: {
  userId: string;
  walletId: string;
  amountMinor: number;
  status: "PENDING" | "CHECKOUT_PENDING" | "APPROVED" | "REJECTED" | "FLAGGED";
  createdAt?: Date;
  provider?: "TELEBIRR" | "CBE_BIRR" | "M_PESA";
}) {
  const topUp = await prisma.walletTopUp.create({
    data: {
      userId: params.userId,
      walletId: params.walletId,
      provider: params.provider ?? "TELEBIRR",
      amountMinor: params.amountMinor,
      referenceNumber: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      status: params.status,
      ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    },
  });
  createdTopUpIds.push(topUp.id);
  return topUp;
}

async function cleanup() {
  if (createdTopUpIds.length > 0) {
    await prisma.walletTopUp.deleteMany({
      where: { id: { in: createdTopUpIds.splice(0) } },
    });
  }
  if (createdUserIds.length > 0) {
    const ids = createdUserIds.splice(0);
    await prisma.wallet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("admin Reports — approved client wallet top-ups", () => {
  it("counts APPROVED top-ups only, never a pending, flagged, rejected or checkout row", async () => {
    const member = await createMember("rpt-status");
    const before = await getReportsSummary();

    await createTopUp({ ...member, amountMinor: 1_000_000, status: "APPROVED" });
    await createTopUp({ ...member, amountMinor: 5_000_000, status: "PENDING" });
    await createTopUp({ ...member, amountMinor: 6_000_000, status: "CHECKOUT_PENDING" });
    await createTopUp({ ...member, amountMinor: 7_000_000, status: "FLAGGED" });
    await createTopUp({ ...member, amountMinor: 8_000_000, status: "REJECTED" });

    const after = await getReportsSummary();

    // Exactly the approved row moved the metric; the four uncredited rows are
    // money the platform has not received (or has explicitly refused).
    expect(
      after.financial.approvedWalletTopUpsMinor -
        before.financial.approvedWalletTopUpsMinor,
    ).toBe(1_000_000);

    // And it did not leak into provider volume.
    expect(after.financial.transactionVolumeMinor).toBe(
      before.financial.transactionVolumeMinor,
    );
  });

  it("is an all-time total: a top-up older than the trailing-6-month window still counts", async () => {
    const member = await createMember("rpt-old");
    const before = await getReportsSummary();

    await createTopUp({
      ...member,
      amountMinor: 2_400_000,
      status: "APPROVED",
      createdAt: new Date(Date.now() - 400 * DAY_MS),
    });

    const after = await getReportsSummary();

    expect(
      after.financial.approvedWalletTopUpsMinor -
        before.financial.approvedWalletTopUpsMinor,
    ).toBe(2_400_000);
    // The 13-month-old row is outside every bucket of the monthly series, which
    // is why the KPI cannot be read off the chart: it is a lifetime figure.
    expect(after.months).toHaveLength(6);
  });

  // The item under test when this suite was written asked whether the KPI
  // "honours the report date filter". It has none to honour: the endpoint takes
  // no date parameters (see the header comment), and the console's Reports page
  // has no range control. Pinning the arity keeps a future range control from
  // being wired to this figure by accident and silently changing its meaning.
  it("takes no date parameters, so no range control can narrow it", () => {
    expect(getReportsSummary.length).toBe(0);
  });

  it("cannot double-count: an APPROVED top-up can never be rejected afterwards", async () => {
    const member = await createMember("rpt-reverse");
    const staff = await prisma.user.create({
      data: {
        email: `rpt-staff-${Date.now()}@test.et`,
        phone: `+25193${String(Date.now()).slice(-7)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        staffRole: "COMPLIANCE_OFFICER",
      } as never,
    });
    createdUserIds.push(staff.id);

    const approved = await createTopUp({
      ...member,
      amountMinor: 4_500_000,
      status: "APPROVED",
    });
    const before = await getReportsSummary();

    // There is no REVERSED top-up status and no refund endpoint for one, so a
    // later "reversal" would have to arrive as a rejection. It cannot: the
    // service refuses to move an APPROVED row anywhere.
    await expect(
      rejectTopUp({
        staffUserId: staff.id,
        topUpId: approved.id,
        rejectionReason: "attempted clawback",
      }),
    ).rejects.toBeInstanceOf(TopUpAlreadyResolvedError);

    const after = await getReportsSummary();
    expect(after.financial.approvedWalletTopUpsMinor).toBe(
      before.financial.approvedWalletTopUpsMinor,
    );
    expect(
      await prisma.walletTopUp.findUniqueOrThrow({ where: { id: approved.id } }),
    ).toMatchObject({ status: "APPROVED" });
  });

  it("keeps the monthly series and rail totals provider-only", async () => {
    const member = await createMember("rpt-series");
    const before = await getReportsSummary();

    await createTopUp({ ...member, amountMinor: 3_300_000, status: "APPROVED" });

    const after = await getReportsSummary();

    // Rails still sum to the provider volume and say nothing about top-ups.
    const railsSum = after.rails.reduce((sum, r) => sum + r.volumeMinor, 0);
    expect(railsSum).toBe(after.financial.transactionVolumeMinor);
    expect(railsSum).toBe(
      before.rails.reduce((sum, r) => sum + r.volumeMinor, 0),
    );

    const monthsSum = after.months.reduce((sum, m) => sum + m.volumeMinor, 0);
    expect(monthsSum).toBe(
      before.months.reduce((sum, m) => sum + m.volumeMinor, 0),
    );
  });
});
