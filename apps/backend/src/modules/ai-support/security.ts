// === IMPORTS ===
import { createHash, randomBytes } from "node:crypto";
import type { Prisma, StaffRole } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  hasPermission,
  type AdminRole,
  type PermissionKey,
} from "../admin/permissions.js";
import {
  SupportForbiddenError,
  SupportNotFoundError,
  SupportValidationError,
  requireUser,
} from "./shared.js";
import { auditAction, relativeTime } from "./helpers.js";
import {
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_AUTH_SETTINGS,
  getSetting,
  setSetting,
} from "./defaults.js";

type ApprovalPolicy = typeof DEFAULT_APPROVAL_POLICY;
type AuthSettings = typeof DEFAULT_AUTH_SETTINGS;

interface ServiceAccountRecord {
  id: string;
  name: string;
  email: string;
  description: string;
  scopes: string[];
  status: "active" | "revoked";
  tokenPrefix: string;
  tokenHash: string;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const ROLE_META: Record<
  string,
  { name: string; description: string; tone: "danger" | "accent" | "info" | "warning" | "purple" | "neutral" }
> = {
  SUPER_ADMIN: {
    name: "Super Admin",
    description: "Unrestricted control over every workspace, agent, tool and security setting.",
    tone: "danger",
  },
  ADMIN: {
    name: "Workspace Admin",
    description: "Full control over agents, knowledge, tools and billing.",
    tone: "danger",
  },
  OPERATIONS_ADMIN: {
    name: "Operations Admin",
    description: "Runs support operations, escalation handling, payouts and monitoring.",
    tone: "accent",
  },
  FINANCE_ADMIN: {
    name: "Finance Admin",
    description: "Reviews payments, payouts, escrow and ledger reconciliation.",
    tone: "info",
  },
  DISPUTE_MEDIATOR: {
    name: "Dispute Mediator",
    description: "Mediates and resolves disputes between members.",
    tone: "purple",
  },
  COMPLIANCE_ADMIN: {
    name: "Compliance Admin",
    description: "KYC review, compliance holds, incidents and audit access.",
    tone: "warning",
  },
  COMPLIANCE_OFFICER: {
    name: "Compliance Officer",
    description: "Legacy compliance role mapped to the same compliance surface.",
    tone: "warning",
  },
  SUPPORT: {
    name: "Support Agent",
    description: "Handles assigned escalations and customer conversations.",
    tone: "info",
  },
};

const CAPABILITY_PERMISSIONS: Record<string, PermissionKey> = {
  config: "settings.manage",
  knowledge: "settings.manage",
  tool: "settings.manage",
  refund: "payouts.settle",
  export: "audit.view",
};

function capabilityLevel(role: AdminRole, capability: string): "full" | "limited" | "none" {
  const perms = ROLE_PERMISSIONS[role] ?? [];
  const required = CAPABILITY_PERMISSIONS[capability];
  if (!required) return "none";
  if (perms.includes(required)) return "full";
  if (capability === "knowledge" && perms.includes("support.handle")) return "limited";
  if (capability === "export" && (perms.includes("reports.view") || perms.includes("support.handle"))) {
    return "limited";
  }
  if (capability === "refund" && perms.includes("payments.view")) return "limited";
  return "none";
}

function displayNameOf(user: {
  email: string;
  displayName: string | null;
  firstName: string;
  lastName: string;
}): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return user.displayName?.trim() || full || user.email;
}

function mergeObject(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      result[key] = mergeObject(
        base[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

export async function getApprovalPolicy(): Promise<ApprovalPolicy> {
  const stored = await getSetting<Record<string, unknown>>(
    "security.approvalPolicy",
    DEFAULT_APPROVAL_POLICY as unknown as Record<string, unknown>,
  );
  return mergeObject(
    DEFAULT_APPROVAL_POLICY as unknown as Record<string, unknown>,
    stored ?? {},
  ) as unknown as ApprovalPolicy;
}

export async function updateApprovalPolicy(
  req: AuthedRequest,
  patch: Record<string, unknown>,
) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new SupportValidationError("Policy patch must be an object");
  }
  const current = await getApprovalPolicy();
  const next = mergeObject(
    current as unknown as Record<string, unknown>,
    patch,
  ) as unknown as ApprovalPolicy;
  for (const key of Object.keys(DEFAULT_APPROVAL_POLICY) as (keyof ApprovalPolicy)[]) {
    if (typeof next[key] !== "boolean") {
      throw new SupportValidationError(`${key} must be a boolean`);
    }
  }
  await setSetting("security.approvalPolicy", "security", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_APPROVAL_POLICY_UPDATED",
    entityType: "AiSetting",
    entityId: "security.approvalPolicy",
    action: "security.approval_policy.update",
    metadata: { keys: Object.keys(patch) },
    previousState: current as unknown as Record<string, unknown>,
    newState: next as unknown as Record<string, unknown>,
  });
  return { approvalPolicy: next };
}

