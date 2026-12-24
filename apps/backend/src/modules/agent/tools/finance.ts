import { z } from "zod";
import { calculateFees, getEscrowFeeConfig } from "../../escrow/fees.js";
import { getWalletSummary } from "../../escrow/wallet.service.js";
import { defineTool } from "../define.js";
import { evidenceDraftSchema } from "../schemas.js";

const feeBreakdownSchema = z.object({
  grossAmountMinor: z.number().int(),
  platformFeeFromFreelancerMinor: z.number().int(),
  platformFeeFromClientMinor: z.number().int(),
  paymentProviderFeeMinor: z.number().int(),
  withholdingTaxMinor: z.number().int(),
  freelancerNetMinor: z.number().int(),
  clientTotalChargeMinor: z.number().int(),
});

/**
 * Pure deterministic fee calculation using the same engine that funds and
 * releases real milestones. No member record is read, so the tool is available
 * to any signed-in actor. Rates are current configuration, not prose.
 */
export const feeCalculateTool = defineTool({
  name: "finance.fees.calculate",
  displayName: "Calculate fees",
  category: "Finance",
  description:
    "Calculate the current Yekis platform, payment-provider and withholding breakdown for an ETB milestone amount.",
  scope: "finance:fees:calculate",
  readOnly: true,
  inputSchema: z
    .object({
      amountMinor: z.number().int().positive().max(1_000_000_000),
    })
    .strict(),
  outputSchema: z.object({
    currency: z.literal("ETB"),
    ...feeBreakdownSchema.shape,
    rates: z.object({
      freelancerPlatformFeeRate: z.number(),
      clientPlatformFeeRate: z.number(),
      paymentProviderFeeRate: z.number(),
    }),
    withholdingTaxInForce: z.boolean(),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input) {
    const breakdown = calculateFees({
      milestoneAmountMinor: input.amountMinor,
    });
    const rates = getEscrowFeeConfig();
    const asOf = new Date().toISOString();
    return {
      currency: "ETB" as const,
      ...breakdown,
      rates,
      // The withholding block is currently disabled in fees.ts; an amount of
      // zero is the honest answer until the remittance channel is approved.
      withholdingTaxInForce: breakdown.withholdingTaxMinor > 0,
      asOf,
      evidence: [
        {
          type: "calculation" as const,
          key: "calculation:fees",
          title: "Deterministic fee calculation",
          facts: {
            currency: "ETB",
            ...breakdown,
            ...rates,
            withholdingTaxInForce: breakdown.withholdingTaxMinor > 0,
          },
          asOf,
        },
      ],
    };
  },
});

const walletSummarySchema = z.object({
  balanceMinor: z.number().int(),
  pendingMinor: z.number().int(),
  availableMinor: z.number().int(),
  currency: z.literal("ETB"),
  asOf: z.string(),
  evidence: z.array(evidenceDraftSchema),
});

/**
 * Self-only wallet read. The actor is injected by the executor; the tool has
 * no userId argument the model could supply.
 */
export const walletSummaryTool = defineTool({
  name: "finance.wallet_summary",
  displayName: "Read wallet summary",
  category: "Finance",
  description:
    "Read the signed-in member's own wallet balance, pending amount and available balance.",
  scope: "finance:wallet:read",
  readOnly: true,
  inputSchema: z.object({}).strict(),
  outputSchema: walletSummarySchema,
  async execute(_input, actor) {
    const summary = await getWalletSummary(actor.userId);
    const asOf = new Date().toISOString();
    return {
      ...summary,
      currency: "ETB" as const,
      asOf,
      evidence: [
        {
          type: "account" as const,
          key: "account:wallet.summary",
          title: "Wallet summary",
          facts: {
            currency: "ETB",
            balanceMinor: summary.balanceMinor,
            pendingMinor: summary.pendingMinor,
            availableMinor: summary.availableMinor,
          },
          asOf,
        },
      ],
    };
  },
});
