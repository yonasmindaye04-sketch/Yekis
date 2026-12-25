import { z } from "zod";

export const evidenceDraftSchema = z.object({
  type: z.enum([
    "policy",
    "account",
    "calculation",
    "contract",
    "finance",
    "gig",
    "gig_order",
    "job",
    "proposal",
    "dispute",
  ]),
  key: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  facts: z.record(z.string(), z.unknown()),
  asOf: z.string().nullable().optional(),
  articleId: z.string().optional(),
  sourceType: z.string().optional(),
  sourceRef: z.string().optional(),
  version: z.string().optional(),
  updatedAt: z.string().optional(),
});
