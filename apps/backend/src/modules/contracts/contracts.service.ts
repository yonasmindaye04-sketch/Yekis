import { z } from "zod";
import { MilestonePlanItem } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { track } from "../../lib/engagement/events.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { getSignedObjectUrl } from "../../lib/objectStore.js";
import {
  contractDocumentExists,
  newContractDocumentKey,
  uploadContractDocument,
} from "./contractStorage.js";
import {
  generateServiceAgreementPdf,
  SERVICE_AGREEMENT_TEMPLATE_VERSION,
} from "./serviceAgreement.template.js";
import { notificationQueue } from "../../queue/queues.js";
import { recalculateUserStats } from "../profiles/profile.service.js";

export class ContractNotFoundError extends Error {}
export class NotContractPartyError extends Error {}
export class AlreadyAcceptedError extends Error {}
export class ProposalNotAcceptedError extends Error {}
export class CoolingOffExpiredError extends Error {}
export class ContractWorkAlreadyStartedError extends Error {}
export class ContractDocumentUnavailableError extends Error {}

const MilestoneBreakdown = z.array(MilestonePlanItem).min(1);

/**
 * The agreement is rendered from the proposal the client accepted, so these
 * are the columns the renderer reads — nothing else on either row is needed.
 */
type ProposalForAgreement = {
  id: string;
  jobId: string;
  freelancerId: string;
  quotedAmountMinor: number;
  estimatedDays: number;
  milestoneBreakdown: unknown;
  job: { id: string; title: string; description: string; clientId: string };
  freelancer: { email: string };
};

/**
 * The milestone schedule the agreement is built from: the freelancer's own
 * breakdown, which is what the two parties agreed to by accepting the
 * proposal.
 *
 * A breakdown that no longer parses (a legacy row, or a hand-edited one) must
 * not be able to stop the contract from existing — the acceptance is already
 * binding at that point. Fall back to a single milestone for the quoted amount
 * so the parties can still sign, fund and complete the work; the mismatch is
 * logged so it can be corrected.
 */
function milestonePlanFor(proposal: ProposalForAgreement): MilestonePlanItem[] {
  const parsed = MilestoneBreakdown.safeParse(proposal.milestoneBreakdown);
  if (parsed.success) return parsed.data;

  logger.warn(
    { proposalId: proposal.id, issues: parsed.error.flatten() },
    "Accepted proposal has an unusable milestone breakdown; falling back to one milestone for the quoted amount",
  );

  const days = Math.max(1, proposal.estimatedDays);
  const dueDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return [
    {
      title: "Full project delivery",
      amount: { amountMinor: proposal.quotedAmountMinor, currency: "ETB" },
      dueDate: dueDate.toISOString().slice(0, 10),
    },
  ];
}

/**
 * Renders the Service Agreement and stores it under `storagePath`.
 *
 * Both steps are external and fallible (pdf-lib encoding, object-store
 * reachability). Neither is allowed to decide whether the contract exists:
 * the parties' acceptance is already recorded, and a contract the platform
 * cannot show — or a Service Agreement that is never created — is exactly the
 * "it says accepted but there is no agreement" state this function exists to
 * prevent. The caller writes the Contract row whatever this returns; a `false`
 * is retried on the download path (ensureContractDocument).
 */
async function storeServiceAgreement(params: {
  proposal: ProposalForAgreement;
  client: { email: string };
  milestonePlan: MilestonePlanItem[];
  storagePath: string;
}): Promise<boolean> {
  const totalAmountMinor = params.milestonePlan.reduce(
    (sum, m) => sum + m.amount.amountMinor,
    0,
  );

  try {
    const pdfBytes = await generateServiceAgreementPdf({
      contractId: params.proposal.jobId, // placeholder id in the PDF body itself; the real Contract.id is assigned by the caller
      jobTitle: params.proposal.job.title,
      jobDescription: params.proposal.job.description,
      clientEmail: params.client.email,
      freelancerEmail: params.proposal.freelancer.email,
      milestones: params.milestonePlan.map((m) => ({
        title: m.title,
        amountMinor: m.amount.amountMinor,
        dueDate: new Date(m.dueDate),
      })),
      totalAmountMinor,
      generatedAt: new Date(),
    });

    await uploadContractDocument({
      jobId: params.proposal.jobId,
      fileBuffer: pdfBytes,
      key: params.storagePath,
    });
    return true;
  } catch (err) {
    // Deliberately swallowed: see the docstring. The Contract row is what
    // makes the agreement real; the PDF is retried by ensureContractDocument()
    // when a party asks for it.
    logger.error(
      { err, proposalId: params.proposal.id, storagePath: params.storagePath },
      "Service Agreement PDF could not be stored; the contract is created and the document will be regenerated on download",
    );
    return false;
  }
}

