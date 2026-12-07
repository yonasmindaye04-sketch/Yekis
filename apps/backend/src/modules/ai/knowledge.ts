// === IMPORTS ===
// (None: this file is deliberately dependency-free so it can be evaluated
// without a database, a network call or an AI provider.)

/**
 * The starter knowledge base for grounded assistant answers.
 *
 * WHY A CHECKED-IN CORPUS AND NOT A LIVE RAG INDEX
 * Phase 1 needs answers that are reproducible in CI and impossible to
 * hallucinate past. A small, reviewed corpus with stable ids gives the eval
 * harness something to score and gives every answer a citation. The retrieval
 * interface below is the seam: swapping the keyword scorer for pgvector later
 * does not change how the prompt or the validator work.
 *
 * Every statement here is the platform's actual default behaviour, taken from
 * `src/config/env.ts` and the modules it configures. If a default changes,
 * change the article — the eval set will fail otherwise when the expectation
 * no longer matches.
 */

export interface KnowledgeArticle {
  /** Stable citation id. Never reuse one for different content. */
  id: string;
  title: string;
  tags: string[];
  body: string;
}

export interface KnowledgeHit {
  article: KnowledgeArticle;
  score: number;
}

export const KNOWLEDGE_BASE: KnowledgeArticle[] = [
  {
    id: "escrow-flow",
    title: "How escrow milestones work",
    tags: ["escrow", "milestone", "fund", "release", "contract", "payment"],
    body:
      "A contract is paid milestone by milestone. The client funds a milestone into escrow, the freelancer submits the work, and the client reviews it. When the client releases the milestone the freelancer's wallet is credited, less the platform fee. The platform never pays a freelancer out of the client's bank account directly: money moves wallet to escrow, then escrow to wallet.",
  },
  {
    id: "auto-release",
    title: "Automatic release after seven days",
    tags: ["escrow", "release", "auto", "seven", "days", "silent", "client"],
    body:
      "If a client does not respond after a freelancer submits work, the milestone is released automatically seven calendar days after submission. Raising a dispute stops the auto-release clock. The window is configured as AUTO_RELEASE_WINDOW_DAYS and defaults to 7.",
  },
  {
    id: "fees",
    title: "Platform and payment fees",
    tags: ["fee", "commission", "percent", "percentage", "take", "rate", "7", "0.5"],
    body:
      "The platform charges a 7% freelancer commission on a released milestone plus a 0.5% payment-provider fee. At the default settings the all-in take is therefore 7.5%, and the payer sees it itemised on the release. The client deposit surcharge defaults to 0%. Fee rates are configuration, so the numbers shown in the app at the time of a release are the authoritative ones.",
  },
  {
    id: "kyc-tiers",
    title: "KYC requirements and what unlocks work",
    tags: ["kyc", "fayda", "national", "id", "verify", "tier", "verification"],
    body:
      "Fayda national-ID verification is the hard gate for economic actions: posting jobs, submitting proposals, creating or ordering gigs, funding escrow and withdrawing. Editing a profile and adding skills or portfolio items does not require KYC. A failed or unavailable verification routes the account to manual review rather than auto-verifying it.",
  },
  {
    id: "withdrawal",
    title: "Withdrawing from the wallet",
    tags: ["withdraw", "payout", "wallet", "bank", "telebirr", "step-up"],
    body:
      "A freelancer withdraws from their wallet to a supported payout rail. Withdrawal requires a verified KYC tier and a step-up confirmation before the payout is created. The payout is recorded in the ledger; it is not an instant bank transfer, so the status shown in the app is the source of truth.",
  },
  {
    id: "top-up",
    title: "Wallet top-ups and receipts",
    tags: ["top", "up", "topup", "deposit", "receipt", "telebirr", "cbe", "mpesa", "fund"],
    body:
      "Client wallets are funded by manual top-up: the member pays through a supported rail and submits the payment reference or receipt. Staff verify the receipt before the wallet is credited. Telebirr checkout settles through its webhook; CBE Birr and M-Pesa top-ups are not auto-approved because no live verification path exists for them.",
  },
  {
    id: "disputes",
    title: "Raising and resolving a dispute",
    tags: ["dispute", "conflict", "refund", "mediator", "evidence", "resolve"],
    body:
      "Either party can raise a dispute on a contract milestone. Both sides submit evidence, and a staff mediator reviews it and records a resolution. Negotiation happens first; the mediator decides only if it does not resolve. Partial split settlement is disabled by default and only available when operations has enabled it.",
  },
  {
    id: "gig-publishing",
    title: "Publishing a gig",
    tags: ["gig", "publish", "draft", "package", "moderation", "service", "listing"],
    body:
      "A freelancer creates a gig with one to three packages. A new gig starts as DRAFT and only a staff member with gig moderation permission can publish it, so a submitted gig is not yet live. Editing a published gig creates a moderation event for the changed content.",
  },
  {
    id: "reviews",
    title: "How reviews are revealed",
    tags: ["review", "rating", "feedback", "blind", "stars", "reputation"],
    body:
      "Client and freelancer reviews are double-blind. A review stays hidden from its target until both sides submit, or fourteen days pass, at which point it is revealed. Ratings feed a Bayesian score, so one extreme review moves a new profile less than an established one.",
  },
  {
    id: "messaging",
    title: "Messaging, attachments and anti-circumvention",
    tags: ["message", "chat", "attachment", "file", "screenshot", "contact", "phone"],
    body:
      "Direct threads are private to the two participants and staff handling a support ticket. Attachments are authorization-checked on every read and are not publicly cacheable. The platform filters attempts to move a deal off-platform: phone numbers, Telegram handles and external payment prompts are blocked in chat because a deal outside the platform has no escrow protection.",
  },
  {
    id: "support-sla",
    title: "Support response targets",
    tags: ["support", "ticket", "response", "sla", "reply", "time", "help"],
    body:
      "The support first-response target is 24 hours and the resolution target is 72 hours. Support tickets are assigned to the least-loaded available staff member. A guest can open a ticket without an account, and that thread carries a scoped token rather than a session.",
  },
  {
    id: "telegram",
    title: "Connecting Telegram",
    tags: ["telegram", "bot", "connect", "link", "account", "notification"],
    body:
      "A member connects Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can deliver notifications and open the web app. A Telegram connection never replaces a password or a withdrawal confirmation; it is a notification and convenience channel.",
  },
  {
    id: "limits",
    title: "What the assistant cannot do",
    tags: ["assistant", "ai", "mini-me", "cannot", "refund", "approve", "move", "money"],
    body:
      "The assistant explains the platform and drafts text. It cannot move or release money, fund escrow, approve or reject KYC, close a dispute, ban an account or change a payment. Those actions are performed by the member or by staff inside the audited app. If a request needs one of them, the assistant should say so and point to the right screen or to support.",
  },
];

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "to", "of", "in", "on", "for", "is", "are",
  "was", "were", "be", "been", "do", "does", "did", "how", "what", "when",
  "where", "why", "who", "which", "can", "could", "should", "would", "i",
  "my", "me", "we", "our", "you", "your", "it", "its", "this", "that",
  "these", "those", "with", "at", "as", "by", "from", "if", "not", "no",
  "yes", "please", "want", "need", "get", "got", "has", "have", "will",
  "there", "their", "they", "about", "into", "out", "up", "down", "so",
]);

