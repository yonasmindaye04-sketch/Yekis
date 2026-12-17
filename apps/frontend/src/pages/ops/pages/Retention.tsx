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
import {
  Activity,
  BarChart3,
  CalendarClock,
  Info,
  ListChecks,
  RefreshCw,
  Send,
  Timer,
  TrendingUp,
  UserMinus,
} from "lucide-react";
import { dts, opsApi, useApi } from "../opsApi";
import type {
  LifecycleChannel,
  LifecycleMetrics,
  LifecycleRunRecord,
  LifecycleSendStatus,
  RetentionMetrics,
} from "../opsTypes";
import {
  Banner,
  Card,
  Empty,
  ErrorBox,
  Kv,
  LoadingBox,
  OpsTable,
  PageHead,
  SecTitle,
} from "../components/ui";

/** A rate as a percentage, or a dash when the figure is withheld. */
function pct(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "-";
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

const LIFECYCLE_STATUS_ORDER: readonly LifecycleSendStatus[] = [
  "SENT",
  "FAILED",
  "SENDING",
  "SKIPPED",
];
const LIFECYCLE_STATUS_LABELS: Record<LifecycleSendStatus, string> = {
  SENT: "Sent",
  FAILED: "Failed",
  SENDING: "Sending (in flight)",
  SKIPPED: "Skipped (incl. dry runs)",
};
const LIFECYCLE_CHANNEL_ORDER: readonly LifecycleChannel[] = [
  "IN_APP",
  "TELEGRAM",
  "EMAIL",
  "SMS",
];
const LIFECYCLE_CHANNEL_LABELS: Record<LifecycleChannel, string> = {
  IN_APP: "In-app",
  TELEGRAM: "Telegram",
  EMAIL: "Email",
  SMS: "SMS",
};

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function LifecycleRun({
  label,
  record,
}: {
  label: string;
  record: LifecycleRunRecord | null;
}) {
  if (!record) {
    return (
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
          Never recorded - no run has written telemetry for this job yet.
        </div>
      </div>
    );
  }
  const summary = record.summary;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontWeight: 700 }}>
        {label}{" "}
        <span style={{ color: record.ok ? "var(--ops-green)" : "var(--ops-red)" }}>
          {record.ok ? "Succeeded" : "Failed"}
        </span>
      </div>
      <div style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
        Started {dts(record.startedAt)} - finished {dts(record.finishedAt)}
      </div>
      {summary === null ? (
        <div style={{ fontSize: 12 }}>
          {record.ok
            ? "No summary was recorded for this run."
            : "The run failed before producing a summary."}
        </div>
      ) : summary.job === "lifecycle-scan" ? (
        <>
          <div style={{ fontSize: 12 }}>
            Scanned {count(summary.scanned)} - updated {count(summary.updated)} - errors{" "}
            {count(summary.errors)} - {summary.truncated ? "truncated" : "complete"}
          </div>
          {Object.keys(summary.byStage).length > 0 ? (
            <div style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
              By stage:{" "}
              {Object.entries(summary.byStage)
                .map(([stage, n]) => `${stage} ${count(n)}`)
                .join(", ")}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div style={{ fontSize: 12 }}>
            Enabled {yesNo(summary.enabled)} - dry run {yesNo(summary.dryRun)} - paused{" "}
            {yesNo(summary.paused)}
            {summary.controlReadFailed ? " - control read failed" : ""}
          </div>
          <div style={{ fontSize: 12 }}>
            Journeys scanned {count(summary.journeysScanned)} - candidates{" "}
            {count(summary.candidates)} - sent {count(summary.sent)} - would send{" "}
            {count(summary.wouldSend)} - failed {count(summary.failed)} - deferred{" "}
            {count(summary.deferred)} - skipped {count(summary.skipped)} - not allowlisted{" "}
            {count(summary.notAllowlisted)} - template disabled{" "}
            {count(summary.templateDisabled)} - stale reaped {count(summary.staleReaped)} -
            errors {count(summary.errors)}
          </div>
          {Object.keys(summary.skippedByReason).length > 0 ? (
            <div style={{ fontSize: 12, color: "var(--ops-text-3)" }}>
              Skipped by reason:{" "}
              {Object.entries(summary.skippedByReason)
                .map(([reason, n]) => `${reason} ${count(n)}`)
                .join(", ")}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Lifecycle messaging aggregates (Step 6.2) inside the same staff-only page.
 *
 * It owns its own request and error state: a lifecycle metrics outage leaves
 * the member retention figures above intact, and a retention outage never
 * blanks the delivery panel. The backend returns aggregates only and every
 * rate can be null - rendered as a dash, never as 0%.
 */
function LifecycleOpsPanel() {
  const { data, error, loading, reload } = useApi<LifecycleMetrics>(
    opsApi.lifecycleMetrics,
  );

  const head = (
    <SecTitle
      icon={Send}
      right={
        <button type="button" className="btn btn-ghost" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </button>
      }
    >
      Lifecycle messaging
    </SecTitle>
  );

  if (loading && !data) {
    return (
      <section aria-label="Lifecycle messaging operations" style={{ marginTop: 28 }}>
        {head}
        <LoadingBox label="Loading lifecycle delivery figures." />
      </section>
    );
  }
  if (error || !data) {
    return (
      <section aria-label="Lifecycle messaging operations" style={{ marginTop: 28 }}>
        {head}
        <ErrorBox error={error ?? "No lifecycle metrics"} reload={reload} />
      </section>
    );
  }

  const templates = Object.entries(data.sends.byTemplate).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  return (
    <section aria-label="Lifecycle messaging operations" style={{ marginTop: 28 }}>
      {head}
      <Banner
        tone="b-blue"
        icon={Info}
        strong="Aggregate only"
        rest="- lifecycle delivery counts, rates, stale sends and run timestamps. No member, address, dedupe key or provider reference is shown."
      />

      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv k="Message rows" v={count(data.sends.total)} />
        <Kv k="Sent" v={count(data.sends.sent)} />
        <Kv k="Failed" v={count(data.sends.failed)} warn={data.sends.failed > 0} />
        <Kv
          k="Failure rate"
          v={
            data.sends.failureRate === null
              ? "- (no terminal sends)"
              : pct(data.sends.failureRate)
          }
          warn={data.sends.failureRate !== null && data.sends.failureRate > 0}
          title="FAILED / (SENT + FAILED). SENDING and SKIPPED rows (including dry runs) are excluded."
        />
      </div>

      <div className="grid g2" style={{ marginBottom: 12 }}>
        <OpsTable heads={["Status", "Message rows"]}>
          {LIFECYCLE_STATUS_ORDER.map((status) => (
            <tr key={status}>
              <td>{LIFECYCLE_STATUS_LABELS[status]}</td>
              <td className="sh-mono">{count(data.sends.byStatus[status] ?? 0)}</td>
            </tr>
          ))}
        </OpsTable>
        <OpsTable heads={["Channel", "Message rows"]}>
          {LIFECYCLE_CHANNEL_ORDER.map((channel) => (
            <tr key={channel}>
              <td>{LIFECYCLE_CHANNEL_LABELS[channel]}</td>
              <td className="sh-mono">{count(data.sends.byChannel[channel] ?? 0)}</td>
            </tr>
          ))}
        </OpsTable>
      </div>

      <OpsTable heads={["Template", "Message rows"]}>
        {templates.length === 0 ? (
          <tr>
            <td colSpan={2}>
              <Empty icon={Send}>No lifecycle message rows have been recorded yet.</Empty>
            </td>
          </tr>
        ) : (
          templates.map(([template, n]) => (
            <tr key={template}>
              <td className="sh-mono">{template}</td>
              <td className="sh-mono">{count(n)}</td>
            </tr>
          ))
        )}
      </OpsTable>

      <div className="grid g2" style={{ marginTop: 16, marginBottom: 12 }}>
        <Card className="card">
          <SecTitle icon={UserMinus}>Opt-outs</SecTitle>
          <div className="grid g3">
            <Kv k="Eligible members" v={count(data.optOut.eligibleMembers)} />
            <Kv
              k="Lifecycle mute"
              v={`${count(data.optOut.lifecycleMuted.count)} - ${pct(data.optOut.lifecycleMuted.rate)}`}
              title="Eligible members with lifecycle nudges muted / eligible members."
            />
            <Kv
              k="Email broadcast opt-out"
              v={`${count(data.optOut.emailBroadcastOptOut.count)} - ${pct(data.optOut.emailBroadcastOptOut.rate)}`}
              title="Eligible members who opted out of broadcast email / eligible members."
            />
          </div>
          <div style={{ fontSize: 12, color: "var(--ops-text-3)", marginTop: 8 }}>
            Separate decisions, both counted over eligible members only. A dash means there are
            no eligible members yet - it is not a zero rate.
          </div>
        </Card>

        <Card className="card">
          <SecTitle icon={Timer}>Stale SENDING</SecTitle>
          <div className="grid g2">
            <Kv
              k="Stale rows"
              v={count(data.staleSending.count)}
              warn={data.staleSending.count > 0}
            />
            <Kv k="Reaper threshold" v={`${count(data.staleSending.thresholdMinutes)} min`} />
          </div>
          <div style={{ fontSize: 12, color: "var(--ops-text-3)", marginTop: 8 }}>
            SENDING rows last updated before {dts(data.staleSending.cutoff)} - the dispatch tick
            reaps rows older than {count(data.staleSending.thresholdMinutes)} minutes so a
            crashed send cannot hold a dedupe slot forever.
          </div>
        </Card>
      </div>

      <Card className="card">
        <SecTitle icon={ListChecks}>Last scan and dispatch runs</SecTitle>
        {!data.runs.readOk ? (
          <Banner
            tone="b-amber"
            icon={Info}
            strong="Run telemetry unavailable"
            rest="- the last scan and dispatch runs could not be read from Redis. This is not the same as never having run."
          />
        ) : (
          <>
            <LifecycleRun label="Scan" record={data.runs.scan} />
            <LifecycleRun label="Dispatch" record={data.runs.dispatch} />
          </>
        )}
      </Card>

      <div style={{ fontSize: 12, color: "var(--ops-text-3)", marginTop: 10, fontWeight: 600 }}>
        <Activity size={12} style={{ display: "inline", verticalAlign: -2 }} /> Aggregated{" "}
        {dts(data.generatedAt)}
      </div>
    </section>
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

  const publishedJourneys = data
    ? data.journeys.filter((journey) => journey.published)
    : [];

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
        rest="- these figures are internal. No public page, landing page or member-facing surface displays them."
      />

      {loading && !data ? (
        <LoadingBox />
      ) : error || !data ? (
        <ErrorBox error={error ?? "No data"} reload={reload} />
      ) : (
        <>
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
        </>
      )}

      <LifecycleOpsPanel />
    </div>
  );
}
