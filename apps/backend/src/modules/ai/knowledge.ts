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
  /** Provenance metadata, present on database-backed/uploaded documents. */
  sourceType?: string;
  sourceRef?: string;
  contentHash?: string;
  updatedAt?: string;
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
      "ክፍያ መጠበቂያ",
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
    tags: ["assistant", "ai", "yekis-bot", "cannot", "refund", "approve", "move", "money"],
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
    id: "assistant-yekis-bot",
    title: "Using YekisBot, the assistant",
    tags: ["assistant", "yekis-bot", "ask", "answer", "help", "grounded", "source"],
    keywords: [
      "ask", "question", "answer", "citations", "source", "grounded",
      "አገልጋይ", "ጥያቄ", "መልስ", "dandeessaa", "gaaffii",
      "አገልጋይ", "ጥያቄ",
    ],
    body:
      "YekisBot is the assistant in the corner of the app. Ask it a question about Yekis from any screen, and it answers from the platform's own policy articles and shows which ones it used. Inside a chat it also drafts replies, summarises a thread and drafts milestone terms. The assistant cannot move money, approve verification or rule on a dispute; when a question needs one of those it says so and points at the screen or the support desk.",
  },
  // === ARTICLES ADDED FOR FULL PLATFORM COVERAGE ===
  //
  // YekisBot is asked about every screen, not only about money. These articles
  // cover the rest of the product: the account, the profile, the job and
  // proposal flow, the contract, the wallet statement, tax, gigs, search,
  // notifications, verification, disputes, the staff console and the legal
  // terms. Same rules as above: the body is quotable policy, the keywords are
  // the words a member types in any of the four languages.
  {
    id: "account-registration",
    title: "Creating a Yekis account",
    tags: ["register", "signup", "account", "create", "email", "code", "age"],
    keywords: [
      "መዝገብ", "መግቢያ", "galmee", "ምዝገባ", "አካውንት", "ተጠቃሚ",
      "sign up", "signup", "new account", "verify email",
    ],
    body:
      "An account is created with an email address and a password, and the address is proved with a one-time code before the account exists. You must be at least 18 years old to contract on the platform. One person may hold one account, and the address is stored lower-cased, so a second sign-up with the same mailbox in different capitals is refused rather than creating a duplicate.",
  },
  {
    id: "sign-in-methods",
    title: "Ways to sign in",
    tags: ["signin", "login", "google", "apple", "facebook", "telegram", "oauth", "password"],
    keywords: [
      "ግባ", "መግቢያ", "seenuu", "ጉግል", "ቴሌግራም ግባ", "ይለፍ ቃል ረሳሁ",
      "log in", "google sign in", "telegram login", "sign me in",
    ],
    body:
      "Yekis accepts an email and password, Google, Apple, Facebook and Telegram. A federated sign-in never takes over an existing password account: if the address already has a password, the provider must be linked from Settings by someone already signed in. The Telegram Mini App signs a member in from inside the bot without retyping a password.",
  },
  {
    id: "password-reset",
    title: "Resetting a forgotten password",
    tags: ["password", "reset", "forgot", "locked", "otp", "email"],
    keywords: [
      "የይለፍ ቃል", "መርሳት", "faayidaa", "ይለፍ", "ቃል ረሳሁ", "አልገባም",
      "forgot password", "cannot sign in", "reset link", "locked out",
    ],
    body:
      "A forgotten password is reset from the sign-in screen: the platform sends a one-time code to the verified address, and the code sets a new password. Resetting a password revokes every existing session, so any device that was signed in has to sign in again. Support never asks for a password and never resets one by hand.",
  },
  {
    id: "sessions-and-signout",
    title: "Sessions, devices and signing out everywhere",
    tags: ["session", "device", "signout", "revoke", "logout", "security"],
    keywords: [
      "ክፍለ ጊዜ", "ውጣ", "baheera", "መውጣት", "መሣሪያ", "ሌላ መሣሪያ",
      "sign out everywhere", "log out", "another device", "hacked",
    ],
    body:
      "Signing in creates a session with a short-lived access token and a refresh token. Settings shows the active sessions and can sign out of all of them at once, which invalidates every token issued before that moment. If an account is compromised, changing the password and signing out everywhere ends the intruder's access.",
  },
  {
    id: "dual-role",
    title: "Hiring and working from one account",
    tags: ["dual", "role", "client", "freelancer", "switch", "both"],
    keywords: [
      "ደንበኛ", "ሰራተኛ", "hojjedhaa", "ጎንደኝነት", "ሁለቱም", "ፍሪላንስ",
      "both roles", "switch role", "buy and sell", "hire and work",
    ],
    body:
      "One account can hire and work. The workspace shows the hiring side and the work side of the same account, so a member does not need two logins to buy a gig and sell one. Money, verification and reviews belong to the account, not to the role.",
  },
  {
    id: "profile-completeness",
    title: "Profile completeness",
    tags: ["profile", "completeness", "percent", "photo", "bio", "improve"],
    keywords: [
      "መገለጫ", "ሙሉነት", "profaayilii", "ፕሮፋይል", "ፐርሰንት", "ምስል",
      "complete profile", "profile score", "better profile",
    ],
    body:
      "The profile completeness figure counts the parts of a profile that are filled in: a photo, a display name, a summary, a location, work experience, skills and portfolio items. It is guidance rather than a gate: only verification blocks work. A complete profile ranks better in talent search, so it is worth filling in before applying.",
  },
  {
    id: "portfolio-and-skills",
    title: "Portfolio items and skills",
    tags: ["portfolio", "skills", "work", "samples", "experience", "showcase"],
    keywords: [
      "ስራ ማሳያ", "ክህሎት", "dandeettii", "ክእለት", "ፖርትፎሊዮ", "ስራዎቼ",
      "add skills", "samples", "work samples", "showcase",
    ],
    body:
      "Portfolio items and skills can be added without verification, so a new account can show work before it is verified. Portfolio items carry a title, a description and an optional link and image; skills are chosen from a fixed list so the same skill is spelled the same way across the platform.",
  },
  {
    id: "profile-views-and-featured",
    title: "Profile views, featured talent and reports",
    tags: ["views", "featured", "report", "moderation", "spotlight", "seen"],
    keywords: [
      "እይታ", "ተመልካች", "ilaalcha", "ርእይቶ", "ሪፖርት", "ዝነኛ", "መድረክ",
      "who viewed", "featured", "report a profile", "talent carousel",
    ],
    body:
      "A freelancer can see how many times their profile was opened in the last thirty days. Staff can feature a verified freelancer in the marketplace carousel, which is a moderation decision recorded on the platform. Anyone can report a profile that breaks the acceptable-use rules, and staff review every report.",
  },
  {
    id: "job-posting",
    title: "Posting a job",
    tags: ["job", "post", "brief", "budget", "deadline", "category", "hire"],
    keywords: [
      "ስራ መለጠፍ", "ሥራ", "hojii", "በጀት", "ቀነ ገደብ", "ቅጥር",
      "post a job", "publish a job", "new brief", "hire someone",
    ],
    body:
      "Posting a job requires a verified identity. A brief carries a title, a description, a category, a budget in ETB and a deadline; the clearer the deliverable, the fewer proposals need a follow-up question. A published brief appears in the freelancer job feed immediately and can be edited or closed by the client who posted it.",
  },
  {
    id: "job-feed-and-filters",
    title: "Finding work in the job feed",
    tags: ["feed", "search", "filter", "browse", "find", "jobs", "category"],
    keywords: [
      "ስራ ፍለጋ", "ፍለጋ", "barbaacha", "ድሕሪት", "ስራዎችን", "ስራ ማግኘት",
      "find jobs", "job search", "filter jobs", "browse jobs",
    ],
    body:
      "The job feed lists open briefs newest first, and can be filtered by category, budget and deadline, and searched by keyword. Only open briefs appear; a closed or awarded brief leaves the feed. A freelancer who has already proposed still sees that brief, marked with the status of their proposal.",
  },
  {
    id: "proposal-writing",
    title: "Writing a proposal",
    tags: ["proposal", "bid", "apply", "quote", "attachment", "cover letter"],
    keywords: [
      "ማመልከቻ", "ጥቅስ", "gaaffii", "ሕቶ", "ዋጋ ማቅረብ", "CV", "ሲቪ",
      "apply for a job", "send a bid", "quote", "submit proposal",
    ],
    body:
      "A proposal carries a cover message, a quote in ETB and an optional attachment such as a CV. Submitting a proposal requires a verified identity. A proposal can be withdrawn while it is still pending, and the client can shortlist, accept or reject it; accepting a proposal creates the contract.",
  },
  {
    id: "counter-offers",
    title: "Negotiating a price",
    tags: ["counter", "offer", "negotiate", "price", "quote", "haggle"],
    keywords: [
      "መወያየት", "መገዛ", "walii galtee", "ምክር", "ዋጋ መቀነስ", "ስምምነት",
      "negotiate", "counter offer", "lower the price", "bargain",
    ],
    body:
      "Price is negotiated in the thread before or after a proposal, using counter offers that record the amount and who proposed it. Agreeing in chat does not move money: the contract, the milestone and the escrow funding are what bind the deal. Keeping the negotiation inside Yekis keeps the evidence in one place if a dispute follows.",
  },
  {
    id: "contract-signing",
    title: "Signing the contract",
    tags: ["contract", "sign", "agreement", "pdf", "signature"],
    keywords: [
      "ውል", "ፈርማ", "waliigaltee", "ስምምነት", "መፈራረም", "ኮንትራት",
      "sign the contract", "agreement pdf", "service agreement",
    ],
    body:
      "Accepting a proposal creates a contract and both parties sign the agreement, which is generated as a PDF and stored against the contract. Signing records who signed and when. Work should not start, and escrow should not be funded, before both sides have signed the agreement.",
  },
  {
    id: "contract-cancellation",
    title: "Cancelling or ending a contract",
    tags: ["cancel", "end", "terminate", "contract", "stop", "refund"],
    keywords: [
      "ረድ", "መሰረዝ", "haquu", "ቅርጥ", "መቋረጥ", "ውል ማቋረጥ",
      "cancel contract", "end the contract", "terminate", "stop the job",
    ],
    body:
      "A contract is ended by mutual agreement, or by a staff decision after a dispute. Money still in escrow is refunded to the client, released to the freelancer, or split, according to what both parties agree or what the mediator decides. A contract cannot be cancelled unilaterally once a milestone has been funded.",
  },
  {
    id: "escrow-admin-hold",
    title: "When staff put a hold on escrow",
    tags: ["hold", "admin", "escrow", "freeze", "blocked", "review"],
    keywords: [
      "መያዝ", "መቆጣጠር", "qabuu", "መከልከል", "ብር ተይዟል", "እስክሮ ተቆልፏል",
      "money on hold", "escrow frozen", "why is my money held", "blocked release",
    ],
    body:
      "Staff can place an administrative hold on a milestone's escrow while a risk or compliance question is open. A hold stops the release but does not take the money: it stays in escrow until the hold is lifted or a dispute decides the outcome. The hold and its removal are both recorded in the audit trail.",
  },
  {
    id: "transaction-history",
    title: "Reading your wallet history",
    tags: ["history", "statement", "transaction", "movement", "reference", "list"],
    keywords: [
      "ቅሪ ሂሳብ", "መንቀሳቀስ", "seenoo", "ጉግራ", "ታሪክ", "ሂሳብ መግለጫ",
      "transaction history", "where is the money", "reference number",
    ],
    body:
      "Every wallet movement is recorded with its type, amount, status and a reference number: top-ups, escrow funding, milestone releases, payouts and refunds. The history is the source of truth for a question about a payment, so a support ticket that quotes the reference number is resolved faster. A movement that is pending is not yet money in the wallet.",
  },
  {
    id: "payout-timing",
    title: "How long a withdrawal takes",
    tags: ["payout", "timing", "days", "pending", "failed", "rail", "wait"],
    keywords: [
      "መውጣት ጊዜ", "ቀን", "yeroo", "ቀይ", "ባንክ ስንት ቀን", "አልደረሰም",
      "how long", "payout pending", "still waiting", "failed payout",
    ],
    body:
      "A withdrawal is created as a payout record and settles through the chosen rail; it is not an instant bank transfer. The status in the wallet is authoritative: PENDING means it has not settled, CONFIRMED means the rail accepted it, and FAILED means it did not go out and the money is back in the wallet. A failed payout is retried from the wallet rather than by creating a second withdrawal.",
  },
  {
    id: "withholding-tax",
    title: "Withholding tax and the TIN",
    tags: ["tax", "tin", "withholding", "wht", "deduction", "statutory"],
    keywords: [
      "ታክስ", "ቲን", "qaraxa", "ታክሲ", "ቅርጥ ታክስ", "ግብር",
      "withholding", "tax number", "TIN", "tax on earnings",
    ],
    body:
      "Ethiopian law requires the platform to withhold tax on freelancer earnings. The statutory rate is 3% when the freelancer's TIN is on file and 30% when it is not, and the deduction is shown separately on the release. TIN collection is a configuration flag: where the platform has not enabled it, no withholding is taken and the freelancer sees the full release less the platform fee.",
  },
  {
    id: "receipts-and-statements",
    title: "Where to get your receipt or invoice",
    tags: ["receipt", "statement", "invoice", "download", "print", "email", "report"],
    keywords: [
      "ደረሰኝ", "መግለጫ", "ragaa", "ምስክር", "ገቢ", "ሪፖርት አውርድ", "ደረሰኝ የት",
      "download statement", "my earnings", "invoice", "where do I get my invoice",
      "where is my receipt", "proof of payment", "receipt email", "print receipt",
      "save as pdf", "ደረሰኝ አውርድ", "invoice for company",
    ],
    body:
      "Every money movement on Yekis has its own receipt: a top-up credited or rejected, an escrow funding, a milestone or gig order release, a withdrawal payout, a payout that failed and was refunded, and a dispute refund. There are two ways to get one, and both show the same receipt number.\n" +
      "\n" +
      "In the app: open the wallet (Wallet → Ledger Statement & Activity) and find the movement. Every row has a Receipt button. It opens the document for that movement, showing the receipt number, the date in Addis Ababa time, the amount, any fee, the net movement, the payment rail and the provider reference. Print / Save PDF on the document gives you a copy to keep or hand to an accountant.\n" +
      "\n" +
      "By email: the same receipt is emailed automatically to the address on the account when the money moves. The subject line begins with the receipt number. These are transactional notices about your own money, so they are always sent and cannot be unsubscribed from.\n" +
      "\n" +
      "For one movement across a whole project, a contract's payments are listed in that contract's workspace (View payments), and the wallet activity feed lists every movement with its receipt number, so you can read off the number of the movement you need and open its Receipt.\n" +
      "\n" +
      "These are Yekis platform records of your own wallet. They are not a tax invoice issued by a third party, and Yekis does not issue a VAT invoice on behalf of the payment provider — for a bank or telecom statement of the charge, use the provider's own receipt, whose reference is quoted on the Yekis receipt.",
  },
  {
    id: "gig-packages-and-pricing",
    title: "Gig packages and pricing",
    tags: ["gig", "package", "pricing", "tier", "delivery", "revision", "buy"],
    keywords: [
      "ግል", "ጥቅል", "ዋጋ", "gigaa", "kaffaltii", "ግዢ", "አገልግሎት ግዛ",
      "gig price", "package tiers", "delivery days", "revisions included",
    ],
    body:
      "A gig is sold as one to three packages, and each package states a price in ETB, a delivery time and how many revisions are included. The buyer chooses the package before ordering, and the price shown on the order is the price that is charged. A gig that is edited after an order does not change that order.",
  },
  {
    id: "gig-revisions-and-cancellation",
    title: "Gig revisions and cancellations",
    tags: ["revision", "cancel", "gig", "order", "rework", "change"],
    keywords: [
      "ማሻሻያ", "መለወጥ", "jijjiirama", "ምርመራ", "ስለማድረግ", "ትዕዛዝ ሰርዝ",
      "ask for changes", "revision request", "cancel gig order",
    ],
    body:
      "A buyer may request a revision while the number of revisions included in the package has not been used up. Cancelling an order before the seller starts returns the money; after work has started, a cancellation is a dispute and a mediator decides what is fair. Every revision request is kept on the order so both sides can see what was asked.",
  },
  {
    id: "gig-disputes",
    title: "Disputing a gig order",
    tags: ["gig", "dispute", "order", "seller", "rework", "refund"],
    keywords: [
      "ግል ግጭት", "ትዕዛዝ", "adal", "ማስረጃ", "አልተሰራም", "ተመላሽ",
      "gig dispute", "seller did not deliver", "refund a gig",
    ],
    body:
      "A gig order can be disputed the same way a contract milestone can: either side raises it, both submit evidence, and a staff mediator decides. The money stays in escrow until the dispute is decided. A dispute on a gig is recorded against the order, not against the contract.",
  },
  {
    id: "ratings-explained",
    title: "How ratings are calculated",
    tags: ["rating", "score", "bayesian", "stars", "reputation", "average"],
    keywords: [
      "ደረጃ", "ውጤት", "hanga", "ቁጥር", "ኮከብ", "ግምገማ ውጤት",
      "how is my rating", "star average", "score dropped", "bayesian",
    ],
    body:
      "A profile's rating is a weighted average rather than a plain mean, so a new profile with one five-star review does not outrank an established one with a hundred. The weight comes from the number of completed contracts and gig orders behind the reviews. Cancelled contracts and orders with no delivery do not produce a rating.",
  },
  {
    id: "search-and-filters",
    title: "Searching jobs, gigs and talent",
    tags: ["search", "filter", "find", "talent", "category", "sort"],
    keywords: [
      "ፍለጋ", "ማጣሪያ", "barbaacha", "ክፍል", "ደረጃ ቅደም ተከተል",
      "search", "filter", "find a freelancer", "browse gigs",
    ],
    body:
      "Search covers open jobs, published gigs and freelancer profiles. Results can be narrowed by category, budget, deadline and rating, and sorted by newest, price or rating. Only published gigs and verified-visible profiles appear in public search; a draft gig or a suspended account does not.",
  },
  {
    id: "quick-jump",
    title: "Quick jump and the command palette",
    tags: ["quick", "jump", "palette", "shortcut", "ctrl", "navigate", "search"],
    keywords: [
      "ፈጣን ፍለጋ", "አቋራጭ", "saffisa", "ቅልጡፍ", "መግቢያ ፍለጋ",
      "ctrl k", "command palette", "jump to",
    ],
    body:
      "Quick jump opens from the workspace header with Ctrl+K or Cmd+K, and it navigates by name instead of by clicking: a contract, a job, a proposal, a conversation or a settings page. It searches only records the signed-in member is allowed to see.",
  },
  {
    id: "workspace-reminders",
    title: "Reminders in the workspace",
    tags: ["reminder", "due", "calendar", "follow", "task", "note"],
    keywords: [
      "አስታዋሽ", "ቀነ ገደብ", "yaadachiisa", "ኣዘኻኻሪ", "ቀን",
      "set a reminder", "follow up", "due date",
    ],
    body:
      "A member can attach a reminder to a follow-up with a date and time, and the reminder appears in the workspace when it falls due. A reminder is personal: it is not shown to the other party and it does not change any deadline on the platform. Contract and milestone deadlines are separate and are enforced by the platform, not by a reminder.",
  },
  {
    id: "saved-talents",
    title: "Saving a freelancer",
    tags: ["save", "talent", "shortlist", "favourite", "bookmark", "freelancer"],
    keywords: [
      "ማስቀመጥ", "ተወዳጅ", "kuusuu", "ምርጥ", "ሰራተኛ አስቀምጥ",
      "save a freelancer", "shortlist talent", "bookmark a profile",
    ],
    body:
      "A client can save a freelancer to a shortlist from the profile, so the same person can be found again without searching. Saving someone is private: the freelancer is not told, and saving does not send them anything. A saved freelancer who becomes suspended disappears from the shortlist.",
  },
  {
    id: "notification-preferences",
    title: "Choosing how you are notified",
    tags: ["notification", "settings", "email", "push", "telegram", "mute", "preferences"],
    keywords: [
      "ማሳወቂያ", "ቅንብር", "beekisa", "መራኸቢ", "መቀየር", "ዝም ማድረግ",
      "turn off notifications", "notification settings", "too many emails",
    ],
    body:
      "Notifications arrive in four channels: the bell in the app, email, browser push and Telegram. The bell always carries everything, and each other channel can be switched off on its own from Settings, so a member can keep the in-app record while silencing email or push. Broadcast announcements are the one email with its own one-click unsubscribe link.",
  },
  {
    id: "email-notifications",
    title: "What Yekis emails you",
    tags: ["email", "notification", "digest", "unsubscribe", "inbox", "receipt"],
    keywords: [
      "ኢሜይል", "መልእክት", "imeelii", "ኢመይል", "ጥሪ", "ደረሰኝ ኢሜይል",
      "do you send emails", "email address", "unsubscribe",
    ],
    body:
      "Account email covers sign-in codes, password changes, receipts and security notices, and it cannot be unsubscribed from while the account exists. Notification email covers proposals, contract and milestone changes, messages and reviews, and it can be switched off in Settings. Announcement email is a separate broadcast that carries its own unsubscribe link and never includes account-critical notices.",
  },
  {
    id: "push-notifications",
    title: "Browser push notifications",
    tags: ["push", "browser", "notification", "desktop", "vapid", "permission", "reminder"],
    keywords: [
      "ግፋ", "ማሳወቂያ", "beekisa", "ብራውዘር", "ፍቃድ", "ዴስክቶፕ",
      "push notifications", "allow notifications", "not getting notifications",
    ],
    body:
      "Browser push delivers a notification to a device even when the Yekis tab is closed. It is opt-in per browser, needs HTTPS (localhost during development) and a configured key pair on the server; where either is missing the setting says push is unavailable instead of pretending it works. An unread notification is retried as a single digest after the configured cooldown, at most a capped number of times, so reminders are bounded rather than endless.",
  },
  {
    id: "chat-email-reminders",
    title: "Reminders about unanswered messages",
    tags: ["chat", "message", "reminder", "unanswered", "email", "nudge"],
    keywords: [
      "መልእክት", "ማስታወሻ", "yaadachiisa", "ኣዘኻኻሪ", "መልስ አልተሰጠም",
      "unanswered message", "did not reply", "message reminder",
    ],
    body:
      "When a conversation is unanswered, the platform can send one reminder email to the person who has not replied, after the configured delay and only once per conversation. The reminder quotes the thread so it is clear what is waiting. It is a nudge, not a second copy of every message, and it can be switched off with notification email in Settings.",
  },
  {
    id: "telegram-commands",
    title: "Commands in the Telegram bot",
    tags: ["telegram", "bot", "command", "menu", "help", "jobs", "wallet"],
    keywords: [
      "ቴሌግራም", "ትዕዛዝ", "botaa", "መራኸቢ", "/start", "/menu", "/wallet",
      "bot commands", "what can the bot do", "telegram menu",
    ],
    body:
      "The bot answers /start, /login, /link, /menu, /help, /language, /jobs, /wallet, /kyc, /contracts, /proposals, /disputes, /notifications, /account and /settings, and each reply links back into the web app at the right screen. /login and /link produce a one-time code that connects the Telegram account to a Yekis account. Staff-only commands such as /staff and /broadcast check the staff permission before answering.",
  },
  {
    id: "telegram-mini-app",
    title: "The Telegram Mini App",
    tags: ["telegram", "mini", "app", "mobile", "webapp"],
    keywords: [
      "ቴሌግራም አፕ", "ሚኒ አፕ", "mini app", "telegram web app", "ቴሌግራም መተግበሪያ",
      "open in telegram", "mini app not loading",
    ],
    body:
      "The bot opens the Yekis workspace as a Telegram Mini App, which signs the member in from inside Telegram without a password. It is the same web app with a phone-sized layout, so a member can check a contract or a notification without leaving the chat. If the Mini App is opened outside Telegram it behaves like an ordinary browser session and asks for a sign-in.",
  },
  {
    id: "guide-tour",
    title: "The Yekis Guide tour",
    tags: ["guide", "tour", "onboarding", "walkthrough", "help", "tooltip", "replay"],
    keywords: [
      "መመሪያ", "ጉዞ", "qajeelfama", "መምርሒ", "አሳይ", "መርሃ ግብር",
      "how do I start", "show me around", "replay the tour", "reset onboarding",
    ],
    body:
      "Each workspace screen has a short guided tour that points at the part of the page that matters, and the help menu in the header can start the tour for the current screen or replay the whole onboarding. Completing or skipping a tour is remembered per account, so it does not reappear on every visit; resetting the onboarding progress brings it back.",
  },
  {
    id: "dashboard-kpis",
    title: "What the dashboard numbers mean",
    tags: ["dashboard", "overview", "kpi", "balance", "escrow", "contracts", "stats"],
    keywords: [
      "ዳሽቦርድ", "ቁጥር", "agarsiisa", "ማእከል", "ሂሳብ", "አጠቃላይ እይታ",
      "dashboard numbers", "wallet balance meaning", "in escrow total",
    ],
    body:
      "The dashboard shows four figures: the wallet balance that is available to spend or withdraw, the total held in escrow across active milestones, the number of active contracts with how many of their milestones are complete, and the open jobs posted by this account. The figures refresh from the server, and an incoming message or a milestone change updates them without a page reload.",
  },
  {
    id: "needs-attention",
    title: "The needs-attention feed",
    tags: ["attention", "todo", "priority", "tasks", "dashboard", "urgent"],
    keywords: [
      "ትኩረት", "ተግባር", "xiiqii", "ቀዳሚ", "ስራ ዝርዝር",
      "what should I do", "pending actions", "needs my attention",
      "next step", "what next", "todo", "to-do", "waiting on me",
      "ምን ላድርግ", "ቀጣይ እርምጃ",
    ],
    body:
      "The needs-attention feed lists the things that are waiting on the signed-in member, in priority order: proposals to review, contracts to sign, milestones to fund or release, reviews to write and messages to answer. Each row links straight to the record. It is a view over the platform's own state, not a separate todo list a member has to maintain.",
  },
  {
    id: "kyc-documents",
    title: "Documents for verification",
    tags: ["kyc", "document", "upload", "fayda", "id", "photo", "pdf"],
    keywords: [
      "ሰነድ", "ፋይዳ", "ragaa", "መታወቂያ", "ፎቶ", "ማረጋገጫ ሰነድ",
      "what documents", "upload id", "accepted format",
    ],
    body:
      "Tier 1 verification uses Fayda eSignet where it is available; otherwise an identity document is uploaded and reviewed by a staff member. Accepted files are PDF, JPG, PNG and WEBP, and the document must be readable, unexpired and match the name on the account. Documents are visible only to the compliance queue and are never shared with the other party on a contract.",
  },
  {
    id: "kyc-rejected",
    title: "When verification is rejected",
    tags: ["kyc", "rejected", "failed", "resubmit", "declined", "reason"],
    keywords: [
      "ተቀባይነት", "አልተሳካም", "didde", "ተመላሽ", "እንደገና ሞክር",
      "verification failed", "rejected", "resubmit documents",
    ],
    body:
      "A rejection carries the reason the reviewer recorded, such as an unreadable document, an expired identity or a name that does not match the account. The member can correct the problem and submit again; a resubmission goes back into the same queue. A rejected verification does not delete the account, and nothing is charged for a review.",
  },
  {
    id: "kyc-periodic-review",
    title: "Periodic re-verification",
    tags: ["kyc", "periodic", "review", "reverify", "expire"],
    keywords: [
      "ወቅታዊ ግምገማ", "እንደገና", "yeroo", "ዝቅራት", "ማረጋገጫ ተደጋግሞ",
      "re-verify", "verify again", "why verify again",
    ],
    body:
      "A verified account can be selected for periodic review, which asks for the identity document again. The review is flagged on the account while it is open, and the account keeps working while it is pending unless the review finds a problem. Reviews are triggered by risk rules, not by anything the member did wrong.",
  },
  {
    id: "dispute-stages",
    title: "How a dispute moves through stages",
    tags: ["dispute", "stage", "timeline", "mediation", "escalate", "resolution"],
    keywords: [
      "ደረጃ", "ጊዜ", "adeemsa", "መስተናኈ", "ክርክር ሂደት", "መፍትሔ",
      "dispute timeline", "how long does a dispute take", "escalate",
    ],
    body:
      "A dispute opens as negotiation between the two parties, is picked up by a staff mediator if it does not settle, and ends with a recorded resolution. Staff commit to a first response within 3 business days and a resolution within 7 business days, counted on business days from Monday to Saturday. Either party can add evidence at any stage, and staff internal notes are not shown to the parties.",
  },
  {
    id: "staff-console-overview",
    title: "The operations console",
    tags: ["staff", "console", "ops", "admin", "queue", "dashboard"],
    keywords: [
      "የሰራተኛ ኮንሶል", "አስተዳደር", "bulchiinsa", "ኣማሓዳሪ", "ወረፋ",
      "ops console", "staff dashboard", "admin panel",
    ],
    body:
      "Staff work in the operations console rather than in the member workspace. It carries the review queues (identity verification, top-up receipts, disputes, gig moderation, profile reports), the money screens (payments, payouts, escrow, reconciliation, tax reports, ledger), the member and staff administration, the broadcast center, the audit log and system health. Everyone else never sees it.",
  },
  {
    id: "staff-roles",
    title: "Staff roles and permissions",
    tags: ["staff", "role", "permission", "admin", "finance", "compliance", "mediator"],
    keywords: [
      "ሚና", "ፈቃድ", "gahee", "መፍቀድ", "ኃላፊነት", "ሰራተኛ ዓይነት",
      "who can approve", "permissions", "staff role",
    ],
    body:
      "Staff permissions are granted by role: super administration, operations, finance, dispute mediation and compliance, plus a support role limited to the support desk and a legacy administrator role. A role grants a named permission such as releasing escrow, deciding a verification or moderating a gig, and the console hides a screen the role cannot open. Staff accounts are created by the start-up bootstrap, never through a public route.",
  },
  {
    id: "staff-queues-and-sla",
    title: "Staff queues and their clocks",
    tags: ["queue", "sla", "staff", "review", "deadline", "breach", "timer"],
    keywords: [
      "ወረፋ", "የጊዜ ገደብ", "yeroo", "ግዜ", "ክትትል", "መጨናነቅ",
      "queue timer", "sla breach", "overdue tickets",
    ],
    body:
      "Each queue item shows how long it has been waiting and whether it is inside the target. The targets are a 24-hour first response and a 72-hour resolution for support, 3 business days for a first dispute response and 7 business days for a dispute resolution, and a 24-hour filing window for transaction monitoring. The deadlines are computed from the creation time and the configured target, so changing the target applies at once.",
  },
  {
    id: "audit-log",
    title: "The audit trail",
    tags: ["audit", "log", "trail", "history", "who did", "retention"],
    keywords: [
      "ኦዲት", "መዝገብ", "galmee", "መዝገብ ታሪክ", "ማን አደረገ",
      "audit log", "who approved", "action history",
    ],
    body:
      "Every staff decision and every money movement writes an audit entry that records the actor, the action, the previous and new state, the amount where there is one, the request id and the address it came from. Audit rows are retained for ten years and are purged only by a controlled routine, so an approval can still be explained years later.",
  },
  {
    id: "ledger-integrity",
    title: "The ledger and why balances match",
    tags: ["ledger", "double", "entry", "journal", "balance", "integrity", "account"],
    keywords: [
      "ሌጀር", "ደብል ኢንትሪ", "herrega", "ሂሳብ መዝገብ", "ሚዛን",
      "double entry", "ledger", "why balance changed", "reconcile the books",
    ],
    body:
      "Money is posted as double-entry journals: a wallet credit has a matching debit, and every journal must balance before it is accepted. Wallet balances, escrow balances and the platform's revenue are therefore derived from the same records rather than kept in separate counters. A movement that would unbalance a journal is refused rather than recorded.",
  },
  {
    id: "reconciliation",
    title: "Reconciliation exceptions",
    tags: ["reconciliation", "exception", "variance", "mismatch", "overdue", "finance"],
    keywords: [
      "ማስታረቅ", "ልዩነት", "walitti araara", "ምዕራብ", "ያልተመሳሰለ",
      "money does not match", "variance", "reconciliation failed",
    ],
    body:
      "Reconciliation compares what the platform recorded with what the rail or the ledger says, and raises an exception when the two disagree: a payment that never settled is overdue, and an amount that differs is a variance. Each exception is reviewed and resolved by finance, and resolving one writes an audit entry. A member sees the outcome as a corrected status, never as a silent change.",
  },
  {
    id: "broadcasts",
    title: "Announcements and broadcasts",
    tags: ["broadcast", "announcement", "email", "sms", "telegram", "notice", "news"],
    keywords: [
      "ማስታወቂያ", "ስርጭት", "beeksisa", "ሓበሬታ", "ዜና",
      "announcement", "newsletter", "why did I get this email", "stop text messages",
    ],
    body:
      "Staff can send an announcement to a chosen audience through Telegram, email, SMS, a channel, or a combination of them. Every broadcast is previewed and confirmed before it is sent. An email or SMS announcement carries its own one-click unsubscribe link: stopping announcement emails or texts does not affect account email or text such as sign-in codes, receipts, verification messages and security notices. A broadcast run that reaches only some recipients is reported as partial rather than sent.",
  },
  {
    id: "acceptable-use",
    title: "What may not be sold or done on Yekis",
    tags: ["prohibited", "policy", "rules", "banned", "illegal", "conduct", "terms"],
    keywords: [
      "የተከለከለ", "ደንብ", "seera", "ክልከላ", "ሕገ ወጥ", "ስርዓት",
      "not allowed", "prohibited", "against the rules", "banned work",
    ],
    body:
      "The Terms of Service list the conduct and the work that are not permitted, including counterfeit goods, weapons, adult content, academic fraud and anything unlawful in Ethiopia. Attempting to take a deal off the platform, to buy or sell an account, or to manipulate reviews is also prohibited. A listing or account that breaks these rules is moderated, and a decision records the reason for the owner.",
  },
  {
    id: "currency-and-amounts",
    title: "Currency and how amounts are stored",
    tags: ["currency", "etb", "birr", "amount", "cents", "rounding", "money"],
    keywords: [
      "ብር", "ገንዘብ", "ETB", "qiibaa", "ሳንቲም", "ዋጋ ስንት",
      "what currency", "birr", "how is money stored", "rounding",
    ],
    body:
      "All prices and balances are in Ethiopian Birr (ETB). Amounts are stored in the smallest unit so that no fraction is lost to rounding, and what a member sees is the amount formatted for ETB. A quote, a milestone and a release must agree to the cent, which is why the platform never lets one be edited after money has moved against it.",
  },
  {
    id: "terms-and-policies",
    title: "Terms of Service and Privacy Policy",
    tags: ["terms", "privacy", "policy", "legal", "version", "agreement", "law"],
    keywords: [
      "ውል", "ግላዊነት", "seera", "ሕጊ", "ፖሊሲ", "ስምምነት ሰነድ",
      "terms of service", "privacy policy", "legal documents", "which version",
    ],
    body:
      "The published Terms of Service (version 1.1, effective 13 November 2026) and Privacy Policy (version 1.1) are the binding documents, and both are available from the footer of the public site and from Settings. Registering records consent to the version in force at that moment, and a later version is announced before it takes effect. Where this assistant and a published document disagree, the published document governs.",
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
    // An Ethiopic word carries its affixes in both directions. The keyword
    // may be shorter than what the member typed ("መገለጫ" in
    // "መገለጫዬን", with the possessive and the accusative), and it may be
    // longer ("ክፍያዬ" for the keyword "ክፍያ"). Both readings are accepted;
    // the suffix is bounded so a short keyword cannot match any long word.
    return words.some(
      (word) =>
        word.length >= 3 &&
        (word.includes(token) ||
          (token.length > word.length &&
            token.startsWith(word) &&
            token.length - word.length <= 4)),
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