const SSO_PROVIDERS = new Set(["none", "saml", "oidc", "google", "microsoft"]);

export async function getAuthSettings(): Promise<AuthSettings> {
  const stored = await getSetting<Record<string, unknown>>(
    "security.auth",
    DEFAULT_AUTH_SETTINGS as unknown as Record<string, unknown>,
  );
  return mergeObject(
    DEFAULT_AUTH_SETTINGS as unknown as Record<string, unknown>,
    stored ?? {},
  ) as unknown as AuthSettings;
}

export async function updateAuthSettings(
  req: AuthedRequest,
  patch: Record<string, unknown>,
) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new SupportValidationError("Auth settings patch must be an object");
  }
  const current = await getAuthSettings();
  const next = mergeObject(
    current as unknown as Record<string, unknown>,
    patch,
  ) as unknown as AuthSettings;
  if (!SSO_PROVIDERS.has(next.primarySso)) {
    throw new SupportValidationError("Unsupported primary SSO provider");
  }
  const domain = (next.enforcedDomain ?? "").trim().toLowerCase();
  if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    throw new SupportValidationError("enforcedDomain must be a valid domain");
  }
  next.enforcedDomain = domain;
  for (const key of ["requireSso", "enforceMfa", "allowServiceAccounts"] as const) {
    if (typeof next[key] !== "boolean") {
      throw new SupportValidationError(`${key} must be a boolean`);
    }
  }
  if (
    typeof next.idleTimeoutMinutes !== "number" ||
    !Number.isFinite(next.idleTimeoutMinutes) ||
    next.idleTimeoutMinutes < 5 ||
    next.idleTimeoutMinutes > 1440
  ) {
    throw new SupportValidationError("idleTimeoutMinutes must be between 5 and 1440");
  }
  if (
    typeof next.sessionLifetimeHours !== "number" ||
    !Number.isFinite(next.sessionLifetimeHours) ||
    next.sessionLifetimeHours < 1 ||
    next.sessionLifetimeHours > 168
  ) {
    throw new SupportValidationError("sessionLifetimeHours must be between 1 and 168");
  }
  next.idleTimeoutMinutes = Math.round(next.idleTimeoutMinutes);
  next.sessionLifetimeHours = Math.round(next.sessionLifetimeHours);
  if (next.requireSso && next.primarySso === "none") {
    throw new SupportValidationError(
      "Choose an SSO provider before requiring SSO sign-in",
    );
  }
  await setSetting("security.auth", "security", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_AUTH_SETTINGS_UPDATED",
    entityType: "AiSetting",
    entityId: "security.auth",
    action: "security.auth.update",
    metadata: { keys: Object.keys(patch) },
    previousState: current as unknown as Record<string, unknown>,
    newState: next as unknown as Record<string, unknown>,
  });
  return { auth: next };
}

const SCOPE_VALUES = new Set([
  "knowledge:read",
  "conversations:read",
  "conversations:write",
  "workflows:run",
  "testing:run",
  "analytics:read",
]);

async function loadServiceAccounts(): Promise<ServiceAccountRecord[]> {
  return getSetting<ServiceAccountRecord[]>("security.serviceAccounts", []);
}

function publicServiceAccount(record: ServiceAccountRecord) {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    description: record.description,
    scopes: record.scopes,
    status: record.status,
    tokenPrefix: record.tokenPrefix,
    createdBy: record.createdByName,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
  };
}

export async function listServiceAccounts() {
  const rows = await loadServiceAccounts();
  return {
    serviceAccounts: rows.map(publicServiceAccount),
    scopes: Array.from(SCOPE_VALUES),
  };
}

