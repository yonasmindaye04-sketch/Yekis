// === IMPORTS ===
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { auditAction, durationLabel, relativeTime, userDisplayName } from "./helpers.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  CONVERSATION_CHANNELS,
  CONVERSATION_PRIORITIES,
  CONVERSATION_STATUSES,
  MS_PER_MINUTE,
  ensureConversationMeta,
  initialsFor,
  deriveSentiment,
  companyFromEmail,
  listSupportTeam,
  loadAgentIdentity,
  pctOrZero,
  truncate,
  relativeTimeLabel,
  type ConversationChannel,
  type ConversationPriority,
  type ConversationStatus,
  type TeamMemberView,
} from "./shared.js";
import { supportSla } from "../sla/sla.service.js";
import { listAgentTools } from "../agent/registry.js";
import {
  ConversationAccessError,
  ConversationNotFoundError,
  assignConversationToStaff,
  sendMessage,
  setConversationStatus,
} from "../chat/chat.service.js";

const CREATOR_SELECT = {
  id: true,
  email: true,
  role: true,
  displayName: true,
  firstName: true,
  lastName: true,
  emailVerified: true,
  avatarUrl: true,
  cachedKycTier: true,
  lastActiveAt: true,
} satisfies Prisma.UserSelect;

const ASSIGNEE_SELECT = {
  id: true,
  email: true,
  staffRole: true,
  displayName: true,
  firstName: true,
  lastName: true,
} satisfies Prisma.UserSelect;

export const LIST_INCLUDE = {
  creator: { select: CREATOR_SELECT },
  assignedStaff: { select: ASSIGNEE_SELECT },
  messages: {
    orderBy: { createdAt: "desc" },
    take: 1,
    include: {
      sender: {
        select: { id: true, email: true, role: true, staffRole: true, displayName: true, firstName: true, lastName: true },
      },
    },
  },
} satisfies Prisma.ConversationInclude;

export type ConversationWithList = Prisma.ConversationGetPayload<{
  include: typeof LIST_INCLUDE;
}>;

export function statusToMeta(status: ConversationStatus): string {
  return status.toUpperCase();
}

export function metaToStatus(
  meta: { status: string; resolvedAt?: Date | null } | null | undefined,
  conversation: { status: string; resolvedAt?: Date | null },
): ConversationStatus {
  const raw = (meta?.status ?? (conversation.status === "CLOSED" ? "RESOLVED" : "OPEN")).toLowerCase();
  if (raw === "open" || raw === "pending" || raw === "escalated" || raw === "resolved") {
    return raw;
  }
  return conversation.status === "CLOSED" ? "resolved" : "open";
}

export interface MessageView {
  id: string;
  role: "customer" | "ai" | "agent" | "note" | "system";
  body: string;
  time: string;
  timeLabel: string;
  author?: string;
  internal?: boolean;
  sources: { title: string; score: number; excerpt: string }[];
  tools: { name: string; status: "ok" | "error" | "running"; result: string; ms: number }[];
}

export function mapMessage(
  message: {
    id: string;
    body: string;
    createdAt: Date;
    origin: string;
    senderId: string;
    attachmentUrl?: string | null;
    sender?: {
      id: string;
      email?: string;
      role?: string;
      staffRole?: string | null;
      displayName?: string | null;
      firstName?: string | null;
      lastName?: string | null;
    } | null;
  },
  creatorId: string,
): MessageView {
  let role: MessageView["role"];
  if (message.origin === "STAFF_INTERNAL") role = "note";
  else if (message.origin === "AI") role = "ai";
  else if (message.senderId === creatorId) role = "customer";
  else if (message.sender?.staffRole) role = "agent";
  else if (message.sender?.role === "CLIENT" || message.sender?.role === "FREELANCER") role = "customer";
  else role = "system";

  const author = message.sender
    ? userDisplayName(message.sender)
    : role === "customer"
      ? "Customer"
      : "System";

  return {
    id: message.id,
    role,
    body: message.attachmentUrl
      ? `${message.body}\n[attachment] ${message.attachmentUrl}`
      : message.body,
    time: message.createdAt.toISOString(),
    timeLabel: message.createdAt.toISOString(),
    author,
    internal: role === "note",
    sources: [],
    tools: [],
  };
}

export interface ConversationView {
  id: string;
  customer: string;
  email: string;
  initials: string;
  subject: string;
  preview: string;
  status: ConversationStatus;
  priority: ConversationPriority;
  channel: ConversationChannel;
  updatedAt: string;
  createdAt: string;
  unread: number;
  assignee: string | null;
  assigneeId: string | null;
  sentiment: "positive" | "neutral" | "negative";
  sentimentScore: number;
  resolvedBy: "ai" | "human" | "none";
  messages: MessageView[];
  messageCount: number;
  tags: string[];
  company: string | null;
  plan: string | null;
  verified: boolean;
  escalationReason: string | null;
  escalatedAt: string | null;
  resolvedAt: string | null;
  slaDue: string | null;
  aiEnabled: boolean;
}

function customerName(
  creator: ConversationWithList["creator"],
  contactEmail: string | null,
): string {
  const display = userDisplayName(creator);
  if (creator.email.endsWith("@guest.invalid")) {
    return contactEmail || display || "Guest visitor";
  }
  return display;
}

function customerEmail(
  creator: { email: string },
  contactEmail: string | null,
): string {
  return creator.email.endsWith("@guest.invalid")
    ? contactEmail || "Guest visitor"
    : creator.email;
}

