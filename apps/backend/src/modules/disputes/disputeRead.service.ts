import { prisma } from "../../lib/prisma.js";

/**
 * Minimal, caller-scoped dispute read for the read-only agent tool.
 *
 * The ownership predicate matches `getDisputesForUser()` (a party to the
 * contract or the gig order), but the projection carries only stage/status
 * metadata. It never selects the description, mediator notes, statements,
 * evidence files, award references or internal evidence.
 */

export interface DisputeSummary {
  id: string;
  subjectKind: "CONTRACT" | "GIG_ORDER";
  subjectTitle: string;
  category: string;
  stage: string;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  negotiationDeadlineAt: string | null;
  mediationDeadlineAt: string | null;
  mediatorAssigned: boolean;
}

function clampLimit(limit: number): number {
  return Math.max(1, Math.min(10, Math.trunc(limit)));
}

export async function listDisputeSummariesForUser(
  userId: string,
  limit = 3,
): Promise<DisputeSummary[]> {
  const disputes = await prisma.dispute.findMany({
    where: {
      OR: [
        { contract: { OR: [{ clientId: userId }, { freelancerId: userId }] } },
        {
          gigOrder: {
            OR: [{ clientId: userId }, { gig: { freelancerId: userId } }],
          },
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: clampLimit(limit),
    select: {
      id: true,
      category: true,
      stage: true,
      resolutionOutcome: true,
      createdAt: true,
      updatedAt: true,
      resolvedAt: true,
      negotiationDeadlineAt: true,
      mediationDeadlineAt: true,
      assignedMediatorStaffId: true,
      contract: {
        select: { job: { select: { title: true } } },
      },
      gigOrder: {
        select: { gig: { select: { title: true } } },
      },
    },
  });
  return disputes.map((dispute) => ({
    id: dispute.id,
    subjectKind: dispute.contract ? "CONTRACT" : "GIG_ORDER",
    subjectTitle:
      dispute.contract?.job.title ??
      dispute.gigOrder?.gig.title ??
      "Yekis order",
    category: dispute.category,
    stage: dispute.stage,
    outcome: dispute.resolutionOutcome,
    createdAt: dispute.createdAt.toISOString(),
    updatedAt: dispute.updatedAt.toISOString(),
    resolvedAt: dispute.resolvedAt?.toISOString() ?? null,
    negotiationDeadlineAt: dispute.negotiationDeadlineAt?.toISOString() ?? null,
    mediationDeadlineAt: dispute.mediationDeadlineAt?.toISOString() ?? null,
    mediatorAssigned: Boolean(dispute.assignedMediatorStaffId),
  }));
}
