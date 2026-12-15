/* ────────────────────────────────────────────────────────────────────────
   Retention.tsx — staff-only funnel and retention metrics (Phase E).

   GET /api/v1/admin/engagement/metrics

   This page is inside the Operations Console and is gated on the dedicated
   `engagement.view` permission (not the financial `reports.view`).
   Nothing here is public: there is no member-facing surface and no public
   marketing surface that reads these figures. The backend owns the rules —
   real members only, aggregate only, and nothing published below a
   threshold — so this file only renders what it is given and says plainly
   when a figure is withheld.

   The cohort table uses the shared `OpsTable`, which keeps a real <table>
   with a header row for assistive technology and turns each cell's column
   header into a stacked label on narrow screens.
   ──────────────────────────────────────────────────────────────────────── */

import { useMemo } from "react";
import { Activity, BarChart3, CalendarClock, Info, RefreshCw, TrendingUp } from "lucide-react";
import { dts, opsApi, useApi } from "../opsApi";
import type { RetentionMetrics } from "../opsTypes";
import { Banner, Card, Empty, ErrorBox, LoadingBox, OpsTable, PageHead, SecTitle } from "../components/ui";

/** A rate as a percentage, or an em dash when the figure is withheld. */
function pct(rate: number | null): string {
  if (rate === null) return "—";
  const value = rate * 100;
  // One decimal below 10%, whole numbers above: a small cohort's rate does
  // not deserve false precision.
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}%`;
}

function count(value: number | null): string {
  return value === null ? "—" : value.toLocaleString("en-US");
}

/** "2026-03" → "Mar 2026". */
function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  if (!year || !m) return month;
  const date = new Date(Date.UTC(year, m - 1, 1));
  return date.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}

function JourneyCard({ journey }: { journey: RetentionMetrics["journeys"][number] }) {
  return (
    <Card className="card">
      <SecTitle icon={TrendingUp}>
        {journey.label}
        {journey.published ? (
          <span style={{ marginLeft: 8, fontWeight: 500, color: "var(--ops-text-3)" }}>
            {count(journey.members)} eligible member{journey.members === 1 ? "" : "s"}
          </span>
        ) : null}
      </SecTitle>

      {journey.published ? (
        <OpsTable
          heads={["Step", "Members", "Of registered"]}
        >
          {journey.steps.map((step) => (
            <tr key={step.key}>
              <td>{step.label}</td>
              {/* A step of one to four people arrives masked as "<5" with the
                  exact count removed, so the console cannot reveal it. */}
              <td className="sh-mono">{step.displayMembers ?? count(step.members)}</td>
              <td className="sh-mono">{pct(step.rate)}</td>
            </tr>
          ))}
        </OpsTable>
      ) : (
        <Empty icon={Info}>{journey.suppressionReason ?? "These figures are not published yet."}</Empty>
      )}
    </Card>
  );
}

export default function Retention() {
  const { data, error, loading, reload } = useApi<RetentionMetrics>(opsApi.retentionMetrics);

  const cohortHeads = useMemo(() => {
    if (!data) return ["Registered"];
    const offsets = data.coverage.retentionMonths;
    return [
      "Registered",
      ...Array.from({ length: offsets + 1 }, (_, i) => `Month +${i}`),
    ];
  }, [data]);

  if (loading && !data) return <LoadingBox />;
  if (error || !data) return <ErrorBox error={error ?? "No data"} reload={reload} />;

  const publishedJourneys = data.journeys.filter((journey) => journey.published);

  return (
    <div className="fade">
      <PageHead
        title="Member Retention"
        sub="Funnel and cohort retention computed from real member activity"
        right={
          <button type="button" className="btn btn-ghost" onClick={reload}>
            <RefreshCw size={14} /> Recalculate
          </button>
        }
      />

      <Banner
        tone="b-blue"
        icon={Info}
        strong="Staff only"
        rest="— these figures are internal. No public page, landing page or member-facing surface displays them."
      />

      {data.notes.map((note) => (
        <Banner key={note} tone="b-amber" icon={Info} strong="Not published" rest={`— ${note}`} />
      ))}

      {publishedJourneys.length === 0 && data.cohorts.length === 0 && data.journeys.length === 0 ? (
        <Card className="card">
          <Empty icon={BarChart3}>
            No funnel or cohort figure is published yet. These metrics need a real-member
            cohort; they are never estimated, and nothing is shown on the public site.
          </Empty>
        </Card>
      ) : null}

      {data.journeys.length > 0 ? (
        <div className="grid g2" style={{ marginBottom: 16 }}>
          {data.journeys.map((journey) => (
            <JourneyCard key={journey.role} journey={journey} />
          ))}
        </div>
      ) : null}

      {data.cohorts.length > 0 ? (
        <>
          <SecTitle icon={CalendarClock}>Registration cohorts</SecTitle>
          <OpsTable heads={cohortHeads}>
            {data.cohorts.map((cohort) => (
              <tr key={cohort.cohortMonth}>
                <td>
                  <strong>{monthLabel(cohort.cohortMonth)}</strong>
                  <div className="cell-sub">{count(cohort.members)} members</div>
                </td>
                {cohort.months.map((month) => (
                  <td key={month.offset} className="sh-mono">
                    {month.active === null ? (
                      <span style={{ color: "var(--ops-text-3)" }} title={month.reason ?? undefined}>
                        —
                      </span>
                    ) : (
                      <>
                        {count(month.active)}
                        <div className="cell-sub">{pct(month.rate)}</div>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </OpsTable>
          <div
            style={{ fontSize: 12, color: "var(--ops-text-3)", marginTop: 6, fontWeight: 600 }}
          >
            <Activity size={12} style={{ display: "inline", verticalAlign: -2 }} /> Members with
            tracked activity in each month after registration. A dash means the month is not
            measurable — it has not finished, tracking began part-way through it, or its records
            have passed the retention window.
          </div>
        </>
      ) : null}

      <div style={{ fontSize: 12, color: "var(--ops-text-3)", marginTop: 10, fontWeight: 600 }}>
        <Activity size={12} style={{ display: "inline", verticalAlign: -2 }} /> Calculated{" "}
        {dts(data.computedAt)}
        {data.coverage.eventLogFrom
          ? ` · activity tracked since ${dts(data.coverage.eventLogFrom)}`
          : " · no activity has been tracked yet"}
      </div>
    </div>
  );
}
