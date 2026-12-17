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
//   0. reap `SENDING` rows abandoned for more than 30 minutes (even when the
//      switch is off - this is cleanup, not sending),
//   1. check the default-off env fallback, then the audited runtime controls
//      in Postgres (global pause and per-template disables). If the controls
//      cannot be read the tick does not send,
//   2. collect candidates from the lifecycle table,
//   3. apply the rollout allowlist before any gate,
//   4. apply the gates (see lifecycle.gates.ts) in their fixed order,
//   5. check the quiet hours, which may DEFER the message,
//   6. write the MessageSend row BEFORE the channel is called - under the
//      separate `dryrun:` namespace with status SKIPPED in dry-run mode,
//   7. call the channel, then mark the row SENT or FAILED.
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
// WHAT IS NEVER GATED BY LIFECYCLE CONTROLS
// Transactional mail. The env switch and the Postgres pause turn lifecycle
// traffic on and off; they have no effect on receipts, verification codes,
// dispute notices or security mail, which go through the notification
// pipeline.
// ==========================================================================

import { randomUUID } from "node:crypto";
import { Prisma, type UserRole } from "@prisma/client";
import { InlineKeyboard } from "grammy";
import { prisma } from "../prisma.js";
import { redis } from "../redis.js";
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
  getLifecycleTemplate,
  lifecycleCtaLabel,
  lifecycleEmailFooter,
  lifecycleMuteLabel,
  lifecycleStepLabel,
  lifecycleUnsubscribeLinkLabel,
  onboardingTemplateFor,
  proofEscrowLine,
  renderLifecycleCopy,
  winbackTemplateFor,
  type LifecycleTemplate,
  type OnboardingStep,
} from "./lifecycle.copy.js";
import { quietHoursDecision } from "./quietHours.js";
import {
  isAllowlistedUser,
  parseAllowlistUserIds,
  readLifecycleControls,
} from "./lifecycle.controls.js";
import { notifyStaffOfEvent } from "../staffAlerts.js";
import { getPublishedProofStat } from "../proof/proofStats.js";
import {
  lifecycleUnsubscribeApiUrl,
  lifecycleUnsubscribeUrl,
} from "../../modules/bot/broadcast.email.js";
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
  /** False when the master env switch is off; nothing was even looked at. */
  enabled: boolean;
  /** True when LIFECYCLE_DRY_RUN is on: rows are SKIPPED, nothing delivered. */
  dryRun: boolean;
  journeysScanned: number;
  candidates: number;
  sent: number;
  /** In dry-run mode, how many messages passed every gate and would send. */
  wouldSend: number;
  failed: number;
  deferred: number;
  skipped: number;
  /** Skipped because the rollout allowlist excludes the member (pre-gate). */
  notAllowlisted: number;
  /** Skipped because a runtime template disable is active. */
  templateDisabled: number;
  /** Stale SENDING rows reaped to FAILED "stale" during this tick. */
  staleReaped: number;
  errors: number;
  /** True when the runtime global pause stopped the tick. */
  paused: boolean;
  /** True when the control table could not be read; the tick failed closed. */
  controlReadFailed: boolean;
  /** Why candidates were not sent, counted by reason. */
  skippedByReason: Partial<Record<LifecycleGateRejection, number>>;
}

// === DEDUPE KEYS ========================================================

/** Prefix isolating dry-run rows from real sends. */
export const LIFECYCLE_DRY_RUN_DEDUPE_PREFIX = "dryrun:";

/**
 * The dedupe key actually stored and looked up for a candidate.
 *
 * Dry runs live in their own namespace so a SKIPPED dry-run row can never
 * make a real message look like a duplicate.
 */
export function lifecycleSendDedupeKey(
  dedupeKey: string,
  dryRun: boolean,
): string {
  return dryRun ? `${LIFECYCLE_DRY_RUN_DEDUPE_PREFIX}${dedupeKey}` : dedupeKey;
}

/** A SENDING row older than this was abandoned by a crashed worker. */
export const STALE_SENDING_AFTER_MINUTES = 30;

/**
 * Turns abandoned `SENDING` rows into `FAILED` with failureReason "stale".
 *
 * A row stuck in SENDING blocks every retry and hides a failure; this reaper
 * runs on each dispatch tick (even when messaging is off) and alerts staff
 * whenever it finds any. It returns the number of rows reaped.
 */
