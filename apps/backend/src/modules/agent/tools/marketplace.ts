import { z } from "zod";
import { listContractsForUser } from "../../contracts/contractRead.service.js";
import { listGigOrderSummaries, listGigSummaries } from "../../gigs/gigRead.service.js";
import {
  listJobSummariesForClient,
  listProposalSummariesForFreelancer,
} from "../../jobs/jobRead.service.js";
import { defineTool } from "../define.js";
import { evidenceDraftSchema } from "../schemas.js";

const milestoneSchema = z.object({
  id: z.string(),
  title: z.string(),
  amountMinor: z.number().int(),
  escrowState: z.string(),
  dueDate: z.string(),
  submittedAt: z.string().nullable(),
  autoReleaseAt: z.string().nullable(),
  releasedAt: z.string().nullable(),
});

const contractSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  role: z.enum(["CLIENT", "FREELANCER"]),
  fullyExecuted: z.boolean(),
  createdAt: z.string(),
  milestones: z.array(milestoneSchema),
});

/**
 * Self-scoped contract and milestone read. The actor comes from the executor;
 * there is no user id argument. The projection excludes counterparties and
 * free-text contract content.
 */
export const contractsTool = defineTool({
  name: "marketplace.contracts",
  displayName: "Read my contracts",
  category: "Marketplace",
  description:
    "Read the signed-in member's own contracts and milestones with status, amounts, escrow state and due dates.",
  scope: "marketplace:contracts:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    contracts: z.array(contractSchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const asOf = new Date().toISOString();
    const contracts = await listContractsForUser(actor.userId, input.limit ?? 3);
    return {
      contracts,
      asOf,
      evidence: contracts.map((contract) => ({
        type: "contract" as const,
        key: `contract:${contract.id}`,
        title: contract.title,
        facts: {
          contractId: contract.id,
          title: contract.title,
          status: contract.status,
          role: contract.role,
          fullyExecuted: contract.fullyExecuted,
          milestones: contract.milestones.map((milestone) => ({
            title: milestone.title,
            amountMinor: milestone.amountMinor,
            escrowState: milestone.escrowState,
            dueDate: milestone.dueDate,
          })),
        },
        asOf,
      })),
    };
  },
});

const gigPackageSchema = z.object({
  tier: z.string(),
  title: z.string(),
  priceMinor: z.number().int(),
  deliveryDays: z.number().int(),
});

const gigSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  status: z.string(),
  ratingAverage: z.number(),
  ratingCount: z.number().int(),
  orderCount: z.number().int(),
  createdAt: z.string(),
  packages: z.array(gigPackageSchema),
});

/**
 * Self-scoped gig read. Only titles, status, price/delivery counts and
 * package prices leave the service — never descriptions, requirements,
 * uploads or moderation notes.
 */
export const gigsTool = defineTool({
  name: "marketplace.gigs",
  displayName: "Read my gigs",
  category: "Marketplace",
  description:
    "Read the signed-in member's own gigs with status, package prices, delivery days, rating and order count.",
  scope: "marketplace:gigs:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    gigs: z.array(gigSchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const gigs = await listGigSummaries(actor.userId, input.limit ?? 3);
    const asOf = new Date().toISOString();
    return {
      gigs,
      asOf,
      evidence: gigs.map((gig) => ({
        type: "gig" as const,
        key: `gig:${gig.id}`,
        title: gig.title,
        facts: {
          gigId: gig.id,
          title: gig.title,
          category: gig.category,
          status: gig.status,
          ratingAverage: gig.ratingAverage,
          ratingCount: gig.ratingCount,
          orderCount: gig.orderCount,
          createdAt: gig.createdAt,
          packages: gig.packages,
        },
        asOf,
      })),
    };
  },
});

const gigOrderSchema = z.object({
  id: z.string(),
  gigTitle: z.string(),
  packageTitle: z.string(),
  role: z.enum(["CLIENT", "FREELANCER"]),
  status: z.string(),
  escrowState: z.string(),
  totalChargeMinor: z.number().int(),
  revisionStatus: z.string(),
  revisionsUsed: z.number().int(),
  createdAt: z.string(),
  submittedAt: z.string().nullable(),
  autoReleaseAt: z.string().nullable(),
  releasedAt: z.string().nullable(),
  hasDispute: z.boolean(),
  hasReview: z.boolean(),
});

