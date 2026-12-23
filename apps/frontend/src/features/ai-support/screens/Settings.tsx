import { useEffect, useState } from "react";
import {
  Settings2,
  ShieldCheck,
  Plug,
  Bell,
  Activity,
  Database,
  CheckCircle2,
  Plus,
  Trash2,
  RefreshCw,
  Mail,
  MessageSquare,
  Webhook,
  Hash,
  Pencil,
  X,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Select,
  StatusDot,
  Switch,
  Textarea,
  ToggleRow,
  type Tone,
} from "../components/Shared";
import { PageHeader, FilterBar } from "../components/layout/Primitives";
import {
  LoadingState,
  ErrorState,
  InlineError,
  InlineNotice,
} from "../components/DataState";
import {
  supportApi,
  type WorkspaceSettings,
} from "../api/controlPlane";
import { useSupportResource, useSupportAction } from "../api/hooks";
import {
  formatDate,
  formatDateTime,
  formatDurationMs,
  formatRelative,
  titleCase,
} from "../utils/format";

type SectionId =
  | "general"
  | "security"
  | "integrations"
  | "notifications"
  | "monitoring"
  | "retention";

type EditableSectionId = Exclude<SectionId, "integrations">;

type GeneralSettings = WorkspaceSettings["general"];
type SecuritySettings = WorkspaceSettings["security"];
type NotificationsSettings = WorkspaceSettings["notifications"];
type MonitoringSettings = WorkspaceSettings["monitoring"];
type RetentionSettings = WorkspaceSettings["retention"];
type IntegrationItem = WorkspaceSettings["integrations"][number];

interface SecurityDraft
  extends Omit<SecuritySettings, "idleTimeoutMinutes" | "sessionLifetimeHours"> {
  idleTimeoutMinutes: string;
  sessionLifetimeHours: string;
}

interface Drafts {
  general: GeneralSettings;
  security: SecurityDraft;
  notifications: NotificationsSettings;
  monitoring: MonitoringSettings;
  retention: RetentionSettings;
}

interface IntegrationFormState {
  id: string | null;
  name: string;
  description: string;
  endpoint: string;
}

function isSectionId(value: string): value is SectionId {
  return (
    value === "general" ||
    value === "security" ||
    value === "integrations" ||
    value === "notifications" ||
    value === "monitoring" ||
    value === "retention"
  );
}

function isEditableSection(value: string): value is EditableSectionId {
  return (
    value === "general" ||
    value === "security" ||
    value === "notifications" ||
    value === "monitoring" ||
    value === "retention"
  );
}

function draftsFrom(settings: WorkspaceSettings): Drafts {
  return {
    general: { ...settings.general },
    security: {
      requireMfa: settings.security.requireMfa,
      idleTimeout: settings.security.idleTimeout,
      blockUntrustedNetworks: settings.security.blockUntrustedNetworks,
      idleTimeoutMinutes: String(settings.security.idleTimeoutMinutes),
      sessionLifetimeHours: String(settings.security.sessionLifetimeHours),
      agentReadCustomerData: settings.security.agentReadCustomerData,
      redactPii: settings.security.redactPii,
      agentWriteCustomerRecords: settings.security.agentWriteCustomerRecords,
    },
    notifications: {
      channels: settings.notifications.channels.map((channel) => ({ ...channel })),
      alertRules: settings.notifications.alertRules.map((rule) => ({ ...rule })),
    },
    monitoring: { ...settings.monitoring },
    retention: settings.retention.map((policy) => ({ ...policy })),
  };
}

function validateGeneralDraft(general: GeneralSettings): string | null {
  const workspaceName = general.workspaceName.trim();
  if (workspaceName.length < 2 || workspaceName.length > 100) {
    return "Workspace name must be 2-100 characters.";
  }
  const identifier = general.workspaceIdentifier.trim();
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(identifier)) {
    return "Workspace identifier must be 2-60 lowercase letters, digits or dashes.";
  }
  const locale = general.defaultLocale.trim();
  if (locale.length < 2 || locale.length > 12) {
    return "Default locale must be 2-12 characters.";
  }
  const timezone = general.timezone.trim();
  if (timezone.length < 2 || timezone.length > 60) {
    return "Timezone must be 2-60 characters.";
  }
  const companyName = general.companyName.trim();
  if (companyName.length < 1 || companyName.length > 100) {
    return "Company name must be 1-100 characters.";
  }
  const email = general.supportEmail.trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Support email must be a valid email address.";
  }
  if (general.signature.trim().length > 500) {
    return "Signature must be at most 500 characters.";
  }
  if (general.supportHours.trim().length > 200) {
    return "Support hours must be at most 200 characters.";
  }
  if (general.toneDescription.trim().length > 500) {
    return "Tone description must be at most 500 characters.";
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(general.primaryAccent.trim())) {
    return "Primary accent must be a 6-digit hex colour such as #31c07d.";
  }
  if (general.logoFile.trim().length > 200) {
    return "Logo file reference must be at most 200 characters.";
  }
  return null;
}

function trimGeneral(general: GeneralSettings): GeneralSettings {
  return {
    workspaceName: general.workspaceName.trim(),
    workspaceIdentifier: general.workspaceIdentifier.trim(),
    defaultLocale: general.defaultLocale.trim(),
    timezone: general.timezone.trim(),
    companyName: general.companyName.trim(),
    supportEmail: general.supportEmail.trim().toLowerCase(),
    signature: general.signature.trim(),
    supportHours: general.supportHours.trim(),
    toneDescription: general.toneDescription.trim(),
    primaryAccent: general.primaryAccent.trim().toLowerCase(),
    logoFile: general.logoFile.trim(),
  };
}

