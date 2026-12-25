import { z } from "zod";
import { listDisputeSummariesForUser } from "../../disputes/disputeRead.service.js";
import { defineTool } from "../define.js";
import { evidenceDraftSchema } from "../schemas.js";
import {
  buildTicketPreview,
  ticketCategorySchema,
  ticketPreviewDataSchema,
} from "../ticketPreview.js";

/**
 * Pure ticket-preview builder. It writes nothing and issues no confirmation;
 * the service issues the one-time confirmation after this tool returns. The
 * actual confirmed write lives in `tickets.confirmTicket`, not in the
 * read-only agent registry.
 */
export const ticketPrepareTool = defineTool({
  name: "support.ticket.prepare",
  displayName: "Prepare support ticket",
  category: "Support",
  description:
    "Build an editable support-ticket preview from the member's own words. Does not create a ticket or send anything.",
  scope: "support:ticket:prepare",
  readOnly: true,
  inputSchema: z
    .object({
      question: z.string().trim().min(3).max(600).optional(),
      subject: z.string().trim().min(3).max(160).optional(),
      body: z.string().trim().min(5).max(4000).optional(),
      category: ticketCategorySchema.optional(),
    })
    .strict()
    .refine((input) => Boolean(input.question || (input.subject && input.body)), {
      message: "Provide a question or a subject and body",
    }),
  outputSchema: ticketPreviewDataSchema,
  async execute(input) {
    return buildTicketPreview(input);
  },
});

const disputeSummarySchema = z.object({
  id: z.string(),
  subjectKind: z.enum(["CONTRACT", "GIG_ORDER"]),
  subjectTitle: z.string(),
  category: z.string(),
  stage: z.string(),
  outcome: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().nullable(),
  negotiationDeadlineAt: z.string().nullable(),
  mediationDeadlineAt: z.string().nullable(),
  mediatorAssigned: z.boolean(),
});

/**
 * Self-scoped dispute stage read. Only stage metadata and deadlines leave the
 * service; the description, evidence statements/files, mediator notes and
 * award references are never selected.
 */
export const disputeStatusTool = defineTool({
  name: "support.dispute_status",
  displayName: "Read my dispute status",
  category: "Support",
  description:
    "Read the signed-in member's own disputes: category, stage, deadlines, outcome and whether a mediator is assigned. Never returns evidence or free-text statements.",
  scope: "support:dispute:read",
  readOnly: true,
  inputSchema: z
    .object({
      limit: z.number().int().min(1).max(5).optional(),
    })
    .strict(),
  outputSchema: z.object({
    disputes: z.array(disputeSummarySchema),
    asOf: z.string(),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input, actor) {
    const disputes = await listDisputeSummariesForUser(
      actor.userId,
      input.limit ?? 3,
    );
    const asOf = new Date().toISOString();
    return {
      disputes,
      asOf,
      evidence: disputes.map((dispute) => ({
        type: "dispute" as const,
        key: `dispute:${dispute.id}`,
        title: `${dispute.subjectTitle} dispute`,
        facts: {
          disputeId: dispute.id,
          subjectKind: dispute.subjectKind,
          subjectTitle: dispute.subjectTitle,
          category: dispute.category,
          stage: dispute.stage,
          outcome: dispute.outcome,
          createdAt: dispute.createdAt,
          resolvedAt: dispute.resolvedAt,
          negotiationDeadlineAt: dispute.negotiationDeadlineAt,
          mediationDeadlineAt: dispute.mediationDeadlineAt,
          mediatorAssigned: dispute.mediatorAssigned,
        },
        asOf,
      })),
    };
  },
});
