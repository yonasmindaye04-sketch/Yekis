// === IMPORTS ===
import type { Request } from "express";
import { recordAuditEvent } from "../../lib/audit.js";
import type { AuthedRequest } from "../../middleware/auth.js";

export type RangeKey = "24h" | "7d" | "30d" | "90d";

export function parseRange(raw: unknown): RangeKey {
  return raw === "24h" || raw === "7d" || raw === "30d" || raw === "90d"
    ? raw
    : "30d";
}

export function rangeStart(range: RangeKey, now = new Date()): Date {
  const ms =
    range === "24h"
      ? 24 * 3_600_000
      : range === "7d"
        ? 7 * 86_400_000
        : range === "90d"
          ? 90 * 86_400_000
          : 30 * 86_400_000;
  return new Date(now.getTime() - ms);
}

export function rangeDays(range: RangeKey): number {
  return range === "24h" ? 1 : range === "7d" ? 7 : range === "90d" ? 90 : 30;
}

export function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function dayKey(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${month}-${day}`;
}

export interface DayBucket {
  key: string;
  label: string;
  start: Date;
  end: Date;
}

export function buildDayBuckets(days: number, now = new Date()): DayBucket[] {
  const today = startOfUtcDay(now);
  const buckets: DayBucket[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const start = new Date(today.getTime() - offset * 86_400_000);
    const end = new Date(start.getTime() + 86_400_000);
    buckets.push({
      key: start.toISOString().slice(0, 10),
      label: dayKey(start),
      start,
      end,
    });
  }
  return buckets;
}

export function round(value: number, digits = 1): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function pct(part: number, total: number, digits = 1): number {
  if (total <= 0) return 0;
  return round((part / total) * 100, digits);
}

export function deltaPct(current: number, previous: number): number {
  if (previous <= 0) return current > 0 ? 100 : 0;
  return round(((current - previous) / previous) * 100, 1);
}

export function userDisplayName(user: {
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}): string {
  const full = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .trim();
  return (
    user.displayName?.trim() ||
    full ||
    user.email?.split("@")[0] ||
    "Member"
  );
}

export function staffRoleLabel(role: string | null | undefined): string {
  if (!role) return "Member";
  return role
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function relativeTime(date: Date | string, now = new Date()): string {
  const value = typeof date === "string" ? new Date(date) : date;
  const diffMs = Math.max(0, now.getTime() - value.getTime());
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function durationLabel(seconds: number): string {
  if (seconds <= 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes < 60) return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export async function auditAction(
  req: AuthedRequest | Request,
  params: {
    eventType: string;
    entityType: string;
    entityId: string;
    action?: string;
    metadata?: Record<string, unknown>;
    previousState?: Record<string, unknown> | null;
    newState?: Record<string, unknown> | null;
    amountMinor?: number;
  },
): Promise<void> {
  const authed = req as AuthedRequest;
  await recordAuditEvent({
    userId: authed.user?.id,
    eventType: params.eventType,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    metadata: params.metadata,
    previousState: params.previousState,
    newState: params.newState,
    amountMinor: params.amountMinor,
    actorRole: authed.user?.staffRole ?? null,
    requestId: String(req.id ?? ""),
    ipAddress: req.ip ?? null,
  });
}

export function auditContext(req: AuthedRequest) {
  return {
    actorId: req.user!.id,
    actorRole: req.user?.staffRole ?? null,
    requestId: String(req.id ?? ""),
    ipAddress: req.ip ?? null,
  };
}

export function isStaffRole(role: string | null | undefined): boolean {
  return Boolean(role && role !== "CLIENT" && role !== "FREELANCER");
}
