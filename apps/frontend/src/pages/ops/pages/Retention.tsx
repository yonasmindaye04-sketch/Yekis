/* ────────────────────────────────────────────────────────────────────────
   Retention.tsx — staff-only funnel and retention metrics (Phase E).

   GET /api/v1/admin/engagement/metrics

   This page is inside the Operations Console and is gated on `reports.view`.
   Nothing here is public: there is no member-facing surface and no public
   marketing surface that reads these figures. The backend owns the rules —
   real members only, aggregate only, and nothing published below a
   threshold — so this file only renders what it is given and says plainly
   when a figure is withheld.

   A withheld ladder is a first-class state, not an empty table: the card
   shows the eligible population against the publication threshold, the rule
   that withholds it, and what happens when the threshold is reached. That is
   why an unpublished journey does not read as a broken or skeleton panel.

   The cohort table uses the shared `OpsTable`, which keeps a real <table>
   with a header row for assistive technology and turns each cell's column
   header into a stacked label on narrow screens.
   ──────────────────────────────────────────────────────────────────────── */

import { Activity, BarChart3, CalendarClock, Info, RefreshCw, ShieldCheck, TrendingUp, Users } from "lucide-react";
import { dts, opsApi, useApi } from "../opsApi";
import type { RetentionMetrics } from "../opsTypes";
import { Card, Empty, ErrorBox, Kv, LoadingBox, OpsTable, PageHead, SecTitle } from "../components/ui";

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

function JourneyCard({
  journey,
  minBase,
}: {
  journey: RetentionMetrics["journeys"][number];
  minBase: number;
}) {
  const remaining = Math.max(0, minBase - journey.eligible);
  const progress = minBase > 0 ? Math.min(100, (journey.eligible / minBase) * 100) : 0;

  return (
    <Card className="card retention-card">
      <div className="retention-head">
        <div className="retention-head-text">
          <h2 className="retention-title">{journey.label}</h2>
          <p className="retention-sub">
            {journey.published
              ? `${count(journey.members)} eligible member${journey.members === 1 ? "" : "s"}`
              : `Eligible members · publishes at ${minBase}`}
          </p>
        </div>
        <span className={`retention-state ${journey.published ? "is-live" : "is-waiting"}`}>
          {journey.published ? "Published" : "Awaiting cohort"}
        </span>
      </div>

      {journey.published ? (
        <OpsTable bare heads={["Step", "Members", "Of registered"]}>
          {journey.steps.map((step) => (
            <tr key={step.key}>
              <td>{step.label}</td>
              <td className="mono">{count(step.members)}</td>
              <td className="mono">{pct(step.rate)}</td>
            </tr>
          ))}
        </OpsTable>
      ) : (
        <div className="retention-body">
          <div className="retention-meter">
            <div className="retention-meter-head">
              <span>
                <strong>{count(journey.eligible)}</strong> of {minBase} eligible members
              </span>
              <span>{remaining > 0 ? `${remaining} to go` : "Threshold met"}</span>
            </div>
            <div
              className="retention-track"
              role="progressbar"
              aria-label={`${journey.label} progress to the publication threshold`}
              aria-valuemin={0}
              aria-valuemax={minBase}
              aria-valuenow={Math.min(journey.eligible, minBase)}
              aria-valuetext={`${journey.eligible} of ${minBase} eligible members`}
            >
              <span className="retention-fill" style={{ width: `${progress}%` }} />
            </div>
          </div>

          <p className="retention-copy">
            {journey.suppressionReason ??
              "The ladder is withheld until its eligible population reaches the publication threshold."}
          </p>
          <p className="retention-rule">
            The full ladder publishes at once when the threshold is met. No step is shown
            early and no figure is estimated from a smaller sample.
          </p>

          <dl className="retention-facts">
            <div>
              <dt>Minimum</dt>
              <dd>{minBase} members</dd>
            </div>
            <div>
              <dt>Current</dt>
              <dd>{count(journey.eligible)} members</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd className="is-waiting">Withheld</dd>
            </div>
          </dl>
        </div>
      )}

      <div className="retention-foot">
        <Info size={13} aria-hidden="true" />
        <span>
          {journey.published
            ? "Aggregate only — excludes staff, demo, test and suspended accounts."
            : "Withheld by the minimum-population rule; nothing is inferred from the missing figures."}
        </span>
      </div>
    </Card>
  );
}

