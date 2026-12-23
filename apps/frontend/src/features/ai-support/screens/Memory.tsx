import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Timer,
  Trash2,
  User,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Divider,
  EmptyState,
  Input,
  Progress,
  SearchInput,
  Select,
  Switch,
  Table,
  Td,
  Textarea,
  Th,
  ToggleRow,
  type Tone,
} from "../components/Shared";
import { PageHeader, Section, StatCard, FilterBar } from "../components/layout/Primitives";
import { LoadingState, ErrorState, InlineError, InlineNotice } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { supportApi, downloadCsv } from "../api/controlPlane";
import type { MemoryRecordView, MemorySession } from "../api/controlPlane";
import {
  formatDateTime,
  formatNumber,
  titleCase,
  truncateText,
} from "../utils/format";

type MemorySettingsDraft = {
  toggles: {
    rememberContext: boolean;
    rememberResolved: boolean;
    learnTone: boolean;
    crossSessionSummary: boolean;
  };
  retention: {
    sessionDays: number;
    persistentDays: number;
    toolLogDays: number;
    escalationDays: number;
    evalMonths: number;
  };
  privacy: {
    exposeContext: boolean;
    honourErasure: boolean;
    blockSensitive: boolean;
    requireReview: boolean;
  };
  limits: {
    maxMemoriesPerCustomer: number;
    contextTokenBudget: number;
  };
};

type ErasureRequestRow = {
  id: string;
  customer: string;
  scope: string;
  status: string;
  requestedAt: string | null;
  recordsRemoved: number | null;
  reason: string | null;
};

const RETENTION_FIELDS: Array<{
  key: keyof MemorySettingsDraft["retention"];
  label: string;
  note: string;
  unit: string;
  min: number;
  max: number;
  tone: Tone;
}> = [
  {
    key: "sessionDays",
    label: "Conversation sessions",
    note: "Reset when a new conversation opens; older sessions are archived",
    unit: "days",
    min: 1,
    max: 365,
    tone: "accent",
  },
  {
    key: "persistentDays",
    label: "Persistent customer context",
    note: "Default expiry for new customer-level memory records",
    unit: "days",
    min: 1,
    max: 3650,
    tone: "info",
  },
  {
    key: "toolLogDays",
    label: "Tool execution logs",
    note: "Also written to the activity log",
    unit: "days",
    min: 1,
    max: 3650,
    tone: "purple",
  },
  {
    key: "escalationDays",
    label: "Escalation context",
    note: "Retained for dispute and audit purposes",
    unit: "days",
    min: 1,
    max: 3650,
    tone: "warning",
  },
  {
    key: "evalMonths",
    label: "Evaluation transcripts",
    note: "Used for regression baselines",
    unit: "months",
    min: 1,
    max: 120,
    tone: "neutral",
  },
];

const TOGGLE_FIELDS: Array<{
  key: keyof MemorySettingsDraft["toggles"];
  label: string;
  description: string;
}> = [
  {
    key: "rememberContext",
    label: "Remember conversation context",
    description: "Store durable facts the customer shares during a conversation.",
  },
  {
    key: "rememberResolved",
    label: "Remember resolved conversations",
    description: "Keep context after a conversation is closed so follow-ups have history.",
  },
  {
    key: "learnTone",
    label: "Learn customer tone preferences",
    description: "Adapt reply style to preferences the customer states explicitly.",
  },
  {
    key: "crossSessionSummary",
    label: "Carry summaries across sessions",
    description: "Reuse a short summary of earlier conversations for the same customer.",
  },
];

