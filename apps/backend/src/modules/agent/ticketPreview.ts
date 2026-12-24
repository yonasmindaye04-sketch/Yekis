import { z } from "zod";
import { sha256 } from "../ai/chunking.js";
import type { TicketCategory, TicketPreviewData } from "./types.js";

export const ticketCategorySchema = z.enum([
  "GENERAL",
  "PAYMENT",
  "CONTRACT",
  "KYC",
  "ACCOUNT",
  "DISPUTE",
  "OTHER",
]);

export const ticketPreviewDataSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  body: z.string().trim().min(5).max(4000),
  category: ticketCategorySchema,
  urgency: z.enum(["NORMAL", "HIGH"]),
});

export interface TicketPreviewRequest {
  question?: string;
  subject?: string;
  body?: string;
  category?: TicketCategory;
}

const CATEGORY_PATTERNS: Array<{ category: TicketCategory; pattern: RegExp }> = [
  {
    category: "DISPUTE",
    pattern: /\b(?:dispute|arbitration|mediation|claim|conflict)\b/i,
  },
  {
    category: "KYC",
    pattern: /\b(?:kyc|verification|verify|fayda|document|tier|rejected)\b/i,
  },
  {
    category: "ACCOUNT",
    pattern: /\b(?:login|log in|password|account|suspend|hack|unauthori[sz]ed|blocked|locked)\b/i,
  },
  {
    category: "PAYMENT",
    pattern: /\b(?:payment|payout|refund|top.?up|withdraw|balance|telebirr|cbe|mpesa|m-pesa|charge)\b/i,
  },
  {
    category: "CONTRACT",
    pattern: /\b(?:contract|milestone|escrow|deliverable|acceptance|proposal)\b/i,
  },
];

const HIGH_URGENCY_PATTERN =
  /\b(?:fraud|unauthori[sz]ed|stolen|hacked|suspend(?:ed)?|urgent|threat|data loss|self[- ]?harm)\b/i;

const TICKET_REQUEST_LEAD =
  /^(?:(?:please|pls)\s+)?(?:(?:i\s+(?:want|need|would like|'d like)\s+to\s+)?(?:open|create|raise|file|start|submit)\s+(?:a\s+)?(?:support\s+|new\s+)?ticket(?:\s+(?:about|for|regarding|on))?[:\s-]*)/i;

export function inferTicketCategory(text: string): TicketCategory {
  for (const { category, pattern } of CATEGORY_PATTERNS) {
    if (pattern.test(text)) return category;
  }
  return "GENERAL";
}

export function inferTicketUrgency(text: string): "NORMAL" | "HIGH" {
  return HIGH_URGENCY_PATTERN.test(text) ? "HIGH" : "NORMAL";
}

function deriveSubject(question: string): string {
  const cleaned = question.replace(TICKET_REQUEST_LEAD, "").trim();
  const firstLine = (cleaned || question).split(/[.!?\n]/)[0]?.trim() ?? "";
  return (firstLine || "Support request").slice(0, 160);
}

/**
 * Build the editable ticket preview from the member's words. This is pure:
 * it writes nothing and issues no confirmation. The member's own text is the
 * body unless they explicitly edit it; no AI-generated fact is inserted.
 */
export function buildTicketPreview(input: TicketPreviewRequest): TicketPreviewData {
  const question = input.question?.trim() ?? "";
  const subject = (input.subject?.trim() || deriveSubject(question || input.body || ""))
    .slice(0, 160);
  const body = (input.body?.trim() || question || subject).slice(0, 4000);
  const categoryText = `${subject}\n${body}`;
  const category = input.category ?? inferTicketCategory(categoryText);
  const urgency = inferTicketUrgency(categoryText);
  // Fall back to a valid non-empty label if the member wrote only an empty
  // question or a very short string; route validation normally prevents this.
  return {
    subject: subject.length >= 3 ? subject : "Support request",
    body: body.length >= 5 ? body : `${subject} (support request)`,
    category,
    urgency,
  };
}

/** Stable hash of the exact editable fields that must match on confirmation. */
export function ticketPreviewHash(preview: TicketPreviewData): string {
  return sha256(
    JSON.stringify({
      subject: preview.subject.trim(),
      body: preview.body.trim(),
      category: preview.category,
    }),
  );
}
