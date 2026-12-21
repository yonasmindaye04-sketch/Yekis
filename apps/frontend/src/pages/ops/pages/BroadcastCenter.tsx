/* ────────────────────────────────────────────────────────────────────────
   BroadcastCenter.tsx — compose, preview, test and send broadcasts.

   One draft reaches four destinations: Telegram DMs to bot users, one
   allow-listed channel post, email to verified, subscribed members, and SMS
   to verified phones that have not opted out. What the previews show is what
   the backend renders. Common announcements (a new version, changed terms,
   maintenance, security notices) start from a preset whose placeholders stay
   editable. Sending is save → confirm → queue, because provider acceptance
   cannot be recalled and is not a handset receipt.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Copy,
  FlaskConical,
  History,
  LayoutTemplate,
  Link2,
  Mail,
  Megaphone,
  RefreshCw,
  Save,
  Send,
  Smartphone,
  Trash2,
  Users,
} from "lucide-react";
import type { TelegramBroadcastInput } from "../../../api/client";
import { dts, opsApi } from "../opsApi";
import type {
  BroadcastAudience,
  BroadcastAudienceOption,
 BroadcastChannels,
  BroadcastDetail,
  BroadcastList,
  BroadcastPreset,
  BroadcastStatus,
  BroadcastSummary,
} from "../opsTypes";
import {
  Card,
  Empty,
  ErrorBox,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  Pill,
  useToast,
} from "../components/ui";

const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;
/** Mirrors the backend's SMS_CONTENT_LIMIT. The opt-out line is added later. */
export const SMS_CONTENT_LIMIT = 1600;
const PAGE_SIZE = 10;

export type BroadcastConfigurationState =
  | "loading"
  | "available"
  | "unavailable"
  | "error";

const SMS_PROVIDER_LABELS: Record<string, string> = {
  smsethiopia: "SMSEthiopia",
  textbee: "textbee",
  smsgate: "SMSGate",
  httpsms: "httpSMS",
};

/** Human-readable provider name without pretending an unknown id is known. */
export function smsProviderLabel(provider: string | null | undefined): string | null {
  const raw = provider?.trim() ?? "";
  const id = raw.toLowerCase();
  if (!id) return null;
  return SMS_PROVIDER_LABELS[id] ?? raw;
}

const PRIVATE_BROADCAST_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "0:0:0:0:0:0:0:1",
]);

