import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  Cpu,
  MessageSquareText,
  Shield,
  Brain,
  GitBranch,
  History,
  Save,
  RotateCcw,
  ChevronRight,
  CheckCircle2,
  Sparkles,
  Plus,
  Trash2,
  Clock,
  Zap,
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
  Switch,
  Textarea,
  ToggleRow,
} from "../components/Shared";
import { PageHeader, FilterBar } from "../components/layout/Primitives";
import {
  ErrorState,
  InlineError,
  InlineNotice,
  LoadingState,
} from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { supportApi } from "../api/controlPlane";
import type {
  AgentConfigVersion,
  AgentConfigView,
  ToolView,
} from "../api/controlPlane";
import { formatDateTime } from "../utils/format";

const tabs = [
  { id: "general", label: "General", icon: Bot },
  { id: "instructions", label: "Instructions", icon: MessageSquareText },
  { id: "model", label: "Model", icon: Cpu },
  { id: "behavior", label: "Behaviour", icon: Shield },
  { id: "tools", label: "Tool permissions", icon: Zap },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "escalation", label: "Escalation rules", icon: GitBranch },
  { id: "versions", label: "Version history", icon: History },
];

const TONE_VALUES = ["PROFESSIONAL", "FRIENDLY", "CONCISE", "EMPATHETIC", "FORMAL"];
const PROVIDER_VALUES = ["auto", "gemini", "openai", "nvidia", "none"];
const ROLE_VALUES = ["SUPPORT", "BILLING", "LEAD", "ADMIN"];
const EMOJI_VALUES = ["never", "occasional", "always"];
const LOCALE_LABELS: Record<string, string> = {
  auto: "Detect from customer",
  en: "English",
  pt: "Portuguese",
  de: "German",
};
const PROVIDER_LABELS: Record<string, string> = {
  auto: "Auto",
  gemini: "Gemini",
  openai: "OpenAI",
  nvidia: "NVIDIA",
  none: "None",
};

interface BehaviorDraft {
  responseBehavior: {
    suggestActions: boolean;
    apologizeErrors: boolean;
    confirmWrites: boolean;
    collectCsat: boolean;
    proactiveTicket: boolean;
  };
  toneStyle: {
    tonePreset: string;
    greeting: string;
    signOff: string;
    emojiUsage: string;
  };
  availability: {
    autoResolve: boolean;
    afterHours: boolean;
    proactiveFollowups: boolean;
  };
  advanced: {
    maxConcurrent: number;
    responseTimeoutSec: number;
    localePriority: string;
    costCeilingUsd: number;
  };
  guardrails: {
    refuseCrossTenant: boolean;
    redactPaymentDetails: boolean;
    requireCitations: boolean;
    speculativeTroubleshooting: boolean;
  };
}

interface ModelSettingsDraft {
  fallbackModel: string;
  rerank: boolean;
  minRelevanceScore: number;
  knowledgeScope: string[];
}

interface ToolPolicyDraft {
  refundAutoApprovalLimitMinor: number;
  approverRole: string;
  approvalTimeoutMinutes: number;
  autoEscalateOnTimeout: boolean;
  grants: Array<Record<string, unknown>>;
}

interface EscalationRuleDraft {
  id: string;
  name: string;
  condition: string;
  route: string;
  sla: string;
  enabled: boolean;
}

interface HandoffPayloadDraft {
  summary: boolean;
  toolLog: boolean;
  retrievedSources: boolean;
  sentimentScore: boolean;
  suggestedAction: boolean;
  fullHistory: boolean;
}

interface EscalationDraft {
  rules: EscalationRuleDraft[];
  handoffPayload: HandoffPayloadDraft;
}

interface AgentDraft {
  enabled: boolean;
  name: string;
  description: string;
  instructions: string;
  behaviorInstructions: string;
  policyConstraints: string;
  tone: string;
  provider: string;
  model: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  timeoutMs: number;
  retrievalTopK: number;
  confidenceThreshold: number;
  maxSteps: number;
  retries: number;
  memoryEnabled: boolean;
  memoryRetentionDays: number;
  escalationEnabled: boolean;
  escalationThreshold: number;
  escalationKeywords: string;
  escalationNotify: boolean;
  approvalRefundLimitMinor: number;
  approvalRequiredRole: string;
  approvalTimeoutMinutes: number;
  autoEscalateOnTimeout: boolean;
  locale: string;
  behavior: BehaviorDraft;
  modelSettings: ModelSettingsDraft;
  toolPolicy: ToolPolicyDraft;
  escalation: EscalationDraft;
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function uniqueOptions(...values: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(values.filter((value): value is string => Boolean(value && value.trim()))),
  );
}

function localeLabel(value: string): string {
  return LOCALE_LABELS[value] ?? value;
}

function providerLabel(value: string): string {
  return PROVIDER_LABELS[value] ?? value;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function draftFromView(view: AgentConfigView): AgentDraft {
  const cfg = view.config;
  const behavior = readRecord(view.behavior);
  const responseBehavior = readRecord(behavior.responseBehavior);
  const toneStyle = readRecord(behavior.toneStyle);
  const availability = readRecord(behavior.availability);
  const advanced = readRecord(behavior.advanced);
  const guardrails = readRecord(behavior.guardrails);

  const model = readRecord(view.modelSettings);
  const policy = readRecord(view.toolPolicy);
  const escalation = readRecord(view.escalation);
  const handoff = readRecord(escalation.handoffPayload);

  const rules: EscalationRuleDraft[] = (
    Array.isArray(escalation.rules) ? escalation.rules : []
  ).flatMap((item, index) => {
    const rule = readRecord(item);
    if (Object.keys(rule).length === 0) return [];
    return [
      {
        id: readString(rule.id, `rule-${index + 1}`),
        name: readString(rule.name),
        condition: readString(rule.condition),
        route: readString(rule.route),
        sla: readString(rule.sla),
        enabled: readBoolean(rule.enabled),
      },
    ];
  });

  return {
    enabled: readBoolean(cfg.enabled, true),
    name: readString(cfg.name),
    description: readString(cfg.description),
    instructions: readString(cfg.instructions),
    behaviorInstructions: readString(cfg.behaviorInstructions),
    policyConstraints: readString(cfg.policyConstraints),
    tone: readString(cfg.tone),
    provider: readString(cfg.provider),
    model: readString(cfg.model),
    temperature: readNumber(cfg.temperature),
    topP: readNumber(cfg.topP),
    maxTokens: readNumber(cfg.maxTokens),
    timeoutMs: readNumber(cfg.timeoutMs),
    retrievalTopK: readNumber(cfg.retrievalTopK),
    confidenceThreshold: readNumber(cfg.confidenceThreshold),
    maxSteps: readNumber(cfg.maxSteps),
    retries: readNumber(cfg.retries),
    memoryEnabled: readBoolean(cfg.memoryEnabled),
    memoryRetentionDays: readNumber(cfg.memoryRetentionDays),
    escalationEnabled: readBoolean(cfg.escalationEnabled),
    escalationThreshold: readNumber(cfg.escalationThreshold),
    escalationKeywords: readStringArray(cfg.escalationKeywords).join(", "),
    escalationNotify: readBoolean(cfg.escalationNotify),
    approvalRefundLimitMinor: readNumber(cfg.approvalRefundLimitMinor),
    approvalRequiredRole: readString(cfg.approvalRequiredRole),
    approvalTimeoutMinutes: readNumber(cfg.approvalTimeoutMinutes),
    autoEscalateOnTimeout: readBoolean(cfg.autoEscalateOnTimeout),
    locale: readString(cfg.locale),
    behavior: {
      responseBehavior: {
        suggestActions: readBoolean(responseBehavior.suggestActions),
        apologizeErrors: readBoolean(responseBehavior.apologizeErrors),
        confirmWrites: readBoolean(responseBehavior.confirmWrites),
        collectCsat: readBoolean(responseBehavior.collectCsat),
        proactiveTicket: readBoolean(responseBehavior.proactiveTicket),
      },
      toneStyle: {
        tonePreset: readString(toneStyle.tonePreset),
        greeting: readString(toneStyle.greeting),
        signOff: readString(toneStyle.signOff),
        emojiUsage: readString(toneStyle.emojiUsage),
      },
      availability: {
        autoResolve: readBoolean(availability.autoResolve),
        afterHours: readBoolean(availability.afterHours),
        proactiveFollowups: readBoolean(availability.proactiveFollowups),
      },
      advanced: {
        maxConcurrent: readNumber(advanced.maxConcurrent),
        responseTimeoutSec: readNumber(advanced.responseTimeoutSec),
        localePriority: readString(advanced.localePriority),
        costCeilingUsd: readNumber(advanced.costCeilingUsd),
      },
      guardrails: {
        refuseCrossTenant: readBoolean(guardrails.refuseCrossTenant),
        redactPaymentDetails: readBoolean(guardrails.redactPaymentDetails),
        requireCitations: readBoolean(guardrails.requireCitations),
        speculativeTroubleshooting: readBoolean(guardrails.speculativeTroubleshooting),
      },
    },
    modelSettings: {
      fallbackModel: readString(model.fallbackModel),
      rerank: readBoolean(model.rerank),
      minRelevanceScore: readNumber(model.minRelevanceScore),
      knowledgeScope: readStringArray(model.knowledgeScope),
    },
    toolPolicy: {
      refundAutoApprovalLimitMinor: readNumber(policy.refundAutoApprovalLimitMinor),
      approverRole: readString(policy.approverRole),
      approvalTimeoutMinutes: readNumber(policy.approvalTimeoutMinutes),
      autoEscalateOnTimeout: readBoolean(policy.autoEscalateOnTimeout),
      grants: Array.isArray(policy.grants)
        ? policy.grants.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object" && !Array.isArray(item),
          )
        : [],
    },
    escalation: {
      rules,
      handoffPayload: {
        summary: readBoolean(handoff.summary),
        toolLog: readBoolean(handoff.toolLog),
        retrievedSources: readBoolean(handoff.retrievedSources),
        sentimentScore: readBoolean(handoff.sentimentScore),
        suggestedAction: readBoolean(handoff.suggestedAction),
        fullHistory: readBoolean(handoff.fullHistory),
      },
    },
  };
}

