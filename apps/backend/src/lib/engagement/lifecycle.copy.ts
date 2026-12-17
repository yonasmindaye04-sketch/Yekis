// === LIFECYCLE COPY ======================================================
//
// The member-facing text of a lifecycle message lives in the existing bot
// locale files. There is no second copy store: a lifecycle sentence is the
// same kind of string as a bot button label, and keeping them apart would
// guarantee that one of them goes stale.
//
// LOCALES
// English and Amharic are written. Amharic is a DRAFT pending review by a
// native speaker, and the master switch stays off until that review and the
// legal confirmation of the service/promotional split are done.
//
// Oromo and Tigrinya fall back to English ON PURPOSE. The locale files carry
// the same English strings so the four dictionaries stay in exact parity, but
// the resolver below only trusts `en` and `am` for lifecycle copy. Every
// fallback is recorded on the `MessageSend` row (`localeFallback = true`),
// so "how many members read this in their own language" is answerable from
// data instead of hope.
//
// TEMPLATE RULES
// A template may not contain a literal digit. Every number has to arrive as
// a `{{variable}}`, so no copy can quietly bake in a threshold that the
// configuration can change. A CI test enforces this.
//
// TONE
// No urgency, no scarcity, no shame, and no claim the platform cannot
// support. The copy says what is true — what is waiting, what was not
// deleted, how to stop the messages — and lets the member decide.
// ==========================================================================

import type { UserRole } from "@prisma/client";
import { getBotTranslationRaw } from "../../modules/bot/middleware/i18n.middleware.js";
import type { LifecycleRole } from "./eligibility.js";
import type { LifecycleStageName } from "./lifecycle.js";

/** Locales that have lifecycle copy. */
export const LIFECYCLE_LOCALES = ["en", "am"] as const;
export type LifecycleLocale = (typeof LIFECYCLE_LOCALES)[number];

export const DEFAULT_LIFECYCLE_LOCALE: LifecycleLocale = "en";

/** The template catalogue. One entry per (stage, journey) combination. */
export interface LifecycleTemplate {
  /** Stable key, also the locale key prefix. */
  key: string;
  stage: LifecycleStageName;
  category: "SERVICE" | "PROMOTIONAL";
  subjectKey: string;
  bodyKey: string;
}

const TEMPLATE_PREFIX = "lifecycle_";

function template(
  key: string,
  stage: LifecycleStageName,
  category: "SERVICE" | "PROMOTIONAL",
): LifecycleTemplate {
  return {
    key,
    stage,
    category,
    subjectKey: `${TEMPLATE_PREFIX}${key.replace(/\./g, "_")}_subject`,
    bodyKey: `${TEMPLATE_PREFIX}${key.replace(/\./g, "_")}_body`,
  };
}

export const LIFECYCLE_TEMPLATES: readonly LifecycleTemplate[] = [
  // SERVICE: the member already started this step. It is a completion nudge,
  // not marketing, so it does not need marketing consent.
  template("onboarding.client", "ONBOARDING", "SERVICE"),
  template("onboarding.freelancer", "ONBOARDING", "SERVICE"),
  // A dual-role account has one profile and one verification, so it gets one
  // neutral onboarding note rather than two near-identical ones.
  template("onboarding.account", "ONBOARDING", "SERVICE"),
  // A REJECTED verification is not an unfinished one: the member already
  // submitted and was told no, so the copy asks them to review and resubmit
  // instead of telling them to "finish verification".
  template("onboarding.kyc.rejected", "ONBOARDING", "SERVICE"),
  // PROMOTIONAL: win-back and "come back" traffic.
  template("dormant.client", "DORMANT", "PROMOTIONAL"),
  template("dormant.freelancer", "DORMANT", "PROMOTIONAL"),
  template("dormant.followup.client", "DORMANT", "PROMOTIONAL"),
  template("dormant.followup.freelancer", "DORMANT", "PROMOTIONAL"),
  template("lapsed.client", "LAPSED", "PROMOTIONAL"),
  template("lapsed.freelancer", "LAPSED", "PROMOTIONAL"),
];

const TEMPLATES_BY_KEY = new Map(
  LIFECYCLE_TEMPLATES.map((entry) => [entry.key, entry]),
);

export function getLifecycleTemplate(key: string): LifecycleTemplate | null {
  return TEMPLATES_BY_KEY.get(key) ?? null;
}

