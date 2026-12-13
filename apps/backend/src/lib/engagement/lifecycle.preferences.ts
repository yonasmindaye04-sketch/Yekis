// === LIFECYCLE PREFERENCES ===============================================
//
// The member's own choices about lifecycle (reminder) messages.
//
// THERE IS ONE FLAG AND ONE CHANNEL
// `lifecycleMutedAt` is the single mute. The email unsubscribe link, the
// Telegram button and the settings screen all write the SAME column, so a
// member cannot mute lifecycle mail from one place and still receive it from
// another. Transactional mail (receipts, verification codes, security notices)
// does not read this flag and is never affected by it.
//
// SMS IS NOT A LIFECYCLE CHANNEL
// The `LifecycleChannel` enum keeps SMS for the future, but it is not offered
// and not accepted here. Lifecycle traffic is sent on a schedule, to people
// who did not ask for it, and a paid SMS is exactly the kind of dark pattern
// this system is built to avoid. Transactional SMS is unchanged.
//
// LOCALE AND TIMEZONE ARE NOT HERE
// They live on `User.languagePreference` and `User.timezone`. A second copy
// would drift, and the drift would show up as messages in the wrong language
// for an account that had just changed its preference.
// ==========================================================================

import type { LifecycleChannel as PrismaLifecycleChannel } from "@prisma/client";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";

/** The channels a member may choose for lifecycle messages. */
export const LIFECYCLE_CHANNEL_CHOICES = ["TELEGRAM", "EMAIL", "IN_APP"] as const;

export type LifecycleChannelChoice = (typeof LIFECYCLE_CHANNEL_CHOICES)[number];

export interface LifecyclePreferenceState {
  /** True when lifecycle messages are muted for this member. */
  muted: boolean;
  /** The member's chosen channel, or null for the platform default order. */
  channel: LifecycleChannelChoice | null;
  /** When the preference was last changed. */
  updatedAt: Date | null;
}

export function isLifecycleChannelChoice(
  value: unknown,
): value is LifecycleChannelChoice {
  return (
    typeof value === "string" &&
    (LIFECYCLE_CHANNEL_CHOICES as readonly string[]).includes(value)
  );
}

/** The state a member has when they have never touched the preference. */
export const DEFAULT_LIFECYCLE_PREFERENCE: LifecyclePreferenceState = {
  muted: false,
  channel: null,
  updatedAt: null,
};

function toChoice(value: PrismaLifecycleChannel | null): LifecycleChannelChoice | null {
  if (value === null) return null;
  // The column can hold SMS from a future version or a hand-edited row. It is
  // not an offered choice, so it is reported as "platform default" rather than
  // as a channel the member believes they picked.
  return isLifecycleChannelChoice(value) ? value : null;
}

/**
 * Reads the member's lifecycle preference.
 *
 * A missing row is the normal case — most members never open the settings
 * screen — and means "not muted, platform default channel".
 */
export async function getLifecyclePreference(
  userId: string,
): Promise<LifecyclePreferenceState> {
  try {
    const row = await prisma.notificationPreference.findUnique({
      where: { userId },
      select: {
        lifecycleMutedAt: true,
        lifecycleChannel: true,
        lifecycleUpdatedAt: true,
      },
    });
    if (!row) return { ...DEFAULT_LIFECYCLE_PREFERENCE };
    return {
      muted: row.lifecycleMutedAt !== null,
      channel: toChoice(row.lifecycleChannel),
      updatedAt: row.lifecycleUpdatedAt,
    };
  } catch (error) {
    logger.error({ err: error, userId }, "Could not read the lifecycle preference");
    // A failed read must not be read as "muted" (that would silently stop
    // lifecycle traffic) nor as "unmuted" (that would ignore a real mute).
    // Returning the default keeps the platform sending, which is the
    // recoverable failure: a mute that is momentarily ignored is better than
    // a member who asked to be left alone being mailed.
    return { ...DEFAULT_LIFECYCLE_PREFERENCE };
  }
}

export interface LifecyclePreferenceUpdate {
  muted?: boolean;
  /** null restores the platform default channel order. */
  channel?: LifecycleChannelChoice | null;
}

/**
 * Writes the member's lifecycle preference.
 *
 * The row is created on first write, so the table only ever holds accounts
 * that actually expressed a choice.
 */
export async function updateLifecyclePreference(
  userId: string,
  update: LifecyclePreferenceUpdate,
): Promise<LifecyclePreferenceState> {
  const now = new Date();

  const data: {
    lifecycleMutedAt?: Date | null;
    lifecycleChannel?: PrismaLifecycleChannel | null;
    lifecycleUpdatedAt: Date;
  } = {
    lifecycleMutedAt: update.muted === undefined ? undefined : update.muted ? now : null,
    lifecycleChannel:
      update.channel === undefined ? undefined : update.channel,
    lifecycleUpdatedAt: now,
  };

  const row = await prisma.notificationPreference.upsert({
    where: { userId },
    create: {
      userId,
      lifecycleMutedAt: data.lifecycleMutedAt ?? null,
      lifecycleChannel: data.lifecycleChannel ?? null,
      lifecycleUpdatedAt: now,
    },
    update: {
      ...(data.lifecycleMutedAt !== undefined
        ? { lifecycleMutedAt: data.lifecycleMutedAt }
        : {}),
      ...(data.lifecycleChannel !== undefined
        ? { lifecycleChannel: data.lifecycleChannel }
        : {}),
      lifecycleUpdatedAt: now,
    },
    select: {
      lifecycleMutedAt: true,
      lifecycleChannel: true,
      lifecycleUpdatedAt: true,
    },
  });

  return {
    muted: row.lifecycleMutedAt !== null,
    channel: toChoice(row.lifecycleChannel),
    updatedAt: row.lifecycleUpdatedAt,
  };
}

/**
 * Mutes lifecycle messages for one member.
 *
 * Used by the email unsubscribe link and the Telegram button. Idempotent: the
 * second call keeps the original timestamp, so "when did they opt out" stays
 * truthful.
 */
export async function muteLifecycleMessages(
  userId: string,
): Promise<LifecyclePreferenceState> {
  const current = await getLifecyclePreference(userId);
  if (current.muted) return current;
  return updateLifecyclePreference(userId, { muted: true });
}

/** Turns lifecycle messages back on. */
export async function unmuteLifecycleMessages(
  userId: string,
): Promise<LifecyclePreferenceState> {
  return updateLifecyclePreference(userId, { muted: false });
}
