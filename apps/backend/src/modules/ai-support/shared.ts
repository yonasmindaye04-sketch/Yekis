// === IMPORTS ===
import type { Request } from "express";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { getRuntimeAgentConfig } from "./runtime.js";
import { userDisplayName, staffRoleLabel, relativeTime } from "./helpers.js";

export class SupportNotFoundError extends Error {}
export class SupportValidationError extends Error {}
export class SupportForbiddenError extends Error {}

export type ConversationStatus = "open" | "pending" | "escalated" | "resolved";
export type ConversationPriority = "urgent" | "high" | "normal" | "low";
export type ConversationChannel = "chat" | "email" | "phone" | "api";

export const CONVERSATION_STATUSES: ConversationStatus[] = [
  "open",
  "pending",
  "escalated",
  "resolved",
];
export const CONVERSATION_PRIORITIES: ConversationPriority[] = [
  "urgent",
  "high",
  "normal",
  "low",
];
export const CONVERSATION_CHANNELS: ConversationChannel[] = [
  "chat",
  "email",
  "phone",
  "api",
];

export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;

/** Ensure every SUPPORT conversation has its AI-support metadata row. */
export async function ensureConversationMeta(conversationId?: string) {
  if (conversationId) {
    const existing = await prisma.aiConversationMeta.findUnique({
      where: { conversationId },
    });
    if (existing) return existing;
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, status: true, resolvedAt: true },
    });
    if (!conversation) throw new SupportNotFoundError("Conversation not found");
    const resolved = conversation.status === "CLOSED";
    try {
      return await prisma.aiConversationMeta.create({
        data: {
          conversationId: conversation.id,
          status: resolved ? "RESOLVED" : "OPEN",
          resolvedAt: conversation.resolvedAt,
          resolutionSource: null,
        },
      });
    } catch {
      const raced = await prisma.aiConversationMeta.findUnique({
        where: { conversationId },
      });
      if (raced) return raced;
      throw new SupportNotFoundError("Conversation not found");
    }
  }

  // No Prisma relation is declared on Conversation (so the chat module's own
  // schema stays untouched); diff the ids in application code.
  const conversations = await prisma.conversation.findMany({
    where: { type: "SUPPORT" },
    select: { id: true, status: true, resolvedAt: true },
  });
  if (conversations.length === 0) return;
  const existing = await prisma.aiConversationMeta.findMany({
    select: { conversationId: true },
  });
  const known = new Set(existing.map((row) => row.conversationId));
  const missing = conversations.filter((row) => !known.has(row.id));
  if (missing.length > 0) {
    await prisma.aiConversationMeta.createMany({
      data: missing.map((conversation) => ({
        conversationId: conversation.id,
        status: conversation.status === "CLOSED" ? "RESOLVED" : "OPEN",
        resolvedAt: conversation.resolvedAt,
      })),
      skipDuplicates: true,
    });
  }
}

