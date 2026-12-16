// === PROOF STATISTICS =====================================================
//
// The ONE service that may produce a publishable number about the platform.
//
// WHAT THIS IS
// A proof statistic is a fact about how the platform is actually behaving:
// money currently held in escrow, money refunded to clients, milestones
// completed and paid out. It is computed from the double-entry ledger, so
// every figure has a source that can be audited, and it is aggregate-only: no
// member id, no name, no transaction reference, no amount that identifies a
// single payment.
//
// WHAT THIS IS NOT
// It is not a marketing counter, and nothing here can be edited by hand.
// There is no member count, no testimonial, no satisfaction score, no
// earnings figure, no success rate and no "money saved" claim. Those stay
// unsourced on purpose — see the unsourceable-numbers list in
// docs/ENGAGEMENT_RETENTION.md.
//
// THE RULES THIS SERVICE ENFORCES
//   * ONE source. Every publishable number comes from here. There is no
//     second code path that can produce a different version of the same
//     statistic.
//   * REAL MEMBERS ONLY. Staff, demo/seed accounts, automated test
//     addresses, guest contacts and suspended accounts are excluded before
//     anything is counted.
//   * AGGREGATE ONLY. A snapshot row identifies nobody.
//   * THRESHOLD PER STATISTIC. A statistic below its threshold is not
//     published at all: the web hides it, and a message falls back to
//     describing the mechanism instead of quoting a number.
//   * COARSE BUCKETS FOR MONEY. An ETB amount is rounded DOWN, so a published
//     figure cannot be used to reconstruct one person's payment.
//   * DATED. Every published figure carries the moment the ledger was true.
//   * AT MOST ONE SNAPSHOT PER STATISTIC PER DAY.
//
// See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
// ==========================================================================

import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { eligibleMemberWhere } from "../engagement/eligibility.js";
import { CHART_OF_ACCOUNTS } from "../../modules/finance/ledger.service.js";

// === THE CATALOGUE =======================================================

export type ProofStatKey =
  | "escrow_held"
  | "refunds_processed"
  | "milestones_completed";

export type ProofStatUnit = "ETB" | "COUNT";

export interface ProofStatDefinition {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** The minimum exact value before the statistic may be published at all. */
  minValue: number;
  /**
   * Money is rounded DOWN to a multiple of this. Counts are exact, so their
   * bucket is 1.
   */
  bucket: number;
}

/**
 * The published statistics, with the thresholds that gate them.
 *
 * The thresholds are deliberately high. A statistic is only interesting when
 * it says something about a platform with real activity behind it, and a
 * number drawn from three test transactions is not proof of anything.
 */
export function proofStatCatalogue(): ProofStatDefinition[] {
  return [
    {
      key: "escrow_held",
      unit: "ETB",
      minValue: env.PROOF_STATS_ESCROW_HELD_MIN_ETB * 100,
      bucket: env.PROOF_STATS_ETB_BUCKET_ETB * 100,
    },
    {
      key: "refunds_processed",
      unit: "ETB",
      minValue: env.PROOF_STATS_REFUNDS_MIN_ETB * 100,
      bucket: env.PROOF_STATS_ETB_BUCKET_ETB * 100,
    },
    {
      key: "milestones_completed",
      unit: "COUNT",
      minValue: env.PROOF_STATS_COMPLETED_MIN,
      bucket: 1,
    },
  ];
}

export function proofStatDefinition(
  key: ProofStatKey,
): ProofStatDefinition | null {
  return proofStatCatalogue().find((entry) => entry.key === key) ?? null;
}

// === PURE HELPERS ========================================================

/**
 * Rounds a value DOWN to a coarse bucket.
 *
 * Rounding down (never up) is the point: the published figure is always at
 * or below the truth, so a reader can never infer an amount that is larger
 * than the money actually involved.
 */
export function bucketDown(value: number, bucket: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(bucket) || bucket <= 1) return Math.floor(value);
  return Math.floor(value / bucket) * bucket;
}

/** Whether an exact value clears the statistic's publication threshold. */
export function passesThreshold(value: number, definition: ProofStatDefinition): boolean {
  return Number.isFinite(value) && value >= definition.minValue;
}

/**
 * The publishable value of one statistic.
 *
 * A statistic that does not clear its threshold publishes as `null`: it is
 * not rounded, not partially shown and not replaced by a smaller claim. The
 * surface hides it.
 */
export function publishableValue(
  rawValue: number,
  definition: ProofStatDefinition,
): number | null {
  if (!passesThreshold(rawValue, definition)) return null;
  const bucketed = bucketDown(rawValue, definition.bucket);
  return bucketed > 0 ? bucketed : null;
}

/** Formats an ETB amount in minor units as a plain, readable figure. */
export function formatProofAmount(minor: number): string {
  const etb = Math.floor(minor / 100);
  return `ETB ${etb.toLocaleString("en-US")}`;
}

/** Formats a count. */
export function formatProofCount(count: number): string {
  return Math.floor(count).toLocaleString("en-US");
}

// === THE PUBLISHED SHAPE =================================================

