import { prisma } from "../../lib/prisma.js";

/**
 * Party-scoped contract read used by the read-only agent tool. It is the same
 * ownership predicate as the contracts list route (`clientId` or
 * `freelancerId` equals the actor) but returns a minimal projection: no
 * counterparty names, emails, reviews, document paths or free-text notes.
 */

export interface ContractMilestoneSummary {
  id: string;
  title: string;
  amountMinor: number;
  escrowState: string;
  dueDate: string;
  submittedAt: string | null;
  autoReleaseAt: string | null;
  releasedAt: string | null;
}

export interface ContractSummary {
  id: string;
  title: string;
  status: string;
  role: "CLIENT" | "FREELANCER";
  fullyExecuted: boolean;
  createdAt: string;
  milestones: ContractMilestoneSummary[];
}

export async function listContractsForUser(
  userId: string,
  limit = 3,
): Promise<ContractSummary[]> {
  const take = Math.max(1, Math.min(10, limit));
  const contracts = await prisma.contract.findMany({
    where: { OR: [{ clientId: userId }, { freelancerId: userId }] },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      clientId: true,
      freelancerId: true,
      status: true,
      clientAcceptedAt: true,
      freelancerAcceptedAt: true,
      createdAt: true,
      job: { select: { title: true } },
      milestones: {
        orderBy: { dueDate: "asc" },
        select: {
          id: true,
          title: true,
          amountMinor: true,
          escrowState: true,
          dueDate: true,
          submittedAt: true,
          autoReleaseAt: true,
          releasedAt: true,
        },
      },
    },
  });
  return contracts.map((contract) => ({
    id: contract.id,
    title: contract.job.title,
    status: contract.status,
    role: contract.clientId === userId ? "CLIENT" : "FREELANCER",
    fullyExecuted: Boolean(
      contract.clientAcceptedAt && contract.freelancerAcceptedAt,
    ),
    createdAt: contract.createdAt.toISOString(),
    milestones: contract.milestones.map((milestone) => ({
      id: milestone.id,
      title: milestone.title,
      amountMinor: milestone.amountMinor,
      escrowState: milestone.escrowState,
      dueDate: milestone.dueDate.toISOString(),
      submittedAt: milestone.submittedAt?.toISOString() ?? null,
      autoReleaseAt: milestone.autoReleaseAt?.toISOString() ?? null,
      releasedAt: milestone.releasedAt?.toISOString() ?? null,
    })),
  }));
}
