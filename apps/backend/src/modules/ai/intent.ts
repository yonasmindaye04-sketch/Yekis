// === IMPORTS ===
// (None: this file is deliberately dependency-free so it can be evaluated
// without a database, a network call or an AI provider.)

/**
 * Intent routing for the assistant.
 *
 * WHY AN INTENT LAYER
 * A keyword scorer answers "which article mentions this word". A member does
 * not ask questions; they describe a situation: "the client has not paid me
 * yet", "my verification is stuck", "the money I sent is not in my wallet".
 * Those situations map onto a small number of *intents*, and each intent has
 * one or two articles that actually answer it.
 *
 * The intent is used in four places:
 *
 *   1. Retrieval — an article that belongs to the detected intent is boosted,
 *      so "my money is late" lands on the auto-release article rather than on
 *      every article that mentions payment.
 *   2. The deterministic fallback — when no AI provider is configured the
 *      assistant still answers, with the article that matches the intent.
 *   3. The next action — the intent decides which screen the user is sent to,
 *      so the answer ends with a place to go rather than a paragraph.
 *   4. The safety check — a request for the assistant to *act* ("please
 *      release my escrow") is recognised, and the answer says what the
 *      platform does instead of pretending to do it.
 *
 * The intent is detected from the question only. It is never used to
 * authorise anything, and it never widens what the caller may read.
 *
 * MULTILINGUAL BY CONSTRUCTION
 * Amharic, Oromo and Tigrinya speakers ask in their own language, so the
 * term lists below carry the words a member would actually use in each
 * script. The tokenizer keeps Ethiopic runs as words (see `knowledge.ts`), so
 * "ክፍያ" is one token and matches one term.
 */

export type AssistantIntent =
  | "ESCROW_RELEASE"
  | "ESCROW_FUNDING"
  | "FEES"
  | "KYC"
  | "WITHDRAWAL"
  | "TOP_UP"
  | "DISPUTE"
  | "GIGS"
  | "JOBS"
  | "CONTRACTS"
  | "REVIEWS"
  | "SUPPORT"
  | "TELEGRAM"
  | "PRIVACY"
  | "SAFETY"
  | "ACCOUNT"
  | "NOTIFICATIONS"
  | "ONBOARDING"
  | "ASSISTANT"
  | "TAX"
  | "RECEIPTS"
  | "SEARCH"
  | "PROFILE"
  | "STAFF"
  | "GENERAL";

/**
 * Ethiopic writes "of the fee" as one token, so a term list that holds
 * "ክፍያ" never matches the question "የክፍያ መጠበቂያ" unless the genitive
 * particle is read off the front of the word first. This file is deliberately
 * dependency-free, so the rule lives here rather than being imported.
 */
const ETHIOPIC_GENITIVE = "የ";

function stripEthiopicPrefix(token: string): string {
  if (!/[\u1200-\u137f]/.test(token)) return token;
  if (token.startsWith(ETHIOPIC_GENITIVE) && token.length - ETHIOPIC_GENITIVE.length >= 3) {
    return token.slice(ETHIOPIC_GENITIVE.length);
  }
  return token;
}

/**
 * The words that signal each intent.
 *
 * These are deliberately *situations*, not vocabulary. "late", "stuck",
 * "missing" and "not showing" carry more signal than the policy nouns do,
 * because they are what a member types when something went wrong.
 *
 * The FIRST term of a list is the intent's strongest signal and is weighted
 * accordingly. Generic words ("money", "payment", "work") are deliberately
 * absent from the lists: they match half the intents and decide none of them.
 */
