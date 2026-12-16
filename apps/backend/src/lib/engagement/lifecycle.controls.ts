// === LIFECYCLE CONTROLS ==================================================
//
// The runtime switches for lifecycle messaging live in Postgres, not in an
// environment variable, so a pause is an auditable act (who, when, why) rather
// than an invisible config edit and can be applied without a redeploy.
//
// Two switch shapes share one table:
//   * "global"                  - pauses every lifecycle channel
//   * "template:<templateKey>"  - disables one template
//
// The dispatch tick reads this table on every run through a short cache so a
// pause reaches every worker within a few seconds while still avoiding a read
// per candidate. If the read FAILS the tick refuses to send: a control plane
// that cannot be read is not evidence that sending is allowed, and a cached
// "not paused" answer is never used to mask a failed read.
//
// Transactional email is not part of this system and is never affected by
// these switches.
// ==========================================================================

import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { recordAuditEvent } from "../audit.js";
import { getLifecycleTemplate } from "./lifecycle.copy.js";

// === CONSTANTS ===========================================================

/** The one platform-wide pause row. */
export const LIFECYCLE_CONTROL_GLOBAL_KEY = "global";
/** Prefix for one disabled-template row. */
export const LIFECYCLE_CONTROL_TEMPLATE_PREFIX = "template:";
/** How long a read is reused across ticks without hitting Postgres again. */
export const LIFECYCLE_CONTROL_CACHE_TTL_MS = 5_000;

// === TYPES ===============================================================

export interface LifecycleControlRowView {
  key: string;
  disabled: boolean;
  disabledAt: Date | null;
  disabledByUserId: string | null;
  reason: string | null;
  updatedAt: Date;
}

interface LifecycleControlDbRow {
  key: string;
  disabledAt: Date | null;
  disabledByUserId: string | null;
  reason: string | null;
  updatedAt: Date;
}

export interface LifecycleControlSnapshot {
  /** False when the table could not be read; dispatch must fail closed. */
  readOk: boolean;
  globalPaused: boolean;
  disabledTemplateKeys: ReadonlySet<string>;
  rows: LifecycleControlRowView[];
  readAt: Date;
}

export class LifecycleTemplateNotFoundError extends Error {
  constructor(templateKey: string) {
    super(`Unknown lifecycle template: ${templateKey}`);
    this.name = "LifecycleTemplateNotFoundError";
  }
}

// === CACHE AND READ ======================================================

interface CachedControls {
  snapshot: LifecycleControlSnapshot;
  expiresAtMs: number;
}

let cachedControls: CachedControls | null = null;

/** Drops the short cache after a write (or in tests). */
export function clearLifecycleControlsCache(): void {
  cachedControls = null;
}

function toView(row: LifecycleControlDbRow): LifecycleControlRowView {
  return {
    key: row.key,
    disabled: row.disabledAt !== null,
    disabledAt: row.disabledAt,
    disabledByUserId: row.disabledByUserId,
    reason: row.reason,
    updatedAt: row.updatedAt,
  };
}

function buildSnapshot(
  rows: LifecycleControlDbRow[],
  readAt: Date,
): LifecycleControlSnapshot {
  const views = rows.map(toView);
  const disabledTemplateKeys = new Set<string>();
  let globalPaused = false;
  for (const row of views) {
    if (!row.disabled) continue;
    if (row.key === LIFECYCLE_CONTROL_GLOBAL_KEY) {
      globalPaused = true;
    } else if (row.key.startsWith(LIFECYCLE_CONTROL_TEMPLATE_PREFIX)) {
      disabledTemplateKeys.add(
        row.key.slice(LIFECYCLE_CONTROL_TEMPLATE_PREFIX.length),
      );
    }
  }
  return {
    readOk: true,
    globalPaused,
    disabledTemplateKeys,
    rows: views,
    readAt,
  };
}

/**
 * Reads the current runtime switches, using a short-lived cache.
 *
 * Any database failure yields `readOk: false` and clears the cache: the tick
 * must not fall back to a stale answer. The alert is logged here so every
 * caller gets the same visible signal.
 */
export async function readLifecycleControls(
  options: { now?: Date; fresh?: boolean; nowMs?: number } = {},
): Promise<LifecycleControlSnapshot> {
  const now = options.now ?? new Date();
  const nowMs = options.nowMs ?? Date.now();

  if (!options.fresh && cachedControls && nowMs < cachedControls.expiresAtMs) {
    return cachedControls.snapshot;
  }

  let rows: LifecycleControlDbRow[];
  try {
    rows = await prisma.lifecycleControl.findMany({
      select: {
        key: true,
        disabledAt: true,
        disabledByUserId: true,
        reason: true,
        updatedAt: true,
      },
      orderBy: { key: "asc" },
    });
  } catch (error) {
    cachedControls = null;
    logger.error(
      { err: error, alert: "lifecycle-control-read-failed" },
      "Lifecycle controls could not be read; lifecycle dispatch will not send",
    );
    return {
      readOk: false,
      globalPaused: false,
      disabledTemplateKeys: new Set<string>(),
      rows: [],
      readAt: now,
    };
  }

  const snapshot = buildSnapshot(rows, now);
  cachedControls = {
    snapshot,
    expiresAtMs: nowMs + LIFECYCLE_CONTROL_CACHE_TTL_MS,
  };
  return snapshot;
}