export interface PublishedProofStat {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** The publishable value. For ETB this is minor units, already bucketed. */
  value: number;
  /** A ready-to-render figure, e.g. "ETB 500,000". */
  displayValue: string;
  /** When the ledger was true. */
  asOf: string;
}

export interface ProofStatsResult {
  stats: PublishedProofStat[];
  /** When the underlying snapshot was taken, for the "as of" line. */
  asOf: string | null;
}

// === COMPUTATION ========================================================

/** The journal types that move money in and out of the escrow pool. */
const ESCROW_REFERENCE_TYPES = [
  "ESCROW_FUND",
  "MILESTONE_RELEASE",
  "DISPUTE_REFUND",
] as const;

/** How many milestone ids are asked for at once. */
const MILESTONE_ID_CHUNK = 500;

interface MilestoneLedgerTotals {
  /** Money currently in the escrow pool for this milestone. */
  heldMinor: number;
  /** Money refunded to the client for this milestone. */
  refundedMinor: number;
  /** True when the milestone was released to the freelancer. */
  released: boolean;
}

/**
 * The milestones whose money may be counted.
 *
 * A milestone counts only when BOTH of its parties are real members. A
 * milestone whose client is a staff account, a seeded demo identity or an
 * automated test address is excluded even if the other party is a real
 * freelancer: the conservative direction is the one that cannot put a test
 * transaction into a published figure.
 */