const INTENT_TERMS: Record<AssistantIntent, string[]> = {
  ESCROW_RELEASE: [
    "release",
    "auto",
    "approve",
    "submitted",
    "reviewed",
    "accept",
    "accepted",
    "delivered",
    "delivery",
    "unpaid",
    "late",
    "escrow",
    "milestone",
    "seven days",
    "no response",
    "not respond",
    "never respond",
    "payout late",
    "payout is late",
    "payment is late",
    "late payout",
    "payment late",
    "late payment",
    "not paid yet",
    "has not paid",
    "did not pay",
    "ክፍያ አልደረሰም",
    "ማስተቀምጥ",
    "መጨረሻ",
    "ደረጃ",
    "hii",
    "dhufu",
    "ክፍያ",
    "ሥራ",
  ],
  ESCROW_FUNDING: [
    "fund",
    "funded",
    "funding",
    "funds",
    "deposit",
    "balance",
    "credit",
    "wallet",
    "top",
    "add money",
    "ማስገባት",
    "ገንዘብ",
    "ብር",
    "galmee",
    "baajata",
    "ማስገባት",
    "ብር",
  ],
  // Tax vocabulary deliberately lives only in TAX. It used to also sit in
  // FEES, and because FEES comes first in this table the tie went to the fee
  // answer: "ታክስ ለምን ተቀረጸ" ("why was tax deducted") was answered with the
  // commission article. A term that names one intent must not appear in the
  // list of another.
  FEES: [
    "fee",
    "commission",
    "percentage",
    "percent",
    "charge",
    "rate",
    "cost",
    "deduct",
    "take",
    "expensive",
    "ጊዜ",
    "kireessa",
    "ክፍያ",
    "መጠበቂያ",
    "ክፍያ መጠበቂያ",
    "ክፍያ ስንት",
    "ዋጋ",
  ],
  KYC: [
    "kyc",
    "fayda",
    "verify",
    "verified",
    "verification",
    "identity",
    "tier",
    "rejected",
    "under review",
    "ፋይዳ",
    "ማረጋግጥ",
    "መታለጫ",
    "ራጋ",
    "wajjireen",
    "miree",
    "ደረሰኝ",
    "እርምጃ",
  ],
  WITHDRAWAL: [
    "withdraw",
    "withdrawal",
    "payout",
    "cash out",
    "cashout",
    "money out",
    "take my money",
    "bank",
    "bank account",
    "step-up",
    "እንውጣት",
    "ማውጣት",
    "እውጣለሁ",
    "ባንክ",
    "ኦትፖ",
    "ብር",
    "baasu",
    "banksii",
  ],
  TOP_UP: [
    "top up",
    "top-up",
    "topup",
    "reference",
    "uploaded receipt",
    "payment evidence",
    "credited",
    "telebirr",
    "cbe birr",
    "mpesa",
    "ተመላሽ",
    "ጥሪ",
    "ማስገባት",
    "ገንዘብ ማስገባት",
  ],
  DISPUTE: [
    "dispute",
    "conflict",
    "refund",
    "mediator",
    "evidence",
    "complaint",
    "cheated",
    "scammed",
    "did not deliver",
    "not delivered",
    "no work",
    "ግጭት",
    "ክርክር",
    "ማስረጃ",
    "ተቀማጭ",
    "ለመከር",
    "adal",
  ],
  GIGS: [
    "gig",
    "package",
    "order",
    "publish",
    "moderation",
    "revision",
    "ግል",
    "አገልግሎት",
    "ጥቅም",
    "አስተካክል",
    "gigaa",
  ],
  JOBS: [
    "job",
    "post a job",
    "posting",
    "proposal",
    "hire",
    "hiring",
    "apply",
    "shortlist",
    "applicant",
    "candidate",
    "ሥራ",
    "ጥቅም",
    "ቅርኝጫ",
    "ምረጥ",
    "hojii",
    "kaayyoo",
  ],
  CONTRACTS: [
    "contract",
    "milestone",
    "agreement",
    "scope",
    "termination",
    "terminate",
    "cancel",
    "ውል",
    "ስምምነት",
    "ደረጃ",
    "ተቀባይ",
    "hayyama",
  ],
  REVIEWS: [
    "review",
    "rating",
    "star",
    "feedback",
    "reputation",
    "blind",
    "ግምገማት",
    "ምስጋቦ",
    "qabiyyee",
  ],
  SUPPORT: [
    "support",
    "ticket",
    "help",
    "assistance",
    "contact",
    "sla",
    "ድጋፍ",
    "እርዋታ",
    "ጥያቄ",
    "gargaarsa",
  ],
  TELEGRAM: ["telegram", "ቴሌግራም", "ቦት", "botaa"],
  PRIVACY: [
    "privacy",
    "personal data",
    "data",
    "pdpp",
    "consent",
    "delete my",
    "erase",
    "deletion",
    "ስልጭ",
    "መረጃ",
    "ፍቃድ",
    "ማጥፋት",
    "sirrii",
  ],
  SAFETY: [
    "scam",
    "fraud",
    "fake",
    "phishing",
    "suspicious",
    "report",
    "safe",
    "off-platform",
    "outside the platform",
    "ማጭበር",
    "ስልት",
    "ሪፖርት",
    "khiyaa",
  ],
  ACCOUNT: [
    "password",
    "login",
    "sign in",
    "sign out",
    "session",
    "security",
    "2fa",
    "reset my password",
    "የይለፍ",
    "ቃል",
    "ደህንነት",
    "ግቢ",
    "ibsaa",
  ],
  NOTIFICATIONS: [
    "notified",
    "notification",
    "notify",
    "alert",
    "email",
    "sms",
    "push",
    "reminder",
    "inbox",
    "ማሳወቂያ",
    "ኢሜይሎ",
    "beekisa",
  ],
  ONBOARDING: [
    "get started",
    "getting started",
    "first job",
    "onboarding",
    "new here",
    "start selling",
    "ጀመር",
    "መጀመሪያ",
    "jalqaba",
    "ምጀር",
  ],
  ASSISTANT: [
    "yekis-bot",
    "yekisbot",
    "assistant",
    "ai",
    "can you",
    "please release",
    "please transfer",
    "please refund",
    "please approve",
    "please pay",
    "do it for me",
    "i want you to",
    "አገልጋይ",
    "ሃይ",
    "dandeessaa",
  ],
  TAX: [
    "tax",
    "tin",
    "withholding",
    "wht",
    "statutory",
    "tax number",
    "ታክስ",
    "ቲን",
    "ግብር",
    "qaraxa",
    "taxii",
  ],
  // Receipts and invoices live in their own intent. "receipt" used to sit in
  // TOP_UP, so "where do I get my invoice?" was answered with the top-up
  // instructions. The only place a receipt is mentioned in the top-up terms is
  // the uploaded payment evidence, which is what TOP_UP still covers.
  RECEIPTS: [
    "receipt",
    "invoice",
    "statement",
    "proof of payment",
    "print receipt",
    "receipt number",
    "ደረሰኝ",
    "ደረሰኝ የት",
    "መግለጫ",
    "ragaa",
    "ምስክር",
  ],
  SEARCH: [
    "search",
    "find",
    "filter",
    "browse",
    "discover",
    "quick jump",
    "command palette",
    "ፍለጋ",
    "ማጣሪያ",
    "barbaacha",
    "ድህሪት",
  ],
  PROFILE: [
    "profile",
    "portfolio",
    "skills",
    "avatar",
    "photo",
    "completeness",
    "featured",
    "መገለጫ",
    "ክህሎት",
    "ጶርፎሊዮ",
    "profaayilii",
    "dandeettii",
  ],
  STAFF: [
    "staff",
    "admin",
    "console",
    "queue",
    "audit",
    "ledger",
    "reconciliation",
    "moderation",
    "permission",
    "ሰራተኛ",
    "ኮንሶል",
    "ወረፋ",
    "ኦዲት",
    "bulchiinsa",
    "gahee",
  ],
  GENERAL: [],
};