/**
 * The handoff point referenced by the TODO in proposals.service.ts. Called
 * right after a proposal is marked ACCEPTED (same request, same logical
 * transaction boundary at the call site) — not on a queue, since the client
 * is waiting to see the generated contract immediately.
 *
 * Seeds Milestone rows from the freelancer's accepted milestoneBreakdown
 * (not the client's original proposedMilestones on the Job) â€” that's what
 * the two parties actually agreed to via the accepted proposal.
 *
 * Order matters: the Contract row is written even when the PDF cannot be
 * rendered or uploaded, because an accepted proposal with no contract row is
 * invisible on BOTH sides (the freelancer's Contracts page lists rows, not
 * proposals) and cannot be repaired from the UI.
 */
export async function createContractFromProposal(proposalId: string) {
  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    include: { job: true, freelancer: true },
  });
  if (!proposal) throw new ContractNotFoundError("Proposal not found.");
  if (proposal.status !== "ACCEPTED") {
    throw new ProposalNotAcceptedError(
      "Contract can only be created from an ACCEPTED proposal.",
    );
  }

  const client = await prisma.user.findUniqueOrThrow({
    where: { id: proposal.job.clientId },
  });

  const milestonePlan = milestonePlanFor(proposal);

  // Named before the upload so the row and a later recovery retry agree on
  // the object they are talking about.
  const storagePath = newContractDocumentKey(proposal.jobId);
  await storeServiceAgreement({ proposal, client, milestonePlan, storagePath });

  const contract = await prisma.$transaction(async (tx) => {
    /**
     * The statutory 7-day cooling-off window (Electronic Transactions
     * Proclamation No. 1205/2020) starts the moment the contract exists.
     *
     * This field was documented in the schema as "set to createdAt + 7 days
     * by createContractFromProposal()" but was never actually written, so
     * `cancellableUntil` was always NULL. `cancelDuringCoolingOff()` treats
     * a NULL as "the window has expired", which meant the right the Terms
     * of Service promise the client was never actually available — the
     * whole code path was unreachable. Writing it here is what arms it.
     *
     * It is computed from the creation instant rather than left to the
     * database default so the value is explicit, testable, and can move if
     * counsel changes the window.
     */
    const cancellableUntil = new Date(
      Date.now() + env.COOLING_OFF_DAYS * 24 * 60 * 60 * 1000,
    );

    const created = await tx.contract.create({
      data: {
        jobId: proposal.jobId,
        clientId: proposal.job.clientId,
        freelancerId: proposal.freelancerId,
        templateVersion: SERVICE_AGREEMENT_TEMPLATE_VERSION,
        documentStoragePath: storagePath,
        cancellableUntil,
        milestones: {
          create: milestonePlan.map((m) => ({
            title: m.title,
            amountMinor: m.amount.amountMinor,
            dueDate: new Date(m.dueDate),
          })),
        },
      },
      include: { milestones: true },
    });
    return created;
  });

  await recordAuditEvent({
    eventType: "CONTRACT_GENERATED",
    entityType: "Contract",
    entityId: contract.id,
    metadata: {
      jobId: proposal.jobId,
      proposalId,
      templateVersion: SERVICE_AGREEMENT_TEMPLATE_VERSION,
      cancellableUntil: contract.cancellableUntil,
      coolingOffDays: env.COOLING_OFF_DAYS,
    },
  });

  track({
    userId: contract.clientId,
    role: "CLIENT",
    eventName: "contract.created",
    metadata: { contractId: contract.id, jobId: proposal.jobId },
  });
  track({
    userId: contract.freelancerId,
    role: "FREELANCER",
    eventName: "contract.created",
    metadata: { contractId: contract.id, jobId: proposal.jobId },
  });

  return contract;
}