async function eligibleMilestoneIds(): Promise<string[]> {
  const rows = await prisma.milestone.findMany({
    where: {
      contract: {
        AND: [
          { client: eligibleMemberWhere() },
          { freelancer: eligibleMemberWhere() },
        ],
      },
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

/**
 * Sums the escrow-pool movement for a set of milestones.
 *
 * The ledger is the only source. A milestone that was funded before the
 * ledger existed, or whose journal was never posted, contributes nothing —
 * which is the honest answer, because there is no record to point at.
 */
async function ledgerTotalsForMilestones(
  milestoneIds: string[],
  escrowAccountId: string,
): Promise<Map<string, MilestoneLedgerTotals>> {
  const totals = new Map<string, MilestoneLedgerTotals>();

  const ensure = (id: string): MilestoneLedgerTotals => {
    let entry = totals.get(id);
    if (!entry) {
      entry = { heldMinor: 0, refundedMinor: 0, released: false };
      totals.set(id, entry);
    }
    return entry;
  };

  for (let offset = 0; offset < milestoneIds.length; offset += MILESTONE_ID_CHUNK) {
    const chunk = milestoneIds.slice(offset, offset + MILESTONE_ID_CHUNK);

    const journals = await prisma.ledgerJournal.findMany({
      where: {
        referenceType: { in: [...ESCROW_REFERENCE_TYPES] },
        referenceId: { in: chunk },
        entries: { some: { accountId: escrowAccountId } },
      },
      select: {
        referenceType: true,
        referenceId: true,
        entries: {
          where: { accountId: escrowAccountId },
          select: { debitMinor: true, creditMinor: true },
        },
      },
    });

    for (const journal of journals) {
      if (!journal.referenceId) continue;
      const entry = ensure(journal.referenceId);

      for (const line of journal.entries) {
        if (journal.referenceType === "ESCROW_FUND") {
          entry.heldMinor += line.creditMinor - line.debitMinor;
        } else if (journal.referenceType === "MILESTONE_RELEASE") {
          entry.heldMinor -= line.debitMinor - line.creditMinor;
          if (line.debitMinor > 0) entry.released = true;
        } else if (journal.referenceType === "DISPUTE_REFUND") {
          entry.heldMinor -= line.debitMinor - line.creditMinor;
          entry.refundedMinor += line.debitMinor - line.creditMinor;
        }
      }
    }
  }

  return totals;
}

export interface ComputedProofStat {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** The exact computed value, in minor units for ETB. */
  rawValue: number;
}

/**
 * Computes the exact value of every statistic from the ledger.
 *
 * This is the expensive half: it reads the escrow movement of every eligible
 * milestone. It runs once a day, in the snapshot job, and nowhere else.
 */
export async function computeProofStats(): Promise<ComputedProofStat[]> {
  const escrowAccount = await prisma.ledgerAccount.findUnique({
    where: { code: CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code },
    select: { id: true },
  });

  const milestoneIds = await eligibleMilestoneIds();

  // No escrow account means no escrow has ever been journaled. That is a
  // genuine zero, not an error: the statistics are simply below threshold.
  const totals = escrowAccount
    ? await ledgerTotalsForMilestones(milestoneIds, escrowAccount.id)
    : new Map<string, MilestoneLedgerTotals>();

  let heldMinor = 0;
  let refundedMinor = 0;
  let releasedCount = 0;

  for (const entry of totals.values()) {
    // A milestone can never hold a negative amount: an over-refund is a
    // bookkeeping fault, and publishing a negative escrow balance would be
    // nonsense. The exact value stays in the audit trail.
    heldMinor += Math.max(0, entry.heldMinor);
    refundedMinor += Math.max(0, entry.refundedMinor);
    if (entry.released) releasedCount += 1;
  }

  return [
    { key: "escrow_held", unit: "ETB", rawValue: heldMinor },
    { key: "refunds_processed", unit: "ETB", rawValue: refundedMinor },
    { key: "milestones_completed", unit: "COUNT", rawValue: releasedCount },
  ];
}

// === THE SNAPSHOT ========================================================

/** The UTC day a snapshot belongs to. */
export function snapshotDateFor(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
}

export interface ProofStatSnapshotSummary {
  /** False when the job could not read the ledger. */
  ok: boolean;
  /** One entry per statistic, with the value that was stored. */
  stats: Array<{
    key: ProofStatKey;
    unit: ProofStatUnit;
    rawValue: number;
    /** The publishable value, or null when it is below threshold. */
    publishedValue: number | null;
  }>;
  /** The day the snapshot belongs to. */
  snapshotDate: string;
  errors: number;
}

/**
 * Writes the daily snapshot.
 *
 * One row per statistic per day. Re-running the job on the same day updates
 * that day's rows instead of adding a second, near-identical set — so a
 * retried job, a manual re-run and the scheduled run all agree.
 */
export async function snapshotProofStats(
  now: Date = new Date(),
): Promise<ProofStatSnapshotSummary> {
  const snapshotDate = snapshotDateFor(now);
  const catalogue = proofStatCatalogue();

  let computed: ComputedProofStat[];
  try {
    computed = await computeProofStats();
  } catch (error) {
    logger.error({ err: error }, "Proof stat snapshot could not read the ledger");
    return {
      ok: false,
      stats: [],
      snapshotDate: snapshotDate.toISOString(),
      errors: 1,
    };
  }

  const computedByKey = new Map(computed.map((entry) => [entry.key, entry]));
  const stats: ProofStatSnapshotSummary["stats"] = [];
  let errors = 0;

  for (const definition of catalogue) {
    const value = computedByKey.get(definition.key);
    if (!value) continue;

    const publishedValue = publishableValue(value.rawValue, definition);

    try {
      await prisma.proofStatSnapshot.upsert({
        where: {
          statKey_snapshotDate: {
            statKey: definition.key,
            snapshotDate,
          },
        },
        create: {
          statKey: definition.key,
          unit: definition.unit,
          value: publishedValue ?? 0,
          rawValue: value.rawValue,
          asOf: now,
          snapshotDate,
        },
        update: {
          unit: definition.unit,
          value: publishedValue ?? 0,
          rawValue: value.rawValue,
          asOf: now,
        },
      });
    } catch (error) {
      errors += 1;
      logger.error(
        { err: error, statKey: definition.key },
        "Proof stat snapshot could not be stored",
      );
    }

    stats.push({
      key: definition.key,
      unit: definition.unit,
      rawValue: value.rawValue,
      publishedValue,
    });
  }

  logger.info(
    { snapshotDate: snapshotDate.toISOString(), stats, errors },
    "Proof stat snapshot written",
  );

  return {
    ok: errors === 0,
    stats,
    snapshotDate: snapshotDate.toISOString(),
    errors,
  };
}

// === READING ============================================================

/**
 * The statistics that may be published right now.
 *
 * A statistic appears only when its LATEST snapshot cleared its threshold.
 * The published value is the bucketed one; the exact value is never returned.
 */
export async function getPublishedProofStats(): Promise<ProofStatsResult> {
  const catalogue = proofStatCatalogue();
  const keys = catalogue.map((entry) => entry.key);

  const rows = await prisma.proofStatSnapshot.findMany({
    where: { statKey: { in: keys } },
    orderBy: { asOf: "desc" },
    select: {
      statKey: true,
      unit: true,
      value: true,
      rawValue: true,
      asOf: true,
    },
  });

  const latestByKey = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!latestByKey.has(row.statKey)) latestByKey.set(row.statKey, row);
  }

  const stats: PublishedProofStat[] = [];
  let asOf: string | null = null;

  for (const definition of catalogue) {
    const row = latestByKey.get(definition.key);
    if (!row) continue;

    // The threshold is checked against the exact value that was computed, so
    // a later snapshot that fell below the threshold hides the statistic
    // again rather than leaving a stale figure on screen.
    if (!passesThreshold(row.rawValue, definition)) continue;

    const value = publishableValue(row.rawValue, definition);
    if (value === null) continue;

    stats.push({
      key: definition.key,
      unit: definition.unit,
      value,
      displayValue:
        definition.unit === "ETB"
          ? formatProofAmount(value)
          : formatProofCount(value),
      asOf: row.asOf.toISOString(),
    });

    if (!asOf || row.asOf.toISOString() < asOf) asOf = row.asOf.toISOString();
  }

  return { stats, asOf };
}

/**
 * One published statistic, or null when it is below its threshold.
 *
 * The message surfaces use this: a number when there is a number, and a
 * mechanism-based sentence when there is not.
 */
export async function getPublishedProofStat(
  key: ProofStatKey,
): Promise<PublishedProofStat | null> {
  const result = await getPublishedProofStats();
  return result.stats.find((stat) => stat.key === key) ?? null;
}
