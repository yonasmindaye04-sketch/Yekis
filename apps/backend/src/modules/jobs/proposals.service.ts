// === IMPORTS ===
import type { CreateProposalInput } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { track } from "../../lib/engagement/events.js";
import {
  ForbiddenRoleError,
  JobNotFoundError,
  InvalidJobStateError,
} from "./jobs.service.js";
import { createContractFromProposal } from "../contracts/contracts.service.js";
import { notificationQueue } from "../../queue/queues.js";
import {
  attachmentContentTypeFromKey,
  attachmentNameFromKey,
} from "../../lib/attachmentFileNames.js";
import { getProposalAttachmentStream } from "../../lib/objectStore.js";
import { logger } from "../../lib/logger.js";

// === MAIN FUNCTIONS ===
export class ProposalNotFoundError extends Error {}
export class DuplicateProposalError extends Error {}
export class SelfBidError extends Error {}
export class InvalidProposalAttachmentError extends Error {}
export class ProposalAttachmentNotFoundError extends Error {}

/**
 * A proposal attachment as the API exposes it: the storage key plus the
 * display name and content type recovered from that key.
 */
export interface ProposalAttachmentMeta {
  path: string;
  fileName: string;
  contentType: string;
}

/**
 * Builds the attachment metadata for a stored proposal.
 *
 * The original file name is the last segment of the storage key (see
 * lib/attachmentFileNames.ts), so no extra table is needed to show the
 * seller what they attached.
 */
export function proposalAttachmentMeta(path: string): ProposalAttachmentMeta {
  const fileName = attachmentNameFromKey(path);
  return {
    path,
    fileName,
    contentType: attachmentContentTypeFromKey(fileName),
  };
}

/** The attachments of a proposal row, ready to be returned by the API. */
function withAttachments<T extends { attachmentPaths: string[] }>(proposal: T) {
  return {
    ...proposal,
    attachments: (proposal.attachmentPaths ?? []).map(proposalAttachmentMeta),
  };
}

/** Freelancers (FREELANCER or BOTH) bid. Cannot bid on your own job posting. */
export async function submitProposal(params: {
  freelancerId: string;
  freelancerRole: string;
  input: CreateProposalInput;
}) {
  if (
    params.freelancerRole !== "FREELANCER" &&
    params.freelancerRole !== "BOTH"
  ) {
    throw new ForbiddenRoleError(
      "Only freelancer accounts can submit proposals.",
    );
  }

  const job = await prisma.job.findUnique({
    where: { id: params.input.jobId },
  });
  if (!job) throw new JobNotFoundError();
  if (job.status !== "OPEN")
    throw new InvalidJobStateError(`Job is not open (status: ${job.status}).`);
  if (job.clientId === params.freelancerId)
    throw new SelfBidError("Cannot bid on your own job posting.");

  // Every attachment must have been uploaded by THIS freelancer for THIS
  // job. Without the check a client could hand the API any storage key it
  // had seen and attach somebody else's CV to its own proposal.
  const attachmentPaths = params.input.attachmentPaths ?? [];
  const expectedPrefix = `proposal-attachments/${job.id}/${params.freelancerId}/`;
  for (const path of attachmentPaths) {
    if (!path.startsWith(expectedPrefix)) {
      throw new InvalidProposalAttachmentError(
        "Attachment does not belong to this proposal.",
      );
    }
  }

  try {
    const proposal = await prisma.proposal.create({
      data: {
        jobId: params.input.jobId,
        freelancerId: params.freelancerId,
        coverLetter: params.input.coverLetter,
        quotedAmountMinor: params.input.quotedAmount.amountMinor,
        estimatedDays: params.input.estimatedDays,
        milestoneBreakdown: params.input.milestoneBreakdown,
        attachmentPaths,
      },
    });

    await recordAuditEvent({
      userId: params.freelancerId,
      eventType: "PROPOSAL_SUBMITTED",
      entityType: "Proposal",
      entityId: proposal.id,
      metadata: { jobId: job.id },
    });

    await notificationQueue.add("proposal-received", {
      userId: job.clientId,
      type: "proposal-received",
      message: `You received a new proposal for your job "${job.title}".`,
      metadata: {
        jobId: job.id,
        proposalId: proposal.id,
        attachmentCount: attachmentPaths.length,
      },
    });

    track({
      userId: params.freelancerId,
      role: "FREELANCER",
      eventName: "proposal.submitted",
      metadata: { jobId: job.id, proposalId: proposal.id },
    });
    track({
      userId: job.clientId,
      role: "CLIENT",
      eventName: "proposal.received",
      metadata: { jobId: job.id, proposalId: proposal.id },
    });

    return withAttachments(proposal);
  } catch (err: unknown) {
    // Prisma unique constraint violation on [jobId, freelancerId]
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "P2002"
    ) {
      throw new DuplicateProposalError(
        "You already have an active proposal on this job.",
      );
    }
    throw err;
  }
}

