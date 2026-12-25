// === IMPORTS ===
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../admin/permissions.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import {
  hideProfileStudioForModeration,
  inspectProfileStudio,
  restoreProfileStudioForModeration,
} from "./studio-moderation.service.js";

export const staffProfileRouter = Router();

const OPEN_REPORT_STATUSES = ["PENDING", "UNDER_REVIEW"] as const;
const ACTIVE_ESCROW_STATES = [
  "ESCROW_HELD",
  "SUBMITTED_FOR_REVIEW",
  "WORK_IN_PROGRESS",
  "DISPUTED",
] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const REPORT_SEVERITY: Record<string, "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"> = {
  FAKE_IDENTITY: "CRITICAL",
  OFF_PLATFORM_CONTACT: "HIGH",
  OFFENSIVE_CONTENT: "MEDIUM",
  MISLEADING_SKILLS: "LOW",
  SPAM: "LOW",
  OTHER: "LOW",
};

const SEVERITY_REASONS: Record<string, string[]> = {
  CRITICAL: ["FAKE_IDENTITY"],
  HIGH: ["OFF_PLATFORM_CONTACT"],
  MEDIUM: ["OFFENSIVE_CONTENT"],
  LOW: ["MISLEADING_SKILLS", "SPAM", "OTHER"],
};

const reportSeverity = (reason: string) => REPORT_SEVERITY[reason] ?? "LOW";

/** Queue-wide KPI card figures: whole open queue, never the filtered page. */
async function getProfileReportQueueStats(now: Date) {
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const twoWeeksAgo = new Date(now.getTime() - 14 * DAY_MS);
  const openReports = await prisma.profileReport.findMany({
    where: { status: { in: [...OPEN_REPORT_STATUSES] } },
    select: { id: true, reportedUserId: true, reason: true, createdAt: true },
  });

  const openUserIds = [...new Set(openReports.map((r) => r.reportedUserId))];
  const priorByUser = new Map<string, number>();
  const exposureByUser = new Map<string, number>();

  if (openUserIds.length) {
    const [priorCounts, activeMilestones] = await Promise.all([
      prisma.profileReport.groupBy({
        by: ["reportedUserId"],
        where: { reportedUserId: { in: openUserIds } },
        _count: { id: true },
      }),
      prisma.milestone.findMany({
        where: {
          escrowState: { in: [...ACTIVE_ESCROW_STATES] },
          contract: {
            OR: [
              { clientId: { in: openUserIds } },
              { freelancerId: { in: openUserIds } },
            ],
          },
        },
        select: {
          amountMinor: true,
          contractId: true,
          contract: { select: { clientId: true, freelancerId: true } },
        },
      }),
    ]);

    for (const row of priorCounts) {
      priorByUser.set(row.reportedUserId, row._count.id);
    }
    for (const m of activeMilestones) {
      for (const uid of [m.contract.clientId, m.contract.freelancerId]) {
        if (!openUserIds.includes(uid)) continue;
        exposureByUser.set(uid, (exposureByUser.get(uid) ?? 0) + m.amountMinor);
      }
    }
  }

  let awaitingModeration = 0;
  let criticalHigh = 0;
  let repeatOffenders = 0;
  let escrowAtRiskMinor = 0;
  let awaitingThisWeek = 0;
  let awaitingLastWeek = 0;
  let criticalThisWeek = 0;
  let criticalLastWeek = 0;
  let repeatThisWeek = 0;
  let repeatLastWeek = 0;
  let escrowThisWeek = 0;
  let escrowLastWeek = 0;

  const userThisWeek = new Set<string>();
  const userLastWeek = new Set<string>();

  for (const report of openReports) {
    const created = new Date(report.createdAt).getTime();
    const thisWeek = created >= weekAgo.getTime();
    const lastWeek =
      created >= twoWeeksAgo.getTime() && created < weekAgo.getTime();
    const severity = reportSeverity(report.reason);
    const isCritical = severity === "CRITICAL" || severity === "HIGH";
    const isRepeat = (priorByUser.get(report.reportedUserId) ?? 1) > 1;

    awaitingModeration += 1;
    if (thisWeek) awaitingThisWeek += 1;
    else if (lastWeek) awaitingLastWeek += 1;

    if (isCritical) {
      criticalHigh += 1;
      if (thisWeek) criticalThisWeek += 1;
      else if (lastWeek) criticalLastWeek += 1;
    }
    if (isRepeat) {
      repeatOffenders += 1;
      if (thisWeek) repeatThisWeek += 1;
      else if (lastWeek) repeatLastWeek += 1;
    }
    if (thisWeek) userThisWeek.add(report.reportedUserId);
    else if (lastWeek) userLastWeek.add(report.reportedUserId);
  }

  // Escrow exposure belongs to the account, so count it once even when the
  // same reported user has several open reports.
  for (const uid of openUserIds) {
    const exposure = exposureByUser.get(uid) ?? 0;
    if (exposure <= 0) continue;
    escrowAtRiskMinor += exposure;
    if (userThisWeek.has(uid)) escrowThisWeek += exposure;
    else if (userLastWeek.has(uid)) escrowLastWeek += exposure;
  }

  return {
    awaitingModeration: {
      count: awaitingModeration,
      change: awaitingThisWeek - awaitingLastWeek,
    },
    criticalHigh: {
      count: criticalHigh,
      change: criticalThisWeek - criticalLastWeek,
    },
    repeatOffenders: {
      count: repeatOffenders,
      change: repeatThisWeek - repeatLastWeek,
    },
    escrowAtRisk: {
      amountMinor: escrowAtRiskMinor,
      changeMinor: escrowThisWeek - escrowLastWeek,
    },
    computedAt: now.toISOString(),
  };
}