export function mapConversation(
  conversation: ConversationWithList,
  meta: {
    status: string;
    priority: string;
    channel: string;
    topic: string | null;
    tags: string[];
    aiEnabled: boolean;
    resolutionSource: string | null;
    escalationReason: string | null;
    escalatedAt: Date | null;
    resolvedAt: Date | null;
    summary: string | null;
  },
  currentStaffId: string,
  unread: number,
): ConversationView {
  const customer = customerName(conversation.creator, conversation.contactEmail);
  const email = customerEmail(conversation.creator, conversation.contactEmail);
  const last = conversation.messages[0];
  const preview = last ? truncate(last.body, 160) : "No messages yet";
  const sentiment = deriveSentiment(last?.body ?? conversation.subject);
  const metaStatus = metaToStatus(meta, conversation);
  const priorityRaw = meta.priority.toLowerCase();
  const priority = (CONVERSATION_PRIORITIES as string[]).includes(priorityRaw)
    ? (priorityRaw as ConversationPriority)
    : "normal";
  const channelRaw = meta.channel.toLowerCase();
  const channel = (CONVERSATION_CHANNELS as string[]).includes(channelRaw)
    ? (channelRaw as ConversationChannel)
    : "chat";
  const sla = supportSla({
    createdAt: conversation.createdAt,
    firstRespondedAt: conversation.firstRespondedAt,
    resolvedAt: conversation.resolvedAt,
  });
  return {
    id: conversation.id,
    customer,
    email,
    initials: initialsFor(customer),
    subject: conversation.subject,
    preview,
    status: metaStatus,
    priority,
    channel,
    updatedAt: conversation.updatedAt.toISOString(),
    createdAt: conversation.createdAt.toISOString(),
    unread,
    assignee: conversation.assignedStaff
      ? userDisplayName(conversation.assignedStaff)
      : null,
    assigneeId: conversation.assignedStaffId,
    sentiment: sentiment.sentiment,
    sentimentScore: sentiment.score,
    resolvedBy:
      meta.resolutionSource === "AI"
        ? "ai"
        : meta.resolutionSource === "HUMAN"
          ? "human"
          : "none",
    messages: last
      ? [mapMessage(last, conversation.creatorId)]
      : [],
    messageCount: 0,
    tags: meta.tags ?? [],
    company: companyFromEmail(email),
    plan: conversation.creator.cachedKycTier ?? null,
    verified: Boolean(conversation.creator.emailVerified),
    escalationReason: meta.escalationReason,
    escalatedAt: meta.escalatedAt ? meta.escalatedAt.toISOString() : null,
    resolvedAt: meta.resolvedAt
      ? meta.resolvedAt.toISOString()
      : conversation.resolvedAt
        ? conversation.resolvedAt.toISOString()
        : null,
    slaDue: conversation.status === "CLOSED" ? null : sla.resolution.dueAt,
    aiEnabled: meta.aiEnabled,
  };
}

