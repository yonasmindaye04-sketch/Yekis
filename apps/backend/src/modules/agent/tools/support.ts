import { z } from "zod";
import { defineTool } from "../define.js";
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
