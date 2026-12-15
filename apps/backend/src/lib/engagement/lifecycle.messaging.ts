// === LIFECYCLE MESSAGING =================================================
//
// The behaviour-triggered lifecycle sender.
//
// WHAT THIS IS NOT
// It is not a campaign tool. There is no audience, no broadcast list and no
// scheduled send. A message is only considered for one member when their own
// behaviour put them in a stage that says something is unfinished, and even
// then every gate has to agree.
//
// THE ORDER OF OPERATIONS
//   1. collect candidates from the lifecycle table,
//   2. apply the gates (see lifecycle.gates.ts) in their fixed order,
//   3. check the quiet hours, which may DEFER the message,
//   4. write the MessageSend row BEFORE the channel is called,
//   5. call the channel, then mark the row SENT or FAILED.
//
// WHY THE ROW IS WRITTEN FIRST
// The unique `dedupeKey` is the idempotency record. Two workers, or a retry
// after a crash between the send and the bookkeeping, cannot produce two
// deliveries: the second attempt loses the unique constraint and stops.
//
// WHY A DEFERRAL IS FREE
// A message deferred by quiet hours has not reached anybody, so it consumes
// no allowance: no row, no lapse budget, no 24-hour window. It is simply
// looked at again on the next tick.
//
// WHAT IS NEVER GATED BY LIFECYCLE_MESSAGING_ENABLED
// Transactional mail. The switch turns lifecycle traffic on and off; it has
// no effect on receipts, verification codes, dispute notices or security
// mail, which go through the notification pipeline.
// ==========================================================================

import { Prisma, type UserRole } from "@prisma/client";
import { InlineKeyboard } from "grammy";
import { prisma } from "../prisma.js";
import { logger } from "../logger.js";
import { env } from "../../config/env.js";
import { sendEmail } from "../email/email.service.js";
import { sendToUser } from "../socket.js";
import { eligibleMemberWhere, type LifecycleRole } from "./eligibility.js";
import { daysBetween, type LifecycleStageName } from "./lifecycle.js";
import {
  evaluateLifecycleGates,
  type LifecycleGateFacts,
  type LifecycleGateRejection,
} from "./lifecycle.gates.js";
import {
  getLifecyclePreference,
  type LifecycleChannelChoice,
} from "./lifecycle.preferences.js";
import {
  lifecycleEmailFooter,
  lifecycleMuteLabel,
  lifecycleStepLabel,
  onboardingTemplateFor,
  proofEscrowLine,
  renderLifecycleCopy,
  winbackTemplateFor,
  type LifecycleTemplate,
  type OnboardingStep,
} from "./lifecycle.copy.js";
import { quietHoursDecision } from "./quietHours.js";
import { getPublishedProofStat } from "../proof/proofStats.js";
import { lifecycleUnsubscribeUrl } from "../../modules/bot/broadcast.email.js";
import { sendTelegramMessage } from "../../modules/notifications/telegram.client.js";

/** The stages in which a member may be sent a message. */
const MESSAGEABLE_STAGES: LifecycleStageName[] = ["ONBOARDING", "DORMANT", "LAPSED"];

/** How many journeys one tick looks at. A tick that hits the cap resumes on
 * the next one; the work is deliberately bounded so a large account base
 * cannot turn one tick into an outage. */
const MAX_CANDIDATES_PER_TICK = 500;

/** The consent purpose that gates promotional traffic. */
const MARKETING_CONSENT_PURPOSE = "marketing_communications";

/** The in-app notification type for a lifecycle message. */
export const LIFECYCLE_NOTIFICATION_TYPE = "lifecycle-message";

export interface LifecycleCandidate {
  userId: string;
  /** The journey this message belongs to. */
  journeyRole: LifecycleRole;
  /** The account's own role, used to choose the onboarding copy. */
  accountRole: UserRole;
  template: LifecycleTemplate;
  stage: LifecycleStageName;
  dedupeKey: string;
  variables: Record<string, string>;
  /** The lifecycle row, for the lapse counter and the sunset flag. */
  lifecycleRowId: string;
  lapseMessageCount: number;
  sunsetAt: Date | null;
}