async function unreadFor(
  conversation: { id: string; creatorId: string },
  currentStaffId: string,
): Promise<number> {
  const participant = await prisma.conversationParticipant.findUnique({
    where: {
      conversationId_userId: {
        conversationId: conversation.id,
        userId: currentStaffId,
      },
    },
    select: { lastReadAt: true },
  });
  let since = participant?.lastReadAt ?? null;
  if (!since) {
    const lastStaff = await prisma.chatMessage.findFirst({
      where: {
        conversationId: conversation.id,
        sender: { staffRole: { not: null } },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    since = lastStaff?.createdAt ?? null;
  }
  const count = await prisma.chatMessage.count({
    where: {
      conversationId: conversation.id,
      senderId: conversation.creatorId,
      ...(since ? { createdAt: { gt: since } } : {}),
    },
  });
  return Math.min(count, 99);
}

async function metaMapFor(conversationIds: string[]) {
  if (conversationIds.length === 0) return new Map<string, Awaited<ReturnType<typeof prisma.aiConversationMeta.findMany>>[number]>();
  const rows = await prisma.aiConversationMeta.findMany({
    where: { conversationId: { in: conversationIds } },
  });
  return new Map(rows.map((row) => [row.conversationId, row]));
}

const DEFAULT_META = {
  status: "OPEN",
  priority: "normal",
  channel: "chat",
  topic: null,
  tags: [] as string[],
  aiEnabled: true,
  resolutionSource: null as string | null,
  escalationReason: null as string | null,
  escalatedAt: null as Date | null,
  resolvedAt: null as Date | null,
  summary: null as string | null,
};

export async function listConversations(params: {
  req: AuthedRequest;
  status?: string;
  q?: string;
  assignment?: string;
  sort?: string;
  page?: number;
  limit?: number;
}) {
  await ensureConversationMeta();
  const statusRaw = (params.status ?? "all").toLowerCase();
  const statusFilter = (CONVERSATION_STATUSES as string[]).includes(statusRaw)
    ? (statusRaw as ConversationStatus)
    : null;
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.max(1, Math.min(100, params.limit ?? 50));
  const q = params.q?.trim() ?? "";
  const assignment = params.assignment?.toLowerCase();
  const currentStaffId = params.req.user!.id;

  const [allMetas, staffRoleRow] = await Promise.all([
    prisma.aiConversationMeta.findMany({
      select: { conversationId: true, status: true },
    }),
    prisma.user.findUnique({
      where: { id: currentStaffId },
      select: { staffRole: true },
    }),
  ]);
  const isFullStaff = ["ADMIN", "SUPER_ADMIN", "SUPPORT", "OPERATIONS_ADMIN", "COMPLIANCE_ADMIN", "COMPLIANCE_OFFICER"].includes(
    staffRoleRow?.staffRole ?? "",
  );
  const metaStatusById = new Map(allMetas.map((row) => [row.conversationId, row.status]));

  const where: Prisma.ConversationWhereInput = { type: "SUPPORT" };
  const and: Prisma.ConversationWhereInput[] = [];
  if (q) {
    and.push({
      OR: [
        { subject: { contains: q, mode: "insensitive" } },
        { contactEmail: { contains: q, mode: "insensitive" } },
        { creator: { email: { contains: q, mode: "insensitive" } } },
        { creator: { firstName: { contains: q, mode: "insensitive" } } },
        { creator: { lastName: { contains: q, mode: "insensitive" } } },
        { creator: { displayName: { contains: q, mode: "insensitive" } } },
      ],
    });
  }
  if (assignment === "mine") and.push({ assignedStaffId: currentStaffId });
  else if (assignment === "unassigned") and.push({ assignedStaffId: null });
  if (!isFullStaff && assignment !== "mine") {
    // Non full-access staff only see tickets they are assigned to.
    and.push({ assignedStaffId: currentStaffId });
  }
  if (and.length > 0) where.AND = and;

  const conversations = await prisma.conversation.findMany({
    where,
    include: LIST_INCLUDE,
    orderBy:
      params.sort === "oldest"
        ? { updatedAt: "asc" }
        : params.sort === "waiting"
          ? { createdAt: "asc" }
          : { updatedAt: "desc" },
  });

  // Counts are global (over all SUPPORT conversations) so the filter chips
  // stay stable while a status filter is active.
  const counts: Record<ConversationStatus | "all", number> = {
    all: conversations.length,
    open: 0,
    pending: 0,
    escalated: 0,
    resolved: 0,
  };
  void metaStatusById;

  const allConversationsForCount = await prisma.conversation.findMany({
    where: { type: "SUPPORT" },
    select: { id: true, status: true },
  });
  const allMetaRows = await prisma.aiConversationMeta.findMany({
    select: { conversationId: true, status: true },
  });
  const countStatusMap = new Map(allMetaRows.map((row) => [row.conversationId, row.status]));
  for (const conversation of allConversationsForCount) {
    const raw = (countStatusMap.get(conversation.id) ?? (conversation.status === "CLOSED" ? "RESOLVED" : "OPEN")).toLowerCase();
    if (raw === "open" || raw === "pending" || raw === "escalated" || raw === "resolved") {
      counts[raw] += 1;
    }
  }
  counts.all = allConversationsForCount.length;

  let filtered = conversations;
  if (statusFilter) {
    filtered = conversations.filter((conversation) => {
      const raw = (metaStatusById.get(conversation.id) ?? (conversation.status === "CLOSED" ? "RESOLVED" : "OPEN")).toLowerCase();
      return raw === statusFilter && conversation.status === (statusFilter === "resolved" ? "CLOSED" : "OPEN");
    });
  }

  const total = filtered.length;
  const pageRows = filtered.slice((page - 1) * limit, page * limit);
  const metas = await metaMapFor(pageRows.map((row) => row.id));
  const items: ConversationView[] = [];
  for (const conversation of pageRows) {
    const meta = metas.get(conversation.id) ?? DEFAULT_META;
    const unread = await unreadFor(conversation, currentStaffId);
    const view = mapConversation(conversation, meta, currentStaffId, unread);
    const messageCount = await prisma.chatMessage.count({
      where: { conversationId: conversation.id },
    });
    view.messageCount = messageCount;
    items.push(view);
  }

  return { items, total, page, pageSize: limit, counts };
}

export async function getConversationDetail(params: {
  req: AuthedRequest;
  conversationId: string;
}) {
  await ensureConversationMeta();
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    include: LIST_INCLUDE,
  });
  if (!conversation || conversation.type !== "SUPPORT") {
    throw new SupportNotFoundError("Conversation not found");
  }
  const meta =
    (await prisma.aiConversationMeta.findUnique({
      where: { conversationId: conversation.id },
    })) ?? DEFAULT_META;

  const rawMessages = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id },
    include: {
      sender: {
        select: {
          id: true,
          email: true,
          role: true,
          staffRole: true,
          displayName: true,
          firstName: true,
          lastName: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 300,
  });
  const toolExecutions = await prisma.aiToolExecution.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const tools = toolExecutions.map((execution) => ({
    name: execution.toolName,
    status:
      execution.status === "success"
        ? ("ok" as const)
        : execution.status === "running"
          ? ("running" as const)
          : ("error" as const),
    result: execution.error ?? truncate(JSON.stringify(execution.output ?? {}), 120),
    ms: execution.latencyMs,
  }));

  const messages = rawMessages.map((message) => {
    const mapped = mapMessage(message, conversation.creatorId);
    if (mapped.role === "ai" || mapped.role === "agent") {
      mapped.tools = tools.slice(0, 4);
    }
    return mapped;
  });
  const invocations = await prisma.aiInvocation.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { sources: true, confidence: true, createdAt: true },
  });
  const sources = invocations.flatMap((invocation) =>
    (invocation.sources ?? []).map((id) => ({
      title: id,
      score: invocation.confidence === "HIGH" ? 0.92 : invocation.confidence === "MEDIUM" ? 0.7 : 0.45,
      excerpt: "",
    })),
  );

  const unread = await unreadFor(conversation, params.req.user!.id);
  const view = mapConversation(conversation, meta, params.req.user!.id, unread);
  view.messageCount = rawMessages.length;
  view.messages = messages;
  if (messages.length > 0) {
    const last = messages[messages.length - 1]!;
    if (sources.length > 0 && (last.role === "ai" || last.role === "agent")) {
      last.sources = sources;
    }
  }

  const assignees = await listSupportTeam();

  // Reading a conversation marks it read for the staff member.
  try {
    await prisma.conversationParticipant.upsert({
      where: {
        conversationId_userId: {
          conversationId: conversation.id,
          userId: params.req.user!.id,
        },
      },
      create: {
        conversationId: conversation.id,
        userId: params.req.user!.id,
        lastReadAt: new Date(),
      },
      update: { lastReadAt: new Date() },
    });
  } catch (err) {
    logger.debug({ err }, "ai-support: could not update read cursor");
  }

  return {
    conversation: view,
    messages,
    assignees,
    // Only code-registered read-only capabilities appear here. A stored
    // AiToolSetting row grants nothing.
    tools: listAgentTools().map((tool) => ({
      id: `registry:${tool.name}`,
      name: tool.name,
      displayName: tool.displayName,
      category: tool.category,
      description: tool.description,
      scope: tool.scope,
      enabled: true,
      requireApproval: false,
      readOnly: tool.readOnly,
      updatedAt: new Date(0).toISOString(),
      calls: 0,
      success: 0,
      avgMs: 0,
    })),
    sla: supportSla(conversation),
  };
}