export function metaStatusToDb(
  status: ConversationStatus | string,
): "OPEN" | "CLOSED" {
  return status.toLowerCase() === "resolved" ? "CLOSED" : "OPEN";
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

/** Derive a coarse sentiment from message text (deterministic, no model). */
export function deriveSentiment(text: string): {
  sentiment: "positive" | "neutral" | "negative";
  score: number;
} {
  const value = text.toLowerCase();
  const negative = [
    "angry",
    "terrible",
    "awful",
    "unacceptable",
    "broken",
    "failed",
    "failure",
    "refund",
    "fraud",
    "scam",
    "urgent",
    "outage",
    "locked out",
    "lost",
    "never",
  ];
  const positive = [
    "thanks",
    "thank you",
    "great",
    "awesome",
    "resolved",
    "works",
    "perfect",
    "helpful",
    "appreciate",
  ];
  let score = 0;
  for (const word of negative) if (value.includes(word)) score -= 1;
  for (const word of positive) if (value.includes(word)) score += 1;
  const normalised = Math.max(-1, Math.min(1, score / 4));
  return {
    sentiment: normalised < -0.15 ? "negative" : normalised > 0.15 ? "positive" : "neutral",
    score: Number(normalised.toFixed(2)),
  };
}

export function companyFromEmail(email?: string | null): string | null {
  if (!email) return null;
  const domain = email.split("@")[1];
  if (!domain || domain.endsWith("guest.invalid")) return null;
  return domain;
}

export const STAFF_USER_SELECT = {
  id: true,
  email: true,
  role: true,
  staffRole: true,
  displayName: true,
  firstName: true,
  lastName: true,
  lastActiveAt: true,
  avatarUrl: true,
} as const;

export type StaffUser = {
  id: string;
  email: string;
  role: string;
  staffRole: string | null;
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  lastActiveAt: Date | null;
  avatarUrl: string | null;
};

export interface TeamMemberView {
  id: string;
  name: string;
  email: string;
  role: string;
  staffRole: string;
  status: "online" | "away" | "offline";
  load: number;
  resolved: number;
  csat: number | null;
  lastActiveAt: string | null;
}

export function presenceStatus(lastActiveAt: Date | null, now = new Date()) {
  if (!lastActiveAt) return "offline" as const;
  const age = now.getTime() - lastActiveAt.getTime();
  if (age <= 15 * MS_PER_MINUTE) return "online" as const;
  if (age <= 2 * MS_PER_HOUR) return "away" as const;
  return "offline" as const;
}

/** Support staff directory with live workload derived from conversations. */
export async function listSupportTeam(now = new Date()): Promise<TeamMemberView[]> {
  const staff = await prisma.user.findMany({
    where: { staffRole: { not: null }, isSuspended: false },
    select: STAFF_USER_SELECT,
    orderBy: [{ staffRole: "asc" }, { email: "asc" }],
    take: 100,
  });
  if (staff.length === 0) return [];
  const ids = staff.map((member) => member.id);
  const [openByStaff, resolvedByStaff] = await Promise.all([
    prisma.conversation.groupBy({
      by: ["assignedStaffId"],
      where: { type: "SUPPORT", status: "OPEN", assignedStaffId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.conversation.groupBy({
      by: ["assignedStaffId"],
      where: { type: "SUPPORT", status: "CLOSED", assignedStaffId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  const openMap = new Map(
    openByStaff.map((row) => [row.assignedStaffId, row._count._all]),
  );
  const resolvedMap = new Map(
    resolvedByStaff.map((row) => [row.assignedStaffId, row._count._all]),
  );
  return staff.map((member) => ({
    id: member.id,
    name: userDisplayName(member),
    email: member.email,
    role: staffRoleLabel(member.staffRole),
    staffRole: member.staffRole ?? "",
    status: presenceStatus(member.lastActiveAt, now),
    load: openMap.get(member.id) ?? 0,
    resolved: resolvedMap.get(member.id) ?? 0,
    csat: null,
    lastActiveAt: member.lastActiveAt ? member.lastActiveAt.toISOString() : null,
  }));
}

export interface AgentIdentity {
  enabled: boolean;
  name: string;
  version: number;
  versionLabel: string;
  label: string;
  status: string;
  tone: string;
  provider: string;
  model: string | null;
  aiConfigured: boolean;
  updatedAt: string;
}

export async function loadAgentIdentity(): Promise<AgentIdentity> {
  const runtime = await getRuntimeAgentConfig();
  const row = runtime.row;
  const version = row?.version ?? 1;
  const name = row?.name ?? "Yekis Support Agent";
  return {
    enabled: runtime.enabled,
    name,
    version,
    versionLabel: `v${version}`,
    label: `${name} v${version}`,
    status: runtime.enabled ? row?.status ?? "ACTIVE" : "DISABLED",
    tone: runtime.enabled ? (runtime.provider ? "success" : "info") : "warning",
    provider: runtime.provider?.provider ?? "none",
    model: runtime.provider?.model ?? null,
    aiConfigured: Boolean(runtime.provider),
    updatedAt: (row?.updatedAt ?? new Date()).toISOString(),
  };
}

export function requireUser(req: AuthedRequest | Request) {
  const authed = req as AuthedRequest;
  if (!authed.user) throw new SupportForbiddenError("Unauthenticated");
  return authed.user;
}

export function relativeTimeLabel(
  value: Date | string | null | undefined,
  now = new Date(),
): string {
  if (!value) return "-";
  return relativeTime(value, now);
}

export function pctOrZero(part: number, total: number, digits = 1): number {
  if (total <= 0) return 0;
  const factor = 10 ** digits;
  return Math.round((part / total) * 100 * factor) / factor;
}

export function truncate(value: string, max: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}