const PRIVACY_FIELDS: Array<{
  key: keyof MemorySettingsDraft["privacy"];
  label: string;
  description: string;
}> = [
  {
    key: "exposeContext",
    label: "Expose context to customers",
    description: "Customers can view and edit what the agent remembers about them.",
  },
  {
    key: "honourErasure",
    label: "Honour erasure requests immediately",
    description: "Erase matching memory records as soon as a deletion request is submitted.",
  },
  {
    key: "blockSensitive",
    label: "Block sensitive data in persistent memory",
    description: "Never store payment, health or government identifiers as long-term memory.",
  },
  {
    key: "requireReview",
    label: "Require review before storing new memory types",
    description: "A human approves any new category of persistent record.",
  },
];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textAt(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function boolAt(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function numAt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseMemorySettings(raw: Record<string, unknown> | undefined): MemorySettingsDraft {
  const root = asRecord(raw);
  const toggles = asRecord(root.toggles);
  const retention = asRecord(root.retention);
  const privacy = asRecord(root.privacy);
  const limits = asRecord(root.limits);
  return {
    toggles: {
      rememberContext: boolAt(toggles.rememberContext, true),
      rememberResolved: boolAt(toggles.rememberResolved, true),
      learnTone: boolAt(toggles.learnTone, false),
      crossSessionSummary: boolAt(toggles.crossSessionSummary, true),
    },
    retention: {
      sessionDays: numAt(retention.sessionDays, 30),
      persistentDays: numAt(retention.persistentDays, 180),
      toolLogDays: numAt(retention.toolLogDays, 90),
      escalationDays: numAt(retention.escalationDays, 365),
      evalMonths: numAt(retention.evalMonths, 24),
    },
    privacy: {
      exposeContext: boolAt(privacy.exposeContext, true),
      honourErasure: boolAt(privacy.honourErasure, true),
      blockSensitive: boolAt(privacy.blockSensitive, true),
      requireReview: boolAt(privacy.requireReview, false),
    },
    limits: {
      maxMemoriesPerCustomer: numAt(limits.maxMemoriesPerCustomer, 50),
      contextTokenBudget: numAt(limits.contextTokenBudget, 2048),
    },
  };
}

function parseErasureRequests(
  raw: Array<Record<string, unknown>> | undefined,
): ErasureRequestRow[] {
  return (raw ?? []).map((item, index) => ({
    id: textAt(item.id) || `erasure-${index}`,
    customer: textAt(item.customer) || "-",
    scope: textAt(item.scope) || "-",
    status: textAt(item.status) || "unknown",
    requestedAt: typeof item.requestedAt === "string" ? item.requestedAt : null,
    recordsRemoved:
      typeof item.recordsRemoved === "number" && Number.isFinite(item.recordsRemoved)
        ? item.recordsRemoved
        : null,
    reason: textAt(item.reason) || null,
  }));
}

function withKey<K extends string, V>(obj: Record<K, V>, key: K, value: V): Record<K, V> {
  return { ...obj, [key]: value };
}

function sessionConversationId(session: MemorySession): string {
  return textAt(session.conversationId) || session.id;
}

function sessionStartedLabel(session: MemorySession): string {
  const label = textAt(session.startedLabel);
  return label || formatDateTime(session.started);
}

function recordContent(record: MemoryRecordView): string {
  return record.value || textAt(record.content) || "-";
}

function recordSourceLabel(record: MemoryRecordView): string {
  return textAt(record.sourceLabel) || record.source || "-";
}

function recordScope(record: MemoryRecordView): string {
  return textAt(record.scope) || "-";
}

function recordUpdatedLabel(record: MemoryRecordView): string {
  const iso = textAt(record.updatedAt);
  return iso ? formatDateTime(iso) : record.updated || "-";
}

function recordCreatedLabel(record: MemoryRecordView): string {
  const iso = textAt(record.createdAt);
  return iso ? formatDateTime(iso) : "-";
}

function recordActive(record: MemoryRecordView): boolean {
  return record.isActive !== false;
}

function recordExpired(record: MemoryRecordView): boolean {
  return record.expired === true;
}

function sessionStatusTone(status: string): Tone {
  if (status === "active") return "success";
  if (status === "closed") return "neutral";
  if (status === "archived") return "info";
  return "neutral";
}

function erasureStatusTone(status: string): Tone {
  const lowered = status.toLowerCase();
  if (lowered === "completed" || lowered === "complete") return "success";
  if (lowered === "pending") return "warning";
  if (lowered === "in progress" || lowered === "in_progress") return "info";
  if (lowered === "failed" || lowered === "rejected") return "danger";
  return "neutral";
}

function toLocalDateTimeInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function MemoryScreen() {
  const [tab, setTab] = useState("sessions");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [recordType, setRecordType] = useState("all");
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [settingsDraft, setSettingsDraft] = useState<MemorySettingsDraft | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    userId: "",
    conversationId: "",
    key: "",
    content: "",
    expiresAt: "",
  });
  const [createFormError, setCreateFormError] = useState<string | null>(null);

  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ key: "", content: "", expiresAt: "" });
  const [editFormError, setEditFormError] = useState<string | null>(null);

  const [erasureForm, setErasureForm] = useState({
    userId: "",
    conversationId: "",
    scope: "",
    reason: "",
  });
  const [erasureFormError, setErasureFormError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(queryInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  const overview = useSupportResource(
    () =>
      supportApi.memory({
        q: query || undefined,
        type: recordType === "all" ? undefined : recordType,
      }),
    [query, recordType],
  );

  const stats = overview.data?.stats ?? null;
  const sessions = overview.data?.sessions ?? [];
  const records = overview.data?.records ?? [];
  const erasureRequests = parseErasureRequests(overview.data?.erasureRequests);
  const effectiveSettings =
    settingsDraft ??
    (overview.data?.settings ? parseMemorySettings(overview.data.settings) : null);
  const selectedRecord =
    records.find((record) => record.id === selectedRecordId) ?? records[0] ?? null;

  const needle = query.trim().toLowerCase();
  const visibleSessions = needle
    ? sessions.filter((session) =>
        [
          session.id,
          session.customer,
          textAt(session.company),
          sessionConversationId(session),
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle),
      )
    : sessions;
  const activeSessions = sessions.filter((session) => session.status === "active");
  const tokenBudget = effectiveSettings?.limits.contextTokenBudget ?? 0;

  const settingsSignature = overview.data?.settings
    ? JSON.stringify(parseMemorySettings(overview.data.settings))
    : "";
  useEffect(() => {
    if (!overview.data?.settings) {
      setSettingsDraft(null);
      return;
    }
    setSettingsDraft(parseMemorySettings(overview.data.settings));
    // Only resync when the backend settings payload actually changes so
    // unsaved edits are not wiped by unrelated refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsSignature]);

  const exportAction = useSupportAction(supportApi.exportMemory);
  const updateSettingsAction = useSupportAction(supportApi.updateMemorySettings);
  const erasureAction = useSupportAction(supportApi.requestMemoryErasure);
  const deleteSessionAction = useSupportAction(supportApi.deleteMemorySession);
  const createRecordAction = useSupportAction(supportApi.createMemoryRecord);
  const updateRecordAction = useSupportAction(supportApi.updateMemoryRecord);
  const deleteRecordAction = useSupportAction(supportApi.deleteMemoryRecord);

  const handleExport = async () => {
    setNotice(null);
    const file = await exportAction.run();
    if (!file) return;
    downloadCsv(file);
    setNotice(`Exported memories to ${file.filename}`);
  };

  const patchSettings = (updater: (prev: MemorySettingsDraft) => MemorySettingsDraft) => {
    setSettingsDraft((prev) => (prev ? updater(prev) : prev));
    setSettingsError(null);
  };

  const setToggleValue = (key: keyof MemorySettingsDraft["toggles"], value: boolean) => {
    patchSettings((prev) => ({
      ...prev,
      toggles: withKey(prev.toggles, key, value),
    }));
  };

  const setPrivacyValue = (key: keyof MemorySettingsDraft["privacy"], value: boolean) => {
    patchSettings((prev) => ({
      ...prev,
      privacy: withKey(prev.privacy, key, value),
    }));
  };

  const setRetentionValue = (key: keyof MemorySettingsDraft["retention"], value: number) => {
    patchSettings((prev) => ({
      ...prev,
      retention: withKey(prev.retention, key, value),
    }));
  };

  const setLimitValue = (key: keyof MemorySettingsDraft["limits"], value: number) => {
    patchSettings((prev) => ({
      ...prev,
      limits: withKey(prev.limits, key, value),
    }));
  };

  const saveSettings = async () => {
    if (!settingsDraft) return;
    setSettingsError(null);
    setNotice(null);
    const numbers = [
      ...Object.values(settingsDraft.retention),
      ...Object.values(settingsDraft.limits),
    ];
    if (numbers.some((value) => !Number.isFinite(value))) {
      setSettingsError("Enter a valid number for every retention and limit field.");
      return;
    }
    const saved = await updateSettingsAction.run({
      toggles: settingsDraft.toggles,
      retention: settingsDraft.retention,
      privacy: settingsDraft.privacy,
      limits: settingsDraft.limits,
    });
    if (!saved) return;
    setSettingsDraft(parseMemorySettings(saved.settings));
    setNotice("Memory settings saved");
    overview.refetch();
  };

  const submitErasure = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErasureFormError(null);
    setNotice(null);
    const userId = erasureForm.userId.trim();
    const conversationId = erasureForm.conversationId.trim();
    if (!userId && !conversationId) {
      setErasureFormError("Provide a customer user ID or a conversation ID to erase.");
      return;
    }
    const result = await erasureAction.run({
      ...(userId ? { userId } : {}),
      ...(conversationId ? { conversationId } : {}),
      ...(erasureForm.scope.trim() ? { scope: erasureForm.scope.trim() } : {}),
      ...(erasureForm.reason.trim() ? { reason: erasureForm.reason.trim() } : {}),
    });
    if (!result) return;
    const removed =
      typeof result.recordsRemoved === "number" ? result.recordsRemoved : null;
    setErasureForm({ userId: "", conversationId: "", scope: "", reason: "" });
    setNotice(
      removed !== null
        ? `Erasure completed — ${formatNumber(removed)} records removed`
        : "Erasure request completed",
    );
    overview.refetch();
  };

  const removeSession = async (session: MemorySession) => {
    const conversationId = sessionConversationId(session);
    if (
      !window.confirm(
        `Delete session "${conversationId}" for ${session.customer}? Memory records tied to this conversation will be removed.`,
      )
    ) {
      return;
    }
    setNotice(null);
    const deleted = await deleteSessionAction.run(conversationId);
    if (!deleted) return;
    setNotice(
      `Deleted session ${conversationId} — ${formatNumber(deleted.recordsRemoved)} records removed`,
    );
    overview.refetch();
  };

  const submitCreateRecord = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreateFormError(null);
    setNotice(null);
    const userId = createForm.userId.trim();
    const conversationId = createForm.conversationId.trim();
    if (!userId && !conversationId) {
      setCreateFormError("Provide a customer user ID or a conversation ID.");
      return;
    }
    const expiresRaw = createForm.expiresAt.trim();
    if (expiresRaw && Number.isNaN(new Date(expiresRaw).getTime())) {
      setCreateFormError("Enter a valid expiry date or leave it blank.");
      return;
    }
    const created = await createRecordAction.run({
      ...(userId ? { userId } : {}),
      ...(conversationId ? { conversationId } : {}),
      key: createForm.key.trim(),
      content: createForm.content.trim(),
      ...(expiresRaw ? { expiresAt: new Date(expiresRaw).toISOString() } : {}),
    });
    if (!created) return;
    setCreateOpen(false);
    setCreateForm({ userId: "", conversationId: "", key: "", content: "", expiresAt: "" });
    if (created.record?.id) setSelectedRecordId(created.record.id);
    setNotice(`Created memory record "${created.record?.key ?? createForm.key.trim()}"`);
    overview.refetch();
  };

  const startEditRecord = (record: MemoryRecordView) => {
    setEditingRecordId(record.id);
    setEditFormError(null);
    setEditForm({
      key: record.key,
      content: recordContent(record),
      expiresAt: toLocalDateTimeInput(record.expiresAt ?? null),
    });
  };

  const submitEditRecord = async (
    event: FormEvent<HTMLFormElement>,
    record: MemoryRecordView,
  ) => {
    event.preventDefault();
    setEditFormError(null);
    setNotice(null);
    const expiresRaw = editForm.expiresAt.trim();
    if (expiresRaw && Number.isNaN(new Date(expiresRaw).getTime())) {
      setEditFormError("Enter a valid expiry date or leave it blank to remove expiry.");
      return;
    }
    const updated = await updateRecordAction.run(record.id, {
      key: editForm.key.trim(),
      content: editForm.content.trim(),
      expiresAt: expiresRaw ? new Date(expiresRaw).toISOString() : null,
    });
    if (!updated) return;
    setEditingRecordId(null);
    setNotice(`Updated memory record "${updated.record?.key ?? record.key}"`);
    overview.refetch();
  };

  const toggleRecordActive = async (record: MemoryRecordView) => {
    setNotice(null);
    const nextActive = !recordActive(record);
    const updated = await updateRecordAction.run(record.id, { isActive: nextActive });
    if (!updated) return;
    setNotice(
      `${nextActive ? "Activated" : "Deactivated"} memory record "${record.key}"`,
    );
    overview.refetch();
  };

  const removeRecord = async (record: MemoryRecordView) => {
    if (!window.confirm(`Delete memory record "${record.key}" for ${record.customer}?`)) {
      return;
    }
    setNotice(null);
    const deleted = await deleteRecordAction.run(record.id);
    if (!deleted) return;
    if (selectedRecordId === record.id) setSelectedRecordId(null);
    if (editingRecordId === record.id) setEditingRecordId(null);
    setNotice(`Deleted memory record "${record.key}"`);
    overview.refetch();
  };

  return (
    <div className="pb-12">
      <PageHeader
        title="Memory & Context"
        description="Separate what the agent remembers for this conversation from what it carries forward about the customer."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
              onClick={() => setTab("retention")}
            >
              Privacy controls
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Database className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              onClick={handleExport}
            >
              Export memories
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {[
              { id: "sessions", label: "Conversation sessions" },
              { id: "records", label: "Customer context" },
              { id: "retention", label: "Retention policies" },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors",
                  tab === t.id
                    ? "bg-[var(--bg-raised)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                    : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Badge tone="accent" dot>
              {stats ? formatNumber(stats.activeSessions) : "-"} active sessions
            </Badge>
            <Badge tone="neutral">
              {stats ? formatNumber(stats.persistentRecords) : "-"} persistent records
            </Badge>
          </div>
        </FilterBar>
      </PageHeader>

      {notice && (
        <div className="px-4 pt-3 sm:px-6">
          <InlineNotice message={notice} />
        </div>
      )}
      {(exportAction.error || deleteSessionAction.error) && (
        <div className="px-4 pt-2 sm:px-6">
          <InlineError message={exportAction.error ?? deleteSessionAction.error} />
        </div>
      )}

      <div className="px-4 pt-4 sm:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Active sessions"
            value={stats ? formatNumber(stats.activeSessions) : "-"}
            tone="accent"
            icon={<MessageSquare className="h-3.5 w-3.5" />}
            footnote={
              stats
                ? `${formatNumber(stats.totalSessions)} total sessions`
                : "Awaiting live data"
            }
          />
          <StatCard
            label="Persistent records"
            value={stats ? formatNumber(stats.persistentRecords) : "-"}
            tone="info"
            icon={<User className="h-3.5 w-3.5" />}
            footnote={
              stats
                ? `Across ${formatNumber(stats.customers)} customers · ${formatNumber(stats.allRecords)} records in view`
                : "Awaiting live data"
            }
          />
          <StatCard
            label="Context tokens in use"
            value={stats ? formatNumber(stats.contextTokens) : "-"}
            tone="purple"
            icon={<Brain className="h-3.5 w-3.5" />}
            footnote={
              stats
                ? `of ${formatNumber(stats.contextTokenBudget)} reserved budget`
                : "Awaiting live data"
            }
          />
          <StatCard
            label="Deletion requests"
            value={stats ? formatNumber(stats.deletionRequests) : "-"}
            tone="warning"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            footnote={
              stats
                ? `${formatNumber(stats.deletionRequestsPending)} pending`
                : "Awaiting live data"
            }
          />
        </div>
      </div>

      {/* ------------------------------ SESSIONS ----------------------------- */}
      {tab === "sessions" && (
        <div className="px-4 pt-4 sm:px-6">
          {overview.loading && !overview.data ? (
            <LoadingState label="Loading conversation sessions..." rows={4} />
          ) : overview.error ? (
            <ErrorState message={overview.error} onRetry={overview.refetch} />
          ) : (
            <>
              <Section
                title="Conversation sessions"
                description="Short-term memory scoped to a single support conversation."
              >
                <Card padded={false}>
                  <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
                    <SearchInput
                      placeholder="Search sessions…"
                      value={queryInput}
                      onChange={(event) => setQueryInput(event.target.value)}
                      className="w-full max-w-xs"
                    />
                    <span className="ml-auto text-[11.5px] text-[var(--tx-tertiary)]">
                      {formatNumber(visibleSessions.length)} of{" "}
                      {formatNumber(sessions.length)} sessions
                    </span>
                  </div>
                  {sessions.length === 0 ? (
                    <EmptyState
                      icon={<MessageSquare className="h-5 w-5" />}
                      title="No conversation sessions"
                      description="Support conversations will appear here once they exist."
                    />
                  ) : visibleSessions.length === 0 ? (
                    <EmptyState
                      icon={<MessageSquare className="h-5 w-5" />}
                      title="No sessions match your search"
                      description="Adjust the search query to see more sessions."
                    />
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <Th>Session</Th>
                          <Th>Customer</Th>
                          <Th align="right">Turns</Th>
                          <Th align="right">Tokens</Th>
                          <Th>Retention</Th>
                          <Th>Status</Th>
                          <Th>Started</Th>
                          <Th align="right"></Th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSessions.map((session) => (
                          <tr key={session.id} className="hover:bg-[var(--bd-subtle)]">
                            <Td>
                              <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                                {sessionConversationId(session)}
                              </code>
                            </Td>
                            <Td>
                              <p className="font-medium text-[var(--tx-primary)]">
                                {session.customer || "-"}
                              </p>
                              <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                                {session.company || "-"}
                              </p>
                            </Td>
                            <Td align="right" className="tabular-nums">
                              {formatNumber(session.turns)}
                            </Td>
                            <Td align="right" className="tabular-nums">
                              {formatNumber(session.tokens)}
                            </Td>
                            <Td>
                              <Badge tone="neutral">
                                <Clock className="mr-1 h-3 w-3" />
                                {session.ttl || "-"}
                              </Badge>
                            </Td>
                            <Td>
                              <Badge tone={sessionStatusTone(session.status)} dot>
                                {titleCase(session.status)}
                              </Badge>
                            </Td>
                            <Td>
                              <span className="text-[11.5px] text-[var(--tx-secondary)]">
                                {sessionStartedLabel(session)}
                              </span>
                            </Td>
                            <Td align="right">
                              <button
                                onClick={() => removeSession(session)}
                                disabled={deleteSessionAction.pending}
                                aria-label={`Delete session ${sessionConversationId(session)}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--tx-tertiary)] hover:bg-[var(--st-danger-soft)] hover:text-[var(--st-danger)] disabled:opacity-45"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
              </Section>

              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Card>
                  <CardHeader
                    title="How session memory works"
                    icon={<Timer className="h-3.5 w-3.5" />}
                  />
                  <ul className="space-y-2.5 p-4">
                    {[
                      "Each support conversation is an isolated session; sessions are never shared between customers.",
                      "Turns and tokens are computed from the messages stored against the conversation.",
                      `Sessions older than ${effectiveSettings ? effectiveSettings.retention.sessionDays : "-"} days are marked archived by the API.`,
                      "Deleting a session removes the memory records tied to that conversation.",
                    ].map((line) => (
                      <li
                        key={line}
                        className="flex items-start gap-2 text-[12px] leading-[18px] text-[var(--tx-secondary)]"
                      >
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ac-text)]" />
                        {line}
                      </li>
                    ))}
                  </ul>
                </Card>

                <Card>
                  <CardHeader
                    title="Session token usage"
                    description="Current consumption across active sessions"
                  />
                  <div className="space-y-3 p-4">
                    {activeSessions.length === 0 ? (
                      <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                        No active sessions right now.
                      </p>
                    ) : (
                      activeSessions.map((session) => {
                        const ratio =
                          tokenBudget > 0
                            ? Math.min(100, (session.tokens / tokenBudget) * 100)
                            : 0;
                        return (
                          <div key={session.id}>
                            <div className="flex items-center justify-between gap-2 text-[11.5px]">
                              <span className="min-w-0 truncate text-[var(--tx-secondary)]">
                                {session.customer || sessionConversationId(session)}
                              </span>
                              <span className="shrink-0 tabular-nums text-[var(--tx-tertiary)]">
                                {formatNumber(session.tokens)} /{" "}
                                {formatNumber(tokenBudget)} tokens
                              </span>
                            </div>
                            <Progress
                              value={ratio}
                              size="sm"
                              className="mt-1"
                              tone={ratio > 80 ? "warning" : "accent"}
                            />
                          </div>
                        );
                      })
                    )}
                  </div>
                </Card>

                <Card>
                  <CardHeader title="Session lifecycle" description="State transitions" />
                  <ol className="space-y-3 p-4">
                    {[
                      { s: "Created", d: "Conversation opened", tone: "accent" as Tone },
                      { s: "Active", d: "Turns accumulating", tone: "info" as Tone },
                      { s: "Closed", d: "Conversation resolved or closed", tone: "success" as Tone },
                      { s: "Archived", d: "Past the session retention window", tone: "neutral" as Tone },
                    ].map((step, index) => (
                      <li key={step.s} className="flex items-start gap-3">
                        <span
                          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                          style={{
                            background:
                              step.tone === "accent"
                                ? "var(--ac-soft)"
                                : step.tone === "info"
                                  ? "var(--st-info-soft)"
                                  : step.tone === "success"
                                    ? "var(--st-success-soft)"
                                    : "var(--bd-subtle)",
                            color:
                              step.tone === "accent"
                                ? "var(--ac-text)"
                                : step.tone === "info"
                                  ? "var(--st-info)"
                                  : step.tone === "success"
                                    ? "var(--st-success)"
                                    : "var(--tx-tertiary)",
                          }}
                        >
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                            {step.s}
                          </p>
                          <p className="text-[11.5px] text-[var(--tx-tertiary)]">{step.d}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* --------------------------- CUSTOMER CONTEXT ------------------------ */}
      {tab === "records" && (
        <div className="px-4 pt-4 sm:px-6">
          {overview.loading && !overview.data ? (
            <LoadingState label="Loading customer context..." rows={4} />
          ) : overview.error ? (
            <ErrorState message={overview.error} onRetry={overview.refetch} />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
              <Card padded={false} className="min-w-0">
                {createOpen && (
                  <form
                    onSubmit={submitCreateRecord}
                    className="space-y-3 border-b border-[var(--bd-subtle)] bg-[var(--bg-inset)] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                          New memory record
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                          Records are stored against a customer and/or a support conversation.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                          Customer user ID
                        </label>
                        <Input
                          value={createForm.userId}
                          onChange={(event) =>
                            setCreateForm({ ...createForm, userId: event.target.value })
                          }
                          className="h-8 text-[12px]"
                          placeholder="User ID (optional if conversation given)"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                          Conversation ID
                        </label>
                        <Input
                          value={createForm.conversationId}
                          onChange={(event) =>
                            setCreateForm({
                              ...createForm,
                              conversationId: event.target.value,
                            })
                          }
                          className="h-8 text-[12px]"
                          placeholder="Support conversation ID"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                          Key
                        </label>
                        <Input
                          required
                          minLength={2}
                          maxLength={100}
                          value={createForm.key}
                          onChange={(event) =>
                            setCreateForm({ ...createForm, key: event.target.value })
                          }
                          className="h-8 font-mono text-[12px]"
                          placeholder="e.g. plan.tier"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                          Expires at (optional)
                        </label>
                        <Input
                          type="datetime-local"
                          value={createForm.expiresAt}
                          onChange={(event) =>
                            setCreateForm({
                              ...createForm,
                              expiresAt: event.target.value,
                            })
                          }
                          className="h-8 text-[12px]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Content
                      </label>
                      <Textarea
                        required
                        maxLength={4000}
                        value={createForm.content}
                        onChange={(event) =>
                          setCreateForm({ ...createForm, content: event.target.value })
                        }
                        className="min-h-[64px] text-[12px]"
                        placeholder="What the agent should remember"
                      />
                    </div>
                    <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                      Keys accept 2-100 letters, digits, dots, underscores, colons or dashes.
                      Leaving the expiry blank uses the configured persistent retention window.
                    </p>
                    <InlineError message={createFormError ?? createRecordAction.error} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={createRecordAction.pending}
                      >
                        Create record
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCreateOpen(false);
                          setCreateFormError(null);
                          createRecordAction.clearError();
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}

                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
                  <SearchInput
                    placeholder="Search memories…"
                    value={queryInput}
                    onChange={(event) => setQueryInput(event.target.value)}
                    className="w-full max-w-xs"
                  />
                  <Select
                    value={recordType}
                    onChange={(event) => setRecordType(event.target.value)}
                    className="h-9 w-auto min-w-[130px] text-[12px]"
                  >
                    <option value="all">All types</option>
                    <option value="persistent">Persistent</option>
                    <option value="session">Session</option>
                  </Select>
                  <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                    {formatNumber(records.length)} records
                  </span>
                  <Button
                    variant="primary"
                    size="xs"
                    className="ml-auto"
                    icon={<Plus className="h-3 w-3" />}
                    onClick={() => {
                      setCreateOpen((open) => !open);
                      setCreateFormError(null);
                      createRecordAction.clearError();
                    }}
                  >
                    {createOpen ? "Close form" : "Add record"}
                  </Button>
                </div>

                {records.length === 0 ? (
                  <EmptyState
                    icon={<Brain className="h-5 w-5" />}
                    title="No memories found"
                    description={
                      query || recordType !== "all"
                        ? "Adjust your search or type filter, or add a new record."
                        : "Add a memory record to get started."
                    }
                  />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Customer</Th>
                        <Th>Key</Th>
                        <Th>Value</Th>
                        <Th align="right">Confidence</Th>
                        <Th>Source</Th>
                        <Th>Updated</Th>
                        <Th>State</Th>
                        <Th align="right"></Th>
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((record) => {
                        const active = recordActive(record);
                        const expired = recordExpired(record);
                        return (
                          <tr
                            key={record.id}
                            onClick={() => {
                              setSelectedRecordId(record.id);
                              setEditingRecordId(null);
                              setEditFormError(null);
                            }}
                            className={cn(
                              "cursor-pointer transition-colors hover:bg-[var(--bd-subtle)]",
                              selectedRecord?.id === record.id && "bg-[var(--ac-soft)]",
                            )}
                          >
                            <Td className="font-medium text-[var(--tx-primary)]">
                              {record.customer || "-"}
                            </Td>
                            <Td>
                              <code className="rounded bg-[var(--bd-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--tx-secondary)]">
                                {record.key}
                              </code>
                            </Td>
                            <Td>
                              <span className="text-[12px] text-[var(--tx-secondary)]">
                                {truncateText(recordContent(record), 80) || "-"}
                              </span>
                            </Td>
                            <Td align="right">
                              <span className="tabular-nums text-[12px] text-[var(--tx-secondary)]">
                                {record.confidence == null
                                  ? "-"
                                  : `${Math.round(record.confidence * 100)}%`}
                              </span>
                            </Td>
                            <Td>
                              <code className="font-mono text-[11px] text-[var(--tx-tertiary)]">
                                {recordSourceLabel(record)}
                              </code>
                            </Td>
                            <Td>
                              <span className="text-[11.5px] text-[var(--tx-disabled)]">
                                {recordUpdatedLabel(record)}
                              </span>
                            </Td>
                            <Td>
                              <div
                                className="flex items-center gap-2"
                                onClick={(event) => event.stopPropagation()}
                              >
                                <Switch
                                  checked={active}
                                  onChange={() => toggleRecordActive(record)}
                                  disabled={updateRecordAction.pending}
                                  label={`Toggle ${record.key}`}
                                  size="sm"
                                />
                                <Badge
                                  tone={active ? (expired ? "warning" : "success") : "neutral"}
                                  dot
                                >
                                  {!active
                                    ? "Inactive"
                                    : expired
                                      ? "Expired"
                                      : "Active"}
                                </Badge>
                              </div>
                            </Td>
                            <Td align="right">
                              <button
                                onClick={(event) => {
                                  event.stopPropagation();
                                  removeRecord(record);
                                }}
                                disabled={deleteRecordAction.pending}
                                aria-label={`Delete memory record ${record.key}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--tx-tertiary)] hover:bg-[var(--st-danger-soft)] hover:text-[var(--st-danger)] disabled:opacity-45"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </Card>

              <Card padded={false} className="min-w-0 xl:sticky xl:top-4 xl:self-start">
                <CardHeader
                  title={selectedRecord && editingRecordId === selectedRecord.id ? "Edit memory" : "Memory inspector"}
                  description={selectedRecord ? selectedRecord.id : "Select a record"}
                />
                {!selectedRecord ? (
                  <EmptyState
                    compact
                    icon={<Brain className="h-5 w-5" />}
                    title="No record selected"
                    description="Select a memory record to inspect or edit it."
                  />
                ) : editingRecordId === selectedRecord.id ? (
                  <form
                    className="space-y-3 p-4"
                    onSubmit={(event) => submitEditRecord(event, selectedRecord)}
                  >
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Key
                      </label>
                      <Input
                        required
                        minLength={2}
                        maxLength={100}
                        value={editForm.key}
                        onChange={(event) =>
                          setEditForm({ ...editForm, key: event.target.value })
                        }
                        className="h-8 font-mono text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Content
                      </label>
                      <Textarea
                        required
                        maxLength={4000}
                        value={editForm.content}
                        onChange={(event) =>
                          setEditForm({ ...editForm, content: event.target.value })
                        }
                        className="min-h-[88px] text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Expires at
                      </label>
                      <Input
                        type="datetime-local"
                        value={editForm.expiresAt}
                        onChange={(event) =>
                          setEditForm({ ...editForm, expiresAt: event.target.value })
                        }
                        className="h-8 text-[12px]"
                      />
                      <p className="mt-1 text-[11px] text-[var(--tx-tertiary)]">
                        Leave blank to remove the expiry from this record.
                      </p>
                    </div>
                    <InlineError message={editFormError ?? updateRecordAction.error} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={updateRecordAction.pending}
                      >
                        Save changes
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingRecordId(null);
                          setEditFormError(null);
                          updateRecordAction.clearError();
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4 p-4">
                    <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--tx-tertiary)]" />
                        <p className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--tx-primary)]">
                          {selectedRecord.key}
                        </p>
                        <Badge tone="accent">
                          {titleCase(selectedRecord.type)}
                        </Badge>
                      </div>
                      <p className="mt-2 break-words text-[13px] leading-[19px] text-[var(--tx-primary)]">
                        {recordContent(selectedRecord)}
                      </p>
                    </div>

                    <div>
                      <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                        Provenance
                      </p>
                      <dl className="space-y-1.5">
                        {[
                          ["Customer", selectedRecord.customer || "-"],
                          ["Type", titleCase(selectedRecord.type)],
                          ["Scope", recordScope(selectedRecord)],
                          ["Source", recordSourceLabel(selectedRecord)],
                          [
                            "Confidence",
                            selectedRecord.confidence == null
                              ? "-"
                              : `${Math.round(selectedRecord.confidence * 100)}%`,
                          ],
                          [
                            "State",
                            `${recordActive(selectedRecord) ? "Active" : "Inactive"}${
                              recordExpired(selectedRecord) ? " · Expired" : ""
                            }`,
                          ],
                          [
                            "Expires",
                            selectedRecord.expiresAt
                              ? formatDateTime(selectedRecord.expiresAt)
                              : "No expiry",
                          ],
                          ["Created", recordCreatedLabel(selectedRecord)],
                          ["Last updated", recordUpdatedLabel(selectedRecord)],
                        ].map(([label, value]) => (
                          <div
                            key={label}
                            className="flex items-baseline gap-2 text-[11.5px]"
                          >
                            <dt className="w-[92px] shrink-0 text-[var(--tx-tertiary)]">
                              {label}
                            </dt>
                            <dd className="min-w-0 flex-1 break-words text-[var(--tx-primary)]">
                              {value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <Divider />

                    <div className="rounded-lg border border-[var(--st-info)]/25 bg-[var(--st-info-soft)] p-3">
                      <div className="flex items-center gap-2">
                        <Lock className="h-3.5 w-3.5 text-[var(--st-info)]" />
                        <p className="text-[11.5px] font-semibold text-[var(--st-info)]">
                          {effectiveSettings?.privacy.exposeContext === false
                            ? "Hidden from customers"
                            : "Customer visible"}
                        </p>
                      </div>
                      <p className="mt-1 text-[11px] leading-4 text-[var(--tx-secondary)]">
                        {effectiveSettings?.privacy.exposeContext === false
                          ? "Context exposure is disabled in privacy settings, so customers cannot view this record."
                          : "Context exposure is enabled in privacy settings, so customers can view this record and request deletion."}
                      </p>
                    </div>

                    <InlineError
                      message={
                        updateRecordAction.error ?? deleteRecordAction.error ?? undefined
                      }
                    />

                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="flex-1"
                        icon={<Pencil className="h-3 w-3" />}
                        onClick={() => startEditRecord(selectedRecord)}
                      >
                        Edit value
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        icon={<Trash2 className="h-3 w-3" />}
                        loading={deleteRecordAction.pending}
                        onClick={() => removeRecord(selectedRecord)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* ---------------------------- RETENTION ------------------------------ */}
      {tab === "retention" && (
        <div className="px-4 pt-4 sm:px-6">
          {overview.loading && !overview.data ? (
            <LoadingState label="Loading memory settings..." rows={4} />
          ) : overview.error ? (
            <ErrorState message={overview.error} onRetry={overview.refetch} />
          ) : !settingsDraft ? (
            <LoadingState label="Loading memory settings..." rows={3} />
          ) : (
            <>
              <Section
                title="Retention & privacy"
                description="Configure how long memory is kept and which safeguards apply"
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Save className="h-3 w-3" />}
                    loading={updateSettingsAction.pending}
                    onClick={saveSettings}
                  >
                    Save settings
                  </Button>
                }
              >
                {(settingsError || updateSettingsAction.error) && (
                  <InlineError message={settingsError ?? updateSettingsAction.error} />
                )}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="space-y-4">
                    <Card>
                      <CardHeader
                        title="Retention policies"
                        description="How long each class of memory is kept"
                        icon={<Clock className="h-3.5 w-3.5" />}
                      />
                      <div className="divide-y divide-[var(--bd-subtle)]">
                        {RETENTION_FIELDS.map((field) => {
                          const value = settingsDraft.retention[field.key];
                          return (
                            <div
                              key={field.key}
                              className="flex flex-wrap items-center gap-3 px-4 py-3"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                                  {field.label}
                                </p>
                                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                                  {field.note}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Input
                                  type="number"
                                  min={field.min}
                                  max={field.max}
                                  value={value}
                                  onChange={(event) =>
                                    setRetentionValue(
                                      field.key,
                                      Number(event.target.value) || 0,
                                    )
                                  }
                                  aria-label={`${field.label} in ${field.unit}`}
                                  className="h-8 w-20 text-right text-[12px]"
                                />
                                <span className="w-12 text-[11.5px] text-[var(--tx-tertiary)]">
                                  {field.unit}
                                </span>
                              </div>
                              <Badge tone={field.tone}>
                                {formatNumber(value)} {field.unit}
                              </Badge>
                            </div>
                          );
                        })}
                      </div>
                    </Card>

                    <Card>
                      <CardHeader
                        title="Memory capture"
                        description="What the agent may persist between turns"
                        icon={<Brain className="h-3.5 w-3.5" />}
                      />
                      <div className="divide-y divide-[var(--bd-subtle)] px-4">
                        {TOGGLE_FIELDS.map((field) => (
                          <ToggleRow
                            key={field.key}
                            label={field.label}
                            description={field.description}
                            checked={settingsDraft.toggles[field.key]}
                            onChange={(value) => setToggleValue(field.key, value)}
                          />
                        ))}
                      </div>
                      <Divider />
                      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Max memories per customer
                          </label>
                          <Input
                            type="number"
                            min={1}
                            max={1000}
                            value={settingsDraft.limits.maxMemoriesPerCustomer}
                            onChange={(event) =>
                              setLimitValue(
                                "maxMemoriesPerCustomer",
                                Number(event.target.value) || 0,
                              )
                            }
                            className="h-8 text-[12px]"
                          />
                          <p className="mt-1 text-[11px] leading-4 text-[var(--tx-tertiary)]">
                            1-1000 active records per customer before new saves are rejected.
                          </p>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Context token budget
                          </label>
                          <Input
                            type="number"
                            min={128}
                            max={32768}
                            value={settingsDraft.limits.contextTokenBudget}
                            onChange={(event) =>
                              setLimitValue(
                                "contextTokenBudget",
                                Number(event.target.value) || 0,
                              )
                            }
                            className="h-8 text-[12px]"
                          />
                          <p className="mt-1 text-[11px] leading-4 text-[var(--tx-tertiary)]">
                            128-32768 tokens reserved per customer context window.
                          </p>
                        </div>
                      </div>
                    </Card>
                  </div>

                  <div className="space-y-4">
                    <Card>
                      <CardHeader
                        title="Privacy controls"
                        description="Customer rights and data safeguards"
                        icon={<ShieldCheck className="h-3.5 w-3.5" />}
                      />
                      <div className="divide-y divide-[var(--bd-subtle)] px-4">
                        {PRIVACY_FIELDS.map((field) => {
                          const enabled = settingsDraft.privacy[field.key];
                          return (
                            <ToggleRow
                              key={field.key}
                              label={field.label}
                              description={field.description}
                              checked={enabled}
                              onChange={(value) => setPrivacyValue(field.key, value)}
                              badge={
                                <Badge tone={enabled ? "success" : "neutral"} dot>
                                  {enabled ? "Enabled" : "Disabled"}
                                </Badge>
                              }
                            />
                          );
                        })}
                      </div>
                    </Card>

                    <Card padded={false}>
                      <CardHeader
                        title="Erasure requests"
                        description="Customer data deletion history"
                        action={
                          <Badge tone={erasureRequests.length > 0 ? "info" : "neutral"}>
                            {formatNumber(erasureRequests.length)} requests
                          </Badge>
                        }
                      />
                      <form
                        onSubmit={submitErasure}
                        className="space-y-3 border-b border-[var(--bd-subtle)] p-4"
                      >
                        <p className="text-[12px] font-semibold text-[var(--tx-primary)]">
                          Request erasure
                        </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                              Customer user ID
                            </label>
                            <Input
                              value={erasureForm.userId}
                              onChange={(event) =>
                                setErasureForm({
                                  ...erasureForm,
                                  userId: event.target.value,
                                })
                              }
                              className="h-8 text-[12px]"
                              placeholder="User ID"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                              Conversation ID
                            </label>
                            <Input
                              value={erasureForm.conversationId}
                              onChange={(event) =>
                                setErasureForm({
                                  ...erasureForm,
                                  conversationId: event.target.value,
                                })
                              }
                              className="h-8 text-[12px]"
                              placeholder="Support conversation ID"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Scope (optional)
                          </label>
                          <Input
                            maxLength={80}
                            value={erasureForm.scope}
                            onChange={(event) =>
                              setErasureForm({
                                ...erasureForm,
                                scope: event.target.value,
                              })
                            }
                            className="h-8 text-[12px]"
                            placeholder="All memory"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Reason (optional)
                          </label>
                          <Textarea
                            maxLength={300}
                            value={erasureForm.reason}
                            onChange={(event) =>
                              setErasureForm({
                                ...erasureForm,
                                reason: event.target.value,
                              })
                            }
                            className="min-h-[56px] text-[12px]"
                            placeholder="Why this erasure was requested"
                          />
                        </div>
                        <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                          Provide a customer user ID, a conversation ID, or both. Matching
                          records are deleted immediately; unknown targets are rejected by the
                          backend.
                        </p>
                        <InlineError message={erasureFormError ?? erasureAction.error} />
                        <Button
                          type="submit"
                          variant="danger"
                          size="sm"
                          icon={<Trash2 className="h-3 w-3" />}
                          loading={erasureAction.pending}
                        >
                          Submit erasure
                        </Button>
                      </form>
                      {erasureRequests.length === 0 ? (
                        <p className="px-4 py-4 text-[11.5px] text-[var(--tx-tertiary)]">
                          No erasure requests recorded.
                        </p>
                      ) : (
                        <ul className="divide-y divide-[var(--bd-subtle)]">
                          {erasureRequests.map((request) => {
                            const tone = erasureStatusTone(request.status);
                            return (
                              <li
                                key={request.id}
                                className="flex flex-wrap items-center gap-3 px-4 py-2.5"
                              >
                                <span
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md"
                                  style={{
                                    background: `var(--st-${tone}-soft)`,
                                    color: `var(--st-${tone})`,
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                                    {request.customer}
                                  </p>
                                  <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                    {request.id} · {request.scope}
                                    {request.reason ? ` · ${request.reason}` : ""}
                                  </p>
                                </div>
                                {request.recordsRemoved !== null && (
                                  <Badge tone="neutral">
                                    {formatNumber(request.recordsRemoved)} removed
                                  </Badge>
                                )}
                                <Badge tone={tone} dot>
                                  {titleCase(request.status)}
                                </Badge>
                                <span className="shrink-0 text-[10.5px] text-[var(--tx-disabled)]">
                                  {formatDateTime(request.requestedAt)}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </Card>
                  </div>
                </div>
              </Section>

              <div className="mt-4">
                <Card>
                  <div className="flex flex-wrap items-center gap-3 p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--st-warning-soft)] text-[var(--st-warning)]">
                      <AlertTriangle className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                        Retention changes apply to new records only
                      </p>
                      <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                        Existing memories keep their recorded expiry until edited individually.
                        To purge data now, delete a session or record, or submit an erasure
                        request above. There is no bulk retention sweep endpoint.
                      </p>
                    </div>
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}



