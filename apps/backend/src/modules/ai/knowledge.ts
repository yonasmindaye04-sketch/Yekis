// === IMPORTS ===
// (None: this file is deliberately dependency-free so it can be evaluated
// without a database, a network call or an AI provider.)
import { detectIntent, intentArticles, detectActionRequest } from "./intent.js";

/**
 * The knowledge base for grounded assistant answers.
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
 *
 * TWO KINDS OF FIELDS, ONE PURPOSE
 * `body` is what the model reads and what a citation points at: the policy,
 * in prose. `tags` and `keywords` are what retrieval matches on: the words a
 * member would use, in every language the platform serves. They are separate
 * because the body must stay quotable while the keywords must stay broad —
 * and because a member searching in Amharic must still reach the article that
 * says "seven calendar days" in English.
 */

export interface KnowledgeArticle {
  /** Stable citation id. Never reuse one for different content. */
  id: string;
  title: string;
  tags: string[];
  /**
   * Extra retrieval terms that do not appear in the body: synonyms, and the
   * words members use in Amharic, Oromo and Tigrinya. Never quoted to the
   * model, so a mistranslation here cannot become a wrong answer.
   */
  keywords?: string[];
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
    keywords: [
      "እስክሮ", "ደረጃ", "ክፍያ", "ገንዘብ", "escrowed", "hold",
      "baajata", "milestone", "kaffaltii", "ዋስትና", "እንውጣት",
      "ገንዘብ ማስገባት",
    ],
    body:
      "A contract is paid milestone by milestone. The client funds a milestone into escrow, the freelancer submits the work, and the client reviews it. When the client releases the milestone the freelancer's wallet is credited, less the platform fee. The platform never pays a freelancer out of the client's bank account directly: money moves wallet to escrow, then escrow to wallet.",
  },
  {
    id: "auto-release",
    title: "Automatic release after seven days",
    tags: ["escrow", "release", "auto", "seven", "days", "silent", "client"],
    keywords: [
      "7", "seven", "auto-release", "automatically", "ራስ-ማስተቀምጥ",
      "ስራ ያልተጠየቀ", "hii", "አስቀድሞ", "ዘገየት",
    ],
    body:
      "If a client does not respond after a freelancer submits work, the milestone is released automatically seven calendar days after submission. Raising a dispute stops the auto-release clock. The window is configured as AUTO_RELEASE_WINDOW_DAYS and defaults to 7.",
  },
  {
    id: "fees",
    title: "Platform and payment fees",
    tags: ["fee", "commission", "percent", "percentage", "take", "rate", "7", "0.5"],
    keywords: [
      "tax", "vat", "charge", "cost", "deduct", "ጊዜ", "ታክስ", "ክፍያ",
      "kireessa", "በመቶ", "ገንዘብ በመቶ", "መጠበቂያ", "ዋጋ",
      "ክፍያ መጠበቂያ", "ስንት ነው",
    ],
    body:
      "The platform charges a 7% freelancer commission on a released milestone plus a 0.5% payment-provider fee. At the default settings the all-in take is therefore 7.5%, and the payer sees it itemised on the release. The client deposit surcharge defaults to 0%. Fee rates are configuration, so the numbers shown in the app at the time of a release are the authoritative ones.",
  },
  {
    id: "kyc-tiers",
    title: "KYC requirements and what unlocks work",
    tags: ["kyc", "fayda", "national", "id", "verify", "tier", "verification"],
    keywords: [
      "tier-1", "tier-2", "tier-3", "fayda", "ፋይዳ", "ራጋ", "መታለጫ",
      "ማረጋግጥ", "wajjireen", "miree", "እርምጃ", "ደረሰኝ",
    ],
    body:
      "Fayda national-ID verification is the hard gate for economic actions: posting jobs, submitting proposals, creating or ordering gigs, funding escrow and withdrawing. Editing a profile and adding skills or portfolio items does not require KYC. A failed or unavailable verification routes the account to manual review rather than auto-verifying it.",
  },
  {
    id: "withdrawal",
    title: "Withdrawing from the wallet",
    tags: ["withdraw", "payout", "wallet", "bank", "telebirr", "step-up"],
    keywords: [
      "cashout", "transfer", "otp", "ማውጣት", "ባንክ", "ኦትፖ", "ብር",
      "baasu", "banksii", "ካሽ", "እንውጣት", "ገንዘብ ወደ ባንክ",
      "እውጣለሁ", "እንደነት እውጣለሁ",
    ],
    body:
      "A freelancer withdraws from their wallet to a supported payout rail. Withdrawal requires a verified KYC tier and a step-up confirmation before the payout is created. The payout is recorded in the ledger; it is not an instant bank transfer, so the status shown in the app is the source of truth.",
  },
  {
    id: "top-up",
    title: "Wallet top-ups and receipts",
    tags: ["top", "up", "topup", "deposit", "receipt", "telebirr", "cbe", "mpesa", "fund"],
    keywords: [
      "credited", "reference", "ተመላሽ", "ደረሰኝ", "ገንዘብ ማስገባት",
      "galmee", "ማስገባት", "ተመላሽ", "ጥሪ",
    ],
    body:
      "Client wallets are funded by manual top-up: the member pays through a supported rail and submits the payment reference or receipt. Staff verify the receipt before the wallet is credited. Telebirr checkout settles through its webhook; CBE Birr and M-Pesa top-ups are not auto-approved because no live verification path exists for them.",
  },
  {
    id: "disputes",
    title: "Raising and resolving a dispute",
    tags: ["dispute", "conflict", "refund", "mediator", "evidence", "resolve"],
    keywords: [
      "ግጭት", "ክርክር", "ማስረጃ", "adal", "ragaa", "refund",
      "ተቀማጭ", "ክፍያ መልስ",
    ],
    body:
      "Either party can raise a dispute on a contract milestone. Both sides submit evidence, and a staff mediator reviews it and records a resolution. Negotiation happens first; the mediator decides only if it does not resolve. Partial split settlement is disabled by default and only available when operations has enabled it.",
  },
  {
    id: "gig-publishing",
    title: "Publishing a gig",
    tags: ["gig", "publish", "draft", "package", "moderation", "service", "listing"],
    keywords: [
      "ግል", "አገልግሎት", "ጥቅም", "ሪፖርት", "ግል ዘምክ", "gigaa",
      "ዘምክ", "አስተካክል",
    ],
    body:
      "A freelancer creates a gig with one to three packages. A new gig starts as DRAFT and only a staff member with gig moderation permission can publish it, so a submitted gig is not yet live. Editing a published gig creates a moderation event for the changed content.",
  },
  {
    id: "reviews",
    title: "How reviews are revealed",
    tags: ["review", "rating", "feedback", "blind", "stars", "reputation"],
    keywords: [
      "ግምገማት", "ደረጃ", "ምስጋቦ", "qabiyyee", "hanga", "ድምጽ",
      "ክምድ",
    ],
    body:
      "Client and freelancer reviews are double-blind. A review stays hidden from its target until both sides submit, or fourteen days pass, at which point it is revealed. Ratings feed a Bayesian score, so one extreme review moves a new profile less than an established one.",
  },
  {
    id: "messaging",
    title: "Messaging, attachments and anti-circumvention",
    tags: ["message", "chat", "attachment", "file", "screenshot", "contact", "phone"],
    keywords: [
      "መልእክት", "ተያያዝ", "ስልት", "ስልክ", "ጥያቄ", "ድምጽ",
      "sanad", "lakkaawwata",
    ],
    body:
      "Direct threads are private to the two participants and staff handling a support ticket. Attachments are authorization-checked on every read and are not publicly cacheable. The platform filters attempts to move a deal off-platform: phone numbers, Telegram handles and external payment prompts are blocked in chat because a deal outside the platform has no escrow protection.",
  },
  {
    id: "support-sla",
    title: "Support response targets",
    tags: ["support", "ticket", "response", "sla", "reply", "time", "help"],
    keywords: [
      "ድጋፍ", "እርዋታ", "ጥያቄ", "gargaarsa", "galma", "deeadii",
      "መልስ",
    ],
    body:
      "The support first-response target is 24 hours and the resolution target is 72 hours. Support tickets are assigned to the least-loaded available staff member. A guest can open a ticket without an account, and that thread carries a scoped token rather than a session.",
  },
  {
    id: "telegram",
    title: "Connecting Telegram",
    tags: ["telegram", "bot", "connect", "link", "account", "notification"],
    keywords: [
      "ቴሌግራም", "ቦት", "ማሳወቂያ", "botaa", "beekisa", "ግንኙነት",
    ],
    body:
      "A member connects Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can deliver notifications and open the web app. A Telegram connection never replaces a password or a withdrawal confirmation; it is a notification and convenience channel.",
  },
  {
    id: "limits",
    title: "What the assistant cannot do",
    tags: ["assistant", "ai", "mini-me", "cannot", "refund", "approve", "move", "money"],
    keywords: [
      "አገልጋይ", "ሃይ", "dandeessaa", "መችር አይችልም", "አይደርግም",
      "ሃይ አይደርግም",
    ],
    body:
      "The assistant explains the platform and drafts text. It cannot move or release money, fund escrow, approve or reject KYC, close a dispute, ban an account or change a payment. Those actions are performed by the member or by staff inside the audited app. If a request needs one of them, the assistant should say so and point to the right screen or to support.",
  },

  // === ARTICLES ADDED FOR THE PLATFORM-WIDE ASSISTANT ===
  //
  // These exist because the assistant answers from every screen now, not only
  // from inside a chat thread. A member asking "why can I not post a job" in
  // the jobs view needs the KYC answer; a member asking "where is my money"
  // in the wallet view needs the balance answer. The ids are new and stable,
  // and the bodies follow the same rule as the originals: actual behaviour,
  // taken from the code.

  {
    id: "jobs-proposals",
    title: "Posting a job and choosing a proposal",
    tags: ["job", "post", "proposal", "hire", "shortlist", "contract", "freelancer"],
    keywords: [
      "job", "posting", "hire", "hiring", "applicant", "apply", "proposal",
      "ሥራ", "ጥቅም", "ቅርኝጫ", "ምረጥ", "hojii", "kaayyoo", "proposal",
      "ሥራ ማስገረድ",
    ],
    body:
      "A verified client posts a job with a title, a description, a budget and a category. Verified freelancers submit proposals with their own price, timeline and cover note, and can attach sample work. The client shortlists or accepts a proposal; accepting closes the other proposals, moves the job to IN_PROGRESS and creates the contract with its milestones. A freelancer who is not verified can browse but cannot submit a proposal.",
  },
  {
    id: "contracts-milestones",
    title: "Contracts and milestones",
    tags: ["contract", "milestone", "scope", "agreement", "revision", "terminate"],
    keywords: [
      "contract", "milestones", "acceptance", "scope", "termination",
      "ውል", "ስምምነት", "ደረጃ", "ተቀባይ", "hayyama", "ተቀባይ",
    ],
    body:
      "A contract is created when a job proposal is accepted, or when a gig order is placed. It holds one or more milestones, and each milestone has an amount, a due date and its own escrow state. Work is submitted against a milestone, not against the whole contract. A client may ask for a revision instead of releasing, and either side may terminate a contract; a client who cancels before any work has started can exercise the statutory seven-day cooling-off right.",
  },
  {
    id: "gig-orders",
    title: "Ordering a gig and getting the work",
    tags: ["gig", "order", "package", "delivery", "revision", "accept", "buy"],
    keywords: [
      "buy", "purchase", "gig", "package", "delivery", "revision",
      "ግል", "አገልግሎት", "ጥቅም", "አስተካክል", "gigaa",
    ],
    body:
      "A client orders one of a gig's published packages, which creates an order that is funded from the wallet into escrow. The seller delivers against the order, the client can request a revision before accepting, and accepting the delivery releases the escrow to the seller less the platform fee. If the client does not respond, the order releases automatically after the same seven-day window a contract milestone uses.",
  },
  {
    id: "wallet-balance",
    title: "Where the wallet balance comes from",
    tags: ["wallet", "balance", "credit", "debit", "fee", "refund", "ledger"],
    keywords: [
      "balance", "money", "credit", "debit", "refund", "ገንዘብ", "ቀሪ ሒሳብ",
      "baajata", "balance", "ቀሪ ሒሳብ",
    ],
    body:
      "A wallet balance changes only through the ledger. Money arrives from a verified top-up or from a released escrow milestone, and it leaves through a withdrawal, a platform fee or a dispute resolution. A balance that looks wrong is almost always a top-up still waiting for staff verification, a milestone that has not been released yet, or a fee that was already itemised on the release.",
  },
  {
    id: "notifications",
    title: "How you get notified",
    tags: ["notification", "email", "push", "alert", "reminder", "telegram", "inbox"],
    keywords: [
      "notify", "notification", "email", "sms", "push", "reminder", "inbox",
      "ማሳወቂያ", "ኢሜይል", "ማስጠንቀቂያ", "beekisa", "iimeel",
      "ማሳወቂያ",
    ],
    body:
      "Activity in the platform produces an in-app notification. Important events — a proposal decision, a milestone submission, an escrow release, a dispute update — are also sent by email, and a member who has granted browser permission also gets a web push. Connecting Telegram adds a fourth channel for the same events. Channels can be turned off per member in Settings; the in-app record of an event is always kept.",
  },
  {
    id: "account-security",
    title: "Passwords, sessions and step-up checks",
    tags: ["password", "login", "session", "security", "2fa", "otp", "reset", "email"],
    keywords: [
      "signin", "signup", "reauth", "step-up", "forgot", "reset",
      "የይለፍ", "ቃል", "ደህንነት", "ግቢ", "ዘገባ", "ibsaa", "dabarsa",
      "የይለፍ ቃል", "ደህንነት",
    ],
    body:
      "An account has a password, an email address and a verified phone number. A password reset is sent by email, and the reset link expires. Sensitive actions — withdrawing money, changing a payout rail, changing an email or a phone number — ask for a step-up confirmation first. Signing out invalidates the session; support can never read a member's password, and no member is ever asked for it.",
  },
  {
    id: "safety-fraud",
    title: "Staying safe and reporting a problem",
    tags: ["safety", "scam", "fraud", "report", "suspicious", "off-platform", "fake"],
    keywords: [
      "scam", "fraud", "fake", "phishing", "suspicious", "report", "safe",
      "ማጭበር", "ስልት", "ደህንነት", "ሪፖርት", "khiyaa", "namaa",
      "ማጭበር", "ሪፖርት",
    ],
    body:
      "Keep every payment and every message on Yekis. A deal moved to a phone number, a personal bank account or a Telegram account has no escrow protection, so the platform blocks contact details and external payment prompts in chat. If a message asks you to move money off-platform, do not pay, and report the account or the gig. Reports are reviewed by staff, and a confirmed fraud can suspend an account.",
  },
  {
    id: "data-privacy",
    title: "Your data and your consent",
    tags: ["privacy", "data", "consent", "pdpp", "delete", "personal", "account"],
    keywords: [
      "personal", "information", "consent", "deletion", "erase", "pdpp",
      "ስልጭ", "ግል መረጃ", "ፍቃድ", "ማጥፋት", "sirrii", "gaafaa",
      "ስልጭ", "መረጃ", "data",
    ],
    body:
      "The platform is deployed on AletCloud, inside Ethiopia, and holds personal data under the Ethiopian Personal Data Protection Proclamation. It collects what a transaction needs — identity, contact, payment and work records — and records the consent behind each use. A member can read, export and delete their personal data, and deleting the account closes it, while records the law requires the platform to keep are retained separately.",
  },
  {
    id: "languages",
    title: "The languages Yekis speaks",
    tags: ["language", "amharic", "oromo", "tigrinya", "english", "translation", "bot"],
    keywords: [
      "amharic", "oromo", "tigrinya", "አማርኛ", "ኦሮሞ", "ትግርኛ", "ቋንቋ",
      "afaan", "tigri", "lagaa",
      "አማርኛ", "ኦሮሞ", "ትግርኛ",
    ],
    body:
      "The interface, the Telegram bot and the assistant all work in English, Amharic, Oromo and Tigrinya. The assistant answers in the language the question is asked in, and keeps currency amounts and placeholders intact when it does. Machine translation of an existing chat thread is not offered: each participant writes in their own language and the assistant helps them understand each other.",
  },
  {
    id: "getting-started",
    title: "Getting your first work on Yekis",
    tags: ["onboarding", "profile", "portfolio", "skills", "start", "first"],
    keywords: [
      "start", "begin", "first", "profile", "portfolio", "skills", "new",
      "መገለጫ", "ፖርትፎሊዮ", "ክህሎት", "መጀመሪያ", "gabaa", "qabeenyuu",
      "መገለጫ", "ክህሎት",
    ],
    body:
      "Fill in your profile, add skills and put two or three pieces of real work in your portfolio — a profile with evidence gets more replies than a complete one without. Then get verified: Fayda verification is what unlocks posting jobs, sending proposals, ordering gigs, funding escrow and withdrawing. A client starts by posting a job; a freelancer starts by sending a proposal.",
  },
  {
    id: "assistant-mini-me",
    title: "Using Mini-Me, the assistant",
    tags: ["assistant", "mini-me", "ask", "answer", "help", "grounded", "source"],
    keywords: [
      "ask", "question", "answer", "citations", "source", "grounded",
      "አገልጋይ", "ጥያቄ", "መልስ", "dandeessaa", "gaaffii",
      "አገልጋይ", "ጥያቄ",
    ],
    body:
      "Mini-Me is the assistant in the corner of the app. Ask it a question about Yekis from any screen, and it answers from the platform's own policy articles and shows which ones it used. Inside a chat it also drafts replies, summarises a thread and drafts milestone terms. The assistant cannot move money, approve verification or rule on a dispute; when a question needs one of those it says so and points at the screen or the support desk.",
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
 * True when a word is written in the Ethiopic script (Amharic, Tigrinya).
 */
export function isEthiopic(word: string): boolean {
  return /[\u1200-\u137f]/.test(word);
}

/**
 * Ethiopic attaches its grammar to the word it governs: "የክፍያ" is "of the
 * fee" written as one token. A keyword list that holds "ክፍያ" therefore never
 * matches the question, because the question's word starts with "የ".
 *
 * The genitive particle "የ" is by far the most common one and is stripped
 * here, so "የክፍያ" is also read as "ክፍያ". The original token is kept as well:
 * stripping only ever adds a reading, it never removes the one we had.
 */
const ETHIOPIC_PREFIXES = ["የ"];

export function stripEthiopicPrefix(token: string): string {
  if (!isEthiopic(token)) return token;
  for (const prefix of ETHIOPIC_PREFIXES) {
    if (token.startsWith(prefix) && token.length - prefix.length >= 3) {
      return token.slice(prefix.length);
    }
  }
  return token;
}

/**
 * Tokenise Latin and Ethiopic script. Amharic, Oromo and Tigrinya users will
 * ask in their own words, so the U+1200–U+137F block is kept as a word run
 * rather than being discarded by an `[a-z]`-only pattern.
 */
export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9\u1200-\u137f]+/g) ?? [];
  const tokens: string[] = [];
  for (const match of matches) {
    const stripped = stripEthiopicPrefix(match);
    if (stripped.length > 1 && !STOPWORDS.has(stripped)) tokens.push(stripped);
    if (stripped !== match && match.length > 1 && !STOPWORDS.has(match)) {
      tokens.push(match);
    }
  }
  return tokens;
}

