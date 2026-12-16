// Step 5 controls without a database: the short cache, fail-closed reads,
// allowlist parsing, and input validation.
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  findManyMock,
  transactionMock,
  loggerErrorMock,
} = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  transactionMock: vi.fn(),
  loggerErrorMock: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    lifecycleControl: { findMany: findManyMock },
    $transaction: transactionMock,
  },
}));
vi.mock("../src/lib/logger.js", () => ({
  logger: {
    error: loggerErrorMock,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

import {
  LIFECYCLE_CONTROL_CACHE_TTL_MS,
  LifecycleTemplateNotFoundError,
  clearLifecycleControlsCache,
  isAllowlistedUser,
  parseAllowlistUserIds,
  readLifecycleControls,
  setLifecycleGlobalPause,
  setLifecycleTemplateDisabled,
} from "../src/lib/engagement/lifecycle.controls.js";

const NOW = new Date("2026-12-15T12:00:00.000Z");

function row(
  key: string,
  disabledAt: Date | null,
  extra: Partial<{
    disabledByUserId: string | null;
    reason: string | null;
    updatedAt: Date;
  }> = {},
) {
  return {
    key,
    disabledAt,
    disabledByUserId: extra.disabledByUserId ?? null,
    reason: extra.reason ?? null,
    updatedAt: extra.updatedAt ?? NOW,
  };
}

beforeEach(() => {
  findManyMock.mockReset();
  transactionMock.mockReset();
  loggerErrorMock.mockReset();
  clearLifecycleControlsCache();
});

describe("lifecycle control reads", () => {
  it("builds the snapshot from global and template rows", async () => {
    findManyMock.mockResolvedValue([
      row("global", NOW, { disabledByUserId: "staff-1", reason: "pause" }),
      row("template:dormant.client", NOW, { reason: "copy review" }),
      row("template:onboarding.client", null, { reason: "re-enabled" }),
    ]);

    const snapshot = await readLifecycleControls({ now: NOW, nowMs: 1_000 });
    expect(snapshot.readOk).toBe(true);
    expect(snapshot.globalPaused).toBe(true);
    expect([...snapshot.disabledTemplateKeys]).toEqual(["dormant.client"]);
    expect(snapshot.rows).toHaveLength(3);
    expect(snapshot.rows[0]).toMatchObject({
      key: "global",
      disabled: true,
      disabledByUserId: "staff-1",
      reason: "pause",
    });
  });

  it("serves reads from the short cache and refreshes past the TTL or when fresh", async () => {
    findManyMock.mockResolvedValue([]);
    await readLifecycleControls({ now: NOW, nowMs: 1_000 });
    expect(findManyMock).toHaveBeenCalledTimes(1);

    await readLifecycleControls({
      now: NOW,
      nowMs: 1_000 + LIFECYCLE_CONTROL_CACHE_TTL_MS - 1,
    });
    expect(findManyMock).toHaveBeenCalledTimes(1);

    await readLifecycleControls({
      now: NOW,
      nowMs: 1_000 + LIFECYCLE_CONTROL_CACHE_TTL_MS,
    });
    expect(findManyMock).toHaveBeenCalledTimes(2);

    await readLifecycleControls({ now: NOW, nowMs: 2_000, fresh: true });
    expect(findManyMock).toHaveBeenCalledTimes(3);
  });

  it("fails closed on a read error, clears the cache, and never reuses a stale answer", async () => {
    findManyMock.mockResolvedValue([]);
    const primed = await readLifecycleControls({ now: NOW, nowMs: 1_000 });
    expect(primed.readOk).toBe(true);
    expect(primed.globalPaused).toBe(false);

    findManyMock.mockRejectedValueOnce(new Error("control table unreachable"));
    const failed = await readLifecycleControls({
      now: NOW,
      nowMs: 1_000 + LIFECYCLE_CONTROL_CACHE_TTL_MS,
    });
    expect(failed.readOk).toBe(false);
    expect(failed.globalPaused).toBe(false);
    expect(failed.rows).toEqual([]);
    expect(loggerErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({ alert: "lifecycle-control-read-failed" }),
      expect.any(String),
    );

    // The cache was dropped, so the next call retries Postgres rather than
    // returning the old "not paused" snapshot.
    expect(findManyMock).toHaveBeenCalledTimes(2);
    await readLifecycleControls({ now: NOW, nowMs: 1_001 });
    expect(findManyMock).toHaveBeenCalledTimes(3);
  });

  it("a failing fresh read also drops a previously valid cached snapshot", async () => {
    findManyMock.mockResolvedValueOnce([row("global", NOW)]);
    await readLifecycleControls({ now: NOW, nowMs: 1_000 });

    findManyMock.mockRejectedValueOnce(new Error("db error"));
    const failed = await readLifecycleControls({
      now: NOW,
      nowMs: 1_001,
      fresh: true,
    });
    expect(failed.readOk).toBe(false);

    findManyMock.mockResolvedValueOnce([row("global", NOW)]);
    const retried = await readLifecycleControls({ now: NOW, nowMs: 1_002 });
    expect(retried.readOk).toBe(true);
    expect(retried.globalPaused).toBe(true);
    expect(findManyMock).toHaveBeenCalledTimes(3);
  });
});

describe("lifecycle control input validation", () => {
  it("refuses an unknown template key before touching the database", async () => {
    await expect(
      setLifecycleTemplateDisabled({
        templateKey: "does.not.exist",
        disabled: true,
        reason: "Valid reason",
        actorUserId: "staff-1",
      }),
    ).rejects.toBeInstanceOf(LifecycleTemplateNotFoundError);
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("requires a reason of at least 3 non-blank characters", async () => {
    await expect(
      setLifecycleGlobalPause({
        paused: true,
        reason: "  x ",
        actorUserId: "staff-1",
      }),
    ).rejects.toThrow(/reason/);
    expect(transactionMock).not.toHaveBeenCalled();
  });
});

describe("rollout allowlist parsing", () => {
  it("parses CSV with whitespace and skips blanks", () => {
    expect([...parseAllowlistUserIds(" u1, u2 ,, u3 ")]).toEqual([
      "u1",
      "u2",
      "u3",
    ]);
  });

  it("accepts an already-split array and treats empty as everyone", () => {
    expect([...parseAllowlistUserIds(["u1", " u2 ", ""])]).toEqual([
      "u1",
      "u2",
    ]);
    expect(parseAllowlistUserIds("").size).toBe(0);
    expect(parseAllowlistUserIds(undefined).size).toBe(0);
    expect(parseAllowlistUserIds(null).size).toBe(0);
    expect(isAllowlistedUser("anyone", parseAllowlistUserIds(""))).toBe(true);
    const allowlist = parseAllowlistUserIds("u1,u2");
    expect(isAllowlistedUser("u1", allowlist)).toBe(true);
    expect(isAllowlistedUser("u3", allowlist)).toBe(false);
  });
});
