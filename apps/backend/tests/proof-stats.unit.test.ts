// Phase C of the engagement system — the proof statistics.
//
// The rules under test are the ones that stop a platform figure from being a
// fabrication:
//   * a statistic below its threshold publishes NOTHING,
//   * money is rounded DOWN to a coarse bucket,
//   * the exact value is never what a member sees,
//   * a message surface falls back to describing the mechanism instead of
//     quoting a number it cannot support,
//   * the snapshot is one row per statistic per day.
//
// The ledger arithmetic itself needs a database; what is checked here is the
// rule layer around it, which is where a fabricated figure would come from.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    PROOF_STATS_ESCROW_HELD_MIN_ETB: 100_000,
    PROOF_STATS_REFUNDS_MIN_ETB: 10_000,
    PROOF_STATS_COMPLETED_MIN: 5,
    PROOF_STATS_ETB_BUCKET_ETB: 50_000,
    FRONTEND_URL: "https://yekis.io",
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));

import {
  bucketDown,
  formatProofAmount,
  formatProofCount,
  passesThreshold,
  proofStatCatalogue,
  proofStatDefinition,
  publishableValue,
  snapshotDateFor,
  snapshotWritesFor,
  type ProofStatDefinition,
} from "../src/lib/proof/proofStats.js";
import { proofEscrowLine } from "../src/lib/engagement/lifecycle.copy.js";

const ETB = 100;

function definition(overrides: Partial<ProofStatDefinition> = {}): ProofStatDefinition {
  return {
    key: "escrow_held",
    unit: "ETB",
    minValue: 100_000 * ETB,
    bucket: 50_000 * ETB,
    ...overrides,
  };
}

// === THE CATALOGUE =======================================================

describe("the proof-stat catalogue", () => {
  it("has exactly the three statistics the platform is allowed to publish", () => {
    expect(proofStatCatalogue().map((entry) => entry.key)).toEqual([
      "escrow_held",
      "refunds_processed",
      "milestones_completed",
    ]);
  });

  it("publishes no member count, no earnings figure and no rate", () => {
    const keys = proofStatCatalogue().map((entry) => entry.key).join(" ");
    expect(keys).not.toMatch(/member|user|earn|income|rate|percent|saving/i);
  });

  it("labels the escrow statistic as money, not as a count", () => {
    expect(proofStatDefinition("escrow_held")?.unit).toBe("ETB");
    expect(proofStatDefinition("milestones_completed")?.unit).toBe("COUNT");
  });

  it("keeps every threshold high enough to mean something", () => {
    for (const entry of proofStatCatalogue()) {
      expect(entry.minValue).toBeGreaterThan(0);
    }
  });

  it("rounds counts exactly and money to a bucket", () => {
    expect(proofStatDefinition("milestones_completed")?.bucket).toBe(1);
    expect(proofStatDefinition("escrow_held")?.bucket).toBe(50_000 * ETB);
  });
});

// === THE THRESHOLD =======================================================

describe("the publication threshold", () => {
  it("publishes nothing below the threshold", () => {
    expect(publishableValue(99_999 * ETB, definition())).toBeNull();
  });

  it("publishes the bucketed value at the threshold", () => {
    expect(publishableValue(100_000 * ETB, definition())).toBe(100_000 * ETB);
  });

  it("publishes nothing for a negative or zero value", () => {
    expect(publishableValue(0, definition())).toBeNull();
    expect(publishableValue(-500, definition())).toBeNull();
  });

  it("never publishes a rounded-up figure", () => {
    const raw = 149_999 * ETB;
    const published = publishableValue(raw, definition());
    expect(published).not.toBeNull();
    expect(published!).toBeLessThanOrEqual(raw);
  });

  it("checks the exact value, not the bucketed one", () => {
    // 120,000 birr buckets down to 100,000 and clears a 100,000 threshold.
    // 99,999 birr buckets down to 50,000 and does not.
    expect(publishableValue(120_000 * ETB, definition())).toBe(100_000 * ETB);
    expect(publishableValue(99_999 * ETB, definition())).toBeNull();
  });

  it("reports the threshold separately from the bucket", () => {
    const spec = definition({ minValue: 100, bucket: 1 });
    expect(passesThreshold(100, spec)).toBe(true);
    expect(passesThreshold(99, spec)).toBe(false);
  });
});

// === THE BUCKET ==========================================================

describe("bucketing", () => {
  it("rounds DOWN to the bucket", () => {
    expect(bucketDown(123, 50)).toBe(100);
    expect(bucketDown(149, 50)).toBe(100);
    expect(bucketDown(150, 50)).toBe(150);
  });

  it("rounds down, never up", () => {
    for (const raw of [1, 7, 49, 51, 99, 101, 999]) {
      expect(bucketDown(raw, 50)).toBeLessThanOrEqual(raw);
    }
  });

  it("treats a non-positive value as zero", () => {
    expect(bucketDown(0, 50)).toBe(0);
    expect(bucketDown(-100, 50)).toBe(0);
  });

  it("keeps a count exact", () => {
    expect(bucketDown(7, 1)).toBe(7);
  });
});