export async function createServiceAccount(
  req: AuthedRequest,
  input: {
    name: string;
    email?: string;
    description?: string;
    scopes?: string[];
  },
) {
  const user = requireUser(req);
  const auth = await getAuthSettings();
  if (!auth.allowServiceAccounts) {
    throw new SupportForbiddenError("Service accounts are disabled in authentication settings");
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new SupportValidationError("Service account name must be 2-80 characters");
  }
  const email = (
    input.email?.trim().toLowerCase() ||
    `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent"}@service.yekis.local`
  ).slice(0, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.endsWith("@service.yekis.local")) {
    throw new SupportValidationError("Invalid service account email");
  }
  const scopes = Array.from(
    new Set((input.scopes ?? ["knowledge:read", "conversations:read"]).map((scope) => scope.trim())),
  );
  if (scopes.length === 0 || scopes.some((scope) => !SCOPE_VALUES.has(scope))) {
    throw new SupportValidationError("One or more scopes are not supported");
  }
  const records = await loadServiceAccounts();
  if (records.some((record) => record.email === email && record.status === "active")) {
    throw new SupportValidationError("An active service account already uses this email");
  }
  const rawToken = `yk_sa_${randomBytes(24).toString("base64url")}`;
  const userRow = await prisma.user.findUnique({
    where: { id: user.id },
    select: { email: true, displayName: true, firstName: true, lastName: true },
  });
  const record: ServiceAccountRecord = {
    id: `sa_${randomBytes(6).toString("hex")}`,
    name,
    email,
    description: input.description?.trim().slice(0, 300) ?? "",
    scopes,
    status: "active",
    tokenPrefix: rawToken.slice(0, 12),
    tokenHash: createHash("sha256").update(rawToken).digest("hex"),
    createdById: user.id,
    createdByName: userRow ? displayNameOf(userRow) : null,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };
  await setSetting(
    "security.serviceAccounts",
    "security",
    [...records, record],
    user.id,
  );
  await auditAction(req, {
    eventType: "AI_SUPPORT_SERVICE_ACCOUNT_CREATED",
    entityType: "ServiceAccount",
    entityId: record.id,
    action: "security.service_account.create",
    metadata: { name, email, scopes },
  });
  return {
    serviceAccount: publicServiceAccount(record),
    // The raw token is returned exactly once; only its hash is persisted.
    token: rawToken,
  };
}

export async function revokeServiceAccount(req: AuthedRequest, id: string) {
  const records = await loadServiceAccounts();
  const index = records.findIndex((record) => record.id === id);
  if (index < 0) throw new SupportNotFoundError("Service account not found");
  const existing = records[index]!;
  if (existing.status === "revoked") {
    return { serviceAccount: publicServiceAccount(existing) };
  }
  const updated: ServiceAccountRecord = {
    ...existing,
    status: "revoked",
    revokedAt: new Date().toISOString(),
  };
  const next = [...records];
  next[index] = updated;
  await setSetting("security.serviceAccounts", "security", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_SERVICE_ACCOUNT_REVOKED",
    entityType: "ServiceAccount",
    entityId: id,
    action: "security.service_account.revoke",
    metadata: { name: existing.name, email: existing.email },
  });
  return { serviceAccount: publicServiceAccount(updated) };
}

