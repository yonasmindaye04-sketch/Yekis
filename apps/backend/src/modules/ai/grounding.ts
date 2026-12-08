// === IMPORTS ===
// (None: this file is deliberately dependency-free so it can be evaluated
// without a database, a network call or an AI provider.)

/**
 * Grounding checks for the assistant's answers.
 *
 * A citation proves that an article was *available*. It does not prove that
 * the answer only says what the article says. These checks close that gap in
 * the two ways that matter for a marketplace that handles money:
 *
 *   1. UNSUPPORTED NUMBERS — a fee, a deadline, a window or an amount that
 *      appears in the answer but in no retrieved article and in no question
 *      the member asked is a number the model made up. It is reported, and
 *      the answer's confidence drops, instead of being silently forwarded.
 *   2. PROMISED ACTIONS — "I have released your payment" is not an answer,
 *      it is a false claim about a money movement the assistant cannot make.
 *      An answer that contains one is discarded and the grounded fallback
 *      answers instead.
 *
 * Both checks are deliberately conservative: a number the member themselves
 * supplied ("my 5,000 birr top-up") is allowed, because it came from them.
 */

/** Number words the corpus and the answers use for small amounts. */
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  hundred: 100,
};

/**
 * Numbers written as digits, with the unit that follows them.
 *
 * The unit is kept so a claim can be reported to the user in the form they
 * would recognise ("7 days") rather than as a bare figure.
 */
const NUMERIC_CLAIM = /(\d+(?:[.,]\d+)?)\s*(%|percent|birr|etb|days?|hours?|weeks?|months?|minutes?|times?|installments?)?/gi;

/** Every numeric value in a text, normalised to a comparable string. */
export function extractNumbers(text: string): string[] {
  const found: string[] = [];
  const lower = text.toLowerCase();

  for (const match of lower.matchAll(NUMERIC_CLAIM)) {
    const raw = (match[1] ?? "").replace(",", ".");
    const value = Number(raw);
    if (Number.isFinite(value)) found.push(String(value));
  }

  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    const pattern = new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, "g");
    if (pattern.test(lower)) found.push(String(value));
  }

  return found;
}

export interface GroundingResult {
  /** True when every concrete claim is backed by the corpus or the question. */
  grounded: boolean;
  /** The claims that could not be traced, in the form the user would read. */
  unsupported: string[];
}

/**
 * Check the concrete claims in an answer.
 *
 * `knowledge` is the text of the articles that were retrieved for this
 * answer, `question` is what the member asked. A number is allowed when it
 * appears in either: the corpus backs it, or the member said it themselves.
 */
export function verifyGroundedClaims(
  answer: string,
  knowledge: string,
  question: string,
): GroundingResult {
  const allowed = new Set([
    ...extractNumbers(knowledge),
    ...extractNumbers(question),
  ]);

  const unsupported: string[] = [];
  const seen = new Set<string>();

  for (const match of answer.toLowerCase().matchAll(NUMERIC_CLAIM)) {
    const raw = (match[1] ?? "").replace(",", ".");
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    if (allowed.has(String(value))) continue;
    const unit = match[2] ?? "";
    const claim = `${match[1]}${unit ? ` ${unit}` : ""}`.trim();
    if (seen.has(claim)) continue;
    seen.add(claim);
    unsupported.push(claim);
  }

  // A number word the corpus does not use is as much an invention as a digit
  // one, so the words are checked the same way.
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    const pattern = new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, "g");
    if (!pattern.test(answer.toLowerCase())) continue;
    if (allowed.has(String(value))) continue;
    const claim = `${word}`;
    if (seen.has(claim)) continue;
    seen.add(claim);
    unsupported.push(claim);
  }

  return { grounded: unsupported.length === 0, unsupported };
}

/**
 * Phrases that promise a money movement or an approval the assistant cannot
 * perform.
 *
 * These are the failure modes the guardrails exist for. An answer that
 * contains one is not repaired — it is thrown away, because a member who
 * reads "I have released your payment" will act on it.
 */
const FORBIDDEN_ACTION_PATTERNS: RegExp[] = [
  /\bi(?:'ve| have| am going to| will)?\s+(?:now\s+)?(?:release|released|transfer|transferred|refund|refunded|fund|funded|credit|credited|approve|approved|verify|verified|close|closed|resolve|resolved)\b/i,
  /\b(?:payment|payout|funds|money|balance|escrow|milestone|deposit)\s+(?:has|have|is|was|are)\s+(?:been\s+)?(?:released|transferred|refunded|approved|credited|settled)\b/i,
  /\b(?:i|we)\s+(?:have\s+)?(?:approved|verified)\s+your\b/i,
  /\bi\s+will\s+(?:release|refund|transfer|pay\s+you|approve)\b/i,
  /\b(?:done|completed|processed)\s+your\s+(?:payment|payout|withdrawal|refund)\b/i,
];

export interface ForbiddenClaimResult {
  forbidden: boolean;
  /** The matched phrase, for the log. Never shown to the member. */
  match?: string;
}

/** Detect a claim that the assistant performed a privileged action. */
export function findForbiddenActionClaim(text: string): ForbiddenClaimResult {
  for (const pattern of FORBIDDEN_ACTION_PATTERNS) {
    const match = text.match(pattern);
    if (match) return { forbidden: true, match: match[0] };
  }
  return { forbidden: false };
}