// === FORMATTING ==========================================================

describe("formatting", () => {
  it("writes an ETB amount in whole birr", () => {
    expect(formatProofAmount(50_000 * ETB)).toBe("ETB 50,000");
  });

  it("never shows cents", () => {
    expect(formatProofAmount(50_000 * ETB + 99)).toBe("ETB 50,000");
  });

  it("writes a count without a unit", () => {
    expect(formatProofCount(1234)).toBe("1,234");
  });
});

// === THE DAILY SNAPSHOT ==================================================

describe("the daily snapshot", () => {
  it("belongs to one UTC day", () => {
    const date = snapshotDateFor(new Date("2026-12-12T23:59:59.999Z"));
    expect(date.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });

  it("puts two runs on the same day on the same row", () => {
    const morning = snapshotDateFor(new Date("2026-12-12T01:00:00.000Z"));
    const evening = snapshotDateFor(new Date("2026-12-12T22:00:00.000Z"));
    expect(morning.getTime()).toBe(evening.getTime());
  });

  it("puts two runs on different days on different rows", () => {
    const first = snapshotDateFor(new Date("2026-12-12T22:00:00.000Z"));
    const second = snapshotDateFor(new Date("2026-12-13T01:00:00.000Z"));
    expect(first.getTime()).not.toBe(second.getTime());
  });
});

// === THE MESSAGE FALLBACK ===============================================

describe("the proof line in a message", () => {
  const AS_OF = "2026-12-10T12:00:00.000Z";

  it("quotes the published figure with the date it was true", () => {
    const line = proofEscrowLine("en", "ETB 500,000", AS_OF);
    expect(line).toContain("ETB 500,000");
    expect(line).toContain("2026-12-10");
    expect(line).toMatch(/escrow/i);
  });

  it("does not quote an undated figure", () => {
    const line = proofEscrowLine("en", "ETB 500,000");
    expect(line).not.toContain("ETB 500,000");
    expect(line).not.toMatch(/\d/);
    expect(line).toMatch(/escrow/i);
  });

  it("describes the mechanism when the figure is below its threshold", () => {
    const line = proofEscrowLine("en", null, AS_OF);
    expect(line).not.toMatch(/\d/);
    expect(line).toMatch(/escrow/i);
    expect(line.length).toBeGreaterThan(0);
  });

  it("is never blank, in either case", () => {
    for (const amount of [null, "ETB 500,000"]) {
      for (const locale of ["en", "am", "om", "ti"]) {
        expect(proofEscrowLine(locale, amount, AS_OF).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("falls back to English for a locale with no copy of its own", () => {
    expect(proofEscrowLine("om", "ETB 500,000", AS_OF)).toBe(
      proofEscrowLine("en", "ETB 500,000", AS_OF),
    );
    expect(proofEscrowLine("ti", null, AS_OF)).toBe(
      proofEscrowLine("en", null, AS_OF),
    );
  });

  it("has its own Amharic copy", () => {
    expect(proofEscrowLine("am", "ETB 500,000", AS_OF)).not.toBe(
      proofEscrowLine("en", "ETB 500,000", AS_OF),
    );
  });

  it("makes no claim about saving anybody money", () => {
    const line = `${proofEscrowLine("en", null, AS_OF)} ${proofEscrowLine(
      "en",
      "ETB 500,000",
      AS_OF,
    )}`;
    expect(line).not.toMatch(/saved|saving|avoided|non-payer/i);
  });
});

// === THE WITHHELD VALUE ==================================================

describe("the snapshot row", () => {
  it("stores NULL, not zero, when a statistic is below threshold", () => {
    const writes = snapshotWritesFor([
      { key: "escrow_held", unit: "ETB", rawValue: 4_000_000 },
      { key: "refunds_processed", unit: "ETB", rawValue: 0 },
      { key: "milestones_completed", unit: "COUNT", rawValue: 2 },
    ]);

    const completed = writes.find((entry) => entry.key === "milestones_completed");
    expect(completed?.value).toBeNull();
    expect(writes.find((entry) => entry.key === "refunds_processed")?.value).toBeNull();
  });

  it("still stores the exact value for audit", () => {
    const writes = snapshotWritesFor([
      { key: "milestones_completed", unit: "COUNT", rawValue: 2 },
    ]);
    expect(writes[0].rawValue).toBe(2);
    expect(writes[0].value).toBeNull();
  });
});

// === THE DEFINITION ======================================================

describe("the published definition", () => {
  it("states what every statistic counts", () => {
    for (const entry of proofStatCatalogue()) {
      expect(entry.definition.length).toBeGreaterThan(20);
    }
  });

  it("says that a completed milestone was fully released and not refunded", () => {
    expect(proofStatDefinition("milestones_completed")?.definition).toMatch(
      /released/i,
    );
    expect(proofStatDefinition("milestones_completed")?.definition).toMatch(
      /refund/i,
    );
  });
});
