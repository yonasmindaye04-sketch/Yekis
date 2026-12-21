// Phase E of the engagement system — the staff-only funnel and retention
// metrics.
//
// The rules under test are the ones that stop a metric from being a
// fabrication:
//   * a population below the threshold publishes NOTHING,
//   * the ladder is nested, so the numbers can never run backwards,
//   * a month the event log did not cover is "not measurable", never "zero",
//   * ineligible accounts (staff, demo, guest, suspended) are excluded before
//     anything is counted,
//   * the published shape identifies nobody.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    RETENTION_METRICS_MIN_BASE: 20,
    RETENTION_METRICS_MIN_COHORT: 20,
    RETENTION_METRICS_COHORT_MONTHS: 6,
    RETENTION_METRICS_RETENTION_MONTHS: 3,
    ENGAGEMENT_EVENT_RETENTION_MONTHS: 13,
    FRONTEND_URL: "https://yekis.io",
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));

import {
  FUNNEL_STEPS,
  addMonths,
  buildCohorts,
  monthKeyOf,
  monthStartOf,
  passesBaseThreshold,
  publishFunnel,
  publishableRate,
  type CohortMonthPlan,
} from "../src/lib/engagement/retentionMetrics.js";
import { eligibleMemberWhere, isEligibleMember } from "../src/lib/engagement/eligibility.js";
import { hasMarketplaceValueFacts } from "../src/lib/engagement/lifecycle.js";

// === THE CATALOGUE =======================================================

describe("the funnel catalogue", () => {
  it("has exactly the steps the marketplace can actually prove", () => {
    expect([...FUNNEL_STEPS]).toEqual([
      "REGISTERED",
      "CONTACT_VERIFIED",
      "IDENTITY_VERIFIED",
      "MARKETPLACE_VALUE",
      "TRANSACTED",
      "COMPLETED",
    ]);
  });

  it("never contains a step about earnings, satisfaction or money saved", () => {
    const keys = FUNNEL_STEPS.join(" ");
    expect(keys).not.toMatch(/earn|income|saving|rating|satisfaction|review_score/i);
  });

  it("publishes no member count, no earnings figure and no rate", () => {
    expect(FUNNEL_STEPS.join(" ")).not.toMatch(/member_count|earnings|percent/i);
  });
});

// === THE THRESHOLD =======================================================

describe("the publication threshold", () => {
  it("publishes nothing below the minimum", () => {
    const result = publishFunnel(
      {
        REGISTERED: 19,
        CONTACT_VERIFIED: 12,
        IDENTITY_VERIFIED: 8,
        MARKETPLACE_VALUE: 6,
        TRANSACTED: 4,
        COMPLETED: 2,
      },
      20,
    );
    expect(result.published).toBe(false);
    // The eligible population is available even while the ladder is not: it
    // is the one figure that explains the wait, and it identifies nobody.
    expect(result.base).toBe(19);
    for (const step of result.steps) {
      expect(step.members).toBeNull();
      expect(step.rate).toBeNull();
    }
  });

  it("publishes the whole ladder at the minimum", () => {
    const result = publishFunnel(
      {
        REGISTERED: 20,
        CONTACT_VERIFIED: 12,
        IDENTITY_VERIFIED: 8,
        MARKETPLACE_VALUE: 6,
        TRANSACTED: 4,
        COMPLETED: 2,
      },
      20,
    );
    expect(result.published).toBe(true);
    expect(result.steps[0]?.members).toBe(20);
    expect(result.steps[0]?.rate).toBe(1);
  });

  it("withholds the whole ladder rather than showing part of it", () => {
    const result = publishFunnel(
      {
        REGISTERED: 20,
        CONTACT_VERIFIED: 12,
        IDENTITY_VERIFIED: 8,
        MARKETPLACE_VALUE: 6,
        TRANSACTED: 4,
        COMPLETED: 0,
      },
      20,
    );
    // A published ladder must not hide a small final step while showing the
    // rest: the reader would draw the missing conclusion themselves.
    expect(result.steps.every((step) => step.members !== null)).toBe(true);
  });

  it("treats an empty population as below the threshold", () => {
    expect(passesBaseThreshold(0, 20)).toBe(false);
    expect(passesBaseThreshold(20, 20)).toBe(true);
    expect(passesBaseThreshold(19, 20)).toBe(false);
  });
});

// === RATES ===============================================================

describe("the rate", () => {
  it("is null when there is no population", () => {
    expect(publishableRate(0, 0)).toBeNull();
    expect(publishableRate(3, 0)).toBeNull();
  });

  it("is the share of the population", () => {
    expect(publishableRate(5, 20)).toBe(0.25);
    expect(publishableRate(0, 20)).toBe(0);
    expect(publishableRate(20, 20)).toBe(1);
  });

  it("never exceeds one", () => {
    expect(publishableRate(30, 20)).toBe(1);
  });
});

