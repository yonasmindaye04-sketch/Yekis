// The staff-only funnel and retention metrics page (Phase E), extended in
// Step 6.2 with the lifecycle messaging ops panel.
//
// The behaviour worth pinning down: the console must never present a figure
// the backend withheld. When a population is below its threshold the page
// says so in words - it does not show a dash where a number could have been,
// and it does not fill the gap with an estimate. The lifecycle panel is
// aggregate-only, renders null rates as a dash (never 0%), keeps its own
// error state, and distinguishes "never ran" from "telemetry unavailable".
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { useApiMock, retentionMetrics, lifecycleMetrics } = vi.hoisted(() => ({
  useApiMock: vi.fn(),
  retentionMetrics: vi.fn(),
  lifecycleMetrics: vi.fn(),
}));

vi.mock("../src/pages/ops/opsApi", () => ({
  useApi: useApiMock,
  opsApi: { retentionMetrics, lifecycleMetrics },
  dts: (s: string) => s,
  fmt: (v: number) => String(v),
  fmt2: (v: number) => String(v),
  fmtE: (v: number) => String(v),
  dt: (s: string) => s,
}));

import Retention from "../src/pages/ops/pages/Retention";

interface ApiStateLike {
  data: unknown;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

function mockApis(retention: ApiStateLike, lifecycle: ApiStateLike): void {
  useApiMock.mockImplementation((fetcher: unknown) => {
    if (fetcher === retentionMetrics) return retention;
    if (fetcher === lifecycleMetrics) return lifecycle;
    throw new Error("unexpected useApi fetcher");
  });
}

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

function retentionState(data: unknown, error: string | null = null): ApiStateLike {
  return { data, error, loading: false, reload: vi.fn() };
}

const LIFECYCLE_EMPTY = {
  generatedAt: "2026-12-15T10:00:00.000Z",
  sends: {
    total: 0,
    byStatus: { SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0 },
    byTemplate: {},
    byChannel: { IN_APP: 0, TELEGRAM: 0, EMAIL: 0, SMS: 0 },
    sent: 0,
    failed: 0,
    failureRate: null,
  },
  staleSending: {
    count: 0,
    thresholdMinutes: 30,
    cutoff: "2026-12-15T09:30:00.000Z",
  },
  optOut: {
    eligibleMembers: 0,
    lifecycleMuted: { count: 0, rate: null },
    emailBroadcastOptOut: { count: 0, rate: null },
  },
  runs: { readOk: true, scan: null, dispatch: null },
};

function lifecycleState(
  data: unknown = LIFECYCLE_EMPTY,
  error: string | null = null,
): ApiStateLike {
  return { data, error, loading: false, reload: vi.fn() };
}

describe("the Member Retention page", () => {
  it("explains a withheld figure instead of showing an empty table", () => {
    mockApis(
      retentionState({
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
      }),
      lifecycleState(),
    );

    const html = render();
    expect(html).toContain("below the 20-member minimum");
    expect(html).toContain("Not published");
  });

  it("shows no funnel table when nothing is published", () => {
    mockApis(retentionState(EMPTY), lifecycleState());

    const html = render();
    expect(html).not.toContain("Of registered");
    expect(html).toContain("No funnel or cohort figure is published yet");
  });

  it("states plainly that the surface is staff only", () => {
    mockApis(retentionState(EMPTY), lifecycleState());

    const html = render();
    expect(html).toContain("Staff only");
    expect(html).toContain("No public page");
  });

  it("renders the funnel when the server published it", () => {
    mockApis(
      retentionState({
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
      }),
      lifecycleState(),
    );

    const html = render();
    expect(html).toContain("Registered");
    expect(html).toContain("Contract completed");
    expect(html).toContain("40");
    expect(html).toContain("15%");
  });

  it("prints '<5' for a small step instead of its exact count", () => {
    mockApis(
      retentionState({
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
      }),
      lifecycleState(),
    );

    const html = render();
    expect(html).toContain("&lt;5");
    expect(html).not.toContain(">2</td>");
  });

  it("marks a month that is not measurable with a dash, not a zero", () => {
    mockApis(
      retentionState({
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
      }),
      lifecycleState(),
    );

    const html = render();
    expect(html).toContain("Mar 2026");
    expect(html).toContain("12");
    expect(html).toContain("40%");
    expect(html).toContain("has not finished");
  });

  it("renders an error rather than an empty page when the query fails", () => {
    mockApis(
      retentionState(null, "RETENTION_METRICS_UNAVAILABLE"),
      lifecycleState(),
    );

    const html = render();
    expect(html).toContain("RETENTION_METRICS_UNAVAILABLE");
  });
});

describe("the Lifecycle messaging ops panel", () => {
  it("renders sends by status/channel/template, rates, opt-outs, stale sends and runs", () => {
    mockApis(
      retentionState(EMPTY),
      lifecycleState({
        generatedAt: "2026-12-15T10:05:00.000Z",
        sends: {
          total: 42,
          byStatus: { SENDING: 2, SENT: 30, FAILED: 4, SKIPPED: 6 },
          byTemplate: { "onboarding.client": 20, "dormant.freelancer": 22 },
          byChannel: { IN_APP: 12, TELEGRAM: 8, EMAIL: 18, SMS: 4 },
          sent: 30,
          failed: 4,
          failureRate: 4 / 34,
        },
        staleSending: {
          count: 3,
          thresholdMinutes: 30,
          cutoff: "2026-12-15T09:35:00.000Z",
        },
        optOut: {
          eligibleMembers: 200,
          lifecycleMuted: { count: 10, rate: 0.05 },
          emailBroadcastOptOut: { count: 4, rate: 0.02 },
        },
        runs: {
          readOk: true,
          scan: {
            jobName: "lifecycle-scan",
            startedAt: "2026-12-15T09:00:00.000Z",
            finishedAt: "2026-12-15T09:00:07.000Z",
            ok: true,
            summary: {
              job: "lifecycle-scan",
              scanned: 120,
              updated: 14,
              byStage: { dormant: 9, onboarding: 5 },
              errors: 0,
              truncated: false,
            },
          },
          dispatch: {
            jobName: "lifecycle-dispatch",
            startedAt: "2026-12-15T09:10:00.000Z",
            finishedAt: "2026-12-15T09:10:03.000Z",
            ok: true,
            summary: {
              job: "lifecycle-dispatch",
              enabled: true,
              dryRun: false,
              paused: false,
              controlReadFailed: false,
              journeysScanned: 120,
              candidates: 26,
              sent: 21,
              wouldSend: 0,
              failed: 2,
              deferred: 1,
              skipped: 2,
              notAllowlisted: 0,
              templateDisabled: 0,
              staleReaped: 3,
              errors: 0,
              skippedByReason: { DUPLICATE: 1, QUIET_HOURS: 1 },
            },
          },
        },
      }),
    );

    const html = render();
    expect(html).toContain("Lifecycle messaging");
    expect(html).toContain("Aggregate only");
    // Sends by status.
    expect(html).toContain("Sending (in flight)");
    expect(html).toContain("Skipped (incl. dry runs)");
    expect(html).toMatch(/Sent<\/td><td class="sh-mono">30<\/td>/);
    expect(html).toMatch(/Failed<\/td><td class="sh-mono">4<\/td>/);
    // Sends by channel and template.
    expect(html).toMatch(/Telegram<\/td><td class="sh-mono">8<\/td>/);
    expect(html).toContain("onboarding.client");
    expect(html).toContain("dormant.freelancer");
    // Failure rate over SENT + FAILED only: 4/34 = 12% (whole number above 10).
    expect(html).toContain("12%");
    // Separate opt-out counts and rates.
    expect(html).toContain("5.0%");
    expect(html).toContain("2.0%");
    // Stale rows + threshold.
    expect(html).toContain("30 min");
    expect(html).toMatch(/Stale rows<\/span><\/div><div class="kv-v"[^>]*>3<\/div>/);
    // Scan and dispatch summaries.
    expect(html).toContain("Succeeded");
    expect(html).toContain("Scanned 120");
    expect(html).toContain("dormant 9");
    expect(html).toContain("candidates 26");
    expect(html).toContain("sent 21");
    expect(html).toContain("stale reaped 3");
    expect(html).toContain("DUPLICATE 1");
    expect(html).toContain("QUIET_HOURS 1");
  });

  it("renders null rates as a dash, never as 0%", () => {
    mockApis(retentionState(EMPTY), lifecycleState());

    const html = render();
    expect(html).toContain("no terminal sends");
    expect(html).toContain("not a zero rate");
    expect(html).not.toContain("0%");
    expect(html).toContain("Sending (in flight)");
  });

  it("distinguishes a never-run job from unavailable telemetry", () => {
    mockApis(retentionState(EMPTY), lifecycleState());
    const neverRun = render();
    expect(neverRun).toContain("Never recorded");
    expect(neverRun).not.toContain("Run telemetry unavailable");

    mockApis(
      retentionState(EMPTY),
      lifecycleState({
        ...LIFECYCLE_EMPTY,
        runs: { readOk: false, scan: null, dispatch: null },
      }),
    );
    const unavailable = render();
    expect(unavailable).toContain("Run telemetry unavailable");
    expect(unavailable).toContain("not the same as never having run");
    expect(unavailable).not.toContain("Never recorded");
  });

  it("shows a failed run without inventing a summary", () => {
    mockApis(
      retentionState(EMPTY),
      lifecycleState({
        ...LIFECYCLE_EMPTY,
        runs: {
          readOk: true,
          scan: {
            jobName: "lifecycle-scan",
            startedAt: "2026-12-15T09:00:00.000Z",
            finishedAt: "2026-12-15T09:00:01.000Z",
            ok: false,
            summary: null,
          },
          dispatch: null,
        },
      }),
    );

    const html = render();
    expect(html).toContain("Failed");
    expect(html).toContain("failed before producing a summary");
    expect(html).not.toContain("Scanned 0");
  });

  it("keeps its own error state so retention figures still render", () => {
    mockApis(
      retentionState({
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
            ],
            suppressionReason: null,
          },
        ],
      }),
      lifecycleState(null, "LIFECYCLE_METRICS_UNAVAILABLE"),
    );

    const html = render();
    expect(html).toContain("Client journey");
    expect(html).toContain("LIFECYCLE_METRICS_UNAVAILABLE");
  });

  it("renders lifecycle figures while retention itself failed", () => {
    mockApis(
      retentionState(null, "RETENTION_METRICS_UNAVAILABLE"),
      lifecycleState({
        ...LIFECYCLE_EMPTY,
        sends: {
          ...LIFECYCLE_EMPTY.sends,
          total: 1,
          sent: 1,
          byStatus: { ...LIFECYCLE_EMPTY.sends.byStatus, SENT: 1 },
        },
      }),
    );

    const html = render();
    expect(html).toContain("RETENTION_METRICS_UNAVAILABLE");
    expect(html).toContain("Lifecycle messaging");
    expect(html).toMatch(/Sent<\/td><td class="sh-mono">1<\/td>/);
  });
});