export async function listApprovals(params?: { status?: string }) {
  const where: Prisma.AiApprovalRequestWhereInput = {};
  if (params?.status && params.status !== "all") {
    where.status = params.status.toUpperCase();
  }
  const rows = await prisma.aiApprovalRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const userIds = Array.from(
    new Set(
      rows
        .flatMap((row) => [row.requestedById, row.decidedById])
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const conversationIds = Array.from(
    new Set(
      rows
        .map((row) => row.conversationId)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const [users, conversations] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
          },
        })
      : Promise.resolve([]),
    conversationIds.length
      ? prisma.conversation.findMany({
          where: { id: { in: conversationIds } },
          select: { id: true, subject: true },
        })
      : Promise.resolve([]),
  ]);
  const userMap = new Map(users.map((user) => [user.id, displayNameOf(user)]));
  const conversationMap = new Map(
    conversations.map((conversation) => [conversation.id, conversation.subject]),
  );
  const now = Date.now();
  const approvals = rows.map((row) => ({
    id: row.id,
    action: row.action,
    summary: row.summary,
    amountMinor: row.amountMinor,
    status: row.status.toLowerCase(),
    rawStatus: row.status,
    conversationId: row.conversationId,
    conversationSubject: row.conversationId
      ? conversationMap.get(row.conversationId) ?? row.conversationId
      : null,
    workflowRunId: row.workflowRunId,
    requestedBy: row.requestedById
      ? userMap.get(row.requestedById) ?? "Staff"
      : "System",
    decidedBy: row.decidedById
      ? userMap.get(row.decidedById) ?? "Staff"
      : null,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
    time: relativeTime(row.createdAt),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    expired:
      row.status === "PENDING" &&
      row.expiresAt != null &&
      row.expiresAt.getTime() < now,
  }));
  const counts = {
    total: rows.length,
    pending: rows.filter((row) => row.status === "PENDING").length,
    approved: rows.filter((row) => row.status === "APPROVED").length,
    denied: rows.filter((row) => row.status === "DENIED").length,
  };
  return { approvals, counts };
}

export async function createApproval(
  req: AuthedRequest,
  input: {
    action: string;
    summary: string;
    amountMinor?: number;
    conversationId?: string;
    workflowRunId?: string;
    expiresInMinutes?: number;
  },
) {
  const user = requireUser(req);
  const action = input.action.trim();
  if (action.length < 2 || action.length > 120) {
    throw new SupportValidationError("Action must be 2-120 characters");
  }
  const summary = input.summary.trim();
  if (summary.length < 5 || summary.length > 2000) {
    throw new SupportValidationError("Summary must be 5-2000 characters");
  }
  if (input.conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: input.conversationId, type: "SUPPORT" },
      select: { id: true },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
  }
  if (input.workflowRunId) {
    const run = await prisma.aiWorkflowRun.findUnique({
      where: { id: input.workflowRunId },
      select: { id: true },
    });
    if (!run) throw new SupportNotFoundError("Workflow run not found");
  }
  const amountMinor =
    input.amountMinor == null
      ? null
      : Math.round(input.amountMinor);
  if (amountMinor != null && (amountMinor < 0 || amountMinor > 1_000_000_000)) {
    throw new SupportValidationError("amountMinor is out of range");
  }
  const expiresInMinutes = Math.max(1, Math.min(10_080, input.expiresInMinutes ?? 60));
  const created = await prisma.aiApprovalRequest.create({
    data: {
      action,
      summary,
      amountMinor,
      conversationId: input.conversationId ?? null,
      workflowRunId: input.workflowRunId ?? null,
      requestedById: user.id,
      expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_APPROVAL_REQUESTED",
    entityType: "AiApprovalRequest",
    entityId: created.id,
    action: "security.approval.request",
    metadata: { action, summary, amountMinor },
  });
  return { approval: created };
}

export async function decideApproval(
  req: AuthedRequest,
  id: string,
  input: { decision: string; note?: string },
) {
  const user = requireUser(req);
  const approval = await prisma.aiApprovalRequest.findUnique({ where: { id } });
  if (!approval) throw new SupportNotFoundError("Approval request not found");
  if (approval.status !== "PENDING") {
    throw new SupportValidationError("Approval request has already been decided");
  }
  const normalized = input.decision.trim().toUpperCase();
  if (normalized !== "APPROVED" && normalized !== "DENIED") {
    throw new SupportValidationError("Decision must be APPROVED or DENIED");
  }
  const policy = await getApprovalPolicy();
  if (
    !policy.allowSelfApproval &&
    approval.requestedById &&
    approval.requestedById === user.id
  ) {
    throw new SupportForbiddenError(
      "Self-approval is disabled by the approval policy",
    );
  }
  const note = input.note?.trim().slice(0, 500) || null;
  const updated = await prisma.aiApprovalRequest.update({
    where: { id },
    data: {
      status: normalized,
      decidedById: user.id,
      decidedAt: new Date(),
      decisionNote: note,
    },
  });
  await auditAction(req, {
    eventType:
      normalized === "APPROVED"
        ? "AI_SUPPORT_APPROVAL_APPROVED"
        : "AI_SUPPORT_APPROVAL_DENIED",
    entityType: "AiApprovalRequest",
    entityId: id,
    action: "security.approval.decide",
    metadata: {
      action: approval.action,
      decision: normalized,
      amountMinor: approval.amountMinor,
      conversationId: approval.conversationId,
      note,
    },
    previousState: { status: approval.status },
    newState: { status: updated.status },
  });
  return { approval: updated };
}