export async function getContract(userId: string, contractId: string) {
  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    include: {
      milestones: true,
      job: true,
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      freelancer: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
  });
  if (!contract) throw new ContractNotFoundError();
  if (contract.clientId !== userId && contract.freelancerId !== userId) {
    throw new NotContractPartyError("Not a party to this contract.");
  }
  return contract;
}

/**
 * Re-renders and re-uploads the agreement for an existing contract whose bytes
 * never reached the object store. Returns the storage key, or null when the
 * PDF still cannot be produced.
 *
 * The key already on the row is reused: recovery must not leave a trail of
 * orphaned objects, and it must not change what the row points at. A row whose
 * key is somehow empty gets a fresh one, persisted only after a successful
 * upload.
 */
async function ensureContractDocument(contract: {
  id: string;
  jobId: string;
  documentStoragePath: string;
}): Promise<string | null> {
  const proposal = await prisma.proposal.findFirst({
    where: { jobId: contract.jobId, status: "ACCEPTED" },
    include: { job: true, freelancer: true },
  });
  if (!proposal) {
    logger.error(
      { contractId: contract.id, jobId: contract.jobId },
      "Cannot regenerate the Service Agreement: the accepted proposal for this job is missing",
    );
    return null;
  }

  const client = await prisma.user.findUnique({
    where: { id: proposal.job.clientId },
  });
  if (!client) return null;

  const storagePath =
    contract.documentStoragePath || newContractDocumentKey(contract.jobId);
  const stored = await storeServiceAgreement({
    proposal,
    client,
    milestonePlan: milestonePlanFor(proposal),
    storagePath,
  });
  if (!stored) return null;

  if (storagePath !== contract.documentStoragePath) {
    await prisma.contract.update({
      where: { id: contract.id },
      data: { documentStoragePath: storagePath },
    });
  }

  logger.info(
    { contractId: contract.id, storagePath },
    "Recovered the Service Agreement PDF for a contract whose first upload failed",
  );
  return storagePath;
}

/**
 * The temporary signed URL for a contract's Service Agreement PDF.
 *
 * Signing a URL never checks that the object exists, so a contract created
 * while the object store was unreachable used to hand the user a link that
 * answered NoSuchKey. The object is checked first and, when it is missing, the
 * agreement is rendered and uploaded again before the URL is returned.
 */
export async function getContractDocumentUrl(params: {
  userId: string;
  contractId: string;
}): Promise<{ url: string }> {
  const contract = await getContract(params.userId, params.contractId);

  let storagePath = contract.documentStoragePath;
  let inStore = false;
  try {
    inStore = await contractDocumentExists(storagePath);
  } catch (err) {
    // Unreachable store: try to (re)upload; that call reports its own failure.
    logger.warn(
      { err, contractId: contract.id },
      "Object store unreachable while checking the Service Agreement PDF",
    );
  }

  if (!inStore) {
    const recovered = await ensureContractDocument(contract);
    if (!recovered) {
      throw new ContractDocumentUnavailableError(
        "The Service Agreement PDF could not be prepared right now. Try again in a moment.",
      );
    }
    storagePath = recovered;
  }

  return { url: await getSignedObjectUrl(storagePath) };
}

/**
 * Repairs the state this platform can actually reach in production: a proposal
 * marked ACCEPTED whose Contract row was never written (the PDF render or the
 * object-store upload threw before the row existed, in a build where that
 * aborted the whole creation).
 *
 * The accept flow is now safe against that, but rows written before the fix —
 * or by a future failure in the DB write itself — would otherwise stay
 * invisible forever: the Contracts page lists Contract rows, so an accepted
 * proposal with no contract simply does not appear anywhere, on either side.
 *
 * Idempotent and safe to call on read: it looks only at ACCEPTED proposals
 * whose job has no contract, and the unique Contract.jobId makes a duplicate
 * creation fail harmlessly.
 */