/**
 * Tokenise Latin and Ethiopic script. Amharic, Oromo and Tigrinya users will
 * ask in their own words, so the U+1200–U+137F block is kept as a word run
 * rather than being discarded by an `[a-z]`-only pattern.
 */
export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9\u1200-\u137f]+/g) ?? [];
  return matches.filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1 && count < 3) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Deterministic keyword retrieval with field weighting.
 *
 * Title and tag matches outweigh body matches so a question about "auto
 * release" lands on the auto-release article rather than any article that
 * happens to mention the word "release". Ties break on id, which keeps the
 * output stable for the golden set.
 */
export function searchKnowledge(query: string, limit = 4): KnowledgeHit[] {
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (queryTokens.length === 0) return [];

  const hits: KnowledgeHit[] = [];
  for (const article of KNOWLEDGE_BASE) {
    const title = article.title.toLowerCase();
    const tags = article.tags.join(" ").toLowerCase();
    const body = article.body.toLowerCase();

    let score = 0;
    for (const token of queryTokens) {
      if (title.includes(token)) score += 3;
      if (tags.includes(token)) score += 2;
      score += countOccurrences(body, token);
    }

    if (score > 0) hits.push({ article, score });
  }

  hits.sort(
    (left, right) =>
      right.score - left.score ||
      left.article.id.localeCompare(right.article.id),
  );

  return hits.slice(0, Math.max(1, limit));
}

export function citationIds(hits: KnowledgeHit[]): string[] {
  return hits.map((hit) => hit.article.id);
}

/** Renders retrieved articles for the prompt, each with its citation id. */
export function formatKnowledgeForPrompt(hits: KnowledgeHit[]): string {
  if (hits.length === 0) {
    return "No knowledge-base article matched. Answer only with general guidance and say that you are not certain.";
  }
  return hits
    .map((hit) => `[KB:${hit.article.id}] ${hit.article.title}\n${hit.article.body}`)
    .join("\n\n");
}
