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
//   * FAIL CLOSED. A negative holder balance, or escrow money the
//     per-holder ledger cannot account for, means the day's snapshot is
//     NOT written. The previous snapshot stays published. The job logs a
//     structured anomaly and fails so the queue and its alerting see it.
//   * AGGREGATE ONLY. A snapshot row identifies nobody.
//   * THRESHOLD PER STATISTIC. A statistic below its threshold is not
//     published at all: the row stores NULL (not a misleading zero), the web
//     hides it, and a message falls back to describing the mechanism instead
//     of quoting a number.
//   * COARSE BUCKETS FOR MONEY. An ETB amount is rounded DOWN, so a published
//     figure cannot be used to reconstruct one person's payment.
//   * DATED. Every published figure carries the moment the ledger was true.
//   * AT MOST ONE SNAPSHOT PER STATISTIC PER DAY. A Redis single-flight lock
//     keeps two workers from computing the same day at once.
//   * A STALE FIGURE IS NOT PUBLISHED. A snapshot older than three days is
//     hidden rather than presented as current.
//
// See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
// ==========================================================================

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { eligibleMemberWhere } from "../engagement/eligibility.js";
import { CHART_OF_ACCOUNTS } from "../../modules/finance/ledger.service.js";
import { redis } from "../redis.js";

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
  /**
   * The exact definition shown next to the figure. It is part of the
   * catalogue so the answer cannot drift away from what is counted.
   */
  definition: string;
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
      definition:
        "Money currently held in escrow for milestones whose client and freelancer are both members in good standing. Milestones involving staff, demo, test, guest or suspended accounts are excluded.",
    },
    {
      key: "refunds_processed",
      unit: "ETB",
      minValue: env.PROOF_STATS_REFUNDS_MIN_ETB * 100,
      bucket: env.PROOF_STATS_ETB_BUCKET_ETB * 100,
      definition:
        "Money returned to clients after a dispute, for milestones whose client and freelancer are both members in good standing.",
    },
    {
      key: "milestones_completed",
      unit: "COUNT",
      minValue: env.PROOF_STATS_COMPLETED_MIN,
      bucket: 1,
      definition:
        "Milestones fully released to the freelancer: the released amount equals the funded amount and no part was refunded.",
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

// === STALENESS AND CACHE =================================================

/**
 * A snapshot older than this is not presented as current. The daily job is
 * expected to run every day; three missed days is an outage, not a rounding
 * difference, and showing the last known figure as "now" would mislead the
 * reader.
 */
export const PROOF_STATS_STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** The published figures are cached briefly; the daily snapshot is the source. */
export const PROOF_STATS_CACHE_TTL_SECONDS = 60;

const PUBLISHED_CACHE_KEY = "proof:stats:published:v1";
const LAST_SUCCESS_KEY = "proof:stats:last-success";
const SNAPSHOT_LOCK_PREFIX = "proof:stats:snapshot-lock:";
// Long enough for the 60-second snapshot transaction and a queue retry, short
// enough that a worker crash cannot block the whole day's snapshot. The
// (statKey, snapshotDate) unique key remains the real duplicate guard.
const SNAPSHOT_LOCK_TTL_MS = 15 * 60 * 1000;

/** Removes the short-lived read cache (called after a snapshot is written). */
export async function invalidateProofStatsCache(): Promise<void> {
  try {
    await redis.del(PUBLISHED_CACHE_KEY);
  } catch (error) {
    logger.warn({ err: error }, "Proof stat cache could not be invalidated");
  }
}

/**
 * The moment the last successful snapshot finished, or null when there has
 * never been one (or Redis is unavailable). Ops uses this to distinguish
 * "no statistics yet" from "the job stopped running".
 */
export async function getProofStatsLastSuccess(): Promise<string | null> {
  try {
    return await redis.get(LAST_SUCCESS_KEY);
  } catch (error) {
    logger.warn({ err: error }, "Proof stat last-success timestamp unavailable");
    return null;
  }
}

// === THE PUBLISHED SHAPE =================================================

export interface PublishedProofStat {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** The publishable value. For ETB this is minor units, already bucketed. */
  value: number;
  /** A ready-to-render figure, e.g. "ETB 500,000". */
  displayValue: string;
  /** Exactly what was counted, from the catalogue. */
  definition: string;
  /** When the ledger was true. */
  asOf: string;
}

export interface ProofStatsResult {
  stats: PublishedProofStat[];
  /** When the underlying snapshot was taken, for the "as of" line. */
  asOf: string | null;
}

// === FAIL-CLOSED ANOMALIES ===============================================

export type ProofStatsAnomalyCode =
  | "NEGATIVE_HELD"
  | "NEGATIVE_REFUNDED"
  | "ESCROW_RECONCILIATION_DRIFT"
  | "ESCROW_REFERENCE_TYPE_UNKNOWN"
  | "ESCROW_REFERENCE_NOT_A_HOLDER";

export interface ProofStatsAnomaly {
  code: ProofStatsAnomalyCode;
  message: string;
  detail: Record<string, unknown>;
}

/**
 * The ledger cannot be published. Callers must not write a snapshot: the
 * previous day's figures stay, and the job fails loudly.
 */
export class ProofStatsAnomalyError extends Error {
  readonly anomalies: ProofStatsAnomaly[];

  constructor(anomalies: ProofStatsAnomaly[]) {
    super(
      `Proof statistics are not publishable: ${anomalies
        .map((entry) => entry.code)
        .join(", ")}`,
    );
    this.name = "ProofStatsAnomalyError";
    this.anomalies = anomalies;
  }
}

// === COMPUTATION ========================================================

/** The journal types that move money in and out of the escrow pool. */
const ESCROW_REFERENCE_TYPES = [
  "ESCROW_FUND",
  "MILESTONE_RELEASE",
  "DISPUTE_REFUND",
] as const;

type EscrowReferenceType = (typeof ESCROW_REFERENCE_TYPES)[number];

function isEscrowReferenceType(value: string): value is EscrowReferenceType {
  return (ESCROW_REFERENCE_TYPES as readonly string[]).includes(value);
}

/** How many escrow-holder ids are asked for at once. */
const HOLDER_ID_CHUNK = 500;

/**
 * One escrow holder's movement through the pool. A holder is a milestone or a
 * gig order: both fund, release and refund through the same three journal
 * types and the same `2000-LIABILITY-ESCROW` account. The published figures
 * are milestone-only, but the pool can only be reconciled if every holder is
 * summed.
 */
interface EscrowHolderTotals {
  /** Money put into escrow for this holder. */
  fundedMinor: number;
  /** Money released from escrow to the freelancer. */
  releasedMinor: number;
  /** Money refunded from escrow to the client. */
  refundedMinor: number;
  /** funded - released - refunded. Negative means the ledger disagrees. */
  heldMinor: number;
}

/**
 * The ids of milestones whose money may be published: BOTH parties are real
 * members. A milestone whose client is a staff account, a seeded demo
 * identity or an automated test address is excluded even if the other party
 * is a real freelancer: the conservative direction is the one that cannot
 * put a test transaction into a published figure.
 */
async function eligibleMilestoneIds(
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  const rows = await tx.milestone.findMany({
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
 * Reads every escrow holder and the escrow journals that name one.
 *
 * A holder is a milestone or a gig order. The reconciliation is deliberately
 * over ALL holders, not only the eligible milestones: the pool balance covers
 * every journal, so a per-holder sum that silently dropped staff/demo
 * milestones or gig orders would never balance. Eligibility is applied later,
 * only to the published figures, which stay milestone-only.
 */
async function readEscrowLedger(
  tx: Prisma.TransactionClient,
  escrowAccountId: string,
) {
  const [allMilestones, allGigOrders, escrowJournals] = await Promise.all([
    tx.milestone.findMany({ select: { id: true } }),
    tx.gigOrder.findMany({ select: { id: true } }),
    tx.ledgerJournal.findMany({
      where: { entries: { some: { accountId: escrowAccountId } } },
      select: { id: true, referenceType: true, referenceId: true },
    }),
  ]);

  const holderIds = [
    ...allMilestones.map((row) => row.id),
    ...allGigOrders.map((row) => row.id),
  ];
  const holderIdSet = new Set(holderIds);
  const anomalies: ProofStatsAnomaly[] = [];

  for (const journal of escrowJournals) {
    if (!isEscrowReferenceType(journal.referenceType)) {
      anomalies.push({
        code: "ESCROW_REFERENCE_TYPE_UNKNOWN",
        message:
          "An escrow-pool journal uses a reference type the proof statistics cannot account for.",
        detail: {
          journalId: journal.id,
          referenceType: journal.referenceType,
          referenceId: journal.referenceId,
        },
      });
      continue;
    }
    if (!journal.referenceId || !holderIdSet.has(journal.referenceId)) {
      anomalies.push({
        code: "ESCROW_REFERENCE_NOT_A_HOLDER",
        message:
          "An escrow-pool journal does not reference an existing milestone or gig order.",
        detail: {
          journalId: journal.id,
          referenceType: journal.referenceType,
          referenceId: journal.referenceId,
        },
      });
    }
  }

  return { holderIds, anomalies };
}

/**
 * Sums the escrow-pool movement for every holder.
 *
 * The ledger is the only source. A holder that was funded before the ledger
 * existed, or whose journal was never posted, contributes nothing — which is
 * the honest answer, because there is no record to point at.
 */
async function ledgerTotalsForHolders(
  tx: Prisma.TransactionClient,
  holderIds: string[],
  escrowAccountId: string,
): Promise<Map<string, EscrowHolderTotals>> {
  const totals = new Map<string, EscrowHolderTotals>();

  const ensure = (id: string): EscrowHolderTotals => {
    let entry = totals.get(id);
    if (!entry) {
      entry = {
        fundedMinor: 0,
        releasedMinor: 0,
        refundedMinor: 0,
        heldMinor: 0,
      };
      totals.set(id, entry);
    }
    return entry;
  };

  for (let offset = 0; offset < holderIds.length; offset += HOLDER_ID_CHUNK) {
    const chunk = holderIds.slice(offset, offset + HOLDER_ID_CHUNK);

    const journals = await tx.ledgerJournal.findMany({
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
          const movement = line.creditMinor - line.debitMinor;
          entry.fundedMinor += movement;
          entry.heldMinor += movement;
        } else if (journal.referenceType === "MILESTONE_RELEASE") {
          const movement = line.debitMinor - line.creditMinor;
          entry.releasedMinor += movement;
          entry.heldMinor -= movement;
        } else if (journal.referenceType === "DISPUTE_REFUND") {
          const movement = line.debitMinor - line.creditMinor;
          entry.refundedMinor += movement;
          entry.heldMinor -= movement;
        }
      }
    }
  }

  return totals;
}

/** The escrow pool's balance, read from the entries rather than a cache. */
async function escrowPoolBalance(
  tx: Prisma.TransactionClient,
  escrowAccountId: string,
): Promise<number> {
  const aggregate = await tx.ledgerEntry.aggregate({
    where: { accountId: escrowAccountId },
    _sum: { debitMinor: true, creditMinor: true },
  });
  return (aggregate._sum.creditMinor ?? 0) - (aggregate._sum.debitMinor ?? 0);
}

export interface ComputedProofStat {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** The exact computed value, in minor units for ETB. */
  rawValue: number;
}

export interface ProofStatWrite {
  key: ProofStatKey;
  unit: ProofStatUnit;
  /** NULL means withheld (below threshold); never a fabricated zero. */
  value: number | null;
  rawValue: number;
}

/**
 * Maps computed values to the rows a snapshot stores. Kept pure so the
 * "withheld is NULL, not 0" rule can be tested without a database.
 */
export function snapshotWritesFor(
  computed: ComputedProofStat[],
  catalogue: ProofStatDefinition[] = proofStatCatalogue(),
): ProofStatWrite[] {
  const computedByKey = new Map(computed.map((entry) => [entry.key, entry]));
  const writes: ProofStatWrite[] = [];

  for (const definition of catalogue) {
    const value = computedByKey.get(definition.key);
    if (!value) continue;
    writes.push({
      key: definition.key,
      unit: definition.unit,
      value: publishableValue(value.rawValue, definition),
      rawValue: value.rawValue,
    });
  }

  return writes;
}

/**
 * Computes the exact value of every statistic from the ledger.
 *
 * Read inside one REPEATABLE READ transaction: the pool balance, the
 * milestones and their journals are one consistent picture, not three reads
 * that can straddle a posting. This is the expensive half; it runs once a
 * day (and in the snapshot transaction), never per request.
 */
export async function computeProofStats(): Promise<ComputedProofStat[]> {
  return prisma.$transaction(
    (tx) => computeProofStatsInTransaction(tx),
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 10_000,
      timeout: 60_000,
    },
  );
}

async function computeProofStatsInTransaction(
  tx: Prisma.TransactionClient,
): Promise<ComputedProofStat[]> {
  const escrowAccount = await tx.ledgerAccount.findUnique({
    where: { code: CHART_OF_ACCOUNTS.LIABILITY_ESCROW_POOL.code },
    select: { id: true },
  });

  // No escrow account means no escrow has ever been journaled. That is a
  // genuine zero, not an error: the statistics are simply below threshold.
  if (!escrowAccount) {
    return [
      { key: "escrow_held", unit: "ETB", rawValue: 0 },
      { key: "refunds_processed", unit: "ETB", rawValue: 0 },
      { key: "milestones_completed", unit: "COUNT", rawValue: 0 },
    ];
  }

  const [{ holderIds, anomalies }, eligibleIds] = await Promise.all([
    readEscrowLedger(tx, escrowAccount.id),
    eligibleMilestoneIds(tx),
  ]);

  const totals = await ledgerTotalsForHolders(
    tx,
    holderIds,
    escrowAccount.id,
  );

  for (const [holderId, entry] of totals) {
    if (entry.heldMinor < 0) {
      anomalies.push({
        code: "NEGATIVE_HELD",
        message:
          "An escrow holder carries a negative balance; the ledger is internally inconsistent.",
        detail: {
          holderId,
          fundedMinor: entry.fundedMinor,
          releasedMinor: entry.releasedMinor,
          refundedMinor: entry.refundedMinor,
          heldMinor: entry.heldMinor,
        },
      });
    }
    if (entry.refundedMinor < 0) {
      anomalies.push({
        code: "NEGATIVE_REFUNDED",
        message:
          "An escrow holder records a negative refunded amount; the ledger is internally inconsistent.",
        detail: {
          holderId,
          refundedMinor: entry.refundedMinor,
        },
      });
    }
  }

  // The per-holder sum (ineligible milestones and gig orders included) must
  // equal the pool balance. A difference means escrow money exists that no
  // holder accounts for: an unknown journal type, a deleted milestone/order
  // or a manual posting. Publishing a "held" figure from such a ledger would
  // hide it. The published figure itself stays milestone-only.
  const allHeldMinor = [...totals.values()].reduce(
    (sum, entry) => sum + entry.heldMinor,
    0,
  );
  const poolBalanceMinor = await escrowPoolBalance(tx, escrowAccount.id);

  if (allHeldMinor !== poolBalanceMinor) {
    anomalies.push({
      code: "ESCROW_RECONCILIATION_DRIFT",
      message:
        "The per-holder escrow total does not equal the escrow pool balance.",
      detail: {
        perHolderHeldMinor: allHeldMinor,
        escrowPoolBalanceMinor: poolBalanceMinor,
        differenceMinor: poolBalanceMinor - allHeldMinor,
      },
    });
  }

  if (anomalies.length > 0) {
    throw new ProofStatsAnomalyError(anomalies);
  }

  const eligibleIdSet = new Set(eligibleIds);
  let heldMinor = 0;
  let refundedMinor = 0;
  let completedCount = 0;

  for (const milestoneId of eligibleIdSet) {
    const entry = totals.get(milestoneId);
    if (!entry) continue;

    heldMinor += entry.heldMinor;
    refundedMinor += entry.refundedMinor;

    // "Completed" means the milestone was fully released and nothing was
    // refunded. A release of any size is not enough: a 2M release on a 6M
    // milestone is a partial payment, not a completed milestone.
    if (
      entry.fundedMinor > 0 &&
      entry.releasedMinor === entry.fundedMinor &&
      entry.refundedMinor === 0
    ) {
      completedCount += 1;
    }
  }

  return [
    { key: "escrow_held", unit: "ETB", rawValue: heldMinor },
    { key: "refunds_processed", unit: "ETB", rawValue: refundedMinor },
    { key: "milestones_completed", unit: "COUNT", rawValue: completedCount },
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
  /** False when the job could not read or publish the ledger. */
  ok: boolean;
  /** True when another worker already held the day's single-flight lock. */
  skipped: boolean;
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
  /** Present when ok is false because the ledger failed closed. */
  anomalies?: ProofStatsAnomaly[];
  /** The previous successful snapshot time, when known. */
  lastSuccessAt?: string | null;
}

async function acquireSnapshotLock(
  snapshotDate: Date,
): Promise<{ acquired: boolean; token: string; key: string }> {
  const key = `${SNAPSHOT_LOCK_PREFIX}${snapshotDate.toISOString().slice(0, 10)}`;
  const token = randomUUID();

  try {
    const result = await redis.set(
      key,
      token,
      "PX",
      SNAPSHOT_LOCK_TTL_MS,
      "NX",
    );
    return { acquired: result === "OK", token, key };
  } catch (error) {
    // Redis is a throttle, not the source of truth. Without it, the unique
    // (statKey, snapshotDate) key still prevents duplicate rows; proceed
    // rather than skip a day's snapshot because the cache is down.
    logger.warn(
      { err: error, lockKey: key },
      "Proof stat lock unavailable; continuing without single-flight",
    );
    return { acquired: true, token, key };
  }
}

async function releaseSnapshotLock(key: string, token: string): Promise<void> {
  try {
    await redis.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      1,
      key,
      token,
    );
  } catch (error) {
    logger.warn({ err: error, lockKey: key }, "Proof stat lock could not be released");
  }
}

/**
 * Writes the daily snapshot.
 *
 * One transaction computes and writes: either every statistic for the day is
 * stored from one consistent ledger read, or nothing is. A negative balance
 * or an unreconciled pool aborts the write and leaves the previous snapshot
 * untouched.
 */
export async function snapshotProofStats(
  now: Date = new Date(),
): Promise<ProofStatSnapshotSummary> {
  const snapshotDate = snapshotDateFor(now);
  const catalogue = proofStatCatalogue();
  const lock = await acquireSnapshotLock(snapshotDate);

  if (!lock.acquired) {
    logger.info(
      { snapshotDate: snapshotDate.toISOString() },
      "Proof stat snapshot already running; skipping",
    );
    return {
      ok: true,
      skipped: true,
      stats: [],
      snapshotDate: snapshotDate.toISOString(),
      errors: 0,
      lastSuccessAt: await getProofStatsLastSuccess(),
    };
  }

  try {
    const written = await prisma.$transaction(
      async (tx) => {
        const computed = await computeProofStatsInTransaction(tx);
        const writes = snapshotWritesFor(computed, catalogue);

        for (const write of writes) {
          await tx.proofStatSnapshot.upsert({
            where: {
              statKey_snapshotDate: {
                statKey: write.key,
                snapshotDate,
              },
            },
            create: {
              statKey: write.key,
              unit: write.unit,
              // NULL, not 0: "withheld" and "zero" are different statements.
              value: write.value,
              rawValue: write.rawValue,
              asOf: now,
              snapshotDate,
            },
            update: {
              unit: write.unit,
              value: write.value,
              rawValue: write.rawValue,
              asOf: now,
            },
          });
        }

        return writes.map((write) => ({
          key: write.key,
          unit: write.unit,
          rawValue: write.rawValue,
          publishedValue: write.value,
        }));
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 10_000,
        timeout: 60_000,
      },
    );

    await invalidateProofStatsCache();
    let lastSuccessAt: string | null = null;
    try {
      lastSuccessAt = now.toISOString();
      await redis.set(LAST_SUCCESS_KEY, lastSuccessAt);
    } catch (error) {
      logger.warn({ err: error }, "Proof stat last-success timestamp could not be stored");
      lastSuccessAt = null;
    }

    logger.info(
      { snapshotDate: snapshotDate.toISOString(), stats: written },
      "Proof stat snapshot written",
    );

    return {
      ok: true,
      skipped: false,
      stats: written,
      snapshotDate: snapshotDate.toISOString(),
      errors: 0,
      lastSuccessAt,
    };
  } catch (error) {
    if (error instanceof ProofStatsAnomalyError) {
      logger.error(
        {
          alert: "proof-stats-anomaly",
          snapshotDate: snapshotDate.toISOString(),
          anomalies: error.anomalies,
        },
        "Proof stat snapshot refused: the ledger is not publishable",
      );
      return {
        ok: false,
        skipped: false,
        stats: [],
        snapshotDate: snapshotDate.toISOString(),
        errors: error.anomalies.length,
        anomalies: error.anomalies,
        lastSuccessAt: await getProofStatsLastSuccess(),
      };
    }

    logger.error(
      {
        alert: "proof-stats-snapshot-failed",
        err: error,
        snapshotDate: snapshotDate.toISOString(),
      },
      "Proof stat snapshot could not read or write the ledger",
    );
    return {
      ok: false,
      skipped: false,
      stats: [],
      snapshotDate: snapshotDate.toISOString(),
      errors: 1,
      lastSuccessAt: await getProofStatsLastSuccess(),
    };
  } finally {
    await releaseSnapshotLock(lock.key, lock.token);
  }
}

// === READING ============================================================

interface SnapshotRow {
  statKey: string;
  unit: string;
  value: number | null;
  rawValue: number;
  asOf: Date;
}

/**
 * The statistics that may be published right now.
 *
 * DISTINCT ON reads one row per statistic instead of loading every snapshot
 * ever written. The result is cached for a minute; a snapshot invalidates it.
 * A row older than three days is hidden: a stale figure is not presented as
 * current.
 */
export async function getPublishedProofStats(
  now: Date = new Date(),
): Promise<ProofStatsResult> {
  try {
    const cached = await redis.get(PUBLISHED_CACHE_KEY);
    if (cached) {
      return JSON.parse(cached) as ProofStatsResult;
    }
  } catch (error) {
    logger.warn({ err: error }, "Proof stat cache unavailable; reading the database");
  }

  const catalogue = proofStatCatalogue();
  const keys = catalogue.map((entry) => entry.key);

  const rows = await prisma.$queryRaw<SnapshotRow[]>(Prisma.sql`
    SELECT DISTINCT ON ("statKey")
      "statKey", "unit", "value", "rawValue", "asOf"
    FROM "ProofStatSnapshot"
    WHERE "statKey" IN (${Prisma.join(keys)})
      AND "asOf" <= ${now}
    ORDER BY "statKey", "asOf" DESC
  `);

  const stats: PublishedProofStat[] = [];
  let asOf: string | null = null;

  for (const definition of catalogue) {
    const row = rows.find((entry) => entry.statKey === definition.key);
    if (!row) continue;

    // A NULL value was withheld at snapshot time; it is not a zero.
    if (row.value === null) continue;

    const age = now.getTime() - new Date(row.asOf).getTime();
    if (age > PROOF_STATS_STALE_AFTER_MS) continue;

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
      definition: definition.definition,
      asOf: new Date(row.asOf).toISOString(),
    });

    if (!asOf || new Date(row.asOf).toISOString() < asOf) {
      asOf = new Date(row.asOf).toISOString();
    }
  }

  const result: ProofStatsResult = { stats, asOf };

  try {
    await redis.set(
      PUBLISHED_CACHE_KEY,
      JSON.stringify(result),
      "EX",
      PROOF_STATS_CACHE_TTL_SECONDS,
    );
  } catch (error) {
    logger.warn({ err: error }, "Proof stat result could not be cached");
  }

  return result;
}

/**
 * One published statistic, or null when it is below its threshold or stale.
 *
 * The message surfaces use this: a number when there is a number, and a
 * mechanism-based sentence when there is not.
 */
export async function getPublishedProofStat(
  key: ProofStatKey,
  now: Date = new Date(),
): Promise<PublishedProofStat | null> {
  const result = await getPublishedProofStats(now);
  return result.stats.find((stat) => stat.key === key) ?? null;
}