function buildConfigPatch(
  server: AgentDraft,
  draft: AgentDraft,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (draft.enabled !== server.enabled) patch.enabled = draft.enabled;
  if (draft.name !== server.name) patch.name = draft.name;
  if (draft.description !== server.description) patch.description = draft.description;
  if (draft.instructions !== server.instructions) patch.instructions = draft.instructions;
  if (draft.behaviorInstructions !== server.behaviorInstructions) {
    patch.behaviorInstructions = draft.behaviorInstructions;
  }
  if (draft.policyConstraints !== server.policyConstraints) {
    patch.policyConstraints = draft.policyConstraints;
  }
  if (draft.tone !== server.tone) patch.tone = draft.tone;
  if (draft.provider !== server.provider) patch.provider = draft.provider;
  if (draft.model !== server.model) patch.model = draft.model;
  if (draft.temperature !== server.temperature) patch.temperature = draft.temperature;
  if (draft.topP !== server.topP) patch.topP = draft.topP;
  if (draft.maxTokens !== server.maxTokens) patch.maxTokens = draft.maxTokens;
  if (draft.timeoutMs !== server.timeoutMs) patch.timeoutMs = draft.timeoutMs;
  if (draft.retrievalTopK !== server.retrievalTopK) {
    patch.retrievalTopK = draft.retrievalTopK;
  }
  if (draft.confidenceThreshold !== server.confidenceThreshold) {
    patch.confidenceThreshold = draft.confidenceThreshold;
  }
  if (draft.maxSteps !== server.maxSteps) patch.maxSteps = draft.maxSteps;
  if (draft.retries !== server.retries) patch.retries = draft.retries;
  if (draft.memoryEnabled !== server.memoryEnabled) {
    patch.memoryEnabled = draft.memoryEnabled;
  }
  if (draft.memoryRetentionDays !== server.memoryRetentionDays) {
    patch.memoryRetentionDays = draft.memoryRetentionDays;
  }
  if (draft.escalationEnabled !== server.escalationEnabled) {
    patch.escalationEnabled = draft.escalationEnabled;
  }
  if (draft.escalationThreshold !== server.escalationThreshold) {
    patch.escalationThreshold = draft.escalationThreshold;
  }
  if (draft.escalationKeywords !== server.escalationKeywords) {
    patch.escalationKeywords = draft.escalationKeywords
      .split(",")
      .map((keyword) => keyword.trim())
      .filter(Boolean);
  }
  if (draft.escalationNotify !== server.escalationNotify) {
    patch.escalationNotify = draft.escalationNotify;
  }
  if (draft.approvalRefundLimitMinor !== server.approvalRefundLimitMinor) {
    patch.approvalRefundLimitMinor = draft.approvalRefundLimitMinor;
  }
  if (draft.approvalRequiredRole !== server.approvalRequiredRole) {
    patch.approvalRequiredRole = draft.approvalRequiredRole;
  }
  if (draft.approvalTimeoutMinutes !== server.approvalTimeoutMinutes) {
    patch.approvalTimeoutMinutes = draft.approvalTimeoutMinutes;
  }
  if (draft.autoEscalateOnTimeout !== server.autoEscalateOnTimeout) {
    patch.autoEscalateOnTimeout = draft.autoEscalateOnTimeout;
  }
  if (draft.locale !== server.locale) patch.locale = draft.locale;
  if (JSON.stringify(draft.behavior) !== JSON.stringify(server.behavior)) {
    patch.behavior = draft.behavior;
  }
  if (JSON.stringify(draft.modelSettings) !== JSON.stringify(server.modelSettings)) {
    patch.modelSettings = draft.modelSettings;
  }
  if (JSON.stringify(draft.toolPolicy) !== JSON.stringify(server.toolPolicy)) {
    patch.toolPolicy = draft.toolPolicy;
  }
  if (JSON.stringify(draft.escalation) !== JSON.stringify(server.escalation)) {
    patch.escalation = draft.escalation;
  }
  return patch;
}

interface ToolFormState {
  name: string;
  displayName: string;
  category: string;
  scope: string;
  description: string;
  enabled: boolean;
  requireApproval: boolean;
}

const EMPTY_TOOL_FORM: ToolFormState = {
  name: "",
  displayName: "",
  category: "",
  scope: "",
  description: "",
  enabled: false,
  requireApproval: false,
};