export interface LifecycleDispatchSummary {
  /** False when the master switch is off; nothing was even looked at. */
  enabled: boolean;
  journeysScanned: number;
  candidates: number;
  sent: number;
  failed: number;
  deferred: number;
  skipped: number;
  errors: number;
  /** Why candidates were not sent, counted by reason. */
  skippedByReason: Partial<Record<LifecycleGateRejection, number>>;
}

// === DEDUPE KEYS ========================================================

/**
 * The stable identity of one logical message.
 *
 * `v1` is the shape version: if the shape ever changes, the old keys stop
 * matching and the message can be sent again — deliberately, because a
 * changed template is a new message and the member should see it.
 */
export function lifecycleDedupeKey(params: {
  userId: string;
  journeyRole?: LifecycleRole;
  part: string;
}): string {
  const role = params.journeyRole ? `${params.journeyRole}:` : "";
  return `lifecycle:v1:${params.userId}:${role}${params.part}`;
}

// === ACTION LINKS =======================================================

function frontendBase(): string {
  return (env.FRONTEND_URL || "").replace(/\/+$/, "");
}

export function lifecycleActionUrl(path: string): string {
  return `${frontendBase()}/#${path}`;
}

/** Where the member should go for a given onboarding step. */
function onboardingActionUrl(step: OnboardingStep): string {
  return step === "kyc"
    ? lifecycleActionUrl("/app/verification")
    : lifecycleActionUrl("/app/profile/edit");
}

// === CANDIDATES =========================================================

interface LifecycleRowView {
  id: string;
  userId: string;
  role: UserRole;
  stage: LifecycleStageName;
  stageChangedAt: Date;
  lastActiveAt: Date | null;
  lapseMessageCount: number;
  sunsetAt: Date | null;
  user: {
    id: string;
    role: UserRole;
    email: string | null;
    displayName: string | null;
    firstName: string | null;
    languagePreference: string;
    timezone: string;
    telegramChatId: string | null;
    emailBroadcastOptOutAt: Date | null;
    profileCompleteness: number;
    cachedKycStatus: string;
    cachedKycTier: string | null;
    createdAt: Date;
  };
}

const LIFECYCLE_ROW_SELECT = {
  id: true,
  userId: true,
  role: true,
  stage: true,
  stageChangedAt: true,
  lastActiveAt: true,
  lapseMessageCount: true,
  sunsetAt: true,
  user: {
    select: {
      id: true,
      role: true,
      email: true,
      displayName: true,
      firstName: true,
      languagePreference: true,
      timezone: true,
      telegramChatId: true,
      emailBroadcastOptOutAt: true,
      profileCompleteness: true,
      cachedKycStatus: true,
      cachedKycTier: true,
      createdAt: true,
    },
  },
} as const;

/** The onboarding step this account still has open, if any. */
export function pendingOnboardingStep(
  row: LifecycleRowView,
  startedSteps: ReadonlySet<string>,
): OnboardingStep | null {
  // Identity verification first: it blocks escrow funding and withdrawals,
  // so it is the step whose absence costs the member the most.
  if (
    startedSteps.has("kyc") &&
    row.user.cachedKycStatus !== "VERIFIED" &&
    row.user.cachedKycTier !== "TIER_2"
  ) {
    return "kyc";
  }
  if (startedSteps.has("profile") && row.user.profileCompleteness < 100) {
    return "profile";
  }
  return null;
}

/**
 * The candidates for one journey, in the order they should be tried.
 *
 * The win-back sequence is ordered: the first dormant note, then its
 * follow-up, then the lapsed note. A candidate that has already been sent is
 * skipped by the dedupe gate, and the next one in the list is tried.
 */