export default function Retention() {
  const { data, error, loading, reload } = useApi<RetentionMetrics>(opsApi.retentionMetrics);

  if (loading && !data) return <LoadingBox />;
  if (error || !data) return <ErrorBox error={error ?? "No data"} reload={reload} />;

  const { minBase, minCohort } = data.thresholds;
  const publishedLadders = data.journeys.filter((journey) => journey.published).length;
  const eligibleMembers = data.journeys.reduce((total, journey) => total + journey.eligible, 0);
  const trackingSince = data.coverage.eventLogFrom
    ? new Date(data.coverage.eventLogFrom).toLocaleDateString("en-GB", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "None yet";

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

      <div className="grid g4" style={{ marginBottom: 20 }}>
        <Kv
          icon={Users}
          k="Eligible members"
          v={eligibleMembers.toLocaleString("en-US")}
          hint="Real members with a journey"
        />
        <Kv
          icon={TrendingUp}
          k="Published ladders"
          v={`${publishedLadders} of ${data.journeys.length}`}
          hint={`Each ladder publishes at ${minBase}+ members`}
        />
        <Kv
          icon={CalendarClock}
          k="Published cohorts"
          v={`${data.cohorts.length} of ${data.coverage.cohortMonths}`}
          hint={
            data.suppressedCohorts > 0
              ? data.cohorts.length === 0
                ? `Each month needs ${minCohort}+ members`
                : `${data.suppressedCohorts} month${data.suppressedCohorts === 1 ? "" : "s"} withheld below ${minCohort}`
              : `${minCohort}+ members per registration month`
          }
        />
        <Kv
          icon={Activity}
          k="Tracking since"
          v={trackingSince}
          hint={data.coverage.eventLogFrom ? "Engagement event log coverage" : "No activity has been tracked yet"}
        />
      </div>

      <SecTitle icon={TrendingUp}>Funnel ladders</SecTitle>
      {data.journeys.length > 0 ? (
        <div className="grid g2" style={{ marginBottom: 20 }}>
          {data.journeys.map((journey) => (
            <JourneyCard key={journey.role} journey={journey} minBase={minBase} />
          ))}
        </div>
      ) : (
        <Card className="card" style={{ marginBottom: 20 }}>
          <Empty
            icon={BarChart3}
            title="No funnel ladder is configured"
            description="The metrics service returned no journey. Nothing is displayed, because a ladder without a real-member population would be an estimate."
          />
        </Card>
      )}

      <SecTitle icon={CalendarClock}>Registration cohorts</SecTitle>
      {data.cohorts.length > 0 ? (
        <>
          <OpsTable
            heads={[
              "Registered",
              ...Array.from({ length: data.coverage.retentionMonths + 1 }, (_, i) => `Month +${i}`),
            ]}
          >
            {data.cohorts.map((cohort) => (
              <tr key={cohort.cohortMonth}>
                <td>
                  <strong>{monthLabel(cohort.cohortMonth)}</strong>
                  <div className="cell-sub">{count(cohort.members)} members</div>
                </td>
                {cohort.months.map((month) => (
                  <td key={month.offset} className="mono">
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
          <p className="retention-cohort-note">
            Members with tracked activity in each month after registration. A dash means the
            month is not measurable — it has not finished, tracking began part-way through it,
            or its records have passed the retention window.
          </p>
        </>
      ) : (
        <Card className="card">
          <Empty
            icon={CalendarClock}
            title="No registration month has reached the floor yet"
            description={
              data.suppressedCohorts > 0
                ? `${data.suppressedCohorts} registration month${
                    data.suppressedCohorts === 1 ? "" : "s"
                  } in the ${data.coverage.cohortMonths}-month window ${
                    data.suppressedCohorts === 1 ? "is" : "are"
                  } withheld below the ${minCohort}-member floor. A month is published only when it has at least ${minCohort} members and a completed month to measure.`
                : `Each registration month needs at least ${minCohort} members and a completed month to measure. No month in the ${data.coverage.cohortMonths}-month window qualifies yet.`
            }
          />
        </Card>
      )}

      <footer className="retention-meta">
        <span>
          <Activity size={13} aria-hidden="true" /> Calculated {dts(data.asOf)}
          {data.coverage.eventLogFrom
            ? ` · activity tracked since ${dts(data.coverage.eventLogFrom)}`
            : " · no activity has been tracked yet"}
        </span>
        <span>
          <ShieldCheck size={13} aria-hidden="true" /> Staff only — no public or member-facing
          surface reads these figures.
        </span>
      </footer>
    </div>
  );
}