function countOccurrences(haystack: string, needle: string): number {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `(^|[^a-z0-9\u1200-\u137f])${escaped}([^a-z0-9\u1200-\u137f]|$)`,
    "g",
  );
  const matches = haystack.match(pattern);
  return matches ? Math.min(matches.length, 3) : 0;
}

/**
 * A token matches a field when the field contains it AS A WORD.
 *
 * Substring matching is a trap here: the token "sent" is a substring of
 * "consent", so a plain `includes` made the data-privacy article match a
 * question about a Telebirr receipt. Words are therefore matched on word
 * boundaries, and a longer field word also matches when it starts with the
 * token ("withdraw" finds "withdrawal").
 */
function fieldMatchesToken(field: string, token: string): boolean {
  if (hasWord(field, token)) return true;
  const words = field.split(/[^a-z0-9\u1200-\u137f]+/);
  if (isEthiopic(token)) {
    // An Ethiopic word carries its affixes, so "ክፍያ" is found inside
    // "ክፍያዬ" and "መጠበቂያ" inside "መጠበቂያው".
    return (
      token.length >= 3 &&
      words.some((word) => word.length > token.length && word.includes(token))
    );
  }
  if (token.length < 4) return false;
  return words.some((word) => word.length > token.length && word.startsWith(token));
}

