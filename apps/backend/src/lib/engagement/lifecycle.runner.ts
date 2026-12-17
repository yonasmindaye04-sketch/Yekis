// === LIFECYCLE JOB RUNNER =================================================
//
// Wraps the two queue jobs so every attempt - including a clean early return
// such as "messaging is disabled" or "paused" - is recorded as the job's last
// run. A thrown failure is recorded with `ok: false` and rethrown unchanged so
// BullMQ still handles retries and the failure listener still logs it.
// ==========================================================================

import {
  refreshAllLifecycles,
  type LifecycleRefreshSummary,
} from "./lifecycle.service.js";
import {
  dispatchLifecycleMessages,
  type LifecycleDispatchSummary,
} from "./lifecycle.messaging.js";
import {
  recordLifecycleRun,
  type LifecycleDispatchRunSummary,
  type LifecycleJobName,
  type LifecycleRunSummary,
  type LifecycleScanRunSummary,
} from "./lifecycle.runTelemetry.js";

type LifecycleJobResult = LifecycleRefreshSummary | LifecycleDispatchSummary;

function onlyNumbers(values: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

function scanRunSummary(summary: LifecycleRefreshSummary): LifecycleScanRunSummary {
  return {
    job: "lifecycle-scan",
    scanned: summary.scanned,
    updated: summary.updated,
    byStage: onlyNumbers(summary.byStage),
    errors: summary.errors,
    truncated: summary.truncated,
  };
}

function dispatchRunSummary(
  summary: LifecycleDispatchSummary,
): LifecycleDispatchRunSummary {
  return {
    job: "lifecycle-dispatch",
    enabled: summary.enabled,
    dryRun: summary.dryRun,
    paused: summary.paused,
    controlReadFailed: summary.controlReadFailed,
    journeysScanned: summary.journeysScanned,
    candidates: summary.candidates,
    sent: summary.sent,
    wouldSend: summary.wouldSend,
    failed: summary.failed,
    deferred: summary.deferred,
    skipped: summary.skipped,
    notAllowlisted: summary.notAllowlisted,
    templateDisabled: summary.templateDisabled,
    staleReaped: summary.staleReaped,
    errors: summary.errors,
    skippedByReason: onlyNumbers(summary.skippedByReason),
  };
}

function safeRunSummary(
  jobName: LifecycleJobName,
  summary: LifecycleJobResult,
): LifecycleRunSummary {
  return jobName === "lifecycle-dispatch"
    ? dispatchRunSummary(summary as LifecycleDispatchSummary)
    : scanRunSummary(summary as LifecycleRefreshSummary);
}

export async function runTrackedLifecycleJob<T extends LifecycleJobResult>(
  jobName: LifecycleJobName,
  run: () => Promise<T>,
  now: () => Date = () => new Date(),
): Promise<T> {
  const startedAt = now();
  try {
    const result = await run();
    await recordLifecycleRun({
      jobName,
      startedAt: startedAt.toISOString(),
      finishedAt: now().toISOString(),
      ok: true,
      summary: safeRunSummary(jobName, result),
    });
    return result;
  } catch (error) {
    await recordLifecycleRun({
      jobName,
      startedAt: startedAt.toISOString(),
      finishedAt: now().toISOString(),
      ok: false,
      summary: null,
    });
    throw error;
  }
}

export function runLifecycleJob(jobName: LifecycleJobName): Promise<LifecycleJobResult> {
  if (jobName === "lifecycle-dispatch") {
    return runTrackedLifecycleJob(jobName, () => dispatchLifecycleMessages());
  }
  return runTrackedLifecycleJob(jobName, () => refreshAllLifecycles());
}
