// === LIFECYCLE RUN TELEMETRY ==============================================
//
// The staff ops panel needs to answer "when did the scan and dispatch jobs
// last run, and did they succeed?" without reading member rows or relying on
// BullMQ's short-lived job history. The queue holds only 20 completed/failed
// jobs and is shared by both recurring jobs, so its history is not a reliable
// record of the daily scan.
//
// Each completed or failed job writes one small aggregate record to Redis
// under its own key. The record never contains a member id, dedupe key,
// address or provider reference - only timestamps, an outcome and the
// job's existing aggregate counters. Redis failures are logged and ignored
// by the worker: losing telemetry must not fail a delivery tick or a scan.
//
// Reading returns `readOk: false` when Redis cannot be read, which the panel
// renders differently from `readOk: true` with a null job ("never recorded").
// ==========================================================================

import { redis } from "../redis.js";
import { logger } from "../logger.js";

export const LIFECYCLE_JOB_NAMES = [
  "lifecycle-scan",
  "lifecycle-dispatch",
] as const;
export type LifecycleJobName = (typeof LIFECYCLE_JOB_NAMES)[number];

export interface LifecycleScanRunSummary {
  job: "lifecycle-scan";
  scanned: number;
  updated: number;
  byStage: Record<string, number>;
  errors: number;
  truncated: boolean;
}

export interface LifecycleDispatchRunSummary {
  job: "lifecycle-dispatch";
  enabled: boolean;
  dryRun: boolean;
  paused: boolean;
  controlReadFailed: boolean;
  journeysScanned: number;
  candidates: number;
  sent: number;
  wouldSend: number;
  failed: number;
  deferred: number;
  skipped: number;
  notAllowlisted: number;
  templateDisabled: number;
  staleReaped: number;
  errors: number;
  skippedByReason: Record<string, number>;
}

export type LifecycleRunSummary =
  | LifecycleScanRunSummary
  | LifecycleDispatchRunSummary;

export interface LifecycleRunRecord {
  jobName: LifecycleJobName;
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  summary: LifecycleRunSummary | null;
}

export interface LifecycleRunTelemetry {
  /** False when Redis could not be read; distinct from a job that never ran. */
  readOk: boolean;
  scan: LifecycleRunRecord | null;
  dispatch: LifecycleRunRecord | null;
}

export function lifecycleRunRedisKey(jobName: LifecycleJobName): string {
  return `lifecycle:run:v1:${jobName === "lifecycle-dispatch" ? "dispatch" : "scan"}`;
}

function isRunSummary(value: unknown): value is LifecycleRunSummary {
  if (!value || typeof value !== "object") return false;
  const job = (value as { job?: unknown }).job;
  return job === "lifecycle-scan" || job === "lifecycle-dispatch";
}

function parseRunRecord(
  raw: string,
  expectedJob: LifecycleJobName,
): LifecycleRunRecord {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Lifecycle run record is not an object");
  }
  const record = parsed as Partial<LifecycleRunRecord>;
  if (
    record.jobName !== expectedJob ||
    typeof record.startedAt !== "string" ||
    typeof record.finishedAt !== "string" ||
    typeof record.ok !== "boolean" ||
    (record.summary !== null && !isRunSummary(record.summary))
  ) {
    throw new Error("Lifecycle run record has an invalid shape");
  }
  return {
    jobName: record.jobName,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    ok: record.ok,
    summary: record.summary ?? null,
  };
}

/** Stores the latest run record for one job. Best-effort by design. */
export async function recordLifecycleRun(record: LifecycleRunRecord): Promise<void> {
  try {
    await redis.set(lifecycleRunRedisKey(record.jobName), JSON.stringify(record));
  } catch (error) {
    logger.warn(
      { err: error, jobName: record.jobName },
      "Lifecycle run telemetry could not be stored",
    );
  }
}

/**
 * Reads both jobs' latest run records.
 *
 * A missing key is a successful read with `null` (never ran); an unreachable
 * Redis or malformed record is `readOk: false` (unavailable), so the panel
 * cannot present an outage as "the job never ran".
 */
export interface LifecycleRunTelemetryReadOptions {
  /** Test seam for a Redis failure; production reads the shared client. */
  read?: (keys: string[]) => Promise<Array<string | null>>;
}

export async function readLifecycleRunTelemetry(
  options: LifecycleRunTelemetryReadOptions = {},
): Promise<LifecycleRunTelemetry> {
  try {
    const keys = [
      lifecycleRunRedisKey("lifecycle-scan"),
      lifecycleRunRedisKey("lifecycle-dispatch"),
    ];
    const [scanRaw, dispatchRaw] = options.read
      ? await options.read(keys)
      : await redis.mget(...keys);
    return {
      readOk: true,
      scan: scanRaw
        ? parseRunRecord(scanRaw, "lifecycle-scan")
        : null,
      dispatch: dispatchRaw
        ? parseRunRecord(dispatchRaw, "lifecycle-dispatch")
        : null,
    };
  } catch (error) {
    logger.warn({ err: error }, "Lifecycle run telemetry unavailable");
    return { readOk: false, scan: null, dispatch: null };
  }
}