export async function listProposalsForJob(params: {
  jobId: string;
  requestingUserId: string;
}) {
  const job = await prisma.job.findUnique({ where: { id: params.jobId } });
  if (!job) throw new JobNotFoundError();
  if (job.clientId !== params.requestingUserId) {
    throw new ForbiddenRoleError(
      "Only the posting client can view proposals for this job.",
    );
  }

  const proposals = await prisma.proposal.findMany({
    where: { jobId: params.jobId },
    orderBy: { createdAt: "asc" },
    include: {
      freelancer: {
        select: {
          id: true,
          ucid: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          profileCompleteness: true,
          ratingAverage: true,
          ratingCount: true,
          totalJobsCompleted: true,
          kyc: {
            select: {
              status: true,
              tier: true,
            },
          },
        },
      },
    },
  });

  // Higher profile completeness is shown first; ties keep submission order.
  return proposals
    .map((p) => ({
      ...withAttachments(p),
      freelancer: {
        ...p.freelancer,
        ratingAverage:
          p.freelancer.ratingCount > 0 ? p.freelancer.ratingAverage : null,
      },
    }))
    .sort(
      (a, b) =>
        (b.freelancer.profileCompleteness ?? 0) -
        (a.freelancer.profileCompleteness ?? 0),
    );
}

/**
 * The freelancer's own proposals, newest first.
 *
 * The job relation carries the contract id, which is what lets the UI turn
 * an accepted proposal into a "sign the contract" next step.
 */