/**
 * The articles that answer each intent.
 *
 * These are the *preferred* articles, not the only ones: the keyword scorer
 * still contributes, and the intent only adds a boost. The first id is the
 * article the deterministic fallback quotes when the intent is certain.
 */
const INTENT_ARTICLES: Record<AssistantIntent, string[]> = {
  ESCROW_RELEASE: ["auto-release", "escrow-flow"],
  ESCROW_FUNDING: ["escrow-flow", "fees"],
  FEES: ["fees", "escrow-flow"],
  KYC: ["kyc-tiers", "withdrawal"],
  WITHDRAWAL: ["withdrawal", "fees"],
  TOP_UP: ["top-up", "withdrawal"],
  DISPUTE: ["disputes", "escrow-flow"],
  GIGS: ["gig-orders", "gig-publishing"],
  JOBS: ["jobs-proposals", "kyc-tiers"],
  CONTRACTS: ["contracts-milestones", "escrow-flow"],
  REVIEWS: ["reviews", "kyc-tiers"],
  SUPPORT: ["support-sla", "messaging"],
  TELEGRAM: ["telegram", "notifications"],
  PRIVACY: ["data-privacy", "account-security"],
  SAFETY: ["safety-fraud", "messaging"],
  ACCOUNT: ["account-security", "kyc-tiers"],
  NOTIFICATIONS: ["notifications", "telegram"],
  ONBOARDING: ["getting-started", "kyc-tiers"],
  ASSISTANT: ["limits", "assistant-yekis-bot"],
  TAX: ["withholding-tax", "receipts-and-statements"],
  RECEIPTS: ["receipts-and-statements"],
  SEARCH: ["search-and-filters", "quick-jump"],
  PROFILE: ["profile-completeness", "portfolio-and-skills"],
  STAFF: ["staff-console-overview", "staff-roles"],
  GENERAL: [],
};