// === ROUTES ===
staffProfileRouter.get(
  "/reports",
  requireAuth,
  requirePermission("profiles.moderate"),
  async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string) || 20));
      const skip = (page - 1) * limit;
      const statusParam = String(req.query.status || "OPEN").trim().toUpperCase();
      const reasonParam = String(req.query.reason || "").trim().toUpperCase();
      const severityParam = String(req.query.severity || "")
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const searchParam = String(req.query.search || "").trim();
      const reportIdParam = String(req.query.reportId || "").trim();
      const repeatParam = req.query.repeat === "true";
      const escrowParam = req.query.escrow === "true";
      const now = new Date();

      const where: Record<string, unknown> = {};
      if (reportIdParam) {
        where.id = reportIdParam;
      } else {
        if (statusParam === "OPEN") {
          where.status = { in: [...OPEN_REPORT_STATUSES] };
        } else if (statusParam && statusParam !== "ALL") {
          where.status = statusParam;
        }
        const reasonFilter =
          reasonParam && reasonParam !== "ALL" ? reasonParam : null;
        const severityReasons = [
          ...new Set(severityParam.flatMap((s) => SEVERITY_REASONS[s] ?? [])),
        ];
        if (severityParam.length) {
          if (reasonFilter) {
            where.reason = severityReasons.includes(reasonFilter)
              ? reasonFilter
              : { in: [] };
          } else {
            where.reason = severityReasons.length ? { in: severityReasons } : { in: [] };
          }
        } else if (reasonFilter) {
          where.reason = reasonFilter;
        }

        let repeatIds: string[] | null = null;
        let escrowIds: Set<string> | null = null;
        if (repeatParam) {
          const counts = await prisma.profileReport.groupBy({
            by: ["reportedUserId"],
            _count: { id: true },
          });
          repeatIds = counts
            .filter((c) => c._count.id > 1)
            .map((c) => c.reportedUserId);
        }
        if (escrowParam) {
          const activeMilestones = await prisma.milestone.findMany({
            where: {
              escrowState: { in: [...ACTIVE_ESCROW_STATES] },
              amountMinor: { gt: 0 },
            },
            select: { contract: { select: { clientId: true, freelancerId: true } } },
          });
          escrowIds = new Set<string>();
          for (const m of activeMilestones) {
            escrowIds.add(m.contract.clientId);
            escrowIds.add(m.contract.freelancerId);
          }
        }
        if (repeatIds && escrowIds) {
          where.reportedUserId = { in: repeatIds.filter((id) => escrowIds!.has(id)) };
        } else if (repeatIds) {
          where.reportedUserId = { in: repeatIds };
        } else if (escrowIds) {
          where.reportedUserId = { in: [...escrowIds] };
        }
        if (searchParam.length >= 2) {
          const matchingUsers = await prisma.user.findMany({
            where: {
              OR: [
                { displayName: { contains: searchParam, mode: "insensitive" } },
                { email: { contains: searchParam, mode: "insensitive" } },
                { ucid: { contains: searchParam, mode: "insensitive" } },
              ],
            },
            select: { id: true },
            take: 200,
          });
          const matchingIds = matchingUsers.map((u) => u.id);
          where.OR = [
            { details: { contains: searchParam, mode: "insensitive" } },
            ...(matchingIds.length
              ? [
                  { reporterId: { in: matchingIds } },
                  { reportedUserId: { in: matchingIds } },
                ]
              : []),
          ];
        }
      }

      const [reports, total, stats] = await Promise.all([
        prisma.profileReport.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            reportedUser: {
              select: {
                id: true,
                ucid: true,
                displayName: true,
                email: true,
                role: true,
                isSuspended: true,
                cachedKycTier: true,
                cachedKycStatus: true,
              },
            },
          },
        }),
        prisma.profileReport.count({ where }),
        getProfileReportQueueStats(now),
      ]);

      const reporterIds = [...new Set(reports.map((r) => r.reporterId).filter(Boolean))];
      const reportedUserIds = [...new Set(reports.map((r) => r.reportedUserId).filter(Boolean))];

      const resolvedHistoryRows = reportedUserIds.length
        ? await prisma.profileReport.findMany({
            where: {
              reportedUserId: { in: reportedUserIds },
              status: {
                in: [
                  "RESOLVED_NO_ACTION",
                  "RESOLVED_PROFILE_HIDDEN",
                  "RESOLVED_PROFILE_BANNED",
                ],
              },
            },
            select: {
              reportedUserId: true,
              status: true,
              staffNotes: true,
              resolvedAt: true,
              createdAt: true,
              reviewedByStaffId: true,
            },
            orderBy: { resolvedAt: "desc" },
            take: 200,
          })
        : [];
      const reviewerIds = [
        ...new Set(
          resolvedHistoryRows
            .map((h) => h.reviewedByStaffId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const userIds = [...new Set([...reporterIds, ...reviewerIds])];

      const [people, priorCounts, activeMilestones] = await Promise.all([
        userIds.length
          ? prisma.user.findMany({
              where: { id: { in: userIds } },
              select: { id: true, ucid: true, displayName: true, email: true, role: true },
            })
          : Promise.resolve([]),
        reportedUserIds.length
          ? prisma.profileReport.groupBy({
              by: ["reportedUserId"],
              where: { reportedUserId: { in: reportedUserIds } },
              _count: { id: true },
            })
          : Promise.resolve([]),
        reportedUserIds.length
          ? prisma.milestone.findMany({
              where: {
                escrowState: { in: [...ACTIVE_ESCROW_STATES] },
                contract: { OR: [{ clientId: { in: reportedUserIds } }, { freelancerId: { in: reportedUserIds } }] },
              },
              select: {
                amountMinor: true,
                contractId: true,
                contract: { select: { clientId: true, freelancerId: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      const personById = new Map(people.map((u) => [u.id, u]));
      const priorByUser = new Map(priorCounts.map((c) => [c.reportedUserId, c._count.id]));
      const escrowByUser = new Map<string, { contracts: Set<string>; exposureMinor: number }>();
      for (const m of activeMilestones) {
        for (const uid of [m.contract.clientId, m.contract.freelancerId]) {
          if (!reportedUserIds.includes(uid)) continue;
          const entry = escrowByUser.get(uid) ?? { contracts: new Set<string>(), exposureMinor: 0 };
          entry.contracts.add(m.contractId);
          entry.exposureMinor += m.amountMinor;
          escrowByUser.set(uid, entry);
        }
      }
      const historyByUser = new Map<
        string,
        Array<{ d: string; by: string; at: string; reason?: string }>
      >();
      for (const h of resolvedHistoryRows) {
        const reviewer = h.reviewedByStaffId ? personById.get(h.reviewedByStaffId) : undefined;
        const list = historyByUser.get(h.reportedUserId) ?? [];
        list.push({
          d: h.status,
          by: reviewer?.email ?? reviewer?.displayName ?? "Staff",
          at: (h.resolvedAt ?? h.createdAt).toISOString(),
          reason: h.staffNotes ?? undefined,
        });
        historyByUser.set(h.reportedUserId, list);
      }

      const enriched = reports.map((r) => {
        const rep = personById.get(r.reporterId);
        const escrow = escrowByUser.get(r.reportedUserId);
        const priorReportsCount = priorByUser.get(r.reportedUserId) ?? 1;
        const escrowExposureMinor = escrow?.exposureMinor ?? 0;
        const activeContractsCount = escrow?.contracts.size ?? 0;
        const history = historyByUser.get(r.reportedUserId) ?? [];
        const priorWarningsCount = history.filter(
          (h) => h.d === "RESOLVED_PROFILE_HIDDEN" || h.d === "RESOLVED_PROFILE_BANNED",
        ).length;
        return {
          ...r,
          reportedUser: {
            id: r.reportedUser.id,
            ucid: r.reportedUser.ucid,
            displayName: r.reportedUser.displayName,
            email: r.reportedUser.email,
            role: r.reportedUser.role,
            kycTier: r.reportedUser.cachedKycTier,
            kycStatus: r.reportedUser.cachedKycStatus,
          },
          reporter: rep ?? null,
          severity: reportSeverity(r.reason),
          priorReportsCount,
          priorWarningsCount,
          activeContractsCount,
          escrowExposureMinor,
          checks: {
            regexFlagged: r.reason === "OFF_PLATFORM_CONTACT" || r.reason === "SPAM",
            repeatOffender: priorReportsCount > 1,
            escrowAtRisk: escrowExposureMinor > 0,
            faydaVerified: r.reportedUser.cachedKycStatus === "VERIFIED",
          },
          history,
        };
      });

      res.json({
        data: enriched,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
        stats,
      });
    } catch (error) {
      logger.error({ err: error }, "GET /staff/reports error");
      res.status(500).json({ error: "Failed to fetch reports" });
    }
  },
);

const resolveReportSchema = z.object({
  status: z.enum([
    "PENDING",
    "UNDER_REVIEW",
    "RESOLVED_NO_ACTION",
    "RESOLVED_PROFILE_HIDDEN",
    "RESOLVED_PROFILE_BANNED",
  ]),
  staffNotes: z.string().optional(),
});

class ProfileReportNotFoundError extends Error {}
class CannotSuspendStaffTargetError extends Error {}

staffProfileRouter.get(
  "/reports/:reportId/studio",
  requireAuth,
  requirePermission("profiles.moderate"),
  async (req, res) => {
    try {
      const report = await prisma.profileReport.findUnique({
        where: { id: req.params.reportId },
        select: { id: true, reportedUserId: true, reason: true, status: true },
      });
      if (!report) {
        return res.status(404).json({ error: "REPORT_NOT_FOUND" });
      }
      const inspection = await inspectProfileStudio(report.reportedUserId);
      return res.json({
        report: {
          id: report.id,
          reason: report.reason,
          status: report.status,
        },
        inspection,
      });
    } catch (error) {
      logger.error({ err: error }, "GET /staff/reports/:reportId/studio error");
      return res.status(500).json({ error: "Failed to inspect profile studio" });
    }
  },
);

staffProfileRouter.patch(
  "/reports/:reportId",
  requireAuth,
  requirePermission("profiles.moderate"),
  async (req: any, res) => {
    try {
      const { reportId } = req.params;
      const data = resolveReportSchema.parse(req.body);
      const staffActor = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { staffRole: true },
      });
      const actorRole = staffActor?.staffRole ?? req.user.staffRole ?? null;

      const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.profileReport.findUnique({
          where: { id: reportId },
          select: { id: true, reportedUserId: true, status: true },
        });
        if (!existing) throw new ProfileReportNotFoundError();

        let accountSuspended = false;
        if (data.status === "RESOLVED_PROFILE_BANNED") {
          const target = await tx.user.findUnique({
            where: { id: existing.reportedUserId },
            select: { id: true, isSuspended: true, staffRole: true },
          });
          if (!target) throw new ProfileReportNotFoundError();
          if (target.staffRole) {
            throw new CannotSuspendStaffTargetError(
              "Staff accounts cannot be suspended from profile reports.",
            );
          }

          await tx.user.update({
            where: { id: target.id },
            data: {
              isSuspended: true,
              sessionVersion: { increment: 1 },
            },
          });
          accountSuspended = true;

          await recordAuditEvent({
            userId: req.user.id,
            actorRole,
            eventType: "USER_SUSPENDED",
            entityType: "User",
            entityId: target.id,
            previousState: { isSuspended: target.isSuspended },
            newState: { isSuspended: true },
            metadata: {
              reason: data.staffNotes,
              reportId,
              via: "profiles.moderate",
            },
            tx,
          });
        }

        const report = await tx.profileReport.update({
          where: { id: reportId },
          data: {
            status: data.status,
            staffNotes: data.staffNotes,
            resolvedAt: new Date(),
            reviewedByStaffId: req.user.id,
          },
        });

        await recordAuditEvent({
          eventType: "RESOLVE_REPORT",
          userId: req.user.id,
          actorRole,
          entityType: "ProfileReport",
          entityId: reportId,
          previousState: { status: existing.status },
          newState: { status: data.status, accountSuspended },
          metadata: { status: data.status, notes: data.staffNotes, accountSuspended },
          tx,
        });

        return { ...report, accountSuspended, targetUserId: existing.reportedUserId };
      });

      if (data.status === "RESOLVED_PROFILE_HIDDEN") {
        await hideProfileStudioForModeration({
          targetUserId: result.targetUserId,
          actorUserId: req.user.id,
          actorRole,
          reason: data.staffNotes || "Hidden by moderation.",
          reportId,
        });
      } else if (data.status === "RESOLVED_NO_ACTION") {
        await restoreProfileStudioForModeration({
          targetUserId: result.targetUserId,
          actorUserId: req.user.id,
          actorRole,
          reason: data.staffNotes,
        });
      }
      const { targetUserId: _targetUserId, ...responseBody } = result;

      res.json(responseBody);
    } catch (error) {
      if (error instanceof ProfileReportNotFoundError) {
        return res.status(404).json({ error: "REPORT_NOT_FOUND", message: "Profile report not found." });
      }
      if (error instanceof CannotSuspendStaffTargetError) {
        return res.status(403).json({ error: "CANNOT_SUSPEND_STAFF", message: error.message });
      }
      logger.error({ err: error }, "PATCH /staff/reports/:reportId error");
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.errors });
      }
      res.status(500).json({ error: "Failed to resolve report" });
    }
  },
);
