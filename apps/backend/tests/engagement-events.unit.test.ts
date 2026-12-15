// The engagement event log must be safe to call from anywhere:
//   * `track()` never rejects, even when Postgres or Redis is down;
//   * staff, guest, suspended and demo accounts are skipped;
//   * metadata cannot smuggle personal data or a whole row into the table;
//   * the event-name union rejects free text;
//   * a role-specific event has to say which side it happened under;
//   * a failed eligibility check is counted and logged, not swallowed.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockRedis, mockLogger } = vi.hoisted(() => ({
  mockPrisma: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    engagementEvent: { create: vi.fn() },
  },
  mockRedis: { get: vi.fn(), set: vi.fn(), incr: vi.fn(), expire: vi.fn() },
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../src/config/env.js", () => ({
  env: { ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES: 15 },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../src/lib/redis.js", () => ({ redis: mockRedis }));
vi.mock("../src/lib/logger.js", () => ({ logger: mockLogger }));

import {
  ENGAGEMENT_COUNTERS,
  ENGAGEMENT_EVENT_NAMES,
  isEngagementEventName,
  sanitizeMetadata,
  recordEvent,
  track,
} from "../src/lib/engagement/events.js";

const REAL_MEMBER = {
  email: "marta@gmail.com",
  staffRole: null,
  isGuestContact: false,
  isSuspended: false,
  role: "FREELANCER",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRedis.get.mockResolvedValue(null);
  mockRedis.set.mockResolvedValue("OK");
  mockRedis.incr.mockResolvedValue(1);
  mockRedis.expire.mockResolvedValue(1);
  mockPrisma.user.findUnique.mockResolvedValue(REAL_MEMBER);
  // The erased-account guard reads directly, and this member is not erased.
  mockPrisma.user.findFirst.mockResolvedValue(null);
  mockPrisma.user.update.mockResolvedValue({});
  mockPrisma.user.updateMany.mockResolvedValue({ count: 1 });
  mockPrisma.engagementEvent.create.mockResolvedValue({});
});

describe("event names", () => {
  it("accepts every declared name", () => {
    for (const name of ENGAGEMENT_EVENT_NAMES) {
      expect(isEngagementEventName(name)).toBe(true);
    }
  });

  it("rejects a free-text name", () => {
    expect(isEngagementEventName("clicked-the-big-button")).toBe(false);
  });

  it("has no duplicate entries", () => {
    expect(new Set(ENGAGEMENT_EVENT_NAMES).size).toBe(ENGAGEMENT_EVENT_NAMES.length);
  });
});

describe("sanitizeMetadata", () => {
  it("drops personal-data keys", () => {
    const clean = sanitizeMetadata(
      {
        jobId: "job_1",
        email: "marta@gmail.com",
        phone: "+251911000000",
        fullName: "Marta",
        accessToken: "secret",
      },
      "job.posted",
    );
    expect(clean).toEqual({ jobId: "job_1" });
  });

  it("drops nested objects, which is how a whole row would arrive", () => {
    const clean = sanitizeMetadata(
      {
        jobId: "job_1",
        job: { title: "x", clientEmail: "a@b.c" },
      },
      "job.posted",
    );
    expect(clean).toEqual({ jobId: "job_1" });
  });

  it("caps long strings and keeps declared primitives", () => {
    const clean = sanitizeMetadata(
      { jobId: "x".repeat(500), category: "WEB_APP_DEVELOPMENT" },
      "job.posted",
    );
    expect((clean?.jobId as string).length).toBe(200);
    expect(clean?.category).toBe("WEB_APP_DEVELOPMENT");

    expect(sanitizeMetadata({ profileCompleteness: 42 }, "profile.updated")).toEqual({
      profileCompleteness: 42,
    });
    // An array under a key the event does not declare is dropped wholesale.
    expect(sanitizeMetadata({ roles: ["CLIENT", 3] }, "job.posted")).toBeUndefined();
  });

  it("returns undefined for an empty or absent bag", () => {
    expect(sanitizeMetadata(undefined)).toBeUndefined();
    expect(sanitizeMetadata({ email: "a@b.c" }, "job.posted")).toBeUndefined();
  });
});

