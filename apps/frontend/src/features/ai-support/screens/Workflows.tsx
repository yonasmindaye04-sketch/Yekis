import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertTriangle,
  Archive,
  Bot,
  Boxes,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  Copy,
  GitBranch,
  GripVertical,
  MessageSquare,
  Play,
  Plus,
  Rocket,
  Save,
  ShieldCheck,
  Split,
  Trash2,
  UserCheck,
  Wrench,
  Zap,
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
  SearchInput,
  Select,
  Table,
  Td,
  Textarea,
  Th,
  type Tone,
} from "../components/Shared";
import { PageHeader, Section, StatCard, FilterBar } from "../components/layout/Primitives";
import { LoadingState, ErrorState, InlineError, InlineNotice } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { supportApi } from "../api/controlPlane";
import type {
  WorkflowEdge,
  WorkflowRunView,
  WorkflowView,
} from "../api/controlPlane";
import {
  formatDateTime,
  formatDurationMs,
  formatNumber,
  formatPercent,
  titleCase,
} from "../utils/format";

type NodeType = "trigger" | "condition" | "action" | "approval" | "response" | "end";

type WFNode = {
  id: string;
  type: NodeType;
  title: string;
  subtitle: string;
  x: number;
  y: number;
};

type DraftWorkflow = {
  id: string;
  name: string;
  description: string;
  category: string;
  trigger: string;
  nodes: WFNode[];
  edges: WorkflowEdge[];
};

const NODE_TYPES: NodeType[] = [
  "trigger",
  "condition",
  "action",
  "approval",
  "response",
  "end",
];

const nodeMeta: Record<
  NodeType,
  { label: string; icon: any; color: string; bg: string; border: string }
> = {
  trigger: {
    label: "Trigger",
    icon: Zap,
    color: "var(--ac-text)",
    bg: "var(--ac-soft)",
    border: "var(--ac-soft-bd)",
  },
  condition: {
    label: "Condition",
    icon: Split,
    color: "var(--st-warning)",
    bg: "var(--st-warning-soft)",
    border: "transparent",
  },
  action: {
    label: "Action",
    icon: Wrench,
    color: "var(--st-info)",
    bg: "var(--st-info-soft)",
    border: "transparent",
  },
  approval: {
    label: "Approval",
    icon: UserCheck,
    color: "var(--st-purple)",
    bg: "var(--st-purple-soft)",
    border: "transparent",
  },
  response: {
    label: "Response",
    icon: MessageSquare,
    color: "var(--st-success)",
    bg: "var(--st-success-soft)",
    border: "transparent",
  },
  end: {
    label: "End",
    icon: CircleDot,
    color: "var(--tx-tertiary)",
    bg: "var(--bd-subtle)",
    border: "transparent",
  },
};

const nodePalette: { type: NodeType; label: string; desc: string; icon: any }[] = [
  { type: "trigger", label: "Trigger", desc: "Start a workflow from an event", icon: Zap },
  { type: "condition", label: "Condition", desc: "Branch on a value or expression", icon: Split },
  { type: "action", label: "Action", desc: "Call a tool or external endpoint", icon: Wrench },
  { type: "approval", label: "Approval", desc: "Pause for a human decision", icon: UserCheck },
  { type: "response", label: "Response", desc: "Send a reply to the customer", icon: MessageSquare },
  { type: "end", label: "End", desc: "Finish with an outcome", icon: CircleDot },
];

function normalizeNodeType(value: string): NodeType {
  const lowered = value.toLowerCase();
  return (NODE_TYPES as string[]).includes(lowered) ? (lowered as NodeType) : "action";
}

function toDraft(workflow: WorkflowView): DraftWorkflow {
  const rawNodes = workflow.definition?.nodes ?? [];
  const rawEdges = workflow.definition?.edges ?? [];
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    category: workflow.category,
    trigger: workflow.trigger,
    nodes: rawNodes.map((node, index) => ({
      id: node.id,
      type: normalizeNodeType(node.type),
      title: node.title,
      subtitle: node.subtitle ?? "",
      x:
        typeof node.x === "number"
          ? node.x
          : 40 + (index % 4) * 230,
      y:
        typeof node.y === "number"
          ? node.y
          : 80 + Math.floor(index / 4) * 150,
    })),
    edges: rawEdges.map((edge) => ({ from: edge.from, to: edge.to })),
  };
}

function definitionFromDraft(draft: DraftWorkflow) {
  return {
    nodes: draft.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      title: node.title.trim(),
      ...(node.subtitle.trim() ? { subtitle: node.subtitle.trim() } : {}),
      x: Math.round(node.x),
      y: Math.round(node.y),
    })),
    edges: draft.edges.map((edge) => ({ from: edge.from, to: edge.to })),
  };
}

function nextNodeId(nodes: WFNode[]): string {
  let index = nodes.length + 1;
  while (nodes.some((node) => node.id === `n${index}`)) index += 1;
  return `n${index}`;
}

function workflowStatusTone(status: string): Tone {
  if (status === "published") return "success";
  if (status === "draft") return "warning";
  return "neutral";
}

function runStatusTone(status: string): Tone {
  const lowered = status.toLowerCase();
  if (lowered === "success") return "success";
  if (lowered === "failed") return "danger";
  if (lowered === "running") return "warning";
  return "neutral";
}

function runMode(run: WorkflowRunView | null | undefined): string | null {
  const mode = run?.output?.mode;
  return typeof mode === "string" && mode ? mode : null;
}

function runMessage(run: WorkflowRunView | null | undefined): string | null {
  const message = run?.output?.message;
  return typeof message === "string" && message ? message : null;
}