export function candidatesForRow(
  row: LifecycleRowView,
  options: {
    now: Date;
    idleDays: number;
    followupAfterDays: number;
    dormantAfterDays: number;
    startedSteps: ReadonlySet<string>;
  },
): LifecycleCandidate[] {
  const journeyRole: LifecycleRole =
    row.role === "FREELANCER" ? "FREELANCER" : "CLIENT";

  if (row.stage === "ONBOARDING") {
    const step = pendingOnboardingStep(row, options.startedSteps);
    if (!step) return [];

    const template = onboardingTemplateFor(row.user.role);
    return [
      {
        userId: row.userId,
        journeyRole,
        accountRole: row.user.role,
        template,
        stage: "ONBOARDING",
        // Account-level: one profile and one verification per account, so a
        // dual-role account receives one onboarding note rather than two
        // near-identical ones.
        dedupeKey: lifecycleDedupeKey({
          userId: row.userId,
          part: `onboarding:${step}`,
        }),
        variables: {
          step: lifecycleStepLabel(row.user.languagePreference, step),
          actionUrl: onboardingActionUrl(step),
        },
        lifecycleRowId: row.id,
        lapseMessageCount: row.lapseMessageCount,
        sunsetAt: row.sunsetAt,
      },
    ];
  }

  if (row.stage === "DORMANT") {
    const first = winbackTemplateFor(journeyRole, "first");
    const followup = winbackTemplateFor(journeyRole, "followup");
    const candidates: LifecycleCandidate[] = [];

    candidates.push({
      userId: row.userId,
      journeyRole,
      accountRole: row.user.role,
      template: first,
      stage: "DORMANT",
      dedupeKey: lifecycleDedupeKey({
        userId: row.userId,
        journeyRole,
        part: "dormant",
      }),
      variables: { actionUrl: lifecycleActionUrl("/app/overview") },
      lifecycleRowId: row.id,
      lapseMessageCount: row.lapseMessageCount,
      sunsetAt: row.sunsetAt,
    });

    if (options.idleDays >= options.followupAfterDays) {
      candidates.push({
        userId: row.userId,
        journeyRole,
        accountRole: row.user.role,
        template: followup,
        stage: "DORMANT",
        dedupeKey: lifecycleDedupeKey({
          userId: row.userId,
          journeyRole,
          part: "dormant-followup",
        }),
        variables: { actionUrl: lifecycleActionUrl("/app/overview") },
        lifecycleRowId: row.id,
        lapseMessageCount: row.lapseMessageCount,
        sunsetAt: row.sunsetAt,
      });
    }

    return candidates;
  }

  if (row.stage === "LAPSED") {
    return [
      {
        userId: row.userId,
        journeyRole,
        accountRole: row.user.role,
        template: winbackTemplateFor(journeyRole, "lapsed"),
        stage: "LAPSED",
        dedupeKey: lifecycleDedupeKey({
          userId: row.userId,
          journeyRole,
          part: "lapsed",
        }),
        variables: { actionUrl: lifecycleActionUrl("/app/overview") },
        lifecycleRowId: row.id,
        lapseMessageCount: row.lapseMessageCount,
        sunsetAt: row.sunsetAt,
      },
    ];
  }

  return [];
}

// === DELIVERY ==========================================================

/**
 * Escapes the characters that matter in an HTML text node.
 *
 * The replacements are numeric character references rather than the named
 * ones ("&" and friends): both render identically, but a named entity in
 * source code is one careless edit away from turning into a bare ampersand,
 * and this file renders member-facing copy.
 */
function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&#38;")
    .replace(/</g, "&#60;")
    .replace(/>/g, "&#62;")
    .replace(/"/g, "&#34;")
}

