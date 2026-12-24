// === IMPORTS ===
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  requireUser,
  companyFromEmail,
} from "./shared.js";
import { auditAction, relativeTime } from "./helpers.js";
import {
  DEFAULT_MEMORY_SETTINGS,
  getSetting,
  setSetting,
} from "./defaults.js";

type MemorySettingsShape = typeof DEFAULT_MEMORY_SETTINGS;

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

function displayNameOf(user: {
  email: string;
  displayName: string | null;
  firstName: string;
  lastName: string;
} | null): string {
  if (!user) return "Unknown customer";
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return user.displayName?.trim() || full || user.email;
}

export async function getMemorySettings(): Promise<MemorySettingsShape> {
  const stored = await getSetting<Record<string, unknown>>(
    "memory.settings",
    DEFAULT_MEMORY_SETTINGS as unknown as Record<string, unknown>,
  );
  return mergeObject(
    DEFAULT_MEMORY_SETTINGS as unknown as Record<string, unknown>,
    stored ?? {},
  ) as unknown as MemorySettingsShape;
}

async function loadConversationSessions(settings: MemorySettingsShape) {
  const conversations = await prisma.conversation.findMany({
    where: { type: "SUPPORT" },
    orderBy: { updatedAt: "desc" },
    take: 60,
    include: {
      creator: {
        select: {
          id: true,
          email: true,
          displayName: true,
          firstName: true,
          lastName: true,
        },
      },
    },
  });
  const ids = conversations.map((conversation) => conversation.id);
  if (ids.length === 0) return [];
  const [messageCounts, charSums, metas] = await Promise.all([
    prisma.chatMessage.groupBy({
      by: ["conversationId"],
      where: { conversationId: { in: ids } },
      _count: { _all: true },
    }),
    Promise.all(
      ids.map(async (id) => {
        const rows = await prisma.chatMessage.findMany({
          where: { conversationId: id },
          select: { body: true },
        });
        const chars = rows.reduce((sum, row) => sum + row.body.length, 0);
        return { id, chars };
      }),
    ),
    prisma.aiConversationMeta.findMany({
      where: { conversationId: { in: ids } },
      select: { conversationId: true, status: true, lastAiReplyAt: true },
    }),
  ]);
  const counts = new Map(
    messageCounts.map((row) => [row.conversationId, row._count._all]),
  );
  const chars = new Map(charSums.map((row) => [row.id, row.chars]));
  const metaMap = new Map(metas.map((row) => [row.conversationId, row]));
  const now = Date.now();
  const sessionTtlMs = settings.retention.sessionDays * 86_400_000;

  return conversations.map((conversation) => {
    const meta = metaMap.get(conversation.id);
    const turns = counts.get(conversation.id) ?? 0;
    const tokens = Math.max(0, Math.round((chars.get(conversation.id) ?? 0) / 4));
    const ageMs = now - conversation.updatedAt.getTime();
    const closed =
      conversation.status === "CLOSED" ||
      meta?.status === "RESOLVED" ||
      meta?.status === "CLOSED";
    let status: "active" | "closed" | "archived";
    if (ageMs > sessionTtlMs) status = "archived";
    else status = closed ? "closed" : "active";
    return {
      id: conversation.id,
      conversationId: conversation.id,
      customer: displayNameOf(conversation.creator),
      company: companyFromEmail(
        conversation.contactEmail ?? conversation.creator?.email,
      ),
      turns,
      tokens,
      ttl: `${settings.retention.sessionDays} days`,
      retention: "session",
      status,
      started: conversation.createdAt.toISOString(),
      startedLabel: relativeTime(conversation.createdAt),
      updatedAt: conversation.updatedAt.toISOString(),
      conversationStatus: conversation.status,
      metaStatus: meta?.status ?? "OPEN",
      lastAiReplyAt: meta?.lastAiReplyAt?.toISOString() ?? null,
    };
  });
}