export async function getSecurityEvents(params?: {
  range?: string;
  severity?: string;
  q?: string;
  limit?: number;
}) {
  const now = new Date();
  const range = (params?.range ?? "30d").toLowerCase();
  const since =
    range === "24h"
      ? new Date(now.getTime() - 86_400_000)
      : range === "7d" || range === "7 days"
        ? new Date(now.getTime() - 7 * 86_400_000)
        : range === "all"
          ? null
          : new Date(now.getTime() - 30 * 86_400_000);
  const limit = Math.max(1, Math.min(300, params?.limit ?? 100));
  const keywords = [
    "SECURITY",
    "APPROVAL",
    "AUTH",
    "LOGIN",
    "PASSWORD",
    "PERMISSION",
    "ROLE",
    "SERVICE_ACCOUNT",
    "SSO",
    "STAFF",
    "FAILED",
    "DENIED",
    "REVOKED",
    "SUSPEND",
    "EXPORT",
    "TOKEN",
    "MFA",
    "SESSION",
    "INVITE",
    "BREACH",
  ];
  const [approvals, auditRows] = await Promise.all([
    prisma.aiApprovalRequest.findMany({
      where: since ? { createdAt: { gte: since } } : {},
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.auditLog.findMany({
      where: {
        ...(since ? { createdAt: { gte: since } } : {}),
        OR: keywords.flatMap((keyword) => [
          { eventType: { contains: keyword, mode: "insensitive" as const } },
          { action: { contains: keyword, mode: "insensitive" as const } },
        ]),
      },
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        user: {
          select: {
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    }),
  ]);
  const approvalUserIds = Array.from(
    new Set(
      approvals
        .flatMap((row) => [row.requestedById, row.decidedById])
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const approvalUsers = approvalUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: approvalUserIds } },
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
        },
      })
    : [];
  const approvalUserMap = new Map(
    approvalUsers.map((user) => [user.id, displayNameOf(user)]),
  );

  interface SecurityEventView {
    id: string;
    type: string;
    detail: string;
    severity: "info" | "warning" | "danger";
    time: string;
    createdAt: string;
    ip: string;
    actor: string | null;
    metadata?: Record<string, unknown>;
  }
  const events: SecurityEventView[] = [];
  for (const approval of approvals) {
    const requester = approval.requestedById
      ? approvalUserMap.get(approval.requestedById) ?? "Staff"
      : "System";
    const decider = approval.decidedById
      ? approvalUserMap.get(approval.decidedById) ?? "Staff"
      : null;
    const status = approval.status.toUpperCase();
    const type =
      status === "APPROVED"
        ? "Approval approved"
        : status === "DENIED"
          ? "Approval denied"
          : "Approval requested";
    const amount =
      approval.amountMinor != null
        ? ` · ${(approval.amountMinor / 100).toFixed(2)}`
        : "";
    const detail =
      status === "PENDING"
        ? `${approval.action}${amount} · requested by ${requester}`
        : `${approval.action}${amount} · ${status === "APPROVED" ? "approved" : "denied"} by ${decider ?? "Staff"}${approval.decisionNote ? ` · ${approval.decisionNote}` : ""}`;
    events.push({
      id: `approval:${approval.id}`,
      type,
      detail,
      severity: status === "DENIED" ? "warning" : "info",
      time: relativeTime(approval.status === "PENDING" ? approval.createdAt : approval.decidedAt ?? approval.createdAt, now),
      createdAt: (approval.decidedAt ?? approval.createdAt).toISOString(),
      ip: "-",
      actor: status === "PENDING" ? requester : decider,
      metadata: {
        approvalId: approval.id,
        action: approval.action,
        status,
        conversationId: approval.conversationId,
      },
    });
  }
  for (const row of auditRows) {
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const reason =
      typeof metadata.reason === "string"
        ? metadata.reason
        : typeof metadata.note === "string"
          ? metadata.note
          : null;
    const eventText = `${row.eventType} ${row.action ?? ""}`.toUpperCase();
    const severity: SecurityEventView["severity"] =
      /BREACH|LOCKOUT|UNAUTHORIZED/.test(eventText)
        ? "danger"
        : /DENIED|FAILED|FAIL|REVOKED|SUSPEND/.test(eventText)
          ? "warning"
          : "info";
    const type = (row.action ?? row.eventType)
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
    const detailParts = [`${row.entityType} ${row.entityId}`];
    if (reason) detailParts.push(reason);
    if (typeof metadata.targetEmail === "string") detailParts.push(metadata.targetEmail);
    if (typeof metadata.email === "string") detailParts.push(metadata.email);
    events.push({
      id: `audit:${row.id}`,
      type,
      detail: detailParts.join(" · ").slice(0, 400),
      severity,
      time: relativeTime(row.createdAt, now),
      createdAt: row.createdAt.toISOString(),
      ip: row.ipAddress ?? "-",
      actor: row.user ? displayNameOf(row.user) : "System",
      metadata,
    });
  }
  events.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const severityFilter = params?.severity?.toLowerCase();
  const q = params?.q?.trim().toLowerCase() ?? "";
  const filtered = events.filter(
    (event) =>
      (!severityFilter || severityFilter === "all" || event.severity === severityFilter) &&
      (!q ||
        event.type.toLowerCase().includes(q) ||
        event.detail.toLowerCase().includes(q) ||
        (event.actor ?? "").toLowerCase().includes(q) ||
        event.ip.toLowerCase().includes(q)),
  );
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  return {
    events: filtered.slice(0, limit),
    total: filtered.length,
    counts: {
      total: events.length,
      info: events.filter((event) => event.severity === "info").length,
      warning: events.filter((event) => event.severity === "warning").length,
      danger: events.filter((event) => event.severity === "danger").length,
      last7d: events.filter((event) => new Date(event.createdAt) >= weekAgo).length,
    },
    range,
    generatedAt: now.toISOString(),
  };
}

export async function getSecurityOverview(params?: {
  range?: string;
  severity?: string;
  q?: string;
}) {
  const [staffUsers, approvals, auth, approvalPolicy, serviceAccounts, events, setting] =
    await Promise.all([
      prisma.user.findMany({
        where: { staffRole: { not: null } },
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
          staffRole: true,
          isSuspended: true,
          lastActiveAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      listApprovals(),
      getAuthSettings(),
      getApprovalPolicy(),
      listServiceAccounts(),
      getSecurityEvents({
        range: params?.range,
        severity: params?.severity,
        q: params?.q,
        limit: 100,
      }),
      getSetting<Record<string, unknown>>("security.settings", {}),
    ]);
  const roles = STAFF_ROLES.map((roleName) => {
    const role = roleName as AdminRole;
    const meta = ROLE_META[roleName] ?? {
      name: roleName,
      description: "Staff role",
      tone: "neutral" as const,
    };
    const perms = ROLE_PERMISSIONS[role] ?? [];
    const members = staffUsers.filter((user) => user.staffRole === roleName);
    return {
      id: `role_${roleName.toLowerCase()}`,
      role: roleName,
      name: meta.name,
      description: meta.description,
      tone: meta.tone,
      members: members.length,
      perms: perms.slice(0, 8),
      permissionCount: perms.length,
      capabilities: {
        config: capabilityLevel(role, "config"),
        knowledge: capabilityLevel(role, "knowledge"),
        tool: capabilityLevel(role, "tool"),
        refund: capabilityLevel(role, "refund"),
        export: capabilityLevel(role, "export"),
      },
      membersList: members.slice(0, 30).map((member) => ({
        id: member.id,
        name: displayNameOf(member),
        email: member.email,
        isSuspended: member.isSuspended,
        lastActiveAt: member.lastActiveAt?.toISOString() ?? null,
        createdAt: member.createdAt.toISOString(),
      })),
    };
  });
  const permissionMatrix: Record<string, Record<string, "full" | "limited" | "none">> = {};
  for (const role of roles) {
    permissionMatrix[role.id] = role.capabilities;
  }
  const permissions = PERMISSIONS.map((key) => ({
    key,
    roles: STAFF_ROLES.filter((role) =>
      (ROLE_PERMISSIONS[role as AdminRole] ?? []).includes(key as PermissionKey),
    ),
  }));
  const pendingApprovals = approvals.approvals.filter(
    (approval) => approval.status === "pending",
  );
  const oldestPending = pendingApprovals.at(-1);
  const now = Date.now();
  return {
    roles,
    permissionMatrix,
    permissions,
    approvals: approvals.approvals,
    approvalsCounts: approvals.counts,
    approvalPolicy,
    auth,
    serviceAccounts: serviceAccounts.serviceAccounts,
    serviceAccountScopes: serviceAccounts.scopes,
    events: events.events,
    eventsTotal: events.total,
    eventsCounts: events.counts,
    stats: {
      workspaceMembers: staffUsers.length,
      onlineMembers: staffUsers.filter(
        (user) =>
          user.lastActiveAt != null &&
          now - user.lastActiveAt.getTime() < 15 * 60_000,
      ).length,
      definedRoles: roles.length,
      pendingApprovals: pendingApprovals.length,
      oldestPendingMinutes: oldestPending
        ? Math.max(
            0,
            Math.round(
              (now - new Date(oldestPending.createdAt).getTime()) / 60_000,
            ),
          )
        : null,
      securityEvents7d: events.counts.last7d,
      serviceAccounts: serviceAccounts.serviceAccounts.filter(
        (account) => account.status === "active",
      ).length,
    },
    securitySettings: setting,
    generatedAt: new Date().toISOString(),
  };
}

export async function grantStaffRole(
  req: AuthedRequest,
  input: { email: string; staffRole: string; fullName?: string },
) {
  const actor = requireUser(req);
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new SupportValidationError("Enter a valid email address");
  }
  const role = input.staffRole.trim().toUpperCase();
  if (!STAFF_ROLES.includes(role)) {
    throw new SupportValidationError("Unsupported staff role");
  }
  const target = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      staffRole: true,
      isGuestContact: true,
      isSuspended: true,
      displayName: true,
      firstName: true,
      lastName: true,
    },
  });
  if (!target) {
    throw new SupportNotFoundError(
      "No Yekis account exists for that email. Ask the member to register first.",
    );
  }
  if (target.isGuestContact) {
    throw new SupportValidationError("Guest contacts cannot be granted staff access");
  }
  if (target.staffRole === role) {
    return { user: { id: target.id, email: target.email, staffRole: target.staffRole } };
  }
  if (target.staffRole === "SUPER_ADMIN" && role !== "SUPER_ADMIN") {
    const remaining = await prisma.user.count({
      where: {
        staffRole: { in: ["SUPER_ADMIN", "ADMIN"] as StaffRole[] },
        isSuspended: false,
        id: { not: target.id },
      },
    });
    if (remaining === 0) {
      throw new SupportValidationError("Cannot demote the last full-access administrator");
    }
  }
  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { staffRole: role as StaffRole },
    select: { id: true, email: true, staffRole: true },
  });
  await prisma.$executeRaw`UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1 WHERE id = ${target.id}`;
  await auditAction(req, {
    eventType: "AI_SUPPORT_STAFF_ACCESS_GRANTED",
    entityType: "User",
    entityId: target.id,
    action: "security.staff.grant",
    metadata: {
      targetEmail: target.email,
      grantedBy: actor.id,
      role,
    },
    previousState: { staffRole: target.staffRole },
    newState: { staffRole: updated.staffRole },
  });
  return { user: updated };
}

export async function exportSecurityCsv(range = "30d") {
  const data = await getSecurityEvents({ range, limit: 300 });
  const lines = ["id,createdAt,severity,type,actor,ip,detail"];
  const escape = (value: unknown) => {
    if (value == null) return "";
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  for (const event of data.events) {
    lines.push(
      [
        event.id,
        event.createdAt,
        event.severity,
        event.type,
        event.actor ?? "",
        event.ip,
        event.detail,
      ]
        .map(escape)
        .join(","),
    );
  }
  return {
    filename: `ai-support-security-${range}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: lines.join("\n"),
  };
}