function renderLifecycleEmail(params: {
  subject: string;
  body: string;
  footer: string;
}): { html: string; text: string } {
  const paragraphs = params.body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(
      (part) =>
        `<p style="margin: 0 0 16px; font-size: 15px; line-height: 1.65; color: #334155;">${escapeHtml(
          part,
        ).replace(/\n/g, "<br />")}</p>`,
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>${escapeHtml(params.subject)}</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f1f5f9;">
      <tr>
        <td align="center" style="padding: 28px 12px;">
          <table role="presentation" width="580" cellpadding="0" cellspacing="0" border="0" style="width: 100%; max-width: 580px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden;">
            <tr>
              <td style="background-color: #0b1116; padding: 24px 30px;">
                <div style="font-size: 19px; font-weight: 800; letter-spacing: -0.02em; color: #ffffff; line-height: 1;">YEKIS</div>
              </td>
            </tr>
            <tr>
              <td style="padding: 30px 30px 6px;">
                <h1 style="margin: 0 0 18px; font-size: 22px; line-height: 1.25; letter-spacing: -0.02em; color: #0f172a;">${escapeHtml(
                  params.subject,
                )}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding: 0 30px;">${paragraphs}</td>
            </tr>
            <tr>
              <td style="padding: 22px 30px; border-top: 1px solid #e2e8f0; background-color: #f8fafc;">
                <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #64748b;">${escapeHtml(
                  params.footer,
                )}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return {
    html,
    text: `${params.subject}\n\n${params.body}\n\n${params.footer}`,
  };
}

interface DeliveryResult {
  ok: boolean;
  providerMessageId?: string;
  failureReason?: string;
}

async function deliverTelegram(
  candidate: LifecycleCandidate,
  body: string,
  locale: string,
): Promise<DeliveryResult> {
  const keyboard = new InlineKeyboard().text(
    lifecycleMuteLabel(locale),
    "lifecycle:mute",
  );

  const result = await sendTelegramMessage({
    userId: candidate.userId,
    text: body,
    replyMarkup: keyboard,
  });

  if (!result.sent) {
    return {
      ok: false,
      failureReason: result.reason ?? "telegram_not_delivered",
    };
  }
  return { ok: true, providerMessageId: result.messageId };
}

async function deliverEmail(
  candidate: LifecycleCandidate,
  subject: string,
  body: string,
  locale: string,
  email: string,
): Promise<DeliveryResult> {
  const footer = lifecycleEmailFooter(
    locale,
    lifecycleUnsubscribeUrl(candidate.userId),
  );
  const rendered = renderLifecycleEmail({ subject, body, footer });

  const result = await sendEmail({
    to: email,
    subject,
    html: rendered.html,
    text: rendered.text,
  });

  if (!result.success) {
    return { ok: false, failureReason: "email_not_delivered" };
  }
  return { ok: true, providerMessageId: result.messageId };
}

async function deliverInApp(
  candidate: LifecycleCandidate,
  body: string,
): Promise<DeliveryResult> {
  const notification = await prisma.notification.create({
    data: {
      userId: candidate.userId,
      type: LIFECYCLE_NOTIFICATION_TYPE,
      message: body,
      metadata: {
        templateKey: candidate.template.key,
        stage: candidate.stage,
      },
    },
  });

  try {
    sendToUser(candidate.userId, `notify:${LIFECYCLE_NOTIFICATION_TYPE}`, {
      type: LIFECYCLE_NOTIFICATION_TYPE,
      message: body,
      notificationId: notification.id,
      createdAt: notification.createdAt,
      templateKey: candidate.template.key,
    });
  } catch (error) {
    // The in-app record is the delivery. The socket push is a convenience.
    logger.debug(
      { err: error, userId: candidate.userId },
      "Lifecycle in-app socket push failed",
    );
  }

  return { ok: true, providerMessageId: notification.id };
}

// === THE TICK ===========================================================

interface MemberFacts {
  preference: { muted: boolean; channel: LifecycleChannelChoice | null };
  marketingConsent: boolean;
  sentWithinCapWindow: boolean;
}

function channelAvailability(row: LifecycleRowView): {
  TELEGRAM: boolean;
  EMAIL: boolean;
  IN_APP: boolean;
} {
  const email = row.user.email;
  return {
    TELEGRAM: Boolean(row.user.telegramChatId),
    // Internal addresses are never real members; the demo accounts use them.
    EMAIL: Boolean(email) && !email!.endsWith("@yekis.local"),
    IN_APP: true,
  };
}