function RunSteps({ steps }: { steps: Array<Record<string, unknown>> }) {
  if (steps.length === 0) {
    return (
      <p className="px-4 py-3 text-[11.5px] text-[var(--tx-tertiary)]">
        No step details recorded for this run.
      </p>
    );
  }
  return (
    <ol className="divide-y divide-[var(--bd-subtle)]">
      {steps.map((step, index) => {
        const status = typeof step.status === "string" ? step.status : "";
        const failed = /fail|error/i.test(status);
        const title =
          typeof step.title === "string" && step.title.trim()
            ? step.title
            : `Step ${index + 1}`;
        const detail: string[] = [];
        if (typeof step.type === "string" && step.type) detail.push(step.type);
        if (status) detail.push(status);
        if (typeof step.tool === "string" && step.tool) detail.push(`tool ${step.tool}`);
        if (typeof step.note === "string" && step.note) detail.push(step.note);
        return (
          <li
            key={typeof step.id === "string" ? step.id : `${title}-${index}`}
            className="flex items-start gap-2.5 px-4 py-2"
          >
            {failed ? (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-[var(--tx-primary)]">{title}</p>
              <p className="mt-0.5 break-words font-mono text-[10.5px] text-[var(--tx-tertiary)]">
                {detail.join(" · ") || "-"}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function WorkflowsScreen() {
  const [tab, setTab] = useState("workflows");
  const [selectedWf, setSelectedWf] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [connectTarget, setConnectTarget] = useState("");
  const [draft, setDraft] = useState<DraftWorkflow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    description: "",
    category: "Support",
    trigger: "manual",
  });

  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const [runConversationId, setRunConversationId] = useState("");
  const [runDryRun, setRunDryRun] = useState(true);
  const [lastRun, setLastRun] = useState<WorkflowRunView | null>(null);

  const [runsWorkflow, setRunsWorkflow] = useState("all");
  const [runsStatus, setRunsStatus] = useState("all");
  const [runsQueryInput, setRunsQueryInput] = useState("");
  const [runsQuery, setRunsQuery] = useState("");
  const [runsPage, setRunsPage] = useState(1);
  const [runsNonce, setRunsNonce] = useState(0);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRunsQuery(runsQueryInput.trim());
      setRunsPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [runsQueryInput]);

  const listRes = useSupportResource(
    () =>
      supportApi.workflows({
        status: statusFilter === "all" ? undefined : statusFilter,
        q: search || undefined,
        category: categoryFilter === "all" ? undefined : categoryFilter,
      }),
    [statusFilter, categoryFilter, search],
  );
  const workflows = listRes.data?.workflows ?? [];
  const categories = listRes.data?.categories ?? [];
  const summary = listRes.data?.summary ?? null;

  useEffect(() => {
    if (selectedWf !== null) return;
    if (workflows.length > 0) setSelectedWf(workflows[0].id);
  }, [selectedWf, workflows]);

  const detailRes = useSupportResource(
    () => (selectedWf ? supportApi.workflow(selectedWf) : Promise.resolve(null)),
    [selectedWf],
  );
  const detailWf =
    selectedWf && detailRes.data?.workflow.id === selectedWf
      ? detailRes.data.workflow
      : null;

  useEffect(() => {
    const wf = detailRes.data?.workflow;
    if (!wf || wf.id !== selectedWf) return;
    setDraft(toDraft(wf));
    setSelectedNode(null);
  }, [detailRes.data, selectedWf]);

  useEffect(() => {
    setLastRun(null);
    setRunConversationId("");
    setRunPanelOpen(false);
  }, [selectedWf]);

  const toolsRes = useSupportResource(() => supportApi.workflowTools(), []);
  const tools = toolsRes.data?.tools ?? [];
  const toolsSummary = toolsRes.data?.summary ?? null;

  const runsRes = useSupportResource(
    () =>
      supportApi.workflowRuns({
        workflowId: runsWorkflow === "all" ? undefined : runsWorkflow,
        status: runsStatus === "all" ? undefined : runsStatus,
        q: runsQuery || undefined,
        page: runsPage,
        limit: 15,
      }),
    [runsWorkflow, runsStatus, runsQuery, runsPage, runsNonce],
  );
  const runsData = runsRes.data ?? null;
  const runs = runsData?.runs ?? [];

  const runDetailRes = useSupportResource(
    () => (selectedRunId ? supportApi.workflowRun(selectedRunId) : Promise.resolve(null)),
    [selectedRunId],
  );
  const runDetail =
    selectedRunId && runDetailRes.data?.id === selectedRunId ? runDetailRes.data : null;

  const createAction = useSupportAction(supportApi.createWorkflow);
  const updateAction = useSupportAction(supportApi.updateWorkflow);
  const deleteAction = useSupportAction(supportApi.deleteWorkflow);
  const publishAction = useSupportAction(supportApi.publishWorkflow);
  const archiveAction = useSupportAction(supportApi.archiveWorkflow);
  const duplicateAction = useSupportAction(supportApi.duplicateWorkflow);
  const runAction = useSupportAction(supportApi.runWorkflow);

  const builderActionError =
    updateAction.error ??
    deleteAction.error ??
    publishAction.error ??
    archiveAction.error ??
    duplicateAction.error;

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    const res = await createAction.run({
      name: createForm.name.trim(),
      description: createForm.description.trim(),
      category: createForm.category.trim() || "Support",
      trigger: createForm.trigger.trim() || "manual",
    });
    if (!res) return;
    setCreateOpen(false);
    setCreateForm({ name: "", description: "", category: "Support", trigger: "manual" });
    setSelectedWf(res.workflow.id);
    setTab("builder");
    setNotice(`Created workflow "${res.workflow.name}"`);
    listRes.refetch();
  };

  const saveWorkflow = async () => {
    if (!selectedWf || !draft) return;
    setNotice(null);
    const res = await updateAction.run(selectedWf, {
      name: draft.name.trim(),
      description: draft.description.trim(),
      category: draft.category.trim() || "Support",
      trigger: draft.trigger.trim() || "manual",
      definition: definitionFromDraft(draft),
    });
    if (!res) return;
    setDraft(toDraft(res.workflow));
    setNotice(`Saved workflow "${res.workflow.name}"`);
    listRes.refetch();
    detailRes.refetch();
  };

  const removeWorkflow = async () => {
    if (!selectedWf) return;
    const targetName = draft?.name || detailWf?.name || selectedWf;
    if (!window.confirm(`Delete workflow "${targetName}"? This cannot be undone.`)) return;
    const id = selectedWf;
    const remaining = workflows.filter((workflow) => workflow.id !== id);
    setNotice(null);
    const res = await deleteAction.run(id);
    if (!res) return;
    listRes.setData((prev) => {
      if (!prev) return prev;
      return { ...prev, workflows: prev.workflows.filter((workflow) => workflow.id !== id) };
    });
    setDraft(null);
    setSelectedNode(null);
    setSelectedWf(remaining[0]?.id ?? null);
    setTab("workflows");
    setNotice(`Deleted workflow "${targetName}"`);
    listRes.refetch();
    setRunsNonce((value) => value + 1);
  };

  const publishSelected = async () => {
    if (!selectedWf) return;
    setNotice(null);
    const res = await publishAction.run(selectedWf);
    if (!res) return;
    setNotice(`Published "${res.workflow.name}" v${res.workflow.version}`);
    listRes.refetch();
    detailRes.refetch();
    setRunsNonce((value) => value + 1);
  };

  const archiveSelected = async () => {
    if (!selectedWf) return;
    setNotice(null);
    const res = await archiveAction.run(selectedWf);
    if (!res) return;
    setNotice(`Archived "${res.workflow.name}"`);
    listRes.refetch();
    detailRes.refetch();
  };

  const duplicateSelected = async () => {
    if (!selectedWf) return;
    setNotice(null);
    const res = await duplicateAction.run(selectedWf);
    if (!res) return;
    setNotice(`Duplicated as "${res.workflow.name}"`);
    setSelectedWf(res.workflow.id);
    setTab("builder");
    listRes.refetch();
  };

  const executeRun = async () => {
    if (!selectedWf) return;
    setNotice(null);
    const res = await runAction.run(selectedWf, {
      conversationId: runConversationId.trim() || undefined,
      dryRun: runDryRun,
    });
    if (!res) return;
    setLastRun(res.run);
    const mode = runMode(res.run);
    setNotice(
      `Test run ${res.run.id} finished (${res.run.status}${mode ? `, ${mode}` : ""})`,
    );
    listRes.refetch();
    setRunsNonce((value) => value + 1);
  };

  const patchDraft = (
    patch: Partial<Pick<DraftWorkflow, "name" | "description" | "category" | "trigger">>,
  ) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const updateNode = (id: string, patch: Partial<WFNode>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            nodes: prev.nodes.map((node) =>
              node.id === id ? { ...node, ...patch } : node,
            ),
          }
        : prev,
    );
  };

  const addNode = (type: NodeType) => {
    if (!draft) return;
    const id = nextNodeId(draft.nodes);
    const meta = nodeMeta[type];
    const node: WFNode = {
      id,
      type,
      title: `New ${meta.label.toLowerCase()}`,
      subtitle: "",
      x: 40 + (draft.nodes.length % 4) * 230,
      y: 80 + Math.floor(draft.nodes.length / 4) * 150,
    };
    setDraft({ ...draft, nodes: [...draft.nodes, node] });
    setSelectedNode(id);
  };

  const deleteNode = (id: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            nodes: prev.nodes.filter((node) => node.id !== id),
            edges: prev.edges.filter((edge) => edge.from !== id && edge.to !== id),
          }
        : prev,
    );
    setSelectedNode(null);
  };

  const addEdge = (from: string, to: string) => {
    if (!from || !to || from === to) return;
    setDraft((prev) => {
      if (!prev) return prev;
      if (prev.edges.length >= 250) return prev;
      if (prev.edges.some((edge) => edge.from === from && edge.to === to)) return prev;
      return { ...prev, edges: [...prev.edges, { from, to }] };
    });
  };

  const removeEdge = (from: string, to: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            edges: prev.edges.filter(
              (edge) => !(edge.from === from && edge.to === to),
            ),
          }
        : prev,
    );
  };

  useEffect(() => {
    setConnectTarget("");
  }, [selectedNode, selectedWf]);

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setStatusFilter("all");
    setCategoryFilter("all");
  };

  const creatorPending = createAction.pending;
  const nodes = draft?.nodes ?? [];
  const edges = draft?.edges ?? [];
  const selectedNodeValue = draft?.nodes.find((node) => node.id === selectedNode) ?? null;
  const outgoingEdges = selectedNodeValue
    ? edges.filter((edge) => edge.from === selectedNodeValue.id)
    : [];
  const connectOptions = selectedNodeValue
    ? nodes.filter(
        (node) =>
          node.id !== selectedNodeValue.id &&
          !edges.some(
            (edge) => edge.from === selectedNodeValue.id && edge.to === node.id,
          ),
      )
    : [];
  const filtersActive =
    Boolean(searchInput) || statusFilter !== "all" || categoryFilter !== "all";

  return (
    <div className="pb-12">
      <PageHeader
        title="Workflows & Tools"
        description="Design repeatable automations and control exactly which tools the agent may call."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<Boxes className="h-3.5 w-3.5" />}
              onClick={() => setTab("tools")}
            >
              Tool catalogue
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => {
                setCreateOpen(true);
                setTab("workflows");
              }}
            >
              New workflow
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {[
              { id: "workflows", label: "Workflows" },
              { id: "builder", label: "Builder" },
              { id: "tools", label: "Tools" },
              { id: "runs", label: "Executions" },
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
            <Badge tone="success" dot>
              {summary ? formatNumber(summary.published) : "-"} published
            </Badge>
            <Badge tone="warning">
              {summary ? formatNumber(summary.draft) : "-"} draft
            </Badge>
          </div>
        </FilterBar>
      </PageHeader>

      {notice && (
        <div className="px-4 pt-3 sm:px-6">
          <InlineNotice message={notice} />
        </div>
      )}

      {/* --------------------------- WORKFLOWS LIST -------------------------- */}
      {tab === "workflows" && (
        <>
          <div className="space-y-4 px-4 pt-4 sm:px-6">
            {createOpen && (
              <Card padded={false}>
                <CardHeader
                  title="New workflow"
                  description="Creates a draft workflow with the default trigger and response nodes; edit the definition in the Builder."
                />
                <form className="space-y-3 p-4" onSubmit={handleCreate}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Name
                      </label>
                      <Input
                        required
                        minLength={2}
                        maxLength={120}
                        value={createForm.name}
                        onChange={(event) =>
                          setCreateForm({ ...createForm, name: event.target.value })
                        }
                        className="h-8 text-[12px]"
                        placeholder="Workflow name"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Category
                      </label>
                      <Input
                        maxLength={60}
                        value={createForm.category}
                        onChange={(event) =>
                          setCreateForm({ ...createForm, category: event.target.value })
                        }
                        className="h-8 text-[12px]"
                        placeholder="Support"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Trigger
                      </label>
                      <Input
                        required
                        minLength={2}
                        maxLength={200}
                        value={createForm.trigger}
                        onChange={(event) =>
                          setCreateForm({ ...createForm, trigger: event.target.value })
                        }
                        className="h-8 text-[12px]"
                        placeholder="manual"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                        Description
                      </label>
                      <Input
                        maxLength={2000}
                        value={createForm.description}
                        onChange={(event) =>
                          setCreateForm({ ...createForm, description: event.target.value })
                        }
                        className="h-8 text-[12px]"
                        placeholder="What this workflow automates"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={creatorPending}
                    >
                      Create workflow
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        createAction.clearError();
                        setCreateOpen(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <InlineError message={createAction.error} />
                  </div>
                </form>
              </Card>
            )}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Published workflows"
                value={summary ? formatNumber(summary.published) : "-"}
                tone="accent"
                icon={<Rocket className="h-3.5 w-3.5" />}
              />
              <StatCard
                label="Executions"
                value={summary ? formatNumber(summary.runs) : "-"}
                tone="info"
                icon={<Play className="h-3.5 w-3.5" />}
                footnote="All recorded runs"
              />
              <StatCard
                label="Average success rate"
                value={summary ? formatPercent(summary.successRate) : "-"}
                tone="success"
                icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              />
              <StatCard
                label="Median duration"
                value={summary ? formatDurationMs(summary.medianDurationMs) : "-"}
                tone="neutral"
                icon={<Clock className="h-3.5 w-3.5" />}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-[1fr_320px]">
            <Card padded={false}>
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
                <SearchInput
                  placeholder="Search workflows…"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  className="w-full max-w-xs"
                />
                <Select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  className="h-9 w-auto min-w-[130px] text-[12px]"
                >
                  <option value="all">All statuses</option>
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </Select>
                <Select
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value)}
                  className="h-9 w-auto min-w-[140px] text-[12px]"
                >
                  <option value="all">All categories</option>
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </Select>
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto"
                  disabled={!filtersActive}
                  onClick={resetFilters}
                >
                  Reset filters
                </Button>
              </div>
              {listRes.loading && !listRes.data ? (
                <LoadingState rows={4} />
              ) : listRes.error ? (
                <ErrorState message={listRes.error} onRetry={listRes.refetch} />
              ) : workflows.length === 0 ? (
                <EmptyState
                  icon={<GitBranch className="h-5 w-5" />}
                  title="No workflows found"
                  description="Create a workflow or adjust the status, category and search filters."
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Plus className="h-3 w-3" />}
                      onClick={() => setCreateOpen(true)}
                    >
                      New workflow
                    </Button>
                  }
                />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Workflow</Th>
                      <Th>Status</Th>
                      <Th align="right">Version</Th>
                      <Th align="right">Nodes</Th>
                      <Th align="right">Runs</Th>
                      <Th align="right">Success</Th>
                      <Th>Owner</Th>
                      <Th align="right"></Th>
                    </tr>
                  </thead>
                  <tbody>
                    {workflows.map((workflow) => (
                      <tr
                        key={workflow.id}
                        onClick={() => {
                          setSelectedWf(workflow.id);
                          setTab("builder");
                        }}
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-[var(--bd-subtle)]",
                          selectedWf === workflow.id && "bg-[var(--ac-soft)]",
                        )}
                      >
                        <Td>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                              <GitBranch className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                                {workflow.name}
                              </p>
                              <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                {workflow.description || "No description"}
                              </p>
                            </div>
                          </div>
                        </Td>
                        <Td>
                          <Badge tone={workflowStatusTone(workflow.status)} dot>
                            {titleCase(workflow.status)}
                          </Badge>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          v{workflow.version}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {workflow.nodes}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatNumber(workflow.runs)}
                        </Td>
                        <Td align="right">
                          {workflow.success == null ? (
                            <span className="text-[var(--tx-disabled)]">—</span>
                          ) : (
                            <span
                              className="font-medium tabular-nums"
                              style={{
                                color:
                                  workflow.success >= 98
                                    ? "var(--st-success)"
                                    : workflow.success >= 95
                                      ? "var(--st-warning)"
                                      : "var(--st-danger)",
                              }}
                            >
                              {formatPercent(workflow.success)}
                            </span>
                          )}
                        </Td>
                        <Td>
                          <span className="text-[11.5px] text-[var(--tx-secondary)]">
                            {workflow.owner || "-"}
                          </span>
                        </Td>
                        <Td align="right">
                          <ChevronRight className="ml-auto h-3.5 w-3.5 text-[var(--tx-disabled)]" />
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            <Card className="xl:sticky xl:top-4 xl:self-start">
              <CardHeader
                title="Library summary"
                description="Live totals from the workflow registry"
              />
              <div className="space-y-3 p-4">
                {[
                  { label: "Total workflows", value: summary ? formatNumber(summary.total) : "-" },
                  { label: "Published", value: summary ? formatNumber(summary.published) : "-" },
                  { label: "Draft", value: summary ? formatNumber(summary.draft) : "-" },
                  { label: "Archived", value: summary ? formatNumber(summary.archived) : "-" },
                  { label: "Executions", value: summary ? formatNumber(summary.runs) : "-" },
                  { label: "Success rate", value: summary ? formatPercent(summary.successRate) : "-" },
                  { label: "Median duration", value: summary ? formatDurationMs(summary.medianDurationMs) : "-" },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-3 py-2.5"
                  >
                    <p className="text-[11px] text-[var(--tx-tertiary)]">{item.label}</p>
                    <p className="mt-0.5 text-[16px] font-semibold tabular-nums text-[var(--tx-primary)]">
                      {item.value}
                    </p>
                  </div>
                ))}
                <Divider />
                <p className="text-[11.5px] leading-[17px] text-[var(--tx-tertiary)]">
                  Workflows take precedence over the agent's general reasoning for matching
                  intents, so keep their reply templates short and factual.
                </p>
              </div>
            </Card>
          </div>
        </>
      )}

      {/* ------------------------------ BUILDER ------------------------------ */}
      {tab === "builder" && (
        <div className="px-4 pt-4 sm:px-6">
          <Card padded={false}>
            {!selectedWf ? (
              <EmptyState
                icon={<GitBranch className="h-5 w-5" />}
                title="No workflow selected"
                description="Choose a workflow from the Workflows tab or create a new one."
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Plus className="h-3 w-3" />}
                    onClick={() => {
                      setCreateOpen(true);
                      setTab("workflows");
                    }}
                  >
                    New workflow
                  </Button>
                }
              />
            ) : detailRes.error ? (
              <ErrorState message={detailRes.error} onRetry={detailRes.refetch} />
            ) : !detailWf || !draft || draft.id !== detailWf.id ? (
              <LoadingState label="Loading workflow definition..." rows={4} />
            ) : (
              <>
                {/* builder header */}
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] px-3 py-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                    <GitBranch className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-[var(--tx-primary)]">
                      {draft.name || detailWf.name}
                    </p>
                    <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                      {detailWf.id} · version {detailWf.version} · {draft.nodes.length} nodes ·{" "}
                      {detailWf.owner || "-"}
                    </p>
                  </div>
                  <Badge
                    tone={workflowStatusTone(detailWf.status)}
                    dot
                    className="ml-1"
                  >
                    {titleCase(detailWf.status)}
                  </Badge>

                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Play className="h-3 w-3" />}
                      onClick={() => setRunPanelOpen((open) => !open)}
                    >
                      Test run
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<Save className="h-3 w-3" />}
                      loading={updateAction.pending}
                      onClick={saveWorkflow}
                    >
                      Save changes
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<Copy className="h-3 w-3" />}
                      loading={duplicateAction.pending}
                      onClick={duplicateSelected}
                    >
                      Duplicate
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Archive className="h-3 w-3" />}
                      loading={archiveAction.pending}
                      disabled={detailWf.status === "archived"}
                      onClick={archiveSelected}
                    >
                      Archive
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      icon={<Trash2 className="h-3 w-3" />}
                      loading={deleteAction.pending}
                      onClick={removeWorkflow}
                    >
                      Delete
                    </Button>
                    <Button
                      variant="primary"
                      size="xs"
                      icon={<Rocket className="h-3 w-3" />}
                      loading={publishAction.pending}
                      onClick={publishSelected}
                    >
                      Publish
                    </Button>
                  </div>
                </div>

                {builderActionError && (
                  <div className="border-b border-[var(--bd-subtle)] px-3 py-2">
                    <InlineError message={builderActionError} />
                  </div>
                )}

                {runPanelOpen && (
                  <div className="space-y-2 border-b border-[var(--bd-subtle)] bg-[var(--bg-inset)] px-3 py-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-[220px] flex-1">
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                          Conversation ID (optional)
                        </label>
                        <Input
                          value={runConversationId}
                          onChange={(event) => setRunConversationId(event.target.value)}
                          placeholder="Support conversation ID"
                          className="h-8 text-[12px]"
                        />
                      </div>
                      <label className="flex h-8 items-center gap-2 text-[12px] text-[var(--tx-secondary)]">
                        <input
                          type="checkbox"
                          checked={runDryRun}
                          onChange={(event) => setRunDryRun(event.target.checked)}
                        />
                        Dry run
                      </label>
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Play className="h-3 w-3" />}
                        loading={runAction.pending}
                        onClick={executeRun}
                      >
                        Run workflow
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setRunPanelOpen(false)}
                      >
                        Close
                      </Button>
                    </div>
                    <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                      Test runs validate the saved workflow definition in dry-run mode; external
                      tools and payments are not executed.
                    </p>
                    <InlineError message={runAction.error} />
                  </div>
                )}

                {lastRun && (
                  <div className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {lastRun.status === "success" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                      )}
                      <span className="text-[12px] font-semibold text-[var(--tx-primary)]">
                        Run {lastRun.id}
                      </span>
                      <Badge tone={runStatusTone(lastRun.status)} dot>
                        {titleCase(lastRun.rawStatus ?? lastRun.status)}
                      </Badge>
                      {runMode(lastRun) && (
                        <Badge tone="info">mode: {runMode(lastRun)}</Badge>
                      )}
                      <span className="text-[11.5px] text-[var(--tx-secondary)]">
                        {formatNumber(lastRun.steps)} steps · {formatDurationMs(lastRun.durationMs)}
                      </span>
                      <span className="ml-auto text-[11px] text-[var(--tx-disabled)]">
                        {formatDateTime(lastRun.startedAt)}
                      </span>
                    </div>
                    {lastRun.error && (
                      <div className="mt-1.5">
                        <InlineError message={lastRun.error} />
                      </div>
                    )}
                    {runMessage(lastRun) && (
                      <p className="mt-1.5 text-[11.5px] leading-4 text-[var(--tx-secondary)]">
                        {runMessage(lastRun)}
                      </p>
                    )}
                    <div className="mt-2 overflow-hidden rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)]">
                      <RunSteps steps={lastRun.stepDetails ?? []} />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-[176px_1fr_264px]">
                  {/* palette */}
                  <div className="border-b border-[var(--bd-subtle)] p-3 lg:border-b-0 lg:border-r">
                    <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                      Node palette
                    </p>
                    <div className="space-y-1.5">
                      {nodePalette.map((item) => (
                        <button
                          key={item.type}
                          onClick={() => addNode(item.type)}
                          className="flex w-full items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2 py-2 text-left transition-colors hover:border-[var(--bd-strong)]"
                        >
                          <span
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                            style={{
                              background: nodeMeta[item.type].bg,
                              color: nodeMeta[item.type].color,
                            }}
                          >
                            <item.icon className="h-3 w-3" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[11.5px] font-medium text-[var(--tx-primary)]">
                              {item.label}
                            </span>
                            <span className="block truncate text-[10px] text-[var(--tx-tertiary)]">
                              {item.desc}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-3 text-[10.5px] leading-4 text-[var(--tx-tertiary)]">
                      Adding, editing or removing nodes updates the draft. Use Save changes to
                      persist the definition.
                    </p>
                  </div>

                  {/* canvas */}
                  <div className="relative min-h-[480px] overflow-auto bg-[var(--bg-sunken)] grid-lines">
                    <div className="relative" style={{ width: 1080, height: 560 }}>
                      <svg
                        className="pointer-events-none absolute inset-0"
                        width={1080}
                        height={560}
                        aria-hidden
                      >
                        <defs>
                          <marker
                            id="arrow"
                            viewBox="0 0 10 10"
                            refX="9"
                            refY="5"
                            markerWidth="5"
                            markerHeight="5"
                            orient="auto-start-reverse"
                          >
                            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--bd-strong)" />
                          </marker>
                        </defs>
                        {edges.map((edge, index) => {
                          const from = nodes.find((node) => node.id === edge.from);
                          const to = nodes.find((node) => node.id === edge.to);
                          if (!from || !to) return null;
                          const x1 = from.x + 196;
                          const y1 = from.y + 34;
                          const x2 = to.x;
                          const y2 = to.y + 34;
                          const mid = (x1 + x2) / 2;
                          return (
                            <path
                              key={`${edge.from}-${edge.to}-${index}`}
                              d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                              fill="none"
                              stroke="var(--bd-strong)"
                              strokeWidth="1.5"
                              markerEnd="url(#arrow)"
                            />
                          );
                        })}
                      </svg>

                      {nodes.length === 0 && (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <EmptyState
                            compact
                            icon={<GitBranch className="h-5 w-5" />}
                            title="No nodes yet"
                            description="Add a node from the palette, then save the workflow."
                          />
                        </div>
                      )}

                      {nodes.map((node) => {
                        const meta = nodeMeta[node.type];
                        const active = selectedNode === node.id;
                        return (
                          <button
                            key={node.id}
                            onClick={() => setSelectedNode(node.id)}
                            className={cn(
                              "absolute w-[196px] rounded-xl border bg-[var(--bg-surface)] p-2.5 text-left transition-all",
                              active
                                ? "border-[var(--ac-primary)] shadow-[0_0_0_3px_var(--ac-soft)]"
                                : "border-[var(--bd-default)] hover:border-[var(--bd-strong)]",
                            )}
                            style={{ left: node.x, top: node.y }}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                                style={{ background: meta.bg, color: meta.color }}
                              >
                                <meta.icon className="h-3 w-3" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[11.5px] font-semibold text-[var(--tx-primary)]">
                                  {node.title}
                                </span>
                                <span
                                  className="block truncate text-[10px]"
                                  style={{ color: meta.color }}
                                >
                                  {meta.label}
                                </span>
                              </span>
                              <GripVertical className="h-3 w-3 shrink-0 text-[var(--tx-disabled)]" />
                            </div>
                            <p className="mt-1.5 truncate text-[10.5px] text-[var(--tx-tertiary)]">
                              {node.subtitle || "No subtitle"}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* inspector */}
                  <div className="border-t border-[var(--bd-subtle)] lg:border-l lg:border-t-0">
                    <div className="border-b border-[var(--bd-subtle)] px-3 py-2.5">
                      <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                        {selectedNodeValue ? selectedNodeValue.title : "Workflow settings"}
                      </p>
                      {selectedNodeValue && (
                        <p
                          className="mt-0.5 text-[10.5px]"
                          style={{ color: nodeMeta[selectedNodeValue.type].color }}
                        >
                          {nodeMeta[selectedNodeValue.type].label} node
                        </p>
                      )}
                    </div>

                    {selectedNodeValue ? (
                      <div className="space-y-3 p-3">
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Title
                          </label>
                          <Input
                            value={selectedNodeValue.title}
                            onChange={(event) =>
                              updateNode(selectedNodeValue.id, { title: event.target.value })
                            }
                            className="h-8 text-[12px]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Subtitle
                          </label>
                          <Input
                            value={selectedNodeValue.subtitle}
                            onChange={(event) =>
                              updateNode(selectedNodeValue.id, {
                                subtitle: event.target.value,
                              })
                            }
                            className="h-8 text-[12px]"
                            placeholder="Optional detail"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Node type
                          </label>
                          <Select
                            value={selectedNodeValue.type}
                            onChange={(event) =>
                              updateNode(selectedNodeValue.id, {
                                type: event.target.value as NodeType,
                              })
                            }
                            className="h-8 text-[12px]"
                          >
                            {NODE_TYPES.map((type) => (
                              <option key={type} value={type}>
                                {nodeMeta[type].label}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Node ID
                          </label>
                          <code className="block rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2 py-1.5 font-mono text-[11px] text-[var(--tx-tertiary)]">
                            {selectedNodeValue.id}
                          </code>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                              Position X
                            </label>
                            <Input
                              type="number"
                              min={0}
                              max={10000}
                              value={Math.round(selectedNodeValue.x)}
                              onChange={(event) =>
                                updateNode(selectedNodeValue.id, {
                                  x: Number(event.target.value) || 0,
                                })
                              }
                              className="h-8 text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                              Position Y
                            </label>
                            <Input
                              type="number"
                              min={0}
                              max={10000}
                              value={Math.round(selectedNodeValue.y)}
                              onChange={(event) =>
                                updateNode(selectedNodeValue.id, {
                                  y: Number(event.target.value) || 0,
                                })
                              }
                              className="h-8 text-[12px]"
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Connections
                          </label>
                          {outgoingEdges.length === 0 ? (
                            <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                              No outgoing connections from this node.
                            </p>
                          ) : (
                            <ul className="space-y-1">
                              {outgoingEdges.map((edge) => {
                                const target = nodes.find((node) => node.id === edge.to);
                                return (
                                  <li
                                    key={`${edge.from}-${edge.to}`}
                                    className="flex items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2 py-1.5"
                                  >
                                    <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--tx-secondary)]">
                                      → {target ? `${target.title} (${target.id})` : edge.to}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeEdge(edge.from, edge.to)}
                                      aria-label={`Remove connection to ${edge.to}`}
                                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--tx-tertiary)] hover:bg-[var(--st-danger-soft)] hover:text-[var(--st-danger)]"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          <div className="flex items-center gap-1.5">
                            <Select
                              value={connectTarget}
                              onChange={(event) => setConnectTarget(event.target.value)}
                              aria-label="Target node for new connection"
                              className="h-8 min-w-0 flex-1 text-[11.5px]"
                            >
                              <option value="">Connect to…</option>
                              {connectOptions.map((node) => (
                                <option key={node.id} value={node.id}>
                                  {node.title} ({node.id})
                                </option>
                              ))}
                            </Select>
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              disabled={!connectTarget}
                              onClick={() => {
                                if (!connectTarget) return;
                                addEdge(selectedNodeValue.id, connectTarget);
                                setConnectTarget("");
                              }}
                            >
                              Add edge
                            </Button>
                          </div>
                        </div>
                        <Divider />
                        <div className="flex gap-1.5">
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<Trash2 className="h-3 w-3" />}
                            onClick={() => deleteNode(selectedNodeValue.id)}
                          >
                            Delete node
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 p-3">
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Name
                          </label>
                          <Input
                            value={draft.name}
                            onChange={(event) => patchDraft({ name: event.target.value })}
                            className="h-8 text-[12px]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Description
                          </label>
                          <Textarea
                            value={draft.description}
                            onChange={(event) =>
                              patchDraft({ description: event.target.value })
                            }
                            className="min-h-[68px] text-[12px]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Category
                          </label>
                          <Input
                            value={draft.category}
                            onChange={(event) => patchDraft({ category: event.target.value })}
                            className="h-8 text-[12px]"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] font-medium text-[var(--tx-secondary)]">
                            Trigger
                          </label>
                          <Input
                            value={draft.trigger}
                            onChange={(event) => patchDraft({ trigger: event.target.value })}
                            className="h-8 text-[12px]"
                          />
                        </div>
                        <Divider />
                        <dl className="space-y-1.5 text-[11.5px]">
                          {[
                            ["Workflow ID", detailWf.id],
                            ["Version", `v${detailWf.version}`],
                            ["Updated", formatDateTime(detailWf.updatedAt)],
                            ["Created", formatDateTime(detailWf.createdAt)],
                          ].map(([label, value]) => (
                            <div
                              key={label}
                              className="flex items-baseline justify-between gap-2"
                            >
                              <dt className="text-[var(--tx-tertiary)]">{label}</dt>
                              <dd className="truncate text-[var(--tx-secondary)]">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                          Select a node on the canvas to edit it, or use Save changes in the
                          header to persist workflow settings and the definition.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      {/* ------------------------------- TOOLS ------------------------------- */}
      {tab === "tools" && (
        <div className="px-4 pt-4 sm:px-6">
          <Section
            title="Tool catalogue"
            description="Every action the agent can take, with the scope required to call it"
            action={
              toolsSummary ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{formatNumber(toolsSummary.total)} tools</Badge>
                  <Badge tone="success" dot>
                    {formatNumber(toolsSummary.enabled)} enabled
                  </Badge>
                  <Badge tone="warning" dot>
                    {formatNumber(toolsSummary.requireApproval)} approval required
                  </Badge>
                  <Badge tone="info">
                    {formatNumber(toolsSummary.calls)} calls (30d)
                  </Badge>
                </div>
              ) : undefined
            }
          >
            <Card padded={false}>
              {toolsRes.loading && !toolsRes.data ? (
                <LoadingState label="Loading tool catalogue..." rows={4} />
              ) : toolsRes.error ? (
                <ErrorState message={toolsRes.error} onRetry={toolsRes.refetch} />
              ) : tools.length === 0 ? (
                <EmptyState
                  icon={<Wrench className="h-5 w-5" />}
                  title="No tools registered"
                  description="Tools configured for the support agent will appear here with their scope and metrics."
                />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Tool</Th>
                      <Th>Category</Th>
                      <Th>Required scope</Th>
                      <Th align="right">Calls (30d)</Th>
                      <Th align="right">Success</Th>
                      <Th align="right">Latency</Th>
                      <Th>State</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {tools.map((tool) => (
                      <tr key={tool.id} className="hover:bg-[var(--bd-subtle)]">
                        <Td>
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]">
                              <Wrench className="h-3 w-3" />
                            </span>
                            <div className="min-w-0">
                              <code className="block truncate font-mono text-[11.5px] text-[var(--tx-primary)]">
                                {tool.name}
                              </code>
                              <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                {tool.displayName}
                                {tool.description ? ` · ${tool.description}` : ""}
                              </p>
                            </div>
                          </div>
                        </Td>
                        <Td>
                          <Badge tone="neutral">{tool.category}</Badge>
                        </Td>
                        <Td>
                          <code className="rounded bg-[var(--bd-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--tx-secondary)]">
                            {tool.scope}
                          </code>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatNumber(tool.calls)}
                        </Td>
                        <Td align="right">
                          {tool.calls === 0 ? (
                            <span className="text-[var(--tx-disabled)]">-</span>
                          ) : (
                            <span
                              className="font-medium tabular-nums"
                              style={{
                                color:
                                  tool.success >= 99
                                    ? "var(--st-success)"
                                    : tool.success >= 95
                                      ? "var(--st-warning)"
                                      : "var(--st-danger)",
                              }}
                            >
                              {formatPercent(tool.success)}
                            </span>
                          )}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {tool.calls === 0 ? "-" : formatDurationMs(tool.avgMs)}
                        </Td>
                        <Td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={tool.enabled ? "success" : "neutral"} dot>
                              {tool.enabled ? "Enabled" : "Disabled"}
                            </Badge>
                            <Badge tone={tool.requireApproval ? "warning" : "neutral"}>
                              {tool.requireApproval ? "Approval required" : "No approval"}
                            </Badge>
                          </div>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </Section>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Permission model"
                description="How scopes are granted to agents and humans"
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
              />
              <div className="space-y-2 p-4">
                {[
                  {
                    title: "Agent grants",
                    body: "An agent receives a fixed set of scopes when published. Adding a scope requires a new configuration version.",
                    icon: Bot,
                  },
                  {
                    title: "Human overrides",
                    body: "Support agents can act outside agent scopes when assigned a case, and every action is audited.",
                    icon: UserCheck,
                  },
                  {
                    title: "Approval gates",
                    body: "Tools marked as requiring approval pause for a human decision before execution.",
                    icon: ShieldCheck,
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                      <item.icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                        {item.body}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Tool summary"
                description="Live counts from the tool registry"
                action={
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={toolsRes.refetch}
                    disabled={toolsRes.loading}
                  >
                    Refresh
                  </Button>
                }
              />
              {toolsSummary ? (
                <div className="space-y-3 p-4">
                  {[
                    { label: "Registered tools", value: formatNumber(toolsSummary.total) },
                    { label: "Enabled tools", value: formatNumber(toolsSummary.enabled) },
                    {
                      label: "Tools requiring approval",
                      value: formatNumber(toolsSummary.requireApproval),
                    },
                    { label: "Tool calls (30d)", value: formatNumber(toolsSummary.calls) },
                    { label: "Categories", value: formatNumber(toolsRes.data?.categories.length ?? 0) },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-3 py-2.5"
                    >
                      <p className="text-[11px] text-[var(--tx-tertiary)]">{item.label}</p>
                      <p className="mt-0.5 text-[16px] font-semibold tabular-nums text-[var(--tx-primary)]">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 text-[11.5px] text-[var(--tx-tertiary)]">
                  No tool summary available.
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ------------------------------ EXECUTIONS --------------------------- */}
      {tab === "runs" && (
        <div className="px-4 pt-4 sm:px-6">
          {runsData && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{formatNumber(runsData.stats.total)} total runs</Badge>
              <Badge tone="success" dot>
                {formatNumber(runsData.stats.success)} succeeded
              </Badge>
              <Badge tone="danger" dot>
                {formatNumber(runsData.stats.failed)} failed
              </Badge>
              <Badge tone="warning" dot>
                {formatNumber(runsData.stats.running)} running
              </Badge>
              <Badge tone="info">
                Success rate {formatPercent(runsData.stats.successRate)}
              </Badge>
            </div>
          )}
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
              <SearchInput
                placeholder="Search executions…"
                value={runsQueryInput}
                onChange={(event) => setRunsQueryInput(event.target.value)}
                className="w-full max-w-xs"
              />
              <Select
                value={runsWorkflow}
                onChange={(event) => {
                  setRunsWorkflow(event.target.value);
                  setRunsPage(1);
                }}
                className="h-9 w-auto min-w-[150px] text-[12px]"
              >
                <option value="all">All workflows</option>
                {workflows.map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.name}
                  </option>
                ))}
              </Select>
              <Select
                value={runsStatus}
                onChange={(event) => {
                  setRunsStatus(event.target.value);
                  setRunsPage(1);
                }}
                className="h-9 w-auto min-w-[130px] text-[12px]"
              >
                <option value="all">All results</option>
                <option value="success">Success</option>
                <option value="failed">Failed</option>
                <option value="running">Running</option>
              </Select>
              <Button
                variant="ghost"
                size="xs"
                className="ml-auto"
                disabled={runsRes.loading}
                onClick={() => setRunsNonce((value) => value + 1)}
              >
                Refresh
              </Button>
            </div>

            {runsRes.loading && !runsData ? (
              <LoadingState label="Loading executions..." rows={4} />
            ) : runsRes.error ? (
              <ErrorState message={runsRes.error} onRetry={runsRes.refetch} />
            ) : runs.length === 0 ? (
              <EmptyState
                icon={<Play className="h-5 w-5" />}
                title="No executions found"
                description="Run a workflow test from the Builder or adjust the execution filters."
              />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Run ID</Th>
                      <Th>Workflow</Th>
                      <Th>Conversation</Th>
                      <Th>Started</Th>
                      <Th align="right">Steps</Th>
                      <Th align="right">Duration</Th>
                      <Th>Result</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr
                        key={run.id}
                        onClick={() => setSelectedRunId(run.id)}
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-[var(--bd-subtle)]",
                          selectedRunId === run.id && "bg-[var(--ac-soft)]",
                        )}
                      >
                        <Td>
                          <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                            {run.id}
                          </code>
                        </Td>
                        <Td className="font-medium text-[var(--tx-primary)]">
                          {run.workflow}
                          <span className="ml-1 text-[10.5px] text-[var(--tx-tertiary)]">
                            v{run.workflowVersion}
                          </span>
                        </Td>
                        <Td>
                          <code className="font-mono text-[11px] text-[var(--tx-tertiary)]">
                            {run.convo || "-"}
                          </code>
                        </Td>
                        <Td>
                          <span className="text-[11.5px] text-[var(--tx-secondary)]">
                            {formatDateTime(run.startedAt)}
                          </span>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatNumber(run.steps)}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {formatDurationMs(run.durationMs)}
                        </Td>
                        <Td>
                          <Badge tone={runStatusTone(run.status)} dot>
                            {titleCase(run.status)}
                          </Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {runsData && runsData.total > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bd-subtle)] px-3 py-2.5">
                    <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                      Page {runsData.page} of{" "}
                      {Math.max(1, Math.ceil(runsData.total / Math.max(1, runsData.limit)))} ·{" "}
                      {formatNumber(runsData.total)} runs
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="xs"
                        icon={<ChevronLeft className="h-3 w-3" />}
                        disabled={runsPage <= 1 || runsRes.loading}
                        onClick={() => setRunsPage((page) => Math.max(1, page - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        iconRight={<ChevronRight className="h-3 w-3" />}
                        disabled={
                          runsPage >=
                            Math.max(
                              1,
                              Math.ceil(runsData.total / Math.max(1, runsData.limit)),
                            ) || runsRes.loading
                        }
                        onClick={() => setRunsPage((page) => page + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>

          <div className="mt-4">
            <Card padded={false}>
              <CardHeader
                title="Execution detail"
                description={
                  selectedRunId
                    ? selectedRunId
                    : "Select an execution in the table to inspect its recorded steps"
                }
                action={
                  runDetail ? (
                    <Badge tone={runStatusTone(runDetail.status)} dot>
                      {titleCase(runDetail.rawStatus ?? runDetail.status)}
                    </Badge>
                  ) : undefined
                }
              />
              {!selectedRunId ? (
                <EmptyState
                  compact
                  icon={<Play className="h-5 w-5" />}
                  title="No execution selected"
                  description="Choose a run above to load its step-by-step details from the backend."
                />
              ) : runDetailRes.error ? (
                <ErrorState
                  message={runDetailRes.error}
                  onRetry={runDetailRes.refetch}
                />
              ) : runDetailRes.loading && !runDetail ? (
                <LoadingState label="Loading execution..." rows={3} />
              ) : runDetail ? (
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="neutral">Workflow {runDetail.workflow}</Badge>
                    <Badge tone="neutral">v{runDetail.workflowVersion}</Badge>
                    <Badge tone="neutral">Trigger {runDetail.trigger}</Badge>
                    {runMode(runDetail) && (
                      <Badge tone="info">mode: {runMode(runDetail)}</Badge>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {[
                      { label: "Started", value: formatDateTime(runDetail.startedAt) },
                      {
                        label: "Finished",
                        value: runDetail.finishedAt
                          ? formatDateTime(runDetail.finishedAt)
                          : "-",
                      },
                      {
                        label: "Duration",
                        value: formatDurationMs(runDetail.durationMs),
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-3 py-2"
                      >
                        <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                          {item.label}
                        </p>
                        <p className="mt-0.5 text-[12px] font-medium text-[var(--tx-primary)]">
                          {item.value}
                        </p>
                      </div>
                    ))}
                  </div>
                  {runDetail.error && <InlineError message={runDetail.error} />}
                  {runMessage(runDetail) && (
                    <p className="text-[11.5px] leading-4 text-[var(--tx-secondary)]">
                      {runMessage(runDetail)}
                    </p>
                  )}
                  <div className="overflow-hidden rounded-lg border border-[var(--bd-default)]">
                    <RunSteps steps={runDetail.stepDetails ?? []} />
                  </div>
                </div>
              ) : null}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}