const LOCALE_OPTIONS = [
  { value: "en", label: "English (United States)" },
  { value: "en-gb", label: "English (United Kingdom)" },
  { value: "pt", label: "Portuguese (Brazil)" },
  { value: "de", label: "German" },
  { value: "es", label: "Spanish" },
];

const TIMEZONE_OPTIONS = [
  { value: "Africa/Addis_Ababa", label: "Africa/Addis_Ababa" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "America/New_York" },
  { value: "America/Sao_Paulo", label: "America/Sao_Paulo" },
  { value: "Europe/Berlin", label: "Europe/Berlin" },
];

export function SettingsScreen() {
  const [tab, setTab] = useState<string>("general");
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const settingsResource = useSupportResource(() => supportApi.settings(), []);
  const data = settingsResource.data;

  useEffect(() => {
    if (data) setDrafts(draftsFrom(data.settings));
  }, [data]);

  const saveAction = useSupportAction((body: Record<string, unknown>) =>
    supportApi.updateSettings(body),
  );
  const resetAction = useSupportAction((section: string) =>
    supportApi.resetSettingsSection(section),
  );

  const applySettings = (settings: WorkspaceSettings) => {
    settingsResource.setData((prev) =>
      prev ? { ...prev, settings } : prev,
    );
  };

  const saveCurrentSection = async () => {
    if (!drafts || !isEditableSection(tab)) return;
    setNotice(null);
    setFormError(null);
    saveAction.clearError();

    let values: Record<string, unknown>;

    if (tab === "general") {
      const validation = validateGeneralDraft(drafts.general);
      if (validation) {
        setFormError(validation);
        return;
      }
      values = { ...trimGeneral(drafts.general) };
    } else if (tab === "security") {
      const idle = Number(drafts.security.idleTimeoutMinutes.trim());
      const session = Number(drafts.security.sessionLifetimeHours.trim());
      if (
        drafts.security.idleTimeoutMinutes.trim() === "" ||
        !Number.isFinite(idle) ||
        idle < 5 ||
        idle > 1440
      ) {
        setFormError("Idle timeout must be a number between 5 and 1440 minutes.");
        return;
      }
      if (
        drafts.security.sessionLifetimeHours.trim() === "" ||
        !Number.isFinite(session) ||
        session < 1 ||
        session > 168
      ) {
        setFormError("Session lifetime must be a number between 1 and 168 hours.");
        return;
      }
      values = {
        requireMfa: drafts.security.requireMfa,
        idleTimeout: drafts.security.idleTimeout,
        blockUntrustedNetworks: drafts.security.blockUntrustedNetworks,
        agentReadCustomerData: drafts.security.agentReadCustomerData,
        redactPii: drafts.security.redactPii,
        agentWriteCustomerRecords: drafts.security.agentWriteCustomerRecords,
        idleTimeoutMinutes: Math.round(idle),
        sessionLifetimeHours: Math.round(session),
      };
    } else if (tab === "notifications") {
      values = {
        channels: drafts.notifications.channels.map((channel) => ({
          id: channel.id,
          enabled: channel.enabled,
        })),
        alertRules: drafts.notifications.alertRules.map((rule) => ({
          id: rule.id,
          enabled: rule.enabled,
        })),
      };
    } else if (tab === "monitoring") {
      values = { ...drafts.monitoring };
    } else {
      for (const policy of drafts.retention) {
        const value = policy.value.trim();
        if (value.length < 1 || value.length > 80) {
          setFormError(
            `Retention value for "${policy.label}" must be 1-80 characters.`,
          );
          return;
        }
      }
      values = {
        retention: drafts.retention.map((policy) => ({
          id: policy.id,
          value: policy.value.trim(),
        })),
      };
    }

    const result = await saveAction.run({ section: tab, values });
    if (result) {
      settingsResource.setData(result);
      setNotice("Settings saved.");
    }
  };

  const resetCurrentSection = async () => {
    if (!isEditableSection(tab) || !data) return;
    const label =
      data.sections.find((section) => section.id === tab)?.label ??
      titleCase(tab);
    if (
      !window.confirm(
        `Reset the ${label} section to its backend defaults? This cannot be undone.`,
      )
    ) {
      return;
    }
    setNotice(null);
    setFormError(null);
    saveAction.clearError();
    resetAction.clearError();
    const result = await resetAction.run(tab);
    if (result) {
      settingsResource.setData(result);
      setNotice(`${label} reset to backend defaults.`);
    }
  };

  const sections = data?.sections ?? [];
  const actionError =
    formError ?? saveAction.error ?? resetAction.error ?? null;
  const sectionLabel = isEditableSection(tab)
    ? (sections.find((section) => section.id === tab)?.label ?? titleCase(tab))
    : "Integrations";
  const editable = isEditableSection(tab);

  return (
    <div className="pb-12">
      <PageHeader
        title="Settings"
        description="Workspace configuration, integrations and the operational policies behind the agent."
        actions={
          data ? (
            <>
              <Button
                variant="secondary"
                size="md"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                loading={resetAction.pending}
                disabled={
                  !editable ||
                  !drafts ||
                  resetAction.pending ||
                  saveAction.pending
                }
                title={
                  editable
                    ? `Reset the ${sectionLabel} section to backend defaults`
                    : "Integrations are removed individually and cannot be reset as a section"
                }
                onClick={resetCurrentSection}
              >
                Reset section
              </Button>
              <Button
                variant="primary"
                size="md"
                icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                loading={saveAction.pending}
                disabled={
                  !editable ||
                  !drafts ||
                  saveAction.pending ||
                  resetAction.pending
                }
                title={
                  editable
                    ? `Save the ${sectionLabel} section`
                    : "Integrations are added, edited and removed individually"
                }
                onClick={saveCurrentSection}
              >
                Save changes
              </Button>
            </>
          ) : undefined
        }
      >
        <FilterBar
          right={
            data ? (
              <Badge tone="neutral">
                Workspace · {data.settings.general.workspaceIdentifier}
              </Badge>
            ) : undefined
          }
        >
          <div className="scroll-thin no-scrollbar flex items-center gap-1 overflow-x-auto">
            {sections.map((section) => (
              <button
                key={section.id}
                onClick={() => {
                  if (!isSectionId(section.id)) return;
                  setNotice(null);
                  setFormError(null);
                  saveAction.clearError();
                  resetAction.clearError();
                  setTab(section.id);
                }}
                className={cn(
                  "shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                  tab === section.id
                    ? "bg-[var(--ac-soft)] text-[var(--ac-text)]"
                    : "text-[var(--tx-tertiary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {section.label}
              </button>
            ))}
          </div>
        </FilterBar>
      </PageHeader>

      {settingsResource.loading && !data && (
        <LoadingState label="Loading workspace settings..." />
      )}
      {settingsResource.error && !data && (
        <ErrorState
          message={settingsResource.error}
          onRetry={settingsResource.refetch}
        />
      )}

      {data && drafts && (
        <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-[1fr_300px]">
          <div className="min-w-0 space-y-4">
            {settingsResource.error && (
              <ErrorState
                message={settingsResource.error}
                onRetry={settingsResource.refetch}
              />
            )}
            {actionError && <InlineError message={actionError} />}
            {notice && <InlineNotice message={notice} />}

            {tab === "general" && (
              <GeneralTab
                value={drafts.general}
                onChange={(general) =>
                  setDrafts((prev) =>
                    prev ? { ...prev, general } : prev,
                  )
                }
              />
            )}

            {tab === "security" && (
              <SecurityTab
                value={drafts.security}
                onChange={(security) =>
                  setDrafts((prev) =>
                    prev ? { ...prev, security } : prev,
                  )
                }
              />
            )}

            {tab === "integrations" && (
              <IntegrationsTab
                integrations={data.settings.integrations}
                onSettings={applySettings}
                onNotice={(message) => {
                  setFormError(null);
                  setNotice(message);
                }}
              />
            )}

            {tab === "notifications" && (
              <NotificationsTab
                value={drafts.notifications}
                onChange={(notifications) =>
                  setDrafts((prev) =>
                    prev ? { ...prev, notifications } : prev,
                  )
                }
              />
            )}

            {tab === "monitoring" && (
              <>
                <MonitoringTab
                  value={drafts.monitoring}
                  onChange={(monitoring) =>
                    setDrafts((prev) =>
                      prev ? { ...prev, monitoring } : prev,
                    )
                  }
                />
                <MonitoringHealthCard />
              </>
            )}

            {tab === "retention" && (
              <RetentionTab
                value={drafts.retention}
                onChange={(retention) =>
                  setDrafts((prev) =>
                    prev ? { ...prev, retention } : prev,
                  )
                }
              />
            )}
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader
                title="Workspace usage"
                description="Live counts from the control plane"
              />
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 p-4">
                {[
                  { l: "Staff members", v: data.usage.staffMembers },
                  { l: "Conversations", v: data.usage.conversations },
                  { l: "Documents", v: data.usage.documents },
                  { l: "Knowledge chunks", v: data.usage.chunks },
                  { l: "Workflows", v: data.usage.workflows },
                  { l: "Published workflows", v: data.usage.publishedWorkflows },
                  { l: "Eval scenarios", v: data.usage.evalScenarios },
                  { l: "Eval runs", v: data.usage.evalRuns },
                  { l: "Tool executions", v: data.usage.toolExecutions },
                ].map((item) => (
                  <div key={item.l} className="min-w-0">
                    <p className="truncate text-[11px] text-[var(--tx-tertiary)]">
                      {item.l}
                    </p>
                    <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--tx-primary)]">
                      {item.v.toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Reset section"
                description="Restore backend defaults for one settings section"
              />
              <div className="space-y-3 p-4">
                <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                  <p className="text-[12px] font-medium text-[var(--tx-primary)]">
                    Reset {sectionLabel}
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                    {editable
                      ? "Restores this section to its backend defaults. Other sections and conversations are unaffected."
                      : "Integrations are managed individually and cannot be reset as a section."}
                  </p>
                  <Button
                    variant="secondary"
                    size="xs"
                    className="mt-2.5"
                    icon={<RefreshCw className="h-3 w-3" />}
                    loading={resetAction.pending}
                    disabled={
                      !editable ||
                      !drafts ||
                      resetAction.pending ||
                      saveAction.pending
                    }
                    title={
                      editable
                        ? `Reset ${sectionLabel} to backend defaults`
                        : "Integrations are removed individually"
                    }
                    onClick={resetCurrentSection}
                  >
                    Reset section
                  </Button>
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="System status"
                description="Live control-plane environment"
              />
              <div className="space-y-2 p-4">
                <div className="flex items-center gap-2">
                  <StatusDot
                    tone={data.system.databaseOk ? "success" : "danger"}
                    pulse={data.system.databaseOk}
                  />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--tx-secondary)]">
                    Database
                  </span>
                  <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--tx-primary)]">
                    {data.system.databaseOk ? "Connected" : "Unreachable"} ·{" "}
                    {formatDurationMs(data.system.databaseLatencyMs)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusDot
                    tone={data.system.aiConfigured ? "success" : "warning"}
                  />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--tx-secondary)]">
                    AI provider
                  </span>
                  <span className="shrink-0 text-[11.5px] font-medium text-[var(--tx-primary)]">
                    {data.system.aiConfigured ? "Configured" : "Not configured"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                    Provider
                  </span>
                  <span className="shrink-0 truncate text-[11.5px] text-[var(--tx-secondary)]">
                    {data.system.provider ?? "-"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                    Model
                  </span>
                  <span className="shrink-0 truncate text-[11.5px] text-[var(--tx-secondary)]">
                    {data.system.model ?? "-"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                    Agent
                  </span>
                  <span className="shrink-0 text-[11.5px] text-[var(--tx-secondary)]">
                    {data.system.agentEnabled ? "Enabled" : "Disabled"} · v
                    {data.system.configVersion}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                    Last evaluation run
                  </span>
                  <span className="shrink-0 text-[11.5px] text-[var(--tx-secondary)]">
                    {data.system.lastEvalAt
                      ? formatRelative(data.system.lastEvalAt)
                      : "-"}
                  </span>
                </div>
                <p
                  className="pt-1 text-[10.5px] text-[var(--tx-disabled)]"
                  title={formatDateTime(data.system.generatedAt)}
                >
                  Checked {formatRelative(data.system.generatedAt)}
                </p>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- General -------------------------------- */

function GeneralTab({
  value,
  onChange,
}: {
  value: GeneralSettings;
  onChange: (next: GeneralSettings) => void;
}) {
  const localeOptions = LOCALE_OPTIONS.some(
    (option) => option.value === value.defaultLocale,
  )
    ? LOCALE_OPTIONS
    : [...LOCALE_OPTIONS, { value: value.defaultLocale, label: value.defaultLocale }];
  const timezoneOptions = TIMEZONE_OPTIONS.some(
    (option) => option.value === value.timezone,
  )
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { value: value.timezone, label: value.timezone }];

  return (
    <>
      <Card>
        <CardHeader
          title="Workspace"
          description="Basic identity and locale"
          icon={<Settings2 className="h-3.5 w-3.5" />}
        />
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
          <Field label="Workspace name" htmlFor="wname" required hint="2-100 characters.">
            <Input
              id="wname"
              value={value.workspaceName}
              maxLength={100}
              onChange={(e) =>
                onChange({ ...value, workspaceName: e.target.value })
              }
            />
          </Field>
          <Field
            label="Workspace identifier"
            htmlFor="wid"
            required
            hint="Lowercase letters, digits and dashes (2-60)."
          >
            <Input
              id="wid"
              value={value.workspaceIdentifier}
              maxLength={60}
              className="font-mono"
              onChange={(e) =>
                onChange({ ...value, workspaceIdentifier: e.target.value })
              }
            />
          </Field>
          <Field label="Default locale" htmlFor="wlocale" required>
            <Select
              id="wlocale"
              value={value.defaultLocale}
              onChange={(e) =>
                onChange({ ...value, defaultLocale: e.target.value })
              }
            >
              {localeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Default timezone" htmlFor="wtz" required>
            <Select
              id="wtz"
              value={value.timezone}
              onChange={(e) =>
                onChange({ ...value, timezone: e.target.value })
              }
            >
              {timezoneOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Support profile"
          description="Shown to customers in the widget and emails"
        />
        <div className="space-y-4 p-4">
          <Field label="Company name" htmlFor="cname" required hint="1-100 characters.">
            <Input
              id="cname"
              value={value.companyName}
              maxLength={100}
              onChange={(e) =>
                onChange({ ...value, companyName: e.target.value })
              }
            />
          </Field>
          <Field
            label="Support email"
            htmlFor="semail"
            hint="Optional. Must be a valid email address."
          >
            <Input
              id="semail"
              type="email"
              value={value.supportEmail}
              onChange={(e) =>
                onChange({ ...value, supportEmail: e.target.value })
              }
            />
          </Field>
          <Field label="Signature" htmlFor="sig" hint="Max 500 characters.">
            <Input
              id="sig"
              value={value.signature}
              maxLength={500}
              onChange={(e) =>
                onChange({ ...value, signature: e.target.value })
              }
            />
          </Field>
          <Field
            label="Support hours"
            hint="Shown in the chat widget header. Max 200 characters."
            htmlFor="shours"
          >
            <Input
              id="shours"
              value={value.supportHours}
              maxLength={200}
              onChange={(e) =>
                onChange({ ...value, supportHours: e.target.value })
              }
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Brand voice"
          description="Guides how the agent writes"
        />
        <div className="space-y-4 p-4">
          <Field
            label="Tone description"
            htmlFor="tone2"
            hint="Max 500 characters."
          >
            <Textarea
              id="tone2"
              value={value.toneDescription}
              maxLength={500}
              onChange={(e) =>
                onChange({ ...value, toneDescription: e.target.value })
              }
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="Primary accent"
              htmlFor="accent"
              hint="6-digit hex colour, e.g. #31c07d."
            >
              <div className="flex items-center gap-2">
                <span
                  className="h-9 w-9 shrink-0 rounded-lg border border-[var(--bd-default)]"
                  style={{ background: value.primaryAccent }}
                  aria-hidden
                />
                <Input
                  id="accent"
                  value={value.primaryAccent}
                  maxLength={7}
                  className="font-mono"
                  onChange={(e) =>
                    onChange({ ...value, primaryAccent: e.target.value })
                  }
                />
              </div>
            </Field>
            <Field
              label="Logo file"
              htmlFor="logo"
              hint="Stored file reference (max 200 chars). The API does not expose a file upload endpoint."
            >
              <Input
                id="logo"
                value={value.logoFile}
                maxLength={200}
                placeholder="No logo configured"
                onChange={(e) =>
                  onChange({ ...value, logoFile: e.target.value })
                }
              />
            </Field>
          </div>
        </div>
      </Card>
    </>
  );
}

/* -------------------------------- Security ------------------------------- */

function SecurityTab({
  value,
  onChange,
}: {
  value: SecurityDraft;
  onChange: (next: SecurityDraft) => void;
}) {
  return (
    <>
      <Card>
        <CardHeader
          title="Session & sign-in"
          description="How members authenticate"
          icon={<ShieldCheck className="h-3.5 w-3.5" />}
        />
        <div className="divide-y divide-[var(--bd-subtle)] px-4">
          <ToggleRow
            label="Require multi-factor authentication"
            description="Applies to all members with admin privileges."
            checked={value.requireMfa}
            onChange={(checked) => onChange({ ...value, requireMfa: checked })}
            badge={value.requireMfa ? <Badge tone="success">Required</Badge> : undefined}
          />
          <ToggleRow
            label="Idle session timeout"
            description="Sign out members after a period of inactivity."
            checked={value.idleTimeout}
            onChange={(checked) => onChange({ ...value, idleTimeout: checked })}
          />
          <ToggleRow
            label="Block sign-in from untrusted networks"
            description="Requires device trust for administrative roles."
            checked={value.blockUntrustedNetworks}
            onChange={(checked) =>
              onChange({ ...value, blockUntrustedNetworks: checked })
            }
          />
        </div>
        <div className="grid grid-cols-1 gap-4 border-t border-[var(--bd-subtle)] p-4 sm:grid-cols-2">
          <Field label="Idle timeout (minutes)" hint="5-1440 minutes.">
            <Input
              type="number"
              min={5}
              max={1440}
              step={1}
              value={value.idleTimeoutMinutes}
              onChange={(e) =>
                onChange({ ...value, idleTimeoutMinutes: e.target.value })
              }
            />
          </Field>
          <Field label="Session lifetime (hours)" hint="1-168 hours.">
            <Input
              type="number"
              min={1}
              max={168}
              step={1}
              value={value.sessionLifetimeHours}
              onChange={(e) =>
                onChange({ ...value, sessionLifetimeHours: e.target.value })
              }
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Data handling"
          description="Controls what the platform may store"
        />
        <div className="divide-y divide-[var(--bd-subtle)] px-4">
          <ToggleRow
            label="Allow agent to read customer data"
            description="Permit read access to customer records for troubleshooting."
            checked={value.agentReadCustomerData}
            onChange={(checked) =>
              onChange({ ...value, agentReadCustomerData: checked })
            }
          />
          <ToggleRow
            label="Redact PII in agent context"
            description="Mask identifiers before passing records to the model."
            checked={value.redactPii}
            onChange={(checked) => onChange({ ...value, redactPii: checked })}
            badge={value.redactPii ? <Badge tone="accent">Recommended</Badge> : undefined}
          />
          <ToggleRow
            label="Allow agent to write customer records"
            description="Permit ticket updates and CRM changes without approval."
            checked={value.agentWriteCustomerRecords}
            onChange={(checked) =>
              onChange({ ...value, agentWriteCustomerRecords: checked })
            }
          />
        </div>
      </Card>
    </>
  );
}

/* ------------------------------ Integrations ----------------------------- */

function integrationTone(status: string): Tone {
  const lower = status.toLowerCase();
  if (lower === "connected" || lower === "active" || lower === "ok") return "success";
  if (lower === "degraded" || lower === "warning" || lower === "pending") return "warning";
  if (lower === "error" || lower === "failed" || lower === "disabled") return "danger";
  return "neutral";
}

function integrationIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes("slack")) return Hash;
  if (lower.includes("email") || lower.includes("mail")) return Mail;
  if (lower.includes("webhook")) return Webhook;
  if (lower.includes("zendesk") || lower.includes("support") || lower.includes("chat")) {
    return MessageSquare;
  }
  return Plug;
}

function IntegrationsTab({
  integrations,
  onSettings,
  onNotice,
}: {
  integrations: IntegrationItem[];
  onSettings: (settings: WorkspaceSettings) => void;
  onNotice: (message: string | null) => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<IntegrationFormState>({
    id: null,
    name: "",
    description: "",
    endpoint: "",
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<string | null>(null);

  const addAction = useSupportAction(
    (input: { name: string; description?: string; endpoint?: string }) =>
      supportApi.addIntegration(input),
  );
  const updateAction = useSupportAction(
    (id: string, input: Record<string, unknown>) =>
      supportApi.updateIntegration(id, input),
  );
  const deleteAction = useSupportAction((id: string) =>
    supportApi.deleteIntegration(id),
  );

  const openAdd = () => {
    addAction.clearError();
    updateAction.clearError();
    setFormError(null);
    setSectionError(null);
    setForm({ id: null, name: "", description: "", endpoint: "" });
    setFormOpen(true);
  };

  const openEdit = (integration: IntegrationItem) => {
    addAction.clearError();
    updateAction.clearError();
    setFormError(null);
    setSectionError(null);
    setForm({
      id: integration.id,
      name: integration.name,
      description: integration.description,
      endpoint: integration.endpoint ?? "",
    });
    setFormOpen(true);
  };

  const submit = async () => {
    setFormError(null);
    onNotice(null);
    const name = form.name.trim();
    if (name.length < 2 || name.length > 80) {
      setFormError("Integration name must be 2-80 characters.");
      return;
    }
    const description = form.description.trim();
    if (description.length > 300) {
      setFormError("Description must be at most 300 characters.");
      return;
    }
    const endpoint = form.endpoint.trim();
    if (endpoint) {
      if (endpoint.length > 500) {
        setFormError("Endpoint must be at most 500 characters.");
        return;
      }
      try {
        const parsed = new URL(endpoint);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("bad protocol");
        }
      } catch {
        setFormError("Endpoint must be an http:// or https:// URL.");
        return;
      }
    }

    if (form.id) {
      const result = await updateAction.run(form.id, {
        name,
        description,
        endpoint,
      });
      if (result) {
        onSettings(result.settings);
        setFormOpen(false);
        onNotice(`Integration "${result.integration.name}" updated.`);
      }
    } else {
      const result = await addAction.run({
        name,
        description,
        endpoint,
      });
      if (result) {
        onSettings(result.settings);
        setFormOpen(false);
        onNotice(`Integration "${result.integration.name}" added.`);
      }
    }
  };

  const remove = async (integration: IntegrationItem) => {
    if (
      !window.confirm(
        `Delete integration "${integration.name}"? This cannot be undone.`,
      )
    ) {
      return;
    }
    onNotice(null);
    setSectionError(null);
    const result = await deleteAction.run(integration.id);
    if (result) {
      onSettings(result.settings);
      onNotice(`Integration "${integration.name}" deleted.`);
    }
  };

  return (
    <>
      <Card padded={false}>
        <CardHeader
          title="Integrations"
          description="Configured systems stored in workspace settings"
          icon={<Plug className="h-3.5 w-3.5" />}
          action={
            <Button
              variant="secondary"
              size="xs"
              icon={<Plus className="h-3 w-3" />}
              onClick={openAdd}
            >
              Add integration
            </Button>
          }
        />
        {sectionError && (
          <div className="border-b border-[var(--bd-subtle)] px-4 py-3">
            <InlineError message={sectionError} />
          </div>
        )}
        {deleteAction.error && (
          <div className="border-b border-[var(--bd-subtle)] px-4 py-3">
            <InlineError message={deleteAction.error} />
          </div>
        )}
        {integrations.length === 0 ? (
          <EmptyState
            icon={<Plug className="h-5 w-5" />}
            title="No integrations configured"
            description="Add an integration record with an optional endpoint URL. The API stores configuration only; no live sync is performed here."
            action={
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={openAdd}
              >
                Add integration
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-[var(--bd-subtle)]">
            {integrations.map((integration) => {
              const Icon = integrationIcon(integration.name);
              return (
                <li
                  key={integration.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--bd-subtle)] text-[var(--tx-secondary)]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                      {integration.name}
                    </p>
                    <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">
                      {integration.description || "No description"}
                    </p>
                    {integration.endpoint && (
                      <p className="truncate font-mono text-[10.5px] text-[var(--tx-disabled)]">
                        {integration.endpoint}
                      </p>
                    )}
                  </div>
                  <Badge tone={integrationTone(integration.status)} dot>
                    {integration.status}
                  </Badge>
                  <span
                    className="hidden w-24 shrink-0 text-right text-[10.5px] text-[var(--tx-disabled)] sm:block"
                    title={formatDateTime(integration.updatedAt)}
                  >
                    {formatDate(integration.updatedAt)}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Pencil className="h-3 w-3" />}
                      disabled={deleteAction.pending}
                      title={`Edit ${integration.name}`}
                      aria-label={`Edit integration ${integration.name}`}
                      onClick={() => openEdit(integration)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Trash2 className="h-3 w-3" />}
                      disabled={deleteAction.pending}
                      title={`Delete ${integration.name}`}
                      aria-label={`Delete integration ${integration.name}`}
                      onClick={() => remove(integration)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={form.id ? "Edit integration" : "Add integration"}
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                  {form.id ? "Edit integration" : "Add integration"}
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Stored in workspace settings via the integrations endpoint.
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => setFormOpen(false)}
              >
                Close
              </Button>
            </div>
            <div className="space-y-4 p-4">
              <Field label="Name" required hint="2-80 characters.">
                <Input
                  value={form.name}
                  maxLength={80}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Zendesk"
                />
              </Field>
              <Field label="Description" hint="Optional, max 300 characters.">
                <Textarea
                  value={form.description}
                  maxLength={300}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="What this integration is used for"
                />
              </Field>
              <Field
                label="Endpoint"
                hint="Optional http(s) URL, max 500 characters. Leave empty to clear."
              >
                <Input
                  value={form.endpoint}
                  maxLength={500}
                  onChange={(e) =>
                    setForm({ ...form, endpoint: e.target.value })
                  }
                  placeholder="https://example.com/hooks/support"
                />
              </Field>
              <InlineError
                message={
                  formError ??
                  (form.id ? updateAction.error : addAction.error)
                }
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setFormOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={addAction.pending || updateAction.pending}
                  onClick={submit}
                >
                  {form.id ? "Save integration" : "Add integration"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ----------------------------- Notifications ----------------------------- */

function channelIcon(channelId: string) {
  const id = channelId.toLowerCase();
  if (id.includes("email") || id.includes("mail")) return Mail;
  if (id.includes("slack")) return Hash;
  if (id.includes("webhook")) return Webhook;
  if (id.includes("app") || id.includes("chat")) return MessageSquare;
  return Bell;
}

function badgeToneForRule(badge: string): Tone {
  const lower = badge.toLowerCase();
  if (lower.includes("always")) return "danger";
  if (lower.includes("threshold")) return "warning";
  return "neutral";
}

function NotificationsTab({
  value,
  onChange,
}: {
  value: NotificationsSettings;
  onChange: (next: NotificationsSettings) => void;
}) {
  const toggleChannel = (id: string, enabled: boolean) => {
    onChange({
      ...value,
      channels: value.channels.map((channel) =>
        channel.id === id ? { ...channel, enabled } : channel,
      ),
    });
  };

  const toggleRule = (id: string, enabled: boolean) => {
    onChange({
      ...value,
      alertRules: value.alertRules.map((rule) =>
        rule.id === id ? { ...rule, enabled } : rule,
      ),
    });
  };

  return (
    <>
      <Card>
        <CardHeader
          title="Notification channels"
          description="Where the platform sends alerts"
          icon={<Bell className="h-3.5 w-3.5" />}
        />
        {value.channels.length === 0 ? (
          <EmptyState
            compact
            icon={<Bell className="h-5 w-5" />}
            title="No notification channels configured"
            description="The backend did not return any notification channels."
          />
        ) : (
          <ul className="divide-y divide-[var(--bd-subtle)]">
            {value.channels.map((channel) => {
              const Icon = channelIcon(channel.id);
              return (
                <li
                  key={channel.id}
                  className="flex items-center gap-3 px-4 py-3"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bd-subtle)] text-[var(--tx-secondary)]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                      {channel.label}
                    </p>
                    <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">
                      {channel.description}
                    </p>
                  </div>
                  <Switch
                    checked={channel.enabled}
                    onChange={(enabled) => toggleChannel(channel.id, enabled)}
                    label={channel.label}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Alert rules"
          description="Which events trigger a notification"
        />
        {value.alertRules.length === 0 ? (
          <EmptyState
            compact
            icon={<Bell className="h-5 w-5" />}
            title="No alert rules configured"
            description="The backend did not return any alert rules."
          />
        ) : (
          <div className="divide-y divide-[var(--bd-subtle)] px-4">
            {value.alertRules.map((rule) => (
              <ToggleRow
                key={rule.id}
                label={rule.label}
                description={rule.description}
                checked={rule.enabled}
                onChange={(enabled) => toggleRule(rule.id, enabled)}
                badge={
                  rule.badge ? (
                    <Badge tone={badgeToneForRule(rule.badge)}>{rule.badge}</Badge>
                  ) : undefined
                }
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

/* ------------------------------- Monitoring ------------------------------ */

function MonitoringTab({
  value,
  onChange,
}: {
  value: MonitoringSettings;
  onChange: (next: MonitoringSettings) => void;
}) {
  const rows: Array<{
    key: keyof MonitoringSettings;
    label: string;
    description: string;
  }> = [
    {
      key: "availabilityProbe",
      label: "Agent availability probe",
      description: "Sends a synthetic conversation on a schedule.",
    },
    {
      key: "modelLatency",
      label: "Model latency monitoring",
      description: "Tracks provider response latency.",
    },
    {
      key: "retrievalHealth",
      label: "Retrieval health check",
      description: "Verifies the knowledge index returns expected top results.",
    },
    {
      key: "toolDependencyChecks",
      label: "Tool dependency checks",
      description: "Checks configured integration dependencies.",
    },
    {
      key: "autoRollback",
      label: "Auto-rollback on error spike",
      description: "Revert to the previous agent version on an error spike.",
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Health monitoring"
        description="Continuous checks on the agent and its dependencies"
        icon={<Activity className="h-3.5 w-3.5" />}
      />
      <div className="divide-y divide-[var(--bd-subtle)] px-4">
        {rows.map((row) => (
          <ToggleRow
            key={row.key}
            label={row.label}
            description={row.description}
            checked={value[row.key]}
            onChange={(checked) => onChange({ ...value, [row.key]: checked })}
          />
        ))}
      </div>
    </Card>
  );
}

function MonitoringHealthCard() {
  const resource = useSupportResource(() => supportApi.monitoring(), []);
  const data = resource.data;

  const monitoringRows: Array<{
    key: keyof MonitoringSettings;
    label: string;
  }> = [
    { key: "availabilityProbe", label: "Agent availability probe" },
    { key: "modelLatency", label: "Model latency monitoring" },
    { key: "retrievalHealth", label: "Retrieval health check" },
    { key: "toolDependencyChecks", label: "Tool dependency checks" },
    { key: "autoRollback", label: "Auto-rollback on error spike" },
  ];

  return (
    <Card padded={false}>
      <CardHeader
        title="Current health"
        description="Live status from the monitoring endpoint"
        icon={<Database className="h-3.5 w-3.5" />}
        action={
          <Button
            variant="secondary"
            size="xs"
            icon={<RefreshCw className="h-3 w-3" />}
            disabled={resource.loading}
            onClick={resource.refetch}
          >
            Refresh
          </Button>
        }
      />
      {resource.loading && !data && (
        <LoadingState label="Checking system health..." rows={3} />
      )}
      {resource.error && !data && (
        <ErrorState message={resource.error} onRetry={resource.refetch} />
      )}
      {data && (
        <div className="space-y-4 p-4">
          {resource.error && (
            <ErrorState message={resource.error} onRetry={resource.refetch} />
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
              <div className="flex items-center gap-2">
                <StatusDot
                  tone={data.system.databaseOk ? "success" : "danger"}
                  pulse={data.system.databaseOk}
                />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                  Database
                </span>
                <Badge tone={data.system.databaseOk ? "success" : "danger"}>
                  {data.system.databaseOk ? "Connected" : "Unreachable"}
                </Badge>
              </div>
              <p className="mt-1.5 text-[13px] font-semibold tabular-nums text-[var(--tx-primary)]">
                {formatDurationMs(data.system.databaseLatencyMs)} ping
              </p>
            </div>

            <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
              <div className="flex items-center gap-2">
                <StatusDot
                  tone={data.system.aiConfigured ? "success" : "warning"}
                />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                  AI runtime
                </span>
                <Badge tone={data.system.aiConfigured ? "success" : "warning"}>
                  {data.system.aiConfigured ? "Configured" : "Not configured"}
                </Badge>
              </div>
              <p className="mt-1.5 truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                {data.system.provider ?? "-"} / {data.system.model ?? "-"}
              </p>
            </div>

            <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
              <p className="text-[11.5px] text-[var(--tx-tertiary)]">Agent</p>
              <p className="mt-1 text-[13px] font-semibold text-[var(--tx-primary)]">
                {data.system.agentEnabled ? "Enabled" : "Disabled"} · config v
                {data.system.configVersion}
              </p>
            </div>

            <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
              <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                Last evaluation run
              </p>
              <p className="mt-1 text-[13px] font-semibold text-[var(--tx-primary)]">
                {data.system.lastEvalAt
                  ? formatDateTime(data.system.lastEvalAt)
                  : "-"}
              </p>
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[11.5px] font-semibold text-[var(--tx-primary)]">
              Monitoring configuration
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {monitoringRows.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center gap-2 rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-1.5"
                >
                  <StatusDot
                    tone={data.monitoring[row.key] ? "success" : "neutral"}
                  />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-secondary)]">
                    {row.label}
                  </span>
                  <span className="shrink-0 text-[11px] font-medium text-[var(--tx-tertiary)]">
                    {data.monitoring[row.key] ? "Enabled" : "Disabled"}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[11.5px] font-semibold text-[var(--tx-primary)]">
              Workspace usage
            </p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3 sm:grid-cols-3">
              {[
                { l: "Staff members", v: data.usage.staffMembers },
                { l: "Conversations", v: data.usage.conversations },
                { l: "Documents", v: data.usage.documents },
                { l: "Knowledge chunks", v: data.usage.chunks },
                { l: "Workflows", v: data.usage.workflows },
                { l: "Published workflows", v: data.usage.publishedWorkflows },
                { l: "Eval scenarios", v: data.usage.evalScenarios },
                { l: "Eval runs", v: data.usage.evalRuns },
                { l: "Tool executions", v: data.usage.toolExecutions },
              ].map((item) => (
                <div key={item.l} className="min-w-0">
                  <p className="truncate text-[11px] text-[var(--tx-tertiary)]">
                    {item.l}
                  </p>
                  <p className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--tx-primary)]">
                    {item.v.toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <p
            className="text-[10.5px] text-[var(--tx-disabled)]"
            title={formatDateTime(data.generatedAt)}
          >
            Generated {formatRelative(data.generatedAt)}
          </p>
        </div>
      )}
    </Card>
  );
}

/* -------------------------------- Retention ------------------------------- */

function RetentionTab({
  value,
  onChange,
}: {
  value: RetentionSettings;
  onChange: (next: RetentionSettings) => void;
}) {
  const updateValue = (id: string, nextValue: string) => {
    onChange(
      value.map((policy) =>
        policy.id === id ? { ...policy, value: nextValue } : policy,
      ),
    );
  };

  return (
    <Card padded={false}>
      <CardHeader
        title="Data retention"
        description="How long each category of data is kept"
        icon={<Database className="h-3.5 w-3.5" />}
      />
      {value.length === 0 ? (
        <EmptyState
          icon={<Database className="h-5 w-5" />}
          title="No retention policies configured"
          description="The backend did not return any retention policies."
        />
      ) : (
        <div className="divide-y divide-[var(--bd-subtle)]">
          {value.map((policy) => (
            <div
              key={policy.id}
              className="flex flex-wrap items-center gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                  {policy.label}
                </p>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  {policy.note}
                </p>
              </div>
              <div className="w-full shrink-0 sm:w-44">
                <Input
                  value={policy.value}
                  maxLength={80}
                  aria-label={`${policy.label} retention value`}
                  className="h-8 text-[12px]"
                  onChange={(e) => updateValue(policy.id, e.target.value)}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="border-t border-[var(--bd-subtle)] px-4 py-3">
        <p className="text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
          Retention values are stored per policy id and saved 1-80 characters
          long. Use Save changes to persist edits to this section.
        </p>
      </div>
    </Card>
  );
}