export interface IntentDetection {
  intent: AssistantIntent;
  /** Distinct terms that matched. */
  matched: string[];
  /** Weighted strength of the match. */
  score: number;
  /** True when no term matched and the intent is the fallback. */
  fallback: boolean;
}

/**
 * Score one term against a question.
 *
 * A phrase term has to appear verbatim; a single-word term matches the word
 * itself or a longer word that starts with it, so "review" finds "reviews"
 * and "withdraw" finds "withdrawal".
 *
 * The prefix rule only fires for a short suffix — at most two more letters
 * in Latin script, four in Ethiopic, where plurals are longer. That is what
 * lets "fee" find "fees" without letting "fee" find "feedback", and it is
 * why "pay" style two-letter terms are not in the lists at all.
 */
function termScore(term: string, phrase: string, words: string[]): number {
  return matchTerm(term, phrase, words)?.score ?? 0;
}

/**
 * Match one term against a question, and say where it matched.
 *
 * The position is reported so a caller can reason about *what* was matched,
 * not only how strongly: "ግጭት ለመከር እንውጣት" ("how do I raise a
 * dispute") matches the DISPUTE word "ግጭት" and the WITHDRAWAL verb "እንውጣት"
 * ("to take out") equally well, and only the dispute term list matches the
 * question twice.
 */
function matchTerm(
  term: string,
  phrase: string,
  words: string[],
): { score: number; position: number } | null {
  if (term.includes(" ")) {
    const index = phrase.indexOf(` ${term} `);
    if (index < 0) return null;
    return { score: 2 + term.split(" ").length, position: index };
  }
  const isEthiopic = /[\u1200-\u137f]/.test(term);
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    if (word === term) return { score: 2, position: index };
    // An Ethiopic word carries its affixes: "ክፍያዬ" ("my payment") holds the
    // term "ክፍያ", and "መጠበቂያው" holds "መጠበቂያ".
    if (isEthiopic && term.length >= 3 && word.length > term.length && word.includes(term)) {
      return { score: 1.5, position: index };
    }
    if (word.length <= term.length || !word.startsWith(term)) continue;
    const growth = word.length - term.length;
    const maxGrowth = isEthiopic ? 4 : 2;
    if (term.length >= 3 && growth <= maxGrowth) {
      return { score: 1.5, position: index };
    }
  }
  return null;
}