async function loadMemoryRecords(params: { q?: string; type?: string }) {
  const records = await prisma.aiMemoryRecord.findMany({
    orderBy: { updatedAt: "desc" },
    take: 400,
  });
  const userIds = Array.from(
    new Set(
      records
        .map((record) => record.userId)
        .filter((value): value is string => Boolean(value)),
    ),
  );
  const conversationIds = Array.from(
    new Set(
      records
        .map((record) => record.conversationId)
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
          select: {
            id: true,
            creatorId: true,
            creator: {
              select: {
                email: true,
                displayName: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);
  const userMap = new Map(users.map((user) => [user.id, displayNameOf(user)]));
  const conversationMap = new Map(
    conversations.map((conversation) => [
      conversation.id,
      {
        userId: conversation.creatorId,
        customer: displayNameOf(conversation.creator),
      },
    ]),
  );
  const q = params.q?.trim().toLowerCase() ?? "";
  const now = Date.now();
  return records
    .map((record) => {
      const conversation = record.conversationId
        ? conversationMap.get(record.conversationId)
        : undefined;
      const customer =
        (record.userId ? userMap.get(record.userId) : undefined) ??
        conversation?.customer ??
        "Unknown customer";
      const expired =
        record.expiresAt != null && record.expiresAt.getTime() < now;
      const type = record.scope === "CONVERSATION" ? "session" : "persistent";
      return {
        id: record.id,
        customer,
        userId: record.userId ?? conversation?.userId ?? null,
        conversationId: record.conversationId,
        type,
        scope: record.scope,
        key: record.key,
        value: record.content,
        content: record.content,
        source: record.conversationId ?? "manual",
        sourceLabel: record.source,
        updated: relativeTime(record.updatedAt),
        updatedAt: record.updatedAt.toISOString(),
        createdAt: record.createdAt.toISOString(),
        expiresAt: record.expiresAt?.toISOString() ?? null,
        isActive: record.isActive,
        expired,
        confidence: null as number | null,
      };
    })
    .filter(
      (record) =>
        (params.type && params.type !== "all"
          ? record.type === params.type
          : true) &&
        (!q ||
          record.key.toLowerCase().includes(q) ||
          record.value.toLowerCase().includes(q) ||
          record.customer.toLowerCase().includes(q) ||
          record.source.toLowerCase().includes(q)),
    );
}

function csvEscape(value: unknown): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function getMemoryOverview(params?: { q?: string; type?: string }) {
  const settings = await getMemorySettings();
  const [sessions, records] = await Promise.all([
    loadConversationSessions(settings),
    loadMemoryRecords({ q: params?.q, type: params?.type }),
  ]);
  const allRecords = records.length;
  const activeSessions = sessions.filter((session) => session.status === "active");
  const persistent = records.filter(
    (record) => record.type === "persistent" && record.isActive && !record.expired,
  );
  const contextTokens = activeSessions.reduce(
    (sum, session) => sum + session.tokens,
    0,
  );
  const erasureRequests = settings.erasureRequests ?? [];
  const distinctCustomers = new Set(
    persistent.map((record) => record.customer),
  ).size;
  return {
    sessions,
    records,
    settings,
    erasureRequests,
    stats: {
      activeSessions: activeSessions.length,
      totalSessions: sessions.length,
      persistentRecords: persistent.length,
      allRecords,
      customers: distinctCustomers,
      contextTokens,
      contextTokenBudget:
        settings.limits.maxMemoriesPerCustomer *
        settings.limits.contextTokenBudget,
      deletionRequests: erasureRequests.length,
      deletionRequestsPending: erasureRequests.filter(
        (request) => request.status === "pending" || request.status === "in_progress",
      ).length,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function deleteMemorySession(req: AuthedRequest, conversationId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, type: "SUPPORT" },
    select: { id: true },
  });
  if (!conversation) throw new SupportNotFoundError("Session not found");
  const [records, metas] = await Promise.all([
    prisma.aiMemoryRecord.deleteMany({ where: { conversationId } }),
    prisma.aiConversationMeta.findUnique({ where: { conversationId } }),
  ]);
  if (metas) {
    await prisma.aiConversationMeta.update({
      where: { conversationId },
      data: { lastAiReplyAt: null, summary: null },
    });
  }
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_SESSION_PURGED",
    entityType: "Conversation",
    entityId: conversationId,
    action: "memory.session.purge",
    metadata: { recordsRemoved: records.count },
  });
  return { ok: true, conversationId, recordsRemoved: records.count };
}

export async function createMemoryRecord(
  req: AuthedRequest,
  input: {
    userId?: string;
    conversationId?: string;
    key: string;
    content: string;
    scope?: string;
    expiresAt?: string;
  },
) {
  const user = requireUser(req);
  const key = input.key.trim();
  if (key.length < 2 || key.length > 100 || !/^[a-zA-Z0-9_.:-]+$/.test(key)) {
    throw new SupportValidationError(
      "Key must be 2-100 characters using letters, digits, dots, underscores, colons or dashes",
    );
  }
  const content = input.content.trim();
  if (content.length < 1 || content.length > 4000) {
    throw new SupportValidationError("Memory content must be 1-4000 characters");
  }
  let userId = input.userId?.trim() || null;
  let conversationId = input.conversationId?.trim() || null;
  if (!userId && !conversationId) {
    throw new SupportValidationError(
      "Provide either a customer (userId) or a conversationId",
    );
  }
  if (conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, type: "SUPPORT" },
      select: { id: true, creatorId: true },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
    userId = userId ?? conversation.creatorId;
  }
  if (userId) {
    const customer = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isGuestContact: true },
    });
    if (!customer) throw new SupportNotFoundError("Customer not found");
  }
  const settings = await getMemorySettings();
  const expiresAt = input.expiresAt
    ? new Date(input.expiresAt)
    : new Date(Date.now() + settings.retention.persistentDays * 86_400_000);
  if (Number.isNaN(expiresAt.getTime())) {
    throw new SupportValidationError("Invalid expiry date");
  }
  if (expiresAt.getTime() <= Date.now()) {
    throw new SupportValidationError("Expiry must be in the future");
  }
  const existingCount = await prisma.aiMemoryRecord.count({
    where: { isActive: true, ...(userId ? { userId } : { conversationId }) },
  });
  if (existingCount >= settings.limits.maxMemoriesPerCustomer) {
    throw new SupportValidationError(
      `Customer memory limit reached (${settings.limits.maxMemoriesPerCustomer})`,
    );
  }
  const scope = conversationId && !input.userId ? "CONVERSATION" : "CUSTOMER";
  const created = await prisma.aiMemoryRecord.create({
    data: {
      userId,
      conversationId,
      key,
      content,
      scope,
      source: conversationId ? "conversation" : "manual",
      expiresAt,
      createdById: user.id,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_RECORD_CREATED",
    entityType: "AiMemoryRecord",
    entityId: created.id,
    action: "memory.record.create",
    metadata: { key, conversationId, userId, scope },
  });
  const overview = await getMemoryOverview();
  return {
    record: overview.records.find((row) => row.id === created.id) ?? null,
    settings: overview.settings,
  };
}