export async function ensureContractsForAcceptedProposals(
  params: { userId?: string; limit?: number } = {},
): Promise<{ created: number; failed: number }> {
  const stranded = await prisma.proposal.findMany({
    where: {
      status: "ACCEPTED",
      job: { contract: { is: null } },
      ...(params.userId
        ? {
            OR: [
              { freelancerId: params.userId },
              { job: { clientId: params.userId } },
            ],
          }
        : {}),
    },
    select: { id: true, jobId: true },
    orderBy: { createdAt: "asc" },
    take: params.limit ?? 25,
  });

  let created = 0;
  let failed = 0;

  for (const proposal of stranded) {
    try {
      const contract = await createContractFromProposal(proposal.id);
      // The accept transaction moves the job itself; this only repairs a job
      // that was left OPEN around a stranded acceptance.
      await prisma.job.updateMany({
        where: { id: proposal.jobId, status: "OPEN" },
        data: { status: "IN_PROGRESS" },
      });
      created += 1;
      logger.info(
        { proposalId: proposal.id, contractId: contract.id },
        "Created the missing Service Agreement for an already-accepted proposal",
      );
    } catch (err) {
      // A concurrent request (or the other party's page load) won the race and
      // created the contract first: that is success, not a failure.
      if (
        typeof err === "object" &&
        err !== null &&
        (err as { code?: string }).code === "P2002"
      ) {
        created += 1;
        continue;
      }
      failed += 1;
      logger.error(
        { err, proposalId: proposal.id },
        "Could not create the missing Service Agreement for an accepted proposal",
      );
    }
  }

  return { created, failed };
}

/**
 * Digital acceptance â€” required from BOTH parties before escrow funding
 * can begin (enforced by the Escrow module checking both timestamps, not
 * by this function). Each acceptance is independently timestamped and
 * immutable, per the Electronic Transactions Proclamation No. 1205/2020
 * recognition of e-signatures.
 */
export async function acceptContract(userId: string, contractId: string) {
  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
  });
  if (!contract) throw new ContractNotFoundError();

  const isClient = contract.clientId === userId;
  const isFreelancer = contract.freelancerId === userId;
  if (!isClient && !isFreelancer)
    throw new NotContractPartyError("Not a party to this contract.");

  if (isClient && contract.clientAcceptedAt)
    throw new AlreadyAcceptedError("Client already accepted.");
  if (isFreelancer && contract.freelancerAcceptedAt) {
    throw new AlreadyAcceptedError("Freelancer already accepted.");
  }

  const updated = await prisma.contract.update({
    where: { id: contractId },
    data: isClient
      ? { clientAcceptedAt: new Date() }
      : { freelancerAcceptedAt: new Date() },
    include: { job: { select: { title: true } } },
  });

  await recordAuditEvent({
    userId,
    eventType: "CONTRACT_ACCEPTED",
    entityType: "Contract",
    entityId: contractId,
    metadata: { role: isClient ? "CLIENT" : "FREELANCER" },
  });

  const fullyExecuted =
    !!updated.clientAcceptedAt && !!updated.freelancerAcceptedAt;
  if (fullyExecuted) {
    await recordAuditEvent({
      eventType: "CONTRACT_FULLY_EXECUTED",
      entityType: "Contract",
      entityId: contractId,
    });
    
    // Notify the client that escrow funding is now available
    await notificationQueue.add("contract-executed", {
      userId: updated.clientId,
      type: "contract-executed",
      message: `Your contract for "${updated.job.title}" is fully executed! You can now fund the first milestone.`,
      metadata: { contractId },
    });
    
    // Notify the freelancer as well
    await notificationQueue.add("contract-executed", {
      userId: updated.freelancerId,
      type: "contract-executed",
      message: `The contract for "${updated.job.title}" has been signed by both parties. Wait for the client to fund the first milestone before beginning work.`,
      metadata: { contractId },
    });

    track({
      userId: updated.clientId,
      role: "CLIENT",
      eventName: "contract.executed",
      metadata: { contractId },
    });
    track({
      userId: updated.freelancerId,
      role: "FREELANCER",
      eventName: "contract.executed",
      metadata: { contractId },
    });
  }

  return { ...updated, fullyExecuted };
}

