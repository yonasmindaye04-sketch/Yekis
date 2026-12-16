// Step 4, without a database: lapse episodes, recency at dispatch time, the
// KYC nudge rules, and the bounded FAILED retry policy.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    LIFECYCLE_DORMANT_AFTER_DAYS: 30,
    LIFECYCLE_DORMANT_FOLLOWUP_AFTER_DAYS: 45,
    LIFECYCLE_LAPSED_AFTER_DAYS: 60,
    LIFECYCLE_SUNSET_AFTER_DAYS: 180,
    LIFECYCLE_MAX_MESSAGES_PER_LAPSE: 3,
    LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES: 24,
    LIFECYCLE_QUIET_START_HOUR: 21,
    LIFECYCLE_QUIET_END_HOUR: 7,
    LIFECYCLE_TIMEZONE: "Africa/Addis_Ababa",
    LIFECYCLE_MESSAGING_ENABLED: false,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
    FRONTEND_URL: "https://yekis.io",
    JWT_ACCESS_SECRET: "unit-test-secret-for-hmac-signing",
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));

import { computeLifecycle } from "../src/lib/engagement/lifecycle.service.js";
import { deriveLifecycleStage } from "../src/lib/engagement/lifecycle.js";
import {
  candidatesForRow,
  failedRetryAllowed,
  lastSeenForRow,
  pendingOnboardingStep,
} from "../src/lib/engagement/lifecycle.messaging.js";

const NOW = new Date("2026-12-15T12:00:00.000Z");
const THRESHOLDS = { dormantAfterDays: 30, lapsedAfterDays: 60, sunsetAfterDays: 180 };

function activeUser() {
  return {
    id: "user_1",
    role: "CLIENT" as const,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastActiveAt: NOW, // the member did something TODAY
    emailVerifiedAt: new Date("2026-01-02T00:00:00.000Z"),
    phoneVerifiedAt: null,
    profileCompleteness: 100,
    totalJobsPosted: 1,
    totalJobsCompleted: 0,
    _count: { proposals: 0, gigsOwned: 0 },
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "lc_1",
    userId: "user_1",
    role: "CLIENT" as const,
    stage: "DORMANT" as const,
    stageChangedAt: new Date("2026-09-01T00:00:00.000Z"),
    lastActiveAt: new Date("2026-11-01T00:00:00.000Z"),
    lapseMessageCount: 0,
    lapseEpisode: 0,
    lastEvaluatedAt: null,
    sunsetAt: null,
    user: {
      id: "user_1",
      role: "CLIENT" as const,
      email: "member@example.et",
      displayName: null,
      firstName: null,
      languagePreference: "en",
      timezone: "Africa/Addis_Ababa",
      telegramChatId: null,
      emailBroadcastOptOutAt: null,
      profileCompleteness: 50,
      cachedKycStatus: "PENDING",
      cachedKycTier: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      lastActiveAt: new Date("2026-11-01T00:00:00.000Z"),
    },
    ...overrides,
  };
}

const CANDIDATE_OPTIONS = {
  now: NOW,
  idleDays: 40,
  followupAfterDays: 45,
  dormantAfterDays: 30,
  lapsedAfterDays: 60,
  startedSteps: new Set<string>(),
};

describe("the lapse episode", () => {
  it("opens a new episode when a lapsed member returns", () => {
    const computed = computeLifecycle({
      user: activeUser(),
      role: "CLIENT",
      events: [],
      previous: {
        stage: "DORMANT",
        stageChangedAt: new Date("2026-10-01T00:00:00.000Z"),
        lapseMessageCount: 2,
        lapseEpisode: 0,
        sunsetAt: null,
      },
      now: NOW,
      thresholds: THRESHOLDS,
    });
    expect(computed.stage).toBe("ACTIVE");
    expect(computed.lapseEpisode).toBe(1);
    expect(computed.lapseMessageCount).toBe(0);
  });

  it("does not increment the episode when nobody returned", () => {
    const computed = computeLifecycle({
      user: activeUser(),
      role: "CLIENT",
      events: [],
      previous: {
        stage: "ACTIVE",
        stageChangedAt: new Date("2026-10-01T00:00:00.000Z"),
        lapseMessageCount: 0,
        lapseEpisode: 4,
        sunsetAt: null,
      },
      now: NOW,
      thresholds: THRESHOLDS,
    });
    expect(computed.lapseEpisode).toBe(4);
  });

  it("lets a SUNSET member who returns leave SUNSET and start the next episode", () => {
    // 4.9 [CHECK]: deriveLifecycleStage must not pin a returning member to
    // SUNSET just because previous.sunsetAt is set. It does not: the sunset
    // only bites once the member is idle beyond the dormant threshold again.
    expect(
      deriveLifecycleStage(
        {
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          lastActiveAt: NOW,
          onboardingStarted: true,
          firstValue: true,
          sunsetAt: new Date("2026-10-01T00:00:00.000Z"),
        },
        NOW,
        THRESHOLDS,
      ),
    ).toBe("ACTIVE");

    const computed = computeLifecycle({
      user: activeUser(),
      role: "CLIENT",
      events: [],
      previous: {
        stage: "SUNSET",
        stageChangedAt: new Date("2026-10-01T00:00:00.000Z"),
        lapseMessageCount: 3,
        lapseEpisode: 2,
        sunsetAt: new Date("2026-10-01T00:00:00.000Z"),
      },
      now: NOW,
      thresholds: THRESHOLDS,
    });
    expect(computed.stage).toBe("ACTIVE");
    expect(computed.sunsetAt).toBeNull();
    expect(computed.lapseEpisode).toBe(3);
    expect(computed.lapseMessageCount).toBe(0);
  });
});