/**
 * The onboarding template for an account.
 *
 * A BOTH account gets the neutral variant: there is one profile and one
 * identity verification to finish, and two near-identical notes would read
 * like the platform did not know who it was writing to.
 */
export function onboardingTemplateFor(role: UserRole): LifecycleTemplate {
  if (role === "CLIENT") return getLifecycleTemplate("onboarding.client")!;
  if (role === "FREELANCER") return getLifecycleTemplate("onboarding.freelancer")!;
  return getLifecycleTemplate("onboarding.account")!;
}

/** The win-back template for one journey of a dual-role account. */
export function winbackTemplateFor(
  role: LifecycleRole,
  variant: "first" | "followup" | "lapsed",
): LifecycleTemplate {
  const suffix = role === "CLIENT" ? "client" : "freelancer";
  const key =
    variant === "lapsed"
      ? `lapsed.${suffix}`
      : variant === "followup"
        ? `dormant.followup.${suffix}`
        : `dormant.${suffix}`;
  return getLifecycleTemplate(key)!;
}

/** The onboarding steps the platform can nudge about. */
export type OnboardingStep = "profile" | "kyc";

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return value === "profile" || value === "kyc";
}

/** The human name of a step, in the member's language. */
export function lifecycleStepLabel(
  locale: string | null | undefined,
  step: OnboardingStep,
): string {
  const resolved = resolveLifecycleLocale(locale);
  const key = step === "kyc" ? "lifecycle_step_kyc" : "lifecycle_step_profile";
  return (
    getBotTranslationRaw(resolved.locale, key) ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, key) ??
    (step === "kyc" ? "identity verification" : "your profile")
  );
}

/**
 * Which template (if any) belongs to this journey right now.
 *
 * `idleDays` decides between the first dormant note and its follow-up. The
 * follow-up only appears once the member has been idle long enough that a
 * second, different note is useful rather than a repetition.
 */
export function selectLifecycleTemplate(params: {
  stage: LifecycleStageName;
  role: LifecycleRole;
  idleDays: number;
  followupAfterDays: number;
}): LifecycleTemplate | null {
  if (params.stage === "DORMANT") {
    return params.idleDays >= params.followupAfterDays
      ? winbackTemplateFor(params.role, "followup")
      : winbackTemplateFor(params.role, "first");
  }

  if (params.stage === "LAPSED") {
    return winbackTemplateFor(params.role, "lapsed");
  }

  // ACTIVE members are not nudged, and SUNSET members are left alone.
  return null;
}

/** The locale the copy is actually written in. */
export function resolveLifecycleLocale(requested: string | null | undefined): {
  locale: LifecycleLocale;
  requestedLocale: string;
  localeFallback: boolean;
} {
  const requestedLocale =
    (requested ?? "").trim().toLowerCase() || DEFAULT_LIFECYCLE_LOCALE;

  if ((LIFECYCLE_LOCALES as readonly string[]).includes(requestedLocale)) {
    return {
      locale: requestedLocale as LifecycleLocale,
      requestedLocale,
      localeFallback: false,
    };
  }

  // Oromo and Tigrinya (and anything unknown) are served in English, and the
  // fallback is recorded on the send row.
  return {
    locale: DEFAULT_LIFECYCLE_LOCALE,
    requestedLocale,
    localeFallback: true,
  };
}

export interface RenderedLifecycleCopy {
  subject: string;
  body: string;
  locale: LifecycleLocale;
  requestedLocale: string;
  localeFallback: boolean;
}

/** Replaces `{{variable}}` placeholders. Unknown variables are left alone. */
export function renderTemplateString(
  source: string,
  variables: Record<string, string>,
): string {
  return source.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (match, name: string) => {
      const value = variables[name];
      return value === undefined ? match : value;
    },
  );
}

/**
 * Renders one template.
 *
 * A missing translation is a hard failure, not a blank message: the copy is
 * resolved from the English dictionary when the requested locale has no
 * entry, and if English itself is missing the template key is returned so the
 * row records exactly what went wrong.
 */
export function renderLifecycleCopy(params: {
  template: LifecycleTemplate;
  requestedLocale: string | null | undefined;
  variables: Record<string, string>;
}): RenderedLifecycleCopy {
  const resolved = resolveLifecycleLocale(params.requestedLocale);

  const subjectSource =
    getBotTranslationRaw(resolved.locale, params.template.subjectKey) ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, params.template.subjectKey) ??
    params.template.subjectKey;
  const bodySource =
    getBotTranslationRaw(resolved.locale, params.template.bodyKey) ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, params.template.bodyKey) ??
    params.template.bodyKey;

  return {
    subject: renderTemplateString(subjectSource, params.variables),
    body: renderTemplateString(bodySource, params.variables),
    locale: resolved.locale,
    requestedLocale: resolved.requestedLocale,
    localeFallback: resolved.localeFallback,
  };
}