export async function listMyProposals(freelancerId: string) {
  const proposals = await prisma.proposal.findMany({
    where: { freelancerId },
    include: {
      job: {
        select: {
          id: true,
          title: true,
          status: true,
          clientId: true,
          contract: { select: { id: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return proposals.map(withAttachments);
}

/**
 * Opens a proposal attachment for one of its two parties: the freelancer
 * who attached it, and the client who posted the job.
 *
 * The bucket is private, so the bytes are streamed through the API after
 * this authorisation check — the storage key is never handed out raw.
 */
export async function getProposalAttachment(params: {
  proposalId: string;
  index: number;
  requestingUserId: string;
}) {
  const proposal = await prisma.proposal.findUnique({
    where: { id: params.proposalId },
    include: { job: { select: { clientId: true, title: true } } },
  });
  if (!proposal) throw new ProposalNotFoundError();

  const isParty =
    proposal.freelancerId === params.requestingUserId ||
    proposal.job.clientId === params.requestingUserId;
  if (!isParty) {
    throw new ForbiddenRoleError(
      "Only the freelancer who sent this proposal and the client who posted the job can open its attachments.",
    );
  }

  const path = proposal.attachmentPaths[params.index];
  if (!path) throw new ProposalAttachmentNotFoundError();

  const file = await getProposalAttachmentStream(path);
  return {
    ...file,
    fileName: attachmentNameFromKey(path),
  };
}

/**
 * Makes sure an accepted proposal has its Service Agreement, and tells the
 * freelancer what happened.
 *
 * The contract is created outside the proposal transaction (PDF generation
 * and object storage upload must not hold a DB transaction open), so a
 * failure there can leave an accepted proposal without a contract. This
 * helper is the retry path: it creates the contract if it is missing and
 * returns the existing one otherwise, so accepting twice is safe.
 */
async function ensureContractForAcceptedProposal(params: {
  proposal: {
    id: string;
    jobId: string;
    freelancerId: string;
  };
  jobTitle: string;
}): Promise<{ contractId: string | null; error: string | null }> {
  let contract: Awaited<ReturnType<typeof createContractFromProposal>> | null =
    null;
  let created = false;
  try {
    const existing = await prisma.contract.findUnique({
      where: { jobId: params.proposal.jobId },
      include: { milestones: true },
    });
    if (existing) {
      contract = existing;
    } else {
      contract = await createContractFromProposal(params.proposal.id);
      created = true;
    }
  } catch (err) {
    logger.error(
      { err, proposalId: params.proposal.id },
      "Contract generation failed after the proposal was accepted",
    );
  }

  // Only the attempt that actually produced the contract tells the
  // freelancer — a retry must not send a second "you were hired" message.
  if (created || !contract) {
    await notificationQueue.add("proposal-accepted", {
      userId: params.proposal.freelancerId,
      type: "proposal-accepted",
      message: contract
        ? `Congratulations! Your proposal for "${params.jobTitle}" was accepted. Sign the contract to get started.`
        : `Congratulations! Your proposal for "${params.jobTitle}" was accepted. The contract is being prepared.`,
      metadata: {
        jobId: params.proposal.jobId,
        proposalId: params.proposal.id,
        ...(contract ? { contractId: contract.id } : {}),
      },
    });
  }

  return {
    contractId: contract?.id ?? null,
    error: contract
      ? null
      : "The proposal was accepted but the contract could not be generated yet. Try accepting again.",
  };
}

/**
 * The client's decision on a proposal. ACCEPTED is the significant branch:
 * it closes out every other proposal on the job and flips the job to
 * IN_PROGRESS, then creates the bilateral contract that both sides sign.
 */
export async function decideProposal(params: {
  proposalId: string;
  requestingUserId: string;
  decision: "SHORTLISTED" | "ACCEPTED" | "REJECTED";
}) {
  const proposal = await prisma.proposal.findUnique({
    where: { id: params.proposalId },
    include: { job: true },
  });
  if (!proposal) throw new ProposalNotFoundError();
  if (proposal.job.clientId !== params.requestingUserId) {
    throw new ForbiddenRoleError(
      "Only the posting client can decide on this proposal.",
    );
  }

  // Accepting twice is not an error. The first attempt may have flipped the
  // proposal and the job before the contract upload failed; retrying then
  // produced "Proposal is already ACCEPTED" and left the client with no
  // contract and no way forward. The retry now returns the contract that
  // exists (creating it if the first attempt never got that far).
  if (proposal.status === "ACCEPTED" && params.decision === "ACCEPTED") {
    const ensured = await ensureContractForAcceptedProposal({
      proposal,
      jobTitle: proposal.job.title,
    });
    if (!ensured.contractId) throw new InvalidJobStateError(ensured.error!);
    const contract = await prisma.contract.findUniqueOrThrow({
      where: { id: ensured.contractId },
      include: { milestones: true },
    });
    return { proposal: withAttachments(proposal), contract };
  }

  if (proposal.status === "ACCEPTED" || proposal.status === "REJECTED") {
    throw new InvalidJobStateError(`Proposal is already ${proposal.status}.`);
  }

  if (params.decision !== "ACCEPTED") {
    // Conditional, for the same reason as the accept branch below: the status
    // read above is stale by the time this write happens. Without the WHERE a
    // concurrent ACCEPT could be overwritten by a REJECT/SHORTLIST after the
    // client had already accepted, breaking the job/proposal invariant.
    const decided = await prisma.proposal.updateMany({
      where: {
        id: proposal.id,
        status: { in: ["SUBMITTED", "SHORTLISTED"] },
      },
      data: { status: params.decision },
    });
    if (decided.count === 0) {
      throw new InvalidJobStateError(
        "The proposal was already decided by another request.",
      );
    }
    const updated = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    await recordAuditEvent({
      userId: params.requestingUserId,
      eventType: `PROPOSAL_${params.decision}`,
      entityType: "Proposal",
      entityId: proposal.id,
    });
    
    if (params.decision === "REJECTED") {
      await notificationQueue.add("proposal-rejected", {
        userId: proposal.freelancerId,
        type: "proposal-rejected",
        message: `Your proposal for the job "${proposal.job.title}" was declined.`,
        metadata: { jobId: proposal.jobId, proposalId: proposal.id },
      });
    }
    
    return updated;
  }

  // ACCEPTED â€” reject every other proposal on this job, and move the job
  // to IN_PROGRESS in the same transaction so there's never a moment where
  // two proposals could both look "accepted" under concurrent requests.
  const acceptedProposal = await prisma.$transaction(
    async (tx) => {
      const claimedJob = await tx.job.updateMany({
        where: { id: proposal.jobId, status: "OPEN" },
        data: { status: "IN_PROGRESS" },
      });
      if (claimedJob.count !== 1) {
        throw new InvalidJobStateError(
          "This job already has an accepted proposal.",
        );
      }

      const accepted = await tx.proposal.updateMany({
        where: {
          id: proposal.id,
          status: { in: ["SUBMITTED", "SHORTLISTED"] },
        },
        data: { status: "ACCEPTED" },
      });
      if (accepted.count !== 1) {
        throw new InvalidJobStateError("Proposal can no longer be accepted.");
      }

      await tx.proposal.updateMany({
        where: {
          jobId: proposal.jobId,
          id: { not: proposal.id },
          status: { in: ["SUBMITTED", "SHORTLISTED"] },
        },
        data: { status: "REJECTED" },
      });
      return tx.proposal.findUniqueOrThrow({ where: { id: proposal.id } });
    },
    { isolationLevel: "Serializable" },
  );

  await recordAuditEvent({
    userId: params.requestingUserId,
    eventType: "PROPOSAL_ACCEPTED",
    entityType: "Proposal",
    entityId: proposal.id,
    metadata: { jobId: proposal.jobId, freelancerId: proposal.freelancerId },
  });

  // Contract generation is synchronous and part of the same logical
  // operation as accepting the proposal â€” the client should see the
  // generated Service Agreement immediately, not poll for it. If this
  // throws, the accepted proposal still stands and the accept can be
  // retried safely (see ensureContractForAcceptedProposal).
  const ensured = await ensureContractForAcceptedProposal({
    proposal: acceptedProposal,
    jobTitle: proposal.job.title,
  });
  if (!ensured.contractId) throw new InvalidJobStateError(ensured.error!);

  const contract = await prisma.contract.findUniqueOrThrow({
    where: { id: ensured.contractId },
    include: { milestones: true },
  });

  track({
    userId: params.requestingUserId,
    role: "CLIENT",
    eventName: "proposal.accepted",
    metadata: { jobId: proposal.jobId, proposalId: proposal.id, contractId: contract.id },
  });

  return { proposal: withAttachments(acceptedProposal), contract };
}

export async function withdrawProposal(params: {
  proposalId: string;
  requestingUserId: string;
}) {
  const proposal = await prisma.proposal.findUnique({
    where: { id: params.proposalId },
  });
  if (!proposal) throw new ProposalNotFoundError();
  if (proposal.freelancerId !== params.requestingUserId) {
    throw new ForbiddenRoleError("Not your proposal.");
  }
  if (proposal.status !== "SUBMITTED" && proposal.status !== "SHORTLISTED") {
    throw new InvalidJobStateError(
      `Cannot withdraw a proposal in status ${proposal.status}.`,
    );
  }

  // Conditional claim: only a proposal that is still biddable may be
  // withdrawn. The previous unconditional update could overwrite ACCEPTED
  // after the client accepted it, leaving a contract and an IN_PROGRESS job
  // whose proposal said WITHDRAWN — or let a reject land on an accepted row.
  const claim = await prisma.proposal.updateMany({
    where: {
      id: proposal.id,
      freelancerId: params.requestingUserId,
      status: { in: ["SUBMITTED", "SHORTLISTED"] },
    },
    data: { status: "WITHDRAWN" },
  });
  if (claim.count === 0) {
    throw new InvalidJobStateError(
      "The proposal can no longer be withdrawn: it was already decided.",
    );
  }
  const updated = await prisma.proposal.findUniqueOrThrow({
    where: { id: proposal.id },
  });

  await recordAuditEvent({
    userId: params.requestingUserId,
    eventType: "PROPOSAL_WITHDRAWN",
    entityType: "Proposal",
    entityId: proposal.id,
  });

  return updated;
}