function handleChatError(err: unknown): never {
  if (err instanceof ConversationNotFoundError) {
    throw new SupportNotFoundError("Conversation not found");
  }
  if (err instanceof ConversationAccessError) {
    throw new SupportNotFoundError("Conversation not accessible");
  }
  throw err;
}

export async function sendStaffReply(params: {
  req: AuthedRequest;
  conversationId: string;
  body: string;
  internal?: boolean;
}) {
  try {
    await ensureConversationMeta(params.conversationId);
    const created = await sendMessage({
      conversationId: params.conversationId,
      userId: params.req.user!.id,
      body: params.body,
      internal: Boolean(params.internal),
    });
    const conversation = await prisma.conversation.findUnique({
      where: { id: params.conversationId },
      select: { creatorId: true },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
    const metaUpdate =
      !params.internal
        ? { lastAiReplyAt: new Date(), ...(await reopenedStatusUpdate(params.conversationId)) }
        : {};
    if (Object.keys(metaUpdate).length > 0) {
      await prisma.aiConversationMeta.update({
        where: { conversationId: params.conversationId },
        data: metaUpdate,
      });
    }
    await auditAction(params.req, {
      eventType: params.internal ? "AI_SUPPORT_NOTE_ADDED" : "AI_SUPPORT_REPLY_SENT",
      entityType: "Conversation",
      entityId: params.conversationId,
      action: params.internal ? "support.note" : "support.reply",
      metadata: { messageId: created.id, internal: Boolean(params.internal) },
    });
    return mapMessage(created, conversation.creatorId);
  } catch (err) {
    handleChatError(err);
  }
}

async function reopenedStatusUpdate(
  conversationId: string,
): Promise<{ status?: string }> {
  const meta = await prisma.aiConversationMeta.findUnique({
    where: { conversationId },
    select: { status: true },
  });
  if (meta && meta.status === "PENDING") return { status: "OPEN" };
  return {};
}

export async function updateConversationStatus(params: {
  req: AuthedRequest;
  conversationId: string;
  status: ConversationStatus;
  reason?: string;
}) {
  await ensureConversationMeta(params.conversationId);
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    select: { id: true, type: true, status: true },
  });
  if (!conversation || conversation.type !== "SUPPORT") {
    throw new SupportNotFoundError("Conversation not found");
  }
  const now = new Date();
  const status = params.status;
  const metaData: Prisma.AiConversationMetaUpdateInput = { status: statusToMeta(status) };
  if (status === "resolved") {
    metaData.resolvedAt = now;
    metaData.resolutionSource = "HUMAN";
    await setConversationStatus({ conversationId: params.conversationId, status: "CLOSED" });
  } else {
    if (status === "escalated") {
      metaData.escalatedAt = now;
      metaData.escalationReason = params.reason?.trim() || undefined;
    }
    if (conversation.status === "CLOSED") {
      await setConversationStatus({ conversationId: params.conversationId, status: "OPEN" });
    }
  }
  if (status === "escalated" && params.reason?.trim()) {
    metaData.escalationReason = params.reason.trim();
  }
  const meta = await prisma.aiConversationMeta.update({
    where: { conversationId: params.conversationId },
    data: metaData,
  });
  await auditAction(params.req, {
    eventType:
      status === "resolved"
        ? "AI_SUPPORT_CONVERSATION_RESOLVED"
        : status === "escalated"
          ? "AI_SUPPORT_CONVERSATION_ESCALATED"
          : "AI_SUPPORT_CONVERSATION_STATUS_CHANGED",
    entityType: "Conversation",
    entityId: params.conversationId,
    action: `support.status.${status}`,
    metadata: { status, reason: params.reason ?? null },
    previousState: { status: conversation.status },
    newState: { status, metaStatus: meta.status },
  });
  return getConversationDetail({ req: params.req, conversationId: params.conversationId });
}

export async function assignConversation(params: {
  req: AuthedRequest;
  conversationId: string;
  staffId: string | null;
}) {
  await ensureConversationMeta(params.conversationId);
  const previous = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    select: { id: true, type: true, assignedStaffId: true },
  });
  if (!previous || previous.type !== "SUPPORT") {
    throw new SupportNotFoundError("Conversation not found");
  }
  if (params.staffId) {
    try {
      await assignConversationToStaff({
        conversationId: params.conversationId,
        staffId: params.staffId,
      });
    } catch (err) {
      handleChatError(err);
    }
  } else {
    await prisma.conversation.update({
      where: { id: params.conversationId },
      data: { assignedStaffId: null },
    });
  }
  await auditAction(params.req, {
    eventType: "AI_SUPPORT_CONVERSATION_ASSIGNED",
    entityType: "Conversation",
    entityId: params.conversationId,
    action: params.staffId ? "support.assign" : "support.unassign",
    metadata: { staffId: params.staffId },
    previousState: { assignedStaffId: previous.assignedStaffId },
    newState: { assignedStaffId: params.staffId },
  });
  return getConversationDetail({ req: params.req, conversationId: params.conversationId });
}