/** The button label used by the Telegram mute button. */
export function lifecycleMuteLabel(locale: string | null | undefined): string {
  const resolved = resolveLifecycleLocale(locale);
  return (
    getBotTranslationRaw(resolved.locale, "lifecycle_mute_button") ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "lifecycle_mute_button") ??
    "Stop these messages"
  );
}

/** The label on the lifecycle call-to-action link/button. */
export function lifecycleCtaLabel(locale: string | null | undefined): string {
  const resolved = resolveLifecycleLocale(locale);
  return (
    getBotTranslationRaw(resolved.locale, "lifecycle_cta_button") ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "lifecycle_cta_button") ??
    "Open Yekis"
  );
}

/** The anchor text for the unsubscribe link in a lifecycle email footer. */
export function lifecycleUnsubscribeLinkLabel(
  locale: string | null | undefined,
): string {
  const resolved = resolveLifecycleLocale(locale);
  return (
    getBotTranslationRaw(resolved.locale, "lifecycle_unsubscribe_link") ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "lifecycle_unsubscribe_link") ??
    "Unsubscribe"
  );
}

/** The confirmation shown after the member pressed the mute button. */
export function lifecycleMuteConfirmation(
  locale: string | null | undefined,
): string {
  const resolved = resolveLifecycleLocale(locale);
  return (
    getBotTranslationRaw(resolved.locale, "lifecycle_mute_confirm") ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "lifecycle_mute_confirm") ??
    "These reminder messages are paused. Account emails such as receipts and security notices are unaffected. You can turn them back on in Settings."
  );
}

/** The footer line of a lifecycle email, with the unsubscribe link. */
export function lifecycleEmailFooter(
  locale: string | null | undefined,
  unsubscribeUrl: string,
): string {
  const resolved = resolveLifecycleLocale(locale);
  const source =
    getBotTranslationRaw(resolved.locale, "lifecycle_email_footer") ??
    getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "lifecycle_email_footer") ??
    "Stop these reminder messages: {{unsubscribeUrl}}";
  return renderTemplateString(source, { unsubscribeUrl });
}

/** The UTC day of a proof-stat snapshot, or null when it is unusable. */
function normaliseProofAsOf(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * The proof line for a lifecycle message.
 *
 * A message surface cannot hide a statistic the way the web does: a missing
 * sentence would read as a broken message. So when the statistic is below its
 * threshold — or the proof-stat service is unavailable — the message says
 * what the mechanism DOES instead of quoting a number it cannot support.
 *
 * `amount` is the already-published, already-bucketed figure (e.g.
 * "ETB 500,000") or null. `asOf` is when the ledger was true. A figure with
 * no date is not quoted: the message falls back to the mechanism sentence
 * rather than presenting an undated number as current.
 */
export function proofEscrowLine(
  locale: string | null | undefined,
  amount: string | null,
  asOf?: string | Date | null,
): string {
  const resolved = resolveLifecycleLocale(locale);
  const date = normaliseProofAsOf(asOf);

  if (amount && date) {
    const source =
      getBotTranslationRaw(resolved.locale, "proof_escrow_held_line") ??
      getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "proof_escrow_held_line") ??
      "{{amount}} is currently held in escrow on Yekis.";
    const dateSource =
      getBotTranslationRaw(resolved.locale, "proof_escrow_as_of_line") ??
      getBotTranslationRaw(DEFAULT_LIFECYCLE_LOCALE, "proof_escrow_as_of_line") ??
      "As of {{date}}.";
    return `${renderTemplateString(source, { amount })} ${renderTemplateString(
      dateSource,
      { date },
    )}`;
  }

  const source =
    getBotTranslationRaw(resolved.locale, "proof_escrow_mechanism_line") ??
    getBotTranslationRaw(
      DEFAULT_LIFECYCLE_LOCALE,
      "proof_escrow_mechanism_line",
    ) ??
    "Payments on Yekis stay in escrow until the work is accepted, and a client can have the money returned if a dispute is resolved in their favour.";
  return renderTemplateString(source, {});
}
