import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Users,
  KeyRound,
  ScrollText,
  Lock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Plus,
  Fingerprint,
  Globe,
  Ban,
  UserCheck,
  Copy,
  RefreshCw,
  X,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  SearchInput,
  Select,
  Table,
  Td,
  Textarea,
  Th,
  ToggleRow,
  type Tone,
} from "../components/Shared";
import { PageHeader, Section, StatCard, FilterBar } from "../components/layout/Primitives";
import {
  LoadingState,
  ErrorState,
  InlineError,
  InlineNotice,
} from "../components/DataState";
import {
  supportApi,
  downloadCsv,
  type ApprovalRequestView,
  type SecurityOverviewResponse,
  type ServiceAccountView,
} from "../api/controlPlane";
import { useSupportResource, useSupportAction } from "../api/hooks";
import {
  formatDate,
  formatDateTime,
  formatDurationMs,
  formatMinor,
  formatRelative,
} from "../utils/format";

type TabId = "roles" | "approvals" | "auth" | "events";
type SeverityOrAll = "all" | "info" | "warning" | "danger";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "roles", label: "Roles & access" },
  { id: "approvals", label: "Approvals" },
  { id: "auth", label: "Authentication" },
  { id: "events", label: "Security events" },
];

const RANGES = [
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "all", label: "All time" },
];

const permLabel: Record<string, string> = {
  full: "Full",
  limited: "Limited",
  none: "None",
};

const permTone: Record<string, Tone> = {
  full: "success",
  limited: "warning",
  none: "neutral",
};

const eventTone: Record<string, Tone> = {
  info: "info",
  warning: "warning",
  danger: "danger",
};

const VALID_TONES: Tone[] = [
  "neutral",
  "success",
  "warning",
  "danger",
  "info",
  "purple",
  "accent",
];

function asTone(value: string): Tone {
  return (VALID_TONES as string[]).includes(value) ? (value as Tone) : "neutral";
}

const SSO_OPTIONS = [
  { value: "none", label: "None (password only)" },
  { value: "saml", label: "SAML" },
  { value: "oidc", label: "OIDC" },
  { value: "google", label: "Google Workspace" },
  { value: "microsoft", label: "Microsoft Entra ID" },
];

const CAPABILITY_ROWS = [
  { id: "config", label: "Edit agent configuration", col: "Agent config" },
  { id: "knowledge", label: "Upload and delete knowledge", col: "Knowledge write" },
  { id: "tool", label: "Grant tool permissions", col: "Tool grants" },
  { id: "refund", label: "Issue refunds", col: "Issue refund" },
  { id: "export", label: "Export customer data", col: "Data export" },
] as const;

const APPROVAL_POLICY_ROWS = [
  {
    key: "requireRefundApproval",
    label: "Require approval for refunds",
    description: "The agent may draft but not execute refunds without an authorised human.",
  },
  {
    key: "twoPersonOver2500",
    label: "Two-person approval for refunds over $2,500",
    description: "A second authorised reviewer must confirm before execution.",
  },
  {
    key: "alwaysApproveDomainClaims",
    label: "Always approve domain claims",
    description: "Domain ownership affects every user in a workspace.",
  },
  {
    key: "allowSelfApproval",
    label: "Allow self-approval by requester",
    description: "Permit the person who requested an action to also approve it.",
  },
] as const;

interface InviteFormState {
  email: string;
  fullName: string;
  staffRole: string;
}

interface ApprovalFormState {
  action: string;
  summary: string;
  amount: string;
  conversationId: string;
  workflowRunId: string;
  expiresInMinutes: string;
}