export async function updateConversationMeta(params: {
  req: AuthedRequest;
  conversationId: string;
  patch: {
    priority?: ConversationPriority;
    tags?: string[];
    topic?: string | null;
    channel?: ConversationChannel;
    aiEnabled?: boolean;
    summary?: string | null;
  };
}) {
  await ensureConversationMeta(params.conversationId);
  const previous = await prisma.aiConversationMeta.findUnique({
    where: { conversationId: params.conversationId },
  });
  if (!previous) throw new SupportNotFoundError("Conversation not found");
  const data: Prisma.AiConversationMetaUpdateInput = {};
  if (params.patch.priority !== undefined) {
    if (!(CONVERSATION_PRIORITIES as string[]).includes(params.patch.priority)) {
      throw new SupportValidationError("Invalid priority");
    }
    data.priority = params.patch.priority;
  }
  if (params.patch.tags !== undefined) {
    data.tags = params.patch.tags.map((tag) => tag.trim()).filter(Boolean).slice(0, 20);
  }
  if (params.patch.topic !== undefined) data.topic = params.patch.topic;
  if (params.patch.channel !== undefined) {
    if (!(CONVERSATION_CHANNELS as string[]).includes(params.patch.channel)) {
      throw new SupportValidationError("Invalid channel");
    }
    data.channel = params.patch.channel;
  }
  if (params.patch.aiEnabled !== undefined) data.aiEnabled = params.patch.aiEnabled;
  if (params.patch.summary !== undefined) data.summary = params.patch.summary;
  const meta = await prisma.aiConversationMeta.update({
    where: { conversationId: params.conversationId },
    data,
  });
  await auditAction(params.req, {
    eventType: "AI_SUPPORT_CONVERSATION_UPDATED",
    entityType: "Conversation",
    entityId: params.conversationId,
    action: "support.meta.update",
    metadata: params.patch as Record<string, unknown>,
    previousState: {
      priority: previous.priority,
      tags: previous.tags,
      topic: previous.topic,
      channel: previous.channel,
      aiEnabled: previous.aiEnabled,
    },
    newState: { priority: meta.priority, tags: meta.tags, topic: meta.topic, channel: meta.channel, aiEnabled: meta.aiEnabled },
  });
  return getConversationDetail({ req: params.req, conversationId: params.conversationId });
}

// === HANDOFF ===

export interface HandoffItem {
  id: string;
  conversationId: string;
  customer: string;
  company: string | null;
  reason: string;
  category: string;
  priority: ConversationPriority;
  age: string;
  waiting: string;
  sla: string;
  slaMinutes: number;
  slaBreached: boolean;
  summary: string;
  aiActions: string[];
  aiActionDetails: { name: string; status: "ok" | "error" | "running"; latencyMs: number }[];
  unverified: boolean;
  status: ConversationStatus;
  assignedTo: string | null;
  assignedStaffId: string | null;
  createdAt: string;
  updatedAt: string;
  escalatedAt: string | null;
  resolvedAt: string | null;
  resolutionSource: string | null;
  tags: string[];
  subject: string;
  timeline: { title: string; meta: string; tone: string; at: string }[];
}

const PRIORITY_ORDER: Record<string, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

async function buildHandoffItem(
  conversation: ConversationWithList,
  meta: Awaited<ReturnType<typeof prisma.aiConversationMeta.findUnique>>,
  toolRows: { toolName: string; status: string; latencyMs: number }[],
  now: Date,
  latestCustomerMessage?: string,
): Promise<HandoffItem> {
  const effectiveMeta = meta ?? DEFAULT_META;
  const customer = customerName(conversation.creator, conversation.contactEmail);
  const email = customerEmail(conversation.creator, conversation.contactEmail);
  const slaState = supportSla(conversation, now);
  const remaining = slaState.resolution.remainingMinutes;
  const priorityRaw = effectiveMeta.priority.toLowerCase();
  const priority = (CONVERSATION_PRIORITIES as string[]).includes(priorityRaw)
    ? (priorityRaw as ConversationPriority)
    : "normal";
  const status = metaToStatus(effectiveMeta, conversation);
  const startedAt = effectiveMeta.escalatedAt ?? conversation.createdAt;
  const waitingMinutes = Math.max(0, Math.round((now.getTime() - startedAt.getTime()) / MS_PER_MINUTE));
  const ageMinutes = Math.max(0, Math.round((now.getTime() - conversation.createdAt.getTime()) / MS_PER_MINUTE));
  const summaryText =
    effectiveMeta.summary?.trim() ||
    latestCustomerMessage ||
    conversation.subject;
  const failedTool = toolRows.some((row) => row.status !== "success");
  return {
    id: conversation.id,
    conversationId: conversation.id,
    customer,
    company: companyFromEmail(email),
    reason: effectiveMeta.escalationReason?.trim() || conversation.subject,
    category: effectiveMeta.topic?.trim() || "General",
    priority,
    age: durationLabel(ageMinutes * 60),
    waiting: durationLabel(waitingMinutes * 60),
    sla: remaining < 0 ? "Breached" : durationLabel(remaining * 60),
    slaMinutes: remaining,
    slaBreached: remaining < 0,
    summary: summaryText,
    aiActions: toolRows.map((row) => row.toolName),
    aiActionDetails: toolRows.map((row) => ({
      name: row.toolName,
      status:
        row.status === "success"
          ? ("ok" as const)
          : row.status === "running"
            ? ("running" as const)
            : ("error" as const),
      latencyMs: row.latencyMs,
    })),
    unverified: failedTool || !conversation.creator.emailVerified,
    status,
    assignedTo: conversation.assignedStaff
      ? userDisplayName(conversation.assignedStaff)
      : null,
    assignedStaffId: conversation.assignedStaffId ?? null,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
    escalatedAt: effectiveMeta.escalatedAt ? effectiveMeta.escalatedAt.toISOString() : null,
    resolvedAt: effectiveMeta.resolvedAt
      ? effectiveMeta.resolvedAt.toISOString()
      : conversation.resolvedAt
        ? conversation.resolvedAt.toISOString()
        : null,
    resolutionSource: effectiveMeta.resolutionSource,
    tags: effectiveMeta.tags ?? [],
    subject: conversation.subject,
    timeline: [
      {
        title: "Customer opened the conversation",
        meta: `${relativeTime(conversation.createdAt, now)} · ${conversation.subject}`,
        tone: "neutral",
        at: conversation.createdAt.toISOString(),
      },
      {
        title: "AI agent engaged",
        meta: toolRows.length > 0 ? `${toolRows.length} tool calls recorded` : "Answered from the knowledge base",
        tone: "accent",
        at: conversation.createdAt.toISOString(),
      },
      ...(effectiveMeta.escalatedAt
        ? [
            {
              title: "Escalated to human review",
              meta: effectiveMeta.escalationReason?.trim() || "Escalated from the AI Support Center",
              tone: "danger",
              at: effectiveMeta.escalatedAt.toISOString(),
            },
          ]
        : []),
      ...(conversation.assignedStaff
        ? [
            {
              title: `Assigned to ${userDisplayName(conversation.assignedStaff)}`,
              meta: conversation.updatedAt.toISOString(),
              tone: "success",
              at: conversation.updatedAt.toISOString(),
            },
          ]
        : []),
      ...(status === "resolved"
        ? [
            {
              title: "Resolved by a human agent",
              meta: effectiveMeta.resolvedAt
                ? relativeTime(effectiveMeta.resolvedAt, now)
                : relativeTime(conversation.updatedAt, now),
              tone: "success",
              at: (effectiveMeta.resolvedAt ?? conversation.updatedAt).toISOString(),
            },
          ]
        : []),
    ],
  };
}

