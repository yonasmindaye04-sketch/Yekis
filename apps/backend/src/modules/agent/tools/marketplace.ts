import { z } from "zod";
import { listContractsForUser } from "../../contracts/contractRead.service.js";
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