export function SecurityScreen() {
  const [tab, setTab] = useState<TabId>("roles");
  const [range, setRange] = useState("30d");
  const [severityFilter, setSeverityFilter] = useState<SeverityOrAll>("all");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState<InviteFormState>({
    email: "",
    fullName: "",
    staffRole: "SUPPORT",
  });

  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalForm, setApprovalForm] = useState<ApprovalFormState>({
    action: "",
    summary: "",
    amount: "",
    conversationId: "",
    workflowRunId: "",
    expiresInMinutes: "",
  });
  const [approvalFormError, setApprovalFormError] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const security = useSupportResource(
    () =>
      supportApi.security({
        range,
        severity: severityFilter === "all" ? undefined : severityFilter,
        q: query.trim() || undefined,
      }),
    [range, severityFilter, query],
  );

  const exportAction = useSupportAction((exportRange: string) =>
    supportApi.exportSecurity(exportRange),
  );
  const inviteAction = useSupportAction(
    (input: { email: string; staffRole: string; fullName?: string }) =>
      supportApi.inviteStaff(input),
  );
  const createApprovalAction = useSupportAction(
    (input: {
      action: string;
      summary: string;
      amountMinor?: number;
      conversationId?: string;
      workflowRunId?: string;
      expiresInMinutes?: number;
    }) => supportApi.createApproval(input),
  );
  const decideApprovalAction = useSupportAction(
    (id: string, decision: "approved" | "denied", note?: string) =>
      supportApi.decideApproval(id, decision, note),
  );
  const policyAction = useSupportAction((patch: Record<string, boolean>) =>
    supportApi.updateApprovalPolicy(patch),
  );

  const data = security.data;
  const roles = data?.roles ?? [];
  const role = roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null;
  const pendingApprovals =
    data?.approvals.filter((approval) => approval.status === "pending") ?? [];
  const decidedApprovals =
    data?.approvals.filter((approval) => approval.status !== "pending") ?? [];

  const openInvite = () => {
    inviteAction.clearError();
    setInviteForm({
      email: "",
      fullName: "",
      staffRole: roles[0]?.role ?? "SUPPORT",
    });
    setInviteOpen(true);
  };

  const submitInvite = async () => {
    setNotice(null);
    const fullName = inviteForm.fullName.trim();
    const result = await inviteAction.run({
      email: inviteForm.email.trim(),
      staffRole: inviteForm.staffRole,
      ...(fullName ? { fullName } : {}),
    });
    if (result) {
      setInviteOpen(false);
      setNotice(
        `Staff access granted to ${result.user.email} (${result.user.staffRole}).`,
      );
      security.refetch();
    }
  };

  const openApproval = () => {
    createApprovalAction.clearError();
    setApprovalFormError(null);
    setApprovalForm({
      action: "",
      summary: "",
      amount: "",
      conversationId: "",
      workflowRunId: "",
      expiresInMinutes: "",
    });
    setApprovalOpen(true);
  };

  const submitApproval = async () => {
    setApprovalFormError(null);
    setNotice(null);
    const action = approvalForm.action.trim();
    const summary = approvalForm.summary.trim();
    if (action.length < 2) {
      setApprovalFormError("Action must be at least 2 characters.");
      return;
    }
    if (summary.length < 5) {
      setApprovalFormError("Summary must be at least 5 characters.");
      return;
    }
    const input: {
      action: string;
      summary: string;
      amountMinor?: number;
      conversationId?: string;
      workflowRunId?: string;
      expiresInMinutes?: number;
    } = { action, summary };
    if (approvalForm.amount.trim() !== "") {
      const amount = Number(approvalForm.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        setApprovalFormError("Amount must be a non-negative number.");
        return;
      }
      input.amountMinor = Math.round(amount * 100);
    }
    if (approvalForm.conversationId.trim()) {
      input.conversationId = approvalForm.conversationId.trim();
    }
    if (approvalForm.workflowRunId.trim()) {
      input.workflowRunId = approvalForm.workflowRunId.trim();
    }
    if (approvalForm.expiresInMinutes.trim() !== "") {
      const minutes = Number(approvalForm.expiresInMinutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10_080) {
        setApprovalFormError("Expiry must be between 1 and 10080 minutes.");
        return;
      }
      input.expiresInMinutes = Math.round(minutes);
    }
    const result = await createApprovalAction.run(input);
    if (result) {
      setApprovalOpen(false);
      setNotice("Approval request created.");
      security.refetch();
    }
  };

  const decide = async (id: string, decision: "approved" | "denied") => {
    setNotice(null);
    const note = (decisionNotes[id] ?? "").trim();
    const result = await decideApprovalAction.run(
      id,
      decision,
      note || undefined,
    );
    if (result) {
      setDecisionNotes((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setNotice(`Approval ${decision}.`);
      security.refetch();
    }
  };

  const togglePolicy = async (key: string, value: boolean) => {
    setNotice(null);
    const result = await policyAction.run({ [key]: value });
    if (result) {
      security.setData((prev) =>
        prev ? { ...prev, approvalPolicy: result.approvalPolicy } : prev,
      );
      setNotice("Approval policy updated.");
      security.refetch();
    }
  };

  const exportAudit = async () => {
    setNotice(null);
    const result = await exportAction.run(range);
    if (result) {
      downloadCsv(result);
      setNotice("Audit export downloaded.");
    }
  };

  const exportError = exportAction.error;
  const approvalsError =
    decideApprovalAction.error ?? createApprovalAction.error ?? policyAction.error;

  return (
    <div className="pb-12">
      <PageHeader
        title="Security & Permissions"
        description="Who can act, what they can reach, and every sensitive action that has been taken."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<ScrollText className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              onClick={exportAudit}
            >
              {exportAction.pending ? "Exporting…" : "Export audit"}
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Plus className="h-3.5 w-3.5" />}
              disabled={!data}
              onClick={openInvite}
            >
              Invite member
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setNotice(null);
                  setTab(t.id);
                }}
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
          <Select
            value={range}
            onChange={(e) => setRange(e.target.value)}
            className="h-8 w-40"
            aria-label="Security time range"
          >
            {RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
          {data && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {data.eventsCounts.danger > 0 ? (
                <Badge tone="danger" dot>
                  {data.eventsCounts.danger} dangerous event
                  {data.eventsCounts.danger === 1 ? "" : "s"}
                </Badge>
              ) : (
                <Badge tone="success" dot>
                  No dangerous events
                </Badge>
              )}
              {data.stats.pendingApprovals > 0 ? (
                <Badge tone="warning">
                  {data.stats.pendingApprovals} approval
                  {data.stats.pendingApprovals === 1 ? "" : "s"} pending
                </Badge>
              ) : (
                <Badge tone="neutral">No pending approvals</Badge>
              )}
            </div>
          )}
        </FilterBar>
      </PageHeader>

      {security.loading && !data && (
        <LoadingState label="Loading security data..." />
      )}
      {security.error && !data && (
        <ErrorState message={security.error} onRetry={security.refetch} />
      )}
      {security.error && data && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={security.error} onRetry={security.refetch} />
        </div>
      )}

      {data && (
        <>
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Workspace members"
                value={data.stats.workspaceMembers}
                tone="accent"
                icon={<Users className="h-3.5 w-3.5" />}
                footnote={`${data.stats.onlineMembers} active in the last 15 min`}
              />
              <StatCard
                label="Defined roles"
                value={data.stats.definedRoles}
                tone="info"
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
                footnote={`${data.serviceAccounts.filter((a) => a.status === "active").length} active service accounts`}
              />
              <StatCard
                label="Pending approvals"
                value={data.stats.pendingApprovals}
                tone="warning"
                icon={<UserCheck className="h-3.5 w-3.5" />}
                footnote={
                  data.stats.oldestPendingMinutes == null
                    ? "Nothing waiting"
                    : `Oldest waiting ${formatDurationMs(data.stats.oldestPendingMinutes * 60_000)}`
                }
              />
              <StatCard
                label="Security events (7d)"
                value={data.stats.securityEvents7d}
                tone="info"
                icon={<KeyRound className="h-3.5 w-3.5" />}
                footnote={`${data.eventsCounts.danger} danger · ${data.eventsCounts.warning} warning in range`}
              />
            </div>
          </div>

          {(notice || exportError) && (
            <div className="space-y-2 px-4 pt-3 sm:px-6">
              {exportError && <InlineError message={exportError} />}
              <InlineNotice message={notice} />
            </div>
          )}
          {security.loading && (
            <div className="flex items-center gap-2 px-4 pt-3 text-[11.5px] text-[var(--tx-tertiary)] sm:px-6">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Refreshing security data…
            </div>
          )}

          {/* -------------------------------- ROLES ------------------------------ */}
          {tab === "roles" && (
            <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-[340px_1fr]">
              <Card padded={false} className="min-w-0">
                <CardHeader
                  title="Roles"
                  description="Select a role to review its permissions"
                  action={
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Plus className="h-3 w-3" />}
                      onClick={openInvite}
                    >
                      Invite
                    </Button>
                  }
                />
                {roles.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<ShieldCheck className="h-5 w-5" />}
                    title="No staff roles available"
                    description="The backend did not return any staff roles."
                  />
                ) : (
                  <ul className="divide-y divide-[var(--bd-subtle)]">
                    {roles.map((r) => (
                      <li key={r.id}>
                        <button
                          onClick={() => setSelectedRoleId(r.id)}
                          className={cn(
                            "relative w-full px-4 py-3 text-left transition-colors",
                            role?.id === r.id
                              ? "bg-[var(--ac-soft)]"
                              : "hover:bg-[var(--bd-subtle)]",
                          )}
                        >
                          {role?.id === r.id && (
                            <span className="absolute left-0 top-0 h-full w-[2.5px] bg-[var(--ac-primary)]" />
                          )}
                          <div className="flex items-center gap-2">
                            <Badge tone={asTone(r.tone)} dot>
                              {r.members} member{r.members === 1 ? "" : "s"}
                            </Badge>
                            <span className="ml-auto text-[10.5px] text-[var(--tx-disabled)]">
                              {r.id.replace(/^role_/, "")}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[12.5px] font-semibold text-[var(--tx-primary)]">
                            {r.name}
                          </p>
                          <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-tertiary)]">
                            {r.description}
                          </p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="border-t border-[var(--bd-subtle)] p-3">
                  <p className="text-[11px] leading-4 text-[var(--tx-tertiary)]">
                    Staff roles are defined by the backend permission set. Use Invite to
                    grant a role to an existing Yekis account.
                  </p>
                </div>
              </Card>

              <div className="min-w-0 space-y-4">
                {!role ? (
                  <Card padded={false}>
                    <EmptyState
                      icon={<ShieldCheck className="h-5 w-5" />}
                      title="Select a role"
                      description="Choose a role from the list to see its capabilities and members."
                    />
                  </Card>
                ) : (
                  <>
                    <Card padded={false}>
                      <CardHeader
                        title={`${role.name} permissions`}
                        description={`${role.members} member${role.members === 1 ? "" : "s"} · ${role.permissionCount} permission${role.permissionCount === 1 ? "" : "s"}`}
                      />
                      <Table>
                        <thead>
                          <tr>
                            <Th>Capability</Th>
                            {CAPABILITY_ROWS.map((capt) => (
                              <Th key={capt.id} align="center">
                                {capt.col}
                              </Th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {CAPABILITY_ROWS.map((row) => (
                            <tr key={row.id} className="hover:bg-[var(--bd-subtle)]">
                              <Td className="font-medium text-[var(--tx-primary)]">
                                {row.label}
                              </Td>
                              {CAPABILITY_ROWS.map((capt) => {
                                const value =
                                  data.permissionMatrix[role.id]?.[capt.id] ??
                                  role.capabilities[capt.id] ??
                                  "none";
                                return (
                                  <Td key={capt.id} align="center">
                                    <Badge tone={permTone[value] ?? "neutral"}>
                                      {permLabel[value] ?? value}
                                    </Badge>
                                  </Td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </Card>

                    <Card padded={false}>
                      <CardHeader
                        title="Members in this role"
                        description="Who currently holds the role"
                      />
                      {role.membersList.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<Users className="h-5 w-5" />}
                          title="No members hold this role yet"
                          description="Grant this role to an existing account using Invite member."
                        />
                      ) : (
                        <ul className="divide-y divide-[var(--bd-subtle)]">
                          {role.membersList.map((m) => (
                            <li
                              key={m.id}
                              className="flex items-center gap-3 px-4 py-2.5"
                            >
                              <Avatar name={m.name} size={30} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[12.5px] font-medium text-[var(--tx-primary)]">
                                  {m.name}
                                </p>
                                <p className="truncate text-[11px] text-[var(--tx-tertiary)]">
                                  {m.email}
                                </p>
                              </div>
                              {m.isSuspended ? (
                                <Badge tone="danger" dot>
                                  Suspended
                                </Badge>
                              ) : (
                                <Badge tone="success" dot>
                                  Active
                                </Badge>
                              )}
                              <span
                                className="w-24 shrink-0 text-right text-[11px] text-[var(--tx-disabled)]"
                                title={`Created ${formatDate(m.createdAt)}`}
                              >
                                {m.lastActiveAt
                                  ? formatRelative(m.lastActiveAt)
                                  : "Never active"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  </>
                )}
              </div>
            </div>
          )}

          {/* ------------------------------ APPROVALS ---------------------------- */}
          {tab === "approvals" && (
            <div className="px-4 pt-4 sm:px-6">
              {approvalsError && (
                <div className="mb-3">
                  <InlineError message={approvalsError} />
                </div>
              )}
              <Section
                title="Pending approvals"
                description="Sensitive actions waiting for an authorised human"
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Plus className="h-3.5 w-3.5" />}
                    onClick={openApproval}
                  >
                    New approval request
                  </Button>
                }
              >
                {pendingApprovals.length === 0 ? (
                  <Card padded={false}>
                    <EmptyState
                      icon={<UserCheck className="h-5 w-5" />}
                      title="No pending approvals"
                      description="Sensitive actions waiting for a human decision will appear here."
                    />
                  </Card>
                ) : (
                  <div className="space-y-3">
                    {pendingApprovals.map((a) => (
                      <ApprovalCard
                        key={a.id}
                        approval={a}
                        note={decisionNotes[a.id] ?? ""}
                        onNoteChange={(value) =>
                          setDecisionNotes((prev) => ({ ...prev, [a.id]: value }))
                        }
                        pending={decideApprovalAction.pending}
                        onDecide={(decision) => decide(a.id, decision)}
                      />
                    ))}
                  </div>
                )}
              </Section>

              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader
                    title="Approval policy"
                    description="Global rules for sensitive actions"
                  />
                  <div className="divide-y divide-[var(--bd-subtle)] px-4">
                    {APPROVAL_POLICY_ROWS.map((row) => (
                      <ToggleRow
                        key={row.key}
                        label={row.label}
                        description={row.description}
                        checked={data.approvalPolicy[row.key] === true}
                        disabled={policyAction.pending}
                        onChange={(value) => togglePolicy(row.key, value)}
                        badge={
                          row.key === "twoPersonOver2500" ? (
                            <Badge tone="accent">Recommended</Badge>
                          ) : undefined
                        }
                      />
                    ))}
                  </div>
                </Card>

                <Card padded={false}>
                  <CardHeader
                    title="Approval history"
                    description={`${data.approvalsCounts.approved} approved · ${data.approvalsCounts.denied} denied`}
                  />
                  {decidedApprovals.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<Clock className="h-5 w-5" />}
                      title="No approval decisions yet"
                      description="Approved and denied requests will appear here."
                    />
                  ) : (
                    <ul className="divide-y divide-[var(--bd-subtle)]">
                      {decidedApprovals.map((h) => {
                        const approved = h.status === "approved";
                        return (
                          <li
                            key={h.id}
                            className="flex items-center gap-3 px-4 py-2.5"
                          >
                            {approved ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--st-danger)]" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12px] text-[var(--tx-primary)]">
                                {h.action}
                                {h.amountMinor != null
                                  ? ` $${formatMinor(h.amountMinor)}`
                                  : ""}
                              </p>
                              <p className="truncate text-[10.5px] text-[var(--tx-tertiary)]">
                                {h.status} by {h.decidedBy ?? "—"}
                                {h.decisionNote ? ` · ${h.decisionNote}` : ""}
                              </p>
                            </div>
                            <span
                              className="shrink-0 text-[10.5px] text-[var(--tx-disabled)]"
                              title={
                                h.decidedAt ? formatDateTime(h.decidedAt) : undefined
                              }
                            >
                              {h.decidedAt ? formatRelative(h.decidedAt) : h.time}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          )}

          {/* ---------------------------- AUTHENTICATION -------------------------- */}
          {tab === "auth" && (
            <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 lg:grid-cols-2">
              <AuthSettingsCard
                auth={data.auth}
                onSaved={(auth) =>
                  security.setData((prev) => (prev ? { ...prev, auth } : prev))
                }
                onNotice={setNotice}
              />

              <div className="space-y-4">
                <ServiceAccountsPanel
                  accounts={data.serviceAccounts}
                  scopes={data.serviceAccountScopes}
                  refetch={security.refetch}
                  onNotice={setNotice}
                />
                <SecurityPostureCard
                  auth={data.auth}
                  stats={data.stats}
                  serviceAccounts={data.serviceAccounts}
                  eventsTotal={data.eventsTotal}
                  eventsCounts={data.eventsCounts}
                />
              </div>
            </div>
          )}

          {/* ---------------------------- SECURITY EVENTS ------------------------- */}
          {tab === "events" && (
            <div className="px-4 pt-4 sm:px-6">
              <Card padded={false}>
                <CardHeader
                  title="Security events"
                  description={`${data.eventsTotal} event${data.eventsTotal === 1 ? "" : "s"} in the selected range · ${data.eventsCounts.danger} danger · ${data.eventsCounts.warning} warning`}
                  action={
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<ScrollText className="h-3 w-3" />}
                      loading={exportAction.pending}
                      onClick={exportAudit}
                    >
                      {exportAction.pending ? "Exporting…" : "Export"}
                    </Button>
                  }
                />
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
                  <SearchInput
                    placeholder="Search events, actors, IPs…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="w-full max-w-xs"
                  />
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
                    {(
                      [
                        { id: "all", label: "All" },
                        { id: "info", label: "Info" },
                        { id: "warning", label: "Warning" },
                        { id: "danger", label: "Danger" },
                      ] as Array<{ id: SeverityOrAll; label: string }>
                    ).map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setSeverityFilter(f.id)}
                        className={cn(
                          "h-6 rounded-[5px] px-2 text-[11.5px] font-medium transition-colors",
                          severityFilter === f.id
                            ? "bg-[var(--bg-raised)] text-[var(--tx-primary)]"
                            : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <span className="ml-auto text-[11px] text-[var(--tx-tertiary)]">
                    Showing {data.events.length} of {data.eventsTotal}
                  </span>
                </div>

                {data.events.length === 0 ? (
                  <EmptyState
                    icon={<ShieldCheck className="h-5 w-5" />}
                    title="No security events"
                    description="Nothing matches the selected range, severity, or search term."
                  />
                ) : (
                  <ul className="divide-y divide-[var(--bd-subtle)]">
                    {data.events.map((e) => (
                      <li
                        key={e.id}
                        className="flex flex-wrap items-start gap-3 px-4 py-3"
                        title={formatDateTime(e.createdAt)}
                      >
                        <span
                          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                          style={{
                            background:
                              e.severity === "danger"
                                ? "var(--st-danger-soft)"
                                : e.severity === "warning"
                                  ? "var(--st-warning-soft)"
                                  : "var(--st-info-soft)",
                            color:
                              e.severity === "danger"
                                ? "var(--st-danger)"
                                : e.severity === "warning"
                                  ? "var(--st-warning)"
                                  : "var(--st-info)",
                          }}
                        >
                          {e.severity === "danger" ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : e.severity === "warning" ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-medium text-[var(--tx-primary)]">
                            {e.type}
                          </p>
                          <p className="mt-0.5 font-mono text-[11.5px] text-[var(--tx-tertiary)]">
                            {e.detail}
                          </p>
                          {e.actor && (
                            <p className="mt-0.5 text-[11px] text-[var(--tx-tertiary)]">
                              Actor: {e.actor}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-4">
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--tx-disabled)]">
                            <Globe className="h-3 w-3" />
                            {e.ip}
                          </span>
                          <span className="w-20 text-right text-[11px] text-[var(--tx-disabled)]">
                            {formatRelative(e.createdAt)}
                          </span>
                          <Badge
                            tone={eventTone[e.severity]}
                            className="w-14"
                          >
                            {e.severity}
                          </Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}
        </>
      )}

      {/* ------------------------------ INVITE MODAL ---------------------------- */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Invite member"
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                  Invite member
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Grant a staff role to an existing Yekis account.
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => setInviteOpen(false)}
              >
                Close
              </Button>
            </div>
            <div className="space-y-4 p-4">
              <Field
                label="Email"
                required
                hint="The recipient must already have a Yekis account. This does not create an account or send an email."
              >
                <Input
                  type="email"
                  value={inviteForm.email}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, email: e.target.value })
                  }
                  placeholder="member@example.com"
                />
              </Field>
              <Field label="Full name" hint="Optional display name hint.">
                <Input
                  value={inviteForm.fullName}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, fullName: e.target.value })
                  }
                  placeholder="Ana Duarte"
                />
              </Field>
              <Field label="Staff role" required>
                <Select
                  value={inviteForm.staffRole}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, staffRole: e.target.value })
                  }
                >
                  {roles.length === 0 ? (
                    <option value="SUPPORT">Support Agent</option>
                  ) : (
                    roles.map((r) => (
                      <option key={r.id} value={r.role}>
                        {r.name} ({r.role})
                      </option>
                    ))
                  )}
                </Select>
              </Field>
              <InlineError message={inviteAction.error} />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setInviteOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={inviteAction.pending}
                  onClick={submitInvite}
                >
                  Grant access
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------- CREATE APPROVAL MODAL --------------------- */}
      {approvalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create approval request"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                  New approval request
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Create a sensitive action that needs a human decision.
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => setApprovalOpen(false)}
              >
                Close
              </Button>
            </div>
            <div className="space-y-4 p-4">
              <Field label="Action" required hint="2-120 characters, e.g. issue_refund.">
                <Input
                  value={approvalForm.action}
                  onChange={(e) =>
                    setApprovalForm({ ...approvalForm, action: e.target.value })
                  }
                  placeholder="issue_refund"
                />
              </Field>
              <Field label="Summary" required hint="5-2000 characters.">
                <Textarea
                  value={approvalForm.summary}
                  onChange={(e) =>
                    setApprovalForm({ ...approvalForm, summary: e.target.value })
                  }
                  placeholder="Refund invoice INV-2024-0571 for Brightlane Co"
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Amount" hint="Optional, in major units (e.g. 180.00).">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={approvalForm.amount}
                    onChange={(e) =>
                      setApprovalForm({ ...approvalForm, amount: e.target.value })
                    }
                    placeholder="180.00"
                  />
                </Field>
                <Field label="Expires in (minutes)" hint="1-10080. Defaults to 60.">
                  <Input
                    type="number"
                    min={1}
                    max={10080}
                    value={approvalForm.expiresInMinutes}
                    onChange={(e) =>
                      setApprovalForm({
                        ...approvalForm,
                        expiresInMinutes: e.target.value,
                      })
                    }
                    placeholder="60"
                  />
                </Field>
                <Field label="Conversation ID" hint="Optional existing support conversation.">
                  <Input
                    value={approvalForm.conversationId}
                    onChange={(e) =>
                      setApprovalForm({
                        ...approvalForm,
                        conversationId: e.target.value,
                      })
                    }
                  />
                </Field>
                <Field label="Workflow run ID" hint="Optional existing workflow run.">
                  <Input
                    value={approvalForm.workflowRunId}
                    onChange={(e) =>
                      setApprovalForm({
                        ...approvalForm,
                        workflowRunId: e.target.value,
                      })
                    }
                  />
                </Field>
              </div>
              <InlineError
                message={
                  approvalFormError ?? createApprovalAction.error
                }
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setApprovalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={createApprovalAction.pending}
                  onClick={submitApproval}
                >
                  Create request
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// === Approval card ===

function ApprovalCard({
  approval,
  note,
  onNoteChange,
  pending,
  onDecide,
}: {
  approval: ApprovalRequestView;
  note: string;
  onNoteChange: (value: string) => void;
  pending: boolean;
  onDecide: (decision: "approved" | "denied") => void;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
          style={{
            background: approval.expired
              ? "var(--st-warning-soft)"
              : "var(--st-info-soft)",
            color: approval.expired ? "var(--st-warning)" : "var(--st-info)",
          }}
        >
          <KeyRound className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-[12.5px] font-semibold text-[var(--tx-primary)]">
              {approval.action}
            </code>
            {approval.amountMinor != null && (
              <span className="text-[13px] font-semibold tabular-nums text-[var(--tx-primary)]">
                ${formatMinor(approval.amountMinor)}
              </span>
            )}
            <Badge tone={approval.expired ? "warning" : "info"} dot>
              {approval.expired ? "Expired" : "Pending"}
            </Badge>
          </div>
          <p className="mt-1 text-[12px] text-[var(--tx-secondary)]">
            {approval.summary}
          </p>
          {(approval.conversationSubject || approval.conversationId) && (
            <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
              Conversation: {approval.conversationSubject ?? approval.conversationId}
            </p>
          )}
          {approval.workflowRunId && (
            <p className="mt-0.5 font-mono text-[11px] text-[var(--tx-tertiary)]">
              Workflow run: {approval.workflowRunId}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--tx-tertiary)]">
            <span>Requested by {approval.requestedBy}</span>
            <span className="inline-flex items-center gap-1" title={formatDateTime(approval.createdAt)}>
              <Clock className="h-3 w-3" />
              {approval.time}
            </span>
            {approval.expiresAt && (
              <span title={formatDateTime(approval.expiresAt)}>
                {approval.expired ? "Expired" : "Expires"}{" "}
                {formatRelative(approval.expiresAt)}
              </span>
            )}
            <span className="font-mono text-[10.5px] text-[var(--tx-disabled)]">
              {approval.id}
            </span>
          </div>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:items-end">
          <div className="flex w-full items-center gap-2 sm:w-64">
            <Input
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="Decision note (optional)"
              maxLength={500}
              className="h-8 text-[12px]"
              aria-label={`Decision note for ${approval.action}`}
            />
          </div>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              icon={<Ban className="h-3.5 w-3.5" />}
              disabled={pending}
              onClick={() => onDecide("denied")}
            >
              Deny
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              disabled={pending}
              onClick={() => onDecide("approved")}
            >
              Approve
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

// === Auth settings card ===

interface AuthFormState {
  primarySso: string;
  enforcedDomain: string;
  requireSso: boolean;
  enforceMfa: boolean;
  allowServiceAccounts: boolean;
  idleTimeoutMinutes: string;
  sessionLifetimeHours: string;
}

function authFormFrom(auth: Record<string, unknown>): AuthFormState {
  const numberText = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  return {
    primarySso: typeof auth.primarySso === "string" ? auth.primarySso : "none",
    enforcedDomain:
      typeof auth.enforcedDomain === "string" ? auth.enforcedDomain : "",
    requireSso: auth.requireSso === true,
    enforceMfa: auth.enforceMfa === true,
    allowServiceAccounts: auth.allowServiceAccounts === true,
    idleTimeoutMinutes: numberText(auth.idleTimeoutMinutes),
    sessionLifetimeHours: numberText(auth.sessionLifetimeHours),
  };
}

function AuthSettingsCard({
  auth,
  onSaved,
  onNotice,
}: {
  auth: Record<string, unknown>;
  onSaved: (auth: Record<string, unknown>) => void;
  onNotice: (message: string | null) => void;
}) {
  const [form, setForm] = useState<AuthFormState>(() => authFormFrom(auth));
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setForm(authFormFrom(auth));
  }, [auth]);

  const saveAction = useSupportAction((patch: Record<string, unknown>) =>
    supportApi.updateAuthSettings(patch),
  );

  const setField = <K extends keyof AuthFormState>(key: K, value: AuthFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const save = async () => {
    setFormError(null);
    setNotice(null);
    onNotice(null);
    const idleRaw = form.idleTimeoutMinutes.trim();
    const sessionRaw = form.sessionLifetimeHours.trim();
    const idle = Number(idleRaw);
    const session = Number(sessionRaw);
    if (idleRaw === "" || !Number.isFinite(idle)) {
      setFormError("Enter a numeric idle timeout in minutes.");
      return;
    }
    if (sessionRaw === "" || !Number.isFinite(session)) {
      setFormError("Enter a numeric session lifetime in hours.");
      return;
    }
    const result = await saveAction.run({
      primarySso: form.primarySso,
      enforcedDomain: form.enforcedDomain.trim(),
      requireSso: form.requireSso,
      enforceMfa: form.enforceMfa,
      allowServiceAccounts: form.allowServiceAccounts,
      idleTimeoutMinutes: idle,
      sessionLifetimeHours: session,
    });
    if (result) {
      onSaved(result.auth);
      setNotice("Authentication settings saved.");
      onNotice("Authentication settings saved.");
    }
  };

  return (
    <Card>
      <CardHeader
        title="Workspace authentication"
        description="How members of this workspace sign in"
        icon={<Fingerprint className="h-3.5 w-3.5" />}
        action={
          <Button
            variant="primary"
            size="xs"
            loading={saveAction.pending}
            onClick={save}
          >
            Save authentication
          </Button>
        }
      />
      <div className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Primary SSO provider">
            <Select
              value={form.primarySso}
              onChange={(e) => setField("primarySso", e.target.value)}
            >
              {SSO_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Enforced domain"
            hint="Optional. Members on this domain must use SSO."
          >
            <Input
              value={form.enforcedDomain}
              onChange={(e) => setField("enforcedDomain", e.target.value)}
              placeholder="example.com"
            />
          </Field>
        </div>
        <div className="divide-y divide-[var(--bd-subtle)]">
          <ToggleRow
            label="Require SSO for all members"
            description="Password login is disabled for enforced domains."
            checked={form.requireSso}
            onChange={(value) => setField("requireSso", value)}
          />
          <ToggleRow
            label="Enforce multi-factor authentication"
            description="Members without MFA are prompted on every sign-in."
            checked={form.enforceMfa}
            onChange={(value) => setField("enforceMfa", value)}
            badge={
              form.enforceMfa ? <Badge tone="success">Required</Badge> : undefined
            }
          />
          <ToggleRow
            label="Allow service accounts"
            description="API keys and machine identities bypass interactive sign-in."
            checked={form.allowServiceAccounts}
            onChange={(value) => setField("allowServiceAccounts", value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Idle timeout (minutes)" hint="5-1440 minutes.">
            <Input
              type="number"
              min={5}
              max={1440}
              value={form.idleTimeoutMinutes}
              onChange={(e) => setField("idleTimeoutMinutes", e.target.value)}
            />
          </Field>
          <Field label="Session lifetime (hours)" hint="1-168 hours.">
            <Input
              type="number"
              min={1}
              max={168}
              value={form.sessionLifetimeHours}
              onChange={(e) => setField("sessionLifetimeHours", e.target.value)}
            />
          </Field>
        </div>
        <InlineError message={formError ?? saveAction.error} />
        <InlineNotice message={notice} />
      </div>
    </Card>
  );
}

// === Service accounts ===

function ServiceAccountsPanel({
  accounts,
  scopes,
  refetch,
  onNotice,
}: {
  accounts: ServiceAccountView[];
  scopes: string[];
  refetch: () => void;
  onNotice: (message: string | null) => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", description: "" });
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<{
    name: string;
    token: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const createAction = useSupportAction(
    (input: {
      name: string;
      email?: string;
      description?: string;
      scopes?: string[];
    }) => supportApi.createServiceAccount(input),
  );
  const revokeAction = useSupportAction((id: string) =>
    supportApi.revokeServiceAccount(id),
  );

  const openCreate = () => {
    createAction.clearError();
    setFormError(null);
    setForm({ name: "", email: "", description: "" });
    setSelectedScopes([]);
    setModalOpen(true);
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const submit = async () => {
    setFormError(null);
    onNotice(null);
    const name = form.name.trim();
    if (name.length < 2) {
      setFormError("Service account name must be at least 2 characters.");
      return;
    }
    const input: {
      name: string;
      email?: string;
      description?: string;
      scopes?: string[];
    } = { name };
    if (form.email.trim()) input.email = form.email.trim();
    if (form.description.trim()) input.description = form.description.trim();
    if (selectedScopes.length > 0) input.scopes = selectedScopes;
    const result = await createAction.run(input);
    if (result) {
      setModalOpen(false);
      setIssuedToken({ name: result.serviceAccount.name, token: result.token });
      setCopied(false);
      setCopyError(null);
      onNotice("Service account created.");
      refetch();
    }
  };

  const copyToken = async () => {
    if (!issuedToken) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(issuedToken.token);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError("Copy failed. Select and copy the token manually.");
    }
  };

  const revoke = async (account: ServiceAccountView) => {
    if (
      !window.confirm(
        `Revoke service account "${account.name}"? Existing tokens will stop working.`,
      )
    ) {
      return;
    }
    onNotice(null);
    const result = await revokeAction.run(account.id);
    if (result) {
      onNotice(`Service account "${result.serviceAccount.name}" revoked.`);
      refetch();
    }
  };

  return (
    <>
      <Card padded={false}>
        <CardHeader
          title="Service accounts"
          description="Machine identities with scoped API access"
          action={
            <Button
              variant="secondary"
              size="xs"
              icon={<Plus className="h-3 w-3" />}
              onClick={openCreate}
            >
              Create
            </Button>
          }
        />

        {issuedToken && (
          <div className="border-b border-[var(--bd-subtle)] p-4">
            <div className="rounded-lg border border-[var(--st-warning)]/40 bg-[var(--st-warning-soft)] p-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--st-warning)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-semibold text-[var(--st-warning)]">
                    Copy this token now — it will not be shown again
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-4 text-[var(--tx-secondary)]">
                    Token for <code className="font-mono">{issuedToken.name}</code>.
                    Only its hash is stored; reopening or refetching cannot reveal it
                    again.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <code className="min-w-0 flex-1 select-all break-all rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--tx-primary)]">
                      {issuedToken.token}
                    </code>
                    <Button
                      variant="secondary"
                      size="xs"
                      icon={<Copy className="h-3 w-3" />}
                      onClick={copyToken}
                    >
                      {copied ? "Copied" : "Copy"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setIssuedToken(null);
                        setCopied(false);
                        setCopyError(null);
                      }}
                    >
                      Dismiss
                    </Button>
                  </div>
                  <InlineError message={copyError} />
                </div>
              </div>
            </div>
          </div>
        )}

        {revokeAction.error && (
          <div className="border-b border-[var(--bd-subtle)] px-4 py-3">
            <InlineError message={revokeAction.error} />
          </div>
        )}

        {accounts.length === 0 ? (
          <EmptyState
            compact
            icon={<KeyRound className="h-5 w-5" />}
            title="No service accounts"
            description="Create a scoped machine identity for API access."
          />
        ) : (
          <ul className="divide-y divide-[var(--bd-subtle)]">
            {accounts.map((account) => (
              <li key={account.id} className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]">
                    <KeyRound className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="truncate font-mono text-[12px] text-[var(--tx-primary)]">
                        {account.name}
                      </code>
                      <Badge
                        tone={account.status === "active" ? "success" : "neutral"}
                        dot
                      >
                        {account.status}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--tx-tertiary)]">
                      {account.email}
                      {account.description ? ` · ${account.description}` : ""}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--tx-tertiary)]">
                      {account.scopes.join(", ") || "No scopes"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--tx-disabled)]">
                      <span>Prefix {account.tokenPrefix}…</span>
                      <span>Created {formatDate(account.createdAt)}</span>
                      <span>
                        Last used{" "}
                        {account.lastUsedAt
                          ? formatRelative(account.lastUsedAt)
                          : "never"}
                      </span>
                      {account.revokedAt && (
                        <span>Revoked {formatDate(account.revokedAt)}</span>
                      )}
                    </div>
                  </div>
                  {account.status === "active" && (
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Ban className="h-3 w-3" />}
                      disabled={revokeAction.pending}
                      onClick={() => revoke(account)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create service account"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                  Create service account
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  A one-time token is returned after creation.
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => setModalOpen(false)}
              >
                Close
              </Button>
            </div>
            <div className="space-y-4 p-4">
              <Field label="Name" required hint="2-80 characters.">
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="svc-agent-runtime"
                />
              </Field>
              <Field
                label="Email"
                hint="Optional. Defaults to a @service.yekis.local address."
              >
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="svc-agent@service.yekis.local"
                />
              </Field>
              <Field label="Description" hint="Optional, max 300 characters.">
                <Input
                  value={form.description}
                  maxLength={300}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </Field>
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[var(--tx-secondary)]">
                  Scopes
                </p>
                {scopes.length === 0 ? (
                  <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                    No scopes are offered by the backend.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {scopes.map((scope) => (
                      <label
                        key={scope}
                        className="flex cursor-pointer items-center gap-2 rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[11.5px] text-[var(--tx-secondary)]"
                      >
                        <input
                          type="checkbox"
                          checked={selectedScopes.includes(scope)}
                          onChange={() => toggleScope(scope)}
                          className="h-3.5 w-3.5 accent-[var(--ac-primary)]"
                        />
                        <code className="font-mono">{scope}</code>
                      </label>
                    ))}
                  </div>
                )}
                <p className="mt-1.5 text-[11px] text-[var(--tx-tertiary)]">
                  Leave all unchecked to use the backend default scopes
                  (knowledge:read, conversations:read).
                </p>
              </div>
              <InlineError message={formError ?? createAction.error} />
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={createAction.pending}
                  onClick={submit}
                >
                  Create
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// === Security posture ===

function SecurityPostureCard({
  auth,
  stats,
  serviceAccounts,
  eventsTotal,
  eventsCounts,
}: {
  auth: Record<string, unknown>;
  stats: SecurityOverviewResponse["stats"];
  serviceAccounts: ServiceAccountView[];
  eventsTotal: number;
  eventsCounts: SecurityOverviewResponse["eventsCounts"];
}) {
  const activeAccounts = serviceAccounts.filter((a) => a.status === "active").length;
  const revokedAccounts = serviceAccounts.filter(
    (a) => a.status === "revoked",
  ).length;
  const sessionHours =
    typeof auth.sessionLifetimeHours === "number"
      ? auth.sessionLifetimeHours
      : Number(auth.sessionLifetimeHours);
  const idleMinutes =
    typeof auth.idleTimeoutMinutes === "number"
      ? auth.idleTimeoutMinutes
      : Number(auth.idleTimeoutMinutes);
  const primarySso =
    typeof auth.primarySso === "string" ? auth.primarySso : "none";
  const requireSso = auth.requireSso === true;
  const enforceMfa = auth.enforceMfa === true;
  const allowServiceAccounts = auth.allowServiceAccounts === true;

  const checks: Array<{ label: string; ok: boolean; note?: string }> = [
    {
      label: "SSO required for all members",
      ok: requireSso,
      note: requireSso ? `Provider: ${primarySso}` : `Provider: ${primarySso}`,
    },
    { label: "Multi-factor authentication enforced", ok: enforceMfa },
    {
      label: "Session lifetime under 12 hours",
      ok: Number.isFinite(sessionHours) && sessionHours <= 12,
      note: Number.isFinite(sessionHours) ? `${sessionHours}h` : "—",
    },
    {
      label: "Idle timeout at most 60 minutes",
      ok: Number.isFinite(idleMinutes) && idleMinutes <= 60,
      note: Number.isFinite(idleMinutes) ? `${idleMinutes}m` : "—",
    },
    {
      label: "Service accounts allowed",
      ok: allowServiceAccounts,
      note: allowServiceAccounts
        ? `${activeAccounts} active · ${revokedAccounts} revoked`
        : "Disabled",
    },
    {
      label: "Security events in range",
      ok: eventsTotal > 0,
      note: `${eventsTotal} total · ${eventsCounts.danger} danger`,
    },
  ];

  return (
    <Card>
      <CardHeader title="Security posture" description="Workspace hardening status" />
      <div className="space-y-2.5 p-4">
        {checks.map((c) => (
          <div key={c.label} className="flex items-center gap-2.5">
            {c.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--st-success)]" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--st-warning)]" />
            )}
            <span className="min-w-0 flex-1 text-[12px] text-[var(--tx-secondary)]">
              {c.label}
            </span>
            {c.note && (
              <span className="shrink-0 text-[11px] text-[var(--tx-tertiary)]">
                {c.note}
              </span>
            )}
          </div>
        ))}
        <p className="pt-1 text-[10.5px] text-[var(--tx-disabled)]">
          {stats.definedRoles} roles · {stats.workspaceMembers} staff accounts
        </p>
      </div>
    </Card>
  );
}