/**
 * Self-scoped gig-order read in both directions. Counterparty names,
 * requirement answers, deliverable URLs and attachments are not selected.
 */
export const gigOrdersTool = defineTool({
  name: "marketplace.job_orders",
  displayName: "Read my gig orders",
  category: "Marketplace",
  description:
    "Read the signed-in member's own gig orders as buyer or seller: status, escrow state, total, dates and revision state.",
  scope: "marketplace:gig_orders:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    orders: z.array(gigOrderSchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const orders = await listGigOrderSummaries(actor.userId, input.limit ?? 3);
    const asOf = new Date().toISOString();
    return {
      orders,
      asOf,
      evidence: orders.map((order) => ({
        type: "gig_order" as const,
        key: `gig_order:${order.id}`,
        title: order.gigTitle,
        facts: {
          orderId: order.id,
          gigTitle: order.gigTitle,
          packageTitle: order.packageTitle,
          role: order.role,
          status: order.status,
          escrowState: order.escrowState,
          totalChargeMinor: order.totalChargeMinor,
          revisionStatus: order.revisionStatus,
          revisionsUsed: order.revisionsUsed,
          createdAt: order.createdAt,
          submittedAt: order.submittedAt,
          autoReleaseAt: order.autoReleaseAt,
          releasedAt: order.releasedAt,
          hasDispute: order.hasDispute,
          hasReview: order.hasReview,
        },
        asOf,
      })),
    };
  },
});

const jobSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  status: z.string(),
  budgetMinMinor: z.number().int(),
  budgetMaxMinor: z.number().int(),
  deadline: z.string(),
  createdAt: z.string(),
  proposalCount: z.number().int(),
  hasContract: z.boolean(),
});

/**
 * Self-scoped read of jobs the member posted as a client. No descriptions,
 * screening questions, proposals or counterparties are selected.
 */
export const jobsTool = defineTool({
  name: "marketplace.jobs",
  displayName: "Read my job postings",
  category: "Marketplace",
  description:
    "Read the signed-in member's own job postings with status, budget range, deadline, proposal count and whether a contract exists.",
  scope: "marketplace:jobs:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    jobs: z.array(jobSchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const jobs = await listJobSummariesForClient(actor.userId, input.limit ?? 3);
    const asOf = new Date().toISOString();
    return {
      jobs,
      asOf,
      evidence: jobs.map((job) => ({
        type: "job" as const,
        key: `job:${job.id}`,
        title: job.title,
        facts: {
          jobId: job.id,
          title: job.title,
          category: job.category,
          status: job.status,
          budgetMinMinor: job.budgetMinMinor,
          budgetMaxMinor: job.budgetMaxMinor,
          deadline: job.deadline,
          createdAt: job.createdAt,
          proposalCount: job.proposalCount,
          hasContract: job.hasContract,
        },
        asOf,
      })),
    };
  },
});

const proposalSchema = z.object({
  id: z.string(),
  jobTitle: z.string(),
  jobStatus: z.string(),
  status: z.string(),
  quotedAmountMinor: z.number().int(),
  estimatedDays: z.number().int(),
  createdAt: z.string(),
  hasContract: z.boolean(),
});

/**
 * Self-scoped read of proposals the member submitted. Cover letters,
 * milestone breakdowns, screening answers, attachments and the client's
 * identity are not selected.
 */
export const proposalsTool = defineTool({
  name: "marketplace.proposals",
  displayName: "Read my proposals",
  category: "Marketplace",
  description:
    "Read the signed-in member's own submitted proposals with status, quoted amount, estimated days, job status and whether a contract exists.",
  scope: "marketplace:proposals:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    proposals: z.array(proposalSchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const proposals = await listProposalSummariesForFreelancer(
      actor.userId,
      input.limit ?? 3,
    );
    const asOf = new Date().toISOString();
    return {
      proposals,
      asOf,
      evidence: proposals.map((proposal) => ({
        type: "proposal" as const,
        key: `proposal:${proposal.id}`,
        title: proposal.jobTitle,
        facts: {
          proposalId: proposal.id,
          jobTitle: proposal.jobTitle,
          jobStatus: proposal.jobStatus,
          status: proposal.status,
          quotedAmountMinor: proposal.quotedAmountMinor,
          estimatedDays: proposal.estimatedDays,
          createdAt: proposal.createdAt,
          hasContract: proposal.hasContract,
        },
        asOf,
      })),
    };
  },
});