export async function listHandoff(params: {
  req: AuthedRequest;
  tab?: string;
  q?: string;
}) {
  await ensureConversationMeta();
  const now = new Date();
  const tabRaw = (params.tab ?? "pending").toLowerCase();
  const tab = tabRaw === "assigned" || tabRaw === "resolved" ? tabRaw : "pending";
  const q = params.q?.trim().toLowerCase() ?? "";

  const allMetas = await prisma.aiConversationMeta.findMany();
  const metaByConversation = new Map(allMetas.map((row) => [row.conversationId, row]));
  const escalatedIds = allMetas
    .filter((row) => row.status === "ESCALATED")
    .map((row) => row.conversationId);
  const resolvedIds = allMetas
    .filter((row) => row.status === "RESOLVED")
    .sort((a, b) => (b.resolvedAt?.getTime() ?? 0) - (a.resolvedAt?.getTime() ?? 0))
    .slice(0, 50)
    .map((row) => row.conversationId);

  const counts = {
    pending: 0,
    assigned: 0,
    resolved: resolvedIds.length,
  };
  for (const meta of allMetas) {
    if (meta.status !== "ESCALATED") continue;
    counts.pending += 1;
    if (meta.conversationId) {
      // assigned count computed after loading conversations
    }
  }

  const wantedIds =
    tab === "resolved" ? resolvedIds : escalatedIds;
  const conversations = wantedIds.length
    ? await prisma.conversation.findMany({
        where: { id: { in: wantedIds }, type: "SUPPORT" },
        include: LIST_INCLUDE,
      })
    : [];
  if (tab !== "resolved") {
    counts.assigned = conversations.filter((row) => Boolean(row.assignedStaffId)).length;
  }

  const conversationIds = conversations.map((row) => row.id);
  const toolRows = conversationIds.length
    ? await prisma.aiToolExecution.findMany({
        where: { conversationId: { in: conversationIds } },
        orderBy: { createdAt: "desc" },
        take: 200,
      })
    : [];
  const toolsByConversation = new Map<string, typeof toolRows>();
  for (const row of toolRows) {
    if (!row.conversationId) continue;
    const list = toolsByConversation.get(row.conversationId) ?? [];
    if (list.length < 8) list.push(row);
    toolsByConversation.set(row.conversationId, list);
  }

  const items: HandoffItem[] = [];
  for (const conversation of conversations) {
    const meta = metaByConversation.get(conversation.id) ?? null;
    const item = await buildHandoffItem(
      conversation,
      meta,
      toolsByConversation.get(conversation.id) ?? [],
      now,
      conversation.messages[0]?.body,
    );
    if (tab === "assigned" && !conversation.assignedStaffId) continue;
    const matchesQ =
      !q ||
      item.customer.toLowerCase().includes(q) ||
      (item.company ?? "").toLowerCase().includes(q) ||
      item.reason.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q);
    if (matchesQ) items.push(item);
  }
  items.sort((left, right) => {
    const priorityDelta =
      (PRIORITY_ORDER[left.priority] ?? 9) - (PRIORITY_ORDER[right.priority] ?? 9);
    if (priorityDelta !== 0) return priorityDelta;
    return (left.escalatedAt ?? left.createdAt).localeCompare(
      right.escalatedAt ?? right.createdAt,
    );
  });

  // Stats over all pending escalations.
  const allEscalations = escalatedIds.length
    ? await prisma.conversation.findMany({
        where: { id: { in: escalatedIds }, type: "SUPPORT" },
        include: LIST_INCLUDE,
      })
    : [];
  const waitMinutes: number[] = [];
  let breached = 0;
  for (const conversation of allEscalations) {
    const meta = metaByConversation.get(conversation.id);
    const start = meta?.escalatedAt ?? conversation.createdAt;
    waitMinutes.push(Math.max(0, (now.getTime() - start.getTime()) / MS_PER_MINUTE));
    if (supportSla(conversation, now).resolution.breached) breached += 1;
  }
  waitMinutes.sort((a, b) => a - b);
  const medianWait =
    waitMinutes.length === 0
      ? null
      : waitMinutes.length % 2 === 1
        ? Math.round(waitMinutes[(waitMinutes.length - 1) / 2]!)
        : Math.round((waitMinutes[waitMinutes.length / 2 - 1]! + waitMinutes[waitMinutes.length / 2]!) / 2);
  const team = await listSupportTeam(now);

  return {
    items,
    tab,
    counts,
    team: team.slice(0, 12),
    stats: {
      pending: counts.pending,
      assigned: counts.assigned,
      resolved: counts.resolved,
      medianWaitMinutes: medianWait,
      slaCompliancePct:
        allEscalations.length === 0 ? null : pctOrZero(allEscalations.length - breached, allEscalations.length),
      breached,
      onlineStaff: team.filter((member) => member.status === "online").length,
      totalStaff: team.length,
    },
    generatedAt: now.toISOString(),
  };
}

