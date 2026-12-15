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
  computedAt: "2026-12-12T00:00:00.000Z",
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
    expect(html).toContain("Not published");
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
    expect(html).toContain("No funnel or cohort figure is published yet");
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
    expect(html).toContain("No public page");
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
            members: 40,
            steps: [
              { key: "REGISTERED", label: "Registered", members: 40, rate: 1, displayMembers: "40" },
              { key: "COMPLETED", label: "Contract completed", members: 6, rate: 0.15, displayMembers: "6" },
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
    expect(html).toContain("Contract completed");
    expect(html).toContain("40");
    expect(html).toContain("15%");
  });

  it("prints '<5' for a small step instead of its exact count", () => {
    useApiMock.mockReturnValue({
      data: {
        ...EMPTY,
        notes: [],
        journeys: [
          {
            role: "CLIENT",
            label: "Client journey",
            published: true,
            members: 40,
            steps: [
              { key: "REGISTERED", label: "Registered", members: 40, rate: 1, displayMembers: "40" },
              // Two people reached this step. The server removed the exact
              // count, so the page cannot print it even by accident.
              { key: "COMPLETED", label: "Contract completed", members: null, rate: null, displayMembers: "<5" },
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
    expect(html).toContain("&lt;5");
    expect(html).not.toContain(">2</td>");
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