export async function updateMemoryRecord(
  req: AuthedRequest,
  id: string,
  input: {
    key?: string;
    content?: string;
    expiresAt?: string | null;
    isActive?: boolean;
  },
) {
  const existing = await prisma.aiMemoryRecord.findUnique({ where: { id } });
  if (!existing) throw new SupportNotFoundError("Memory record not found");
  const data: Prisma.AiMemoryRecordUpdateInput = {};
  if (input.key !== undefined) {
    const key = input.key.trim();
    if (key.length < 2 || key.length > 100 || !/^[a-zA-Z0-9_.:-]+$/.test(key)) {
      throw new SupportValidationError("Invalid memory key");
    }
    data.key = key;
  }
  if (input.content !== undefined) {
    const content = input.content.trim();
    if (content.length < 1 || content.length > 4000) {
      throw new SupportValidationError("Memory content must be 1-4000 characters");
    }
    data.content = content;
  }
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.expiresAt !== undefined) {
    if (input.expiresAt === null) data.expiresAt = null;
    else {
      const expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) {
        throw new SupportValidationError("Invalid expiry date");
      }
      data.expiresAt = expiresAt;
    }
  }
  if (Object.keys(data).length === 0) {
    throw new SupportValidationError("No memory record changes supplied");
  }
  const updated = await prisma.aiMemoryRecord.update({
    where: { id },
    data,
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_RECORD_UPDATED",
    entityType: "AiMemoryRecord",
    entityId: id,
    action: "memory.record.update",
    metadata: { fields: Object.keys(data) },
    previousState: {
      key: existing.key,
      isActive: existing.isActive,
    },
    newState: { key: updated.key, isActive: updated.isActive },
  });
  const overview = await getMemoryOverview();
  return { record: overview.records.find((row) => row.id === id) ?? null };
}

