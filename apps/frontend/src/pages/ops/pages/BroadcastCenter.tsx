/* ────────────────────────────────────────────────────────────────────────
   BroadcastCenter.tsx — compose, preview, test and send broadcasts.

   One draft reaches three destinations: Telegram DMs to bot users, one
   allow-listed channel post, and email to verified, subscribed members. What
   the preview shows is what the backend renders. Common announcements (a new
   version, changed terms, maintenance, security notices) start from a preset
   whose placeholders stay editable. Sending is save → confirm → queue,
   because a delivered message cannot be recalled.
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
const PAGE_SIZE = 10;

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

interface FormState {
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

export default function BroadcastCenter() {
  const toast = useToast();
  const [audiences, setAudiences] = useState<BroadcastAudienceOption[]>([]);
 const [channels, setChannels] = useState<BroadcastChannels | null>(null);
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

 useEffect(() => {
 let alive = true;
 opsApi
 .broadcastChannels()
 .then((result) => {
 if (alive) setChannels(result);
 })
 .catch(() => {
 /* Channel publishing is optional; keep the composer member-only. */
 });
 return () => {
 alive = false;
 };
 }, [reloadToken]);

  useEffect(() => {
    let alive = true;
    opsApi
      .broadcastAudiences()
      .then((result) => {
        if (alive) setAudiences(result.audiences);
      })
      .catch(() => {
        /* The library error already explains a permissions or network failure. */
      });
    return () => {
      alive = false;
    };
  }, [reloadToken]);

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
  const persist = async (): Promise<BroadcastDetail | null> => {
    setFormError(null);
    try {
      const input = toInput(form);
      const saved = editingId
        ? await opsApi.updateBroadcast(editingId, input)
        : await opsApi.createBroadcast(input);
      setSelected(saved);
      setEditingId(saved.id);
      setForm(fromDetail(saved));
      refresh();
      return saved;
    } catch (error) {
      setFormError(describeError(error));
      return null;
    }
  };

  const validateForm = (): string | null => {
    if (!form.sendToUsers && !form.channelTarget && !form.sendToEmail) {
      return "Choose at least one destination: bot users, a channel, or email.";
    }
    if (form.sendToEmail && !emailConfigured) {
      return "Email delivery is not configured on this server yet. Turn email off or ask a developer to add SMTP_HOST/SMTP_USER/SMTP_PASS or BREVO_API_KEY.";
    }
    if (form.channelTarget && !channelPublishing) {
      return "That channel is not available on this server. Pick another destination.";
    }
    if (!trimmed(form.name)) {
      return "Enter an internal name before saving or sending.";
    }
    if (!trimmed(form.body)) {
      return "Enter the message body before saving or sending.";
    }
    if (composedLength(form) > draftLimit(form)) {
      bodyRef.current?.focus();
      return `The message is ${composedLength(form)} characters. Telegram accepts ${draftLimit(form)} with ${form.imageUrl.trim() ? "an image" : "text only"}. Shorten the body and retry.`;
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
      const sentBy = [
        result.telegramSent ? "Telegram" : null,
        result.emailSent ? "email" : null,
      ].filter(Boolean);
      toast(
        result.warnings.length > 0
          ? `Test sent by ${sentBy.join(" and ")}. ${result.warnings.join(" ")}`
          : `Test sent by ${sentBy.join(" and ")}.`,
      );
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
    const saved = await persist();
    setBusy(null);
    if (!saved) return;
    if (saved.status !== "DRAFT") {
      setFormError("This broadcast has already been sent or cancelled.");
      return;
    }
    setConfirm({ kind: "send", id: saved.id });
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
        const started: string[] = [];
        if (detail.sendToUsers) {
          started.push(`${detail.recipientCount.toLocaleString()} Telegram members`);
        }
        if (detail.sendToEmail) {
          started.push(`${detail.emailRecipientCount.toLocaleString()} email recipients`);
        }
        if (detail.channelTarget) started.push(detail.channelTarget);
        toast(`Delivery started for ${started.join(", ")}.`);
      } else if (kind === "cancel") {
        const detail = await opsApi.cancelBroadcast(id);
        setSelected(detail);
        toast("Broadcast cancelled. Messages delivered before the cancel stay delivered.");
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
  const emailConfigured = Boolean(channels?.emailConfigured);
  const sendLabel =
    form.sendToUsers && reach !== null && !form.channelTarget && !form.sendToEmail
      ? ` Send to ${reach.toLocaleString()}`
      : form.sendToEmail && !form.sendToUsers && !form.channelTarget && emailReach !== null
        ? ` Email ${emailReach.toLocaleString()}`
        : form.channelTarget && !form.sendToUsers && !form.sendToEmail
          ? " Post broadcast"
          : " Send broadcast";
  const editable = !selected || selected.status === "DRAFT";
  const overLimit = composedLength(form) > draftLimit(form);
 const channelOptions = channels?.channels ?? [];
 const channelPublishing = Boolean(channels?.publishingEnabled && channelOptions.length > 0);

 const destinationsLabel = (broadcast: BroadcastSummary) => {
 const parts: string[] = [];
 if (broadcast.sendToUsers) parts.push(audienceLabel(broadcast.audience));
 if (broadcast.sendToEmail) parts.push("Email");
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

  const confirmView = (() => {
    if (!confirm) return null;
    if (confirm.kind === "send") {
      const toUsers = selected?.sendToUsers ?? form.sendToUsers;
      const toEmail = selected?.sendToEmail ?? form.sendToEmail;
      const target = selected?.channelTarget ?? (form.channelTarget || null);
      const telegramCount = toUsers
        ? audiences.find((option) => option.audience === selected?.audience)?.recipients ??
          selected?.recipientCount ??
          0
        : 0;
      const emailCount = toEmail
        ? audiences.find((option) => option.audience === selected?.audience)?.emailRecipients ??
          selected?.emailRecipientCount ??
          0
        : 0;
      const parts: string[] = [];
      if (toUsers) {
        parts.push(
          `one Telegram message to each of ${telegramCount.toLocaleString()} reachable ${audienceLabel(selected?.audience ?? form.audience).toLowerCase()}`,
        );
      }
      if (toEmail) {
        parts.push(
          `one email to each of ${emailCount.toLocaleString()} verified, subscribed addresses`,
        );
      }
      if (target) parts.push(`one post in ${target}`);
      const destinationCount = Number(toUsers) + Number(toEmail) + Number(Boolean(target));
      return {
        title:
          destinationCount > 1
            ? "Send to every selected destination?"
            : target
              ? "Post to the channel?"
              : toEmail
                ? "Email this broadcast?"
                : "Send this broadcast?",
        description: `This sends ${parts.join(", ")}. Delivery starts immediately and cannot be recalled. Send a test first if you have not.`,
        confirmLabel:
          destinationCount > 1
            ? "Send now"
            : target
              ? "Post now"
              : toEmail
                ? `Email ${emailCount.toLocaleString()}`
                : telegramCount > 0
                  ? `Send to ${telegramCount.toLocaleString()}`
                  : "Send now",
      };
    }
  if (confirm.kind === "cancel") {
      return {
        title: "Cancel this broadcast?",
        description:
          "Delivery stops after the batch already in flight. Messages sent before the cancel remain delivered and cannot be recalled.",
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
          {reach !== null
            ? reach.toLocaleString() + " reachable now"
            : "Direct messages to the audience below"}
        </small>
      </span>
    </label>
    <label className="bc-dest-opt" htmlFor="bc-send-channel">
      <input
        id="bc-send-channel"
        name="postToChannel"
        type="checkbox"
        checked={form.channelTarget !== ""}
        disabled={!channelPublishing}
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
          {channelPublishing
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
        disabled={!emailConfigured}
        onChange={(event) => {
          setFormError(null);
          setForm((prev) => ({ ...prev, sendToEmail: event.target.checked }));
        }}
      />
      <span>
        <strong>Email</strong>
        <small>
          {!emailConfigured
            ? "No email transport is configured on this server"
            : emailReach !== null
              ? `${emailReach.toLocaleString()} verified, subscribed addresses`
              : "One email per verified, subscribed member"}
        </small>
      </span>
    </label>
  </div>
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
                      }))
                    : (Object.keys(AUDIENCE_LABELS) as BroadcastAudience[]).map((audience) => ({
                        audience,
                        label: AUDIENCE_LABELS[audience],
                        recipients: null as number | null,
                        emailRecipients: null as number | null,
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
                    </option>
                  ))}
                </select>
                <p className="hint">
                  {!form.sendToUsers && !form.sendToEmail && !form.channelTarget
 ? "Audience is ignored while every destination is off."
 : audienceOption?.description ??
                    "Telegram counts members with a linked chat; email counts verified addresses that have not unsubscribed. Guests and suspended accounts are excluded."}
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
                  <em className={overLimit ? "over" : undefined}>
                    {composedLength(form)}/{draftLimit(form)}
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
                  aria-invalid={overLimit}
                  aria-describedby="bc-body-hint"
                  onChange={(event) => {
                    setFormError(null);
                    setForm((prev) => ({ ...prev, body: event.target.value }));
                  }}
                />
                <p className="hint" id="bc-body-hint" aria-live="polite">
                  {form.imageUrl.trim()
                    ? `With an image Telegram allows ${MAX_CAPTION.toLocaleString()} caption characters. `
                    : `Text-only messages allow ${MAX_TEXT.toLocaleString()} characters. `}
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
                  A public HTTPS image. With an image the whole caption (heading and body) must fit in 1,024 characters. If Telegram cannot fetch it, the message is sent as text.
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
                <p className="bc-error" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" /> The message is over the Telegram limit. Shorten it, or remove the image to raise the limit to 4,096 characters.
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
                    disabled={busy !== null || overLimit}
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

          <Card className="card-pad">
            <h2 className="sec-title">
              <Users size={16} /> Reach
            </h2>
            <span className="eyebrow">
              {form.sendToUsers || form.sendToEmail ? audienceLabel(form.audience) : "No audience"}
            </span>
            <div className="bc-reach">
              <strong>
                {!form.sendToUsers ? "—" : reach === null ? "—" : reach.toLocaleString()}
              </strong>
              <span className="hint">
                {form.sendToUsers
                  ? "Telegram members can receive this now"
                  : "Telegram direct messages are off"}
              </span>
            </div>
            {form.sendToEmail ? (
              <div className="bc-reach">
                <strong>{emailReach === null ? "—" : emailReach.toLocaleString()}</strong>
                <span className="hint">
                  {emailConfigured
                    ? "verified addresses can receive this email now"
                    : "email is not configured on this server"}
                </span>
              </div>
            ) : null}
            <p className="hint">
              Counted at the moment the page loads: Telegram needs a linked chat; email needs a
              verified address that has not unsubscribed. Guests and suspended accounts are
              excluded. The audience is resolved again when the send runs.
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
 <span className="eyebrow">Delivered</span>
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
                  <span className="eyebrow">Delivered</span>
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
            <Empty icon={Megaphone}>
              No broadcasts match this filter yet. Compose one above, or clear the search.
            </Empty>
          ) : (
            <OpsTable
              heads={["Broadcast", "Audience", "Status", "Delivered", "Created", ""]}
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
                        email {broadcast.emailDeliveredCount.toLocaleString()}/
                        {broadcast.emailRecipientCount.toLocaleString()}
                        {broadcast.emailFailedCount > 0
                          ? ` · ${broadcast.emailFailedCount.toLocaleString()} failed`
                          : ""}
                      </span>
                    ) : null}
                    {!broadcast.sendToUsers && !broadcast.sendToEmail ? (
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