export async function getHandoffItem(
  conversationId: string,
  now = new Date(),
): Promise<HandoffItem> {
  await ensureConversationMeta(conversationId);
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: LIST_INCLUDE,
  });
  if (!conversation || conversation.type !== "SUPPORT") {
    throw new SupportNotFoundError("Conversation not found");
  }
  const meta = await prisma.aiConversationMeta.findUnique({
    where: { conversationId },
  });
  const toolRows = await prisma.aiToolExecution.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: 8,
  });
  return buildHandoffItem(
    conversation,
    meta,
    toolRows,
    now,
    conversation.messages[0]?.body,
  );
}

export async function claimNextEscalation(req: AuthedRequest) {
  await ensureConversationMeta();
  const pending = await prisma.aiConversationMeta.findMany({
    where: { status: "ESCALATED" },
    orderBy: { escalatedAt: "asc" },
    take: 100,
  });
  if (pending.length === 0) return { item: null, remaining: 0 };
  const conversations = await prisma.conversation.findMany({
    where: { id: { in: pending.map((row) => row.conversationId) }, type: "SUPPORT" },
    select: { id: true, assignedStaffId: true },
  });
  const byId = new Map(conversations.map((row) => [row.id, row]));
  const priorityByConversation = new Map(
    pending.map((row) => [row.conversationId, row.priority.toLowerCase()]),
  );
  const ordered = conversations
    .map((row) => row.id)
    .sort((left, right) => {
      const p = (PRIORITY_ORDER[priorityByConversation.get(left) ?? "normal"] ?? 9) -
        (PRIORITY_ORDER[priorityByConversation.get(right) ?? "normal"] ?? 9);
      if (p !== 0) return p;
      const leftMeta = pending.find((meta) => meta.conversationId === left);
      const rightMeta = pending.find((meta) => meta.conversationId === right);
      return (leftMeta?.escalatedAt?.getTime() ?? 0) - (rightMeta?.escalatedAt?.getTime() ?? 0);
    });
  const nextId = ordered.find((id) => {
    const row = byId.get(id);
    return row && (row.assignedStaffId === null || row.assignedStaffId === req.user!.id);
  });
  if (!nextId) return { item: null, remaining: pending.length };
  await assignConversationToStaff({ conversationId: nextId, staffId: req.user!.id });
  const meta = await prisma.aiConversationMeta.findUnique({ where: { conversationId: nextId } });
  if (meta && meta.status === "ESCALATED") {
    await prisma.aiConversationMeta.update({
      where: { conversationId: nextId },
      data: { updatedAt: new Date() },
    });
  }
  await auditAction(req, {
    eventType: "AI_SUPPORT_ESCALATION_CLAIMED",
    entityType: "Conversation",
    entityId: nextId,
    action: "handoff.claim_next",
    metadata: { staffId: req.user!.id },
  });
  return {
    item: await getHandoffItem(nextId),
    remaining: Math.max(0, pending.length - 1),
  };
}

export async function resolveEscalation(params: {
  req: AuthedRequest;
  conversationId: string;
  note?: string;
}) {
  await ensureConversationMeta(params.conversationId);
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    select: { id: true, type: true, status: true, assignedStaffId: true },
  });
  if (!conversation || conversation.type !== "SUPPORT") {
    throw new SupportNotFoundError("Conversation not found");
  }
  const now = new Date();
  if (conversation.status === "OPEN") {
    await setConversationStatus({ conversationId: params.conversationId, status: "CLOSED" });
  }
  const summary = params.note?.trim();
  await prisma.aiConversationMeta.update({
    where: { conversationId: params.conversationId },
    data: {
      status: "RESOLVED",
      resolutionSource: "HUMAN",
      resolvedAt: now,
      ...(summary ? { summary } : {}),
      ...(conversation.assignedStaffId ? {} : {}),
    },
  });
  if (!conversation.assignedStaffId) {
    try {
      await assignConversationToStaff({
        conversationId: params.conversationId,
        staffId: params.req.user!.id,
      });
    } catch (err) {
      logger.debug({ err }, "ai-support: could not assign resolver");
    }
  }
  if (summary) {
    try {
      await sendMessage({
        conversationId: params.conversationId,
        userId: params.req.user!.id,
        body: summary,
        internal: true,
      });
    } catch (err) {
      logger.debug({ err }, "ai-support: could not store resolution note");
    }
  }
  await auditAction(params.req, {
    eventType: "AI_SUPPORT_ESCALATION_RESOLVED",
    entityType: "Conversation",
    entityId: params.conversationId,
    action: "handoff.resolve",
    metadata: { note: summary ?? null },
    previousState: { status: conversation.status },
    newState: { status: "RESOLVED", resolutionSource: "HUMAN" },
  });
  return {
    item: await getHandoffItem(params.conversationId, now),
    message: summary ? "Escalation resolved and note saved." : "Escalation resolved.",
  };
}