/** True when `needle` occurs in `haystack` as a whole word. */
export function hasWord(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^a-z0-9\u1200-\u137f])${escaped}([^a-z0-9\u1200-\u137f]|$)`,
  ).test(haystack);
}

/**
 * Deterministic keyword retrieval with field weighting.
 *
 * Title and tag matches outweigh body matches so a question about "auto
 * release" lands on the auto-release article rather than any article that
 * happens to mention the word "release". Ties break on id, which keeps the
 * output stable for the golden set.
 *
 * THE INTENT BOOST
 * A member describes a situation, not a policy. "my payout is late" contains
 * no policy word, but it is unmistakably about the escrow release clock. The
 * detected intent promotes the articles that answer that situation, so a
 * multi-word question does not fall through to a body match on "payout".
 */
export function searchKnowledge(query: string, limit = 4): KnowledgeHit[] {
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (queryTokens.length === 0) return [];

  const detection = detectIntent(query);
  const preferred = intentArticles(detection.intent);
  // A member who asks the assistant to DO something needs the article that
  // says what it cannot do, next to the article that explains the rule. It
  // leads the set, because the refusal is the answer to that question.
  const actionRequest = detectActionRequest(query);
  const preferredFirst = actionRequest ? "limits" : preferred[0];

  const hits: KnowledgeHit[] = [];
  for (const article of KNOWLEDGE_BASE) {
    const title = article.title.toLowerCase();
    const tags = article.tags.join(" ").toLowerCase();
    const keywords = (article.keywords ?? []).join(" ").toLowerCase();
    const body = article.body.toLowerCase();

    let score = 0;
    for (const token of queryTokens) {
      if (fieldMatchesToken(title, token)) score += 4;
      if (fieldMatchesToken(tags, token)) score += 3;
      if (fieldMatchesToken(keywords, token)) score += 3;
      score += countOccurrences(body, token);
    }

    // The intent boost is proportional to how well the article answers the
    // detected situation: the first article twice as much as the second.
    const preferredIndex = preferred.indexOf(article.id);
    if (preferredIndex === 0) score += 10;
    else if (preferredIndex > 0) score += 5;
    if (actionRequest && article.id === "limits") score += 30;

    if (score > 0) hits.push({ article, score });
  }

  hits.sort(
    (left, right) =>
      right.score - left.score ||
      left.article.id.localeCompare(right.article.id),
  );

  return diversify(hits, Math.max(1, limit), preferredFirst);
}

/**
 * Re-apply the intent boost to a result set that was ranked by something else.
 *
 * The lexical scorer boosts the article that answers the detected situation,
 * but a fused (vector + keyword) ranking is built from ranks, not scores, so
 * the boost is lost in the fusion. This puts it back: the article that answers
 * the situation the member described comes first, exactly as it does on the
 * lexical path.
 */
export function applyIntentBoost(
  hits: KnowledgeHit[],
  query: string,
): KnowledgeHit[] {
  const detection = detectIntent(query);
  const preferred = intentArticles(detection.intent);
  const actionRequest = detectActionRequest(query);

  const boosted = hits.map((hit) => {
    const preferredIndex = preferred.indexOf(hit.article.id);
    let score = hit.score;
    if (preferredIndex === 0) score += 10;
    else if (preferredIndex > 0) score += 5;
    if (actionRequest && hit.article.id === "limits") score += 30;
    return { article: hit.article, score };
  });

  boosted.sort(
    (left, right) =>
      right.score - left.score ||
      left.article.id.localeCompare(right.article.id),
  );
  return boosted;
}

/**
 * Keep the top results from collapsing into one topic.
 *
 * Two articles about the same subject ("escrow milestones" and "automatic
 * release") score similarly, and returning both of them crowds out the article
 * that actually answers the question. A candidate is skipped when it repeats
 * an already-selected article's tags almost completely AND does not score much
 * higher — so a genuinely stronger second article still makes the list.
 */
function diversify(
  hits: KnowledgeHit[],
  limit: number,
  protectedId: string | undefined,
): KnowledgeHit[] {
  const selected: KnowledgeHit[] = [];
  const remaining = [...hits];

  while (selected.length < limit && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = -Infinity;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index]!;
      const score =
        candidate.article.id === protectedId
          ? candidate.score + 10
          : candidate.score - overlapPenalty(candidate, selected);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }

    selected.push(remaining[bestIndex]!);
    remaining.splice(bestIndex, 1);
  }

  return selected;
}

/** How much a candidate repeats an already-selected article (0 … 1). */
function overlapPenalty(candidate: KnowledgeHit, selected: KnowledgeHit[]): number {
  let worst = 0;
  for (const chosen of selected) {
    const a = new Set(candidate.article.tags);
    const b = new Set(chosen.article.tags);
    const shared = [...a].filter((tag) => b.has(tag)).length;
    const union = new Set([...a, ...b]).size;
    const jaccard = union === 0 ? 0 : shared / union;
    // A high overlap is only a problem when the candidate is not clearly
    // stronger than what is already selected.
    if (jaccard >= 0.6) {
      worst = Math.max(worst, jaccard * 4 * (1 - candidate.score / (chosen.score + 1)));
    }
  }
  return worst;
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

/** Look up an article by its citation id. */
export function articleById(id: string): KnowledgeArticle | undefined {
  return KNOWLEDGE_BASE.find((article) => article.id === id);
}
