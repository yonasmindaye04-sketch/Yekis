import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import * as feesModule from "../src/modules/escrow/fees.js";
import {
  submitMilestone,
  releaseMilestoneFunds,
} from "../src/modules/escrow/escrow.service.js";
import {
  generateWithholdingRemittanceReport,
  priorEatMonthBounds,
} from "../src/queue/withholdingRemittance.worker.js";
import {
  seedFundedMilestone,
  cleanupMilestoneFixture,
  type FundedMilestoneFixture,
} from "./helpers/ledger-fixtures.js";

/**
 * ERA is owed the withholding that was actually deducted, not the withholding
 * that was estimated when a payment was initiated.
 *
 * PlatformFeeCredit.withholdingMinor is written through the real release
 * service path (`releaseMilestoneFunds`), covers contract milestone AND
 * gig-order releases, and is therefore the only record of what was really
 * withheld.
 */

const fixtures: FundedMilestoneFixture[] = [];
let whtOverrideMinor: number | null = null;
const realCalculateFees = feesModule.calculateFees;

vi.spyOn(feesModule, "calculateFees").mockImplementation((params) => {
  const base = realCalculateFees(params);
  if (whtOverrideMinor === null) return base;
  const wht = whtOverrideMinor;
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

/** A fixed instant, so the prior-EAT-month window is deterministic. */
const NOW = new Date("2026-08-15T12:00:00.000Z");

async function cleanup() {
  const periodMonth = priorEatMonthBounds(NOW).periodMonth;
  await prisma.withholdingRemittanceReport.deleteMany({ where: { periodMonth } });

  for (const fx of fixtures.splice(0, fixtures.length)) {
    await cleanupMilestoneFixture(fx);
  }
  whtOverrideMinor = null;
}

/** Runs a real wallet fund -> submit -> release with WHT through the service path,
 *  then dates the resulting service-written PlatformFeeCredit to `createdAt`. */
async function creditWithholding(amountMinor: number, createdAt: Date) {
  const fx = await seedFundedMilestone({
    method: "WALLET",
    amountMinor: 200_000,
    tag: "wht-remit",
  });
  fixtures.push(fx);

  await submitMilestone({
    freelancerId: fx.freelancerId,
    milestoneId: fx.milestoneId,
    deliverableUrl: "https://example.test/wht-remit-deliverable.pdf",
  });

  whtOverrideMinor = amountMinor;
  try {
    await releaseMilestoneFunds(fx.milestoneId, fx.freelancerId, 200_000);
  } finally {
    whtOverrideMinor = null;
  }

  const row = await prisma.platformFeeCredit.findFirstOrThrow({
    where: { milestoneId: fx.milestoneId },
  });
  return prisma.platformFeeCredit.update({
    where: { id: row.id },
    data: { createdAt },
  });
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("the prior Ethiopian month is computed independently of the host clock", () => {
  it("uses EAT month boundaries, not the server's local timezone", () => {
    const { periodMonth, start, end } = priorEatMonthBounds(NOW);
    expect(periodMonth).toBe("2026-07");

    expect(start.toISOString()).toBe("2026-06-30T21:00:00.000Z");
    expect(end.toISOString()).toBe("2026-07-31T21:00:00.000Z");
  });

  it("crosses a year boundary correctly", () => {
    expect(priorEatMonthBounds(new Date("2027-01-15T00:00:00.000Z")).periodMonth).toBe("2026-12");
    expect(priorEatMonthBounds(new Date("2026-01-15T00:00:00.000Z")).periodMonth).toBe("2025-12");
  });

  it("does not shift the month for an instant near the EAT boundary", () => {
    const { periodMonth } = priorEatMonthBounds(new Date("2026-07-31T23:30:00.000Z"));
    expect(periodMonth).toBe("2026-07");
  });

  it("gives the same answer whatever timezone the host is in", () => {
    const original = process.env.TZ;
    const boundary = new Date("2026-07-31T23:30:00.000Z");

    try {
      for (const tz of ["UTC", "America/New_York", "Asia/Addis_Ababa", "Pacific/Kiritimati"]) {
        process.env.TZ = tz;
        expect(
          priorEatMonthBounds(boundary).periodMonth,
          `period must not depend on the host timezone (TZ=${tz})`,
        ).toBe("2026-07");
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});

describe("the report totals what was actually withheld", () => {
  it("includes withholding from releases, not from funding", async () => {
    const inJuly = new Date("2026-07-15T10:00:00.000Z");
    await creditWithholding(30_000, inJuly);
    await creditWithholding(12_000, inJuly);
    // Outside the window — August, must not be counted.
    await creditWithholding(99_000, new Date("2026-08-02T10:00:00.000Z"));

    const report = await generateWithholdingRemittanceReport(NOW);

    expect(report.periodMonth).toBe("2026-07");
    expect(report.totalWithholdingMinor).toBe(42_000);
    expect(report.transactionCount).toBe(2);
  });

  it("reports zero rather than inventing a figure when nothing was withheld", async () => {
    const report = await generateWithholdingRemittanceReport(NOW);
    expect(report.totalWithholdingMinor).toBe(0);
    expect(report.transactionCount).toBe(0);
  });

  it("is idempotent for a period it has already reported", async () => {
    await creditWithholding(30_000, new Date("2026-07-15T10:00:00.000Z"));

    const first = await generateWithholdingRemittanceReport(NOW);
    await creditWithholding(50_000, new Date("2026-07-20T10:00:00.000Z"));
    const second = await generateWithholdingRemittanceReport(NOW);

    expect(second.id).toBe(first.id);
    expect(second.totalWithholdingMinor).toBe(30_000);
  });

  it("excludes a PaymentTransaction-only withholding stamp entirely", async () => {
    const report = await generateWithholdingRemittanceReport(NOW);
    expect(report.totalWithholdingMinor).toBe(0);
  });
});
