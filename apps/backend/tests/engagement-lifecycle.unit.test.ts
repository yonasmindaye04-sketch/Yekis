// Phase A of the engagement system, without a database:
//   * the pure stage derivation,
//   * the sunset rules,
//   * the per-(user, role) compute step (budget reset on return),
//   * the member-eligibility predicate.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    LIFECYCLE_DORMANT_AFTER_DAYS: 30,
    LIFECYCLE_LAPSED_AFTER_DAYS: 60,
    LIFECYCLE_SUNSET_AFTER_DAYS: 180,
    LIFECYCLE_MAX_MESSAGES_PER_LAPSE: 3,
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  deriveLifecycleStage,
  isActiveStage,
  shouldSunset,
  daysBetween,
  toLifecycleStage,
  type LifecycleThresholds,
} from "../src/lib/engagement/lifecycle.js";
import { computeLifecycle, type LifecycleUserRow } from "../src/lib/engagement/lifecycle.service.js";
import {
  isEligibleMember,
  lifecycleRolesFor,
  eligibleMemberWhere,
} from "../src/lib/engagement/eligibility.js";

const THRESHOLDS: LifecycleThresholds = {
  dormantAfterDays: 30,
  lapsedAfterDays: 60,
  sunsetAfterDays: 180,
};

const NOW = new Date("2026-12-12T10:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

function user(overrides: Partial<LifecycleUserRow> = {}): LifecycleUserRow {
  return {
    id: "user_1",
    role: "FREELANCER",
    createdAt: daysAgo(400),
    lastActiveAt: null,
    emailVerifiedAt: null,
    phoneVerifiedAt: null,
    profileCompleteness: 0,
    totalJobsPosted: 0,
    totalJobsCompleted: 0,
    _count: { proposals: 0, gigsOwned: 0 },
    ...overrides,
  };
}

describe("deriveLifecycleStage", () => {
  it("calls a fresh empty account SIGNED_UP", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(1),
          lastActiveAt: daysAgo(1),
          onboardingStarted: false,
          firstValue: false,
          sunsetAt: null,
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("SIGNED_UP");
  });

  it("moves to ONBOARDING as soon as a step is started", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(2),
          lastActiveAt: daysAgo(2),
          onboardingStarted: true,
          firstValue: false,
          sunsetAt: null,
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("ONBOARDING");
  });

  it("is ACTIVE when the account has produced real value", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(10),
          lastActiveAt: daysAgo(1),
          onboardingStarted: true,
          firstValue: true,
          sunsetAt: null,
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("ACTIVE");
  });

  it("becomes DORMANT at the day threshold, not before", () => {
    const signals = {
      createdAt: daysAgo(100),
      lastActiveAt: daysAgo(29),
      onboardingStarted: true,
      firstValue: true,
      sunsetAt: null,
    };
    expect(deriveLifecycleStage(signals, NOW, THRESHOLDS)).toBe("ACTIVE");
    expect(
      deriveLifecycleStage({ ...signals, lastActiveAt: daysAgo(30) }, NOW, THRESHOLDS),
    ).toBe("DORMANT");
  });

  it("becomes LAPSED at the lapsed threshold", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(200),
          lastActiveAt: daysAgo(60),
          onboardingStarted: true,
          firstValue: true,
          sunsetAt: null,
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("LAPSED");
  });

  it("reports SUNSET when the flag is set and the account is still idle", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(400),
          lastActiveAt: daysAgo(90),
          onboardingStarted: true,
          firstValue: true,
          sunsetAt: daysAgo(10),
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("SUNSET");
  });

  it("falls back to createdAt when no activity was ever tracked", () => {
    expect(
      deriveLifecycleStage(
        {
          createdAt: daysAgo(61),
          lastActiveAt: null,
          onboardingStarted: false,
          firstValue: false,
          sunsetAt: null,
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("LAPSED");
  });
});

describe("shouldSunset", () => {
  it("retires an account whose message budget is spent", () => {
    expect(
      shouldSunset({
        stage: "LAPSED",
        idleDays: 70,
        lapseMessageCount: 3,
        maxMessagesPerLapse: 3,
        sunsetAfterDays: 180,
      }),
    ).toBe(true);
  });

  it("retires an account past the hard age even with budget left", () => {
    expect(
      shouldSunset({
        stage: "LAPSED",
        idleDays: 180,
        lapseMessageCount: 0,
        maxMessagesPerLapse: 3,
        sunsetAfterDays: 180,
      }),
    ).toBe(true);
  });

  it("keeps an account with budget left and a young idle period", () => {
    expect(
      shouldSunset({
        stage: "DORMANT",
        idleDays: 40,
        lapseMessageCount: 1,
        maxMessagesPerLapse: 3,
        sunsetAfterDays: 180,
      }),
    ).toBe(false);
  });
});

describe("computeLifecycle", () => {
  it("seeds onboarding from account facts that predate the event log", () => {
    const result = computeLifecycle({
      user: user({ createdAt: daysAgo(3), emailVerifiedAt: daysAgo(3) }),
      role: "FREELANCER",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).toBe("ONBOARDING");
  });

  it("seeds first value from marketplace history", () => {
    const result = computeLifecycle({
      user: user({ createdAt: daysAgo(10), totalJobsCompleted: 4 }),
      role: "FREELANCER",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).toBe("ACTIVE");
  });

  it("keeps client and freelancer journeys independent", () => {
    // A BOTH account with client history has never freelanced. Filing the
    // freelancer journey as ACTIVE would silence the only nudge that could
    // start it.
    const bothUser = user({
      role: "BOTH",
      createdAt: daysAgo(10),
      totalJobsPosted: 2,
    });
    const client = computeLifecycle({
      user: bothUser,
      role: "CLIENT",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    const freelancer = computeLifecycle({
      user: bothUser,
      role: "FREELANCER",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(client.stage).toBe("ACTIVE");
    expect(freelancer.stage).toBe("SIGNED_UP");
    expect(client.role).toBe("CLIENT");
    expect(freelancer.role).toBe("FREELANCER");
  });

  it("counts a contract as value on both journeys", () => {
    const bothUser = user({ role: "BOTH", createdAt: daysAgo(10) });
    const events = [
      {
        userId: "user_1",
        role: "CLIENT" as const,
        eventName: "contract.created",
        occurredAt: daysAgo(5),
      },
      {
        userId: "user_1",
        role: "FREELANCER" as const,
        eventName: "contract.created",
        occurredAt: daysAgo(5),
      },
    ];
    for (const role of ["CLIENT", "FREELANCER"] as const) {
      expect(
        computeLifecycle({
          user: bothUser,
          role,
          events,
          previous: null,
          now: NOW,
          thresholds: THRESHOLDS,
          maxMessagesPerLapse: 3,
        }).stage,
      ).toBe("ACTIVE");
    }
  });

  it("retires an account that has not been seen since it was created", () => {
    // The `user()` default is created 400 days ago with no activity and no
    // events: idle age is measured from createdAt, so it is past the hard
    // limit and there is nobody to message.
    const result = computeLifecycle({
      user: user(),
      role: "FREELANCER",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).toBe("SUNSET");
    expect(result.sunsetAt).toEqual(NOW);
  });

  it("uses the mirrored lastActiveAt when the event log has aged out", () => {
    const result = computeLifecycle({
      user: user({ createdAt: daysAgo(400), lastActiveAt: daysAgo(2) }),
      role: "FREELANCER",
      events: [],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).not.toBe("SUNSET");
    expect(result.stage).toBe("SIGNED_UP");
  });

  it("resets the message budget when a lapsed account returns", () => {
    const result = computeLifecycle({
      user: user({ totalJobsCompleted: 1 }),
      role: "FREELANCER",
      events: [
        {
          userId: "user_1",
          role: "FREELANCER",
          eventName: "milestone.submitted",
          occurredAt: daysAgo(1),
        },
      ],
      previous: {
        stage: "LAPSED",
        stageChangedAt: daysAgo(20),
        lapseMessageCount: 2,
        sunsetAt: null,
      },
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).toBe("ACTIVE");
    expect(result.lapseMessageCount).toBe(0);
    expect(result.sunsetAt).toBeNull();
  });

  it("sets sunsetAt when the hard age is reached", () => {
    const result = computeLifecycle({
      user: user({
        createdAt: daysAgo(400),
        totalJobsCompleted: 1,
        lastActiveAt: daysAgo(200),
      }),
      role: "FREELANCER",
      events: [
        {
          userId: "user_1",
          role: "FREELANCER",
          eventName: "milestone.submitted",
          occurredAt: daysAgo(200),
        },
      ],
      previous: null,
      now: NOW,
      thresholds: THRESHOLDS,
      maxMessagesPerLapse: 3,
    });
    expect(result.stage).toBe("SUNSET");
    expect(result.sunsetAt).toEqual(NOW);
  });
});

describe("eligibility", () => {
  const eligible = {
    email: "marta@gmail.com",
    staffRole: null,
    isGuestContact: false,
    isSuspended: false,
  };

  it("accepts an ordinary member", () => {
    expect(isEligibleMember(eligible)).toBe(true);
  });

  it.each([
    ["staff", { staffRole: "ADMIN" }],
    ["guest contact", { isGuestContact: true }],
    ["suspended", { isSuspended: true }],
    ["seeded demo", { email: "seller@yekis.et" }],
    ["protected admin", { email: "admin@yekis.et" }],
    ["automated test", { email: "probe.1@example.com" }],
    ["erased tombstone", { email: "erased-abc@erased.invalid" }],
    ["guest placeholder", { email: "guest.1@guest.invalid" }],
  ])("rejects %s", (_label, overrides) => {
    expect(isEligibleMember({ ...eligible, ...overrides })).toBe(false);
  });

  it("gives BOTH accounts two lifecycle journeys", () => {
    expect(lifecycleRolesFor("BOTH")).toEqual(["CLIENT", "FREELANCER"]);
    expect(lifecycleRolesFor("CLIENT")).toEqual(["CLIENT"]);
    expect(lifecycleRolesFor("FREELANCER")).toEqual(["FREELANCER"]);
  });

  it("builds a filter that excludes every non-member family", () => {
    const where = eligibleMemberWhere();
    expect(where.staffRole).toBeNull();
    expect(where.isGuestContact).toBe(false);
    expect(where.isSuspended).toBe(false);
    expect(where.AND).toBeInstanceOf(Array);
  });
});

describe("small helpers", () => {
  it("computes whole days", () => {
    expect(daysBetween(daysAgo(5), NOW)).toBe(5);
  });

  it("treats unknown stage strings as SIGNED_UP", () => {
    expect(toLifecycleStage("WHATEVER")).toBe("SIGNED_UP");
    expect(toLifecycleStage("LAPSED")).toBe("LAPSED");
  });

  it("knows which stages are present", () => {
    expect(isActiveStage("ACTIVE")).toBe(true);
    expect(isActiveStage("DORMANT")).toBe(false);
    expect(isActiveStage("SUNSET")).toBe(false);
  });
});
