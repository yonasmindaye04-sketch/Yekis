// === LIFECYCLE MESSAGING OPS METRICS ======================================
//
// Staff-only aggregates for the lifecycle messaging program. This service is
// read by GET /api/v1/admin/lifecycle/metrics and the Member Retention page
// in the Operations Console. It returns counts, timestamps and rates only:
// no member id, address, dedupe key, provider reference, failure string or
// other per-row value ever leaves this module.
//
// DEFINITIONS
//   * sends by status/template/channel: every MessageSend row, including
//     dry-run SKIPPED rows (they are real rows and are shown under SKIPPED).
//   * failure rate: FAILED / (SENT + FAILED) over current terminal logical
//     message rows. SENDING is in flight and SKIPPED (e.g. dry_run) was never
//     attempted, so neither is in the denominator. Null when the terminal
//     denominator is zero - never a fabricated 0%.
//   * opt-out rate: current preference state over the eligible-member account
//     population from `eligibleMemberWhere()` (worldwide: one account, not
//     one journey). Lifecycle mute and email broadcast opt-out are separate
//     decisions with separate counts and rates. Null when the denominator is
//     zero.
//   * stale SENDING: the exact predicate used by the 30-minute reaper
//     (`status = SENDING AND updatedAt < now - 30 minutes`).
//   * last scan/dispatch run: Redis telemetry written by the lifecycle worker
//     wrapper; missing is distinct from unreadable.
// ==========================================================================

import { prisma } from "../prisma.js";
import { eligibleMemberWhere } from "./eligibility.js";
import { STALE_SENDING_AFTER_MINUTES } from "./lifecycle.messaging.js";
import {
  readLifecycleRunTelemetry,
  type LifecycleRunTelemetry,
} from "./lifecycle.runTelemetry.js";

export const LIFECYCLE_SEND_STATUSES = [
  "SENDING",
  "SENT",
  "FAILED",
  "SKIPPED",
] as const;
export type LifecycleSendStatusView = (typeof LIFECYCLE_SEND_STATUSES)[number];

export const LIFECYCLE_CHANNELS = [
  "IN_APP",
  "TELEGRAM",
  "EMAIL",
  "SMS",
] as const;
export type LifecycleChannelView = (typeof LIFECYCLE_CHANNELS)[number];

export interface LifecycleCountRate {
  count: number;
  /** count / eligibleMembers, or null when eligibleMembers is zero. */
  rate: number | null;
}

export interface LifecycleMetrics {
  generatedAt: string;
  sends: {
    total: number;
    byStatus: Record<LifecycleSendStatusView, number>;
    byTemplate: Record<string, number>;
    byChannel: Record<LifecycleChannelView, number>;
    sent: number;
    failed: number;
    /** FAILED / (SENT + FAILED), or null when that denominator is zero. */
    failureRate: number | null;
  };
  staleSending: {
    count: number;
    thresholdMinutes: number;
    cutoff: string;
  };
  optOut: {
    eligibleMembers: number;
    lifecycleMuted: LifecycleCountRate;
    emailBroadcastOptOut: LifecycleCountRate;
  };
  runs: LifecycleRunTelemetry;
}

/** A rate over a population, or null when there is no population. */
export function rateOrNull(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

/** FAILED / (SENT + FAILED): terminal logical messages only. */
export function terminalFailureRate(sent: number, failed: number): number | null {
  return rateOrNull(failed, sent + failed);
}

export async function computeLifecycleMetrics(
  options: {
    now?: Date;
    /** Test seam; production writes/reads the shared Redis telemetry. */
    readRuns?: () => Promise<LifecycleRunTelemetry>;
  } = {},
): Promise<LifecycleMetrics> {
  const now = options.now ?? new Date();
  const staleBefore = new Date(
    now.getTime() - STALE_SENDING_AFTER_MINUTES * 60_000,
  );

  const [
    statusRows,
    templateRows,
    channelRows,
    staleSendingCount,
    eligibleMembers,
    lifecycleMutedCount,
    emailBroadcastOptOutCount,
    runs,
  ] = await Promise.all([
    prisma.messageSend.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.messageSend.groupBy({
      by: ["templateKey"],
      _count: { _all: true },
    }),
    prisma.messageSend.groupBy({
      by: ["channel"],
      _count: { _all: true },
    }),
    prisma.messageSend.count({
      where: { status: "SENDING", updatedAt: { lt: staleBefore } },
    }),
    prisma.user.count({ where: eligibleMemberWhere() }),
    prisma.notificationPreference.count({
      where: {
        lifecycleMutedAt: { not: null },
        user: { is: eligibleMemberWhere() },
      },
    }),
    prisma.user.count({
      where: {
        ...eligibleMemberWhere(),
        emailBroadcastOptOutAt: { not: null },
      },
    }),
    options.readRuns
      ? options.readRuns()
      : readLifecycleRunTelemetry(),
  ]);

  const byStatus = Object.fromEntries(
    LIFECYCLE_SEND_STATUSES.map((status) => [status, 0]),
  ) as Record<LifecycleSendStatusView, number>;
  let total = 0;
  for (const row of statusRows) {
    const count = row._count._all;
    byStatus[row.status] += count;
    total += count;
  }

  const byChannel = Object.fromEntries(
    LIFECYCLE_CHANNELS.map((channel) => [channel, 0]),
  ) as Record<LifecycleChannelView, number>;
  for (const row of channelRows) {
    byChannel[row.channel] += row._count._all;
  }

  const byTemplate = Object.fromEntries(
    templateRows
      .map((row) => [row.templateKey, row._count._all] as const)
      .sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
      ),
  ) as Record<string, number>;

  return {
    generatedAt: now.toISOString(),
    sends: {
      total,
      byStatus,
      byTemplate,
      byChannel,
      sent: byStatus.SENT,
      failed: byStatus.FAILED,
      failureRate: terminalFailureRate(byStatus.SENT, byStatus.FAILED),
    },
    staleSending: {
      count: staleSendingCount,
      thresholdMinutes: STALE_SENDING_AFTER_MINUTES,
      cutoff: staleBefore.toISOString(),
    },
    optOut: {
      eligibleMembers,
      lifecycleMuted: {
        count: lifecycleMutedCount,
        rate: rateOrNull(lifecycleMutedCount, eligibleMembers),
      },
      emailBroadcastOptOut: {
        count: emailBroadcastOptOutCount,
        rate: rateOrNull(emailBroadcastOptOutCount, eligibleMembers),
      },
    },
    runs,
  };
}