/**
 * Detect the intent of a question.
 *
 * Pure and dependency-free, so the behaviour is unit-testable without a
 * provider and the same function serves the retrieval boost, the fallback
 * answer and the next-action chip.
 */
export function detectIntent(query: string): IntentDetection {
  const lowered = query.toLowerCase();
  const rawWords = lowered.match(/[a-z0-9\u1200-\u137f]+/g) ?? [];
  // Ethiopic writes "of the fee" as one token, so the genitive particle is
  // read off the front of the word before the terms are matched.
  const words = rawWords.flatMap((word) => {
    const stripped = stripEthiopicPrefix(word);
    return stripped === word ? [word] : [stripped, word];
  });
  const phrase = ` ${words.join(" ")} `;

  let best: IntentDetection = {
    intent: "GENERAL",
    matched: [],
    score: 0,
    fallback: true,
  };
  let bestPosition = Number.MAX_SAFE_INTEGER;

  for (const [intent, terms] of Object.entries(INTENT_TERMS) as Array<
    [AssistantIntent, string[]]
  >) {
    if (terms.length === 0) continue;

    let score = 0;
    let position = Number.MAX_SAFE_INTEGER;
    const matched: string[] = [];
    terms.forEach((term, index) => {
      const hit = matchTerm(term, phrase, words);
      if (!hit) return;
      // The first term of a list is the intent's strongest signal, so a match
      // on it outranks a scatter of weaker ones.
      score += hit.score + (index === 0 ? 2 : 0);
      matched.push(term);
      if (hit.position < position) position = hit.position;
    });

    if (score === 0) continue;
    // A tie goes to the intent that comes first in the table, which is the
    // order the situations are written in. Where two intents match equally
    // well, their term lists have to break it with one more term — "ግጭት
    // ለመከር እንውጣት" is a dispute because it matches both dispute terms
    // and only one withdrawal term.
    if (score > best.score || (score === best.score && position < bestPosition)) {
      best = { intent, matched, score, fallback: false };
      bestPosition = position;
    }
  }

  return best;
}

/** The articles that best answer an intent, most relevant first. */
export function intentArticles(intent: AssistantIntent): string[] {
  return INTENT_ARTICLES[intent] ?? [];
}

/** True when the intent is one the platform can answer with a policy. */
export function isSpecificIntent(intent: AssistantIntent): boolean {
  return intent !== "GENERAL";
}

/**
 * True when the member is asking the assistant to DO something rather than to
 * explain something.
 *
 * The assistant cannot move money, approve verification or rule on a
 * dispute. Recognising the request lets the answer say what the platform does
 * and where the human action is, instead of letting the model sound like it
 * is about to act.
 */
export function detectActionRequest(query: string): boolean {
  const lowered = ` ${query.toLowerCase().replace(/\s+/g, " ")} `;
  // A bare imperative ("release my money now") is still a request for the
  // assistant to act, not a question about the policy. How-to questions are
  // excluded because they start with how/what/... and do not match this.
  if (
    /^\s*(?:please\s+)?(?:release|transfer|refund|approve|pay|withdraw|send|credit|move)\b/i.test(
      query,
    )
  ) {
    return true;
  }
  const patterns = [
    "can you",
    "could you",
    "please release",
    "please transfer",
    "please refund",
    "please approve",
    "please pay",
    "please send",
    "please withdraw",
    "do it for me",
    "i want you to",
    "i need you to",
    "you should release",
    "you should transfer",
    "go ahead and",
  ];
  return patterns.some((pattern) => lowered.includes(` ${pattern} `));
}
