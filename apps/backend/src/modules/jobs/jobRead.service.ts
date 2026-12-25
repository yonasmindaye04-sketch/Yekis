import { prisma } from "../../lib/prisma.js";

/**
 * Minimal, caller-scoped reads for the read-only agent tools.
 *
 * These mirror the ownership predicates of `/jobs/mine` and `/proposals/mine`
 * but never select descriptions, cover letters, milestone breakdowns,
 * attachments, counterparty names or contact details.
 */

export interface JobSummary {
  id: string;
  title: string;
  category: string;
  status: string;
  budgetMinMinor: number;
  budgetMaxMinor: number;
  deadline: string;
  createdAt: string;
  proposalCount: number;
  hasContract: boolean;
}

export interface ProposalSummary {
  id: string;
  jobTitle: string;
  jobStatus: string;
  status: string;
  quotedAmountMinor: number;
  estimatedDays: number;
  createdAt: string;
  hasContract: boolean;
}

function clampLimit(limit: number): number {
  return Math.max(1, Math.min(10, Math.trunc(limit)));
}

/** Jobs the signed-in member posted as a client, newest first. */
export async function listJobSummariesForClient(
  userId: string,
  limit = 3,
): Promise<JobSummary[]> {
  const jobs = await prisma.job.findMany({
    where: { clientId: userId },
    orderBy: { createdAt: "desc" },
    take: clampLimit(limit),
    select: {
      id: true,
      title: true,
      category: true,
      status: true,
      budgetMinMinor: true,
      budgetMaxMinor: true,
      deadline: true,
      createdAt: true,
      _count: { select: { proposals: true } },
      contract: { select: { id: true } },
    },
  });
  return jobs.map((job) => ({
    id: job.id,
    title: job.title,
    category: job.category,
    status: job.status,
    budgetMinMinor: job.budgetMinMinor,
    budgetMaxMinor: job.budgetMaxMinor,
    deadline: job.deadline.toISOString(),
    createdAt: job.createdAt.toISOString(),
    proposalCount: job._count.proposals,
    hasContract: Boolean(job.contract),
  }));
}

/** Proposals the signed-in member submitted as a freelancer, newest first. */
export async function listProposalSummariesForFreelancer(
  userId: string,
  limit = 3,
): Promise<ProposalSummary[]> {
  const proposals = await prisma.proposal.findMany({
    where: { freelancerId: userId },
    orderBy: { createdAt: "desc" },
    take: clampLimit(limit),
    select: {
      id: true,
      status: true,
      quotedAmountMinor: true,
      estimatedDays: true,
      createdAt: true,
      job: {
        select: {
          title: true,
          status: true,
          contract: { select: { id: true } },
        },
      },
    },
  });
  return proposals.map((proposal) => ({
    id: proposal.id,
    jobTitle: proposal.job.title,
    jobStatus: proposal.job.status,
    status: proposal.status,
    quotedAmountMinor: proposal.quotedAmountMinor,
    estimatedDays: proposal.estimatedDays,
    createdAt: proposal.createdAt.toISOString(),
    hasContract: Boolean(proposal.job.contract),
  }));
}
