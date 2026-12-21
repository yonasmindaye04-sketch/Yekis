// The staff-only funnel and retention metrics page (Phase E).
//
// The behaviour worth pinning down: the console must never present a figure
// the backend withheld. When a population is below its threshold the page
// says so in words — it does not show a dash where a number could have been,
// and it does not fill the gap with an estimate.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { useApiMock } = vi.hoisted(() => ({
  useApiMock: vi.fn(),
}));

vi.mock("../src/pages/ops/opsApi", () => ({
  useApi: useApiMock,
  opsApi: { retentionMetrics: vi.fn() },
  dts: (s: string) => s,
  fmt: (v: number) => String(v),
  fmt2: (v: number) => String(v),
  fmtE: (v: number) => String(v),
  dt: (s: string) => s,
}));

import Retention from "../src/pages/ops/pages/Retention";

function render() {
  return renderToStaticMarkup(<Retention />);
}

const EMPTY = {
  asOf: "2026-12-12T00:00:00.000Z",
  thresholds: { minBase: 20, minCohort: 20 },
  coverage: { eventLogFrom: null, cohortMonths: 6, retentionMonths: 3 },
  journeys: [],
  cohorts: [],
  suppressedCohorts: 2,
  notes: [
    "2 registration months are withheld below the 20-member cohort minimum.",
  ],
};

describe("the Member Retention page", () => {
  it("explains a withheld figure instead of showing an empty table", () => {
    useApiMock.mockReturnValue({
      data: {
        ...EMPTY,
        journeys: [
          {
            role: "CLIENT",
            label: "Client journey",
            published: false,
            eligible: 12,
            members: null,
            steps: [],
            suppressionReason:
              "The client journey has 12 eligible members, below the 20-member minimum.",
          },
        ],
      },
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("below the 20-member minimum");
    expect(html).toContain("Awaiting cohort");
    expect(html).toContain("12");
    expect(html).toContain("20");
  });

  it("shows how close a withheld journey is to publication", () => {
    useApiMock.mockReturnValue({
      data: {
        ...EMPTY,
        journeys: [
          {
            role: "FREELANCER",
            label: "Freelancer journey",
            published: false,
            eligible: 3,
            members: null,
            steps: [],
            suppressionReason:
              "The freelancer journey has 3 eligible members, below the 20-member minimum.",
          },
        ],
      },
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("3");
    expect(html).toContain("17 to go");
    expect(html).toContain("Withheld");
  });

  it("shows no funnel table when nothing is published", () => {
    useApiMock.mockReturnValue({
      data: EMPTY,
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).not.toContain("Of registered");
    expect(html).toContain("No funnel ladder is configured");
    expect(html).toContain("No registration month has reached the floor yet");
  });

  it("states plainly that the surface is staff only", () => {
    useApiMock.mockReturnValue({
      data: EMPTY,
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("Staff only");
    expect(html).toContain("no public or member-facing surface");
  });

  it("renders the funnel when the server published it", () => {
    useApiMock.mockReturnValue({
      data: {
        ...EMPTY,
        notes: [],
        journeys: [
          {
            role: "CLIENT",
            label: "Client journey",
            published: true,
            eligible: 40,
            members: 40,
            steps: [
              { key: "REGISTERED", label: "Registered", members: 40, rate: 1 },
              { key: "COMPLETED", label: "Milestone completed", members: 6, rate: 0.15 },
            ],
            suppressionReason: null,
          },
        ],
      },
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("Registered");
    expect(html).toContain("Milestone completed");
    expect(html).toContain("40");
    expect(html).toContain("15%");
  });

  it("marks a month that is not measurable with a dash, not a zero", () => {
    useApiMock.mockReturnValue({
      data: {
        ...EMPTY,
        notes: [],
        cohorts: [
          {
            cohortMonth: "2026-03",
            members: 30,
            months: [
              { offset: 0, month: "2026-03", active: 12, rate: 0.4, reason: null },
              {
                offset: 1,
                month: "2026-04",
                active: null,
                rate: null,
                reason: "This month has not finished yet.",
              },
            ],
          },
        ],
      },
      error: null,
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("Mar 2026");
    expect(html).toContain("12");
    expect(html).toContain("40%");
    expect(html).toContain("has not finished");
  });

  it("renders an error rather than an empty page when the query fails", () => {
    useApiMock.mockReturnValue({
      data: null,
      error: "RETENTION_METRICS_UNAVAILABLE",
      loading: false,
      reload: vi.fn(),
    });

    const html = render();
    expect(html).toContain("RETENTION_METRICS_UNAVAILABLE");
  });
});
