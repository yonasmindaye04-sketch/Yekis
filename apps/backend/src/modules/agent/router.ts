/**
 * Deterministic router for the agent's first release.
 *
 * The model does not choose tools yet. These regexes pick one of three
 * read-only flows; anything that is not clearly a member-data question goes
 * through the existing grounded policy answer. When data is missing (for
 * example, a fee question with no amount) the router asks one focused
 * clarification instead of guessing.
 */

export type AgentRoute =
  | { kind: "wallet_summary" }
  | { kind: "transactions" }
  | { kind: "profile_summary" }
  | { kind: "contract_status" }
  | { kind: "gigs" }
  | { kind: "gig_orders" }
  | { kind: "jobs" }
  | { kind: "proposals" }
  | { kind: "dispute_status" }
  | { kind: "verification_status" }
  | { kind: "support_ticket" }
  | { kind: "fee_calculation"; amountMinor: number }
  | { kind: "fee_clarification" }
  | { kind: "policy" };

const WALLET_BALANCE_RE =
  /\b(?:my|the)\s+(?:wallet\s+)?balance\b|\b(?:wallet|available|pending)\s+balance\b|\bhow much (?:money\s+|funds\s+)?(?:do i have|is in (?:my|the) wallet)\b|\bbalance (?:in|of) (?:my|the) wallet\b|\bwhat(?:'s| is) (?:left )?(?:in|on) my wallet\b/i;

const CONTRACT_STATUS_RE =
  /\b(?:my|mine|our)\s+(?:contracts?|milestones?)\b|\b(?:contract|milestone)\s+(?:status|progress|state)\b|\bwhat(?:'s| is) the status of (?:my|the) (?:contract|milestone)\b|\bwhere (?:is|does) my (?:contract|milestone)\b/i;

const VERIFICATION_STATUS_RE =
  /\b(?:verification|kyc)\s+(?:status|tier|review)\b|\b(?:my|the)\s+(?:verification|kyc)\b|\bam i verified\b|\b(?:is|are) my (?:documents|verification)\b/i;

const TRANSACTIONS_RE =
  /\b(?:my|recent)\b[\s\S]{0,30}\b(?:transactions?|movements?|wallet history|payment history|wallet statement|bank statement)\b|\b(?:transactions?|movements?|wallet history|payment history|wallet statement)\b[\s\S]{0,30}\b(?:my|recent)\b/i;

const PROFILE_SUMMARY_RE =
  /\b(?:my|the)\s+profile\s+(?:completeness|status|summary)\b|\bprofile\s+(?:completeness|status|summary)\s+(?:for me|of mine)\b|\bhow complete is my profile\b|\bam i available for work\b|\bmy profile completeness\b/i;

const GIG_ORDERS_RE =
  /\b(?:my|our)\s+(?:recent\s+)?(?:gig\s+|job\s+)?orders?\b|\brecent\s+(?:gig\s+|job\s+)?orders?\b|\borders?\s+(?:on|from|for)\s+(?:my|our)\s+(?:gigs?|jobs?)\b|\b(?:gig\s+|job\s+)?orders?\s+(?:i|we)\s+(?:placed|received|made|ordered)\b/i;

const GIGS_RE =
  /\b(?:my|our)\s+(?:gigs?|gig\s+listings?|service\s+listings?)\b|\bgigs?\s+(?:i|we)\s+(?:offer|sell|created|published|have)\b|\b(?:what|which)\s+gigs?\s+(?:do|have|are)\s+(?:i|we|mine)\b|\bdo\s+(?:i|we)\s+have\s+any\s+gigs?\b/i;

const PROPOSALS_RE =
  /\b(?:my|our)\s+(?:job\s+)?proposals?\b|\bproposals?\s+(?:i|we)\s+(?:sent|submitted|made|have)\b|\b(?:what|which)\s+proposals?\s+(?:do|have|did)\s+(?:i|we)\b|\b(?:status|state)\s+of\s+(?:my|our|the)\s+proposal\b/i;

const JOBS_RE =
  /\b(?:my|our)\s+(?:job\s+)?(?:postings?|posted\s+jobs?)\b|\b(?:my|our)\s+jobs?\b|\bjobs?\s+(?:i|we)\s+(?:posted|published|created)\b|\b(?:what|which)\s+jobs?\s+(?:do|did|have)\s+(?:i|we)\s+(?:post|posted|have|create|created)?\b|\bstatus\s+of\s+(?:my|our)\s+job\b/i;

const DISPUTE_STATUS_RE =
  /\b(?:my|our)\s+(?:open\s+|active\s+|current\s+)?disputes?\b|\bdispute\s+(?:status|stage|state|progress)\b|\bstatus\s+of\s+(?:my|the|our)\s+dispute\b|\b(?:i|we)\s+(?:have|opened|raised|filed)\s+(?:a\s+|any\s+)?disputes?\b|\bdisputes?\s+(?:on|against|for)\s+(?:my|our)\b/i;

const FOLLOW_UP_AMOUNT_RE =
  /^\s*(?:what about|and what about|and for|try|for|on)\s+(?:ETB\s*)?([\d][\d,]*(?:\.\d{1,2})?)\s*(?:ETB|Birr)?\s*\??\s*$/i;

const TICKET_REQUEST_RE =
  /\b(?:open|create|raise|file|start|submit)\s+(?:a\s+)?(?:support\s+|new\s+)?ticket\b|\b(?:talk|speak)\s+to\s+(?:a\s+)?(?:human|support|agent|person)\b|\b(?:contact|reach)\s+(?:a\s+)?support\b|\b(?:need|want)\s+(?:a\s+)?(?:human|person|agent)\b/i;

const HOW_TO_QUESTION_RE = /^\s*(?:how|what|when|where|why)\b/i;

const FEE_INTENT_RE =
  /\b(?:fees?|commission|charges?|take[- ]home|net\s+(?:payout|amount)|withholding(?:\s+tax)?)\b/i;

const CALCULATION_CUE_RE =
  /\b(?:calc(?:ulate)?|compute|what (?:would|will) i (?:get|receive|pay)|how much (?:will|would|do) i (?:get|receive|pay)|how much (?:will|would) i (?:be paid|keep)|if i (?:earn|charge|bill|invoice|release|receive))\b/i;

const AMOUNT_RE =
  /(?:ETB|Birr)\s*([\d][\d,]*(?:\.\d{1,2})?)|([\d][\d,]*(?:\.\d{1,2})?)\s*(?:ETB|Birr)/i;

const MAX_AMOUNT_MINOR = 1_000_000_000;

export function parseEtbAmountMinor(question: string): number | null {
  const match = question.match(AMOUNT_RE);
  if (!match) return null;
  const raw = (match[1] ?? match[2] ?? "").replaceAll(",", "");
  if (!raw) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const minor = Math.round(amount * 100);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_AMOUNT_MINOR) {
    return null;
  }
  return minor;
}

const BARE_AMOUNT_RE =
  /^\s*(?:ETB|Birr)?\s*([\d][\d,]*(?:\.\d{1,2})?)\s*(?:ETB|Birr)?\s*$/i;

/**
 * Amount answered to a pending fee clarification. A bare number is accepted
 * only when the previous assistant turn explicitly asked for the ETB amount,
 * so unrelated numbers in normal questions are never treated as money.
 */
export function parsePendingFeeAmount(question: string): number | null {
  const fromEtb = parseEtbAmountMinor(question);
  if (fromEtb !== null) return fromEtb;
  const match =
    question.match(BARE_AMOUNT_RE) ?? question.match(FOLLOW_UP_AMOUNT_RE);
  if (!match) return null;
  const amount = Number((match[1] ?? "").replaceAll(",", ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const minor = Math.round(amount * 100);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_AMOUNT_MINOR) {
    return null;
  }
  return minor;
}

export function classifyAgentQuestion(
  question: string,
  context?: { pendingFeeAmount?: boolean; lastIntent?: string },
): AgentRoute {
  const text = question.trim();
  if (context?.pendingFeeAmount || context?.lastIntent === "FEE_CALCULATION") {
    const amountMinor = parsePendingFeeAmount(text);
    if (amountMinor !== null) {
      return { kind: "fee_calculation", amountMinor };
    }
  }
  if (TICKET_REQUEST_RE.test(text) && !HOW_TO_QUESTION_RE.test(text)) {
    return { kind: "support_ticket" };
  }
  if (WALLET_BALANCE_RE.test(text)) {
    return { kind: "wallet_summary" };
  }
  if (TRANSACTIONS_RE.test(text)) {
    return { kind: "transactions" };
  }
  if (PROFILE_SUMMARY_RE.test(text)) {
    return { kind: "profile_summary" };
  }
  if (DISPUTE_STATUS_RE.test(text)) {
    return { kind: "dispute_status" };
  }
  if (PROPOSALS_RE.test(text)) {
    return { kind: "proposals" };
  }
  if (GIG_ORDERS_RE.test(text)) {
    return { kind: "gig_orders" };
  }
  if (JOBS_RE.test(text)) {
    return { kind: "jobs" };
  }
  if (GIGS_RE.test(text)) {
    return { kind: "gigs" };
  }
  if (CONTRACT_STATUS_RE.test(text)) {
    return { kind: "contract_status" };
  }
  if (VERIFICATION_STATUS_RE.test(text)) {
    return { kind: "verification_status" };
  }

  if (FEE_INTENT_RE.test(text)) {
    const amountMinor = parseEtbAmountMinor(text);
    if (amountMinor !== null) {
      return { kind: "fee_calculation", amountMinor };
    }
    if (CALCULATION_CUE_RE.test(text)) {
      return { kind: "fee_clarification" };
    }
  }

  return { kind: "policy" };
}