export async function deleteMemoryRecord(req: AuthedRequest, id: string) {
  const existing = await prisma.aiMemoryRecord.findUnique({
    where: { id },
    select: { id: true, key: true, userId: true, conversationId: true },
  });
  if (!existing) throw new SupportNotFoundError("Memory record not found");
  await prisma.aiMemoryRecord.delete({ where: { id } });
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_RECORD_ERASED",
    entityType: "AiMemoryRecord",
    entityId: id,
    action: "memory.record.erase",
    metadata: {
      key: existing.key,
      userId: existing.userId,
      conversationId: existing.conversationId,
    },
  });
  return { ok: true, id };
}

export async function updateMemorySettings(
  req: AuthedRequest,
  patch: Record<string, unknown>,
) {
  const current = await getMemorySettings();
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new SupportValidationError("Settings patch must be an object");
  }
  const sanitized: Record<string, unknown> = { ...patch };
  delete sanitized.erasureRequests;
  const next = mergeObject(
    current as unknown as Record<string, unknown>,
    sanitized,
  ) as unknown as MemorySettingsShape;
  const retention = next.retention;
  const checks: [number, number, number, string][] = [
    [retention.sessionDays, 1, 365, "sessionDays"],
    [retention.persistentDays, 1, 3650, "persistentDays"],
    [retention.toolLogDays, 1, 3650, "toolLogDays"],
    [retention.escalationDays, 1, 3650, "escalationDays"],
    [retention.evalMonths, 1, 120, "evalMonths"],
    [next.limits.maxMemoriesPerCustomer, 1, 1000, "maxMemoriesPerCustomer"],
    [next.limits.contextTokenBudget, 128, 32_768, "contextTokenBudget"],
  ];
  for (const [value, min, max, field] of checks) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new SupportValidationError(`${field} must be a number`);
    }
    if (value < min || value > max) {
      throw new SupportValidationError(`${field} must be between ${min} and ${max}`);
    }
    if (field !== "contextTokenBudget" && field !== "maxMemoriesPerCustomer") {
      // keep values integral
      (retention as unknown as Record<string, number>)[field] = Math.round(value);
    }
  }
  next.limits.maxMemoriesPerCustomer = Math.round(next.limits.maxMemoriesPerCustomer);
  next.limits.contextTokenBudget = Math.round(next.limits.contextTokenBudget);
  const boolGroups: [Record<string, boolean>, string[]][] = [
    [
      next.toggles as unknown as Record<string, boolean>,
      ["rememberContext", "rememberResolved", "learnTone", "crossSessionSummary"],
    ],
    [
      next.privacy as unknown as Record<string, boolean>,
      ["exposeContext", "honourErasure", "blockSensitive", "requireReview"],
    ],
  ];
  for (const [group, keys] of boolGroups) {
    for (const key of keys) {
      if (typeof group[key] !== "boolean") {
        throw new SupportValidationError(`${key} must be a boolean`);
      }
    }
  }
  await setSetting("memory.settings", "memory", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_SETTINGS_UPDATED",
    entityType: "AiSetting",
    entityId: "memory.settings",
    action: "memory.settings.update",
    metadata: { keys: Object.keys(sanitized) },
    previousState: current as unknown as Record<string, unknown>,
    newState: next as unknown as Record<string, unknown>,
  });
  return { settings: next };
}