// === WRITES (AUDITED) ====================================================

function normalizeReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length < 3 || trimmed.length > 300) {
    throw new Error("A lifecycle control change needs a reason (3-300 chars)");
  }
  return trimmed;
}

async function writeLifecycleControl(params: {
  key: string;
  disabled: boolean;
  actorUserId: string;
  actorRole?: string | null;
  reason: string;
  requestId?: string;
  ipAddress?: string | null;
}): Promise<LifecycleControlRowView> {
  const reason = normalizeReason(params.reason);
  const eventType = params.disabled
    ? "LIFECYCLE_CONTROL_DISABLED"
    : "LIFECYCLE_CONTROL_ENABLED";

  const row = await prisma.$transaction(async (tx) => {
    const previous = await tx.lifecycleControl.findUnique({
      where: { key: params.key },
    });
    const disabledAt = params.disabled ? new Date() : null;

    const saved = await tx.lifecycleControl.upsert({
      where: { key: params.key },
      create: {
        key: params.key,
        disabledAt,
        disabledByUserId: params.actorUserId,
        reason,
      },
      update: {
        disabledAt,
        disabledByUserId: params.actorUserId,
        reason,
      },
    });

    // The audit row joins the transaction: if the switch write rolls back,
    // the record of it does too.
    await recordAuditEvent({
      userId: params.actorUserId,
      eventType,
      entityType: "LifecycleControl",
      entityId: params.key,
      metadata: { key: params.key, reason },
      actorRole: params.actorRole ?? null,
      previousState: {
        disabled: previous?.disabledAt != null,
        disabledAt: previous?.disabledAt?.toISOString() ?? null,
      },
      newState: {
        disabled: params.disabled,
        disabledAt: disabledAt?.toISOString() ?? null,
        disabledByUserId: params.actorUserId,
        reason,
      },
      requestId: params.requestId,
      ipAddress: params.ipAddress ?? null,
      tx,
    });

    return saved;
  });

  clearLifecycleControlsCache();
  return toView(row);
}

/** Pauses or resumes all lifecycle messaging, recording who/when/why. */
export async function setLifecycleGlobalPause(params: {
  paused: boolean;
  reason: string;
  actorUserId: string;
  actorRole?: string | null;
  requestId?: string;
  ipAddress?: string | null;
}): Promise<LifecycleControlRowView> {
  return writeLifecycleControl({
    key: LIFECYCLE_CONTROL_GLOBAL_KEY,
    disabled: params.paused,
    reason: params.reason,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
  });
}

/** Disables or re-enables one lifecycle template, recording who/when/why. */
export async function setLifecycleTemplateDisabled(params: {
  templateKey: string;
  disabled: boolean;
  reason: string;
  actorUserId: string;
  actorRole?: string | null;
  requestId?: string;
  ipAddress?: string | null;
}): Promise<LifecycleControlRowView> {
  if (!getLifecycleTemplate(params.templateKey)) {
    throw new LifecycleTemplateNotFoundError(params.templateKey);
  }
  return writeLifecycleControl({
    key: `${LIFECYCLE_CONTROL_TEMPLATE_PREFIX}${params.templateKey}`,
    disabled: params.disabled,
    reason: params.reason,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
  });
}

// === ALLOWLIST ===========================================================

export type AllowlistInput = string | readonly string[] | null | undefined;

/**
 * Normalises the rollout allowlist. An empty result means "everyone" (no
 * allowlist restriction); a non-empty result is the exact set of member ids
 * lifecycle dispatch may consider.
 */
export function parseAllowlistUserIds(input: AllowlistInput): Set<string> {
  const raw = Array.isArray(input) ? input : String(input ?? "").split(",");
  const allowlist = new Set<string>();
  for (const entry of raw) {
    const trimmed = String(entry).trim();
    if (trimmed.length > 0) allowlist.add(trimmed);
  }
  return allowlist;
}

/** True when there is no allowlist or the member is on it. */
export function isAllowlistedUser(
  userId: string,
  allowlist: ReadonlySet<string>,
): boolean {
  return allowlist.size === 0 || allowlist.has(userId);
}