export async function addHandoffNote(params: {
  req: AuthedRequest;
  conversationId: string;
  note: string;
}) {
  const message = await sendStaffReply({
    req: params.req,
    conversationId: params.conversationId,
    body: params.note,
    internal: true,
  });
  await auditAction(params.req, {
    eventType: "AI_SUPPORT_HANDOFF_NOTE",
    entityType: "Conversation",
    entityId: params.conversationId,
    action: "handoff.note",
    metadata: { messageId: message.id },
  });
  return { message, item: await getHandoffItem(params.conversationId) };
}

// === SHELL ===

export async function getShellData(req: AuthedRequest) {
  await ensureConversationMeta();
  const now = new Date();
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const [agent, openConversations, metas, pendingApprovals, todayLogs, latestEscalations, latestVersions, recentDocs, recentFailedRuns, recentFailedTools] =
    await Promise.all([
      loadAgentIdentity(),
      prisma.conversation.count({ where: { type: "SUPPORT", status: "OPEN" } }),
      prisma.aiConversationMeta.findMany({
        select: { conversationId: true, status: true, escalatedAt: true, resolutionSource: true },
      }),
      prisma.aiApprovalRequest.findMany({
        where: { status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.auditLog.count({ where: { createdAt: { gte: startOfDay } } }),
      prisma.aiConversationMeta.findMany({
        where: { status: "ESCALATED" },
        orderBy: { escalatedAt: "desc" },
        take: 3,
      }),
      prisma.aiAgentConfigVersion.findMany({
        orderBy: { version: "desc" },
        take: 2,
      }),
      prisma.knowledgeDocument.findMany({
        where: { archivedAt: null },
        orderBy: { updatedAt: "desc" },
        take: 3,
      }),
      prisma.aiEvalRun.findMany({
        where: { passed: false, createdAt: { gte: new Date(now.getTime() - 86_400_000) } },
        orderBy: { createdAt: "desc" },
        take: 2,
      }),
      prisma.aiToolExecution.findMany({
        where: { status: { not: "success" }, createdAt: { gte: new Date(now.getTime() - 86_400_000) } },
        orderBy: { createdAt: "desc" },
        take: 2,
      }),
    ]);

  const pendingEscalations = metas.filter((row) => row.status === "ESCALATED").length;
  const pendingApprovalCount = await prisma.aiApprovalRequest.count({ where: { status: "PENDING" } });

  const notifications: {
    id: string;
    tone: "danger" | "warning" | "success" | "info";
    kind: "escalation" | "approval" | "eval" | "config" | "knowledge" | "tool";
    title: string;
    body: string;
    time: string;
    unread: boolean;
    route: string;
  }[] = [];

  for (const escalation of latestEscalations) {
    const conversation = await prisma.conversation.findUnique({
      where: { id: escalation.conversationId },
      include: { creator: { select: CREATOR_SELECT } },
    });
    if (!conversation) continue;
    const customer = customerName(conversation.creator, conversation.contactEmail);
    notifications.push({
      id: `esc-${escalation.id}`,
      tone: "danger",
      kind: "escalation",
      title: `Escalation waiting ${relativeTime(escalation.escalatedAt ?? conversation.updatedAt, now).replace(" ago", "")}`,
      body: `${customer} · ${escalation.escalationReason || conversation.subject}`,
      time: relativeTime(escalation.escalatedAt ?? conversation.updatedAt, now),
      unread: true,
      route: "handoff",
    });
  }
  for (const approval of pendingApprovals) {
    notifications.push({
      id: `apr-${approval.id}`,
      tone: "warning",
      kind: "approval",
      title: `Approval required: ${approval.action}`,
      body: approval.summary,
      time: relativeTime(approval.createdAt, now),
      unread: true,
      route: "security",
    });
  }
  for (const run of recentFailedRuns) {
    notifications.push({
      id: `eval-${run.id}`,
      tone: "warning",
      kind: "eval",
      title: "Evaluation scenario failed",
      body: `${run.suite} · ${truncate(run.failureReason || run.question, 90)}`,
      time: relativeTime(run.createdAt, now),
      unread: false,
      route: "testing",
    });
  }
  for (const version of latestVersions) {
    if (version.version <= 1) continue;
    notifications.push({
      id: `cfg-${version.id}`,
      tone: "success",
      kind: "config",
      title: `Agent configuration v${version.version} saved`,
      body: version.changeNote || `${agent.name} configuration updated`,
      time: relativeTime(version.createdAt, now),
      unread: false,
      route: "config",
    });
  }
  if (recentDocs.length > 0) {
    const doc = recentDocs[0]!;
    notifications.push({
      id: `kb-${doc.id}`,
      tone: "info",
      kind: "knowledge",
      title: `${recentDocs.length} recent document${recentDocs.length === 1 ? "" : "s"}`,
      body: `${doc.title} · ${doc.category || "Uncategorised"}`,
      time: relativeTime(doc.updatedAt, now),
      unread: false,
      route: "knowledge",
    });
  }
  for (const tool of recentFailedTools) {
    notifications.push({
      id: `tool-${tool.id}`,
      tone: "warning",
      kind: "tool",
      title: `Tool call failed: ${tool.toolName}`,
      body: truncate(tool.error || "Tool returned an error", 100),
      time: relativeTime(tool.createdAt, now),
      unread: false,
      route: "workflows",
    });
  }
  notifications.sort((left, right) => Number(right.unread) - Number(left.unread)).slice(0, 8);

  return {
    agent,
    counts: {
      openConversations,
      pendingEscalations,
      pendingApprovals: pendingApprovalCount,
      logsToday: todayLogs,
      knowledgeDocuments: await prisma.knowledgeDocument.count({ where: { archivedAt: null } }),
      workflows: await prisma.aiWorkflow.count(),
    },
    notifications,
    generatedAt: now.toISOString(),
  };
}
