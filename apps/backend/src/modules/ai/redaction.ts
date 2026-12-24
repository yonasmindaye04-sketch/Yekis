import type { AssistantContext } from "./types.js";

/**
 * PII redaction for text that crosses the hosted-AI boundary.
 *
 * This is deliberately conservative and format-based: emails, Ethiopian phone
 * numbers and long digit strings (account, UCID or transaction references).
 * Names cannot be detected reliably by a regex, so thread context drops sender
 * names before it is sent to the model and no tool result may include a name.
 * The backend keeps the original records; only the model-visible projection is
 * redacted.
 */

export type PiiKind = "email" | "phone" | "long_number";

interface PiiPattern {
  kind: PiiKind;
  pattern: RegExp;
  replacement: string;
}

const PII_PATTERNS: PiiPattern[] = [
  {
    kind: "email",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    replacement: "[EMAIL]",
  },
  {
    kind: "phone",
    // Ethiopian mobile numbers: +251 9XXXXXXXX / 09XXXXXXXX / 07XXXXXXXX,
    // with optional spaces or hyphens between digit groups.
    pattern: /(?:\+?251|0)[\s-]?(?:9|7)(?:[\s-]?\d){8}\b/g,
    replacement: "[PHONE]",
  },
  {
    kind: "long_number",
    // An account/transaction reference, never a fee or an ordinary amount.
    pattern: /\b\d{9,}\b/g,
    replacement: "[REFERENCE]",
  },
];

/** Replace identifiable values in a string before it is sent to a model. */
export function redactPii(text: string): string {
  if (!text) return text;
  let output = text;
  for (const { pattern, replacement } of PII_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

/** Which kinds of PII a text contains; empty when it is clean. */
export function findPii(text: string): PiiKind[] {
  if (!text) return [];
  const found: PiiKind[] = [];
  for (const { kind, pattern } of PII_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) found.push(kind);
    pattern.lastIndex = 0;
  }
  return found;
}

export function containsPii(text: string): boolean {
  return findPii(text).length > 0;
}

/**
 * Build the model-visible projection of a thread context.
 *
 * Keep the original `AssistantContext` for the deterministic response and
 * provenance; this copy is for prompt construction only. Sender names are
 * dropped because the role is already in the prompt and a name is not needed
 * to draft a reply or summarise a thread.
 */
export function redactAssistantContext(
  context: AssistantContext,
): AssistantContext {
  return {
    ...context,
    subject: redactPii(context.subject),
    customPrompt: redactPii(context.customPrompt),
    currentDraft: redactPii(context.currentDraft),
    messages: context.messages.map((message) => ({
      ...message,
      senderName: "",
      body: redactPii(message.body),
    })),
    contracts: context.contracts.map((contract) => ({
      ...contract,
      title: redactPii(contract.title),
      milestones: contract.milestones.map((milestone) => ({
        ...milestone,
        title: redactPii(milestone.title),
      })),
    })),
    gigs: context.gigs.map((gig) => ({
      ...gig,
      title: redactPii(gig.title),
    })),
  };
}
