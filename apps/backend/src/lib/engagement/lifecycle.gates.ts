// === LIFECYCLE GATES =====================================================
//
// The rules that decide whether a lifecycle message may be sent, in one pure
// function so they can be tested without a database, a clock or a network.
//
// THE ORDER IS FIXED AND IT MATTERS
//
//   1. dedupeKey          — has this exact message already been attempted?
//   2. mute / preference  — has the member said no?
//   3. channel priority   — where would it go, and may it go there?
//   4. cap / sunset       — has the member had enough?
//   5. quiet hours        — may it go out NOW? (a deferral, not a rejection)
//
// Dedupe comes first because it is the cheapest check and the only one that
// is absolute. Mute comes before channel selection because a member who asked
// to be left alone must not be "selected for" a channel at all. The caps come
// after the channel because they decide WHETHER a message is appropriate, not
// where it goes. Quiet hours come last because they are about timing, not
// permission: a deferred message consumes nothing.
//
// A deferred message consumes nothing: no MessageSend row, no lapse budget,
// no 24-hour allowance. It is looked at again on the next tick.
// ==========================================================================

import type { LifecycleChannelChoice } from "./lifecycle.preferences.js";

export type LifecycleGateRejection =
  | "DUPLICATE"
  | "MUTED"
  | "PROMOTIONAL_OPT_OUT"
  | "NO_MARKETING_CONSENT"
  | "NO_CHANNEL"
  | "SUNSET"
  | "MESSAGE_BUDGET_EXHAUSTED"
  | "RATE_LIMITED";

export interface LifecycleChannelAvailability {
  TELEGRAM: boolean;
  EMAIL: boolean;
  IN_APP: boolean;
}

/** The facts the gates need. Gathered by the service, judged here. */
export interface LifecycleGateFacts {
  /** A MessageSend row with this dedupeKey already exists. */
  duplicate: boolean;
  /** The member muted lifecycle messages. */
  muted: boolean;
  /** The member opted out of broadcast email. */
  broadcastOptOut: boolean;
  /** The member granted marketing consent. */
  marketingConsent: boolean;
  /** The channel the member chose, or null for the platform default order. */
  preferredChannel: LifecycleChannelChoice | null;
  /** Which channels can actually be used for this member right now. */
  available: LifecycleChannelAvailability;
  /** The journey has been sunset. */
  sunset: boolean;
  /** Messages already sent in the current lapse sequence for this journey. */
  lapseMessageCount: number;
  /** A lifecycle message already reached this member inside the cap window. */
  sentWithinCapWindow: boolean;
}

export interface LifecycleGateOptions {
  category: "SERVICE" | "PROMOTIONAL";
  /** Messages allowed per lapse before the journey is sunset. */
  maxMessagesPerLapse: number;
}

export interface LifecycleGateDecision {
  allowed: boolean;
  /** The channel the message goes out on, when it is allowed. */
  channel: LifecycleChannelChoice | null;
  /** Why it was not allowed. */
  reason: LifecycleGateRejection | null;
}

/**
 * The platform's default channel order.
 *
 * Telegram first because it is the channel the member linked on purpose and
 * the one they read fastest. Email second because it survives a closed app.
 * In-app last because it only reaches someone who has already opened Yekis.
 * SMS is not in the list: it is never chosen automatically.
 */
export const AUTO_CHANNEL_ORDER: readonly LifecycleChannelChoice[] = [
  "TELEGRAM",
  "EMAIL",
  "IN_APP",
];

function rejection(reason: LifecycleGateRejection): LifecycleGateDecision {
  return { allowed: false, channel: null, reason };
}

/**
 * Applies the gates in the fixed order.
 *
 * An explicit channel choice is honoured without fallback. A member who
 * chose Telegram and has no linked chat gets nothing on that attempt — no
 * message is sent and no MessageSend row is written, rather than the member
 * being quietly rerouted to email they did not ask for.
 */
export function evaluateLifecycleGates(
  facts: LifecycleGateFacts,
  options: LifecycleGateOptions,
): LifecycleGateDecision {
  // 1. dedupe
  if (facts.duplicate) return rejection("DUPLICATE");

  // 2. mute and preference
  if (facts.muted) return rejection("MUTED");

  if (options.category === "PROMOTIONAL") {
    // A member who opted out of broadcast email has told us they do not want
    // promotional mail from us. Honouring that for lifecycle traffic is the
    // only reading of the opt-out that a reasonable person would accept.
    if (facts.broadcastOptOut) return rejection("PROMOTIONAL_OPT_OUT");
    // Marketing consent is a separate, explicit permission. Without it there
    // is no promotional traffic, whatever the channel.
    if (!facts.marketingConsent) return rejection("NO_MARKETING_CONSENT");
  }

  // 3. channel
  let channel: LifecycleChannelChoice | null = null;
  if (facts.preferredChannel !== null) {
    if (facts.available[facts.preferredChannel]) {
      channel = facts.preferredChannel;
    } else {
      // No fallback for an explicit choice.
      return rejection("NO_CHANNEL");
    }
  } else {
    for (const candidate of AUTO_CHANNEL_ORDER) {
      if (facts.available[candidate]) {
        channel = candidate;
        break;
      }
    }
    if (channel === null) return rejection("NO_CHANNEL");
  }

  // 4. cap and sunset
  if (facts.sunset) return rejection("SUNSET");

  // The lapse budget belongs to the win-back sequence. A service nudge must
  // never spend it, or finishing an onboarding step could retire a member.
  if (
    options.category === "PROMOTIONAL" &&
    facts.lapseMessageCount >= options.maxMessagesPerLapse
  ) {
    return rejection("MESSAGE_BUDGET_EXHAUSTED");
  }

  // The 24-hour allowance is per member, not per journey: a dual-role account
  // must not receive two notes in one day just because it has two journeys.
  if (facts.sentWithinCapWindow) return rejection("RATE_LIMITED");

  return { allowed: true, channel, reason: null };
}