export async function reapStaleSendingMessages(
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(
    now.getTime() - STALE_SENDING_AFTER_MINUTES * 60_000,
  );
  const result = await prisma.messageSend.updateMany({
    where: { status: "SENDING", updatedAt: { lt: cutoff } },
    data: { status: "FAILED", failureReason: "stale", sentAt: null },
  });

  if (result.count > 0) {
    logger.error(
      {
        alert: "lifecycle-stale-sending",
        count: result.count,
        cutoff: cutoff.toISOString(),
      },
      "Lifecycle SENDING rows older than 30 minutes were marked FAILED (stale)",
    );
    try {
      await notifyStaffOfEvent({
        eventType: "lifecycle-stale-sending",
        message: `${result.count} lifecycle message(s) were stuck in SENDING for more than ${STALE_SENDING_AFTER_MINUTES} minutes and were marked FAILED (stale).`,
        metadata: { count: result.count, cutoff: cutoff.toISOString() },
      });
    } catch (error) {
      logger.error(
        { err: error, alert: "lifecycle-stale-alert-failed" },
        "Could not notify staff about stale lifecycle sends",
      );
    }
  }

  return result.count;
}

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
  lapseEpisode: number;
  lastEvaluatedAt: Date | null;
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
    /** The account-wide mirror, so recency is not only the daily scan's. */
    lastActiveAt: Date | null;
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
  lapseEpisode: true,
  lastEvaluatedAt: true,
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
      lastActiveAt: true,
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
  //
  // UNDER_REVIEW is deliberately NOT nudged: the member already submitted
  // and is waiting on a person, so "finish verification" would be untrue.
  // REJECTED still returns the step, but with its own copy (see
  // candidatesForRow). PENDING means the step is genuinely unfinished.
  if (
    startedSteps.has("kyc") &&
    row.user.cachedKycStatus !== "VERIFIED" &&
    row.user.cachedKycStatus !== "UNDER_REVIEW" &&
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
    lapsedAfterDays: number;
    startedSteps: ReadonlySet<string>;
  },
): LifecycleCandidate[] {
  const journeyRole: LifecycleRole =
    row.role === "FREELANCER" ? "FREELANCER" : "CLIENT";

  if (row.stage === "ONBOARDING") {
    // A member who was active in the last 24 hours is not stuck. Nudging
    // them now would be noise, and for the KYC step it would be untrue.
    if (options.idleDays < 1) return [];

    const step = pendingOnboardingStep(row, options.startedSteps);
    if (!step) return [];

    // A rejected verification needs different copy from an unfinished one:
    // the member did finish the submission and was told no. The template
    // says to review the decision and try again, not to "finish" anything.
    const template =
      step === "kyc" && row.user.cachedKycStatus === "REJECTED"
        ? getLifecycleTemplate("onboarding.kyc.rejected")!
        : onboardingTemplateFor(row.user.role);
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
    // Recency is checked AGAIN here, at dispatch time: the daily scan's
    // stage is a day old, and a member who came back this morning is not
    // dormant any more.
    if (options.idleDays < options.dormantAfterDays) return [];

    // Episode 0 keeps the ORIGINAL key, so a member who was already sent the
    // first note is not sent it again after this ships. Only a NEW episode
    // gets a fresh key - which is exactly the second-lapse case.
    const episodeSuffix = row.lapseEpisode > 0 ? `:e${row.lapseEpisode}` : "";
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
        part: `dormant${episodeSuffix}`,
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
          part: `dormant-followup${episodeSuffix}`,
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
    if (options.idleDays < options.lapsedAfterDays) return [];

    const episodeSuffix = row.lapseEpisode > 0 ? `:e${row.lapseEpisode}` : "";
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
          part: `lapsed${episodeSuffix}`,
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

/**
 * Removes the raw action URL from an HTML/Telegram body.
 *
 * The plain-text email keeps the URL (a text-only client cannot follow a
 * button), but the HTML email and Telegram message now carry a real CTA. The
 * locale sentences end in "Open Yekis: {{actionUrl}}"; once the URL becomes a
 * button, the dangling colon becomes a full stop instead of a second link.
 */
function withoutRawActionUrl(text: string, actionUrl?: string): string {
  if (!actionUrl || !text.includes(actionUrl)) return text;
  return text
    .split(actionUrl)
    .join("")
    .replace(/[ \t]*:[ \t]*(?=\r?\n|$)/g, ".")
    .replace(/[ \t]+\r?\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function renderLifecycleEmail(params: {
  subject: string;
  body: string;
  footer: string;
  locale: string;
  actionUrl?: string;
  actionLabel?: string;
  unsubscribeUrl?: string;
  unsubscribeLabel?: string;
}): { html: string; text: string } {
  const paragraphs = withoutRawActionUrl(params.body, params.actionUrl)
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

  const cta =
    params.actionUrl && params.actionLabel
      ? `<tr>
              <td style="padding: 4px 30px 26px;">
                <a href="${escapeHtml(params.actionUrl)}" style="display: inline-block; background-color: #16a34a; color: #ffffff; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 700; line-height: 1.4; text-decoration: none;">${escapeHtml(
                  params.actionLabel,
                )}</a>
              </td>
            </tr>`
      : "";

  // Escape the prose, not the link: the unsubscribe URL used to arrive as
  // inert text because the whole footer was HTML-escaped. Split around it and
  // emit a genuine anchor while leaving every other character escaped.
  let footerHtml: string;
  if (params.unsubscribeUrl && params.footer.includes(params.unsubscribeUrl)) {
    const parts = params.footer.split(params.unsubscribeUrl);
    const before = parts[0] ?? "";
    const after = parts.slice(1).join(params.unsubscribeUrl);
    footerHtml = `${escapeHtml(before)}<a href="${escapeHtml(
      params.unsubscribeUrl,
    )}" style="color: #475569; text-decoration: underline;">${escapeHtml(
      params.unsubscribeLabel ?? params.unsubscribeUrl,
    )}</a>${escapeHtml(after)}`;
  } else {
    footerHtml = escapeHtml(params.footer);
  }

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(params.locale)}" xmlns="http://www.w3.org/1999/xhtml">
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
            ${cta}
            <tr>
              <td style="padding: 22px 30px; border-top: 1px solid #e2e8f0; background-color: #f8fafc;">
                <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #64748b;">${footerHtml}</p>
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
  const actionUrl = candidate.variables.actionUrl;
  const keyboard = new InlineKeyboard();
  // The CTA is a real Telegram URL button, not another raw link in the body;
  // the mute action stays as a separate callback button on its own row.
  if (actionUrl) keyboard.url(lifecycleCtaLabel(locale), actionUrl).row();
  keyboard.text(lifecycleMuteLabel(locale), "lifecycle:mute");

  const result = await sendTelegramMessage({
    userId: candidate.userId,
    text: withoutRawActionUrl(body, actionUrl),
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
  const unsubscribeUrl = lifecycleUnsubscribeUrl(candidate.userId);
  // The page link lives in the footer; the API link goes in the RFC 8058
  // headers, where a mail client POSTs List-Unsubscribe=One-Click.
  const oneClickUrl = lifecycleUnsubscribeApiUrl(candidate.userId);
  const footer = lifecycleEmailFooter(locale, unsubscribeUrl);
  const rendered = renderLifecycleEmail({
    subject,
    body,
    footer,
    locale,
    actionUrl: candidate.variables.actionUrl,
    actionLabel: lifecycleCtaLabel(locale),
    unsubscribeUrl,
    unsubscribeLabel: lifecycleUnsubscribeLinkLabel(locale),
  });

  const result = await sendEmail({
    to: email,
    subject,
    html: rendered.html,
    text: rendered.text,
    headers: {
      "List-Unsubscribe": `<${oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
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

// === RETRY AND LOCK POLICY ===============================================

/** A FAILED send may be attempted at most this many times, ever. */
export const FAILED_RETRY_LIMIT = 3;
/** ...and never more than once in this many hours. */
export const FAILED_RETRY_DELAY_HOURS = 24;

export interface ExistingSend {
  status: "SENDING" | "SENT" | "FAILED" | "SKIPPED";
  attemptCount: number;
  updatedAt: Date;
}

/**
 * The explicit, bounded FAILED retry policy.
 *
 * A failed row is not a duplicate to be hidden from, and it is not a reason
 * to retry on every tick. It may be tried again only while it is below the
 * attempt limit AND its last attempt is at least a day old. SENT and SENDING
 * rows are never retried.
 */
export function failedRetryAllowed(existing: ExistingSend, now: Date): boolean {
  if (existing.status !== "FAILED") return false;
  if (existing.attemptCount >= FAILED_RETRY_LIMIT) return false;
  const earliest = now.getTime() - FAILED_RETRY_DELAY_HOURS * 3_600_000;
  return existing.updatedAt.getTime() <= earliest;
}

const MEMBER_SEND_LOCK_PREFIX = "lifecycle:send-lock:";
const MEMBER_SEND_LOCK_TTL_MS = 60_000;

/**
 * One in-flight send per member across ticks and workers. Without it, two
 * overlapping ticks each compute their own "no send in the last 24h" answer
 * and deliver two different messages to the same person.
 *
 * Redis is a throttle, not the source of truth: the dedupe re-read and the
 * unique key still decide correctness if Redis is down, so an outage logs a
 * warning and continues rather than stopping all lifecycle mail.
 */
async function acquireMemberSendLock(
  userId: string,
): Promise<{ acquired: boolean; key: string; token: string }> {
  const key = `${MEMBER_SEND_LOCK_PREFIX}${userId}`;
  const token = randomUUID();
  try {
    const result = await redis.set(key, token, "PX", MEMBER_SEND_LOCK_TTL_MS, "NX");
    return { acquired: result === "OK", key, token };
  } catch (error) {
    logger.warn({ err: error, lockKey: key }, "Lifecycle member lock unavailable");
    return { acquired: true, key, token };
  }
}

async function releaseMemberSendLock(key: string, token: string): Promise<void> {
  try {
    await redis.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      1,
      key,
      token,
    );
  } catch (error) {
    logger.warn({ err: error, lockKey: key }, "Lifecycle member lock could not be released");
  }
}

/**
 * The freshest recency signal for a row.
 *
 * The lifecycle row's mirror is written by the DAILY scan; the account mirror
 * is written by the heartbeat and by track() as events happen. Taking the
 * newer of the two means a member who returned this morning is not mailed as
 * dormant this afternoon.
 */
export function lastSeenForRow(row: LifecycleRowView): Date {
  const stamps = [row.lastActiveAt, row.user.lastActiveAt].filter(
    (value): value is Date => value != null,
  );
  if (stamps.length > 0) {
    return new Date(Math.max(...stamps.map((value) => value.getTime())));
  }
  return row.stageChangedAt ?? row.user.createdAt;
}

/**
 * Runs one lifecycle dispatch tick.
 *
 * Order: stale-SENDING reaper (always), the default-off env switch, the
 * audited runtime controls in Postgres (fail closed), candidate selection,
 * allowlist, gates, quiet hours, then dry-run or real delivery.
 */
export async function dispatchLifecycleMessages(
  now: Date = new Date(),
): Promise<LifecycleDispatchSummary> {
  const summary: LifecycleDispatchSummary = {
    enabled: env.LIFECYCLE_MESSAGING_ENABLED,
    dryRun: env.LIFECYCLE_DRY_RUN === true,
    journeysScanned: 0,
    candidates: 0,
    sent: 0,
    wouldSend: 0,
    failed: 0,
    deferred: 0,
    skipped: 0,
    notAllowlisted: 0,
    templateDisabled: 0,
    staleReaped: 0,
    errors: 0,
    paused: false,
    controlReadFailed: false,
    skippedByReason: {},
  };

  // --- stale-SENDING reaper ----------------------------------------------
  // Cleanup, not sending: it runs even while the switch is off or paused, so
  // an abandoned SENDING row cannot hide forever.
  try {
    summary.staleReaped = await reapStaleSendingMessages(now);
  } catch (error) {
    summary.errors += 1;
    logger.error(
      { err: error, alert: "lifecycle-stale-reaper-failed" },
      "Lifecycle stale-SENDING reaper failed",
    );
  }

  if (!summary.enabled) {
    logger.info("Lifecycle dispatch skipped: LIFECYCLE_MESSAGING_ENABLED is off");
    return summary;
  }

  // --- runtime controls ----------------------------------------------------
  // Read every tick through a short cache. A read failure fails CLOSED: a
  // control plane we cannot read is not permission to send.
  const controls = await readLifecycleControls({ now });
  if (!controls.readOk) {
    summary.controlReadFailed = true;
    return summary;
  }
  if (controls.globalPaused) {
    summary.paused = true;
    logger.info(
      { alert: "lifecycle-paused" },
      "Lifecycle dispatch skipped: lifecycle messaging is paused",
    );
    return summary;
  }

  const allowlist = parseAllowlistUserIds(env.LIFECYCLE_ALLOWLIST_USER_IDS);

  // --- candidate selection, split by category ----------------------------
  //
  // Muted members and non-consenting members are filtered OUT IN SQL, so a
  // row that can never be sent does not occupy a slot in the batch. SERVICE
  // (onboarding) and PROMOTIONAL (win-back) are read separately, so a
  // non-consenting win-back population cannot starve the onboarding nudges.
  // The order is the rotating lastEvaluatedAt cursor: a row that was looked
  // at and rejected moves to the back instead of pinning the head.
  const memberWhere: Prisma.UserWhereInput = {
    AND: [
      eligibleMemberWhere(),
      {
        OR: [
          // An existing preference row that is not muted…
          { notificationPreference: { is: { lifecycleMutedAt: null } } },
          // …and a member with no preference row at all. Filtering this in
          // SQL is what stops a permanently rejected row owning the batch.
          { notificationPreference: { is: null } },
        ],
      },
    ],
  };
  const rotationOrder: Prisma.UserLifecycleOrderByWithRelationInput[] = [
    { lastEvaluatedAt: { sort: "asc", nulls: "first" } },
    { stageChangedAt: "asc" },
  ];

  let consentingUserIds: string[] = [];
  try {
    // The LATEST consent record per (member, purpose) decides. ConsentRecord
    // is append-only history, so "any granted row" would still match a member
    // who withdrew after granting.
    const consenting = await prisma.$queryRaw<Array<{ userId: string }>>(Prisma.sql`
      SELECT "userId" FROM (
        SELECT "userId", "granted",
               ROW_NUMBER() OVER (
                 PARTITION BY "userId", "purpose"
                 ORDER BY "grantedAt" DESC, "id" DESC
               ) AS rn
        FROM "ConsentRecord"
        WHERE "purpose" = ${MARKETING_CONSENT_PURPOSE}
      ) latest
      WHERE rn = 1 AND "granted" = true
    `);
    consentingUserIds = consenting.map((row) => row.userId);
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read marketing consent");
    summary.errors += 1;
    return summary;
  }

  const consented = new Set(consentingUserIds);
  let serviceRows: LifecycleRowView[] = [];
  let promotionalRows: LifecycleRowView[] = [];
  try {
    serviceRows = (await prisma.userLifecycle.findMany({
      where: { stage: "ONBOARDING", sunsetAt: null, user: memberWhere },
      select: LIFECYCLE_ROW_SELECT,
      orderBy: rotationOrder,
      take: MAX_CANDIDATES_PER_TICK,
    })) as LifecycleRowView[];

    if (consentingUserIds.length > 0) {
      promotionalRows = (await prisma.userLifecycle.findMany({
        where: {
          stage: { in: ["DORMANT", "LAPSED"] },
          sunsetAt: null,
          userId: { in: consentingUserIds },
          user: memberWhere,
        },
        select: LIFECYCLE_ROW_SELECT,
        orderBy: rotationOrder,
        take: MAX_CANDIDATES_PER_TICK,
      })) as LifecycleRowView[];
    }
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read the lifecycle table");
    summary.errors += 1;
    return summary;
  }

  // SERVICE first, so the onboarding nudge is never the one that gets starved.
  const rows = [...serviceRows, ...promotionalRows];
  summary.journeysScanned = rows.length;
  const evaluatedRowIds = rows.map((row) => row.id);
  if (rows.length === 0) return summary;

  const userIds = [...new Set(rows.map((row) => row.userId))];
  const capWindowStart = new Date(
    now.getTime() - Math.max(1, env.LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES) * 3_600_000,
  );

  let preferences: Array<{
    userId: string;
    lifecycleMutedAt: Date | null;
    lifecycleChannel: string | null;
  }> = [];
  let recentSends: Array<{ userId: string; dedupeKey: string }> = [];
  try {
    [preferences, recentSends] = await Promise.all([
      prisma.notificationPreference.findMany({
        where: { userId: { in: userIds } },
        select: {
          userId: true,
          lifecycleMutedAt: true,
          lifecycleChannel: true,
        },
      }),
      prisma.messageSend.findMany({
        where: {
          userId: { in: userIds },
          OR: [
            { sentAt: { gte: capWindowStart } },
            // In dry-run mode a SKIPPED dryrun: row stands in for the send
            // that would have happened, so it occupies the simulated cap
            // window too - a dry run that repeats stays stable instead of
            // advancing to the next message in the sequence.
            ...(summary.dryRun
              ? [
                  {
                    dedupeKey: {
                      startsWith: LIFECYCLE_DRY_RUN_DEDUPE_PREFIX,
                    },
                    updatedAt: { gte: capWindowStart },
                  },
                ]
              : []),
          ],
        },
        select: { userId: true, dedupeKey: true },
      }),
    ]);
  } catch (error) {
    logger.error({ err: error }, "Lifecycle dispatch could not read member facts");
    summary.errors += 1;
    return summary;
  }

  const preferenceByUser = new Map(preferences.map((row) => [row.userId, row]));
  const recentlySentTo = new Set(recentSends.map((row) => row.userId));

  // --- the onboarding step, from the event log ---------------------------
  let onboardingEvents: Array<{ userId: string; eventName: string }> = [];
  const serviceUserIds = [...new Set(serviceRows.map((row) => row.userId))];
  if (serviceUserIds.length > 0) {
    try {
      onboardingEvents = await prisma.engagementEvent.findMany({
        where: {
          userId: { in: serviceUserIds },
          eventName: { in: ["profile.updated", "kyc.started", "kyc.submitted"] },
        },
        select: { userId: true, eventName: true },
      });
    } catch (error) {
      logger.error({ err: error }, "Lifecycle dispatch could not read onboarding events");
      summary.errors += 1;
    }
  }

  const startedStepsByUser = new Map<string, Set<string>>();
  for (const event of onboardingEvents) {
    const bucket = startedStepsByUser.get(event.userId) ?? new Set<string>();
    if (event.eventName === "profile.updated") bucket.add("profile");
    else bucket.add("kyc");
    startedStepsByUser.set(event.userId, bucket);
  }

  // --- the proof line ----------------------------------------------------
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
  const lapsedAfterDays = env.LIFECYCLE_LAPSED_AFTER_DAYS;

  // --- every candidate, before any send ----------------------------------
  //
  // Computing the list first is what lets the existing sends be loaded by
  // dedupe key (any status, any age) in ONE query, instead of the unique
  // constraint doing the dedupe with a failed insert per member per tick.
  const pending: Array<{ row: LifecycleRowView; candidate: LifecycleCandidate }> = [];
  for (const row of rows) {
    const idleDays = daysBetween(lastSeenForRow(row), now);
    const candidates = candidatesForRow(row, {
      now,
      idleDays,
      followupAfterDays,
      dormantAfterDays,
      lapsedAfterDays,
      startedSteps: startedStepsByUser.get(row.userId) ?? new Set<string>(),
    });
    for (const candidate of candidates) pending.push({ row, candidate });
  }

  const effectiveDedupeKey = (dedupeKey: string): string =>
    lifecycleSendDedupeKey(dedupeKey, summary.dryRun);
  const dedupeKeys = [
    ...new Set(pending.map(({ candidate }) => effectiveDedupeKey(candidate.dedupeKey))),
  ];
  let existingSends: Array<{
    dedupeKey: string;
    status: "SENDING" | "SENT" | "FAILED" | "SKIPPED";
    attemptCount: number;
    updatedAt: Date;
  }> = [];
  if (dedupeKeys.length > 0) {
    try {
      existingSends = (await prisma.messageSend.findMany({
        where: { dedupeKey: { in: dedupeKeys } },
        select: { dedupeKey: true, status: true, attemptCount: true, updatedAt: true },
      })) as typeof existingSends;
    } catch (error) {
      logger.error({ err: error }, "Lifecycle dispatch could not read previous sends");
      summary.errors += 1;
      return summary;
    }
  }
  const sendByKey = new Map(existingSends.map((row) => [row.dedupeKey, row]));

  const closedRows = new Set<string>();
  const messagedUsers = new Set<string>();

  for (const { row, candidate } of pending) {
    // One message per member per tick, and a rejected/deferred/failed row
    // does not get a second attempt at another step in the same tick.
    if (messagedUsers.has(candidate.userId) || closedRows.has(row.id)) continue;
    summary.candidates += 1;

    try {
      // Rollout allowlist and runtime template disable are checked BEFORE the
      // member gates: an unlisted or template-disabled candidate neither
      // consumes an allowance nor reveals itself through gate counters.
      if (!isAllowlistedUser(candidate.userId, allowlist)) {
        summary.skipped += 1;
        summary.notAllowlisted += 1;
        closedRows.add(row.id);
        continue;
      }
      if (controls.disabledTemplateKeys.has(candidate.template.key)) {
        summary.skipped += 1;
        summary.templateDisabled += 1;
        closedRows.add(row.id);
        continue;
      }

      const preferenceRow = preferenceByUser.get(candidate.userId);
      const rowDedupeKey = effectiveDedupeKey(candidate.dedupeKey);
      const previousSend = sendByKey.get(rowDedupeKey);
      const facts: LifecycleGateFacts = {
        // A FAILED row is not automatically a duplicate: it may be retried
        // under the bounded policy. SENT, SENDING and an exhausted or
        // too-recent FAILED row are duplicates.
        duplicate:
          previousSend != null && !failedRetryAllowed(previousSend, now),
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
        summary.skipped += 1;
        summary.skippedByReason[decision.reason!] =
          (summary.skippedByReason[decision.reason!] ?? 0) + 1;
        // A duplicate only retires this exact message; another step of the
        // sequence may still be due. Anything else closes the row for today.
        if (decision.reason !== "DUPLICATE") closedRows.add(row.id);
        continue;
      }

      // --- quiet hours ---------------------------------------------------
      const quiet = quietHoursDecision(now, {
        startHour: env.LIFECYCLE_QUIET_START_HOUR,
        endHour: env.LIFECYCLE_QUIET_END_HOUR,
        timeZone: safeTimeZone(row.user.timezone),
      });

      if (quiet.quiet) {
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
        closedRows.add(row.id);
        continue;
      }

      // --- render ---------------------------------------------------------
      const copy = renderLifecycleCopy({
        template: candidate.template,
        requestedLocale: row.user.languagePreference,
        variables: candidate.variables,
      });

      const body =
        candidate.template.category === "PROMOTIONAL"
          ? `${copy.body}\n\n${proofEscrowLine(copy.locale, escrowAmount, escrowAsOf)}`
          : copy.body;

      // --- one in-flight send per member ----------------------------------
      const lock = await acquireMemberSendLock(candidate.userId);
      if (!lock.acquired) {
        // Another tick is sending to this member right now. Not an error and
        // not a rejection: it is simply not our turn.
        summary.skipped += 1;
        summary.skippedByReason.RATE_LIMITED =
          (summary.skippedByReason.RATE_LIMITED ?? 0) + 1;
        closedRows.add(row.id);
        continue;
      }

      try {
        // The cap is re-checked INSIDE the lock: the set loaded at the start
        // of the tick is already stale by the time we get here.
        const recentInsideLock = await prisma.messageSend.findFirst({
          where: {
            userId: candidate.userId,
            OR: [
              { sentAt: { gte: capWindowStart } },
              ...(summary.dryRun
                ? [
                    {
                      dedupeKey: {
                        startsWith: LIFECYCLE_DRY_RUN_DEDUPE_PREFIX,
                      },
                      updatedAt: { gte: capWindowStart },
                    },
                  ]
                : []),
            ],
          },
          select: { id: true },
        });
        if (recentInsideLock) {
          summary.skipped += 1;
          summary.skippedByReason.RATE_LIMITED =
            (summary.skippedByReason.RATE_LIMITED ?? 0) + 1;
          closedRows.add(row.id);
          continue;
        }

        // --- record BEFORE sending ----------------------------------------
        //
        // The row is read again by dedupe key inside the lock. A SENT or
        // SENDING row stops the attempt; a FAILED row is either retried under
        // the bounded policy or left alone. The unique constraint is now only
        // a race safety net, not the dedupe mechanism.
        let messageSendId: string;
        const existing = await prisma.messageSend.findUnique({
          where: { dedupeKey: rowDedupeKey },
          select: { id: true, status: true, attemptCount: true, updatedAt: true },
        });

        if (existing && (existing.status !== "FAILED" || !failedRetryAllowed(existing, now))) {
          summary.skipped += 1;
          summary.skippedByReason.DUPLICATE =
            (summary.skippedByReason.DUPLICATE ?? 0) + 1;
          continue;
        }

        // --- dry run: record what WOULD have been sent --------------------
        // The full pipeline has already run (allowlist, template switch,
        // gates, quiet hours, render, lock, cap re-check). Nothing is
        // delivered: a SKIPPED row under the separate dryrun: namespace is the
        // record, and it touches neither the lapse counter nor the 24h cap.
        if (summary.dryRun) {
          if (existing) {
            await prisma.messageSend.update({
              where: { id: existing.id },
              data: {
                status: "SKIPPED",
                skipReason: "dry_run",
                channel: decision.channel!,
                templateKey: candidate.template.key,
                stage: candidate.stage,
                category: candidate.template.category,
                requestedLocale: copy.requestedLocale,
                locale: copy.locale,
                localeFallback: copy.localeFallback,
                failureReason: null,
                providerMessageId: null,
                sentAt: null,
              },
            });
          } else {
            try {
              await prisma.messageSend.create({
                data: {
                  userId: candidate.userId,
                  role: candidate.journeyRole,
                  dedupeKey: rowDedupeKey,
                  templateKey: candidate.template.key,
                  stage: candidate.stage,
                  category: candidate.template.category,
                  channel: decision.channel!,
                  status: "SKIPPED",
                  skipReason: "dry_run",
                  requestedLocale: copy.requestedLocale,
                  locale: copy.locale,
                  localeFallback: copy.localeFallback,
                  sentAt: null,
                },
                select: { id: true },
              });
            } catch (error) {
              if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === "P2002"
              ) {
                summary.skipped += 1;
                summary.skippedByReason.DUPLICATE =
                  (summary.skippedByReason.DUPLICATE ?? 0) + 1;
                continue;
              }
              throw error;
            }
          }
          summary.wouldSend += 1;
          recentlySentTo.add(candidate.userId);
          messagedUsers.add(candidate.userId);
          closedRows.add(row.id);
          logger.info(
            {
              userId: candidate.userId,
              role: candidate.journeyRole,
              templateKey: candidate.template.key,
              channel: decision.channel,
              dryRun: true,
            },
            "Lifecycle message would have been sent (dry run)",
          );
          continue;
        }

        if (existing) {
          messageSendId = existing.id;
          await prisma.messageSend.update({
            where: { id: existing.id },
            data: {
              status: "SENDING",
              channel: decision.channel!,
              templateKey: candidate.template.key,
              stage: candidate.stage,
              category: candidate.template.category,
              requestedLocale: copy.requestedLocale,
              locale: copy.locale,
              localeFallback: copy.localeFallback,
              failureReason: null,
              providerMessageId: null,
              skipReason: null,
              sentAt: null,
            },
          });
        } else {
          try {
            const created = await prisma.messageSend.create({
              data: {
                userId: candidate.userId,
                role: candidate.journeyRole,
                dedupeKey: rowDedupeKey,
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
              // A worker we did not see got there first. This is the race
              // safety net only; ordinary duplicates never reach the insert.
              summary.skipped += 1;
              summary.skippedByReason.DUPLICATE =
                (summary.skippedByReason.DUPLICATE ?? 0) + 1;
              continue;
            }
            throw error;
          }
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

        // The stamp is the moment the channel answered, not the tick start.
        const deliveredAt = new Date();
        try {
          await prisma.messageSend.update({
            where: { id: messageSendId },
            data: {
              status: delivery.ok ? "SENT" : "FAILED",
              sentAt: delivery.ok ? deliveredAt : null,
              providerMessageId: delivery.providerMessageId ?? null,
              failureReason: delivery.ok ? null : (delivery.failureReason ?? "failed"),
              attemptCount: { increment: 1 },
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
          closedRows.add(row.id);
          continue;
        }

        // --- bookkeeping ----------------------------------------------------
        // The in-memory counters and suppression sets move ONLY after the
        // database write succeeded; otherwise the tick would claim work it
        // did not persist, and the next tick would repeat it.
        try {
          await prisma.userLifecycle.update({
            where: { id: candidate.lifecycleRowId },
            data: {
              lastMessageAt: deliveredAt,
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
          closedRows.add(row.id);
          continue;
        }

        recentlySentTo.add(candidate.userId);
        messagedUsers.add(candidate.userId);
        closedRows.add(row.id);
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
      } finally {
        await releaseMemberSendLock(lock.key, lock.token);
      }
    } catch (error) {
      // A row-local failure must not break the whole tick: log it, count it,
      // and let the next row have its turn.
      summary.errors += 1;
      logger.error(
        { err: error, userId: candidate.userId, dedupeKey: candidate.dedupeKey },
        "Lifecycle candidate failed",
      );
      closedRows.add(row.id);
    }
  }

  // --- the rotating cursor ----------------------------------------------
  //
  // Every row that was LOOKED AT moves to the back of the queue, whether it
  // was sent, rejected or deferred. A permanently rejected row therefore
  // cannot pin the head of the next tick.
  if (evaluatedRowIds.length > 0) {
    try {
      await prisma.userLifecycle.updateMany({
        where: { id: { in: evaluatedRowIds } },
        data: { lastEvaluatedAt: now },
      });
    } catch (error) {
      summary.errors += 1;
      logger.error({ err: error }, "Lifecycle dispatch cursor could not be advanced");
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