describe("recordEvent", () => {
  it("writes an event for an eligible member and mirrors lastActiveAt", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "FREELANCER",
      eventName: "proposal.submitted",
      metadata: { jobId: "job_1", email: "leak@example.com" },
      occurredAt: new Date("2026-12-12T10:00:00.000Z"),
    });

    expect(ok).toBe(true);
    expect(mockPrisma.engagementEvent.create).toHaveBeenCalledTimes(1);
    const data = mockPrisma.engagementEvent.create.mock.calls[0][0].data;
    expect(data.userId).toBe("user_1");
    expect(data.role).toBe("FREELANCER");
    expect(data.eventName).toBe("proposal.submitted");
    expect(data.metadata).toEqual({ jobId: "job_1" });
    // The stamp only moves FORWARD: the update carries the comparison, so a
    // late event cannot make an active member look dormant.
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: "user_1",
        OR: [
          { lastActiveAt: null },
          { lastActiveAt: { lt: new Date("2026-12-12T10:00:00.000Z") } },
        ],
      },
      data: { lastActiveAt: new Date("2026-12-12T10:00:00.000Z") },
    });
  });

  it("does not move the activity clock for an event that happened TO the member", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "CLIENT",
      eventName: "proposal.received",
    });

    expect(ok).toBe(true);
    // The event is recorded - the journey logic needs it - but a member who
    // received a proposal has not done anything.
    expect(mockPrisma.engagementEvent.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it("skips staff accounts", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...REAL_MEMBER,
      staffRole: "COMPLIANCE_OFFICER",
    });

    const ok = await recordEvent({
      userId: "staff_1",
      role: "CLIENT",
      eventName: "auth.login",
    });

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
  });

  it("skips demo and test addresses", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...REAL_MEMBER,
      email: "probe.9@example.com",
    });

    const ok = await recordEvent({
      userId: "test_1",
      role: "CLIENT",
      eventName: "auth.login",
    });

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
  });

  it("skips an unknown user", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    const ok = await recordEvent({
      userId: "missing",
      role: "CLIENT",
      eventName: "auth.login",
    });
    expect(ok).toBe(false);
  });

  it("rejects an event name outside the union before touching the database", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "CLIENT",
      // @ts-expect-error - deliberately outside the union
      eventName: "made.up.event",
    });
    expect(ok).toBe(false);
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });

  it("honours the Redis activity throttle: a second event in the window skips the mirror", async () => {
    mockRedis.set.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);

    await recordEvent({ userId: "user_1", role: "CLIENT", eventName: "auth.login" });
    await recordEvent({ userId: "user_1", role: "CLIENT", eventName: "auth.login" });

    // Two events are recorded; only the first wins the NX lock for lastActiveAt.
    expect(mockPrisma.engagementEvent.create).toHaveBeenCalledTimes(2);
    expect(mockPrisma.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it("returns false instead of throwing when the event write fails", async () => {
    mockPrisma.engagementEvent.create.mockRejectedValue(new Error("db down"));
    const ok = await recordEvent({
      userId: "user_1",
      role: "CLIENT",
      eventName: "auth.login",
    });
    expect(ok).toBe(false);
  });

  it("track() is fire-and-forget even when everything fails", async () => {
    mockPrisma.user.findUnique.mockRejectedValue(new Error("db down"));
    expect(() =>
      track({ userId: "user_1", role: "CLIENT", eventName: "auth.login" }),
    ).not.toThrow();
    // Let the floating promise settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

// === THE ROLE OF THE EVENT ================================================
//
// A role-specific event says which side of the marketplace it happened
// under. Stored as "BOTH" it counts for both journeys, which is how a
// client's hire ends up in the freelancer funnel.

describe("the role of a role-specific event", () => {
  it("refuses an event that names no side", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      eventName: "proposal.submitted",
      // The type forbids it; the runtime has to refuse it too, because the
      // event log is also written by jobs and scripts.
    } as never);

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
  });

  it("refuses an event stored as BOTH", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "BOTH",
      eventName: "proposal.submitted",
    } as never);

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
  });

  it("refuses an event recorded against the wrong side", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "FREELANCER",
      eventName: "job.posted",
    } as never);

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
  });

  it("counts and logs a refused event instead of dropping it silently", async () => {
    await recordEvent({
      userId: "user_1",
      role: "BOTH",
      eventName: "proposal.submitted",
    } as never);

    expect(mockRedis.incr).toHaveBeenCalledWith(
      ENGAGEMENT_COUNTERS.roleRejected,
    );
    expect(mockLogger.warn).toHaveBeenCalled();
  });

  it("keeps a shared event account-level, so BOTH is allowed there", async () => {
    const ok = await recordEvent({
      userId: "user_1",
      role: "BOTH",
      eventName: "auth.login",
    });

    expect(ok).toBe(true);
    const data = mockPrisma.engagementEvent.create.mock.calls[0][0].data;
    expect(data.role).toBe("BOTH");
  });
});

// === THE TRACKABLE CHECK ==================================================
//
// A failure in the eligibility check used to disappear into the catch-all:
// the event was dropped and nothing said so, so a systematically broken
// check looked exactly like "no activity".

describe("a failed trackable check", () => {
  it("is counted and logged", async () => {
    mockPrisma.user.findUnique.mockRejectedValue(new Error("db down"));

    const ok = await recordEvent({
      userId: "user_1",
      role: "CLIENT",
      eventName: "auth.login",
    });

    expect(ok).toBe(false);
    expect(mockPrisma.engagementEvent.create).not.toHaveBeenCalled();
    expect(mockRedis.incr).toHaveBeenCalledWith(
      ENGAGEMENT_COUNTERS.trackableCheckFailed,
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user_1" }),
      "Engagement trackable check failed",
    );
  });
});