/**
 * Recomputes and persists Contract.status. Called from escrow.service.ts
 * whenever a milestone reaches a terminal escrow state (RELEASED, REFUNDED,
 * or PARTIAL_REFUND) â€” a contract is COMPLETED once every one of its
 * milestones has landed in one of those three states. This is what
 * Review.isEligible (profiles/reviews feature) should actually check
 * instead of a Contract.status field that didn't previously exist.
 */
const TERMINAL_ESCROW_STATES = ["RELEASED", "REFUNDED", "PARTIAL_REFUND"];

/**
 * T2-E: Statutory 7-day cooling-off cancellation â€” Electronic Transactions
 * Proclamation No. 1205/2020 grants the consumer (client) a right to cancel
 * without penalty before service begins. The auto-release worker already
 * defers to `cancellableUntil`; this is the client-side exercise path the
 * schema comment promised.
 *
 * Rules enforced here:
 *   1. Only the CLIENT party of the contract may invoke it.
 *   2. Only while cancellableUntil is in the future.
 *   3. ONLY while every milestone is still PAYMENT_PENDING â€” the instant any
 *      funds are held (provider or wallet funding), "service has begun" and
 *      the statutory right no longer applies.
 * No money moves: by rule 3 there is nothing in escrow to refund.
 */
export async function cancelDuringCoolingOff(params: {
  userId: string;
  contractId: string;
}) {
  const contract = await prisma.contract.findUnique({
    where: { id: params.contractId },
    select: {
      id: true,
      clientId: true,
      status: true,
      cancellableUntil: true,
      milestones: { select: { escrowState: true } },
    },
  });

  if (!contract) throw new ContractNotFoundError();
  if (contract.clientId !== params.userId) throw new NotContractPartyError();

  if (!contract.cancellableUntil || contract.cancellableUntil <= new Date()) {
    throw new CoolingOffExpiredError(
      "The 7-day cooling-off window for this contract has expired.",
    );
  }

  const progressedMilestone = contract.milestones.find(
    (m) => m.escrowState !== "PAYMENT_PENDING",
  );
  if (progressedMilestone) {
    throw new ContractWorkAlreadyStartedError(
      "Cooling-off cancellation is only available before work begins (no milestone funded).",
    );
  }

  // Atomic claim so a concurrent accept/termination can't interleave.
  const claim = await prisma.contract.updateMany({
    where: { id: contract.id, status: "ACTIVE" },
    data: { status: "CANCELLED" },
  });

  if (claim.count === 0) {
    throw new AlreadyAcceptedError("Contract is no longer active.");
  }

  await recordAuditEvent({
    userId: params.userId,
    eventType: "CONTRACT_CANCELLED_COOLING_OFF",
    entityType: "Contract",
    entityId: contract.id,
    metadata: {
      cancellableUntil: contract.cancellableUntil,
      legalBasis:
        "Electronic Transactions Proclamation No. 1205/2020 - Art. cooling-off right",
    },
  });

  return prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
}

export async function checkAndUpdateContractCompletion(milestoneId: string) {
  const milestone = await prisma.milestone.findUniqueOrThrow({
    where: { id: milestoneId },
    select: { contractId: true },
  });

  const siblingMilestones = await prisma.milestone.findMany({
    where: { contractId: milestone.contractId },
    select: { escrowState: true },
  });

  const allTerminal = siblingMilestones.every((m) =>
    TERMINAL_ESCROW_STATES.includes(m.escrowState),
  );
  if (!allTerminal) return;

  const completed = await prisma.contract.update({
    where: { id: milestone.contractId },
    data: { status: "COMPLETED" },
    select: { id: true, clientId: true, freelancerId: true },
  });

  await recordAuditEvent({
    eventType: "CONTRACT_COMPLETED",
    entityType: "Contract",
    entityId: milestone.contractId,
  });

  try {
    await recalculateUserStats(completed.freelancerId);
    await recalculateUserStats(completed.clientId);
  } catch (err) {
    logger.warn(
      { err, contractId: completed.id },
      "Failed to recalculate user stats after contract completion",
    );
  }
}