function safeTimeZone(timezone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return env.LIFECYCLE_TIMEZONE;
  }
}

/**
 * Runs one lifecycle dispatch tick.
 *
 * The master switch is checked first: with it off, the platform still knows
 * who is lapsing (the daily scan keeps the table current) but it writes
 * nothing and sends nothing.
 */
export async function dispatchLifecycleMessages(
  now: Date = new Date(),
): Promise<LifecycleDispatchSummary> {
  const summary: LifecycleDispatchSummary = {
    enabled: env.LIFECYCLE_MESSAGING_ENABLED,
    journeysScanned: 0,
    candidates: 0,
    sent: 0,
    failed: 0,
    deferred: 0,
    skipped: 0,
    errors: 0,
    skippedByReason: {},
  };

  if (!summary.enabled) {
    logger.info("Lifecycle dispatch skipped: LIFECYCLE_MESSAGING_ENABLED is off");
    return summary;
  }

  let rows: LifecycleRowView[];
  try {
    rows = (await prisma.userLifecycle.findMany({
      where: {
        stage: { in: MESSAGEABLE_STAGES },
        sunsetAt: null,
        user: eligibleMemberWhere(),
      },
      select: LIFECYCLE_ROW_SELECT,
      orderBy: { stageChangedAt: "asc" },
      take: MAX_CANDIDATES_PER_TICK,
    })) as LifecycleRowView[];
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read the lifecycle table");
    summary.errors += 1;
    return summary;
  }

  summary.journeysScanned = rows.length;
  if (rows.length === 0) return summary;

  const userIds = [...new Set(rows.map((row) => row.userId))];

  // --- facts, in four batched queries rather than one per member ---------
  const capWindowStart = new Date(
    now.getTime() - Math.max(1, env.LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES) * 3_600_000,
  );

  let preferences: Array<{
    userId: string;
    lifecycleMutedAt: Date | null;
    lifecycleChannel: string | null;
  }> = [];
  let consents: Array<{ userId: string }> = [];
  let recentSends: Array<{ userId: string; dedupeKey: string }> = [];

  try {
    [preferences, consents, recentSends] = await Promise.all([
      prisma.notificationPreference.findMany({
        where: { userId: { in: userIds } },
        select: {
          userId: true,
          lifecycleMutedAt: true,
          lifecycleChannel: true,
        },
      }),
      prisma.consentRecord.findMany({
        where: {
          userId: { in: userIds },
          purpose: MARKETING_CONSENT_PURPOSE,
          granted: true,
        },
        select: { userId: true },
      }),
      prisma.messageSend.findMany({
        where: { userId: { in: userIds }, sentAt: { gte: capWindowStart } },
        select: { userId: true, dedupeKey: true },
      }),
    ]);
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read member facts");
    summary.errors += 1;
    return summary;
  }

  const preferenceByUser = new Map(preferences.map((row) => [row.userId, row]));
  const consented = new Set(consents.map((row) => row.userId));
  const recentlySentTo = new Set(recentSends.map((row) => row.userId));
  const sentDedupeKeys = new Set(recentSends.map((row) => row.dedupeKey));

  // The onboarding step is derived from the event log. It is read once for
  // every candidate member, not once per member.
  let onboardingEvents: Array<{ userId: string; eventName: string }> = [];
  try {
    onboardingEvents = await prisma.engagementEvent.findMany({
      where: {
        userId: { in: userIds },
        eventName: { in: ["profile.updated", "kyc.started", "kyc.submitted"] },
      },
      select: { userId: true, eventName: true },
    });
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read onboarding events");
    summary.errors += 1;
  }

  const startedStepsByUser = new Map<string, Set<string>>();
  for (const event of onboardingEvents) {
    const bucket = startedStepsByUser.get(event.userId) ?? new Set<string>();
    if (event.eventName === "profile.updated") bucket.add("profile");
    else bucket.add("kyc");
    startedStepsByUser.set(event.userId, bucket);
  }

  // --- the proof line ----------------------------------------------------
  //
  // One shared service, one read per tick. The win-back messages may quote
  // the escrow figure; when the figure is below its threshold — or the
  // service cannot be reached — the message falls back to describing the
  // mechanism instead of quoting a number it cannot support.
  let escrowAmount: string | null = null;
  let escrowAsOf: string | null = null;
  try {
    const escrow = await getPublishedProofStat("escrow_held");
    escrowAmount = escrow?.displayValue ?? null;
    escrowAsOf = escrow?.asOf ?? null;
  } catch (error) {
    logger.warn(
      { err: error },
      "Proof statistics unavailable for the lifecycle proof line",
    );
    escrowAmount = null;
    escrowAsOf = null;
  }

  const followupAfterDays = env.LIFECYCLE_DORMANT_FOLLOWUP_AFTER_DAYS;
  const dormantAfterDays = env.LIFECYCLE_DORMANT_AFTER_DAYS;

  for (const row of rows) {
    const lastSeen = row.lastActiveAt ?? row.stageChangedAt ?? row.user.createdAt;
    const idleDays = daysBetween(lastSeen, now);
    const startedSteps = startedStepsByUser.get(row.userId) ?? new Set<string>();

    const candidates = candidatesForRow(row, {
      now,
      idleDays,
      followupAfterDays,
      dormantAfterDays,
      startedSteps,
    });

    for (const candidate of candidates) {
      summary.candidates += 1;

      const preferenceRow = preferenceByUser.get(candidate.userId);
      const facts: LifecycleGateFacts = {
        duplicate: sentDedupeKeys.has(candidate.dedupeKey),
        muted: preferenceRow?.lifecycleMutedAt != null,
        broadcastOptOut: row.user.emailBroadcastOptOutAt !== null,
        marketingConsent: consented.has(candidate.userId),
        preferredChannel: (preferenceRow?.lifecycleChannel ?? null) as
          | LifecycleChannelChoice
          | null,
        available: channelAvailability(row),
        sunset: candidate.sunsetAt !== null || candidate.stage === "SUNSET",
        lapseMessageCount: candidate.lapseMessageCount,
        sentWithinCapWindow: recentlySentTo.has(candidate.userId),
      };

      const decision = evaluateLifecycleGates(facts, {
        category: candidate.template.category,
        maxMessagesPerLapse: env.LIFECYCLE_MAX_MESSAGES_PER_LAPSE,
      });

      if (!decision.allowed) {
        // A duplicate means this exact message has already been attempted; the
        // next step of the sequence may still be due.
        if (decision.reason === "DUPLICATE") {
          summary.skipped += 1;
          summary.skippedByReason.DUPLICATE =
            (summary.skippedByReason.DUPLICATE ?? 0) + 1;
          continue;
        }
        summary.skipped += 1;
        summary.skippedByReason[decision.reason!] =
          (summary.skippedByReason[decision.reason!] ?? 0) + 1;
        break;
      }

      // --- quiet hours ---------------------------------------------------
      const quiet = quietHoursDecision(now, {
        startHour: env.LIFECYCLE_QUIET_START_HOUR,
        endHour: env.LIFECYCLE_QUIET_END_HOUR,
        timeZone: safeTimeZone(row.user.timezone),
      });

      if (quiet.quiet) {
        // Deferred, not sent: no row, no budget, no allowance spent.
        summary.deferred += 1;
        logger.info(
          {
            userId: candidate.userId,
            role: candidate.journeyRole,
            templateKey: candidate.template.key,
            deliverAt: quiet.deliverAt.toISOString(),
          },
          "Lifecycle message deferred by quiet hours",
        );
        break;
      }

      // --- render ---------------------------------------------------------
      const copy = renderLifecycleCopy({
        template: candidate.template,
        requestedLocale: row.user.languagePreference,
        variables: candidate.variables,
      });

      // The win-back messages carry a proof line. It is never a bare number
      // with no explanation: either the published figure or a sentence about
      // what escrow does.
      const body =
        candidate.template.category === "PROMOTIONAL"
          ? `${copy.body}\n\n${proofEscrowLine(
              copy.locale,
              escrowAmount,
              escrowAsOf,
            )}`
          : copy.body;

      // --- record BEFORE sending ------------------------------------------
      let messageSendId: string;
      try {
        const created = await prisma.messageSend.create({
          data: {
            userId: candidate.userId,
            role: candidate.journeyRole,
            dedupeKey: candidate.dedupeKey,
            templateKey: candidate.template.key,
            stage: candidate.stage,
            category: candidate.template.category,
            channel: decision.channel!,
            status: "SENDING",
            requestedLocale: copy.requestedLocale,
            locale: copy.locale,
            localeFallback: copy.localeFallback,
          },
          select: { id: true },
        });
        messageSendId = created.id;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          // Another worker got there first. The unique key did its job.
          summary.skipped += 1;
          summary.skippedByReason.DUPLICATE =
            (summary.skippedByReason.DUPLICATE ?? 0) + 1;
          continue;
        }
        summary.errors += 1;
        logger.error(
          { err: error, userId: candidate.userId },
          "Lifecycle message could not be recorded",
        );
        break;
      }

      // --- deliver --------------------------------------------------------
      let delivery: DeliveryResult;
      try {
        if (decision.channel === "TELEGRAM") {
          delivery = await deliverTelegram(candidate, body, copy.locale);
        } else if (decision.channel === "EMAIL") {
          delivery = await deliverEmail(
            candidate,
            copy.subject,
            body,
            copy.locale,
            row.user.email!,
          );
        } else {
          delivery = await deliverInApp(candidate, body);
        }
      } catch (error) {
        delivery = {
          ok: false,
          failureReason:
            error instanceof Error ? error.message.slice(0, 300) : "delivery_failed",
        };
      }

      try {
        await prisma.messageSend.update({
          where: { id: messageSendId },
          data: {
            status: delivery.ok ? "SENT" : "FAILED",
            sentAt: delivery.ok ? now : null,
            providerMessageId: delivery.providerMessageId ?? null,
            failureReason: delivery.ok ? null : (delivery.failureReason ?? "failed"),
          },
        });
      } catch (error) {
        summary.errors += 1;
        logger.error(
          { err: error, messageSendId },
          "Lifecycle message bookkeeping failed",
        );
      }

      if (!delivery.ok) {
        summary.failed += 1;
        logger.warn(
          {
            userId: candidate.userId,
            role: candidate.journeyRole,
            channel: decision.channel,
            reason: delivery.failureReason,
          },
          "Lifecycle message delivery failed",
        );
        break;
      }

      // --- bookkeeping ----------------------------------------------------
      // The counters move only for a message that actually went out.
      try {
        await prisma.userLifecycle.update({
          where: { id: candidate.lifecycleRowId },
          data: {
            lastMessageAt: now,
            ...(candidate.template.category === "PROMOTIONAL"
              ? { lapseMessageCount: { increment: 1 } }
              : {}),
          },
        });
      } catch (error) {
        summary.errors += 1;
        logger.error(
          { err: error, userId: candidate.userId },
          "Lifecycle counters could not be updated",
        );
      }

      // The member has now had a message inside the cap window.
      recentlySentTo.add(candidate.userId);
      sentDedupeKeys.add(candidate.dedupeKey);
      summary.sent += 1;

      logger.info(
        {
          userId: candidate.userId,
          role: candidate.journeyRole,
          templateKey: candidate.template.key,
          channel: decision.channel,
          locale: copy.locale,
          localeFallback: copy.localeFallback,
        },
        "Lifecycle message sent",
      );

      // One message per member per tick, whatever the journeys say.
      break;
    }
  }

  logger.info(summary, "Lifecycle dispatch complete");
  return summary;
}

/**
 * The member's lifecycle preference, for the settings screen.
 *
 * Re-exported so the route and the bot do not have to know where the
 * preference lives.
 */
export { getLifecyclePreference };