describe("the win-back dedupe keys", () => {
  it("carries the episode only from the second lapse, so nobody is re-messaged", () => {
    const first = candidatesForRow(row({ lapseEpisode: 0 }), CANDIDATE_OPTIONS);
    const second = candidatesForRow(row({ lapseEpisode: 2 }), CANDIDATE_OPTIONS);
    // Episode 0 is the ORIGINAL key: the member who already received the
    // first dormant note is not sent it again after this ships.
    expect(first[0]!.dedupeKey).toBe("lifecycle:v1:user_1:CLIENT:dormant");
    expect(second[0]!.dedupeKey).toBe("lifecycle:v1:user_1:CLIENT:dormant:e2");
    expect(first[0]!.dedupeKey).not.toBe(second[0]!.dedupeKey);
  });

  it("keeps onboarding keys lifetime-unique: one nudge per step, ever", () => {
    const candidates = candidatesForRow(
      row({ stage: "ONBOARDING", lapseEpisode: 3, idleDays: 40 }),
      { ...CANDIDATE_OPTIONS, startedSteps: new Set(["profile"]) },
    );
    expect(candidates[0]!.dedupeKey).toBe("lifecycle:v1:user_1:onboarding:profile");
  });
});

describe("recency at dispatch time", () => {
  it("offers no dormant candidate to a member who was active today", () => {
    expect(candidatesForRow(row(), { ...CANDIDATE_OPTIONS, idleDays: 0 })).toEqual([]);
  });

  it("offers no lapsed candidate before the lapsed threshold", () => {
    expect(
      candidatesForRow(row({ stage: "LAPSED" }), { ...CANDIDATE_OPTIONS, idleDays: 30 }),
    ).toEqual([]);
  });

  it("offers no onboarding nudge to a member active in the last 24 hours", () => {
    expect(
      candidatesForRow(row({ stage: "ONBOARDING" }), {
        ...CANDIDATE_OPTIONS,
        idleDays: 0.5,
        startedSteps: new Set(["profile"]),
      }),
    ).toEqual([]);
  });

  it("reads recency from the fresher of the two mirrors", () => {
    const fresh = new Date("2026-12-15T08:00:00.000Z");
    const viewed = row({ user: { ...row().user, lastActiveAt: fresh } });
    expect(lastSeenForRow(viewed as never).toISOString()).toBe(fresh.toISOString());
  });
});

describe("the KYC nudge", () => {
  it("does not tell a member who is waiting on review to finish verification", () => {
    const pending = row({ user: { ...row().user, cachedKycStatus: "UNDER_REVIEW" } });
    expect(pendingOnboardingStep(pending as never, new Set(["kyc"]))).toBeNull();
  });

  it("gives a rejected member the rejected copy, not the unfinished copy", () => {
    const rejected = row({
      stage: "ONBOARDING",
      user: { ...row().user, cachedKycStatus: "REJECTED" },
    });
    const candidates = candidatesForRow(rejected, {
      ...CANDIDATE_OPTIONS,
      startedSteps: new Set(["kyc"]),
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.template.key).toBe("onboarding.kyc.rejected");
    expect(candidates[0]!.template.category).toBe("SERVICE");
  });

  it("keeps the ordinary nudge for a genuinely unfinished verification", () => {
    const pending = row({ stage: "ONBOARDING" });
    const candidates = candidatesForRow(pending, {
      ...CANDIDATE_OPTIONS,
      startedSteps: new Set(["kyc"]),
    });
    expect(candidates[0]!.template.key).toBe("onboarding.client");
  });
});

describe("the bounded FAILED retry policy", () => {
  const now = NOW;
  const old = new Date("2026-12-13T12:00:00.000Z");

  it("retries an old failed attempt below the limit", () => {
    expect(failedRetryAllowed({ status: "FAILED", attemptCount: 0, updatedAt: old }, now)).toBe(
      true,
    );
    expect(failedRetryAllowed({ status: "FAILED", attemptCount: 2, updatedAt: old }, now)).toBe(
      true,
    );
  });

  it("does not retry past the attempt limit", () => {
    expect(failedRetryAllowed({ status: "FAILED", attemptCount: 3, updatedAt: old }, now)).toBe(
      false,
    );
  });

  it("does not retry a failure that just happened", () => {
    expect(failedRetryAllowed({ status: "FAILED", attemptCount: 0, updatedAt: now }, now)).toBe(
      false,
    );
  });

  it("never retries a sent or in-flight row", () => {
    expect(failedRetryAllowed({ status: "SENT", attemptCount: 0, updatedAt: old }, now)).toBe(
      false,
    );
    expect(failedRetryAllowed({ status: "SENDING", attemptCount: 0, updatedAt: old }, now)).toBe(
      false,
    );
  });
});