/** Mirrors the backend's public-HTTPS URL check for broadcast links. */
export function isPublishableBroadcastUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (PRIVATE_BROADCAST_HOSTS.has(host)) return false;
    if (host.endsWith(".local") || host.endsWith(".localhost")) return false;
    if (/^10\./.test(host) || /^192\.168\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

const AUDIENCE_LABELS: Record<BroadcastAudience, string> = {
  ALL: "Everyone",
  CLIENTS: "Clients",
  FREELANCERS: "Freelancers",
  STAFF: "Staff",
  KYC_VERIFIED: "KYC verified",
};

const PRESET_CATEGORY_LABELS: Record<BroadcastPreset["category"], string> = {
  PRODUCT: "Product",
  LEGAL: "Legal and policies",
  OPERATIONS: "Operations",
  SECURITY: "Security",
};

const STATUS_OPTIONS = [
  "DRAFT",
  "SENDING",
  "SENT",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
] as const;

export interface FormState {
  name: string;
  heading: string;
  body: string;
  imageUrl: string;
  linkUrl: string;
  linkLabel: string;
  audience: BroadcastAudience;
  sendToUsers: boolean;
  /** Empty string means no channel; the API stores null. */
  channelTarget: string;
  sendToEmail: boolean;
  emailSubject: string;
  /** Whether this draft also goes out by SMS. */
  sendToSms: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  heading: "",
  body: "",
  imageUrl: "",
  linkUrl: "",
  linkLabel: "",
  audience: "ALL",
  sendToUsers: true,
  channelTarget: "",
  sendToEmail: false,
  emailSubject: "",
  sendToSms: false,
};

const trimmed = (value: string) => value.trim();
const orNull = (value: string) => value.trim() || null;

function fromDetail(broadcast: BroadcastDetail): FormState {
  return {
    name: broadcast.name,
    heading: broadcast.heading ?? "",
    body: broadcast.body,
    imageUrl: broadcast.imageUrl ?? "",
    linkUrl: broadcast.linkUrl ?? "",
    linkLabel: broadcast.linkLabel ?? "",
    audience: broadcast.audience,
    sendToUsers: broadcast.sendToUsers,
    channelTarget: broadcast.channelTarget ?? "",
    sendToEmail: broadcast.sendToEmail,
    emailSubject: broadcast.emailSubject ?? "",
    sendToSms: broadcast.sendToSms,
  };
}

function toInput(form: FormState): TelegramBroadcastInput {
  return {
    name: trimmed(form.name),
    heading: orNull(form.heading),
    body: trimmed(form.body),
    imageUrl: orNull(form.imageUrl),
    linkUrl: orNull(form.linkUrl),
    linkLabel: form.linkUrl.trim() ? orNull(form.linkLabel) : null,
    audience: form.audience,
    sendToUsers: form.sendToUsers,
    channelTarget: form.channelTarget || null,
    sendToEmail: form.sendToEmail,
    emailSubject: orNull(form.emailSubject),
    sendToSms: form.sendToSms,
  };
}

/** Visible characters, which is what Telegram counts (markup is not text). */
function composedLength(form: FormState): number {
  const heading = trimmed(form.heading);
  return (heading ? heading.length + 2 : 0) + trimmed(form.body).length;
}

function draftLimit(form: FormState): number {
  return form.imageUrl.trim() ? MAX_CAPTION : MAX_TEXT;
}

/** True only when a selected destination is delivered through Telegram. */
export function hasTelegramBroadcastDestination(
  form: Pick<FormState, "sendToUsers" | "channelTarget">,
): boolean {
  return form.sendToUsers || Boolean(form.channelTarget);
}

/**
 * Whether the Telegram copy is over its channel-specific limit.
 *
 * An SMS-only draft is not subject to Telegram's text or photo-caption cap;
 * it has its own 1,600-character SMS budget.
 */
export function exceedsTelegramBroadcastLimit(form: FormState): boolean {
  return (
    hasTelegramBroadcastDestination(form) && composedLength(form) > draftLimit(form)
  );
}

/** The visible SMS copy, matching the backend's plain-text renderer. */
export function smsComposedText(form: FormState): string {
  const heading = trimmed(form.heading);
  const body = trimmed(form.body);
  const url = trimmed(form.linkUrl);
  const link =
    url && isPublishableBroadcastUrl(url)
      ? `${trimmed(form.linkLabel) || "Open"}: ${url}`
      : "";
  return [heading, body, link].filter(Boolean).join("\n\n");
}

/** Visible SMS characters before the per-recipient opt-out line is appended. */
export function smsComposedLength(form: FormState): number {
  return smsComposedText(form).length;
}

/** Whether the visible SMS copy is over the provider's content budget. */
export function exceedsSmsBroadcastLimit(form: FormState): boolean {
  return form.sendToSms && smsComposedLength(form) > SMS_CONTENT_LIMIT;
}

export interface BroadcastCopyBudget {
  channel: "telegram" | "sms";
  label: string;
  used: number;
  limit: number;
  over: boolean;
}

/**
 * The copy budgets that apply to the selected destinations.
 *
 * Telegram and SMS count different text: Telegram counts the heading and body
 * (or the whole image caption), while SMS also includes the visible button
 * link. An SMS-only draft therefore never shows Telegram's 4,096/1,024
 * character limits, and a mixed draft keeps both budgets.
 */
export function broadcastCopyBudgets(form: FormState): BroadcastCopyBudget[] {
  const budgets: BroadcastCopyBudget[] = [];
  if (hasTelegramBroadcastDestination(form)) {
    const used = composedLength(form);
    const limit = form.imageUrl.trim() ? MAX_CAPTION : MAX_TEXT;
    budgets.push({
      channel: "telegram",
      label: form.imageUrl.trim() ? "Telegram caption" : "Telegram text",
      used,
      limit,
      over: used > limit,
    });
  }
  if (form.sendToSms) {
    const used = smsComposedLength(form);
    budgets.push({
      channel: "sms",
      label: "Visible SMS copy",
      used,
      limit: SMS_CONTENT_LIMIT,
      over: used > SMS_CONTENT_LIMIT,
    });
  }
  return budgets;
}

function describeError(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const e = error as { status?: number; code?: string; message?: string };
  if (e.code === "REAUTH_REQUIRED" || e.code === "STEP_UP_REQUIRED" || e.status === 401) {
    return "Confirm your identity when prompted (or refresh your sign-in) before continuing.";
  }
  if (e.status === 403) return "Your staff role does not include bot.manage.";
  return e.message ?? "The request failed.";
}

function canDelete(status: BroadcastSummary["status"]): boolean {
  return status === "DRAFT" || status === "CANCELLED" || status === "FAILED";
}

/** Fresh recipient counts for the destinations that use the audience. */
export interface BroadcastReachCounts {
  telegram: number | null;
  email: number | null;
  sms: number | null;
}

export function broadcastReachCounts(
  form: Pick<FormState, "sendToUsers" | "sendToEmail" | "sendToSms">,
  audience: BroadcastAudienceOption | null | undefined,
): BroadcastReachCounts {
  return {
    telegram: form.sendToUsers ? (audience?.recipients ?? null) : null,
    email: form.sendToEmail ? (audience?.emailRecipients ?? null) : null,
    sms: form.sendToSms ? (audience?.smsRecipients ?? null) : null,
  };
}

/** The immutable audience snapshot shown in an open Send confirmation. */
export interface BroadcastSendPlan {
  sendToUsers: boolean;
  sendToEmail: boolean;
  sendToSms: boolean;
  channelTarget: string | null;
  audienceLabel: string;
  counts: BroadcastReachCounts;
}

export interface BroadcastSendConfirmation {
  ok: boolean;
  /** Destination labels whose fresh count is unavailable. */
  missing: string[];
  title: string;
  description: string;
  confirmLabel: string;
}

/**
 * Builds the irreversible Send confirmation from fresh audience counts.
 *
 * A missing count is never treated as zero. The caller must keep the modal
 * closed and ask the operator to recount until every audience-backed
 * destination has a current count.
 */
export function buildBroadcastSendConfirmation(
  input: BroadcastSendPlan,
): BroadcastSendConfirmation {
  const normalizeCount = (value: number | null | undefined): number | null =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : null;
  const telegramCount = normalizeCount(input.counts.telegram);
  const emailCount = normalizeCount(input.counts.email);
  const smsCount = normalizeCount(input.counts.sms);

  const missing: string[] = [];
  // Treat a missing or malformed count as unavailable. It must never become a
  // zero in an irreversible confirmation.
  if (input.sendToUsers && telegramCount === null) missing.push("Telegram");
  if (input.sendToEmail && emailCount === null) missing.push("email");
  if (input.sendToSms && smsCount === null) missing.push("SMS");

  if (missing.length > 0) {
    return {
      ok: false,
      missing,
      title: "Recipient counts unavailable",
      description: `Fresh recipient counts are unavailable for ${missing.join(
        ", ",
      )}. Recount recipients before sending.`,
      confirmLabel: "Recount recipients",
    };
  }

  const parts: string[] = [];
  if (input.sendToUsers) {
    const count = telegramCount ?? 0;
    parts.push(
      count === 0
        ? `no Telegram messages because no linked ${input.audienceLabel.toLowerCase()} members matched`
        : `one Telegram message to each of ${count.toLocaleString()} linked ${input.audienceLabel.toLowerCase()} members; Telegram must accept each message`,
    );
  }
  if (input.sendToEmail) {
    const count = emailCount ?? 0;
    parts.push(
      count === 0
        ? "no emails because no verified, subscribed addresses matched"
        : `one email to each of ${count.toLocaleString()} verified, subscribed addresses; the email provider must accept each message`,
    );
  }
  if (input.sendToSms) {
    const count = smsCount ?? 0;
    parts.push(
      count === 0
        ? "no SMS messages because no verified phones that have not opted out matched"
        : `one SMS to each of ${count.toLocaleString()} verified phones that have not opted out; the SMS provider must accept each message`,
    );
  }
  if (input.channelTarget) {
    parts.push(
      `one Telegram channel post in ${input.channelTarget}; Telegram must accept the post`,
    );
  }

  const destinationCount =
    Number(input.sendToUsers) +
    Number(input.sendToEmail) +
    Number(input.sendToSms) +
    Number(Boolean(input.channelTarget));

  return {
    ok: true,
    missing,
    title:
      destinationCount > 1
        ? "Send to every selected destination?"
        : input.channelTarget
          ? "Post to the channel?"
          : input.sendToEmail
            ? "Email this broadcast?"
            : input.sendToSms
              ? "Text this broadcast?"
              : "Send this broadcast?",
    description: `This starts ${parts.join("; ")}. Sending starts immediately and cannot be recalled. Provider acceptance confirms that the provider accepted a message; it is not a handset receipt.`,
    confirmLabel:
      destinationCount > 1
        ? "Send now"
        : input.channelTarget
          ? "Post now"
          : input.sendToEmail
            ? `Email ${(emailCount ?? 0).toLocaleString()}`
            : input.sendToSms
              ? `Text ${(smsCount ?? 0).toLocaleString()}`
              : `Send to ${(telegramCount ?? 0).toLocaleString()}`,
  };
}

export type SmsLegState =
  | "not-started"
  | "sending"
  | "provider-unavailable"
  | "no-recipients"
  | "unconfirmed"
  | "not-accepted"
  | "partially-accepted"
  | "accepted"
  | "cancelled-before-acceptance"
  | "cancelled-after-acceptance";

export interface SmsLegStatus {
  state: SmsLegState;
  label: string;
  detail: string;
  isBad: boolean;
}

/**
 * Derives the SMS leg from durable counters, status, and the recorded error.
 *
 * `smsSentAt` alone is not evidence: it is absent when a provider is
 * unavailable and can also be absent after a cancellation that followed some
 * accepted messages.
 */
export function deriveSmsLegStatus(input: {
  status: BroadcastStatus;
  recipientCount: number | null;
  acceptedCount: number | null;
  failedCount: number | null;
  error: string | null;
}): SmsLegStatus {
  const providerUnavailable = Boolean(
    input.error && /not configured|provider (?:is )?unavailable/i.test(input.error),
  );
  // Normalize absent or malformed counters to the same unknown state as an
  // explicit null. A bad response must not turn an unknown outcome into zero.
  const normalizeCounter = (value: number | null | undefined): number | null =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : null;
  const recipientCount = normalizeCounter(input.recipientCount);
  const acceptedCount = normalizeCounter(input.acceptedCount);
  const failedCount = normalizeCounter(input.failedCount);
  // A durable accepted counter is stronger evidence than a stale aggregate
  // error. Keep that acceptance visible (especially for a cancellation).
  const providerUnavailableWithoutAcceptance =
    providerUnavailable && !(acceptedCount !== null && acceptedCount > 0);
  if (providerUnavailableWithoutAcceptance) {
    return {
      state: "provider-unavailable",
      label: "SMS provider unavailable",
      detail:
        acceptedCount === null
          ? `${input.error} The durable acceptance counter is unavailable, so this does not prove whether any message was accepted.`
          : `${input.error} No provider acceptance was recorded.`,
      isBad: true,
    };
  }

  if (input.status === "DRAFT") {
    return {
      state: "not-started",
      label: "Not sent",
      detail: "The SMS leg has not started.",
      isBad: false,
    };
  }
  if (input.status === "SENDING") {
    return {
      state: "sending",
      label: "Sending…",
      detail:
        acceptedCount !== null && acceptedCount > 0
          ? `The provider has accepted ${acceptedCount.toLocaleString()} so far.`
          : "Provider acceptance is recorded as messages are confirmed.",
      isBad: false,
    };
  }
  if (input.status === "CANCELLED") {
    if (acceptedCount === null) {
      return {
        state: "unconfirmed",
        label: "Cancelled; provider acceptance is unknown",
        detail:
          "The durable SMS acceptance counter is unavailable, so this cancellation cannot prove whether the provider accepted any message.",
        isBad: true,
      };
    }
    const accepted = acceptedCount;
    if (accepted > 0) {
      return {
        state: "cancelled-after-acceptance",
        label: `Cancelled after the provider accepted ${accepted.toLocaleString()}`,
        detail:
          "The provider accepted these messages before cancellation. Acceptance is not a handset receipt.",
        isBad: false,
      };
    }
    return {
      state: "cancelled-before-acceptance",
      label: "Cancelled before provider acceptance",
      detail: "No provider acceptance was recorded before cancellation.",
      isBad: true,
    };
  }
  if (recipientCount === 0) {
    return {
      state: "no-recipients",
      label: "No eligible SMS recipients",
      detail: "No verified, subscribed phone matched; no provider acceptance was recorded.",
      isBad: true,
    };
  }
  if (acceptedCount === null) {
    return {
      state: "unconfirmed",
      label: "Provider acceptance was not recorded",
      detail:
        "The durable SMS acceptance counter is unavailable, so the provider acceptance outcome is unknown.",
      isBad: true,
    };
  }

  const accepted = acceptedCount;
  if (accepted === 0) {
    return {
      state: "not-accepted",
      label: "Provider accepted 0 messages",
      detail:
        failedCount === null
          ? "No provider acceptance was recorded; the failed-message counter is also unavailable. Acceptance is not a handset receipt."
          : failedCount > 0
            ? `The provider did not accept any of the ${recipientCount?.toLocaleString() ?? "known"} messages. Acceptance is not a handset receipt.`
            : "No provider acceptance was recorded. Acceptance is not a handset receipt.",
      isBad: true,
    };
  }
  if (failedCount === null) {
    return {
      state: "partially-accepted",
      label: `Provider accepted ${accepted.toLocaleString()} messages`,
      detail:
        "The failed-message counter is unavailable, so this does not prove that every other recipient was processed. Acceptance is not a handset receipt.",
      isBad: true,
    };
  }
  if (failedCount > 0) {
    return {
      state: "partially-accepted",
      label: `Provider accepted ${accepted.toLocaleString()} of ${(
        recipientCount ?? accepted + failedCount
      ).toLocaleString()} messages`,
      detail: `${failedCount.toLocaleString()} messages were not confirmed as accepted. Acceptance is not a handset receipt.`,
      isBad: true,
    };
  }
  return {
    state: "accepted",
    label: `Provider accepted ${accepted.toLocaleString()} messages`,
    detail: "The provider accepted these messages. Acceptance is not a handset receipt.",
    isBad: false,
  };
}

/** Test-send wording never turns provider acceptance into handset delivery. */
export function formatBroadcastTestToast(result: {
  telegramSent: boolean;
  emailSent: boolean;
  smsSent: boolean;
  warnings: string[];
}): string {
  const acceptedBy: string[] = [];
  if (result.telegramSent) acceptedBy.push("Telegram");
  if (result.emailSent) acceptedBy.push("the email provider");
  if (result.smsSent) acceptedBy.push("the SMS provider");
  const lead =
    acceptedBy.length > 0
      ? `Provider accepted the test through ${acceptedBy.join(" and ")}.`
      : "No provider accepted the test.";
  const warnings = result.warnings.length > 0 ? ` ${result.warnings.join(" ")}` : "";
  return `${lead} Provider acceptance is not a handset receipt.${warnings}`;
}

/** Provider evidence wording for one durable delivery row. */
export function describeSmsProviderEvidence(
  provider: string | null | undefined,
): string {
  const providerId = provider?.trim();
  return providerId
    ? `Provider: ${providerId}`
    : "No provider recorded for this row; a missing provider id does not prove whether a provider call was made.";
}

export const BROADCAST_CANCEL_COPY =
  "Delivery stops after the batch already in flight. Messages already accepted by Telegram, the email provider, or the SMS provider cannot be recalled. Provider acceptance is not a handset receipt.";

export default function BroadcastCenter() {
  const toast = useToast();
  const [audiences, setAudiences] = useState<BroadcastAudienceOption[]>([]);
  const [audiencesLoading, setAudiencesLoading] = useState(true);
  const [audiencesError, setAudiencesError] = useState<string | null>(null);
  const [channels, setChannels] = useState<BroadcastChannels | null>(null);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState<string | null>(null);
 const [presets, setPresets] = useState<BroadcastPreset[]>([]);
 const [presetKey, setPresetKey] = useState("");
  const [list, setList] = useState<BroadcastList | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  const [selected, setSelected] = useState<BroadcastDetail | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | {
    kind: "send" | "cancel" | "delete";
    id: string;
    /** Frozen when the Send confirmation opens; later recounts cannot change it. */
    plan?: BroadcastSendPlan;
  }>(null);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let alive = true;
    opsApi
      .broadcastPresets()
      .then((result) => {
        if (alive) setPresets(result.presets);
      })
      .catch(() => {
        /* Presets are a convenience; the composer still works without them. */
      });
    return () => {
      alive = false;
    };
  }, [reloadToken]);

  const refresh = useCallback(() => setReloadToken((n) => n + 1), []);

  const loadList = useCallback(async () => {
    setListLoading(true);
    try {
      const data = await opsApi.broadcasts({
        page,
        limit: PAGE_SIZE,
        status: statusFilter || undefined,
        q: searchTerm || undefined,
      });
      setList(data);
      setListError(null);
    } catch (error) {
      setListError(describeError(error));
    } finally {
      setListLoading(false);
    }
  }, [page, statusFilter, searchTerm]);

  useEffect(() => {
    void loadList();
  }, [loadList, reloadToken]);

  const loadChannels = useCallback(async (): Promise<BroadcastChannels | null> => {
    setChannelsLoading(true);
    setChannelsError(null);
    try {
      const result = await opsApi.broadcastChannels();
      setChannels(result);
      return result;
    } catch (error) {
      setChannels(null);
      setChannelsError(describeError(error));
      return null;
    } finally {
      setChannelsLoading(false);
    }
  }, []);

  const loadAudiences = useCallback(
    async (): Promise<BroadcastAudienceOption[] | null> => {
      setAudiencesLoading(true);
      setAudiencesError(null);
      try {
        const result = await opsApi.broadcastAudiences();
        setAudiences(result.audiences);
        return result.audiences;
      } catch (error) {
        // A failed recount must not leave stale numbers looking current.
        setAudiences([]);
        setAudiencesError(describeError(error));
        return null;
      } finally {
        setAudiencesLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadChannels();
  }, [loadChannels, reloadToken]);

  useEffect(() => {
    void loadAudiences();
  }, [loadAudiences, reloadToken]);

  /* A run can take minutes. While this one is SENDING, poll the row so the
     counters and the cancel button track the worker instead of a snapshot. */
  useEffect(() => {
    if (!selected || selected.status !== "SENDING") return;
    const id = selected.id;
    const timer = window.setInterval(() => {
      void opsApi
        .broadcast(id)
        .then((detail) => {
          setSelected(detail);
          void loadList();
        })
        .catch(() => {
          /* Keep the last known counters; the next tick retries. */
        });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [selected, loadList]);

  useEffect(() => {
    if (list && page > list.pages) setPage(list.pages);
  }, [list, page]);

  const scrollToComposer = () => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    composerRef.current?.scrollIntoView({
      block: "start",
      behavior: reduce ? "auto" : "smooth",
    });
  };

  const openBroadcast = async (id: string) => {
    setFormError(null);
    try {
      const detail = await opsApi.broadcast(id);
      setSelected(detail);
      setEditingId(detail.id);
      setForm(fromDetail(detail));
      scrollToComposer();
    } catch (error) {
      setFormError(describeError(error));
    }
  };

  const startNew = () => {
    setSelected(null);
    setEditingId(null);
    setForm(EMPTY_FORM);
    setPresetKey("");
    setFormError(null);
    scrollToComposer();
  };

  const applyPreset = () => {
    const preset = presets.find((item) => item.key === presetKey);
    if (!preset) return;
    setForm((prev) => ({
      ...prev,
      name: preset.name,
      heading: preset.heading,
      body: preset.body,
      imageUrl: "",
      emailSubject: preset.emailSubject,
      linkLabel: preset.linkLabel ?? "",
      linkUrl: preset.linkUrl ?? "",
      audience: preset.audience,
    }));
    setFormError(null);
    toast(
      preset.placeholders.length > 0
        ? `Template loaded. Replace ${preset.placeholders.join(", ")} before sending.`
        : "Template loaded. Review the copy before sending.",
    );
  };

  /** Creates or updates the draft; returns the saved row, or null on failure. */
  const persist = async (refreshAfter = true): Promise<BroadcastDetail | null> => {
    setFormError(null);
    try {
      const input = toInput(form);
      const saved = editingId
        ? await opsApi.updateBroadcast(editingId, input)
        : await opsApi.createBroadcast(input);
      setSelected(saved);
      setEditingId(saved.id);
      setForm(fromDetail(saved));
      if (refreshAfter) refresh();
      return saved;
    } catch (error) {
      setFormError(describeError(error));
      return null;
    }
  };

  const validateForm = (): string | null => {
    if (!trimmed(form.name)) {
      return "Enter an internal name before saving or sending.";
    }
    if (!form.sendToUsers && !form.channelTarget && !form.sendToEmail && !form.sendToSms) {
      return "Choose at least one destination: bot users, a channel, email, or SMS.";
    }
    if (form.sendToEmail && emailConfigurationState !== "available") {
      return emailConfigurationState === "error"
        ? "Could not confirm whether email delivery is configured. Retry the configuration check before sending email."
        : emailConfigurationState === "loading"
          ? "Email transport availability is still being checked. Wait for the configuration check before sending email."
          : "Email delivery is not configured on this server yet. Turn email off or ask a developer to add SMTP_HOST/SMTP_USER/SMTP_PASS or BREVO_API_KEY.";
    }
    if (form.sendToSms && smsConfigurationState !== "available") {
      return smsConfigurationState === "error"
        ? "Could not confirm whether SMS delivery is configured. Retry the configuration check before sending SMS."
        : smsConfigurationState === "loading"
          ? "SMS provider availability is still being checked. Wait for the configuration check before sending SMS."
          : "SMS delivery is not configured on this server yet. Turn SMS off or ask a developer to configure an SMS provider.";
    }
    if (form.channelTarget && channelConfigurationState !== "available") {
      return channelConfigurationState === "error"
        ? "Could not confirm whether channel publishing is available. Retry the configuration check before sending."
        : channelConfigurationState === "loading"
          ? "Channel publishing availability is still being checked. Wait for the configuration check before sending."
          : "That channel is not available on this server. Pick another destination.";
    }
    if (!trimmed(form.body)) {
      return "Enter the message body before saving or sending.";
    }
    if (exceedsTelegramBroadcastLimit(form)) {
      bodyRef.current?.focus();
      return `The message is ${composedLength(form)} characters. Telegram accepts ${draftLimit(form)} with ${form.imageUrl.trim() ? "an image" : "text only"}. Shorten the body and retry.`;
    }
    if (exceedsSmsBroadcastLimit(form)) {
      bodyRef.current?.focus();
      return `The visible SMS copy is ${smsComposedLength(form)} characters. SMS accepts ${SMS_CONTENT_LIMIT}. Shorten the message and retry.`;
    }
    return null;
  };

  const handleSave = async () => {
    const err = validateForm();
    if (err) {
      setFormError(err);
      return;
    }
    setBusy("save");
    const saved = await persist();
    setBusy(null);
    if (saved) toast(editingId ? "Draft updated." : "Draft saved.");
  };

  const handleTest = async () => {
    if (editable) {
      const err = validateForm();
      if (err) {
        setFormError(err);
        return;
      }
    }
    setBusy("test");
    let id = editingId;
    if (editable) {
      const saved = await persist();
      if (!saved) {
        setBusy(null);
        return;
      }
      id = saved.id;
    }
    if (!id) {
      setBusy(null);
      setFormError("Save the draft before sending a test.");
      return;
    }
    try {
      const result = await opsApi.testBroadcast(id);
      toast(formatBroadcastTestToast(result));
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setBusy(null);
    }
  };

  const handleSendRequest = async () => {
    const err = validateForm();
    if (err) {
      setFormError(err);
      return;
    }

    setBusy("save");
    try {
      const saved = await persist(false);
      if (!saved) return;
      if (saved.status !== "DRAFT") {
        setFormError("This broadcast has already been sent or cancelled.");
        return;
      }

      // Do not open an irreversible confirmation from a page-load snapshot or
      // from a draft's zeroed counters. Fetch the audience again and freeze the
      // returned counts and destinations into the plan shown to the operator.
      // A channel-only post has no audience count, so an unrelated audience
      // endpoint outage must not block it.
      const usesAudience =
        saved.sendToUsers || saved.sendToEmail || saved.sendToSms;
      const freshAudiences = usesAudience ? await loadAudiences() : [];
      if (usesAudience && !freshAudiences) {
        setFormError(
          "Could not load fresh recipient counts. Retry the recipient count before sending.",
        );
        return;
      }

      const freshAudience = freshAudiences?.find(
        (option) => option.audience === saved.audience,
      );
      const plan: BroadcastSendPlan = {
        sendToUsers: saved.sendToUsers,
        sendToEmail: saved.sendToEmail,
        sendToSms: saved.sendToSms,
        channelTarget: saved.channelTarget,
        audienceLabel:
          freshAudience?.label ?? AUDIENCE_LABELS[saved.audience],
        counts: broadcastReachCounts(
          {
            sendToUsers: saved.sendToUsers,
            sendToEmail: saved.sendToEmail,
            sendToSms: saved.sendToSms,
          },
          freshAudience,
        ),
      };
      const confirmation = buildBroadcastSendConfirmation(plan);
      if (!confirmation.ok) {
        setFormError(confirmation.description);
        return;
      }
      setConfirm({ kind: "send", id: saved.id, plan });
    } finally {
      setBusy(null);
    }
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    const { kind, id } = confirm;
    setBusy(kind);
    setFormError(null);
    try {
      if (kind === "send") {
        const detail = await opsApi.sendBroadcast(id);
        setSelected(detail);
        setEditingId(detail.id);
        setForm(fromDetail(detail));
        const destinations = [
          detail.sendToUsers ? "Telegram" : null,
          detail.sendToEmail ? "email" : null,
          detail.sendToSms ? "SMS" : null,
          detail.channelTarget ? `channel ${detail.channelTarget}` : null,
        ].filter((part): part is string => part !== null);
        toast(
          `Broadcast queued for ${destinations.join(", ") || "the selected destinations"}. Provider acceptance is recorded separately; it is not a handset receipt.`,
        );
      } else if (kind === "cancel") {
        const detail = await opsApi.cancelBroadcast(id);
        setSelected(detail);
        toast(
          "Broadcast cancelled. Messages already accepted by Telegram, the email provider, or the SMS provider cannot be recalled; provider acceptance is not a handset receipt.",
        );
      } else {
        await opsApi.deleteBroadcast(id);
        if (editingId === id) startNew();
        toast("Broadcast deleted.");
      }
      setConfirm(null);
      refresh();
    } catch (error) {
      setFormError(describeError(error));
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  };

  const duplicate = async (id: string) => {
    setBusy("duplicate");
    try {
      const copy = await opsApi.duplicateBroadcast(id);
      setSelected(copy);
      setEditingId(copy.id);
      setForm(fromDetail(copy));
      toast("Copied into a new draft.");
      refresh();
      scrollToComposer();
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setBusy(null);
    }
  };

  const audienceLabel = (audience: BroadcastAudience) =>
    audiences.find((option) => option.audience === audience)?.label ??
    AUDIENCE_LABELS[audience];

  const audienceOption = audiences.find((option) => option.audience === form.audience);
  const reach = audienceOption?.recipients ?? null;
  const emailReach = audienceOption?.emailRecipients ?? null;
  const smsReach = audienceOption?.smsRecipients ?? null;
  const emailConfigurationState: BroadcastConfigurationState = channelsError
    ? "error"
    : channelsLoading || !channels
      ? "loading"
      : channels.emailConfigured
        ? "available"
        : "unavailable";
  const smsConfigurationState: BroadcastConfigurationState = channelsError
    ? "error"
    : channelsLoading || !channels
      ? "loading"
      : channels.smsConfigured
        ? "available"
        : "unavailable";
  const channelConfigurationState: BroadcastConfigurationState = channelsError
    ? "error"
    : channelsLoading || !channels
      ? "loading"
      : channels.publishingEnabled && channels.channels.length > 0
        ? "available"
        : "unavailable";
  const channelPublishing = channelConfigurationState === "available";
  const smsProviderName = smsProviderLabel(channels?.smsProvider);
  const sendLabel =
    form.sendToUsers && reach !== null && !form.channelTarget && !form.sendToEmail && !form.sendToSms
      ? ` Send to ${reach.toLocaleString()}`
      : form.sendToEmail && !form.sendToUsers && !form.channelTarget && emailReach !== null
        ? ` Email ${emailReach.toLocaleString()}`
        : form.sendToSms && !form.sendToUsers && !form.channelTarget && !form.sendToEmail && smsReach !== null
          ? ` SMS ${smsReach.toLocaleString()}`
          : form.channelTarget && !form.sendToUsers && !form.sendToEmail && !form.sendToSms
            ? " Post broadcast"
            : " Send broadcast";
  const editable = !selected || selected.status === "DRAFT";
  const copyBudgets = broadcastCopyBudgets(form);
  const overLimit = copyBudgets.some(
    (budget) => budget.channel === "telegram" && budget.over,
  );
  const smsOverLimit = copyBudgets.some(
    (budget) => budget.channel === "sms" && budget.over,
  );
  const overAnyLimit = overLimit || smsOverLimit;
  const channelOptions = channels?.channels ?? [];

  // SMS counters are nullable on the wire: null means the server has no
  // durable count for this leg, which is not the same as zero accepted. The
  // panel says so rather than printing "null" or inventing a number.
  const showSmsCount = (value: number | null) =>
    value === null ? "—" : value.toLocaleString();

  const remainingSms = (sms: {
    smsRecipientCount: number | null;
    smsAcceptedCount: number | null;
    smsFailedCount: number | null;
  }) =>
    sms.smsRecipientCount === null ||
    sms.smsAcceptedCount === null ||
    sms.smsFailedCount === null
      ? "—"
      : Math.max(
          0,
          sms.smsRecipientCount - sms.smsAcceptedCount - sms.smsFailedCount,
        ).toLocaleString();

  const destinationsLabel = (broadcast: BroadcastSummary) => {
    const parts: string[] = [];
    if (broadcast.sendToUsers) parts.push(audienceLabel(broadcast.audience));
    if (broadcast.sendToEmail) parts.push("Email");
    if (broadcast.sendToSms) parts.push("SMS");
    if (broadcast.channelTarget) parts.push(broadcast.channelTarget);
    return parts.join(" + ");
  };


  const dirty = useMemo(() => {
    const base = selected ? fromDetail(selected) : EMPTY_FORM;
    return (Object.keys(base) as (keyof FormState)[]).some(
      (key) => base[key] !== form[key]
    );
  }, [selected, form]);

  const failures = selected
    ? selected.deliveries.filter((delivery) => delivery.status === "FAILED")
    : [];
  const emailFailures = selected
    ? selected.emailDeliveries.filter((delivery) => delivery.status === "FAILED")
    : [];
  const smsFailures = selected
    ? selected.smsDeliveries.filter((delivery) => delivery.status === "FAILED")
    : [];
  const smsLegStatus = selected?.sendToSms
    ? deriveSmsLegStatus({
        status: selected.status,
        recipientCount: selected.smsRecipientCount,
        acceptedCount: selected.smsAcceptedCount,
        failedCount: selected.smsFailedCount,
        error: selected.smsError,
      })
    : null;

  const confirmView = (() => {
    if (!confirm) return null;
    if (confirm.kind === "send") {
      // Only the frozen plan is used here. A background recount or list refresh
      // must not change an irreversible confirmation that is already open.
      if (!confirm.plan) return null;
      const confirmation = buildBroadcastSendConfirmation(confirm.plan);
      if (!confirmation.ok) return null;
      return {
        title: confirmation.title,
        description: confirmation.description,
        confirmLabel: confirmation.confirmLabel,
      };
    }
    if (confirm.kind === "cancel") {
      return {
        title: "Cancel this broadcast?",
        description: BROADCAST_CANCEL_COPY,
        confirmLabel: "Cancel broadcast",
      };
    }
    return {
      title: "Delete this broadcast?",
      description:
        "The draft and any delivery evidence for it are removed. This cannot be undone.",
      confirmLabel: "Delete broadcast",
    };
  })();

  return (
    <div className="fade">
      <div className="bc-grid">
        <div ref={composerRef}>
          <Card className="card-pad">
            <form
              className="bc-form"
              aria-labelledby="bc-compose-title"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSave();
              }}
            >
              <h2 className="sec-title" id="bc-compose-title" style={{ marginTop: 0 }}>
                <Megaphone size={16} />
                <span style={{ flex: 1 }}>
                  {editingId ? "Edit broadcast" : "New broadcast"}
                </span>
                {dirty ? <span className="hint">Unsaved changes</span> : null}
              </h2>

              {presets.length > 0 ? (
                <fieldset className="field bc-preset" disabled={!editable}>
                  <legend className="field-l">
                    <span>Common messages</span>
                  </legend>
                  <div className="bc-preset-row">
                    <label className="visually-hidden" htmlFor="bc-preset">
                      Choose a common message
                    </label>
                    <select
                      id="bc-preset"
                      name="preset"
                      className="sel"
                      value={presetKey}
                      onChange={(event) => setPresetKey(event.target.value)}
                    >
                      <option value="">Choose a template…</option>
                      {(Object.keys(PRESET_CATEGORY_LABELS) as Array<
                        BroadcastPreset["category"]
                      >).map((category) => {
                        const options = presets.filter((preset) => preset.category === category);
                        if (options.length === 0) return null;
                        return (
                          <optgroup key={category} label={PRESET_CATEGORY_LABELS[category]}>
                            {options.map((preset) => (
                              <option key={preset.key} value={preset.key}>
                                {preset.label}
                              </option>
                            ))}
                          </optgroup>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!presetKey || !editable}
                      onClick={applyPreset}
                    >
                      <LayoutTemplate size={14} /> Use template
                    </button>
                  </div>
                  {(() => {
                    const activePreset = presets.find((preset) => preset.key === presetKey);
                    if (!activePreset) {
                      return (
                        <p className="hint">
                          Start from a ready-written announcement. You can change every word before
                          saving; nothing is sent until you press Send.
                        </p>
                      );
                    }
                    return (
                      <p className="hint">
                        {activePreset.description}
                        {activePreset.placeholders.length > 0
                          ? ` Replace ${activePreset.placeholders.join(", ")} before sending.`
                          : ""}
                      </p>
                    );
                  })()}
                </fieldset>
              ) : null}

              {!editable ? (
                <p className="hint">
                  This broadcast is {selected?.status.toLowerCase()} and can no longer be edited. Duplicate it to make changes.
                </p>
              ) : null}

              <div className="field">
                <label className="field-l" htmlFor="bc-name">
                  <span>Internal name</span>
                  <em>{form.name.length}/120</em>
                </label>
                <input
                  id="bc-name"
                  name="name"
                  className="inp"
                  type="text"
                  value={form.name}
                  maxLength={120}
                  required
                  readOnly={!editable}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="bc-name-hint"
                  onChange={(event) => {
                    setFormError(null);
                    setForm((prev) => ({ ...prev, name: event.target.value }));
                  }}
                />
                <p className="hint" id="bc-name-hint">
                  Admin-only label. Members never see it; it is what the library and delivery log show.
                </p>
              </div>

              <fieldset className="field bc-dest" disabled={!editable}>
  <legend className="field-l">
    <span>Destinations</span>
  </legend>
  <div className="bc-dest-list">
    <label className="bc-dest-opt" htmlFor="bc-send-users">
      <input
        id="bc-send-users"
        name="sendToUsers"
        type="checkbox"
        checked={form.sendToUsers}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({ ...prev, sendToUsers: event.target.checked }));
        }}
      />
      <span>
        <strong>Bot users</strong>
        <small>
          {audiencesLoading
            ? "Counting reachable members…"
            : audiencesError
              ? "Recipient count unavailable. Retry the recount."
              : reach !== null
                ? `${reach.toLocaleString()} reachable now`
                : "Recipient count unavailable"}
        </small>
      </span>
    </label>
    <label className="bc-dest-opt" htmlFor="bc-send-channel">
      <input
        id="bc-send-channel"
        name="postToChannel"
        type="checkbox"
        checked={form.channelTarget !== ""}
        disabled={!channelPublishing && !form.channelTarget}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({
            ...prev,
            channelTarget: event.target.checked ? channelOptions[0]?.id ?? "" : "",
          }));
        }}
      />
      <span>
        <strong>Telegram channel</strong>
        <small>
          {channelConfigurationState === "loading"
            ? "Checking channel publishing availability…"
            : channelConfigurationState === "error"
              ? "Could not confirm channel availability. Retry the configuration check."
              : channelPublishing
                ? "One post in the selected channel"
                : "No channel is allow-listed on this server"}
        </small>
      </span>
    </label>
    <label className="bc-dest-opt" htmlFor="bc-send-email">
      <input
        id="bc-send-email"
        name="sendToEmail"
        type="checkbox"
        checked={form.sendToEmail}
        disabled={emailConfigurationState === "unavailable" && !form.sendToEmail}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({ ...prev, sendToEmail: event.target.checked }));
        }}
      />
      <span>
        <strong>Email</strong>
        <small>
          {emailConfigurationState === "loading"
            ? "Checking email transport availability…"
            : emailConfigurationState === "error"
              ? "Could not confirm email availability. Retry the configuration check."
              : emailConfigurationState === "unavailable"
                ? "No email transport is configured on this server"
                : audiencesLoading
                  ? "Counting verified, subscribed addresses…"
                  : audiencesError
                    ? "Recipient count unavailable. Retry the recount."
                    : emailReach !== null
                      ? `${emailReach.toLocaleString()} verified, subscribed addresses`
                      : "Recipient count unavailable"}
        </small>
      </span>
    </label>
    <label className="bc-dest-opt" htmlFor="bc-send-sms">
      <input
        id="bc-send-sms"
        name="sendToSms"
        type="checkbox"
        checked={form.sendToSms}
        disabled={smsConfigurationState === "unavailable" && !form.sendToSms}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({ ...prev, sendToSms: event.target.checked }));
        }}
      />
      <span>
        <strong>SMS</strong>
        <small>
          {smsConfigurationState === "loading"
            ? "Checking SMS provider availability…"
            : smsConfigurationState === "error"
              ? "Could not confirm SMS provider availability. Retry the configuration check."
              : smsConfigurationState === "unavailable"
                ? "SMS delivery is not configured on this server."
                : audiencesLoading
                  ? "Counting verified phones that have not opted out…"
                  : audiencesError
                    ? "Recipient count unavailable. Retry the recount."
                    : smsReach !== null
                      ? `${smsReach.toLocaleString()} verified phones that have not opted out`
                      : "Recipient count unavailable"}
          {smsConfigurationState === "available" ? (
            <span className="hint">
              {smsProviderName
                ? `Provider: ${smsProviderName}. Provider acceptance is recorded; it is not a handset receipt.`
                : "No provider id was recorded for the server configuration; a missing provider id does not prove whether a provider call was made."}
            </span>
          ) : null}
        </small>
      </span>
    </label>
  </div>
  {channelsError ? (
    <div className="bc-error" role="alert">
      <AlertTriangle size={13} aria-hidden="true" /> Could not load broadcast provider configuration: {channelsError}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy !== null || channelsLoading}
        onClick={() => void loadChannels()}
      >
        <RefreshCw size={13} /> Retry configuration check
      </button>
    </div>
  ) : null}
  {audiencesError ? (
    <div className="bc-error" role="alert">
      <AlertTriangle size={13} aria-hidden="true" /> Could not count broadcast recipients: {audiencesError}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy !== null || audiencesLoading}
        onClick={() => void loadAudiences()}
      >
        <RefreshCw size={13} /> Retry recipient count
      </button>
    </div>
  ) : null}
  {form.channelTarget ? (
    <div className="bc-channel-pick">
      <label className="field-l" htmlFor="bc-channel">
        <span>Channel</span>
      </label>
      <select
        id="bc-channel"
        name="channelTarget"
        className="sel"
        value={form.channelTarget}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({ ...prev, channelTarget: event.target.value }));
        }}
      >
        {channelOptions.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <p className="hint">
        The list comes from PUBLISHING_ALLOWED_CHANNELS. The bot must be an
        administrator of the channel.
      </p>
    </div>
  ) : null}
