// The shared UTC calendar and the batched retention delete.
//
// Run with TZ=Africa/Addis_Ababa (the deployment zone): nothing in these
// helpers may read local time.
process.env.TZ = "Africa/Addis_Ababa";

import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: { ENGAGEMENT_EVENT_RETENTION_MONTHS: 13 },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { monthsAgo } from "../src/lib/engagement/calendar.js";
import {
  deleteExpiredEventsInBatches,
  type ExpiredEventBatchDb,
} from "../src/lib/engagement/retention.js";

describe("monthsAgo", () => {
  it("clamps the day to the end of the target month", () => {
    expect(monthsAgo(new Date("2026-03-31T12:00:00.000Z"), 1).toISOString()).toBe(
      "2026-02-28T12:00:00.000Z",
    );
    expect(monthsAgo(new Date("2026-03-31T12:00:00.000Z"), 13).toISOString()).toBe(
      "2025-02-28T12:00:00.000Z",
    );
    expect(monthsAgo(new Date("2028-02-29T12:00:00.000Z"), 12).toISOString()).toBe(
      "2027-02-28T12:00:00.000Z",
    );
  });

  it("does not overflow the way the old Date.setMonth() expression did", () => {
    // This is the exact expression the purge and the cohort cutoff used.
    const legacy = (now: Date, months: number) => {
      const d = new Date(now);
      d.setMonth(d.getMonth() - months);
      return d;
    };
    const now = new Date("2026-03-31T12:00:00.000Z");
    // February 31 overflows into March, so the old cutoff deleted three days
    // of activity that was still inside the retention window.
    expect(legacy(now, 13).toISOString()).toBe("2025-03-03T12:00:00.000Z");
    expect(monthsAgo(now, 13).toISOString()).toBe("2025-02-28T12:00:00.000Z");
  });

  it("keeps an ordinary day and the time of day, in UTC", () => {
    expect(monthsAgo(new Date("2026-12-15T08:30:45.123Z"), 6).toISOString()).toBe(
      "2026-06-15T08:30:45.123Z",
    );
    expect(monthsAgo(new Date("2026-03-31T12:00:00.000Z"), 2).toISOString()).toBe(
      "2026-01-31T12:00:00.000Z",
    );
  });
});

describe("the batched retention delete", () => {
  function fakeDb(ids: string[]) {
    const remaining = new Set(ids);
    const deletes: string[][] = [];
    const db: ExpiredEventBatchDb = {
      findMany: async ({ take }) =>
        [...remaining].sort().slice(0, take).map((id) => ({ id })),
      deleteMany: async ({ where }) => {
        deletes.push(where.id.in);
        for (const id of where.id.in) remaining.delete(id);
        return { count: where.id.in.length };
      },
    };
    return { db, deletes, remaining };
  }

  it("issues one delete per batch instead of one unbounded delete", async () => {
    const { db, deletes } = fakeDb(["a", "b", "c", "d", "e"]);
    const deleted = await deleteExpiredEventsInBatches(
      db,
      new Date("2025-01-01T00:00:00.000Z"),
      2,
    );
    expect(deleted).toBe(5);
    expect(deletes.map((batch) => batch.length)).toEqual([2, 2, 1]);
  });

  it("does nothing when there is nothing expired", async () => {
    const { db, deletes } = fakeDb([]);
    expect(
      await deleteExpiredEventsInBatches(db, new Date("2025-01-01T00:00:00.000Z"), 2),
    ).toBe(0);
    expect(deletes).toHaveLength(0);
  });

  it("stops when a concurrent sweep already removed the batch", async () => {
    // A second worker deletes between the read and the delete: count 0 must
    // end the loop instead of re-reading the same ids forever.
    const db: ExpiredEventBatchDb = {
      findMany: async () => [{ id: "a" }],
      deleteMany: async () => ({ count: 0 }),
    };
    expect(
      await deleteExpiredEventsInBatches(db, new Date("2025-01-01T00:00:00.000Z"), 2),
    ).toBe(0);
  });
});