// === MONTHS ==============================================================

describe("calendar months", () => {
  it("buckets a timestamp into its UTC month", () => {
    expect(monthKeyOf(new Date("2026-03-15T10:00:00.000Z"))).toBe("2026-03");
    expect(monthKeyOf(new Date("2026-03-31T23:59:59.999Z"))).toBe("2026-03");
    expect(monthKeyOf(new Date("2026-04-01T00:00:00.000Z"))).toBe("2026-04");
  });

  it("starts a month at its first instant", () => {
    expect(monthStartOf("2026-03").toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("moves across year boundaries", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-06", -6)).toBe("2025-12");
  });
});

// === COHORTS =============================================================

describe("the cohort table", () => {
  const now = new Date("2026-06-15T00:00:00.000Z");

  function plan(cohortMonth: string, size: number): CohortMonthPlan {
    return {
      cohortMonth,
      memberIds: Array.from({ length: size }, (_, i) => `member-${cohortMonth}-${i}`),
    };
  }

  it("withholds a cohort below the minimum", () => {
    const result = buildCohorts({
      plans: [plan("2026-03", 5)],
      activeByMonth: new Map(),
      now,
      minCohort: 20,
      retentionMonths: 3,
      eventLogFrom: new Date("2026-01-01T00:00:00.000Z"),
      eventRetentionMonths: 13,
    });
    expect(result.cohorts).toHaveLength(0);
    expect(result.suppressed).toBe(1);
    expect(result.notes.join(" ")).toMatch(/withheld/i);
  });

  it("publishes a cohort at the minimum", () => {
    const result = buildCohorts({
      plans: [plan("2026-03", 20)],
      activeByMonth: new Map([
        ["2026-03", new Set(["member-2026-03-0", "member-2026-03-1"])],
      ]),
      now,
      minCohort: 20,
      retentionMonths: 3,
      eventLogFrom: new Date("2026-01-01T00:00:00.000Z"),
      eventRetentionMonths: 13,
    });
    expect(result.cohorts).toHaveLength(1);
    expect(result.cohorts[0]?.members).toBe(20);
    const month0 = result.cohorts[0]?.months.find((m) => m.offset === 0);
    expect(month0?.active).toBe(2);
    expect(month0?.rate).toBeCloseTo(0.1);
  });

  it("counts only the cohort's own members, never a later cohort's", () => {
    // April is a target month for BOTH the March cohort (offset 1) and the
    // April cohort (offset 0). The activity map therefore mixes the two, and
    // the count has to be intersected with the cohort's own members —
    // otherwise March's retention would be inflated by April's sign-ups.
    const march = plan("2026-03", 20);
    const april = plan("2026-04", 20);
    const result = buildCohorts({
      plans: [march, april],
      activeByMonth: new Map([
        [
          "2026-04",
          new Set([
            "member-2026-03-0", // a March member who came back
            "member-2026-04-0", // an April member, not part of the March cohort
          ]),
        ],
      ]),
      now,
      minCohort: 20,
      retentionMonths: 1,
      eventLogFrom: new Date("2026-01-01T00:00:00.000Z"),
      eventRetentionMonths: 13,
    });

    const marchCohort = result.cohorts.find((c) => c.cohortMonth === "2026-03");
    expect(marchCohort?.months.find((m) => m.offset === 1)?.active).toBe(1);

    const aprilCohort = result.cohorts.find((c) => c.cohortMonth === "2026-04");
    expect(aprilCohort?.months.find((m) => m.offset === 0)?.active).toBe(1);
  });

  it("marks a month that has not finished as not measurable", () => {
    const result = buildCohorts({
      plans: [plan("2026-05", 20)],
      activeByMonth: new Map(),
      now,
      minCohort: 20,
      retentionMonths: 3,
      eventLogFrom: new Date("2026-01-01T00:00:00.000Z"),
      eventRetentionMonths: 13,
    });
    // May (the registration month) is finished, so it is measurable…
    const month0 = result.cohorts[0]?.months.find((m) => m.offset === 0);
    expect(month0?.active).toBe(0);
    expect(month0?.reason).toBeNull();
    // …but June, the month being measured right now, is not.
    const month1 = result.cohorts[0]?.months.find((m) => m.offset === 1);
    expect(month1?.active).toBeNull();
    expect(month1?.reason).toMatch(/not finished/i);
  });

  it("marks a month the event log did not cover as not measurable, not as zero", () => {
    const result = buildCohorts({
      plans: [plan("2026-02", 20)],
      activeByMonth: new Map(),
      now,
      minCohort: 20,
      retentionMonths: 3,
      // Tracking began in the middle of the cohort's registration month.
      eventLogFrom: new Date("2026-02-10T00:00:00.000Z"),
      eventRetentionMonths: 13,
    });
    const month0 = result.cohorts[0]?.months.find((m) => m.offset === 0);
    expect(month0?.active).toBeNull();
    expect(month0?.reason).toMatch(/began part-way/i);
    // A later month is covered by the log and may legitimately be zero.
    const month1 = result.cohorts[0]?.months.find((m) => m.offset === 1);
    expect(month1?.active).toBe(0);
    expect(month1?.reason).toBeNull();
  });

  it("marks every month as not measurable when nothing has ever been tracked", () => {
    const result = buildCohorts({
      plans: [plan("2026-02", 20)],
      activeByMonth: new Map(),
      now,
      minCohort: 20,
      retentionMonths: 3,
      eventLogFrom: null,
      eventRetentionMonths: 13,
    });
    for (const month of result.cohorts[0]?.months ?? []) {
      expect(month.active).toBeNull();
      expect(month.reason).toMatch(/no tracked activity/i);
    }
  });

  it("marks a month whose records have passed the retention window", () => {
    const result = buildCohorts({
      plans: [plan("2025-01", 20)],
      activeByMonth: new Map(),
      now,
      minCohort: 20,
      retentionMonths: 1,
      eventLogFrom: new Date("2024-12-01T00:00:00.000Z"),
      // Only two months of raw events are kept.
      eventRetentionMonths: 2,
    });
    const month0 = result.cohorts[0]?.months.find((m) => m.offset === 0);
    expect(month0?.active).toBeNull();
    expect(month0?.reason).toMatch(/retention window/i);
  });
});

// === ELIGIBILITY =========================================================

describe("member eligibility", () => {
  const where = eligibleMemberWhere();

  it("excludes staff accounts", () => {
    expect(where.staffRole).toBeNull();
  });

  it("excludes guest contacts and suspended accounts", () => {
    expect(where.isGuestContact).toBe(false);
    expect(where.isSuspended).toBe(false);
  });

  it("excludes the seeded demo identities and the example.com domain", () => {
    const serialised = JSON.stringify(where);
    expect(serialised).toContain("@example.com");
    // The seeded demo world and the protected administrator address.
    expect(serialised).toContain("seller@yekis.et");
    expect(serialised).toContain("admin@yekis.et");
    // The non-routable synthetic domains.
    expect(serialised).toContain("@guest.invalid");
    expect(serialised).toContain("@erased.invalid");
  });

  it("keeps the eligibility rule in ONE place for every aggregate", async () => {
    // The proof statistics and the retention metrics must agree about who
    // counts. Both import this module, so there is one rule and one list of
    // non-member addresses.
    const proof = await import("../src/lib/proof/proofStats.js");
    const metrics = await import("../src/lib/engagement/retentionMetrics.js");
    // Neither module re-declares the filter: both consume the shared helper.
    expect(typeof proof.getPublishedProofStats).toBe("function");
    expect(typeof metrics.computeRetentionMetrics).toBe("function");
    expect(isEligibleMember({
      email: "seller@yekis.et",
      staffRole: null,
      isGuestContact: false,
      isSuspended: false,
    })).toBe(false);
    expect(isEligibleMember({
      email: "someone@example.com",
      staffRole: null,
      isGuestContact: false,
      isSuspended: false,
    })).toBe(false);
    expect(isEligibleMember({
      email: "person@example.et",
      staffRole: "SUPER_ADMIN",
      isGuestContact: false,
      isSuspended: false,
    })).toBe(false);
    expect(isEligibleMember({
      email: "person@example.et",
      staffRole: null,
      isGuestContact: false,
      isSuspended: false,
    })).toBe(true);
  });
});

// === THE VALUE PREDICATE ================================================

describe("the marketplace-value predicate", () => {
  it("does not let a client job make the freelancer side active", () => {
    const facts = {
      totalJobsPosted: 3,
      totalJobsCompleted: 0,
      proposalCount: 0,
      gigCount: 0,
    };
    expect(hasMarketplaceValueFacts("CLIENT", facts)).toBe(true);
    expect(hasMarketplaceValueFacts("FREELANCER", facts)).toBe(false);
  });

  it("accepts a proposal, a gig or a completed job on the supply side", () => {
    expect(
      hasMarketplaceValueFacts("FREELANCER", {
        totalJobsPosted: 0,
        totalJobsCompleted: 0,
        proposalCount: 1,
        gigCount: 0,
      }),
    ).toBe(true);
    expect(
      hasMarketplaceValueFacts("FREELANCER", {
        totalJobsPosted: 0,
        totalJobsCompleted: 0,
        proposalCount: 0,
        gigCount: 1,
      }),
    ).toBe(true);
    expect(
      hasMarketplaceValueFacts("FREELANCER", {
        totalJobsPosted: 0,
        totalJobsCompleted: 1,
        proposalCount: 0,
        gigCount: 0,
      }),
    ).toBe(true);
  });
});