</fieldset>

<div className="field">
 <label className="field-l" htmlFor="bc-audience">
                  <span>Audience</span>
                </label>
                <select
                  id="bc-audience"
                  name="audience"
                  className="sel"
                  value={form.audience}
                  disabled={!editable}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      audience: event.target.value as BroadcastAudience,
                    }))
                  }
                >
                  {(audiences.length > 0
                    ? audiences.map((option) => ({
                        audience: option.audience,
                        label: option.label,
                        recipients: option.recipients,
                        emailRecipients: option.emailRecipients,
                        smsRecipients: option.smsRecipients,
                      }))
                    : (Object.keys(AUDIENCE_LABELS) as BroadcastAudience[]).map((audience) => ({
                        audience,
                        label: AUDIENCE_LABELS[audience],
                        recipients: null as number | null,
                        emailRecipients: null as number | null,
                        smsRecipients: null as number | null,
                      }))
                  ).map((option) => (
                    <option key={option.audience} value={option.audience}>
                      {option.label}
                      {option.recipients !== null
                        ? ` — ${option.recipients.toLocaleString()} Telegram`
                        : ""}
                      {option.emailRecipients !== null && form.sendToEmail
                        ? ` · ${option.emailRecipients.toLocaleString()} email`
                        : ""}
                      {option.smsRecipients !== null && form.sendToSms
                        ? ` · ${option.smsRecipients.toLocaleString()} SMS`
                        : ""}
                    </option>
                  ))}
                </select>
                <p className="hint">
                  {!form.sendToUsers && !form.sendToEmail && !form.sendToSms && !form.channelTarget
 ? "Audience is ignored while every destination is off."
 : audiencesLoading
  ? "Counting the selected audience…"
  : audiencesError
  ? "Recipient counts are unavailable. Retry the count before sending."
  : audienceOption?.description ??
                    "Telegram counts members with a linked chat; email counts verified addresses that have not unsubscribed; SMS counts verified phones that have not opted out. Guests and suspended accounts are excluded."}
                </p>
              </div>

              {form.sendToEmail ? (
                <div className="field">
                  <label className="field-l" htmlFor="bc-email-subject">
                    <span>Email subject</span>
                    <em>{form.emailSubject.length}/160</em>
                  </label>
                  <input
                    id="bc-email-subject"
                    name="emailSubject"
                    className="inp"
                    type="text"
                    value={form.emailSubject}
                    maxLength={160}
                    readOnly={!editable}
                    placeholder="A new version of Yekis is ready"
                    aria-describedby="bc-email-subject-hint"
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, emailSubject: event.target.value }))
                    }
                  />
                  <p className="hint" id="bc-email-subject-hint">
                    Used only for the email leg. Leave it empty and the API uses the heading, then
                    the internal name. Delivery is skipped for unverified addresses and anyone who
                    unsubscribed.
                  </p>
                </div>
              ) : null}

              <div className="field">
                <label className="field-l" htmlFor="bc-heading">
                  <span>Heading (optional)</span>
                  <em>{form.heading.length}/200</em>
                </label>
                <input
                  id="bc-heading"
                  name="heading"
                  className="inp"
                  type="text"
                  value={form.heading}
                  maxLength={200}
                  readOnly={!editable}
                  placeholder="A short, bold title"
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, heading: event.target.value }))
                  }
                />
              </div>

              <div className="field">
                <label className="field-l" htmlFor="bc-body">
                  <span>Message</span>
                  <em className={overAnyLimit ? "over" : undefined}>
                    {copyBudgets.length === 0
                      ? "No channel copy limit"
                      : copyBudgets
                          .map(
                            (budget) =>
                              `${budget.label} ${budget.used.toLocaleString()}/${budget.limit.toLocaleString()}`,
                          )
                          .join(" · ")}
                  </em>
                </label>
                <textarea
                  id="bc-body"
                  name="body"
                  ref={bodyRef}
                  className="inp-t"
                  rows={9}
                  value={form.body}
                  maxLength={MAX_TEXT}
                  required
                  readOnly={!editable}
                  aria-invalid={overAnyLimit}
                  aria-describedby={[
                    "bc-body-hint",
                    overLimit ? "bc-telegram-limit-error" : null,
                    smsOverLimit ? "bc-sms-limit-error" : null,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onChange={(event) => {
                    setFormError(null);
                    setForm((prev) => ({ ...prev, body: event.target.value }));
                  }}
                />
                <p className="hint" id="bc-body-hint" aria-live="polite">
                  {copyBudgets.length === 0
                    ? "No Telegram or SMS character budget applies to this draft. "
                    : copyBudgets
                        .map((budget) =>
                          budget.channel === "telegram"
                            ? form.imageUrl.trim()
                              ? `Telegram image captions allow ${MAX_CAPTION.toLocaleString()} characters. `
                              : `Telegram text allows ${MAX_TEXT.toLocaleString()} characters. `
                            : `The visible SMS copy is ${budget.used.toLocaleString()}/${budget.limit.toLocaleString()} characters. `,
                        )
                        .join("")}
                  Line breaks are kept. Markup is not interpreted: the backend escapes the text, so what you type is what members read.
                </p>
              </div>

              <div className="field">
                <label className="field-l" htmlFor="bc-image">
                  <span>Image URL (optional)</span>
                </label>
                <input
                  id="bc-image"
                  name="imageUrl"
                  className="inp"
                  type="url"
                  value={form.imageUrl}
                  maxLength={500}
                  readOnly={!editable}
                  placeholder="https://cdn.example.com/announcement.png"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="bc-image-hint"
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, imageUrl: event.target.value }))
                  }
                />
                <p className="hint" id="bc-image-hint">
                  {hasTelegramBroadcastDestination(form)
                    ? "A public HTTPS image. With an image the whole Telegram caption (heading and body) must fit in 1,024 characters. If Telegram cannot fetch it, the message is sent as text."
                    : "Images are sent only through Telegram. This SMS-only draft will not include the image."}
                </p>
              </div>

              <div className="field">
                <label className="field-l" htmlFor="bc-link">
                  <span>Button URL (optional)</span>
                </label>
                <input
                  id="bc-link"
                  name="linkUrl"
                  className="inp"
                  type="url"
                  value={form.linkUrl}
                  maxLength={500}
                  readOnly={!editable}
                  placeholder="https://yekis.com/…"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, linkUrl: event.target.value }))
                  }
                />
              </div>

              <div className="field">
                <label className="field-l" htmlFor="bc-link-label">
                  <span>Button label (optional)</span>
                  <em>{form.linkLabel.length}/60</em>
                </label>
                <input
                  id="bc-link-label"
                  name="linkLabel"
                  className="inp"
                  type="text"
                  value={form.linkLabel}
                  maxLength={60}
                  readOnly={!editable || !form.linkUrl.trim()}
                  placeholder="Open the announcement"
                  aria-describedby="bc-link-label-hint"
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, linkLabel: event.target.value }))
                  }
                />
                <p className="hint" id="bc-link-label-hint">
                  Shown only when a button URL is set. Without a label the button reads Open.
                </p>
              </div>

              {overLimit ? (
                <p className="bc-error" id="bc-telegram-limit-error" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" /> The message is over the Telegram limit. Shorten it, or remove the image to raise the limit to 4,096 characters.
                </p>
              ) : null}

              {smsOverLimit ? (
                <p className="bc-error" id="bc-sms-limit-error" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" /> The visible SMS copy is {smsComposedLength(form).toLocaleString()} characters, over the {SMS_CONTENT_LIMIT.toLocaleString()}-character limit. Shorten it before sending.
                </p>
              ) : null}

              {formError ? (
                <p className="bc-error" role="alert">
                  {formError}
                </p>
              ) : null}

              <div className="bc-actions">
                <button type="submit" className="btn btn-tone-success" disabled={busy !== null || !editable}>
                  <Save size={14} /> {editingId ? "Save changes" : "Save draft"}
                </button>
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle"
                  disabled={busy !== null}
                  onClick={() => void handleTest()}
                >
                  <FlaskConical size={14} /> {busy === "test" ? "Sending test…" : "Send test to me"}
                </button>
                {editable ? (
                  <button
                    type="button"
                    className="btn btn-tone-danger"
                    disabled={busy !== null || overAnyLimit}
                    onClick={() => void handleSendRequest()}
                  >
                    <Send size={14} />
                    {sendLabel}
                  </button>
                ) : null}
                <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={startNew}>
                  <Megaphone size={14} /> New
                </button>
              </div>
              <p className="hint">
                Sending asks for confirmation and is audited. Only a saved draft can be sent; the send button saves pending edits first.
              </p>
            </form>
          </Card>
        </div>

        <div className="bc-side">
          {hasTelegramBroadcastDestination(form) ? (
            <Card className="card-pad">
              <h2 className="sec-title">
                <Send size={16} /> Telegram preview
              </h2>
              <div className="bc-phone">
                <div className="bc-bubble">
                  {form.imageUrl.trim() ? (
                    <img
                      className="bc-image"
                      src={form.imageUrl.trim()}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : null}
                  {form.heading.trim() ? (
                    <strong>{form.heading.trim()}</strong>
                  ) : null}
                  <p>{form.body.trim() || "Your announcement appears here as members will see it."}</p>
                  {form.linkUrl.trim() ? (
                    <span className="bc-link">
                      <Link2 size={13} aria-hidden="true" />
                      {form.linkLabel.trim() || "Open"}
                    </span>
                  ) : null}
                </div>
                <p className="hint">
                  Bold heading, exact line breaks and an inline button. Links inside the body are plain text, so use the button for the main call to action.
                </p>
              </div>
            </Card>
          ) : null}

          {form.sendToSms ? (
            <Card className="card-pad">
              <h2 className="sec-title">
                <Smartphone size={16} /> SMS preview
              </h2>
              <div className="bc-phone">
                <div className="bc-bubble" style={{ whiteSpace: "pre-wrap" }}>
                  <p>
                    {smsComposedText(form) ||
                      "Your announcement appears here as members will receive it by SMS."}
                  </p>
                </div>
                <p className="hint">
                  Plain text only; exact line breaks are kept. Each live message adds a signed opt-out line and link after this copy. A test message is prefixed [Test] and omits the opt-out link.
                </p>
              </div>
            </Card>
          ) : null}

          <Card className="card-pad">
            <h2 className="sec-title">
              <Users size={16} /> Reach
            </h2>
            <span className="eyebrow">
              {form.sendToUsers || form.sendToEmail || form.sendToSms ? audienceLabel(form.audience) : "No audience"}
            </span>
            <div className="bc-reach">
              <strong>
                {!form.sendToUsers ? "—" : reach === null ? "—" : reach.toLocaleString()}
              </strong>
              <span className="hint">
                {!form.sendToUsers
                  ? "Telegram direct messages are off"
                  : audiencesLoading
                    ? "counting reachable members…"
                    : audiencesError
                      ? "recipient count unavailable"
                      : reach === null
                        ? "recipient count unavailable"
                        : `${reach.toLocaleString()} linked members can receive this now`}
              </span>
            </div>
            {form.sendToEmail ? (
              <div className="bc-reach">
                <strong>{emailReach === null ? "—" : emailReach.toLocaleString()}</strong>
                <span className="hint">
                  {emailConfigurationState === "loading"
                    ? "checking email transport availability…"
                    : emailConfigurationState === "error"
                      ? "email availability could not be confirmed"
                      : emailConfigurationState === "unavailable"
                        ? "email is not configured on this server"
                        : audiencesLoading
                          ? "counting verified, subscribed addresses…"
                          : audiencesError
                            ? "recipient count unavailable"
                            : emailReach === null
                              ? "recipient count unavailable"
                              : `${emailReach.toLocaleString()} verified addresses can receive this email now`}
                </span>
              </div>
            ) : null}
            {form.sendToSms ? (
              <div className="bc-reach">
                <strong>{smsReach === null ? "—" : smsReach.toLocaleString()}</strong>
                <span className="hint">
                  {smsConfigurationState === "loading"
                    ? "checking SMS provider availability…"
                    : smsConfigurationState === "error"
                      ? "SMS availability could not be confirmed"
                      : smsConfigurationState === "unavailable"
                        ? "SMS is not configured on this server"
                        : audiencesLoading
                          ? "counting verified phones that have not opted out…"
                          : audiencesError
                            ? "recipient count unavailable"
                            : smsReach === null
                              ? "recipient count unavailable"
                              : `${smsReach.toLocaleString()} verified phones can receive this SMS; ${
                                  smsProviderName
                                    ? `${smsProviderName} records provider acceptance, not a handset receipt`
                                    : "no provider id was recorded, which does not prove whether a provider call was made"
                                }`}
                </span>
              </div>
            ) : null}
            <p className="hint">
              Counts are refreshed again before the Send confirmation opens: Telegram needs a
              linked chat; email needs a verified address that has not unsubscribed; SMS needs a
              verified phone that has not opted out. Guests and suspended accounts are excluded.
              An unavailable count is shown as unavailable, never as zero.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={refresh}>
              <RefreshCw size={13} /> Recount and refresh
            </button>
          </Card>
        </div>
      </div>

      {selected ? (
        <Card className="card-pad" style={{ marginTop: 16 }}>
          <h2 className="sec-title">
            <History size={16} /> Delivery log
          </h2>
          <div className="bc-log-head">
            <div>
              <strong>{selected.name}</strong>
              <p className="hint">
                {destinationsLabel(selected)} · {selected.sentAt ? `finished ${dts(selected.sentAt)}` : selected.queuedAt ? `queued ${dts(selected.queuedAt)}` : `created ${dts(selected.createdAt)}`}
                {selected.createdBy ? ` · by ${selected.createdBy.displayName ?? selected.createdBy.email}` : ""}
              </p>
            </div>
            <Pill s={selected.status} />
          </div>
          <div className="bc-stats">
 <div className="bc-stat">
 <span className="eyebrow">Members</span>
 <strong>{selected.sendToUsers ? selected.recipientCount.toLocaleString() : "—"}</strong>
 </div>
 <div className="bc-stat">
 <span className="eyebrow">Accepted</span>
 <strong>{selected.sendToUsers ? selected.deliveredCount.toLocaleString() : "—"}</strong>
 </div>
 <div className="bc-stat">
 <span className="eyebrow">Failed</span>
 <strong>{selected.sendToUsers ? selected.failedCount.toLocaleString() : "—"}</strong>
 </div>
 <div className="bc-stat">
 <span className="eyebrow">Remaining</span>
 <strong>
 {selected.sendToUsers
 ? Math.max(
 0,
 selected.recipientCount - selected.deliveredCount - selected.failedCount
 ).toLocaleString()
 : "—"}
 </strong>
 </div>
 </div>

           {selected.sendToEmail ? (
            <>
              <h2 className="sec-title" style={{ marginTop: 16 }}>
                <Mail size={15} /> Email delivery
              </h2>
              <div className="bc-stats">
                <div className="bc-stat">
                  <span className="eyebrow">Recipients</span>
                  <strong>{selected.emailRecipientCount.toLocaleString()}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Accepted</span>
                  <strong>{selected.emailDeliveredCount.toLocaleString()}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Failed</span>
                  <strong>{selected.emailFailedCount.toLocaleString()}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Remaining</span>
                  <strong>
                    {Math.max(
                      0,
                      selected.emailRecipientCount -
                        selected.emailDeliveredCount -
                        selected.emailFailedCount,
                    ).toLocaleString()}
                  </strong>
                </div>
              </div>
              <div
                className={
                  selected.emailFailedCount > 0 || selected.emailError
                    ? "bc-channel-state is-bad"
                    : "bc-channel-state"
                }
              >
                <div>
                  <span className="eyebrow">Email</span>
                  <strong>
                    {selected.emailSentAt
                      ? `Sent ${dts(selected.emailSentAt)}`
                      : selected.status === "SENDING"
                        ? "Sending…"
                        : "Not sent"}
                  </strong>
                </div>
                <span className="hint">
                  {selected.emailError ??
                    "Each recipient gets a signed unsubscribe link. Unverified addresses and opted-out members are skipped."}
                </span>
              </div>
            </>
          ) : null}

          {selected.sendToSms ? (
            <>
              <h2 className="sec-title" style={{ marginTop: 16 }}>
                <Smartphone size={15} /> SMS delivery
              </h2>
              <div className="bc-stats" aria-label="SMS delivery counters">
                <div className="bc-stat">
                  <span className="eyebrow">Recipients</span>
                  <strong>{showSmsCount(selected.smsRecipientCount)}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Accepted</span>
                  <strong>{showSmsCount(selected.smsAcceptedCount)}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Failed</span>
                  <strong>{showSmsCount(selected.smsFailedCount)}</strong>
                </div>
                <div className="bc-stat">
                  <span className="eyebrow">Remaining</span>
                  <strong>{remainingSms(selected)}</strong>
                </div>
              </div>
              <div
                className={
                  smsLegStatus?.isBad ||
                  (selected.smsFailedCount ?? 0) > 0 ||
                  selected.smsError
                    ? "bc-channel-state is-bad"
                    : "bc-channel-state"
                }
              >
                <div>
                  <span className="eyebrow">SMS</span>
                  <strong>
                    {smsLegStatus?.label ?? "Provider acceptance status unavailable"}
                  </strong>
                </div>
                <span className="hint">
                  {smsLegStatus?.detail ??
                    "The durable provider-acceptance outcome is unavailable."}
                </span>
              </div>
            </>
          ) : null}

{selected.channelTarget ? (
 <div
 className={
 selected.channelStatus === "FAILED"
 ? "bc-channel-state is-bad"
 : "bc-channel-state"
 }
 >
 <div>
 <span className="eyebrow">Channel</span>
 <strong>{selected.channelTarget}</strong>
 </div>
 <span className="hint">
 {selected.channelStatus === "SENT"
 ? `Posted ${selected.channelSentAt ? dts(selected.channelSentAt) : ""}`
 : selected.channelStatus === "FAILED"
 ? selected.channelError ?? "Telegram refused the post."
 : selected.status === "SENDING"
 ? "Posting…"
 : "Not posted"}
 </span>
 {selected.channelMessageId && selected.channelTarget.startsWith("@") ? (
 <a
 className="btn btn-ghost btn-sm"
 href={`https://t.me/${selected.channelTarget.slice(1)}/${selected.channelMessageId}`}
 target="_blank"
 rel="noreferrer"
 >
 Open post
 </a>
 ) : null}
 </div>
 ) : null}

{selected.status === "SENDING" ? (
            <p className="hint">
              Delivery is running in the background. This log refreshes every few seconds; leaving the page does not stop the run.
            </p>
          ) : null}

          {selected.lastError ? (
            <p className="bc-error" role="alert">
              <AlertTriangle size={13} aria-hidden="true" /> {selected.lastError}
            </p>
          ) : null}

          {selected.sendToUsers && failures.length > 0 ? (
            <>
              <h2 className="sec-title" style={{ marginTop: 16 }}>
                <AlertTriangle size={15} /> Failed deliveries
              </h2>
              <ul className="bc-fail">
                {failures.slice(0, 20).map((delivery) => (
                  <li key={delivery.id}>
                    <span>
                      <strong>{delivery.user?.displayName ?? delivery.user?.email ?? delivery.chatId}</strong>
                      <br />
                      {delivery.error ?? "Telegram refused the message."}
                    </span>
                    <span className="mono">{delivery.chatId}</span>
                  </li>
                ))}
              </ul>
              {selected.failureCount > 20 ? (
                <p className="hint">
                  Showing the first 20 of {selected.failureCount.toLocaleString()} failures. The rest are in the delivery table.
                </p>
              ) : null}
            </>
          ) : null}

          {selected.sendToSms && smsFailures.length > 0 ? (
            <>
              <h2 className="sec-title" style={{ marginTop: 16 }}>
                <Smartphone size={15} /> Failed SMS messages
              </h2>
              <ul className="bc-fail">
                {smsFailures.slice(0, 20).map((delivery) => (
                  <li key={delivery.id}>
                    <span>
                      <strong>{delivery.user?.displayName ?? delivery.phone}</strong>
                      <br />
                      {delivery.error ?? "The SMS provider refused the message."}
                      <br />
                      <span className="hint">
                        {describeSmsProviderEvidence(delivery.provider)}
                      </span>
                    </span>
                    <span className="mono">{delivery.phone}</span>
                  </li>
                ))}
              </ul>
              {selected.smsFailureCount > 20 ? (
                <p className="hint">
                  Showing the first 20 of {selected.smsFailureCount.toLocaleString()} failed
                  messages. The API retains the full per-recipient log.
                </p>
              ) : null}
            </>
          ) : null}

          {selected.sendToEmail && emailFailures.length > 0 ? (
            <>
              <h2 className="sec-title" style={{ marginTop: 16 }}>
                <AlertTriangle size={15} /> Failed emails
              </h2>
              <ul className="bc-fail">
                {emailFailures.slice(0, 20).map((delivery) => (
                  <li key={delivery.id}>
                    <span>
                      <strong>{delivery.user?.displayName ?? delivery.email}</strong>
                      <br />
                      {delivery.error ?? "The email transport refused the message."}
                    </span>
                    <span className="mono">{delivery.email}</span>
                  </li>
                ))}
              </ul>
              {selected.emailFailureCount > 20 ? (
                <p className="hint">
                  Showing the first 20 of {selected.emailFailureCount.toLocaleString()} failed
                  emails. The API retains the full per-recipient log.
                </p>
              ) : null}
            </>
          ) : null}

          <div className="bc-actions" style={{ marginTop: 16 }}>
            {selected.status === "SENDING" ? (
              <button
                type="button"
                className="btn btn-tone-warning"
                disabled={busy !== null}
                onClick={() => setConfirm({ kind: "cancel", id: selected.id })}
              >
                Cancel broadcast
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy !== null}
              onClick={() => void duplicate(selected.id)}
            >
              <Copy size={14} /> Duplicate as draft
            </button>
            {canDelete(selected.status) ? (
              <button
                type="button"
                className="btn btn-tone-danger btn-subtle"
                disabled={busy !== null}
                onClick={() => setConfirm({ kind: "delete", id: selected.id })}
              >
                <Trash2 size={14} /> Delete
              </button>
            ) : null}
          </div>
        </Card>
      ) : null}

      <Card className="card-pad" style={{ marginTop: 16 }}>
        <div className="bc-library-head">
          <h2 className="sec-title" style={{ margin: 0 }}>
            <Megaphone size={16} /> Content library
          </h2>
          <div className="bc-filters">
            <label className="field">
              <span className="field-l">Status</span>
              <select
                className="sel"
                value={statusFilter}
                onChange={(event) => {
                  setPage(1);
                  setStatusFilter(event.target.value);
                }}
              >
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <search>
          <form
            className="bc-search"
            onSubmit={(event) => {
              event.preventDefault();
              setPage(1);
              setSearchTerm(searchDraft.trim());
            }}
          >
            <label className="field" htmlFor="bc-search">
              <span className="field-l">Search</span>
              <input
                id="bc-search"
                name="q"
                className="inp"
                type="search"
                value={searchDraft}
                placeholder="Name or message text"
                maxLength={120}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setSearchDraft(event.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-ghost">Search</button>
            {searchTerm ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setSearchDraft("");
                  setSearchTerm("");
                  setPage(1);
                }}
              >
                Clear
              </button>
            ) : null}
          </form>
        </search>

        <div style={{ marginTop: 14 }}>
          {listLoading && !list ? (
            <LoadingBox />
          ) : listError ? (
            <ErrorBox error={listError} reload={refresh} />
          ) : !list || list.items.length === 0 ? (
            <Empty
              icon={Megaphone}
              title="No broadcasts found"
              description="Compose an announcement above or clear the search and status filters."
            />
          ) : (
            <OpsTable
              heads={["Broadcast", "Audience", "Status", "Accepted", "Created", ""]}
              foot={(
                <Pager
                  page={list.page}
                  pages={list.pages}
                  total={list.total}
                  onPage={setPage}
                  unit="broadcasts"
                />
              )}
            >
              {list.items.map((broadcast) => (
                <tr key={broadcast.id}>
                  <td className="cell-main">
                    <button
                      type="button"
                      className="btn btn-tone-info btn-subtle btn-sm"
                      style={{
                        maxWidth: 240,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        justifyContent: "flex-start",
                        display: "inline-block",
                      }}
                      title={broadcast.name}
                      onClick={() => void openBroadcast(broadcast.id)}
                    >
                      {broadcast.name}
                    </button>
                    <p className="hint" style={{ margin: 0 }}>
                      {broadcast.heading ?? broadcast.body.slice(0, 70)}
                    </p>
                  </td>
                  <td>{destinationsLabel(broadcast)}</td>
                  <td>
                    <Pill s={broadcast.status} />
                  </td>
                                    <td className="mono">
                    {broadcast.sendToUsers ? (
                      <>
                        {broadcast.deliveredCount.toLocaleString()}/
                        {broadcast.recipientCount.toLocaleString()}
                        {broadcast.failedCount > 0 ? (
                          <span className="hint">
                            {" "}
                            · {broadcast.failedCount.toLocaleString()} failed
                          </span>
                        ) : null}
                      </>
                    ) : null}
                    {broadcast.sendToEmail ? (
                      <span className={broadcast.sendToUsers ? "hint" : undefined}>
                        {broadcast.sendToUsers ? " · " : ""}
                        email accepted {broadcast.emailDeliveredCount.toLocaleString()}/
                        {broadcast.emailRecipientCount.toLocaleString()}
                        {broadcast.emailFailedCount > 0
                          ? ` · ${broadcast.emailFailedCount.toLocaleString()} failed`
                          : ""}
                      </span>
                    ) : null}
                    {broadcast.sendToSms ? (
                      <span
                        className={
                          broadcast.sendToUsers || broadcast.sendToEmail ? "hint" : undefined
                        }
                      >
                        {broadcast.sendToUsers || broadcast.sendToEmail ? " · " : ""}
                        SMS accepted {showSmsCount(broadcast.smsAcceptedCount)}/
                        {showSmsCount(broadcast.smsRecipientCount)}
                        {(broadcast.smsFailedCount ?? 0) > 0
                          ? ` · ${broadcast.smsFailedCount!.toLocaleString()} failed`
                          : ""}
                      </span>
                    ) : null}
                    {!broadcast.sendToUsers && !broadcast.sendToEmail && !broadcast.sendToSms ? (
                      <span className="hint">{broadcast.channelStatus ?? "channel"}</span>
                    ) : null}
                  </td>
                  <td className="hint">{dts(broadcast.createdAt)}</td>
                  <td>
                    <span className="bc-row-actions">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle btn-sm"
                        onClick={() => void openBroadcast(broadcast.id)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busy !== null}
                        onClick={() => void duplicate(broadcast.id)}
                      >
                        Duplicate
                      </button>
                      {canDelete(broadcast.status) ? (
                        <button
                          type="button"
                          className="btn btn-tone-danger btn-subtle btn-sm"
                          disabled={busy !== null}
                          onClick={() => setConfirm({ kind: "delete", id: broadcast.id })}
                        >
                          Delete
                        </button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
            </OpsTable>
          )}
        </div>
      </Card>

      <OpsActionModal
        open={confirm !== null && confirmView !== null}
        title={confirmView?.title ?? ""}
        description={confirmView?.description}
        confirmLabel={confirmView?.confirmLabel ?? "Confirm"}
        tone={confirm?.kind === "cancel" ? "warning" : "danger"}
        busy={busy === "send" || busy === "cancel" || busy === "delete"}
        onConfirm={() => void handleConfirm()}
        onCancel={() => {
          if (busy === null) setConfirm(null);
        }}
      />
    </div>
  );
}