export async function requestMemoryErasure(
  req: AuthedRequest,
  input: {
    userId?: string;
    conversationId?: string;
    scope?: string;
    reason?: string;
  },
) {
  const user = requireUser(req);
  if (!input.userId && !input.conversationId) {
    throw new SupportValidationError("Provide a userId or conversationId to erase");
  }
  let customerName = "Customer";
  let userId = input.userId?.trim() || null;
  let conversationId = input.conversationId?.trim() || null;
  if (conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, type: "SUPPORT" },
      select: {
        id: true,
        creatorId: true,
        creator: {
          select: { email: true, displayName: true, firstName: true, lastName: true },
        },
      },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
    userId = userId ?? conversation.creatorId;
    customerName = displayNameOf(conversation.creator);
  }
  if (userId) {
    const customer = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, displayName: true, firstName: true, lastName: true },
    });
    if (!customer) throw new SupportNotFoundError("Customer not found");
    customerName = displayNameOf(customer);
  }
  const scope = input.scope?.trim().slice(0, 80) || "All memory";
  const deleted = await prisma.aiMemoryRecord.deleteMany({
    where: {
      ...(userId ? { userId } : {}),
      ...(conversationId ? { conversationId } : {}),
    },
  });
  // Invocation telemetry can contain the member's question and an answer
  // excerpt. It is not surfaced as "memory", but an erasure request must not
  // leave that copy behind until the retention window expires.
  const telemetryDeleted = await prisma.aiInvocation.deleteMany({
    where: {
      ...(userId ? { userId } : {}),
      ...(conversationId ? { conversationId } : {}),
    },
  });
  const settings = await getMemorySettings();
  const request = {
    id: `ER-${Date.now().toString(36).toUpperCase()}`,
    customer: customerName,
    userId,
    conversationId,
    scope,
    reason: input.reason?.trim().slice(0, 300) || null,
    status: "completed",
    recordsRemoved: deleted.count,
    telemetryRemoved: telemetryDeleted.count,
    requestedAt: new Date().toISOString(),
    requestedBy: user.id,
  };
  const erasureRequests = [request, ...(settings.erasureRequests ?? [])].slice(0, 100);
  const next = { ...settings, erasureRequests };
  await setSetting("memory.settings", "memory", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_MEMORY_ERASED",
    entityType: "AiMemoryRecord",
    entityId: request.id,
    action: "memory.erase",
    metadata: {
      requestId: request.id,
      userId,
      conversationId,
      scope,
      recordsRemoved: deleted.count,
      telemetryRemoved: telemetryDeleted.count,
    },
  });
  return {
    request,
    recordsRemoved: deleted.count,
    telemetryRemoved: telemetryDeleted.count,
    erasureRequests,
  };
}

export async function exportMemoryCsv() {
  const { records } = await getMemoryOverview();
  const lines = ["id,customer,type,key,value,source,updated,active,expiresAt"];
  for (const record of records) {
    lines.push(
      [
        record.id,
        record.customer,
        record.type,
        record.key,
        record.value,
        record.source,
        record.updatedAt,
        record.isActive,
        record.expiresAt ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return {
    filename: `ai-support-memory-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: lines.join("\n"),
  };
}