export function AgentConfigScreen() {
  const [tab, setTab] = useState("general");
  const [advanced, setAdvanced] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  const [draft, setDraft] = useState<AgentDraft | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [toolForm, setToolForm] = useState<ToolFormState>(EMPTY_TOOL_FORM);
  const [toolFormError, setToolFormError] = useState<string | null>(null);

  const resource = useSupportResource(() => supportApi.agentConfig(), []);
  const data = resource.data;
  const serverDraft = useMemo(
    () => (data ? draftFromView(data) : null),
    [data],
  );
  const serverKey = serverDraft ? JSON.stringify(serverDraft) : "";

  useEffect(() => {
    if (!serverKey) return;
    setDraft(JSON.parse(serverKey) as AgentDraft);
  }, [serverKey]);

  const saveAction = useSupportAction((input: Record<string, unknown>) =>
    supportApi.updateAgentConfig(input),
  );
  const restoreAction = useSupportAction((id: string) =>
    supportApi.restoreAgentConfigVersion(id),
  );
  const patchToolAction = useSupportAction(
    (id: string, patch: Record<string, unknown>) => supportApi.patchTool(id, patch),
  );
  const createToolAction = useSupportAction((input: Record<string, unknown>) =>
    supportApi.createTool(input),
  );
  const deleteToolAction = useSupportAction((id: string) =>
    supportApi.deleteTool(id),
  );

  const patch = useMemo(
    () => (serverDraft && draft ? buildConfigPatch(serverDraft, draft) : {}),
    [serverDraft, draft],
  );
  const dirty = Object.keys(patch).length > 0;

  if (resource.loading && !data) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Agent Configuration"
          description="Define exactly how the agent behaves, what it may do, and when it must involve a person."
        />
        <LoadingState label="Loading agent configuration..." rows={5} />
      </div>
    );
  }

  if (resource.error && !data) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Agent Configuration"
          description="Define exactly how the agent behaves, what it may do, and when it must involve a person."
        />
        <ErrorState
          title="Could not load agent configuration"
          message={resource.error}
          onRetry={resource.refetch}
        />
      </div>
    );
  }

  if (!data || !draft || !serverDraft) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Agent Configuration"
          description="Define exactly how the agent behaves, what it may do, and when it must involve a person."
        />
        <LoadingState label="Preparing agent configuration..." rows={4} />
      </div>
    );
  }

  const updateDraft = (next: Partial<AgentDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...next } : prev));
    setSaveNotice(null);
  };

  const updateBehavior = <K extends keyof BehaviorDraft>(
    group: K,
    next: Partial<BehaviorDraft[K]>,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const updatedGroup = { ...prev.behavior[group], ...next };
      return {
        ...prev,
        behavior: { ...prev.behavior, [group]: updatedGroup } as BehaviorDraft,
      };
    });
    setSaveNotice(null);
  };

  const updateModelSettings = (next: Partial<ModelSettingsDraft>) => {
    setDraft((prev) =>
      prev
        ? { ...prev, modelSettings: { ...prev.modelSettings, ...next } }
        : prev,
    );
    setSaveNotice(null);
  };

  const updateToolPolicy = (next: Partial<ToolPolicyDraft>) => {
    setDraft((prev) =>
      prev ? { ...prev, toolPolicy: { ...prev.toolPolicy, ...next } } : prev,
    );
    setSaveNotice(null);
  };

  const updateHandoff = (next: Partial<HandoffPayloadDraft>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        escalation: {
          ...prev.escalation,
          handoffPayload: { ...prev.escalation.handoffPayload, ...next },
        },
      };
    });
    setSaveNotice(null);
  };

  const updateEscalationRule = (id: string, enabled: boolean) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        escalation: {
          ...prev.escalation,
          rules: prev.escalation.rules.map((rule) =>
            rule.id === id ? { ...rule, enabled } : rule,
          ),
        },
      };
    });
    setSaveNotice(null);
  };

  const handleSave = async () => {
    if (!serverDraft || !draft) return;
    const currentPatch = buildConfigPatch(serverDraft, draft);
    if (Object.keys(currentPatch).length === 0) return;
    setSaveNotice(null);
    const input: Record<string, unknown> = { ...currentPatch };
    const note = changeNote.trim();
    if (note) input.changeNote = note;
    const result = await saveAction.run(input);
    if (result) {
      resource.setData(result);
      setDraft(draftFromView(result));
      setChangeNote("");
      setRestoreNotice(null);
      setSaveNotice("Agent configuration saved.");
    }
  };

  const handleDiscard = () => {
    if (!serverDraft) return;
    setDraft(JSON.parse(JSON.stringify(serverDraft)) as AgentDraft);
    setChangeNote("");
    setSaveNotice(null);
    saveAction.clearError();
  };

  const handleRestore = async (version: AgentConfigVersion) => {
    setRestoreNotice(null);
    const result = await restoreAction.run(version.id);
    if (result) {
      resource.setData(result);
      setDraft(draftFromView(result));
      setChangeNote("");
      setSaveNotice(null);
      setRestoreNotice(`Restored ${version.label}. A new version was recorded.`);
    }
  };

  const handlePatchTool = async (
    tool: ToolView,
    toolPatch: { enabled?: boolean; requireApproval?: boolean },
  ) => {
    const result = await patchToolAction.run(tool.id, toolPatch);
    if (result) {
      resource.setData((prev) =>
        prev
          ? {
              ...prev,
              tools: prev.tools.map((item) =>
                item.id === result.tool.id ? result.tool : item,
              ),
            }
          : prev,
      );
    }
  };

  const openCreateTool = () => {
    setToolForm(EMPTY_TOOL_FORM);
    setToolFormError(null);
    createToolAction.clearError();
    setCreateOpen(true);
  };

  const closeCreateTool = () => {
    setCreateOpen(false);
    setToolFormError(null);
    createToolAction.clearError();
  };

  const handleCreateTool = async () => {
    const name = toolForm.name.trim();
    const displayName = toolForm.displayName.trim();
    const category = toolForm.category.trim();
    const scope = toolForm.scope.trim();
    const description = toolForm.description.trim();
    if (name.length < 3 || name.length > 80) {
      setToolFormError("Tool name must be 3-80 characters.");
      return;
    }
    if (!/^[a-z][a-z0-9_.-]{2,79}$/.test(name)) {
      setToolFormError(
        "Tool name must start with a letter and contain lowercase letters, digits, dots, underscores or dashes.",
      );
      return;
    }
    if (displayName.length < 1 || displayName.length > 120) {
      setToolFormError("Display name must be 1-120 characters.");
      return;
    }
    if (category.length < 1 || category.length > 80) {
      setToolFormError("Category must be 1-80 characters.");
      return;
    }
    if (scope.length < 1 || scope.length > 100) {
      setToolFormError("Scope must be 1-100 characters.");
      return;
    }
    if (description.length > 1000) {
      setToolFormError("Description must be at most 1000 characters.");
      return;
    }
    setToolFormError(null);
    const result = await createToolAction.run({
      name,
      displayName,
      category,
      scope,
      ...(description ? { description } : {}),
      enabled: toolForm.enabled,
      requireApproval: toolForm.requireApproval,
    });
    if (result) {
      resource.setData((prev) =>
        prev
          ? {
              ...prev,
              tools: [...prev.tools, result.tool].sort(
                (left, right) =>
                  left.category.localeCompare(right.category) ||
                  left.name.localeCompare(right.name),
              ),
            }
          : prev,
      );
      setCreateOpen(false);
      setToolForm(EMPTY_TOOL_FORM);
    }
  };

  const handleDeleteTool = async (tool: ToolView) => {
    if (!window.confirm(`Delete tool "${tool.name}"?`)) return;
    const result = await deleteToolAction.run(tool.id);
    if (result?.ok) {
      resource.setData((prev) =>
        prev ? { ...prev, tools: prev.tools.filter((item) => item.id !== tool.id) } : prev,
      );
    }
  };

  const liveVersion = data.versions.find((version) => version.status === "live");
  const providerOptions = uniqueOptions(...PROVIDER_VALUES, draft.provider);
  const toneOptions = uniqueOptions(
    ...TONE_VALUES,
    draft.tone,
    draft.behavior.toneStyle.tonePreset,
  );
  const roleOptions = uniqueOptions(
    ...ROLE_VALUES,
    draft.approvalRequiredRole,
    draft.toolPolicy.approverRole,
  );
  const localeOptions = uniqueOptions(
    "auto",
    "en",
    "pt",
    "de",
    draft.locale,
    draft.behavior.advanced.localePriority,
  );
  const emojiOptions = uniqueOptions(
    ...EMOJI_VALUES,
    draft.behavior.toneStyle.emojiUsage,
  );
  const modelOptions = uniqueOptions(
    draft.model,
    "auto",
    data.runtime.model,
    draft.modelSettings.fallbackModel !== "none"
      ? draft.modelSettings.fallbackModel
      : null,
  );
  const fallbackOptions = uniqueOptions(
    draft.modelSettings.fallbackModel,
    "none",
    draft.model,
    data.runtime.model,
  );
  const scopeOptions = uniqueOptions(
    ...serverDraft.modelSettings.knowledgeScope,
    ...draft.modelSettings.knowledgeScope,
  );
  const headerLabel =
    data.agent.versionLabel || `${data.config.name} v${data.config.version}`;

  return (
    <div className="pb-12">
      <PageHeader
        title="Agent Configuration"
        description="Define exactly how the agent behaves, what it may do, and when it must involve a person."
        actions={
          <>
            <Button
              variant="ghost"
              size="md"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleDiscard}
              disabled={!dirty || saveAction.pending}
            >
              Discard changes
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={
                !dirty && saveNotice ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )
              }
              loading={saveAction.pending}
              disabled={!dirty || saveAction.pending}
              onClick={() => void handleSave()}
            >
              {saveAction.pending
                ? "Saving..."
                : !dirty && saveNotice
                  ? "Saved"
                  : "Save changes"}
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="text-[12.5px] font-semibold leading-4 text-[var(--tx-primary)]">
                {headerLabel}
              </p>
              <p className="text-[10.5px] leading-3.5 text-[var(--tx-tertiary)]">
                {data.agent.enabled ? "Enabled" : "Disabled"} · updated{" "}
                {formatDateTime(data.config.updatedAt)}
                {liveVersion ? ` by ${liveVersion.author || "-"}` : ""}
              </p>
            </div>
          </div>
          <Badge tone={data.agent.enabled ? "success" : "neutral"} dot>
            {data.config.status || (data.agent.enabled ? "ENABLED" : "DISABLED")}
          </Badge>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[11.5px] text-[var(--tx-tertiary)] sm:inline">
              {dirty
                ? `${Object.keys(patch).length} unsaved ${Object.keys(patch).length === 1 ? "change" : "changes"}`
                : "No unsaved changes"}
            </span>
            <Button
              variant="secondary"
              size="xs"
              icon={<History className="h-3 w-3" />}
              onClick={() => setTab("versions")}
            >
              Versions
            </Button>
          </div>
        </FilterBar>
      </PageHeader>

      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState
            title="Could not refresh agent configuration"
            message={resource.error}
            onRetry={resource.refetch}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-[212px_1fr]">
        {/* --------------------------- SETTINGS NAV -------------------------- */}
        <nav className="lg:sticky lg:top-4 lg:self-start">
          <div className="scroll-thin flex gap-1 overflow-x-auto rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-1.5 no-scrollbar lg:flex-col lg:overflow-visible">
            {tabs.map((t) => {
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium transition-colors lg:w-full",
                    active
                      ? "bg-[var(--ac-soft)] text-[var(--ac-text)]"
                      : "text-[var(--tx-secondary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)]",
                  )}
                >
                  <t.icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="whitespace-nowrap">{t.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* --------------------------- SETTINGS BODY ------------------------- */}
        <div className="min-w-0 space-y-4">
          <InlineError message={saveAction.error} />
          {!dirty && saveNotice && <InlineNotice message={saveNotice} />}

          {tab === "general" && (
            <>
              <Card>
                <CardHeader
                  title="General"
                  description="Identity and scope of this agent"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field label="Display name" required htmlFor="aname">
                    <Input
                      id="aname"
                      value={draft.name}
                      onChange={(e) => updateDraft({ name: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="Identifier"
                    hint="Read-only identifier used in API calls and logs"
                    htmlFor="aid"
                  >
                    <Input
                      id="aid"
                      value={data.config.id}
                      readOnly
                      className="font-mono"
                    />
                  </Field>
                  <Field label="Description" htmlFor="adesc" className="sm:col-span-2">
                    <Textarea
                      id="adesc"
                      value={draft.description}
                      onChange={(e) => updateDraft({ description: e.target.value })}
                      className="min-h-[64px]"
                    />
                  </Field>
                  <Field label="Tone" htmlFor="atone">
                    <Select
                      id="atone"
                      value={draft.tone}
                      onChange={(e) => updateDraft({ tone: e.target.value })}
                    >
                      {toneOptions.map((tone) => (
                        <option key={tone} value={tone}>
                          {tone}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Locale" htmlFor="alocale">
                    <Select
                      id="alocale"
                      value={draft.locale}
                      onChange={(e) => updateDraft({ locale: e.target.value })}
                    >
                      {localeOptions.map((locale) => (
                        <option key={locale} value={locale}>
                          {localeLabel(locale)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Change note"
                    hint="Optional note recorded with this configuration version"
                    htmlFor="achange"
                    className="sm:col-span-2"
                  >
                    <Input
                      id="achange"
                      value={changeNote}
                      onChange={(e) => {
                        setChangeNote(e.target.value);
                        setSaveNotice(null);
                      }}
                      placeholder="What changed and why?"
                      maxLength={400}
                    />
                  </Field>
                  <Field
                    label="Runtime"
                    hint="Resolved provider and model for the running agent"
                    className="sm:col-span-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={data.runtime.aiConfigured ? "success" : "warning"}
                        dot
                      >
                        {data.runtime.aiConfigured
                          ? "AI configured"
                          : "AI not configured"}
                      </Badge>
                      <Badge tone="neutral">
                        Provider: {data.runtime.provider ?? "-"}
                      </Badge>
                      <Badge tone="neutral">Model: {data.runtime.model ?? "-"}</Badge>
                      <Badge tone="neutral">
                        Updated: {formatDateTime(data.config.updatedAt)}
                      </Badge>
                    </div>
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Availability"
                  description="When this agent is allowed to respond"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Agent enabled"
                    description="Allow the agent to respond to customer conversations."
                    checked={draft.enabled}
                    onChange={(value) => updateDraft({ enabled: value })}
                  />
                  <ToggleRow
                    label="Auto-resolve conversations"
                    description="Let the agent close a conversation when it is confident and the customer has no open question."
                    checked={draft.behavior.availability.autoResolve}
                    onChange={(value) =>
                      updateBehavior("availability", { autoResolve: value })
                    }
                  />
                  <ToggleRow
                    label="Accept conversations outside business hours"
                    description="Route overnight traffic to the AI queue instead of holding it for the next shift."
                    checked={draft.behavior.availability.afterHours}
                    onChange={(value) =>
                      updateBehavior("availability", { afterHours: value })
                    }
                  />
                  <ToggleRow
                    label="Proactive follow-ups"
                    description="Send scheduled check-ins when a task or incident affects a customer."
                    checked={draft.behavior.availability.proactiveFollowups}
                    onChange={(value) =>
                      updateBehavior("availability", { proactiveFollowups: value })
                    }
                  />
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Advanced"
                  description="Rarely changed settings that affect routing and limits"
                  action={
                    <Button
                      variant="ghost"
                      size="xs"
                      iconRight={
                        <ChevronRight
                          className={cn(
                            "h-3 w-3 transition-transform",
                            advanced && "rotate-90",
                          )}
                        />
                      }
                      onClick={() => setAdvanced((value) => !value)}
                    >
                      {advanced ? "Hide" : "Show"}
                    </Button>
                  }
                />
                {advanced && (
                  <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                    <Field
                      label="Maximum concurrent conversations"
                      hint="Queues overflow to the next available agent"
                      htmlFor="conc"
                    >
                      <Input
                        id="conc"
                        type="number"
                        min={1}
                        value={draft.behavior.advanced.maxConcurrent}
                        onChange={(e) =>
                          updateBehavior("advanced", {
                            maxConcurrent: Number(e.target.value),
                          })
                        }
                      />
                    </Field>
                    <Field
                      label="Response timeout (seconds)"
                      hint="Hands off to a human if the agent stalls"
                      htmlFor="timeout"
                    >
                      <Input
                        id="timeout"
                        type="number"
                        min={1}
                        value={draft.behavior.advanced.responseTimeoutSec}
                        onChange={(e) =>
                          updateBehavior("advanced", {
                            responseTimeoutSec: Number(e.target.value),
                          })
                        }
                      />
                    </Field>
                    <Field label="Locale priority" htmlFor="locale">
                      <Select
                        id="locale"
                        value={draft.behavior.advanced.localePriority}
                        onChange={(e) =>
                          updateBehavior("advanced", {
                            localePriority: e.target.value,
                          })
                        }
                      >
                        {localeOptions.map((locale) => (
                          <option key={locale} value={locale}>
                            {localeLabel(locale)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label="Cost ceiling per conversation (USD)"
                      htmlFor="cost"
                    >
                      <Input
                        id="cost"
                        type="number"
                        min={0}
                        step="0.01"
                        value={draft.behavior.advanced.costCeilingUsd}
                        onChange={(e) =>
                          updateBehavior("advanced", {
                            costCeilingUsd: Number(e.target.value),
                          })
                        }
                      />
                    </Field>
                  </div>
                )}
              </Card>
            </>
          )}

          {tab === "instructions" && (
            <>
              <Card>
                <CardHeader
                  title="System instructions"
                  description="The agent's core behaviour. These instructions take precedence over workflow templates."
                  action={
                    <Badge tone="accent">
                      <Sparkles className="mr-1 h-3 w-3" />
                      Primary
                    </Badge>
                  }
                />
                <div className="space-y-3 p-4">
                  <Field label="Instruction set" htmlFor="instructions">
                    <Textarea
                      id="instructions"
                      value={draft.instructions}
                      onChange={(e) =>
                        updateDraft({ instructions: e.target.value })
                      }
                      className="min-h-[280px] font-mono text-[12px] leading-[19px]"
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="neutral">
                      {draft.instructions.trim().length.toLocaleString()} characters
                    </Badge>
                    <Badge tone="neutral">
                      {countWords(draft.instructions)} words
                    </Badge>
                    <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                      Saved with the agent configuration (minimum 10 characters).
                    </span>
                  </div>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Instruction precedence"
                  description="Applied after the primary system instructions, in this order."
                />
                <div className="space-y-4 p-4">
                  <Field
                    label="Behaviour instructions"
                    hint="Applied after the primary system instructions."
                    htmlFor="behaviorInstructions"
                  >
                    <Textarea
                      id="behaviorInstructions"
                      value={draft.behaviorInstructions}
                      onChange={(e) =>
                        updateDraft({ behaviorInstructions: e.target.value })
                      }
                      className="min-h-[96px]"
                    />
                  </Field>
                  <Field
                    label="Policy constraints"
                    hint="Hard constraints that override workflow and tone guidance."
                    htmlFor="policyConstraints"
                  >
                    <Textarea
                      id="policyConstraints"
                      value={draft.policyConstraints}
                      onChange={(e) =>
                        updateDraft({ policyConstraints: e.target.value })
                      }
                      className="min-h-[96px]"
                    />
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Guardrails"
                  description="Hard limits applied after instructions"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Refuse cross-tenant data requests"
                    description="Never reveal information belonging to another workspace or customer."
                    checked={draft.behavior.guardrails.refuseCrossTenant}
                    onChange={(value) =>
                      updateBehavior("guardrails", { refuseCrossTenant: value })
                    }
                  />
                  <ToggleRow
                    label="Redact payment details in responses"
                    description="Mask card numbers, bank details and tax identifiers before replying."
                    checked={draft.behavior.guardrails.redactPaymentDetails}
                    onChange={(value) =>
                      updateBehavior("guardrails", {
                        redactPaymentDetails: value,
                      })
                    }
                  />
                  <ToggleRow
                    label="Require citations for policy answers"
                    description="Attach the retrieved source to every answer that states a policy."
                    checked={draft.behavior.guardrails.requireCitations}
                    onChange={(value) =>
                      updateBehavior("guardrails", { requireCitations: value })
                    }
                  />
                  <ToggleRow
                    label="Allow speculative troubleshooting steps"
                    description="Permit suggestions that go beyond documented behaviour."
                    checked={
                      draft.behavior.guardrails.speculativeTroubleshooting
                    }
                    onChange={(value) =>
                      updateBehavior("guardrails", {
                        speculativeTroubleshooting: value,
                      })
                    }
                  />
                </div>
              </Card>
            </>
          )}

          {tab === "model" && (
            <>
              <Card>
                <CardHeader
                  title="Model configuration"
                  description="The inference model that powers this agent"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field label="Provider" htmlFor="provider">
                    <Select
                      id="provider"
                      value={draft.provider}
                      onChange={(e) => updateDraft({ provider: e.target.value })}
                    >
                      {providerOptions.map((provider) => (
                        <option key={provider} value={provider}>
                          {providerLabel(provider)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Model" htmlFor="model">
                    <Select
                      id="model"
                      value={draft.model}
                      onChange={(e) => updateDraft({ model: e.target.value })}
                    >
                      {modelOptions.map((model) => (
                        <option key={model} value={model}>
                          {model === "auto" ? "auto — runtime default" : model}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Temperature"
                    hint="0 = deterministic, 2 = maximum variation"
                    htmlFor="temp"
                  >
                    <Input
                      id="temp"
                      type="number"
                      min={0}
                      max={2}
                      step="0.1"
                      value={draft.temperature}
                      onChange={(e) =>
                        updateDraft({ temperature: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field label="Top P" htmlFor="topp">
                    <Input
                      id="topp"
                      type="number"
                      min={0}
                      max={1}
                      step="0.05"
                      value={draft.topP}
                      onChange={(e) =>
                        updateDraft({ topP: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field label="Max output tokens" htmlFor="maxtok">
                    <Input
                      id="maxtok"
                      type="number"
                      min={100}
                      max={16000}
                      value={draft.maxTokens}
                      onChange={(e) =>
                        updateDraft({ maxTokens: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field
                    label="Request timeout (seconds)"
                    htmlFor="rto"
                  >
                    <Input
                      id="rto"
                      type="number"
                      min={1}
                      max={120}
                      value={Math.round(draft.timeoutMs / 1000)}
                      onChange={(e) =>
                        updateDraft({
                          timeoutMs: Number(e.target.value) * 1000,
                        })
                      }
                    />
                  </Field>
                  <Field
                    label="Fallback model"
                    hint="Used when the primary model is unavailable"
                    htmlFor="fallback"
                    className="sm:col-span-2"
                  >
                    <Select
                      id="fallback"
                      value={draft.modelSettings.fallbackModel}
                      onChange={(e) =>
                        updateModelSettings({ fallbackModel: e.target.value })
                      }
                    >
                      {fallbackOptions.map((model) => (
                        <option key={model} value={model}>
                          {model === "none"
                            ? "none — no fallback, fail to human"
                            : model}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Runtime"
                    hint="Resolved provider and model for the running agent"
                    className="sm:col-span-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={data.runtime.aiConfigured ? "success" : "warning"}
                        dot
                      >
                        {data.runtime.aiConfigured
                          ? "AI configured"
                          : "AI not configured"}
                      </Badge>
                      <Badge tone="neutral">
                        Provider: {data.runtime.provider ?? "-"}
                      </Badge>
                      <Badge tone="neutral">Model: {data.runtime.model ?? "-"}</Badge>
                      <Badge tone="neutral">
                        Runtime enabled: {data.runtime.enabled ? "Yes" : "No"}
                      </Badge>
                    </div>
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Retrieval settings"
                  description="How the agent selects knowledge to answer with"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field
                    label="Top-K chunks"
                    hint="How many passages are passed to the model (1–20)"
                    htmlFor="topk"
                  >
                    <Input
                      id="topk"
                      type="number"
                      min={1}
                      max={20}
                      value={draft.retrievalTopK}
                      onChange={(e) =>
                        updateDraft({ retrievalTopK: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field
                    label="Minimum relevance score"
                    hint="Chunks below this are discarded (0–1)"
                    htmlFor="minscore"
                  >
                    <Input
                      id="minscore"
                      type="number"
                      min={0}
                      max={1}
                      step="0.05"
                      value={draft.modelSettings.minRelevanceScore}
                      onChange={(e) =>
                        updateModelSettings({
                          minRelevanceScore: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field
                    label="Confidence threshold"
                    hint="Escalate when confidence is below this value (0–1)"
                    htmlFor="confThreshold"
                  >
                    <Input
                      id="confThreshold"
                      type="number"
                      min={0}
                      max={1}
                      step="0.05"
                      value={draft.confidenceThreshold}
                      onChange={(e) =>
                        updateDraft({
                          confidenceThreshold: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field label="Rerank results" htmlFor="rerank">
                    <Select
                      id="rerank"
                      value={draft.modelSettings.rerank ? "on" : "off"}
                      onChange={(e) =>
                        updateModelSettings({ rerank: e.target.value === "on" })
                      }
                    >
                      <option value="on">
                        Enabled — cross-encoder reranking of top-K
                      </option>
                      <option value="off">
                        Disabled — use raw vector similarity
                      </option>
                    </Select>
                  </Field>
                  <Field
                    label="Knowledge scope"
                    hint="Collections this agent may retrieve from"
                    htmlFor="scope"
                    className="sm:col-span-2"
                  >
                    <div className="space-y-1.5">
                      {scopeOptions.length === 0 ? (
                        <p className="text-[12px] text-[var(--tx-tertiary)]">
                          No collections in scope.
                        </p>
                      ) : (
                        scopeOptions.map((scope) => {
                          const inScope =
                            draft.modelSettings.knowledgeScope.includes(scope);
                          return (
                            <label
                              key={scope}
                              className="flex items-center gap-2.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
                            >
                              <input
                                type="checkbox"
                                checked={inScope}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...draft.modelSettings.knowledgeScope, scope]
                                    : draft.modelSettings.knowledgeScope.filter(
                                        (item) => item !== scope,
                                      );
                                  updateModelSettings({ knowledgeScope: next });
                                }}
                                className="h-3.5 w-3.5 accent-[var(--ac-primary)]"
                              />
                              <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--tx-primary)]">
                                {scope}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </Field>
                </div>
              </Card>
            </>
          )}

          {tab === "behavior" && (
            <>
              <Card>
                <CardHeader
                  title="Response behaviour"
                  description="How the agent phrases and structures replies"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Suggest actions after answering"
                    description="Offer next steps such as opening a ticket or viewing documentation."
                    checked={draft.behavior.responseBehavior.suggestActions}
                    onChange={(value) =>
                      updateBehavior("responseBehavior", {
                        suggestActions: value,
                      })
                    }
                  />
                  <ToggleRow
                    label="Apologise for errors once per conversation"
                    description="Prevents repeated apologies that frustrate customers."
                    checked={draft.behavior.responseBehavior.apologizeErrors}
                    onChange={(value) =>
                      updateBehavior("responseBehavior", {
                        apologizeErrors: value,
                      })
                    }
                  />
                  <ToggleRow
                    label="Confirm before running write actions"
                    description="Ask the customer to confirm refunds, credits, and deletions."
                    checked={draft.behavior.responseBehavior.confirmWrites}
                    onChange={(value) =>
                      updateBehavior("responseBehavior", {
                        confirmWrites: value,
                      })
                    }
                  />
                  <ToggleRow
                    label="Collect a CSAT rating before closing"
                    description="Send a one-tap rating when the agent resolves a conversation."
                    checked={draft.behavior.responseBehavior.collectCsat}
                    onChange={(value) =>
                      updateBehavior("responseBehavior", { collectCsat: value })
                    }
                  />
                  <ToggleRow
                    label="Proactively offer to open a ticket"
                    description="When a topic is outside the knowledge base, offer a human path."
                    checked={draft.behavior.responseBehavior.proactiveTicket}
                    onChange={(value) =>
                      updateBehavior("responseBehavior", {
                        proactiveTicket: value,
                      })
                    }
                  />
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Tone & style"
                  description="Applied on top of the brand guide"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field label="Tone preset" htmlFor="tonePreset">
                    <Select
                      id="tonePreset"
                      value={draft.behavior.toneStyle.tonePreset}
                      onChange={(e) =>
                        updateBehavior("toneStyle", {
                          tonePreset: e.target.value,
                        })
                      }
                    >
                      {toneOptions.map((tone) => (
                        <option key={tone} value={tone}>
                          {tone}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Emoji usage"
                    hint="Some customers find this unprofessional"
                    htmlFor="emoji"
                  >
                    <Select
                      id="emoji"
                      value={draft.behavior.toneStyle.emojiUsage}
                      onChange={(e) =>
                        updateBehavior("toneStyle", {
                          emojiUsage: e.target.value,
                        })
                      }
                    >
                      {emojiOptions.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Greeting" htmlFor="greet" className="sm:col-span-2">
                    <Input
                      id="greet"
                      value={draft.behavior.toneStyle.greeting}
                      onChange={(e) =>
                        updateBehavior("toneStyle", {
                          greeting: e.target.value,
                        })
                      }
                    />
                  </Field>
                  <Field label="Sign-off" htmlFor="signoff" className="sm:col-span-2">
                    <Input
                      id="signoff"
                      value={draft.behavior.toneStyle.signOff}
                      onChange={(e) =>
                        updateBehavior("toneStyle", {
                          signOff: e.target.value,
                        })
                      }
                    />
                  </Field>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Execution limits"
                  description="How many reasoning steps and retries the agent may take"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field
                    label="Maximum steps"
                    hint="Between 1 and 30"
                    htmlFor="maxSteps"
                  >
                    <Input
                      id="maxSteps"
                      type="number"
                      min={1}
                      max={30}
                      value={draft.maxSteps}
                      onChange={(e) =>
                        updateDraft({ maxSteps: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field
                    label="Retries"
                    hint="Between 0 and 5"
                    htmlFor="retries"
                  >
                    <Input
                      id="retries"
                      type="number"
                      min={0}
                      max={5}
                      value={draft.retries}
                      onChange={(e) =>
                        updateDraft({ retries: Number(e.target.value) })
                      }
                    />
                  </Field>
                </div>
              </Card>
            </>
          )}

          {tab === "tools" && (
            <>
              <Card padded={false}>
                <CardHeader
                  title="Tool permissions"
                  description="Each tool has a scope, an approval rule and live usage metrics"
                  action={
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<Plus className="h-3 w-3" />}
                      onClick={openCreateTool}
                    >
                      Grant tool
                    </Button>
                  }
                />
                {(patchToolAction.error || deleteToolAction.error) && (
                  <div className="px-4 pt-3">
                    <InlineError
                      message={patchToolAction.error ?? deleteToolAction.error}
                    />
                  </div>
                )}
                {data.tools.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Zap className="h-5 w-5" />}
                    title="No tools configured"
                    description="Grant a tool to let the agent call it during conversations."
                    action={
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Plus className="h-3.5 w-3.5" />}
                        onClick={openCreateTool}
                      >
                        Grant tool
                      </Button>
                    }
                  />
                ) : (
                  <div className="overflow-x-auto scroll-thin">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr>
                          {["Tool", "Scope", "Limit", "Approval", "Status", ""].map(
                            (heading) => (
                              <th
                                key={heading}
                                className="border-b border-[var(--bd-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-tertiary)]"
                              >
                                {heading}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {data.tools.map((tool) => {
                          const grant = draft.toolPolicy.grants.find(
                            (item) => readString(item.tool) === tool.name,
                          );
                          const limit = grant ? readString(grant.limit) : "";
                          return (
                            <tr key={tool.id} className="hover:bg-[var(--bd-subtle)]">
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                                <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                                  {tool.name}
                                </code>
                                <p className="mt-0.5 text-[10.5px] text-[var(--tx-tertiary)]">
                                  {tool.displayName || "-"}
                                  {tool.category ? ` · ${tool.category}` : ""}
                                </p>
                              </td>
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                                <code className="rounded bg-[var(--bd-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--tx-secondary)]">
                                  {tool.scope || "-"}
                                </code>
                              </td>
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5 text-[12px] tabular-nums text-[var(--tx-secondary)]">
                                {limit || "-"}
                              </td>
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <Badge
                                    tone={tool.requireApproval ? "warning" : "neutral"}
                                  >
                                    {tool.requireApproval ? "Required" : "None"}
                                  </Badge>
                                  <Switch
                                    checked={tool.requireApproval}
                                    onChange={(value) =>
                                      void handlePatchTool(tool, {
                                        requireApproval: value,
                                      })
                                    }
                                    size="sm"
                                    label={`Require approval for ${tool.name}`}
                                    disabled={patchToolAction.pending}
                                  />
                                </div>
                              </td>
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                                <Switch
                                  checked={tool.enabled}
                                  onChange={(value) =>
                                    void handlePatchTool(tool, { enabled: value })
                                  }
                                  size="sm"
                                  label={tool.name}
                                  disabled={patchToolAction.pending}
                                />
                              </td>
                              <td className="border-b border-[var(--bd-subtle)] px-3 py-2.5 text-right">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  icon={<Trash2 className="h-3 w-3" />}
                                  onClick={() => void handleDeleteTool(tool)}
                                  disabled={deleteToolAction.pending}
                                >
                                  Delete
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Approval policy"
                  description="Tool policy applied when the agent requests sensitive actions"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field
                    label="Refund auto-approval limit (USD)"
                    htmlFor="refund"
                  >
                    <Input
                      id="refund"
                      type="number"
                      min={0}
                      step="0.01"
                      value={draft.toolPolicy.refundAutoApprovalLimitMinor / 100}
                      onChange={(e) =>
                        updateToolPolicy({
                          refundAutoApprovalLimitMinor: Math.round(
                            Number(e.target.value) * 100,
                          ),
                        })
                      }
                    />
                  </Field>
                  <Field label="Requires approver role" htmlFor="approver">
                    <Select
                      id="approver"
                      value={draft.toolPolicy.approverRole}
                      onChange={(e) =>
                        updateToolPolicy({ approverRole: e.target.value })
                      }
                    >
                      {roleOptions.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Approval timeout (minutes)"
                    hint="Escalate to a human if nobody responds"
                    htmlFor="apptimeout"
                  >
                    <Input
                      id="apptimeout"
                      type="number"
                      min={1}
                      max={1440}
                      value={draft.toolPolicy.approvalTimeoutMinutes}
                      onChange={(e) =>
                        updateToolPolicy({
                          approvalTimeoutMinutes: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field label="Auto-escalate on timeout" htmlFor="autoesc">
                    <Select
                      id="autoesc"
                      value={
                        draft.toolPolicy.autoEscalateOnTimeout ? "yes" : "no"
                      }
                      onChange={(e) =>
                        updateToolPolicy({
                          autoEscalateOnTimeout: e.target.value === "yes",
                        })
                      }
                    >
                      <option value="yes">Yes — route to Support Lead</option>
                      <option value="no">No — leave pending</option>
                    </Select>
                  </Field>
                </div>
              </Card>
            </>
          )}

          {tab === "memory" && (
            <>
              <Card>
                <CardHeader
                  title="Memory configuration"
                  description="What the agent remembers between conversations"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Remember customer context"
                    description="Persist facts like plan tier, preferences and open issues between sessions."
                    checked={draft.memoryEnabled}
                    onChange={(value) => updateDraft({ memoryEnabled: value })}
                    badge={
                      <Badge tone={draft.memoryEnabled ? "accent" : "neutral"}>
                        {draft.memoryEnabled ? "On" : "Off"}
                      </Badge>
                    }
                  />
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Retention & limits"
                  description="Controls how long context is kept"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field
                    label="Memory retention (days)"
                    hint="Between 1 and 3650 days"
                    htmlFor="memret"
                  >
                    <Input
                      id="memret"
                      type="number"
                      min={1}
                      max={3650}
                      value={draft.memoryRetentionDays}
                      onChange={(e) =>
                        updateDraft({
                          memoryRetentionDays: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field
                    label="Memory status"
                    hint="Saved with the agent configuration"
                  >
                    <div className="flex h-9 items-center">
                      <Badge
                        tone={draft.memoryEnabled ? "success" : "neutral"}
                        dot
                      >
                        {draft.memoryEnabled ? "Memory enabled" : "Memory disabled"}
                      </Badge>
                    </div>
                  </Field>
                </div>
              </Card>
            </>
          )}

          {tab === "escalation" && (
            <>
              <Card>
                <CardHeader
                  title="Escalation trigger"
                  description="When the agent must hand a conversation to a person"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Enable escalation"
                    description="Allow the agent to escalate conversations that exceed its authority or confidence."
                    checked={draft.escalationEnabled}
                    onChange={(value) =>
                      updateDraft({ escalationEnabled: value })
                    }
                  />
                  <ToggleRow
                    label="Notify support on escalation"
                    description="Send a notification when a conversation is escalated."
                    checked={draft.escalationNotify}
                    onChange={(value) => updateDraft({ escalationNotify: value })}
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 border-t border-[var(--bd-subtle)] p-4 sm:grid-cols-2">
                  <Field
                    label="Escalation threshold"
                    hint="Confidence below this value triggers escalation (0–1)"
                    htmlFor="escthresh"
                  >
                    <Input
                      id="escthresh"
                      type="number"
                      min={0}
                      max={1}
                      step="0.05"
                      value={draft.escalationThreshold}
                      onChange={(e) =>
                        updateDraft({
                          escalationThreshold: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field
                    label="Escalation keywords"
                    hint="Comma-separated keywords"
                    htmlFor="esckeywords"
                  >
                    <Input
                      id="esckeywords"
                      value={draft.escalationKeywords}
                      onChange={(e) =>
                        updateDraft({ escalationKeywords: e.target.value })
                      }
                    />
                  </Field>
                </div>
              </Card>

              <Card padded={false}>
                <CardHeader
                  title="Escalation rules"
                  description="Evaluated in order — the first matching rule wins"
                />
                {draft.escalation.rules.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<GitBranch className="h-5 w-5" />}
                    title="No escalation rules configured"
                    description="Escalation rules stored in the agent settings appear here."
                  />
                ) : (
                  <ul className="divide-y divide-[var(--bd-subtle)]">
                    {draft.escalation.rules.map((rule, index) => (
                      <li
                        key={`${rule.id}-${index}`}
                        className="flex flex-wrap items-center gap-3 px-4 py-3"
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bd-subtle)] font-mono text-[10.5px] font-semibold text-[var(--tx-secondary)]">
                          {rule.id || "-"}
                        </span>
                        <div className="min-w-[160px] flex-1">
                          <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                            {rule.name || "-"}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-[var(--tx-tertiary)]">
                            {rule.condition || "-"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--tx-secondary)]">
                          <ChevronRight className="h-3 w-3 text-[var(--tx-disabled)]" />
                          {rule.route || "-"}
                        </div>
                        <Badge tone="neutral">{rule.sla || "-"}</Badge>
                        <Switch
                          checked={rule.enabled}
                          onChange={(value) => updateEscalationRule(rule.id, value)}
                          size="sm"
                          label={rule.name || rule.id}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card>
                <CardHeader
                  title="Handoff payload"
                  description="What the agent includes when escalating"
                />
                <div className="divide-y divide-[var(--bd-subtle)] px-4">
                  <ToggleRow
                    label="Conversation summary"
                    description="AI-generated summary of the issue and what was attempted"
                    checked={draft.escalation.handoffPayload.summary}
                    onChange={(value) => updateHandoff({ summary: value })}
                  />
                  <ToggleRow
                    label="Tool execution log"
                    description="Every tool called, with results and errors"
                    checked={draft.escalation.handoffPayload.toolLog}
                    onChange={(value) => updateHandoff({ toolLog: value })}
                  />
                  <ToggleRow
                    label="Retrieved sources"
                    description="Knowledge chunks consulted, with relevance scores"
                    checked={draft.escalation.handoffPayload.retrievedSources}
                    onChange={(value) => updateHandoff({ retrievedSources: value })}
                  />
                  <ToggleRow
                    label="Customer sentiment score"
                    description="Calculated sentiment and urgency indicators"
                    checked={draft.escalation.handoffPayload.sentimentScore}
                    onChange={(value) => updateHandoff({ sentimentScore: value })}
                  />
                  <ToggleRow
                    label="Suggested next action"
                    description="Agent recommendation for the human agent"
                    checked={draft.escalation.handoffPayload.suggestedAction}
                    onChange={(value) => updateHandoff({ suggestedAction: value })}
                  />
                  <ToggleRow
                    label="Full message history"
                    description="Raw transcript including internal notes"
                    checked={draft.escalation.handoffPayload.fullHistory}
                    onChange={(value) => updateHandoff({ fullHistory: value })}
                  />
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Config approval defaults"
                  description="Versioned approval limits saved with the agent configuration"
                />
                <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                  <Field label="Refund approval limit (USD)" htmlFor="cfgrefund">
                    <Input
                      id="cfgrefund"
                      type="number"
                      min={0}
                      step="0.01"
                      value={draft.approvalRefundLimitMinor / 100}
                      onChange={(e) =>
                        updateDraft({
                          approvalRefundLimitMinor: Math.round(
                            Number(e.target.value) * 100,
                          ),
                        })
                      }
                    />
                  </Field>
                  <Field label="Required approver role" htmlFor="cfgrapprover">
                    <Select
                      id="cfgrapprover"
                      value={draft.approvalRequiredRole}
                      onChange={(e) =>
                        updateDraft({ approvalRequiredRole: e.target.value })
                      }
                    >
                      {roleOptions.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Approval timeout (minutes)"
                    hint="Escalate to a human if nobody responds"
                    htmlFor="cfgtimeout"
                  >
                    <Input
                      id="cfgtimeout"
                      type="number"
                      min={1}
                      max={1440}
                      value={draft.approvalTimeoutMinutes}
                      onChange={(e) =>
                        updateDraft({
                          approvalTimeoutMinutes: Number(e.target.value),
                        })
                      }
                    />
                  </Field>
                  <Field label="Auto-escalate on timeout" htmlFor="cfgauto">
                    <Select
                      id="cfgauto"
                      value={draft.autoEscalateOnTimeout ? "yes" : "no"}
                      onChange={(e) =>
                        updateDraft({
                          autoEscalateOnTimeout: e.target.value === "yes",
                        })
                      }
                    >
                      <option value="yes">Yes — route to Support Lead</option>
                      <option value="no">No — leave pending</option>
                    </Select>
                  </Field>
                </div>
              </Card>
            </>
          )}

          {tab === "versions" && (
            <>
              <InlineError message={restoreAction.error} />
              <InlineNotice message={restoreNotice} />
              <Card padded={false}>
                <CardHeader
                  title="Version history"
                  description="Every configuration version, with the changes that separated it from the last"
                  action={
                    <Badge tone="neutral">
                      {data.versions.length}{" "}
                      {data.versions.length === 1 ? "version" : "versions"}
                    </Badge>
                  }
                />
                {data.versions.length === 0 ? (
                  <EmptyState
                    icon={<History className="h-5 w-5" />}
                    title="No versions yet"
                    description="Save a configuration change to record the first version."
                  />
                ) : (
                  <ul className="divide-y divide-[var(--bd-subtle)]">
                    {data.versions.map((version) => (
                      <li key={version.id} className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                            <Bot className="h-3.5 w-3.5" />
                          </span>
                          <p className="text-[13px] font-semibold text-[var(--tx-primary)]">
                            {version.label}
                          </p>
                          <Badge
                            tone={version.status === "live" ? "success" : "neutral"}
                            dot
                          >
                            {version.status === "live" ? "Live" : "Archived"}
                          </Badge>
                          <span className="ml-auto flex items-center gap-3 text-[11.5px] text-[var(--tx-tertiary)]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatDateTime(version.date)}
                            </span>
                            <span className="hidden sm:inline">
                              {version.author || "-"}
                            </span>
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11.5px] text-[var(--tx-tertiary)]">
                          {version.note || "-"}
                        </p>
                        {version.changes.length > 0 ? (
                          <ul className="mt-2 space-y-1">
                            {version.changes.map((change, index) => (
                              <li
                                key={`${version.id}-${index}`}
                                className="flex items-start gap-2 text-[12px] text-[var(--tx-secondary)]"
                              >
                                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-[var(--st-success)]" />
                                {change}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-[11.5px] text-[var(--tx-tertiary)]">
                            No field changes recorded.
                          </p>
                        )}
                        {version.status !== "live" && (
                          <div className="mt-2.5 flex gap-2">
                            <Button
                              variant="secondary"
                              size="xs"
                              loading={restoreAction.pending}
                              disabled={restoreAction.pending}
                              onClick={() => void handleRestore(version)}
                            >
                              Restore
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
        </div>
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={closeCreateTool}
          />
          <div className="sheet-in relative w-full max-w-lg overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                Grant tool
              </h3>
              <button
                onClick={closeCreateTool}
                className="text-[12px] text-[var(--tx-tertiary)] hover:text-[var(--tx-primary)]"
              >
                Cancel
              </button>
            </div>
            <div className="space-y-4 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label="Name"
                  required
                  htmlFor="toolName"
                  hint="Lowercase; starts with a letter; letters, digits, dots, underscores, dashes"
                >
                  <Input
                    id="toolName"
                    value={toolForm.name}
                    onChange={(e) =>
                      setToolForm((form) => ({ ...form, name: e.target.value }))
                    }
                    placeholder="billing.get_invoice"
                    className="font-mono"
                  />
                </Field>
                <Field label="Display name" required htmlFor="toolDisplayName">
                  <Input
                    id="toolDisplayName"
                    value={toolForm.displayName}
                    onChange={(e) =>
                      setToolForm((form) => ({
                        ...form,
                        displayName: e.target.value,
                      }))
                    }
                    placeholder="Read invoice"
                  />
                </Field>
                <Field label="Category" required htmlFor="toolCategory">
                  <Input
                    id="toolCategory"
                    value={toolForm.category}
                    onChange={(e) =>
                      setToolForm((form) => ({ ...form, category: e.target.value }))
                    }
                    placeholder="Billing"
                  />
                </Field>
                <Field label="Scope" required htmlFor="toolScope">
                  <Input
                    id="toolScope"
                    value={toolForm.scope}
                    onChange={(e) =>
                      setToolForm((form) => ({ ...form, scope: e.target.value }))
                    }
                    placeholder="billing:read"
                    className="font-mono"
                  />
                </Field>
                <Field label="Description" htmlFor="toolDescription" className="sm:col-span-2">
                  <Textarea
                    id="toolDescription"
                    value={toolForm.description}
                    onChange={(e) =>
                      setToolForm((form) => ({
                        ...form,
                        description: e.target.value,
                      }))
                    }
                    className="min-h-[72px]"
                  />
                </Field>
              </div>
              <div className="divide-y divide-[var(--bd-subtle)] rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-3">
                <ToggleRow
                  label="Enabled"
                  description="Allow the agent to call this tool."
                  checked={toolForm.enabled}
                  onChange={(value) =>
                    setToolForm((form) => ({ ...form, enabled: value }))
                  }
                />
                <ToggleRow
                  label="Require approval"
                  description="Ask a human to approve each call."
                  checked={toolForm.requireApproval}
                  onChange={(value) =>
                    setToolForm((form) => ({ ...form, requireApproval: value }))
                  }
                />
              </div>
              <InlineError message={toolFormError ?? createToolAction.error} />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--bd-subtle)] px-4 py-3">
              <Button variant="ghost" size="md" onClick={closeCreateTool}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="md"
                icon={<Plus className="h-3.5 w-3.5" />}
                loading={createToolAction.pending}
                disabled={createToolAction.pending}
                onClick={() => void handleCreateTool()}
              >
                Create tool
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
