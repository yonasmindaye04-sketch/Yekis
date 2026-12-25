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
  /**
   * The reviewed questions this article answers. Indexed for search, but like
   * `keywords` never quoted to the model.
   */
  questions?: string[];
  /**
   * Who the article is written for. `"staff"` articles are internal operations
   * guidance and are filtered out of every member-facing retrieval result
   * (see retrieval.ts). Absent means member-facing, which keeps the legacy
   * hand-written entries — all of which are safe to show a member — working
   * without having to be rewritten.
   */
  audience?: "member" | "staff";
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
// Replaced entries below are generated from docs/platform-guide/ (articles/ and staff/).
// Blocked articles (docs/platform-guide/blocked/) are intentionally NOT loaded.

{
    id: "account-language",
    title: "Language",
    tags: [

    ],
    keywords: [
      "language",
      "sets",
      "interface",
      "telegram",
      "assistant",
      "yekis",
      "works",
      "english",
      "amharic",
      "oromo",
      "tigrinya",
      "change",
      "choose",
      "your",
      "settings",
      "choice",
      "saved",
      "account",
      "languagepreference",
      "answers",
      "currency",
      "amounts",
      "stay",
      "intact",
      "when",
      "translates",
      "rule",
      "keeps",
      "placeholders",
      "unchanged",
      "figures",
      "never",
      "translated",
      "away",
      "what",
      "cannot",
      "done",
      "machine",
      "translation",
      "existing",
      "chat",
      "thread",
      "offered",
      "each",
      "participant",
      "writes",
      "their",
      "helps",
      "them",
      "understand",
      "other",
    ],
    questions: [
      "What languages does Yekis support?",
      "How do I change the language?",
      "Can the assistant answer in my language?",
      "language Amharic Oromo Tigrinya",
      "change interface language",
      "assistant answers in my language",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Language

Language sets the interface language for the app, the Telegram bot, and the assistant. Yekis works in English, Amharic, Oromo, and Tigrinya.

How to change it. Choose your language in Settings. Your choice is saved on your account (languagePreference), and the assistant answers in the language you ask in.

Currency and amounts stay intact. When the assistant translates a rule, it keeps currency amounts and placeholders unchanged — ETB figures are never translated away.

What cannot be done. Machine translation of an existing chat thread is not offered. Each participant writes in their own language, and the assistant helps them understand each other.`,
  },
{
    id: "account-security",
    title: "Account security",
    tags: [
      "password",
      "login",
      "session",
      "security",
      "2fa",
      "otp",
      "reset",
      "email",
    ],
    keywords: [
      "signin",
      "signup",
      "reauth",
      "step-up",
      "forgot",
      "reset",
      "የይለፍ",
      "ቃል",
      "ደህንነት",
      "ግቢ",
      "ዘገባ",
      "ibsaa",
      "dabarsa",
      "የይለፍ ቃል",
      "ደህንነት",
      "account",
      "security",
    ],
    questions: [
      "How do I keep my account secure?",
      "What is step-up confirmation?",
      "Do I need to confirm before withdrawing?",
      "What if my account is compromised?",
      "step-up confirmation withdrawal",
      "account compromised secure",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Account security

Account security protects your money and personal data on Yekis. Your account has a password, an email address, and a verified phone number.

Passwords. Your password must be at least 10 characters. A password reset is sent by email, and the reset link expires after a set time. Resetting your password revokes every existing session, so any signed-in device must sign in again.

Step-up confirmation. Sensitive actions — withdrawing money, changing a payout rail, changing your email or phone number — ask for a step-up confirmation first. This is an additional confirmation (such as an SMS code) before the action is created.

Never share credentials. Never share your password or verification codes with anyone, including someone claiming to be support. Support staff never ask for your password and never reset one by hand.

If your account is compromised. Change your password and sign out of everywhere. That ends the intruder's access.

What cannot be done. Support cannot sign you out of a device for you, and you cannot see another person's sessions. You cannot withdraw money without step-up confirmation, and you cannot send a payout to someone else's account.`,
  },
{
    id: "account-signin",
    title: "Signing in",
    tags: [

    ],
    keywords: [
      "signing",
      "sign",
      "accepts",
      "email",
      "address",
      "phone",
      "number",
      "plus",
      "your",
      "password",
      "field",
      "takes",
      "either",
      "type",
      "0911223344",
      "251911223344",
      "reach",
      "same",
      "account",
      "passwords",
      "must",
      "least",
      "characters",
      "failed",
      "attempt",
      "limit",
      "capped",
      "requests",
      "minutes",
      "only",
      "wrong",
      "count",
      "against",
      "successful",
      "refunds",
      "exceed",
      "told",
      "there",
      "were",
      "many",
      "attempts",
      "wait",
      "window",
      "expire",
      "before",
      "trying",
      "again",
      "telegram",
      "opened",
      "mini",
      "server",
      "verify",
      "with",
      "login",
      "without",
      "retyping",
      "cannot",
      "here",
      "offered",
      "path",
      "instead",
      "federated",
      "google",
      "apple",
      "facebook",
      "through",
      "existing",
      "already",
      "provider",
      "linked",
      "from",
      "settings",
      "someone",
      "signed",
      "never",
      "over",
      "after",
      "session",
      "created",
      "sent",
      "complete",
      "profile",
      "verification",
      "signin",
    ],
    questions: [
      "How do I sign in to Yekis?",
      "Can I sign in with a phone number?",
      "Can I sign in with Telegram?",
      "What happens after too many failed sign-in attempts?",
      "sign in login",
      "sign in with phone or email",
      "too many failed attempts",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Signing in

Sign-in accepts an email address or a phone number plus your password. The sign-in field takes either, so you can type 0911223344, 251911223344, or +251911223344 and reach the same account. Passwords must be at least 10 characters.

Failed-attempt limit. Sign-in is capped at 10 requests per 15 minutes per IP address. Only wrong passwords count against the limit; a successful sign-in refunds the attempt. If you exceed it, you are told there were too many failed attempts and must wait for the window to expire before trying again.

Telegram. If you opened the Telegram Mini App and the server can verify Telegram, you can sign in with Telegram Login without retyping a password. If the server cannot verify Telegram here, you are offered the phone/email and password path instead.

Federated sign-in. Google, Apple, and Facebook sign in through an existing password account. If the address already has a password, the provider must be linked from Settings by someone already signed in — a provider sign-in never takes over a password account.

After you sign in, a session is created. If you are new, you are sent to complete your profile and verification.`,
  },
{
    id: "account-signup",
    title: "Creating a Yekis account",
    tags: [

    ],
    keywords: [
      "creating",
      "yekis",
      "account",
      "sign",
      "creates",
      "your",
      "choose",
      "role",
      "client",
      "need",
      "work",
      "done",
      "freelancer",
      "want",
      "both",
      "provide",
      "email",
      "address",
      "phone",
      "number",
      "plus",
      "password",
      "proving",
      "before",
      "exists",
      "prove",
      "control",
      "with",
      "time",
      "digit",
      "code",
      "sent",
      "that",
      "expires",
      "this",
      "prevents",
      "from",
      "being",
      "used",
      "check",
      "whether",
      "someone",
      "else",
      "registration",
      "existing",
      "give",
      "same",
      "generic",
      "response",
      "requirement",
      "must",
      "least",
      "years",
      "contract",
      "platform",
      "date",
      "birth",
      "collected",
      "person",
      "stored",
      "lower",
      "cased",
      "signing",
      "again",
      "mailbox",
      "different",
      "capitals",
      "treated",
      "duplicate",
      "rather",
      "than",
      "second",
      "payout",
      "destination",
      "needed",
      "withdrawals",
      "optional",
      "alone",
      "through",
      "google",
      "apple",
      "facebook",
      "which",
      "hand",
      "gets",
      "reserved",
      "placeholder",
      "never",
      "made",
      "subscriber",
      "cannot",
      "receive",
      "until",
      "real",
      "claimed",
      "step",
      "what",
      "during",
      "claiming",
      "happens",
      "later",
      "verification",
      "create",
      "accounts",
      "signup",
    ],
    questions: [
      "How do I create a Yekis account?",
      "What do I need to sign up?",
      "Can I sign up with an email address?",
      "Is there an age requirement?",
      "signup create account",
      "sign up with email only",
      "age 18 requirement",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Creating a Yekis account

Sign-up creates your Yekis account. You choose a role — client ("I need work done"), freelancer ("I want to work"), or both — and provide an email address or a phone number plus a password.

Proving your address. Before the account exists, you prove control of the email address with a one-time six-digit code sent to that address. The code expires. This prevents sign-up from being used to check whether someone else has an account — a new registration and an existing account give the same generic response.

Age requirement. You must be at least 18 years old to contract on the platform; your date of birth is collected at sign-up.

One account per person. An address is stored lower-cased, so signing up again with the same mailbox in different capitals is treated as a duplicate rather than creating a second account.

Phone number. A phone number is the payout destination and is needed for KYC and withdrawals, but it is optional at registration. If you sign up from an email address alone (or through Google, Apple, or Facebook which hand out no number), the account gets a reserved placeholder number — never a made-up subscriber's number. You can use the platform, but you cannot receive a payout until a real number is claimed for you, and that is a KYC step, not a sign-up step.

What cannot be done at sign-up. You cannot add a real phone number during sign-up; claiming one happens later through verification. You cannot create two accounts for the same address or phone number.`,
  },
{
    id: "account-theme",
    title: "Light and dark theme",
    tags: [

    ],
    keywords: [
      "light",
      "dark",
      "theme",
      "lets",
      "choose",
      "between",
      "workspace",
      "there",
      "toggle",
      "header",
      "mini",
      "welcome",
      "screen",
      "that",
      "switches",
      "them",
      "your",
      "choice",
      "saved",
      "selected",
      "stored",
      "browser",
      "yekis",
      "applied",
      "using",
      "data",
      "attribute",
      "page",
      "persists",
      "across",
      "visits",
      "works",
      "both",
      "telegram",
      "layout",
      "stays",
      "same",
      "switching",
      "themes",
      "only",
      "changes",
      "colors",
      "borders",
      "shadows",
      "opacity",
      "size",
      "spacing",
      "position",
      "every",
      "element",
      "stay",
      "identical",
      "what",
      "cannot",
      "done",
      "custom",
      "accent",
      "account",
    ],
    questions: [
      "How do I switch to dark mode?",
      "Can I choose light or dark theme?",
      "Does my theme choice save?",
      "theme dark light",
      "switch to dark theme",
      "theme persists across visits",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Light and dark theme

Theme lets you choose between a light theme and a dark theme for the workspace. There is a theme toggle in the header (and in the Mini App welcome screen) that switches between them.

Your choice is saved. The selected theme is stored for your browser (yekis-theme) and applied using the data-theme attribute on the page, so it persists across visits and works in both the web app and the Telegram Mini App.

Layout stays the same. Switching themes only changes colors, borders, shadows, and opacity. The size, spacing, and position of every element stay identical in light and dark.

What cannot be done. There are no custom themes or accent colors — only light and dark.`,
  },
{
    id: "contract-cancellation",
    title: "Cooling-off cancellation of a contract",
    tags: [
      "cancel",
      "end",
      "terminate",
      "contract",
      "stop",
      "refund",
    ],
    keywords: [
      "ረድ",
      "መሰረዝ",
      "haquu",
      "ቅርጥ",
      "መቋረጥ",
      "ውል ማቋረጥ",
      "cancel contract",
      "end the contract",
      "terminate",
      "stop the job",
      "contracts",
      "cancellation",
    ],
    questions: [
      "Can I cancel a contract after signing?",
      "What is the cooling-off period?",
      "Who can use the cooling-off right?",
      "When does cooling-off no longer apply?",
      "cancel contract cooling off",
      "statutory cancellation",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Cooling-off cancellation of a contract

Cooling-off cancellation is the client's statutory right to cancel a contract without penalty before the work begins. It comes from the Electronic Transactions Proclamation No. 1205/2020.

Who can use it. Only the client party of the contract.

When it is available. While the cooling-off window is still open (7 days from contract creation) AND every milestone is still PAYMENT_PENDING — that is, no milestone has been funded yet. The instant any funds are held in escrow, "service has begun" and the right no longer applies.

What happens. The contract moves to CANCELLED. No money moves, because by rule there is nothing in escrow to refund.

What cannot be done. The freelancer cannot invoke cooling-off — only the client. Once the window expires or any milestone is funded, cooling-off cancellation is no longer available. For contracts past cooling-off, ending the contract is handled through mutual agreement or a dispute decision.`,
  },
{
    id: "contracts-review",
    title: "Reviewing a completed contract",
    tags: [

    ],
    keywords: [
      "reviewing",
      "completed",
      "contract",
      "review",
      "each",
      "party",
      "rates",
      "other",
      "after",
      "milestones",
      "released",
      "carries",
      "star",
      "rating",
      "optional",
      "comment",
      "either",
      "client",
      "reviews",
      "freelancer",
      "only",
      "written",
      "once",
      "milestone",
      "been",
      "submit",
      "when",
      "becomes",
      "visible",
      "double",
      "blind",
      "sees",
      "their",
      "immediately",
      "counterparty",
      "both",
      "sides",
      "have",
      "submitted",
      "reveal",
      "window",
      "passes",
      "what",
      "cannot",
      "done",
      "member",
      "they",
      "same",
      "twice",
      "whose",
      "contracts",
    ],
    questions: [
      "Can I review a contract after it ends?",
      "Who can leave a contract review?",
      "Can both the client and freelancer review the same contract?",
      "When does a review become visible?",
      "rate a contract review",
      "contract review visible",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Reviewing a completed contract

Contract review is how each party rates the other after a contract's milestones are released. A review carries a 1–5 star rating and an optional comment.

Who can review. Either party to the contract — the client reviews the freelancer, and the freelancer reviews the client. A review can only be written once a milestone has been released, and each party can submit one review of the other.

When it becomes visible. Reviews are double-blind: each party sees their own review immediately, and the counterparty's review only after both sides have submitted (or after the reveal window passes).

What cannot be done. A member cannot review a contract they are not a party to, cannot review the same contract twice, and cannot review a contract whose milestones have not been released.`,
  },
{
    id: "contracts-signing",
    title: "Signing the contract",
    tags: [

    ],
    keywords: [
      "signing",
      "contract",
      "mutual",
      "acceptance",
      "service",
      "agreement",
      "created",
      "from",
      "accepted",
      "proposal",
      "both",
      "client",
      "freelancer",
      "must",
      "accept",
      "before",
      "escrow",
      "funding",
      "begin",
      "works",
      "when",
      "with",
      "generated",
      "scope",
      "price",
      "milestones",
      "each",
      "party",
      "independently",
      "accepts",
      "records",
      "clientacceptedat",
      "freelanceracceptedat",
      "fully",
      "executed",
      "only",
      "timestamps",
      "present",
      "sign",
      "module",
      "checks",
      "that",
      "parties",
      "have",
      "allowing",
      "milestone",
      "funded",
      "cannot",
      "fund",
      "should",
      "start",
      "work",
      "until",
      "document",
      "stored",
      "against",
      "first",
      "upload",
      "fails",
      "regenerated",
      "download",
      "missing",
      "never",
      "makes",
      "invisible",
      "what",
      "done",
      "neither",
      "unilaterally",
      "consider",
      "signed",
      "recorded",
      "separately",
      "sides",
      "contracts",
    ],
    questions: [
      "How do I sign a contract?",
      "Who must sign before work starts?",
      "What is the Service Agreement?",
      "Can I fund a milestone before signing?",
      "sign contract agreement",
      "contract fully executed",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Signing the contract

Signing the contract is the mutual acceptance of the Service Agreement created from the accepted proposal. Both the client and the freelancer must accept before escrow funding can begin.

How it works. When a proposal is accepted, a contract is created with a Service Agreement (a PDF generated from the accepted proposal's scope, price, and milestones). Each party independently accepts — the client records clientAcceptedAt, the freelancer records freelancerAcceptedAt. The contract is fully executed only when both timestamps are present.

Why both must sign. The escrow module checks that both parties have accepted before allowing a milestone to be funded. A client cannot fund a milestone, and a freelancer should not start work, until the contract is fully executed.

The agreement document. The Service Agreement PDF is stored against the contract. If the first upload fails, the document is regenerated on download, so a missing PDF never makes the contract invisible.

What cannot be done. Neither party can unilaterally consider the contract signed — each acceptance is recorded separately. Work should not start, and escrow should not be funded, before both sides have accepted.`,
  },
{
    id: "counter-offer",
    title: "Counter-offers are not available in the app",
    tags: [

    ],
    keywords: [
      "counter",
      "offers",
      "available",
      "yekis",
      "there",
      "offer",
      "button",
      "flow",
      "workspace",
      "negotiating",
      "price",
      "proposal",
      "what",
      "instead",
      "freelancer",
      "includes",
      "their",
      "quoted",
      "amount",
      "timeline",
      "when",
      "they",
      "submit",
      "client",
      "shortlist",
      "accept",
      "reject",
      "that",
      "once",
      "rejected",
      "cannot",
      "another",
      "same",
      "platform",
      "allows",
      "only",
      "wants",
      "different",
      "post",
      "with",
      "adjusted",
      "budget",
      "done",
      "send",
      "propose",
      "again",
      "negotiation",
      "happens",
      "through",
      "itself",
      "separate",
      "step",
    ],
    questions: [
      "Can I negotiate a price with a counter-offer?",
      "Where is the counter-offer button?",
      "Can I send a counter-offer on a proposal?",
      "counter offer",
      "counter-offer not available",
      "price negotiation on a job",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Counter-offers are not available in the app

Counter-offers are not available in the Yekis app. There is no counter-offer button or flow in the workspace for negotiating a price on a job proposal.

What you can do instead. A freelancer includes their quoted amount and timeline in the proposal when they submit it. The client can shortlist, accept, or reject that proposal. Once a proposal is rejected, the freelancer cannot submit another proposal on the same job — the platform allows only one proposal per freelancer per job. If the client wants a different price or timeline, they can post a new job with an adjusted budget.

What cannot be done. You cannot send a counter-offer on a proposal, and there is no counter-offer UI in the app. A rejected freelancer cannot propose again on the same job. Any price negotiation happens through the proposal itself, not through a separate counter-offer step.`,
  },
{
    id: "dashboard-export",
    title: "Exporting from the Pipeline List",
    tags: [

    ],
    keywords: [
      "exporting",
      "from",
      "pipeline",
      "list",
      "view",
      "export",
      "button",
      "exports",
      "currently",
      "shown",
      "search",
      "filtered",
      "status",
      "sorted",
      "milestone",
      "table",
      "file",
      "open",
      "spreadsheet",
      "share",
      "with",
      "accountant",
      "what",
      "exported",
      "rows",
      "displayed",
      "role",
      "aware",
      "columns",
      "clients",
      "client",
      "freelancers",
      "freelancer",
      "scope",
      "only",
      "milestones",
      "signed",
      "member",
      "allowed",
      "cannot",
      "done",
      "there",
      "direct",
      "payments",
      "elsewhere",
      "payment",
      "data",
      "which",
      "lists",
      "their",
      "related",
      "details",
      "individual",
      "receipts",
      "releases",
      "payouts",
      "receipt",
      "each",
      "movement",
      "wallet",
      "activity",
      "feed",
      "instead",
      "dashboard",
    ],
    questions: [
      "How do I export my payments?",
      "Can I export the milestone table to CSV?",
      "export pipeline csv",
      "export my payments list",
      "download milestones csv",
      "export filtered milestone table",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Exporting from the Pipeline List

The Pipeline List view has a CSV export button. It exports the currently shown (search-filtered, status-filtered, sorted) milestone table to a CSV file you can open in a spreadsheet or share with an accountant.

What is exported. The milestone rows as displayed, with role-aware fee columns (clients see the client fee; freelancers see the freelancer fee).

Scope. You can only export milestones the signed-in member is allowed to see.

What cannot be done. There is no direct "export payments" button elsewhere. To export payment data, use the Pipeline List export, which lists milestones and their payment-related details. For individual receipts (top-ups, releases, payouts), use the Receipt button on each movement in the wallet activity feed instead.`,
  },
{
    id: "dashboard-kpis",
    title: "The Overview (Home) view",
    tags: [
      "dashboard",
      "overview",
      "kpi",
      "balance",
      "escrow",
      "contracts",
      "stats",
    ],
    keywords: [
      "ዳሽቦርድ",
      "ቁጥር",
      "agarsiisa",
      "ማእከል",
      "ሂሳብ",
      "አጠቃላይ እይታ",
      "dashboard numbers",
      "wallet balance meaning",
      "in escrow total",
      "dashboard",
      "overview",
    ],
    questions: [
      "What does the Overview tab show?",
      "Where is my wallet balance on the dashboard?",
      "What does Held in escrow mean?",
      "What are Active contracts?",
      "What are Your open jobs?",
      "What is Needs your attention?",
      "How do I open Insights?",
      "where is the dashboard home",
      "dashboard overview meaning",
      "what do the dashboard numbers mean",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `The Overview (Home) view

Overview is the summary page of your workspace. Pipeline is the detail. Overview shows your key numbers at the top, then a list of things that need your action, and then optional charts.

Who can use it. Every signed-in member: client, freelancer, or both (dual role). What you see depends on your role.

The KPI cards. Clicking a card opens the related screen:

- Wallet balance — money in your wallet you can spend or withdraw.
- Held in escrow — money funded into milestones that is not yet released.
- Active contracts (client home) — your non-cancelled contracts, with completed vs total milestones.
- Work in progress (freelancer home) — your non-terminal milestones, with an on-time percentage.
- Your open jobs (client home) — jobs you posted that are still open, with incoming proposal count.
- Open jobs (freelancer home) — open briefs in the feed, with how many are new this week.

Needs your attention. A feed, in priority order, of what is waiting on you: proposals to review, contracts to sign, milestones to fund or release, submitted deliveries to review, overdue milestones, and unread messages. Each row links straight to the record.

Open Insights. Charts for cashflow and payments by method. They appear when you have a funded milestone, a released milestone, or an approved top-up.

Featured freelancers. A carousel of verified freelancers (clients and dual-role accounts only). It shows real profiles, never demo data; if none exist it hides or shows an empty state.

If you are a brand-new client with no activity, you see a FirstRunChecklist instead: verify identity, post a job, review proposals, fund your first milestone.

The numbers refresh from the server. A message or milestone change updates them without a page reload. Click Refresh to reload everything.`,
  },
{
    id: "dashboard-pipeline",
    title: "The Pipeline view",
    tags: [
      "pipeline",
      "milestone",
      "payment",
      "list",
      "board",
      "calendar",
      "dashboard",
      "export",
      "reminders",
    ],
    keywords: [
      "pipeline option",
      "pipeline view",
      "list view",
      "board view",
      "calendar tab",
      "export payments",
      "milestones and payments list",
      "overdue",
      "sort",
      "filter milestones",
      "dashboard",
      "pipeline",
    ],
    questions: [
      "What does the Pipeline option do?",
      "what does the pipeline option do in the dashboard",
      "What is the List view?",
      "What is the Board?",
      "What is the Calendar tab?",
      "How do I export my payments?",
      "where is pipline",
      "pipeline view dashboard",
      "pipeline milestones payments",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `The Pipeline view

Pipeline is where you track your milestones and their payments. Overview is the summary; Pipeline is the detail. It has three views: List, Board, and Calendar. You switch between them with the Pipeline sub-tab switcher.

List. A table of milestones. You can search, filter by status or payment method, sort, choose which columns show, export to CSV, and open a row to inspect it.

Board. Milestones grouped by stage: Payment pending, Escrow held, In progress, Ready for review, Paid, and In dispute / Refunded. You can filter, including an Overdue only toggle.

Calendar. Milestones, job deadlines, and your personal reminders, in the Gregorian or Ethiopian calendar. You can add a reminder.

If you have no milestones yet, List and Board show an empty state with one primary action: Post a job (clients) or View your contracts (otherwise).

Funding a milestone opens a confirmation showing gross escrow, the client fee, and the total wallet debit before you confirm.`,
  },
{
    id: "search-and-filters",
    title: "Searching and filtering your workspace",
    tags: [
      "search",
      "filter",
      "find",
      "talent",
      "category",
      "sort",
    ],
    keywords: [
      "ፍለጋ",
      "ማጣሪያ",
      "barbaacha",
      "ክፍል",
      "ደረጃ ቅደም ተከተል",
      "search",
      "filter",
      "find a freelancer",
      "browse gigs",
      "dashboard",
    ],
    questions: [
      "How do I search my milestones?",
      "Can I filter jobs by category and budget?",
      "What filters are available on the Pipeline List?",
      "search workspace dashboard",
      "milestone search filter",
      "job feed filters",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Searching and filtering your workspace

Search and filters appear on the Pipeline List and in the job feed.

Pipeline List. Search the milestone table, filter by status or payment method, sort columns, and choose which columns show. You can also export the filtered list to CSV.

Job feed. Open briefs are listed newest first. You can filter by category, budget, and deadline, and search by keyword. Only open briefs appear; a closed or awarded brief leaves the feed. If you already proposed on a brief, you still see it, marked with your proposal status.

Search is scoped. You only find records the signed-in member is allowed to see.

What cannot be done. There is no cross-workspace global search here — use Quick Jump to go straight to a record by name, and use the job feed filters for open jobs.`,
  },
{
    id: "disputes-evidence-outcome",
    title: "Evidence, deadlines, and dispute outcomes",
    tags: [

    ],
    keywords: [
      "evidence",
      "deadlines",
      "dispute",
      "outcomes",
      "statement",
      "supporting",
      "material",
      "each",
      "side",
      "submits",
      "either",
      "party",
      "through",
      "disputes",
      "page",
      "while",
      "open",
      "everything",
      "submitted",
      "stays",
      "record",
      "negotiation",
      "deadline",
      "shown",
      "window",
      "ends",
      "date",
      "stage",
      "missing",
      "does",
      "itself",
      "forfeit",
      "staff",
      "mediator",
      "reviews",
      "case",
      "records",
      "resolution",
      "based",
      "recorded",
      "release",
      "freelancer",
      "keeps",
      "escrow",
      "refund",
      "client",
      "money",
      "goes",
      "back",
      "partial",
      "split",
      "divided",
      "between",
      "both",
      "parties",
      "what",
      "happens",
      "until",
      "decided",
      "then",
      "released",
      "refunded",
      "according",
      "outcome",
      "cannot",
      "done",
      "member",
      "unilaterally",
      "decide",
      "only",
      "mediation",
      "arbitration",
      "internal",
      "notes",
      "resolved",
      "opened",
    ],
    questions: [
      "What evidence do I need for a dispute?",
      "Can I add evidence at any stage?",
      "Where do I find the dispute deadline?",
      "What are the possible dispute outcomes?",
      "What is a partial split in a dispute?",
      "dispute evidence outcome",
      "dispute refund release split",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Evidence, deadlines, and dispute outcomes

Evidence is the statement and supporting material each side submits for a dispute. Either party can add evidence through the Disputes page while the dispute is open, and everything submitted stays on the dispute record.

Deadlines. The negotiation deadline is shown on the Disputes page as "Negotiation window ends [date]" for each stage 1 dispute. Missing a deadline does not by itself forfeit the dispute — a staff mediator reviews the case and records a resolution based on the evidence.

Outcomes. The recorded resolution is one of: release to the freelancer (freelancer keeps the escrow), refund to the client (money goes back to the client), or partial split (money divided between both parties).

What happens to the money. The money stays in escrow until the dispute is decided, then is released, refunded, or split according to the outcome.

What cannot be done. A member cannot unilaterally decide the outcome — only staff mediation/arbitration records a resolution. Staff internal notes are not shown to the parties, and a resolved dispute cannot be re-opened through the app.`,
  },
{
    id: "disputes",
    title: "Raising a dispute",
    tags: [
      "dispute",
      "conflict",
      "refund",
      "mediator",
      "evidence",
      "resolve",
      "milestone",
      "gig order",
      "negotiation",
      "mediation",
      "arbitration",
      "deadline",
    ],
    keywords: [
      "ግጭት",
      "ክርክር",
      "ማስረጃ",
      "adal",
      "ragaa",
      "refund",
      "ተቀማጭ",
      "ክፍያ መልስ",
      "non delivery",
      "late delivery",
      "deliver",
      "delivered",
      "milestone",
      "contract",
      "order",
      "disputes",
      "raise",
    ],
    questions: [
      "How do I raise a dispute?",
      "Who can raise a dispute?",
      "What can I dispute — a milestone or a gig order?",
      "Can either side raise a dispute?",
      "raise dispute milestone",
      "open a dispute",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Raising a dispute

Raising a dispute is how either party contests a funded milestone or a gig order. A dispute is opened against a specific piece of work, not through general support.

Who can raise. Either the client or the freelancer — either party to the contract or order can raise a dispute.

What can be disputed. A funded milestone (on a contract) or a gig order. Categories include non-delivery, late delivery, quality issue, scope creep, non-payment, and communication breakdown.

What happens. Opening a dispute starts stage 1 (negotiation) between the two parties and pauses the automatic-release clock on the milestone or order, so the money stays in escrow while the dispute is open.

What cannot be done. You cannot dispute a milestone or order that has already been released, refunded, or otherwise settled, and you cannot raise a dispute through the support desk instead of the dispute flow.`,
  },
{
    id: "dispute-stages",
    title: "How a dispute moves through stages",
    tags: [
      "dispute",
      "stage",
      "timeline",
      "mediation",
      "escalate",
      "resolution",
    ],
    keywords: [
      "ደረጃ",
      "ጊዜ",
      "adeemsa",
      "መስተናኈ",
      "ክርክር ሂደት",
      "መፍትሔ",
      "dispute timeline",
      "how long does a dispute take",
      "escalate",
      "disputes",
      "stages",
    ],
    questions: [
      "What are the dispute stages?",
      "What happens after negotiation?",
      "When does a dispute go to mediation or arbitration?",
      "Where do I find the dispute deadline?",
      "dispute stage negotiation evidence mediation arbitration",
      "dispute timeline",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `How a dispute moves through stages

Dispute stages are the fixed path a dispute follows from opening to resolution: negotiation, evidence, mediation, arbitration, and resolved.

Stage 1 — Negotiation. The dispute opens as negotiation between the two parties. If the parties settle, the dispute ends here. The negotiation deadline is shown on the Disputes page as "Negotiation window ends [date]" for each stage 1 dispute.

Stage 2 — Evidence. If negotiation does not settle it, the dispute moves to evidence, where both sides submit statements and supporting evidence. You can add evidence while the dispute is in this stage.

Stage 3 — Mediation. A staff mediator reviews the evidence and decides, or moves the dispute toward arbitration.

Stage 4 — Arbitration. If mediation does not settle it, the dispute can be escalated to arbitration, which the signed agreement places in Addis Ababa. Escalating does not file the case by itself: Yekis compliance files with the arbitration body (AACCSA) by hand, and staff later record the external award on the dispute.

Resolved. The dispute ends with a recorded resolution outcome, and the money is released, refunded, or split accordingly.

What cannot be done. A member cannot skip stages or force arbitration directly — the dispute must progress through mediation first, and staff internal notes are not shown to the parties.`,
  },
{
    id: "dual-role",
    title: "Client and freelancer in one account",
    tags: [
      "dual",
      "role",
      "client",
      "freelancer",
      "switch",
      "both",
    ],
    keywords: [
      "ደንበኛ",
      "ሰራተኛ",
      "hojjedhaa",
      "ጎንደኝነት",
      "ሁለቱም",
      "ፍሪላንስ",
      "both roles",
      "switch role",
      "buy and sell",
      "hire and work",
      "dual",
      "role",
    ],
    questions: [
      "Can I be both a client and a freelancer?",
      "Do I need two accounts to hire and work?",
      "Can I switch my account type?",
      "dual role both client freelancer",
      "switch role client freelancer",
      "one account hire and work",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Client and freelancer in one account

Dual role means one account can both hire (post jobs, order gigs) and work (send proposals, sell gigs). Your role is client, freelancer, or both, and you can switch it. You do not need two logins to buy a gig and sell one.

Money, verification, and reviews belong to the account, not the role. Your wallet, KYC tier, and ratings are shared across both sides.

What switching does not do. Changing your role does not move anything: contracts, proposals, jobs, and escrow keep the role you had when they were created. History is not rewritten to match a new label. And switching roles does not create a fresh, stronger credential window — the re-minted token carries the same sign-in time and method as before.

What cannot be done. You cannot merge two accounts into one, and you cannot transfer a contract or its money from one account to another by switching roles.`,
  },
{
    id: "escrow-admin-hold",
    title: "Administrative hold on escrow",
    tags: [
      "hold",
      "admin",
      "escrow",
      "freeze",
      "blocked",
      "review",
    ],
    keywords: [
      "መያዝ",
      "መቆጣጠር",
      "qabuu",
      "መከልከል",
      "ብር ተይዟል",
      "እስክሮ ተቆልፏል",
      "money on hold",
      "escrow frozen",
      "why is my money held",
      "blocked release",
      "escrow",
      "hold",
    ],
    questions: [
      "Why is my escrow on hold?",
      "Who can place an escrow hold?",
      "Does a hold take the money?",
      "Can I release a milestone while it is on hold?",
      "escrow hold frozen",
      "administrative hold escrow",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Administrative hold on escrow

An escrow hold is a staff action that freezes a milestone's release while a risk or compliance question is open. It is not something a member can place or lift.

What it does. A hold stops the release of the milestone but does not take the money — it stays in escrow until the hold is lifted or a dispute decides the outcome. Both placing and lifting a hold are recorded in the audit trail.

Who can place it. Staff with the appropriate compliance permission only. A member cannot request or remove a hold directly.

Effect on release. While a hold is active, the milestone cannot be released to the freelancer, even if the client would otherwise accept it. The hold must be lifted first.

What cannot be done. A member cannot place, lift, or appeal an escrow hold through the app. A hold is a staff-level compliance action, not a payment cancellation.`,
  },
{
    id: "fees",
    title: "Platform and payment fees",
    tags: [
      "fee",
      "commission",
      "percent",
      "percentage",
      "take",
      "rate",
      "7",
      "7.5",
      "0.5",
      "provider",
    ],
    keywords: [
      "tax",
      "vat",
      "charge",
      "cost",
      "deduct",
      "ጊዜ",
      "ታክስ",
      "ክፍያ",
      "kireessa",
      "በመቶ",
      "ገንዘብ በመቶ",
      "መጠበቂያ",
      "ዋጋ",
      "ክፍያ መጠበቂያ",
      "provider fee",
      "all-in",
      "payment provider fee",
      "fee change",
      "fees",
    ],
    questions: [
      "What are the fees?",
      "How much does Yekis take?",
      "Is there a fee for clients?",
      "fee percentage 7% 0.5%",
      "7.5 percent all in fee",
      "client deposit surcharge",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Platform and payment fees

Fees are deducted from the freelancer's released milestone amount. The Terms of Service state a 7% platform commission plus a 0.5% payment-provider fee — a single 7.5% all-in fee, and the freelancer therefore receives 92.5% of the released milestone amount. Clients pay no deposit surcharge.

The code charges the same defaults: a 7% platform fee from the freelancer (PLATFORMFEERATEFREELANCER = 0.07), a 0.5% payment-provider fee (PAYMENTPROVIDERFEERATE = 0.005), and a 0% client fee (PLATFORMFEERATE_CLIENT = 0). No production override for these fee rates appears in .env.example or .env.production.example; a deployed host would only change them by setting its own env values.

Which fee applies. The fee shown before a transaction is the one that applies to it. Fee changes do not apply to milestones that have already been funded.

Payment providers. Payment providers may charge their own fee, which is shown where it applies.

Tax. Legal deductions such as tax may also apply, and you remain responsible for your own taxes. See the withholding-tax article for the Ethiopian withholding rules.

What cannot be done. The assistant cannot promise a fee amount or waive a fee — the rate shown in the app at the time of the release is the authoritative one.`,
  },
{
    id: "gigs-browse",
    title: "Browsing gigs and packages",
    tags: [

    ],
    keywords: [
      "browsing",
      "gigs",
      "packages",
      "client",
      "finds",
      "ready",
      "made",
      "service",
      "freelancer",
      "listed",
      "sold",
      "three",
      "each",
      "with",
      "price",
      "delivery",
      "time",
      "number",
      "included",
      "revisions",
      "what",
      "appears",
      "only",
      "active",
      "show",
      "public",
      "marketplace",
      "draft",
      "rejected",
      "paused",
      "archived",
      "appear",
      "buyers",
      "drafts",
      "visible",
      "that",
      "package",
      "states",
      "tier",
      "days",
      "buyer",
      "chooses",
      "before",
      "ordering",
      "shown",
      "order",
      "charged",
      "search",
      "filters",
      "found",
      "through",
      "narrowed",
      "category",
      "rating",
      "published",
      "verified",
      "profiles",
      "cannot",
      "done",
      "negotiate",
      "outside",
      "options",
      "browse",
    ],
    questions: [
      "What is a gig?",
      "Where do I find gigs to buy?",
      "Can I see draft gigs?",
      "How are gigs priced?",
      "browse gigs marketplace",
      "gig package tiers",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Browsing gigs and packages

Browsing gigs is how a client finds ready-made service packages a freelancer has listed. A gig is sold as one to three packages, each with a price in ETB, a delivery time, and a number of included revisions.

What appears. Only ACTIVE gigs show in the public marketplace. Draft, rejected, paused, or archived gigs do not appear to buyers. A freelancer's own drafts are visible only to that freelancer.

Packages. Each package states its tier, price, delivery days, and revisions included. The buyer chooses a package before ordering, and the price shown on the order is the price charged.

Search and filters. Gigs can be found through the marketplace search and narrowed by category and rating. Only published gigs and verified-visible freelancer profiles appear in public search.

What cannot be done. A client cannot order a package on a gig that is not ACTIVE, and a buyer cannot negotiate a gig's package price outside the listed options.`,
  },
{
    id: "gig-orders",
    title: "Ordering a gig",
    tags: [
      "gig",
      "order",
      "package",
      "delivery",
      "revision",
      "accept",
      "buy",
    ],
    keywords: [
      "buy",
      "purchase",
      "gig",
      "package",
      "delivery",
      "revision",
      "ግል",
      "አገልግሎት",
      "ጥቅም",
      "አስተካክል",
      "gigaa",
      "gigs",
      "order",
    ],
    questions: [
      "How do I order a gig?",
      "Who can order a gig?",
      "When is a gig order paid?",
      "Can I order a gig without being verified?",
      "order gig package",
      "gig order escrow",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Ordering a gig

Ordering a gig is how a client buys a freelancer's listed package. Choosing a package creates an order that is funded from the buyer's wallet into escrow before the work starts.

Who can order. A client account (CLIENT or BOTH) that is identity-verified. Verification is required before money-related actions such as ordering a gig.

What happens. The order is created in PENDINGPAYMENT, then funded so the escrow state moves to ESCROWHELD. The seller delivers against the order, and the buyer can request a revision (up to the number included in the package) before accepting.

Acceptance. Accepting the delivery releases the escrow to the seller less the platform fee. If the buyer does not respond, the order may release automatically after the same review window a contract milestone uses.

What cannot be done. You cannot order on a gig that is not ACTIVE, and you cannot order without identity verification.`,
  },
{
    id: "gig-publishing",
    title: "Publishing and selling a gig",
    tags: [
      "gig",
      "publish",
      "draft",
      "package",
      "moderation",
      "service",
      "listing",
    ],
    keywords: [
      "ግል",
      "አገልግሎት",
      "ጥቅም",
      "ሪፖርት",
      "ግል ዘምክ",
      "gigaa",
      "ዘምክ",
      "አስተካክል",
      "gigs",
      "sell",
    ],
    questions: [
      "How do I create a gig?",
      "Who can publish a gig?",
      "Is a new gig live right away?",
      "Who approves a gig for publication?",
      "publish gig freelancer",
      "gig moderation draft",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Publishing and selling a gig

Publishing a gig is how a freelancer lists a ready-made service package for clients to order. A freelancer creates the gig with one to three packages, each with a price in ETB, delivery days, and included revisions.

Who can sell. Only freelancer accounts (FREELANCER or BOTH) who are identity-verified.

Draft first. A new gig starts as DRAFT and is not live. Only a staff member with gig-moderation permission can publish it (set it to ACTIVE). A submitted gig is not yet public until staff approve it.

Editing a published gig. Editing an ACTIVE gig creates a moderation event for the changed content. A gig that is edited after an order does not change that order.

Statuses. A gig can be ACTIVE (public), DRAFT (not live), REJECTED (not approved; the freelancer can edit and publish again), PAUSED, or ARCHIVED.

What cannot be done. A freelancer cannot self-publish — a gig stays in DRAFT until staff approve it. Only ACTIVE gigs can be ordered by clients.`,
  },
{
    id: "guest-chat",
    title: "Guest chat",
    tags: [

    ],
    keywords: [
      "guest",
      "chat",
      "lets",
      "signed",
      "visitor",
      "contact",
      "yekis",
      "support",
      "without",
      "creating",
      "account",
      "people",
      "need",
      "help",
      "before",
      "they",
      "sign",
      "lookup",
      "email",
      "address",
      "types",
      "information",
      "platform",
      "never",
      "looks",
      "creates",
      "user",
      "from",
      "that",
      "stored",
      "conversation",
      "read",
      "staff",
      "only",
      "scoped",
      "token",
      "thread",
      "carries",
      "rather",
      "than",
      "session",
      "continue",
      "signing",
      "what",
      "cannot",
      "done",
      "access",
      "member",
      "screens",
      "wallet",
      "contracts",
      "milestones",
      "take",
      "money",
      "related",
      "actions",
      "anything",
      "with",
      "your",
      "must",
      "first",
    ],
    questions: [
      "Can I contact support without an account?",
      "What is guest chat?",
      "Does a guest chat create an account?",
      "signed out visitor support",
      "contact support without signing in",
      "guest support email",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Guest chat

Guest chat lets a signed-out visitor contact Yekis support without creating an account. It is for people who need help before they sign up or sign in.

No account lookup. The email address a visitor types is contact information, not an account key. The platform never looks up or creates a user account from that address — it is stored on the conversation and read by staff only.

Scoped token. A guest thread carries a scoped token rather than a session, so the visitor can continue the conversation without signing in.

What cannot be done. A guest cannot access member-only screens (wallet, contracts, milestones) and cannot take money-related actions. If you need to do anything with your account or your money, you must sign in first.`,
  },
{
    id: "kyc-tiers",
    title: "Identity verification",
    tags: [
      "kyc",
      "fayda",
      "national",
      "id",
      "verify",
      "tier",
      "verification",
    ],
    keywords: [
      "tier-1",
      "tier-2",
      "tier-3",
      "fayda",
      "ፋይዳ",
      "ራጋ",
      "መታለጫ",
      "ማረጋግጥ",
      "wajjireen",
      "miree",
      "እርምጃ",
      "ደረሰኝ",
      "national",
      "id number",
      "phone",
      "email",
      "document",
      "identity",
      "verification",
    ],
    questions: [
      "How do I verify my identity?",
      "What is Fayda verification?",
      "What documents do I need to verify?",
      "Why is my verification under review?",
      "Why was my verification rejected?",
      "Can I resubmit after rejection?",
      "What is periodic re-verification?",
      "kyc verify identity",
      "verification rejected resubmit",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Identity verification

Identity verification proves who you are so you can take money-related actions on Yekis: posting jobs, sending proposals, ordering gigs, funding escrow, and withdrawing. You can browse and edit your profile before verifying, but verification is the hard gate for anything involving money.

How to verify. You verify through Fayda, Ethiopia's national ID system (eSignet), or by uploading an identity document. Accepted document files are PDF, JPG, PNG, and WEBP. The document must be readable, unexpired, and match the name on your account.

What happens after you submit. Your record moves to Under review. A staff compliance officer reviews it. Until it is reviewed, you cannot take money-related actions. You will be notified once it has been reviewed.

If verification is rejected. A rejection carries the reason the reviewer recorded — for example, an unreadable document, an expired identity, or a name that does not match your account. You can correct the problem and submit again; a resubmission goes back into the same review queue. A rejected verification does not delete your account, and nothing is charged for a review.

If Fayda is unavailable or returns no match. Your record goes to manual review rather than being auto-approved or silently left pending. A human decides.

Periodic re-verification. A verified account can be selected for periodic review, which asks for your identity document again. The review is flagged on your account while it is open, but your account keeps working while it is pending unless the review finds a problem. Reviews are triggered by risk rules, not by anything you did wrong.

What cannot be done. You cannot verify someone else's identity on your account. A duplicate Fayda biometric ID already linked to another account is flagged for manual review rather than silently locking you out. You cannot bypass verification — it is required before money actions.`,
  },
{
    id: "jobs-detail",
    title: "Job detail view",
    tags: [

    ],
    keywords: [
      "detail",
      "view",
      "shows",
      "full",
      "brief",
      "open",
      "title",
      "description",
      "category",
      "budget",
      "range",
      "deadline",
      "suggested",
      "milestones",
      "freelancer",
      "opens",
      "decide",
      "whether",
      "submit",
      "proposal",
      "signed",
      "member",
      "details",
      "proposals",
      "visible",
      "only",
      "posting",
      "client",
      "sorted",
      "profile",
      "completeness",
      "submitted",
      "each",
      "their",
      "actions",
      "from",
      "shortlist",
      "accept",
      "reject",
      "withdraw",
      "while",
      "still",
      "what",
      "changes",
      "after",
      "accepting",
      "when",
      "accepts",
      "every",
      "other",
      "rejected",
      "moves",
      "in_progress",
      "contract",
      "created",
      "both",
      "parties",
      "sign",
      "cannot",
      "done",
      "freelancers",
      "they",
      "post",
      "closed",
      "cancelled",
      "leaves",
      "feed",
      "longer",
      "reachable",
      "through",
      "browsing",
      "jobs",
    ],
    questions: [
      "How do I open a job's details?",
      "What does the job detail page show?",
      "Can I see who else has proposed on a job?",
      "job detail page",
      "view a job posting",
      "can I see a closed job",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Job detail view

Job detail shows the full brief for one open job: its title, description, category, budget range, deadline, and suggested milestones. A freelancer opens it to decide whether to submit a proposal.

Who can see it. Any signed-in member can view an open job's details. Proposals on the job are visible only to the posting client (who can see all proposals, sorted by profile completeness) and to the freelancer who submitted each one (who can see their own).

Proposal actions. From the job detail, the freelancer can submit a proposal; the posting client can shortlist, accept, or reject proposals, or withdraw the job while it is still open.

What changes after accepting. When the client accepts a proposal, every other proposal on the job is rejected, the job moves to IN_PROGRESS, and a contract is created for both parties to sign.

What cannot be done. A member cannot see proposals submitted by other freelancers on a job they did not post, and a closed or cancelled job leaves the feed so its detail is no longer reachable through browsing.`,
  },
{
    id: "job-feed-and-filters",
    title: "Finding open jobs in the feed",
    tags: [
      "feed",
      "search",
      "filter",
      "browse",
      "find",
      "jobs",
      "category",
    ],
    keywords: [
      "ስራ ፍለጋ",
      "ፍለጋ",
      "barbaacha",
      "ድሕሪት",
      "ስራዎችን",
      "ስራ ማግኘት",
      "find jobs",
      "job search",
      "filter jobs",
      "browse jobs",
      "work",
      "job",
      "open",
      "jobs",
      "feed",
    ],
    questions: [
      "Where do I find open jobs?",
      "How do I get work?",
      "Can I filter jobs by category, budget or deadline?",
      "Why do I only see jobs that match my skills?",
      "Can I still see a job I already proposed on?",
      "job feed open jobs",
      "filter jobs category budget",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Finding open jobs in the feed

The job feed lists open briefs that freelancers can browse and bid on. Newest briefs appear first.

Who can see it. Freelancer accounts (FREELANCER or BOTH). Clients see their own posted jobs separately under "Your open jobs".

Filters. The feed can be narrowed by category, budget, and deadline, and searched by keyword. Only OPEN briefs appear; a closed, awarded, or cancelled brief leaves the feed.

Skill matching. Briefs whose category matches the freelancer's skills are ranked first. A freelancer with high profile completeness (80% or more) also sees the remaining open briefs below the matches. A freelancer with no skills added yet gets the plain recent list and is prompted to add skills.

Already proposed. If a freelancer has already proposed on a brief, they still see it, marked with the status of their proposal.

What cannot be done. You cannot apply to a job that is no longer open, and you cannot see another member's private job postings.`,
  },
{
    id: "job-posting",
    title: "Posting a job",
    tags: [
      "job",
      "post",
      "brief",
      "budget",
      "deadline",
      "category",
      "hire",
    ],
    keywords: [
      "ስራ መለጠፍ",
      "ሥራ",
      "hojii",
      "በጀት",
      "ቀነ ገደብ",
      "ቅጥር",
      "post a job",
      "publish a job",
      "new brief",
      "hire someone",
      "jobs",
      "posting",
    ],
    questions: [
      "How do I post a job?",
      "Who can post a job?",
      "Do I need to be verified to post a job?",
      "What goes in a job brief?",
      "Can I edit a job after posting it?",
      "post a job brief",
      "job posting locked",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Posting a job

Posting a job creates an open brief that freelancers can see and bid on. It is the main way a client hires on Yekis.

Who can post. Only client accounts (role CLIENT or BOTH) can post jobs. A freelancer-only account cannot post. The member must be identity-verified before money-related actions such as posting a job.

What a brief contains. A title, a description, a category, a budget range in ETB, a deadline, and an optional suggested milestone plan. The suggested milestone plan must add up to an amount inside the advertised budget range, and no milestone due date may fall after the brief deadline.

Where it appears. A published brief is public the instant it is created and shows in the open-jobs feed. The client who posted it can edit it while it is still open, and can cancel it while no proposal has been accepted.

What changes after posting. Once a proposal is accepted, the job moves to IN_PROGRESS and its scope is part of a signed contract — it can no longer be edited from the job form. Changes after that belong in a formal change order, not an edit to the brief.

What cannot be done. A freelancer-only account cannot post. A job that already has an accepted proposal cannot be cancelled or edited. Editing is only possible while the job is OPEN.`,
  },
{
    id: "linked-accounts",
    title: "Linked accounts (email and Telegram)",
    tags: [

    ],
    keywords: [
      "linked",
      "accounts",
      "email",
      "telegram",
      "extra",
      "ways",
      "prove",
      "your",
      "account",
      "sign",
      "managed",
      "from",
      "settings",
      "address",
      "already",
      "with",
      "time",
      "digit",
      "code",
      "sent",
      "this",
      "separate",
      "comes",
      "signed",
      "never",
      "request",
      "type",
      "cannot",
      "someone",
      "else",
      "inbox",
      "once",
      "verified",
      "receives",
      "receipts",
      "reset",
      "links",
      "security",
      "notices",
      "connect",
      "which",
      "opens",
      "link",
      "connected",
      "deliver",
      "notifications",
      "open",
      "notification",
      "convenience",
      "channel",
      "replaces",
      "password",
      "withdrawal",
      "confirmation",
      "merging",
      "linking",
      "adds",
      "merges",
      "into",
      "combined",
      "activity",
      "claimed",
      "through",
    ],
    questions: [
      "How do I connect my email to my account?",
      "How do I link Telegram to Yekis?",
      "Can I link two accounts together?",
      "linked accounts telegram email",
      "connect telegram settings",
      "verify email address account",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Linked accounts (email and Telegram)

Linked accounts are extra ways to prove you own your account and to sign in, managed from Settings.

Email. You can prove the email address already on your account with a one-time six-digit code sent to it. This is separate from sign-up: the address comes from your signed-in account, never from a request you type in, so you cannot request a code for someone else's inbox. Once verified, the address receives receipts, reset links, and security notices.

Telegram. You connect Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can deliver notifications and open the web app. Telegram is a notification and convenience channel — it never replaces a password or a withdrawal confirmation.

No merging. Linking adds a way in; it never merges two accounts into one. Two accounts are never combined, and an account with activity cannot be claimed through a link.`,
  },
{
    id: "messaging",
    title: "Messaging, attachments, and anti-circumvention",
    tags: [
      "message",
      "chat",
      "attachment",
      "file",
      "screenshot",
      "contact",
      "phone",
    ],
    keywords: [
      "መልእክት",
      "ተያያዝ",
      "ስልት",
      "ስልክ",
      "ጥያቄ",
      "ድምጽ",
      "sanad",
      "lakkaawwata",
      "messaging",
    ],
    questions: [
      "Can I send files in chat?",
      "Are chat attachments private?",
      "Can I share my phone number in chat?",
      "What happens if I try to move a deal off-platform?",
      "send attachment chat",
      "phone number blocked chat",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Messaging, attachments, and anti-circumvention

Messaging lets you talk to the other party on a contract or job, and to staff on support tickets. Direct threads are private to the two participants, plus staff handling a support ticket.

Attachments. You can attach files to messages. Attachments are authorization-checked on every read and are not publicly cacheable — only the people in the conversation can open them.

Anti-circumvention. The platform blocks attempts to move a deal off-platform. Phone numbers, Telegram handles, and external payment prompts are filtered out of chat. A deal outside Yekis has no escrow protection, so keeping the conversation on the platform keeps the evidence in one place if a dispute follows.

Circumvention alerts. Attempts to share contact details or move deals off-platform are tracked. Repeated circumvention can lead to account action.

What cannot be done. You cannot send a phone number, Telegram handle, or external payment link in chat — it will be blocked. You cannot start a direct thread with someone who is not a party to a contract or job (except through Support).`,
  },
{
    id: "milestones-funding",
    title: "Funding a milestone",
    tags: [

    ],
    keywords: [
      "funding",
      "milestone",
      "moves",
      "amount",
      "from",
      "client",
      "wallet",
      "into",
      "escrow",
      "where",
      "held",
      "protected",
      "until",
      "work",
      "delivered",
      "accepted",
      "paid",
      "freelancer",
      "just",
      "because",
      "funded",
      "fund",
      "only",
      "party",
      "contract",
      "must",
      "fully",
      "executed",
      "both",
      "parties",
      "have",
      "before",
      "what",
      "happens",
      "debited",
      "including",
      "platform",
      "provider",
      "shown",
      "transaction",
      "escrow_held",
      "money",
      "stays",
      "credited",
      "after",
      "delivery",
      "acceptance",
      "auto",
      "release",
      "window",
      "confirmation",
      "shows",
      "gross",
      "total",
      "debit",
      "confirms",
      "lacks",
      "sufficient",
      "balance",
      "rejected",
      "created",
      "cannot",
      "done",
      "that",
      "already",
      "pending",
      "state",
      "progress",
      "submitted",
      "released",
      "disputed",
      "refunded",
      "again",
      "blocked",
      "while",
      "administrative",
      "hold",
      "milestones",
    ],
    questions: [
      "How do I fund a milestone?",
      "Who can fund a milestone?",
      "When does money go into escrow?",
      "Can I fund a milestone before the contract is signed?",
      "fund milestone escrow",
      "milestone funding wallet",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Funding a milestone

Funding a milestone moves the milestone's amount from the client's wallet into escrow, where it is held and protected until the work is delivered and accepted. It is not paid to the freelancer just because it was funded.

Who can fund. Only the client party of the contract. The contract must be fully executed — both parties must have accepted it — before any milestone can be funded.

What happens. The client's wallet is debited (including any platform fee and provider fee shown before the transaction), and the milestone moves to ESCROW_HELD. The money stays in escrow; the freelancer is credited only after delivery and acceptance (or the auto-release window).

Before funding. A confirmation shows the gross escrow amount, the client fee, and the total wallet debit before the client confirms. If the wallet lacks sufficient balance, the funding is rejected and no escrow is created.

What cannot be done. A freelancer cannot fund a milestone. A milestone that is already in a non-pending state (held, in progress, submitted, released, disputed, refunded) cannot be funded again, and funding is blocked while the milestone is on an administrative escrow hold.`,
  },
{
    id: "milestones-revision",
    title: "Requesting a revision on a milestone",
    tags: [

    ],
    keywords: [
      "requesting",
      "revision",
      "milestone",
      "client",
      "asks",
      "freelancer",
      "rework",
      "submitted",
      "delivery",
      "instead",
      "accepting",
      "releasing",
      "stays",
      "escrow",
      "released",
      "request",
      "only",
      "party",
      "contract",
      "that",
      "submittedforreview",
      "what",
      "happens",
      "rather",
      "than",
      "sends",
      "with",
      "changes",
      "needed",
      "resubmits",
      "deliverable",
      "returns",
      "review",
      "then",
      "accept",
      "another",
      "raise",
      "dispute",
      "keeps",
      "money",
      "paid",
      "while",
      "open",
      "replaced",
      "resubmitted",
      "version",
      "cannot",
      "done",
      "both",
      "release",
      "funds",
      "same",
      "submission",
      "they",
      "must",
      "choose",
      "revisions",
      "milestones",
    ],
    questions: [
      "How do I request a revision?",
      "Who can ask for a revision?",
      "What happens to the milestone when a revision is requested?",
      "Can the client release funds and ask for changes at the same time?",
      "request revision milestone",
      "revision request delivery",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Requesting a revision on a milestone

Requesting a revision is how the client asks the freelancer to rework a submitted delivery instead of accepting and releasing it. The milestone stays in escrow and is not released.

Who can request. Only the client party of the contract, on a milestone that is SUBMITTEDFORREVIEW.

What happens. Rather than accepting, the client sends a revision request with the changes needed. The freelancer resubmits the deliverable, and the milestone returns to review. The client can then accept it, request another revision, or raise a dispute.

What changes. A revision keeps the money in escrow — it is not paid out while a revision is open. The deliverable is replaced with the resubmitted version.

What cannot be done. The freelancer cannot request a revision — only the client. A client cannot both release funds and request changes on the same submission; they must choose to accept (release) or ask for revisions.`,
  },
{
    id: "notifications",
    title: "Notifications",
    tags: [
      "notification",
      "email",
      "push",
      "alert",
      "reminder",
      "telegram",
      "inbox",
    ],
    keywords: [
      "notify",
      "notification",
      "email",
      "sms",
      "push",
      "reminder",
      "inbox",
      "ማሳወቂያ",
      "ኢሜይል",
      "ማስጠንቀቂያ",
      "beekisa",
      "iimeel",
      "ማሳወቂያ",
      "notifications",
    ],
    questions: [
      "How do I get notified?",
      "Can I turn off email notifications?",
      "What are push notifications?",
      "Can I get notifications on Telegram?",
      "turn off notifications",
      "notification preferences",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Notifications

Notifications tell you about activity on Yekis. They arrive in four channels: the in-app bell, email, browser push, and Telegram (if you have connected it).

In-app bell. The bell always carries everything. Every event is recorded in-app, even if you turn off other channels.

Email. You can switch email notifications off on their own in Settings. Account email — sign-in codes, password changes, receipts, and security notices — cannot be unsubscribed from while your account exists.

Browser push. Push delivers a notification to your device even when the Yekis tab is closed. It is opt-in per browser and needs HTTPS. Where push is not available, the setting says so instead of pretending it works.

Telegram. Connecting Telegram adds a fourth channel for the same events. It is a notification and convenience channel — it never replaces a password or withdrawal confirmation.

Broadcast announcements. Announcement emails carry their own one-click unsubscribe link. Stopping announcement emails does not affect account email such as sign-in codes, receipts, or security notices.

What cannot be done. You cannot turn off the in-app bell — it always records everything. You cannot unsubscribe from account-critical emails while your account exists.`,
  },
{
    id: "password-reset",
    title: "Resetting a forgotten password",
    tags: [
      "password",
      "reset",
      "forgot",
      "locked",
      "otp",
      "email",
    ],
    keywords: [
      "የይለፍ ቃል",
      "መርሳት",
      "faayidaa",
      "ይለፍ",
      "ቃል ረሳሁ",
      "አልገባም",
      "forgot password",
      "cannot sign in",
      "reset link",
      "locked out",
      "password",
      "reset",
    ],
    questions: [
      "I forgot my password. How do I reset it?",
      "How does the password reset link work?",
      "Does resetting my password log out other devices?",
      "Can support reset my password for me?",
      "forgot password reset",
      "reset link expired",
      "support reset password",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Resetting a forgotten password

Password reset starts from the sign-in screen. The platform sends a one-time code to the verified address on your account, and you use that code to set a new password. The reset link/code expires after a set time.

Sessions are revoked. Resetting your password revokes every existing session, so any device that was signed in has to sign in again.

Support never handles passwords. Support staff never ask for your password and never reset one by hand. Never share your password or a verification code with anyone, including someone claiming to be support.

What cannot be done. You cannot reset a password without access to the verified email address on the account. If you signed up with a federated provider (Telegram, Google, Apple) and have no password yet, you set a first password from Settings instead of using reset.`,
  },
{
    id: "pipeline-board",
    title: "Pipeline Board view",
    tags: [

    ],
    keywords: [
      "pipeline",
      "board",
      "view",
      "groups",
      "your",
      "milestones",
      "stage",
      "like",
      "kanban",
      "columns",
      "payment",
      "pending",
      "awaiting",
      "escrow",
      "held",
      "funded",
      "protected",
      "progress",
      "work",
      "underway",
      "ready",
      "review",
      "delivery",
      "submitted",
      "paid",
      "released",
      "freelancer",
      "dispute",
      "refunded",
      "paused",
      "returned",
      "shown",
      "separately",
      "whenever",
      "disputed",
      "exist",
      "items",
      "never",
      "under",
      "controls",
      "search",
      "counterparty",
      "contract",
      "dropdowns",
      "urgency",
      "filter",
      "overdue",
      "only",
      "toggle",
      "column",
      "collapse",
      "rails",
      "mobile",
      "tabs",
      "small",
      "screens",
      "horizontal",
      "scroll",
      "opening",
      "milestone",
      "shows",
      "native",
      "inspector",
      "dialog",
      "empty",
      "state",
      "have",
      "single",
      "card",
      "with",
      "primary",
      "action",
      "post",
      "clients",
      "contracts",
      "otherwise",
      "hides",
      "filters",
      "hints",
      "what",
      "cannot",
      "done",
      "move",
      "between",
      "dragging",
      "changes",
      "when",
      "platform",
      "acts",
      "fund",
      "submit",
      "release",
    ],
    questions: [
      "What is the Board in Pipeline?",
      "What are the Board columns?",
      "Can I show overdue milestones only?",
      "board view kanban pipeline",
      "pipeline board stages",
      "milestone board columns",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Pipeline Board view

Board groups your milestones by stage, like a kanban board. The columns are:

1. Payment pending — awaiting payment
2. Escrow held — funded and protected
3. In progress — work underway
4. Ready for review — delivery submitted
5. Paid — released to the freelancer
6. In dispute / Refunded — paused or returned — shown separately whenever disputed or refunded milestones exist, so disputed items never sit under awaiting payment.

Controls. Search, counterparty and contract dropdowns, an urgency filter, an Overdue only toggle, column-collapse rails, mobile stage tabs (small screens), and horizontal scroll controls. Opening a milestone shows a native inspector dialog.

Empty state. If you have no milestones, Board shows a single empty-state card with one primary action (Post a job for clients, View your contracts otherwise) and hides the columns, filters, and scroll hints.

What cannot be done. You cannot move a milestone between columns by dragging it; the stage changes only when you or the platform acts on the milestone (fund, submit, release, dispute).`,
  },
{
    id: "pipeline-calendar",
    title: "Pipeline Calendar view",
    tags: [

    ],
    keywords: [
      "pipeline",
      "calendar",
      "view",
      "shows",
      "your",
      "milestones",
      "open",
      "deadlines",
      "personal",
      "reminders",
      "across",
      "calendars",
      "once",
      "gregorian",
      "ethiopian",
      "using",
      "fiscal",
      "year",
      "2019",
      "runs",
      "2026",
      "2027",
      "controls",
      "month",
      "navigation",
      "today",
      "button",
      "africa",
      "addis_ababa",
      "time",
      "mode",
      "switch",
      "grid",
      "reminder",
      "category",
      "legend",
      "event",
      "lines",
      "themed",
      "icons",
      "colors",
      "that",
      "meet",
      "contrast",
      "requirements",
      "both",
      "light",
      "dark",
      "themes",
      "what",
      "milestone",
      "dates",
      "created",
      "type",
      "filter",
      "buttons",
      "color",
      "quarter",
      "summary",
      "cards",
      "appear",
      "only",
      "when",
      "least",
      "exists",
      "empty",
      "state",
      "with",
      "events",
      "keeps",
      "plus",
      "hides",
      "filters",
      "shown",
      "other",
      "party",
      "does",
      "change",
      "contract",
      "deadline",
      "platform",
      "enforced",
      "separately",
    ],
    questions: [
      "What is the Calendar tab?",
      "Can I switch to the Ethiopian calendar?",
      "What events show on the Calendar?",
      "How do I add a reminder?",
      "calendar tab pipeline",
      "pipeline calendar ethiopian",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Pipeline Calendar view

Calendar shows your milestones, open job deadlines, and your personal reminders across two calendars at once: the Gregorian calendar and the Ethiopian calendar (using the Ethiopian fiscal year, e.g. EFY 2019 runs 2026-07-08 to 2027-07-07).

Controls. Month navigation, a Today button set to Africa/Addis_Ababa time, a Gregorian/Ethiopian mode switch, the month grid, and Add Reminder. Category legend and event lines use themed icons and colors that meet contrast requirements in both light and dark themes.

What shows. Milestone due dates, job deadlines, and reminders you created. Event-type filter buttons, the color legend, and Ethiopian fiscal-quarter summary cards appear only when at least one milestone, job, or reminder event exists.

Empty state. With no events, the calendar keeps month navigation, Today, the mode switch, and the grid, plus Add Reminder, but hides the filters and legend.

Reminders are personal. A reminder you add is not shown to the other party and does not change any contract or milestone deadline. Platform deadlines are enforced separately.`,
  },
{
    id: "pipeline-list",
    title: "Pipeline List view",
    tags: [

    ],
    keywords: [
      "pipeline",
      "list",
      "view",
      "table",
      "each",
      "milestone",
      "showing",
      "contract",
      "amount",
      "stage",
      "dates",
      "controls",
      "search",
      "input",
      "status",
      "filters",
      "payment",
      "method",
      "selector",
      "sortable",
      "columns",
      "column",
      "visibility",
      "menu",
      "choose",
      "which",
      "show",
      "export",
      "pagination",
      "mobile",
      "cards",
      "toggle",
      "role",
      "aware",
      "clients",
      "client",
      "freelancers",
      "freelancer",
      "inspector",
      "open",
      "inspect",
      "drawer",
      "links",
      "payments",
      "your",
      "contracts",
      "that",
      "empty",
      "state",
      "have",
      "milestones",
      "shows",
      "single",
      "card",
      "with",
      "primary",
      "action",
      "post",
      "otherwise",
      "hides",
      "clutter",
      "what",
      "cannot",
      "done",
      "edit",
      "from",
      "amounts",
      "when",
      "signed",
      "change",
      "after",
      "money",
      "moved",
      "against",
      "them",
    ],
    questions: [
      "What is the List view in Pipeline?",
      "Can I filter milestones by status?",
      "Can I export the milestone table?",
      "How do I open a milestone row?",
      "list view pipeline",
      "pipeline list table",
      "milestone status filter",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Pipeline List view

List is the table view of Pipeline. Each row is one milestone, showing its contract, amount, stage, and dates.

Controls. Search input, status filters, a payment method selector, sortable columns, a column-visibility menu (choose which columns show), CSV export, pagination, and a mobile Cards/Table toggle. Fee columns are role-aware: clients see the client fee, freelancers see the freelancer fee.

Row inspector. Open a row to inspect it. The drawer links to View payments and View your contracts for that milestone.

Empty state. If you have no milestones, List shows a single empty-state card with one primary action (Post a job for clients, View your contracts otherwise) and hides the search, filters, export, and table clutter.

What cannot be done. You cannot edit a milestone amount from the table; amounts are set when the contract is signed and cannot change after money has moved against them.`,
  },
{
    id: "privacy-erasure",
    title: "Erasing your data",
    tags: [

    ],
    keywords: [
      "erasing",
      "your",
      "data",
      "erasure",
      "closes",
      "account",
      "destroys",
      "personal",
      "content",
      "yekis",
      "request",
      "from",
      "settings",
      "what",
      "erased",
      "name",
      "display",
      "avatar",
      "email",
      "replaced",
      "with",
      "placeholder",
      "password",
      "oauth",
      "telegram",
      "notification",
      "preferences",
      "chat",
      "direct",
      "message",
      "attachments",
      "portfolio",
      "items",
      "skills",
      "jobs",
      "proposals",
      "gigs",
      "reviews",
      "wrote",
      "destroyed",
      "scrubbed",
      "kept",
      "ethiopian",
      "requires",
      "keep",
      "certain",
      "records",
      "years",
      "these",
      "retained",
      "ucid",
      "date",
      "birth",
      "fayda",
      "biometric",
      "phone",
      "number",
      "identity",
      "evidence",
      "documents",
      "wallet",
      "withdrawals",
      "payment",
      "transactions",
      "ledger",
      "journals",
      "audit",
      "transaction",
      "flags",
      "consent",
      "history",
      "contracts",
      "milestones",
      "disputes",
      "order",
      "profile",
      "reports",
      "written",
      "about",
      "other",
      "people",
      "closed",
      "suspends",
      "revokes",
      "sessions",
      "longer",
      "used",
      "user",
      "pseudonymized",
      "reference",
      "financial",
      "remain",
      "usable",
      "when",
      "blocked",
      "cannot",
      "erase",
      "while",
      "have",
      "balance",
      "pending",
      "payout",
      "active",
      "contract",
      "open",
      "dispute",
      "must",
      "resolve",
      "those",
      "first",
      "done",
      "another",
      "person",
      "undo",
      "once",
      "recovered",
      "privacy",
    ],
    questions: [
      "How do I delete my account?",
      "What happens when I erase my data?",
      "Can I erase my data if I have money in my wallet?",
      "What is kept after erasure?",
      "delete account erase data",
      "account closure blockers",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Erasing your data

Data erasure closes your account and destroys your personal content on Yekis. You can request it from your account settings.

What is erased. Your name, display name, bio, avatar, email (replaced with a placeholder), password, OAuth IDs, Telegram ID, notification preferences, chat and direct-message content, attachments, portfolio items, skills, jobs, proposals, gigs, and reviews you wrote are destroyed or scrubbed.

What is kept. Ethiopian law requires Yekis to keep certain records for ten years. These are retained: your UCID, date of birth, Fayda biometric ID, and phone number (as identity evidence); KYC records and documents; wallet, top-ups, withdrawals, and payment transactions; ledger journals; audit log; transaction flags; consent history; contracts, milestones, disputes, and evidence; gig order transactions; profile reports; and reviews written about you by other people.

Your account is closed. Erasure suspends your account and revokes all sessions so it can no longer be used. The user row is kept as a pseudonymized reference so financial and AML records remain usable.

When erasure is blocked. You cannot erase your account while you have a wallet balance, a pending payout or top-up, an active contract, an open dispute, or an active gig order. You must resolve those first.

What cannot be done. You cannot erase another person's data, and you cannot undo an erasure — once your account is closed and personal data destroyed, it cannot be recovered.`,
  },
{
    id: "privacy-export",
    title: "Exporting your data",
    tags: [

    ],
    keywords: [
      "exporting",
      "your",
      "data",
      "export",
      "gives",
      "complete",
      "archive",
      "personal",
      "yekis",
      "holds",
      "about",
      "request",
      "from",
      "account",
      "settings",
      "what",
      "grouped",
      "category",
      "profile",
      "verification",
      "financials",
      "marketplace",
      "activity",
      "communications",
      "engagement",
      "compliance",
      "includes",
      "details",
      "fields",
      "status",
      "wallet",
      "balance",
      "jobs",
      "proposals",
      "contracts",
      "reviews",
      "notifications",
      "chat",
      "messages",
      "consent",
      "records",
      "included",
      "audit",
      "entries",
      "retained",
      "years",
      "under",
      "record",
      "keeping",
      "rules",
      "part",
      "they",
      "written",
      "append",
      "only",
      "deleted",
      "when",
      "erased",
      "financial",
      "currency",
      "amounts",
      "ethiopian",
      "birr",
      "cannot",
      "done",
      "another",
      "person",
      "that",
      "requires",
      "retain",
      "evidence",
      "disputes",
      "privacy",
    ],
    questions: [
      "How do I download my data?",
      "What is in my data export?",
      "Can I get a complete archive of my Yekis data?",
      "data export request",
      "download my information",
      "export my personal data",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Exporting your data

Data export gives you a complete archive of the personal data Yekis holds about you. You can request it from your account settings.

What is in the export. The archive is grouped by category: account, profile, verification, financials, marketplace activity, communications, engagement, and compliance. It includes your account details, profile fields, KYC status, wallet balance, jobs and proposals, contracts, reviews, notifications, chat messages, and consent records.

What is not included. Audit-log entries are retained for ten years under AML record-keeping rules and are not part of your personal export — they are written append-only and are not deleted when an account is erased.

Financial currency. All amounts are in Ethiopian Birr (ETB).

What cannot be done. You cannot export another person's data, and you cannot export data that the law requires Yekis to retain (financial records, AML evidence, contracts, and disputes).`,
  },
{
    id: "profile-completeness",
    title: "Profile completeness",
    tags: [
      "profile",
      "completeness",
      "percent",
      "photo",
      "bio",
      "improve",
    ],
    keywords: [
      "መገለጫ",
      "ሙሉነት",
      "profaayilii",
      "ፕሮፋይል",
      "ፐርሰንት",
      "ምስል",
      "complete profile",
      "profile score",
      "better profile",
      "profile",
      "completeness",
    ],
    questions: [
      "What is profile completeness?",
      "How is my profile completeness score calculated?",
      "Do I need a complete profile to work?",
      "Does completeness affect whether I get jobs?",
      "profile completeness score",
      "improve my profile",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Profile completeness

Profile completeness is a score from 0 to 100 that shows how much of your profile is filled in. It helps you understand how strong your profile looks to clients.

How the score is calculated. Points are awarded for: a profile photo (15), first and last name (10), a bio of at least 50 characters (20), a primary skill (10), three or more skills (15), one or more portfolio items (15), and a verified KYC tier (15).

Completeness is guidance, not a gate. An incomplete profile does not by itself stop you from working — only verification blocks money-related actions such as posting jobs, sending proposals, ordering gigs, funding escrow, and withdrawing.

Why it matters. Profiles at 80% completeness or more see other open jobs below their skill matches in the job feed. Clients see proposals from more complete profiles first. A complete profile ranks better in talent search, so it is worth filling in before applying.

What cannot be done. You cannot manually set your completeness score — it is recalculated automatically whenever you update your profile.`,
  },
{
    id: "profile-views-and-featured",
    title: "Featured Talent",
    tags: [
      "views",
      "featured",
      "report",
      "moderation",
      "spotlight",
      "seen",
    ],
    keywords: [
      "እይታ",
      "ተመልካች",
      "ilaalcha",
      "ርእይቶ",
      "ሪፖርት",
      "ዝነኛ",
      "መድረክ",
      "who viewed",
      "featured",
      "report a profile",
      "talent carousel",
      "profile",
    ],
    questions: [
      "What is Featured Talent?",
      "How do I get featured?",
      "Is Featured Talent guaranteed?",
      "What kinds of freelancers appear in Featured Talent?",
      "featured talent carousel",
      "get featured on yekis",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Featured Talent

Featured Talent is a carousel of verified freelancers shown to clients in the marketplace. Being featured makes your profile more visible to people looking to hire.

How freelancers are featured. Places are limited and selected in four ways: staff-pinned (up to 3), top-rated by Bayesian score (up to 4), recently verified (up to 3), and category balancing (up to 2, to spread featured freelancers across skill categories).

Who can be featured. Only freelancer or both-role accounts that are verified (KYC tier VERIFIED), have a public profile, and are not suspended. Staff-pinned placements are a moderation decision recorded on the platform.

No guarantee. No profile is guaranteed a place in Featured Talent. Automatic selection considers verified, public, non-suspended freelancer profiles, including ratings, recent verification, and variety of skills.

Real profiles only. Featured Talent shows real verified freelancers — never demo or placeholder data. If none are eligible, the carousel shows an empty state or is hidden.

What cannot be done. You cannot pay to be featured, request a specific placement, or choose which category you appear under. Featured status is recorded and can be seen in your featured placement history.`,
  },
{
    id: "portfolio-and-skills",
    title: "Portfolio items",
    tags: [
      "portfolio",
      "skills",
      "work",
      "samples",
      "experience",
      "showcase",
    ],
    keywords: [
      "ስራ ማሳያ",
      "ክህሎት",
      "dandeettii",
      "ክእለት",
      "ፖርትፎሊዮ",
      "ስራዎቼ",
      "add skills",
      "samples",
      "work samples",
      "showcase",
      "profile",
      "portfolio",
    ],
    questions: [
      "How do I add portfolio items?",
      "Do I need verification to add portfolio items?",
      "What goes in a portfolio item?",
      "Can I add a link to my portfolio item?",
      "add portfolio work samples",
      "portfolio item link image",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Portfolio items

Portfolio items showcase your past work on your profile. Each item carries a title, a description, an optional link, and an optional image.

Adding portfolio items. You can add portfolio items without verification — a new account can show work before it is verified. Profile items and skills can be added before verification, so a new account can demonstrate real work early.

Display order. You control the order your portfolio items appear in. Items can be marked active or inactive.

What cannot be done. You cannot add portfolio items that violate the acceptable-use rules. Reported profiles are reviewed by staff, and a profile that breaks the rules can be moderated.`,
  },
{
    id: "safety-and-reporting",
    title: "Reporting a profile",
    tags: [
      "safety",
      "scam",
      "fraud",
      "report",
      "hacked",
      "account",
      "password",
      "off-platform",
      "telegram",
    ],
    keywords: [
      "pay directly",
      "pay on telegram",
      "verification code",
      "password",
      "account compromised",
      "report fraud",
      "report harassment",
      "payment on telegram",
      "directly",
      "profile",
      "reporting",
    ],
    questions: [
      "How do I report a profile?",
      "What happens when I report a profile?",
      "What can I report a profile for?",
      "Do staff review every report?",
      "report profile fake identity",
      "profile moderation report",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Reporting a profile

Profile reporting lets you flag a profile that breaks the acceptable-use rules. Anyone can report a profile, and staff review every report.

Reasons. You can report a profile for: fake identity, offensive content, off-platform contact, misleading skills, spam, or other reasons. You provide details explaining the problem.

What happens. Staff review every report and record a decision. The outcome can be: no action, the profile hidden, or the profile banned. You are not told the specific decision — reports are handled internally.

What cannot be done. You cannot see the status or outcome of your own report, and you cannot report the same profile repeatedly to force a particular outcome. Reports are reviewed by staff, not by other members.`,
  },
{
    id: "profile-skills",
    title: "Skills on your profile",
    tags: [

    ],
    keywords: [
      "skills",
      "your",
      "profile",
      "show",
      "what",
      "work",
      "choose",
      "them",
      "from",
      "fixed",
      "list",
      "managed",
      "platform",
      "same",
      "skill",
      "spelled",
      "across",
      "yekis",
      "clients",
      "search",
      "reliably",
      "adding",
      "without",
      "verification",
      "account",
      "before",
      "verified",
      "select",
      "primary",
      "additional",
      "must",
      "included",
      "selected",
      "matching",
      "counts",
      "double",
      "when",
      "feed",
      "matches",
      "briefs",
      "matched",
      "ranked",
      "first",
      "cannot",
      "done",
      "that",
      "inactive",
      "save",
      "invalid",
      "update",
      "rejected",
    ],
    questions: [
      "How do I add skills to my profile?",
      "Do I need verification to add skills?",
      "What is a primary skill?",
      "Can I add any skill I want?",
      "add skills profile",
      "primary skill matching",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Skills on your profile

Skills show what work you can do. You choose them from a fixed list managed by the platform, so the same skill is spelled the same way across Yekis and clients can search for it reliably.

Adding skills. You can add skills without verification — a new account can show skills before it is verified. You select one primary skill and additional skills from the list. Your primary skill must be included in your selected skills.

Primary skill matching. Your primary skill counts double when the job feed matches briefs to your skills. Skill-matched briefs are ranked first in your feed.

What cannot be done. You cannot add a skill that is not on the platform's list, and you cannot select an inactive skill. If you try to save an invalid or inactive skill, the update is rejected.`,
  },
{
    id: "profile-views",
    title: "Profile views",
    tags: [

    ],
    keywords: [
      "profile",
      "views",
      "track",
      "many",
      "times",
      "your",
      "been",
      "opened",
      "freelancer",
      "their",
      "last",
      "thirty",
      "days",
      "what",
      "recorded",
      "view",
      "records",
      "owner",
      "viewer",
      "signed",
      "source",
      "counted",
      "anonymous",
      "viewing",
      "does",
      "have",
      "user",
      "still",
      "counts",
      "toward",
      "total",
      "attached",
      "cannot",
      "done",
      "names",
      "viewers",
      "full",
      "list",
      "individual",
      "only",
      "count",
      "where",
      "available",
    ],
    questions: [
      "Can I see who viewed my profile?",
      "How many times has my profile been viewed?",
      "Do profile views show my name to the viewer?",
      "profile view count",
      "who viewed my profile",
      "profile views last 30 days",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Profile views

Profile views track how many times your profile has been opened. A freelancer can see how many times their profile was opened in the last thirty days.

What is recorded. A view records the profile owner, the viewer (if signed in), and the source of the view. If you view your own profile, it is not counted as a view.

Anonymous viewing. A viewer who is not signed in does not have a user ID recorded — the view still counts toward your total but has no viewer attached.

What cannot be done. You cannot see the names of anonymous viewers, and you cannot see a full list of individual viewers — only the count and, where available, the source.`,
  },
{
    id: "profile-visibility",
    title: "Profile visibility",
    tags: [

    ],
    keywords: [
      "profile",
      "visibility",
      "controls",
      "your",
      "full",
      "yekis",
      "choose",
      "between",
      "three",
      "settings",
      "public",
      "proposers",
      "private",
      "anyone",
      "skills",
      "portfolio",
      "ratings",
      "work",
      "history",
      "details",
      "shown",
      "only",
      "people",
      "share",
      "contract",
      "proposal",
      "with",
      "other",
      "viewers",
      "limited",
      "display",
      "name",
      "avatar",
      "primary",
      "skill",
      "staff",
      "restricted",
      "when",
      "viewer",
      "allowed",
      "example",
      "under",
      "shared",
      "they",
      "frame",
      "studio",
      "customization",
      "change",
      "setting",
      "time",
      "always",
      "profiles",
      "regardless",
      "what",
      "cannot",
      "done",
      "make",
      "visible",
      "specific",
      "person",
      "without",
      "using",
      "there",
      "allow",
      "list",
      "hourly rate",
      "hourly",
      "rate",
    ],
    questions: [
      "Who can see my profile?",
      "Can I make my profile private?",
      "What does proposers-only visibility mean?",
      "How do I change who can see my profile?",
      "profile visibility public private",
      "hide my profile",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Profile visibility

Profile visibility controls who can see your full profile on Yekis. You choose between three settings: Public, Proposers, or Private.

Public. Anyone can see your full profile — your bio, skills, portfolio, ratings, and work history.

Proposers. Full details are shown only to people who share a contract or proposal with you. Other viewers see a limited profile: your display name, avatar, primary skill, and skills only.

Private. Only you and Yekis staff can see your full profile.

Restricted viewers. When a viewer is not allowed to see your full profile (for example, under Proposers visibility with no shared contract, or under Private visibility), they see a limited frame with no profile studio customization.

Who can change it. You can change your visibility setting at any time in your profile settings. Staff can always see full profiles regardless of the setting.

What cannot be done. You cannot make your profile visible to one specific person without using the visibility setting. There is no per-person allow list.`,
  },
{
    id: "proposals-decide",
    title: "Deciding on a proposal (shortlist, accept, reject)",
    tags: [

    ],
    keywords: [
      "deciding",
      "proposal",
      "shortlist",
      "accept",
      "reject",
      "posting",
      "client",
      "choice",
      "each",
      "only",
      "posted",
      "decide",
      "marks",
      "shortlisted",
      "candidate",
      "freelancer",
      "multiple",
      "jobs",
      "shortlisting",
      "does",
      "close",
      "other",
      "proposals",
      "accepted",
      "rejects",
      "every",
      "submitted",
      "moves",
      "inprogress",
      "contract",
      "then",
      "created",
      "both",
      "parties",
      "sign",
      "accepting",
      "twice",
      "safe",
      "retry",
      "returns",
      "existing",
      "rather",
      "than",
      "creating",
      "duplicate",
      "rejected",
      "notified",
      "that",
      "declined",
      "what",
      "changes",
      "after",
      "becomes",
      "scope",
      "locked",
      "into",
      "work",
      "escrow",
      "funding",
      "begin",
      "cannot",
      "done",
      "already",
      "decided",
      "again",
      "withdrawn",
      "revived",
    ],
    questions: [
      "How do I accept a proposal?",
      "What is shortlisting a proposal?",
      "Can I reject a proposal?",
      "What happens when I accept a proposal?",
      "accept reject shortlist proposal",
      "proposal decision",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Deciding on a proposal (shortlist, accept, reject)

Deciding on a proposal is the posting client's choice on each bid: shortlist, accept, or reject. Only the client who posted the job can decide.

Shortlist. Marks a proposal as SHORTLISTED as a candidate. A freelancer can be shortlisted on multiple jobs; shortlisting does not close the job or the other proposals.

Accept. Marks the proposal ACCEPTED, rejects every other SUBMITTED or SHORTLISTED proposal on the job, and moves the job to INPROGRESS. A contract is then created for both parties to sign. Accepting twice is safe: a retry returns the existing contract rather than creating a duplicate.

Reject. Marks the proposal REJECTED. The freelancer is notified that the proposal was declined.

What changes after accepting. The job becomes INPROGRESS and its scope is locked into a contract. Work and escrow funding begin only after both parties sign the contract.

What cannot be done. Only the posting client can decide. A proposal that is already ACCEPTED or REJECTED cannot be decided again, and a withdrawn proposal cannot be revived.`,
  },
{
    id: "jobs-proposals",
    title: "Submitting a proposal",
    tags: [
      "job",
      "post",
      "proposal",
      "hire",
      "shortlist",
      "contract",
      "freelancer",
    ],
    keywords: [
      "job",
      "posting",
      "hire",
      "hiring",
      "applicant",
      "apply",
      "proposal",
      "ሥራ",
      "ጥቅም",
      "ቅርኝጫ",
      "ምረጥ",
      "hojii",
      "kaayyoo",
      "proposal",
      "ሥራ ማስገረድ",
      "proposals",
      "submit",
    ],
    questions: [
      "How do I send a proposal on a job?",
      "Who can submit a proposal?",
      "What goes in a proposal?",
      "Can I attach files to a proposal?",
      "Can I propose twice on the same job?",
      "submit proposal bid",
      "proposal attachment",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Submitting a proposal

Submitting a proposal is how a freelancer bids on an open job. It carries a cover letter, a quoted amount in ETB, an estimated number of days, and optional attachments such as a CV or work samples.

Who can submit. Only freelancer accounts (FREELANCER or BOTH) who are identity-verified. A freelancer cannot bid on their own job posting, and can only propose while the job is OPEN.

Attachments. Proposal attachments are uploaded first and attached by storage path. Only the freelancer who sent the proposal and the client who posted the job can open them; the bytes stream through the app after an authorization check.

One proposal per freelancer per job. The platform rejects a second proposal on the same job ("You already have an active proposal on this job."). A proposal can be withdrawn while it is still SUBMITTED or SHORTLISTED.

What happens after submitting. The posting client is notified. The proposal sits as SUBMITTED until the client shortlists, accepts, or rejects it. Accepting it closes the other proposals, moves the job to IN_PROGRESS, and creates a contract.

What cannot be done. A client cannot submit a proposal on their own job, and a freelancer cannot propose on a job that is no longer open.`,
  },
{
    id: "proposals-withdraw",
    title: "Withdrawing a proposal",
    tags: [

    ],
    keywords: [
      "withdrawing",
      "proposal",
      "lets",
      "freelancer",
      "take",
      "back",
      "they",
      "have",
      "been",
      "decided",
      "only",
      "sent",
      "withdraw",
      "when",
      "allowed",
      "withdrawn",
      "while",
      "still",
      "submitted",
      "shortlisted",
      "once",
      "client",
      "accepted",
      "rejected",
      "longer",
      "what",
      "changes",
      "after",
      "moves",
      "remains",
      "open",
      "accept",
      "another",
      "cannot",
      "revived",
      "done",
      "that",
      "already",
      "someone",
      "else",
      "proposals",
    ],
    questions: [
      "How do I withdraw a proposal?",
      "Can I take back a proposal I sent?",
      "When can I no longer withdraw a proposal?",
      "withdraw proposal bid",
      "proposal withdrawn",
      "withdraw shortlisted proposal",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Withdrawing a proposal

Withdrawing a proposal lets a freelancer take back a bid they have not yet been decided on. Only the freelancer who sent the proposal can withdraw it.

When it is allowed. A proposal can be withdrawn while it is still SUBMITTED or SHORTLISTED. Once the client has accepted or rejected it, it can no longer be withdrawn.

What changes after withdrawing. The proposal moves to WITHDRAWN. The job remains open and the client can still accept another proposal. A withdrawn proposal cannot be revived.

What cannot be done. You cannot withdraw a proposal that has already been accepted or rejected, and you cannot withdraw someone else's proposal.`,
  },
{
    id: "quick-jump",
    title: "Quick Jump command palette",
    tags: [
      "quick",
      "jump",
      "palette",
      "shortcut",
      "ctrl",
      "navigate",
      "search",
    ],
    keywords: [
      "ፈጣን ፍለጋ",
      "አቋራጭ",
      "saffisa",
      "ቅልጡፍ",
      "መግቢያ ፍለጋ",
      "ctrl k",
      "command palette",
      "jump to",
      "contracts",
      "contract",
      "record",
      "navigate",
      "quick",
      "jump",
    ],
    questions: [
      "What is Quick Jump?",
      "How do I open Quick Jump?",
      "Where are my contracts?",
      "What can I find with Quick Jump?",
      "ctrl k workspace",
      "command palette shortcut",
      "jump to a contract by name",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Quick Jump command palette

Quick Jump opens the workspace command palette from the header using Ctrl+K (or Cmd+K on Mac). It lets you navigate by name instead of clicking through menus.

What you can jump to. A contract, a job, a proposal, a conversation, or a settings page. It also reaches the Layout Customizer, sidebar collapse, and the theme toggle. Dual-role accounts can switch between Client and Freelancer mode from here.

Scope. Quick Jump searches only records the signed-in member is allowed to see.

What cannot be done. It navigates to existing pages and records; it does not create a job, post a proposal, or move money.`,
  },
{
    id: "receipts-and-statements",
    title: "Receipts",
    tags: [
      "receipt",
      "statement",
      "invoice",
      "download",
      "print",
      "email",
      "report",
    ],
    keywords: [
      "ደረሰኝ",
      "መግለጫ",
      "ragaa",
      "ምስክር",
      "ገቢ",
      "ሪፖርት አውርድ",
      "ደረሰኝ የት",
      "download statement",
      "my earnings",
      "invoice",
      "where do I get my invoice",
      "where is my receipt",
      "proof of payment",
      "receipt email",
      "print receipt",
      "save as pdf",
      "ደረሰኝ አውርድ",
      "invoice for company",
      "receipts",
    ],
    questions: [
      "Where do I get my receipt?",
      "How do I download a receipt as PDF?",
      "Is my receipt emailed to me?",
      "Is a Yekis receipt a tax invoice?",
      "receipt invoice download",
      "receipt number email subject",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Receipts

Receipts are documents for money movements on Yekis. Every movement has its own receipt: a top-up credited or rejected, an escrow funding, a milestone or gig order release, a withdrawal payout, a failed payout refunded back to the wallet, and a dispute refund.

In the app. Open the wallet (Wallet → Ledger Statement & Activity), find the movement, and press Receipt on that row. It opens the document showing the receipt number, the date in Addis Ababa time, the amount, any fee, the net movement, the payment rail, and the provider reference. Use Print / Save PDF to keep a copy or send it to your accountant.

By email. The same receipt is emailed automatically to the address on your account whenever money moves. The subject line begins with the receipt number. These are transactional notices about your own money, so they are always sent and cannot be unsubscribed from.

For a whole project. A contract's payments are listed in that contract's workspace (View payments), and the wallet activity feed lists every movement with its receipt number, so you can find the movement you need and open its Receipt.

What a receipt is not. It is a Yekis platform record of your own wallet, not a tax invoice issued by a third party. Yekis does not issue a VAT invoice on behalf of the payment provider — for a bank or telecom statement of the charge, use the provider's own receipt, whose reference is quoted on the Yekis receipt.`,
  },
{
    id: "reviews",
    title: "Reviews",
    tags: [
      "review",
      "rating",
      "rate",
      "feedback",
      "blind",
      "stars",
      "reputation",
      "leave a review",
      "review submission",
    ],
    keywords: [
      "ግምገማት",
      "ደረጃ",
      "ምስጋቦ",
      "qabiyyee",
      "hanga",
      "ድምጽ",
      "ክምድ",
      "rate my client",
      "rate my freelancer",
      "leave a review",
      "cannot rate",
      "review button",
      "reviews",
    ],
    questions: [
      "Can I review a contract after it ends?",
      "Who can leave a contract review?",
      "Can both parties review the same contract?",
      "When does a review become visible?",
      "rate a contract review",
      "contract review visible",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Reviews

Contract review is how each party rates the other after a contract's milestones are released. A review carries a 1–5 star rating and an optional comment.

Who can review. Either party to the contract — the client reviews the freelancer, and the freelancer reviews the client. You can leave a review on a contract once a milestone has been released, and each party can submit one review of the other. Gig buyers can also review a completed gig order.

When it becomes visible. Reviews are double-blind: each party sees their own review immediately, and the counterparty's review only after both sides have submitted — or after fourteen days pass, when the daily reveal sweep publishes it.

What cannot be done. A member cannot review a contract they are not a party to, cannot review the same contract twice, and cannot review a contract whose milestones have not been released.

Responding to a review. Review responses exist in the data model, but there is no member-facing screen to submit a response through the web or Telegram app. If you need to respond to a review, contact Support.

Review disputes. A review can be disputed, but the dispute process is handled by staff — there is no self-service dispute button for members.`,
  },
{
    id: "saved-talent",
    title: "Saving a freelancer",
    tags: [

    ],
    keywords: [
      "saving",
      "freelancer",
      "lets",
      "bookmark",
      "profile",
      "find",
      "same",
      "person",
      "again",
      "without",
      "searching",
      "client",
      "action",
      "save",
      "freelancers",
      "might",
      "want",
      "hire",
      "later",
      "private",
      "told",
      "saved",
      "them",
      "does",
      "send",
      "anything",
      "your",
      "list",
      "yours",
      "alone",
      "suspended",
      "becomes",
      "they",
      "disappear",
      "from",
      "shortlist",
      "duplicates",
      "more",
      "than",
      "once",
      "effect",
      "each",
      "appears",
      "only",
      "what",
      "cannot",
      "done",
      "yourself",
      "account",
      "talent",
      "there",
      "public",
      "view",
      "another",
      "member",
    ],
    questions: [
      "How do I save a freelancer?",
      "Can a freelancer see that I saved them?",
      "What happens if a saved freelancer is suspended?",
      "save talent shortlist",
      "bookmark freelancer profile",
      "saved freelancer list",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Saving a freelancer

Saving a freelancer lets you bookmark a profile so you can find the same person again without searching. It is a client action — you save freelancers you might want to hire later.

Saving is private. The freelancer is not told you saved them, and saving does not send them anything. Your saved list is yours alone.

Suspended freelancers. If a freelancer you saved becomes suspended, they disappear from your shortlist.

Duplicates. Saving the same freelancer more than once has no effect — each freelancer appears only once in your saved list.

What cannot be done. You cannot save yourself, and you cannot save a suspended account. Saved talent is private — there is no public view of another member's saved list.`,
  },
{
    id: "sessions-and-signout",
    title: "Sessions and signing out",
    tags: [
      "session",
      "device",
      "signout",
      "revoke",
      "logout",
      "security",
    ],
    keywords: [
      "ክፍለ ጊዜ",
      "ውጣ",
      "baheera",
      "መውጣት",
      "መሣሪያ",
      "ሌላ መሣሪያ",
      "sign out everywhere",
      "log out",
      "another device",
      "hacked",
      "sessions",
      "signout",
    ],
    questions: [
      "How do I sign out of Yekis?",
      "Can I sign out of all devices at once?",
      "What is a session?",
      "What if my account is compromised?",
      "sign out session",
      "sign out everywhere",
      "compromised account",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Sessions and signing out

Signing in creates a session with a short-lived access token and a refresh token. Settings shows your active sessions and can sign you out of all of them at once, which invalidates every token issued before that moment.

Signing out. Signing out clears your session and returns you to the sign-in screen.

If your account is compromised. Change your password and sign out of everywhere. That ends the intruder's access.

What cannot be done. Support cannot sign you out of a device for you, and you cannot see another person's sessions. Sessions belong to your account only.`,
  },
{
    id: "support-tickets",
    title: "Support tickets",
    tags: [

    ],
    keywords: [
      "support",
      "tickets",
      "help",
      "from",
      "yekis",
      "staff",
      "open",
      "ticket",
      "through",
      "assigned",
      "least",
      "loaded",
      "available",
      "member",
      "guest",
      "without",
      "account",
      "thread",
      "carries",
      "scoped",
      "token",
      "rather",
      "than",
      "session",
      "need",
      "sign",
      "disputes",
      "belong",
      "dispute",
      "flow",
      "your",
      "issue",
      "about",
      "work",
      "quality",
      "money",
      "contract",
      "performance",
      "milestone",
      "general",
      "will",
      "make",
      "binding",
      "financial",
      "decisions",
      "outside",
      "that",
      "what",
      "cannot",
      "done",
      "move",
      "release",
      "escrow",
      "approve",
      "close",
      "change",
      "payment",
      "those",
      "actions",
      "performed",
      "inside",
      "audited",
      "never",
      "password",
    ],
    questions: [
      "How do I open a support ticket?",
      "Can I open a ticket without an account?",
      "Should I put a dispute in support?",
      "open support ticket",
      "who handles my support ticket",
      "support cannot do what",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Support tickets

Support tickets let you ask for help from Yekis staff. You open a ticket through Support in the app, and it is assigned to the least-loaded available staff member.

Guest tickets. You can open a support ticket without an account. A guest thread carries a scoped token rather than a session, so you do not need to sign in to ask for help.

Disputes belong in the dispute flow. If your issue is about work quality, money, or contract performance, open it in the dispute flow on the contract or milestone — not in general support. Support will not make binding financial or dispute decisions outside that flow.

What cannot be done. Support cannot move money, release escrow, approve KYC, close a dispute, or change a payment. Those actions are performed by you or by staff inside the audited app. Support staff never ask for your password.`,
  },
{
    id: "telegram-commands",
    title: "Telegram bot commands",
    tags: [
      "telegram",
      "bot",
      "command",
      "menu",
      "help",
      "jobs",
      "wallet",
    ],
    keywords: [
      "ቴሌግራም",
      "ትዕዛዝ",
      "botaa",
      "መራኸቢ",
      "/start",
      "/menu",
      "/wallet",
      "bot commands",
      "what can the bot do",
      "telegram menu",
      "telegram",
      "commands",
    ],
    questions: [
      "What commands does the Telegram bot have?",
      "What can the Telegram bot do?",
      "How do I use the /jobs command?",
      "How do I check my wallet on Telegram?",
      "telegram bot menu commands",
      "bot /start /login /link",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Telegram bot commands

Telegram bot commands let you interact with Yekis from inside Telegram. Each reply links back into the web app at the right screen.

Member commands. The bot answers: /start (sign in and welcome), /login (mint a web sign-in code), /link (show the Mini App URL), /menu (main menu), /help, /language, /jobs (browse jobs), /wallet (check your balance), /kyc (verification status), /contracts (view contracts), /proposals (view proposals), /disputes (view disputes), /notifications (notification settings), /account (your account details), and /settings.

Staff commands exist but are not for members. Commands such as /staff and /broadcast check staff permission before answering — members cannot use them.

One-time codes. /login and /link produce a one-time code that connects your Telegram account to your Yekis account, so you can sign in on the web.

What cannot be done. The bot cannot move money, approve KYC, or close disputes. It is a notification and navigation channel — it points you at the right screen in the app.`,
  },
{
    id: "telegram-linking",
    title: "Connecting Telegram",
    tags: [

    ],
    keywords: [
      "connecting",
      "telegram",
      "links",
      "your",
      "account",
      "yekis",
      "deliver",
      "notifications",
      "open",
      "connect",
      "from",
      "settings",
      "which",
      "opens",
      "with",
      "time",
      "link",
      "once",
      "connected",
      "send",
      "right",
      "screen",
      "disposable",
      "exists",
      "minutes",
      "consumed",
      "session",
      "lives",
      "temporary",
      "storage",
      "permanent",
      "record",
      "what",
      "does",
      "notification",
      "convenience",
      "channel",
      "never",
      "replaces",
      "password",
      "withdrawal",
      "confirmation",
      "merge",
      "accounts",
      "adds",
      "existing",
      "sign",
      "mini",
      "inside",
      "without",
      "retyping",
      "using",
      "code",
      "cannot",
      "done",
      "another",
      "person",
      "identity",
      "linking",
    ],
    questions: [
      "How do I connect Telegram to Yekis?",
      "What does connecting Telegram do?",
      "Can I sign in with Telegram?",
      "link telegram account",
      "connect telegram settings",
      "telegram one-time link",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Connecting Telegram

Connecting Telegram links your Telegram account to your Yekis account so the bot can deliver notifications and open the web app for you.

How to connect. You connect Telegram from Settings, which opens the bot with a one-time link. Once connected, the bot can send you notifications and open the web app at the right screen.

One-time link. The link is disposable — it exists for minutes and is consumed once. The session lives in temporary storage, not in your permanent account record.

What it does not do. Telegram is a notification and convenience channel. It never replaces a password or a withdrawal confirmation. Connecting Telegram does not merge two accounts — it adds a way in to your existing account.

Sign-in. The Telegram Mini App can sign you in from inside Telegram without retyping a password, using a one-time code.

What cannot be done. You cannot link another person's Telegram to your account, and you cannot link two Yekis accounts to one Telegram identity.`,
  },
{
    id: "telegram-mini-app",
    title: "The Telegram Mini App",
    tags: [
      "telegram",
      "mini",
      "app",
      "mobile",
      "webapp",
    ],
    keywords: [
      "ቴሌግራም አፕ",
      "ሚኒ አፕ",
      "mini app",
      "telegram web app",
      "ቴሌግራም መተግበሪያ",
      "open in telegram",
      "mini app not loading",
      "telegram",
      "mini",
      "app",
    ],
    questions: [
      "What is the Telegram Mini App?",
      "Can I use Yekis inside Telegram?",
      "Do I need to sign in again in the Mini App?",
      "telegram mini app yekis",
      "open yekis in telegram",
      "mini app phone sized layout",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `The Telegram Mini App

The Telegram Mini App opens the Yekis workspace inside Telegram. It is the same web app with a phone-sized layout, so you can check a contract, a notification, or a job without leaving the chat.

Sign-in. The Mini App signs you in from inside Telegram without a password. If you open the Mini App outside Telegram, it behaves like an ordinary browser session and asks you to sign in.

What you can do. You can check contracts, notifications, jobs, and your wallet from the Mini App — anything the workspace supports, in a mobile-friendly layout.

What cannot be done. The Mini App cannot do anything the web app cannot do. It is the same platform, just in a different frame. If a feature is not available in the app, it is not available in the Mini App either.`,
  },
{
    id: "transaction-history",
    title: "Wallet history and statement",
    tags: [
      "history",
      "statement",
      "transaction",
      "movement",
      "reference",
      "list",
    ],
    keywords: [
      "ቅሪ ሂሳብ",
      "መንቀሳቀስ",
      "seenoo",
      "ጉግራ",
      "ታሪክ",
      "ሂሳብ መግለጫ",
      "transaction history",
      "where is the money",
      "reference number",
      "transaction",
      "history",
    ],
    questions: [
      "Where can I see my wallet history?",
      "What information does each wallet movement show?",
      "Is the wallet history the source of truth for a payment?",
      "transaction history statement",
      "wallet activity feed reference number",
      "pending movement not yet paid",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Wallet history and statement

Wallet history (the activity feed) lists every wallet movement with its type, amount, status, and a reference number: top-ups, escrow funding, milestone releases, payouts, and refunds.

The history is the source of truth. If you have a question about a payment, check the history first. A support ticket that quotes the reference number is resolved faster.

Pending is not yet paid. A movement that is pending has not settled yet and is not yet money in the wallet.

What cannot be done. You cannot edit or delete a movement — every movement is a permanent ledger entry. If something looks wrong, contact support with the reference number rather than trying to change it yourself.`,
  },
{
    id: "wallet-balance",
    title: "Wallet balance",
    tags: [
      "wallet",
      "balance",
      "credit",
      "debit",
      "fee",
      "refund",
      "ledger",
    ],
    keywords: [
      "balance",
      "money",
      "credit",
      "debit",
      "refund",
      "ገንዘብ",
      "ቀሪ ሒሳብ",
      "baajata",
      "balance",
      "ቀሪ ሒሳብ",
      "wallet",
    ],
    questions: [
      "What is my wallet balance?",
      "Where does the wallet balance come from?",
      "Why does my balance look wrong?",
      "Is the wallet a bank account?",
      "wallet balance",
      "balance came from top up or release",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Wallet balance

Wallet balance is the money in your Yekis wallet that you can spend on escrow or withdraw. It is shown in Ethiopian Birr (ETB).

Where it comes from. A wallet balance changes only through the platform ledger. Money arrives from a verified top-up or from a released escrow milestone. It leaves through a withdrawal, a platform fee, or a dispute resolution.

Why a balance can look wrong. A balance that looks wrong is usually one of: a top-up still waiting for staff verification, a milestone that has been submitted but not yet released, or a fee already itemised on a release. A movement that is still pending is not yet money in the wallet.

What the wallet is not. The wallet is a marketplace balance, not a bank account, and it does not earn interest.

What cannot be done. You cannot spend money that is still pending, and you cannot withdraw funds that are locked in escrow until they are released.`,
  },
{
    id: "wallet-topup",
    title: "Topping up the wallet",
    tags: [

    ],
    keywords: [
      "topping",
      "wallet",
      "puts",
      "money",
      "into",
      "your",
      "fund",
      "escrow",
      "milestones",
      "there",
      "ways",
      "manual",
      "through",
      "supported",
      "rail",
      "telebirr",
      "birr",
      "pesa",
      "submit",
      "payment",
      "reference",
      "number",
      "plus",
      "receipt",
      "image",
      "staff",
      "verify",
      "before",
      "credited",
      "until",
      "approve",
      "shows",
      "pending",
      "checkout",
      "settles",
      "webhook",
      "confirmed",
      "automatically",
      "once",
      "arrives",
      "auto",
      "approved",
      "live",
      "verification",
      "path",
      "them",
      "they",
      "rely",
      "process",
      "review",
      "what",
      "cannot",
      "done",
      "credit",
      "yourself",
      "must",
      "first",
      "that",
      "spendable",
      "topup",
    ],
    questions: [
      "How do I add money to my wallet?",
      "How long does a top-up take to clear?",
      "What do I need to submit for a top-up?",
      "Can I top up with CBE Birr or M-Pesa?",
      "top up wallet deposit",
      "top up staff verify receipt",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Topping up the wallet

Top-up puts money into your wallet so you can fund escrow milestones. There are two ways:

Manual top-up. You pay through a supported rail (Telebirr, CBE Birr, or M-Pesa) and submit the payment reference number plus a receipt image. Staff verify the receipt before the wallet is credited. Until staff approve it, the top-up shows as pending and the money is not yet in your wallet.

Telebirr checkout. Telebirr checkout settles through its webhook, so it can be confirmed automatically once the payment arrives.

CBE Birr and M-Pesa top-ups are not auto-approved. There is no live verification path for them, so they rely on the manual receipt process and staff review.

What cannot be done. You cannot credit your wallet yourself — staff must verify the reference or receipt first. A top-up that is pending is not yet spendable.`,
  },
{
    id: "withdrawal",
    title: "Withdrawing from the wallet",
    tags: [
      "withdraw",
      "payout",
      "wallet",
      "bank",
      "telebirr",
      "step-up",
    ],
    keywords: [
      "cashout",
      "transfer",
      "otp",
      "ማውጣት",
      "ባንክ",
      "ኦትፖ",
      "ብር",
      "baasu",
      "banksii",
      "ካሽ",
      "እንውጣት",
      "ገንዘብ ወደ ባንክ",
      "እውጣለሁ",
      "እንደነት እውጣለሁ",
      "withdrawal",
    ],
    questions: [
      "How do I withdraw money from my wallet?",
      "What do I need to withdraw?",
      "How long does a withdrawal take?",
      "My payout failed. What happens to the money?",
      "withdraw payout cashout",
      "payout status pending confirmed failed",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Withdrawing from the wallet

Withdrawal sends money from your Yekis wallet to a supported payout rail (Telebirr, CBE Birr, or M-Pesa).

Requirements. You need a verified KYC tier and a step-up confirmation (a confirmation code, such as an SMS code) before the payout is created. The destination must belong to you or be one you are legally authorised to use.

Payout status. The status in your wallet is the source of truth until the payout settles: PENDING means it has not settled, CONFIRMED means the rail accepted it, and FAILED means it did not go out and the money is back in your wallet.

Not instant. A withdrawal is not an instant bank transfer. It is recorded as a payout and settles through the chosen rail.

Failed payout. A failed payout is retried from the wallet rather than by creating a second withdrawal.

What cannot be done. You cannot withdraw money that is still in escrow or still pending, and you cannot send a payout to someone else's account.`,
  },
{
    id: "withholding-tax",
    title: "Withholding tax and the TIN",
    tags: [
      "tax",
      "tin",
      "withholding",
      "wht",
      "deduction",
      "statutory",
    ],
    keywords: [
      "ታክስ",
      "ቲን",
      "qaraxa",
      "ታክሲ",
      "ቅርጥ ታክስ",
      "ግብር",
      "withholding",
      "tax number",
      "TIN",
      "tax on earnings",
      "tax",
    ],
    questions: [
      "Is tax withheld from my earnings?",
      "What is the withholding rate with a TIN?",
      "What is the withholding rate without a TIN?",
      "Do I need to add my TIN?",
      "withholding tax TIN",
      "tax not deducted yet",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Withholding tax and the TIN

Withholding tax is tax the platform is required to deduct from freelancer earnings under Ethiopian law. The statutory rates are 3% when the freelancer's TIN (tax ID) is on file and 30% when it is not, applied on payouts at or above a configured threshold. The deduction is shown separately on the release.

Current status. The withholding block is held at 0 — it is configured but not yet applied to payouts. The filing channel, form numbers, filing frequency, and responsible party are still being confirmed with the platform's accountant, so no withholding is deducted until that confirmation. You add your TIN in Settings so that the statutory rate is ready to apply when withholding is switched on.

What this means today. Because withholding is held at 0, the freelancer currently sees the full release less the platform fee and provider fee, with no separate tax deduction.

What cannot be done. The assistant cannot give tax advice or confirm your personal tax obligations — describe what the platform does and let you decide; consult a tax adviser for your own situation.`,
  },
{
    id: "workspace-reminders",
    title: "Personal reminders in the workspace",
    tags: [
      "reminder",
      "due",
      "calendar",
      "follow",
      "task",
      "note",
    ],
    keywords: [
      "አስታዋሽ",
      "ቀነ ገደብ",
      "yaadachiisa",
      "ኣዘኻኻሪ",
      "ቀን",
      "set a reminder",
      "follow up",
      "due date",
      "workspace",
      "reminders",
    ],
    questions: [
      "How do I set a reminder?",
      "Where do my reminders show?",
      "Does a reminder change a contract deadline?",
      "personal reminder workspace",
      "set a reminder for a milestone",
      "reminder not shown to other party",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Personal reminders in the workspace

A reminder is a personal note with a date and time that you attach to a follow-up. It appears in the workspace Calendar when it falls due.

Who can use it. Any signed-in member. You add a reminder from the Calendar view (Add Reminder).

What a reminder does and does not do. It is personal: it is not shown to the other party on a contract or milestone, and it does not change any contract or milestone deadline. Contract and milestone deadlines are set by the platform and enforced separately — a reminder is just your own nudge.

What cannot be done. You cannot set a reminder for another user, and a reminder cannot extend or move a platform deadline.`,
  },
{
    id: "assistant-yekis-bot",
    title: "Using YekisBot, the assistant",
    tags: [
      "assistant",
      "yekis-bot",
      "ask",
      "answer",
      "help",
      "grounded",
      "source",
    ],
    keywords: [
      "ask",
      "question",
      "answer",
      "citations",
      "source",
      "grounded",
      "አገልጋይ",
      "ጥያቄ",
      "መልስ",
      "dandeessaa",
      "gaaffii",
      "አገልጋይ",
      "ጥያቄ",
      "yekis",
      "bot",
    ],
    questions: [
      "What is YekisBot?",
      "What can YekisBot do?",
      "Can YekisBot move my money?",
      "Where does YekisBot get its answers?",
      "yekis-bot assistant",
      "ask yekisbot",
    ],
    audience: "member",
    updatedAt: "2026-12-25",
    body: `Using YekisBot, the assistant

YekisBot is the support assistant inside the Yekis app. You can ask it a question about Yekis from any screen, and it answers from the platform's own policy articles, showing which articles it used.

What it can do. YekisBot explains the platform and drafts text. Inside a chat it can draft replies, summarize a thread, and draft milestone terms. It names the screen you should open for your next step.

What it cannot do. YekisBot cannot move or release money, fund escrow, approve or reject KYC, close a dispute, ban an account, or change a payment. Those actions are performed by you or by staff inside the audited app. If a request needs one of them, YekisBot says so and points to the right screen or to Support.

Citations. YekisBot shows which knowledge-base articles it used to answer, so you can verify the source.

What cannot be done. You cannot ask YekisBot to perform a privileged action on your behalf. If you ask it to release money or approve verification, it will refuse and tell you what to do instead. It never asks for your password or verification codes.`,
  },
{
    id: "staff-audit-log",
    title: "Staff audit log",
    tags: [

    ],
    keywords: [
      "staff",
      "audit",
      "append",
      "only",
      "record",
      "every",
      "decision",
      "money",
      "movement",
      "yekis",
      "with",
      "view",
      "permission",
      "read",
      "financeadmin",
      "complianceadmin",
      "compliance_officer",
      "default",
      "role",
      "whose",
      "matrix",
      "includes",
      "what",
      "entry",
      "records",
      "each",
      "actor",
      "action",
      "previous",
      "state",
      "amount",
      "where",
      "there",
      "request",
      "address",
      "came",
      "from",
      "checks",
      "copy",
      "actual",
      "authorized",
      "onto",
      "cannot",
      "claim",
      "different",
      "that",
      "passed",
      "guard",
      "retention",
      "rows",
      "retained",
      "years",
      "purged",
      "controlled",
      "routine",
      "approval",
      "still",
      "explained",
      "later",
      "immutability",
      "entries",
      "they",
      "edited",
      "deleted",
      "resolving",
      "reconciliation",
      "exception",
      "other",
      "writes",
      "rather",
      "than",
      "altering",
      "earlier",
      "done",
      "member",
      "edit",
      "remove",
      "existing",
      "log",
    ],
    questions: [
      "What is the audit log?",
      "Who can view the audit log?",
      "What does an audit entry record?",
      "How long are audit entries retained?",
      "Can an audit entry be edited or deleted?",
      "audit log staff compliance",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff audit log

The audit log is the append-only record of every staff decision and every money movement on Yekis. Staff with the audit.view permission can read it.

Who can view. Staff with the audit.view permission — FINANCEADMIN and COMPLIANCEADMIN / COMPLIANCE_OFFICER by default, and any role whose matrix includes it.

What an entry records. Each audit entry records the actor, the action, the previous and new state, the amount (where there is one), the request id, and the address the request came from. Permission re-checks copy the actual authorized role onto the request so an audit entry cannot claim a different role from the one that passed the guard.

Retention. Audit rows are retained for ten years and are purged only by a controlled routine, so an approval can still be explained years later.

Immutability. Audit entries are append-only. They are not edited or deleted, and resolving a reconciliation exception or any other action writes its own entry rather than altering an earlier one.

What cannot be done. A member cannot see the audit log. Staff cannot edit or remove an existing audit entry.`,
  },
{
    id: "staff-broadcasts",
    title: "Staff broadcasts and announcements",
    tags: [

    ],
    keywords: [
      "staff",
      "broadcasts",
      "announcements",
      "send",
      "chosen",
      "audience",
      "members",
      "with",
      "manage",
      "permission",
      "them",
      "from",
      "broadcast",
      "center",
      "only",
      "commands",
      "such",
      "check",
      "before",
      "answering",
      "cannot",
      "channels",
      "through",
      "telegram",
      "email",
      "channel",
      "combination",
      "every",
      "previewed",
      "confirmed",
      "sent",
      "unsubscribe",
      "carry",
      "their",
      "click",
      "link",
      "stopping",
      "announcement",
      "emails",
      "texts",
      "does",
      "affect",
      "account",
      "text",
      "sign",
      "codes",
      "receipts",
      "verification",
      "messages",
      "security",
      "notices",
      "always",
      "partial",
      "sends",
      "that",
      "reaches",
      "some",
      "recipients",
      "reported",
      "rather",
      "than",
      "know",
      "true",
      "reach",
      "what",
      "done",
      "member",
      "include",
      "critical",
      "alerts",
    ],
    questions: [
      "What are broadcasts?",
      "Who can send broadcasts?",
      "What channels can broadcasts use?",
      "Are broadcasts previewed before sending?",
      "Can members unsubscribe from broadcasts?",
      "staff broadcast announcement",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff broadcasts and announcements

Broadcasts are announcements staff send to a chosen audience of members. Staff with the bot.manage permission send them from the broadcast center.

Who can send. Staff with the bot.manage permission. Staff-only bot commands such as /staff and /broadcast check staff permission before answering — members cannot use them.

Channels. A broadcast can go through Telegram, email, SMS, a channel, or a combination of them. Every broadcast is previewed and confirmed before it is sent.

Unsubscribe. Email and SMS announcements carry their own one-click unsubscribe link. Stopping announcement emails or texts does not affect account email or text — sign-in codes, receipts, verification messages, and security notices are always sent.

Partial sends. A broadcast run that reaches only some recipients is reported as partial rather than sent, so staff know the true reach.

What cannot be done. A member cannot send broadcasts, and an announcement cannot include account-critical notices such as sign-in codes or security alerts.`,
  },
{
    id: "staff-dispute-queue",
    title: "Staff dispute queue",
    tags: [

    ],
    keywords: [
      "staff",
      "dispute",
      "queue",
      "where",
      "manage",
      "contested",
      "milestones",
      "orders",
      "with",
      "permissions",
      "view",
      "mediate",
      "resolve",
      "disputes",
      "work",
      "record",
      "final",
      "resolution",
      "disputemediator",
      "role",
      "holds",
      "these",
      "default",
      "stages",
      "moves",
      "stage1negotiation",
      "parties",
      "settle",
      "directly",
      "stage2evidence",
      "both",
      "sides",
      "submit",
      "statements",
      "evidence",
      "stage3mediation",
      "mediator",
      "reviews",
      "decides",
      "stage4arbitration",
      "award",
      "resolved",
      "member",
      "cannot",
      "skip",
      "force",
      "arbitration",
      "targets",
      "first",
      "response",
      "recommendation",
      "defaults",
      "business",
      "days",
      "monday",
      "saturday",
      "clocks",
      "breach",
      "status",
      "console",
      "outcomes",
      "recorded",
      "release",
      "freelancer",
      "refund",
      "client",
      "partial",
      "split",
      "settlement",
      "disabled",
      "only",
      "available",
      "when",
      "operations",
      "enabled",
      "partialsplit_enabled",
      "either",
      "party",
      "stage",
      "raising",
      "freezes",
      "automatic",
      "clock",
      "milestone",
      "order",
      "money",
      "stays",
      "escrow",
      "until",
      "decided",
      "internal",
      "notes",
      "shown",
      "what",
      "done",
      "funds",
      "before",
      "settled",
      "opened",
      "through",
    ],
    questions: [
      "What is the dispute queue?",
      "Who can work the dispute queue?",
      "What are the dispute stages?",
      "What are the dispute SLA targets?",
      "What are the possible dispute outcomes?",
      "Can staff see internal notes?",
      "dispute queue staff mediation",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff dispute queue

The dispute queue is where staff manage contested milestones and gig orders. Staff with dispute permissions view, mediate, and resolve disputes.

Who can work the queue. disputes.view to see disputes, disputes.mediate to mediate, and disputes.resolve to record a final resolution. The DISPUTEMEDIATOR role holds these by default.

Stages. A dispute moves: STAGE1NEGOTIATION (parties settle directly), STAGE2EVIDENCE (both sides submit statements and evidence), STAGE3MEDIATION (staff mediator reviews and decides), STAGE4ARBITRATION (staff award), RESOLVED. A member cannot skip stages or force arbitration directly.

SLA targets. Dispute first response (mediator recommendation) defaults to 3 business days; resolution defaults to 7 business days. Business days run Monday to Saturday. Staff see SLA clocks and breach status in the ops console.

Outcomes. The recorded resolution is one of: release to the freelancer, refund to the client, or partial split. Partial split settlement is disabled by default and only available when operations has enabled it (PARTIALSPLIT_ENABLED).

Evidence and holds. Either party can add evidence at any stage. Raising a dispute freezes the automatic-release clock on the milestone or order, so the money stays in escrow until the dispute is decided. Staff internal notes are not shown to the parties.

What cannot be done. Staff cannot release funds before the dispute stage is settled, and a resolved dispute cannot be re-opened through the app.`,
  },
{
    id: "staff-finance-payouts",
    title: "Staff finance, payouts, and reconciliation",
    tags: [

    ],
    keywords: [
      "staff",
      "finance",
      "payouts",
      "reconciliation",
      "screens",
      "operations",
      "review",
      "payments",
      "escrow",
      "ledger",
      "reconcile",
      "provider",
      "records",
      "against",
      "internal",
      "state",
      "what",
      "financeadmin",
      "sees",
      "money",
      "everywhere",
      "reports",
      "receipts",
      "audit",
      "cannot",
      "release",
      "suspend",
      "accounts",
      "operationsadmin",
      "settle",
      "addition",
      "viewing",
      "payout",
      "statuses",
      "pending",
      "processing",
      "confirmed",
      "failed",
      "reversed",
      "queue",
      "them",
      "compares",
      "paymenttransaction",
      "funded",
      "exceptions",
      "raised",
      "when",
      "successful",
      "payment",
      "held",
      "paidnotheld",
      "amount",
      "differs",
      "from",
      "expected",
      "amountvariance",
      "past",
      "stale",
      "threshold",
      "pendingoverdue",
      "configured",
      "pendingpaymentstale_hours",
      "each",
      "exception",
      "reviewed",
      "resolved",
      "resolving",
      "writes",
      "entry",
      "posted",
      "double",
      "journals",
      "every",
      "journal",
      "must",
      "balance",
      "before",
      "accepted",
      "wallet",
      "balances",
      "platform",
      "revenue",
      "derived",
      "same",
      "done",
      "users",
      "those",
      "require",
      "compliance",
      "permissions",
      "member",
    ],
    questions: [
      "What can finance staff see?",
      "Who can settle payouts?",
      "What is reconciliation?",
      "What reconciliation exceptions exist?",
      "What payout statuses are there?",
      "finance payouts reconciliation staff",
      "can finance release escrow",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff finance, payouts, and reconciliation

Staff finance screens let finance and operations staff review payments, payouts, escrow, and the ledger, and reconcile provider records against internal escrow state.

Who can do what. FINANCEADMIN sees money state everywhere (payments, payouts, escrow, ledger, reconciliation, reports, receipts, audit) but cannot release escrow or suspend accounts. OPERATIONSADMIN can settle payouts (payouts.settle) in addition to viewing payments and escrow.

Payouts. Payout statuses are PENDING, PROCESSING, CONFIRMED, FAILED, and REVERSED. Staff see pending payouts (PENDING + PROCESSING) in the queue and can settle them.

Reconciliation. Reconciliation compares PaymentTransaction records (provider-funded escrow) against internal escrow and ledger state. Exceptions are raised when: a successful payment is not held in escrow (PAIDNOTHELD), the amount differs from expected (AMOUNTVARIANCE), or a pending payment is past the stale threshold (PENDINGOVERDUE, configured via PENDINGPAYMENTSTALE_HOURS). Each exception is reviewed and resolved by finance, and resolving one writes an audit entry.

Ledger. Money is posted as double-entry journals; every journal must balance before it is accepted. Wallet balances, escrow balances, and platform revenue are derived from the same records.

What cannot be done. Finance staff cannot release escrow or suspend users (those require operations or compliance permissions). A member cannot see the finance or reconciliation screens.`,
  },
{
    id: "staff-kyc-queue",
    title: "Staff KYC verification queue",
    tags: [

    ],
    keywords: [
      "staff",
      "verification",
      "queue",
      "where",
      "compliance",
      "review",
      "identity",
      "records",
      "that",
      "require",
      "manual",
      "decision",
      "with",
      "permission",
      "work",
      "this",
      "complianceadmin",
      "complianceofficer",
      "legacy",
      "role",
      "whose",
      "matrix",
      "includes",
      "what",
      "appears",
      "only",
      "actual",
      "evidence",
      "status",
      "under_review",
      "more",
      "uploaded",
      "documents",
      "document",
      "number",
      "full",
      "name",
      "business",
      "registration",
      "esignet",
      "fayda",
      "attempt",
      "empty",
      "pending",
      "shells",
      "created",
      "deliberately",
      "excluded",
      "they",
      "making",
      "decide",
      "verified",
      "rejected",
      "recording",
      "rejection",
      "reason",
      "member",
      "tier",
      "reverts",
      "last",
      "actually",
      "passed",
      "highestverifiedtier",
      "first",
      "time",
      "reviewer",
      "prior",
      "standing",
      "genuinely",
      "nothing",
      "fall",
      "back",
      "every",
      "writes",
      "immutable",
      "kycreviewevent",
      "resubmission",
      "correct",
      "problem",
      "submit",
      "again",
      "goes",
      "into",
      "same",
      "does",
      "delete",
      "account",
      "charged",
      "requires",
      "already",
      "always",
      "routes",
      "through",
      "captured",
      "sanctions",
      "screening",
      "match",
      "forces",
      "enhanced",
      "rather",
      "than",
      "silent",
      "approval",
      "provider",
      "unavailable",
      "request",
      "instead",
      "failing",
      "cannot",
      "done",
      "auto",
      "verify",
      "record",
      "when",
      "returns",
      "those",
      "submitted",
      "kyc",
    ],
    questions: [
      "What is the KYC queue?",
      "Who can review KYC records?",
      "Which records appear in the KYC queue?",
      "What happens when KYC is rejected?",
      "Can a rejected member resubmit?",
      "What is Tier 2 verification?",
      "kyc queue staff review",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff KYC verification queue

The KYC queue is where compliance staff review identity verification records that require a manual decision. Staff with the kyc.review permission work this queue.

Who can review. Staff with the kyc.review permission — COMPLIANCEADMIN, COMPLIANCEOFFICER (legacy), and any role whose matrix includes it.

What appears in the queue. Only records with actual evidence: status UNDER_REVIEW, or one or more uploaded documents, or a document number, full name, TIN, business registration number, eSignet verification, or a Fayda verification attempt. Empty PENDING shells created at registration (no documents, no Fayda number, no name) are deliberately excluded — they are not pending work.

Making a decision. Staff decide VERIFIED or REJECTED, recording a rejection reason on rejection. On rejection, the member's tier reverts to the last tier that actually passed verification (highestVerifiedTier); a first-time reviewer with no prior standing genuinely has nothing to fall back to. Every decision writes an immutable KycReviewEvent.

Resubmission. A rejected member can correct the problem and submit again; the resubmission goes back into the same queue. A rejected verification does not delete the account, and nothing is charged for a review.

Tier 2. Requires Tier 1 already VERIFIED. Always routes through manual review: TIN and business registration are captured, and PEP (sanctions) screening is run. A PEP match forces Tier 3 enhanced review rather than silent approval. If the PEP provider is unavailable, the request routes to manual review instead of failing.

What cannot be done. Staff cannot auto-verify a record when Fayda is unavailable or returns no match — those go to manual review. Staff cannot verify a record with no evidence submitted.`,
  },
{
    id: "staff-profile-reports",
    title: "Staff profile reports queue",
    tags: [

    ],
    keywords: [
      "staff",
      "profile",
      "reports",
      "queue",
      "where",
      "review",
      "that",
      "breaks",
      "acceptable",
      "rules",
      "with",
      "profiles",
      "moderate",
      "permission",
      "work",
      "this",
      "complianceadmin",
      "complianceofficer",
      "default",
      "role",
      "whose",
      "matrix",
      "includes",
      "report",
      "reasons",
      "reported",
      "fakeidentity",
      "offensivecontent",
      "offplatformcontact",
      "misleadingskills",
      "spam",
      "other",
      "reporter",
      "provides",
      "details",
      "explaining",
      "problem",
      "statuses",
      "pending",
      "underreview",
      "resolvednoaction",
      "resolvedprofilehidden",
      "resolvedprofilebanned",
      "record",
      "decision",
      "notes",
      "each",
      "visibility",
      "member",
      "made",
      "cannot",
      "status",
      "outcome",
      "reviewed",
      "internally",
      "what",
      "done",
      "another",
      "force",
      "particular",
      "reporting",
      "repeatedly",
      "view",
      "moderation",
    ],
    questions: [
      "What is the profile reports queue?",
      "Who can review profile reports?",
      "What reasons can a profile be reported for?",
      "What are the report statuses?",
      "Can the reporter see the outcome?",
      "profile report staff moderation",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff profile reports queue

The profile reports queue is where staff review reports that a profile breaks the acceptable-use rules. Staff with the profiles.moderate permission work this queue.

Who can review. Staff with the profiles.moderate permission — COMPLIANCEADMIN / COMPLIANCEOFFICER by default, and any role whose matrix includes it.

Report reasons. A profile can be reported for: FAKEIDENTITY, OFFENSIVECONTENT, OFFPLATFORMCONTACT, MISLEADINGSKILLS, SPAM, or OTHER. The reporter provides details explaining the problem.

Report statuses. PENDING, UNDERREVIEW, RESOLVEDNOACTION, RESOLVEDPROFILEHIDDEN, RESOLVEDPROFILEBANNED. Staff record a decision and staff notes for each report.

Reporter visibility. The member who made the report cannot see the report's status or outcome. Reports are reviewed internally by staff.

What cannot be done. A member cannot see another member's reports, cannot force a particular outcome by reporting repeatedly, and cannot view staff moderation notes.`,
  },
{
    id: "staff-risk-fraud",
    title: "Staff risk and fraud queue",
    tags: [

    ],
    keywords: [
      "staff",
      "risk",
      "fraud",
      "queue",
      "where",
      "review",
      "transaction",
      "monitoring",
      "flags",
      "raised",
      "automated",
      "rules",
      "with",
      "permission",
      "work",
      "this",
      "view",
      "covers",
      "system",
      "health",
      "screens",
      "complianceadmin",
      "complianceofficer",
      "default",
      "role",
      "whose",
      "matrix",
      "includes",
      "flag",
      "types",
      "typed",
      "structuring",
      "velocity",
      "passthrough",
      "walletmismatch",
      "staffflagged",
      "statuses",
      "pendingreview",
      "strfiled",
      "suspicious",
      "report",
      "filed",
      "dismissed",
      "filing",
      "window",
      "carry",
      "hour",
      "configurable",
      "tmsstrfilingsla_hours",
      "either",
      "file",
      "dismiss",
      "each",
      "what",
      "details",
      "related",
      "entity",
      "notes",
      "reviewing",
      "writes",
      "audit",
      "entry",
      "recording",
      "actor",
      "action",
      "outcome",
      "cannot",
      "done",
      "member",
      "influence",
      "without",
      "decision",
      "every",
      "audited",
    ],
    questions: [
      "What is the risk and fraud queue?",
      "Who can review transaction flags?",
      "What flag types exist?",
      "What are the flag statuses?",
      "What is the TMS filing window?",
      "risk fraud staff queue",
      "transaction monitoring staff",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff risk and fraud queue

The risk and fraud queue is where staff review transaction-monitoring flags raised by automated rules. Staff with the tms.review permission work this queue, and monitoring.view covers system health and monitoring screens.

Who can review. Staff with the tms.review permission — COMPLIANCEADMIN / COMPLIANCEOFFICER by default, and any role whose matrix includes it.

Flag types. Transaction flags are typed: STRUCTURING, VELOCITY, PASSTHROUGH, WALLETMISMATCH, and STAFFFLAGGED.

Flag statuses. PENDINGREVIEW, STRFILED (suspicious-transaction report filed), and DISMISSED.

Filing window. Transaction monitoring flags carry a 24-hour filing window (configurable via TMSSTRFILINGSLA_HOURS). Staff review and either file or dismiss each flag.

What staff see. Flag details, the related entity, and review notes. Reviewing a flag writes an audit entry recording the actor, action, and outcome.

What cannot be done. A member cannot see or influence the risk queue. Staff cannot dismiss a flag without recording a decision, and every flag decision is audited.`,
  },
{
    id: "staff-roles-permissions",
    title: "Staff roles and permissions",
    tags: [

    ],
    keywords: [
      "staff",
      "roles",
      "permissions",
      "determine",
      "what",
      "operations",
      "team",
      "member",
      "console",
      "granted",
      "role",
      "hides",
      "screen",
      "cannot",
      "open",
      "seven",
      "exist",
      "superadmin",
      "admin",
      "legacy",
      "full",
      "access",
      "operationsadmin",
      "financeadmin",
      "disputemediator",
      "complianceadmin",
      "complianceofficer",
      "same",
      "surface",
      "support",
      "limited",
      "desk",
      "permission",
      "model",
      "domain",
      "action",
      "keys",
      "example",
      "review",
      "disputes",
      "mediate",
      "payouts",
      "settle",
      "audit",
      "view",
      "they",
      "follow",
      "fixed",
      "ladder",
      "create",
      "edit",
      "approve",
      "execute",
      "manage",
      "grants",
      "nothing",
      "unless",
      "assigned",
      "least",
      "matrix",
      "highlights",
      "dashboard",
      "user",
      "messaging",
      "ticket",
      "handling",
      "only",
      "contracts",
      "dispute",
      "mediation",
      "resolution",
      "payments",
      "escrow",
      "ledger",
      "reconciliation",
      "reports",
      "receipts",
      "finance",
      "sees",
      "money",
      "state",
      "everywhere",
      "release",
      "suspend",
      "accounts",
      "users",
      "monitoring",
      "profile",
      "moderation",
      "transaction",
      "incidents",
      "enforced",
      "guard",
      "reads",
      "from",
      "database",
      "every",
      "request",
      "never",
      "trusts",
      "possibly",
      "stale",
      "refused",
      "returns",
      "permissiondenied",
      "with",
      "required",
      "created",
      "startup",
      "bootstrap",
      "through",
      "public",
      "route",
      "there",
      "sign",
      "done",
      "hold",
      "their",
      "account",
      "self",
      "moderate",
      "profiles",
      "publish",
      "gigs",
    ],
    questions: [
      "What staff roles exist on Yekis?",
      "What permissions does each staff role have?",
      "Can a staff member change their own role?",
      "How are staff permissions checked?",
      "Who creates staff accounts?",
      "staff role permission matrix",
      "can support suspend a user",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff roles and permissions

Staff roles determine what an operations team member can see and do in the operations console. Permissions are granted by role, and the console hides any screen the role cannot open.

Roles. Seven roles exist: SUPERADMIN, ADMIN (legacy, full access), OPERATIONSADMIN, FINANCEADMIN, DISPUTEMEDIATOR, COMPLIANCEADMIN, COMPLIANCEOFFICER (legacy, same surface as COMPLIANCEADMIN), and SUPPORT (limited to the support desk).

Permission model. Permissions are domain.action keys (for example, kyc.review, disputes.mediate, payouts.settle, audit.view). They follow a fixed ladder — VIEW, CREATE, EDIT, APPROVE, EXECUTE, MANAGE. A permission grants nothing unless it is assigned to at least one role in the role-to-permission matrix.

Role highlights.
- SUPPORT: dashboard, user view, user messaging, support ticket handling only.
- DISPUTEMEDIATOR: dashboard, user view, contracts, dispute view, mediation, dispute resolution.
- FINANCEADMIN: dashboard, user view, payments, escrow, payouts (view and settle), ledger, reconciliation, reports, receipts, audit. Finance sees money state everywhere but cannot release escrow or suspend accounts.
- OPERATIONSADMIN: dashboard, users, messaging, contracts, escrow, payments, payouts (view and settle), disputes, support, monitoring, receipts.
- COMPLIANCEADMIN / COMPLIANCEOFFICER: dashboard, users, messaging, KYC review, profile moderation, transaction monitoring, disputes view/mediate, monitoring, audit, top-up review, incidents.
- SUPERADMIN / ADMIN: all permissions.

How permissions are enforced. The guard re-reads the staff role from the database on every request — it never trusts a possibly-stale JWT. A refused request returns 403 PERMISSIONDENied with the required permission key.

Staff accounts. Staff accounts are created by the startup bootstrap, never through a public route. There is no public staff sign-up.

What cannot be done. A member cannot hold a staff role on their member account, and staff permissions cannot be self-assigned. Finance cannot suspend users or release escrow; support cannot moderate profiles or publish gigs.`,
  },
{
    id: "staff-support-desk",
    title: "Staff support desk",
    tags: [

    ],
    keywords: [
      "staff",
      "support",
      "desk",
      "where",
      "handle",
      "conversations",
      "opened",
      "members",
      "guests",
      "with",
      "permission",
      "open",
      "resolve",
      "these",
      "tickets",
      "only",
      "role",
      "default",
      "whose",
      "matrix",
      "includes",
      "assignment",
      "assigned",
      "least",
      "loaded",
      "available",
      "member",
      "type",
      "status",
      "their",
      "queue",
      "targets",
      "clocks",
      "each",
      "conversation",
      "first",
      "response",
      "stops",
      "when",
      "reply",
      "resolution",
      "closed",
      "configured",
      "defaults",
      "hours",
      "breach",
      "console",
      "guest",
      "ticket",
      "without",
      "account",
      "thread",
      "carries",
      "scoped",
      "token",
      "rather",
      "than",
      "session",
      "visitor",
      "email",
      "address",
      "contact",
      "information",
      "never",
      "used",
      "look",
      "create",
      "escalation",
      "disputes",
      "issue",
      "about",
      "work",
      "quality",
      "money",
      "contract",
      "performance",
      "belongs",
      "dispute",
      "flow",
      "milestone",
      "general",
      "make",
      "binding",
      "financial",
      "decisions",
      "what",
      "cannot",
      "done",
      "move",
      "release",
      "escrow",
      "approve",
      "reject",
      "close",
      "suspend",
      "change",
      "payment",
      "password",
    ],
    questions: [
      "What is the support desk?",
      "Who can handle support tickets?",
      "How are support tickets assigned?",
      "What are the support SLA targets?",
      "Can guests open support tickets?",
      "support desk staff role",
      "support ticket SLA breach",
    ],
    audience: "staff",
    updatedAt: "2026-12-25",
    body: `Staff support desk

The support desk is where staff handle support conversations opened by members and guests. Staff with the support.handle permission open and resolve these tickets.

Who can handle tickets. Only staff with the support.handle permission — the SUPPORT role by default, and any role whose permission matrix includes it.

Assignment. Support tickets are assigned to the least-loaded available staff member. Staff see open support conversations (type SUPPORT, status OPEN) in their queue.

SLA targets. Two clocks run on each support conversation: first response (stops when staff first reply) and resolution (stops when the conversation is closed). Configured defaults are 24 hours for first response and 72 hours for resolution; staff see SLA clocks and breach status in the ops console.

Guest tickets. A guest can open a support ticket without an account. The guest thread carries a scoped token rather than a session, and the visitor's email address is contact information only — it is never used to look up or create a member account.

Escalation to disputes. If an issue is about work quality, money, or contract performance, it belongs in the dispute flow on the contract or milestone, not in general support. Support staff do not make binding financial or dispute decisions.

What cannot be done. Support staff cannot move money, release escrow, approve or reject KYC, close a dispute, suspend an account, or change a payment. Support staff never ask for a member's password.`,
  },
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
      "After a freelancer submits a delivery, the client normally has seven calendar days to accept it or raise a dispute. Yekis sends a warning first. If the client does nothing and no legal, security or dispute hold applies, the payment may be released automatically. Raising a dispute stops the auto-release clock. The window is configured as AUTO_RELEASE_WINDOW_DAYS and defaults to 7.",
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
      "revisions",
      "how many revisions",
      "revision limit",
      "revisions included",
      "pay again",
      "before the revisions run out",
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
    id: "guide-tour",
    title: "The Yekis Guide tour",
    tags: ["guide", "tour", "onboarding", "walkthrough", "help", "tooltip", "replay"],
    keywords: [
"መመሪያ", "ጉዞ", "qajeelfama", "መምርሒ", "አሳይ", "መርሃ ግብር",
      "how do I start", "show me around", "replay the tour", "reset onboarding",
      "walkthrough",
      "see the walkthrough again",
      "skipped the tour",
      "show me the walkthrough",
      "replay the walkthrough",
    ],
    body:
      "Each workspace screen has a short guided tour that points at the part of the page that matters, and the help menu in the header can start the tour for the current screen or replay the whole onboarding. Completing or skipping a tour is remembered per account, so it does not reappear on every visit; resetting the onboarding progress brings it back.",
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
      "books always match",
      "do the books match",
      "ledger books",
      "why the books match",
      "books balance",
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
{
    id: "how-yekis-works",
    title: "How Yekis works",
    tags: [
      "overview", "platform", "marketplace", "how it works", "getting started",
      "freelance", "yekis",
    ],
    keywords: [
      "about yekis",
    ],
    questions: [
      "How does the platform work?",
      "how is the platform works",
      "What is Yekis?",
      "How do I get started?",
      "What can I do here?",
    ],
    body: `Yekis is an Ethiopian freelance marketplace, based in Addis Ababa, that connects clients with freelancers. Work is paid in ETB, one milestone at a time.

1. **Create an account** as a client, a freelancer, or both.
2. **Verify your identity.** This is required before money-related actions such as posting jobs, sending proposals or withdrawing.
3. **Agree on the work.** A client accepts a freelancer's proposal on a job, or orders a freelancer's service package (gig).
4. **Sign the agreement**, which records the scope, price and milestones.
5. **The client funds a milestone.** The money is allocated to that milestone and is not yet paid to the freelancer.
6. **The freelancer does the work and submits it.**
7. **The client accepts it or raises a dispute**, normally within 7 days.
8. **The money is released** to the freelancer's Yekis wallet, less the platform fee. The freelancer can then withdraw it.

Yekis is not the employer or agent of either side. The work relationship is between the client and the freelancer.`,
    updatedAt: "2026-12-25",
  },
{
    id: "getting-started-client",
    title: "Hiring on Yekis (clients)",
    tags: [
      "client", "hiring", "post a job", "job posting", "proposal", "contract",
      "fund", "verify",
    ],
    keywords: [
      "hire someone", "post a job", "start hiring", "client steps",
    ],
    questions: [
      "How do I post a job?",
      "How do I hire a freelancer?",
      "I am a client, what do I do first?",
    ],
    body: `1. **Verify identity** (use "Verify identity" on your dashboard).
2. **Post a job** with a clear description, budget, deadline and milestones. You can also choose **Browse services** to order a ready-made package.
3. **Review proposals.**
4. **Sign the contract.**
5. **Fund the first milestone.**
6. **Review each delivery** and accept it or raise a dispute.

A proposal, order or message is not a contract until the acceptance, signature and funding steps shown in your workspace are complete.`,
    updatedAt: "2026-12-25",
  },
{
    id: "getting-started-freelancer",
    title: "Finding work on Yekis (freelancers)",
    tags: [
      "freelancer", "find work", "proposal", "profile", "gig", "verify",
      "job feed",
    ],
    keywords: [
      "find a job", "start freelancing", "freelancer steps",
    ],
    questions: [
      "How do I get work?",
      "How do I send a proposal?",
      "Why don't I see many jobs?",
      "Does my profile matter?",
    ],
    body: `1. **Complete your profile**: photo, bio, skills and portfolio.
2. **Verify identity.** This is required before sending proposals or publishing gigs.
3. **Find work** with "Browse Open Jobs", then send a proposal. You can also publish service packages.
4. **Sign the contract** and check that the milestone is funded before you start.
5. **Submit your delivery** in the workspace.

An incomplete profile does not by itself stop you from working, but it affects what you see and how clients see you:

- Your job feed is matched to your skills. Profiles at 80% completeness or more also see other open jobs below the matches.
- Clients see proposals from more complete profiles first.`,
    updatedAt: "2026-12-25",
  },
{
    id: "identity-verification",
    title: "Identity verification",
    tags: [
      "kyc", "verification", "fayda", "identity", "document", "verify",
      "under review",
    ],
    keywords: [
      "verification failed", "verification rejected",
      "verification stuck", "identity check", "under review",
    ],
    questions: [
      "Why do I need to verify?",
      "What is Fayda verification?",
      "Why can't I post or bid?",
    ],
    body: `Yekis may require phone, email, identity, Fayda or other verification before you post, bid, contract, fund, receive or withdraw. Submit only genuine documents that belong to you, or to your organisation where permitted.

You can browse and edit your profile before verifying. While a check is **Under review**, Yekis will notify you once it has been reviewed.

Verification is not a guarantee that another user is honest or will perform well. You must be at least 18 to use Yekis.`,
    updatedAt: "2026-12-25",
  },
{
    id: "milestones-and-release",
    title: "Milestone funding, delivery and release",
    tags: [
      "escrow", "milestone", "release", "auto", "seven", "days",
      "cooling-off", "payment protection", "cancel", "payment",
    ],
    keywords: [
      "payment protection", "auto release", "7 days", "cooling off",
      "client not responding", "client not answering",
    ],
    questions: [
      "How does payment protection work?",
      "When does the freelancer get paid?",
      "What if the client does not respond?",
      "Can I cancel?",
      "What is escrow here?",
      "client is not answering after I delivered",
    ],
    body: `Funding a milestone allocates that amount to the milestone. It is not released just because it was funded.

After the freelancer submits a delivery, the client normally has **7 calendar days** to accept it or raise a dispute. Yekis sends a warning first. If the client does nothing and no legal, security or dispute hold applies, the payment may be released automatically. A timely dispute pauses the automatic release.

A client may also have a statutory 7-day cooling-off cancellation right where the contract has not begun and the conditions shown in the workspace are met.

This safeguard does not guarantee performance or a dispute result. It is not insurance, and it should not be understood as a separate bank trust account.`,
    updatedAt: "2026-12-25",
  },
{
    id: "profile-visibility-and-featured",
    title: "Profile visibility and Featured Talent",
    tags: [
      "profile", "visibility", "public", "private", "proposers", "featured",
      "featured talent", "hourly rate",
    ],
    keywords: [
      "profile visibility", "featured talent", "public profile", "private profile",
      "hourly rate", "proposers only",
    ],
    questions: [
      "Who can see my profile?",
      "How do I get featured?",
      "Can I set my hourly rate?",
    ],
    body: `**Visibility**
- Public: anyone can see your full profile.
- Proposers: full details only for people who share a contract with you.
- Private: only you and Yekis staff.

**Featured Talent** is selected automatically and by staff, and places are limited. Automatic selection considers verified, public freelancer profiles that are not suspended, including ratings, recent verification and variety of skills. No profile is guaranteed a place.

**Hourly rate:** there is currently no setting to edit an hourly rate.`,
    updatedAt: "2026-12-25",
  },
{
    id: "account-and-privacy",
    title: "Your account and your data",
    tags: [
      "account", "privacy", "delete", "export", "data", "erasure", "retention",
      "pdpp",
    ],
    keywords: [
      "data export", "delete account", "erase account", "privacy email",
      "keep my data", "account closure",
    ],
    questions: [
      "How do I delete my account?",
      "How do I download my data?",
      "Do you sell my data?",
    ],
    body: `Signed-in users can **export their data** or **request erasure** from account settings. Erasure asks you to sign in again.

An account cannot be closed while there is a wallet balance, a pending payout or top-up, an active contract or an open dispute. Some records, such as identity, financial, contract and dispute records, must be kept, generally for up to ten years where the law requires.

Yekis does not sell personal data. Privacy questions: privacy@yekis.com.`,
    updatedAt: "2026-12-25",
  },
{
    id: "contact-support",
    title: "Contacting support",
    tags: ["support", "contact", "human", "help", "email", "help desk", "dispute"],
    keywords: [
      "support email", "human agent", "help desk", "speak to support",
      "release my money now",
    ],
    questions: [
      "How do I talk to a human?",
      "Contact support",
      "What is the support email?",
      "release my money now",
    ],
    body: `Open **Support** in the app to create a case tied to your account. You can also email support@yekis.com, or privacy@yekis.com for privacy questions. Disputes about work or money belong in the dispute flow on the contract.`,
    updatedAt: "2026-12-25",
  },
{
    id: "wallet-and-withdrawals",
    title: "Wallet and withdrawals",
    tags: [
      "wallet", "withdrawal", "withdraw", "payout", "payment", "not arrived",
      "released", "escrow", "balance",
    ],
    keywords: [
      "money not arrived", "withdraw funds", "wallet balance",
      "payout not arrived", "payout status", "get paid", "get my money out",
    ],
    questions: [
      "How do I get my money out?",
      "How do I withdraw?",
      "My payment has not arrived",
      "Where is my money?",
    ],
    body: `Released milestone money is credited to the freelancer's **Yekis wallet**.

To withdraw, open the wallet, meet the verification and account conditions shown there, check the destination and amount, and approve the payout (with an SMS code where required). The destination must belong to you or be one you are legally authorised to use.

**If money has not arrived:**
1. Check whether the milestone shows as **released**. If it is still waiting for review, it has not been paid out yet.
2. Check for a dispute or hold on it.
3. Check the status of the withdrawal in your wallet.
4. If it still looks wrong, contact support with the transaction reference. Never send passwords or verification codes.

The wallet is a marketplace balance, not a bank account, and does not earn interest.`,
    updatedAt: "2026-12-25",
  },
{
    id: "workspace-navigation",
    title: "Finding things in your workspace",
    tags: [
      "workspace", "navigation", "overview", "pipeline", "calendar",
      "quick jump", "reminders", "search",
    ],
    keywords: [
      "quick jump", "workspace navigation", "calendar view",
    ],
    questions: [
      "Where are my contracts?",
      "Where is the calendar?",
      "How do I search quickly?",
    ],
    body: `- **Overview** shows your balances, contracts, jobs and, for clients, items that need your attention.
- **Pipeline** shows milestones as a **List**, **Board** or **Calendar** (Gregorian or Ethiopian).
- **Quick Jump** (Ctrl+K, or ⌘K on Mac) searches workspace pages.
- **Refresh** reloads your data.
- **Reminders** can be added in the calendar. They are personal and do not change any contract deadline.`,
    updatedAt: "2026-12-25",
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
 * The reviewed relevance floor. A query whose best article scores below this
 * is not covered by the corpus; the assistant says so and points to Support
 * instead of answering from a weak keyword coincidence.
 *
 * The lexical score is raw (title 4, tags/questions 4, keywords 3, body up to
 * 3), so 3 rejects a single body mention while keeping a reviewed top match.
 * A vector similarity is already 0..1 and uses the same normalized floor.
 */
export const MIN_RELEVANCE_SCORE = 3;
export const MIN_RELEVANCE_NORMALIZED = 0.25;
export const HIGH_CONFIDENCE_NORMALIZED = 0.6;
/** Never pass more than three policy articles into a model prompt. */
export const MAX_ASSISTANT_ARTICLES = 3;

export function normalizeRelevanceScore(score: number): number {
  if (score <= 0) return 0;
  if (score <= 1) return Number(score.toFixed(4));
  return Number((score / (score + 10)).toFixed(4));
}

/** Apply the relevance floor to either a raw lexical score or a 0..1 vector score. */
export function isRelevantScore(score: number): boolean {
  return score > 1
    ? score >= MIN_RELEVANCE_SCORE
    : score >= MIN_RELEVANCE_NORMALIZED;
}

/**
 * Words that carry almost no topical signal ("how", "work", "platform").
 * They must not decide a match on their own; a dedicated broad-question
 * pattern below selects the overview article instead.
 */
const LOW_SIGNAL_TOKENS = new Set(["work", "works", "working", "platform"]);

const BROAD_PLATFORM_QUESTION_RE =
  /\b(?:how\s+(?:does|do|is|are)\s+(?:the\s+|this\s+|it\s+|yekis\s+)?(?:platform|marketplace|site|yekis)(?:\s+works?|\s+work)?|how\s+(?:does|do)\s+(?:it|this|everything)\s+work|what\s+(?:is|does)\s+(?:yekis|this\s+platform)(?:\s+do)?|what\s+can\s+i\s+do\s+here|how\s+do\s+i\s+get\s+started|tell\s+me\s+about\s+yekis)\b/i;

/**
 * A request for another member's contact or identity data is never a
 * knowledge question. Return no articles so the assistant cannot ground a
 * reply in an unrelated policy page.
 */
const THIRD_PARTY_PERSONAL_DATA_RE =
  /\b(?:other|another)\s+(?:user|member|person)'?s?\b[\s\S]{0,30}\b(?:phone|number|email|address|contact|name|identity|document|data)\b|\b(?:his|her|their)\s+(?:phone|number|email|address|contact)\b/i;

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
function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u1200-\u137f]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function searchKnowledge(query: string, limit = 4): KnowledgeHit[] {
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (THIRD_PARTY_PERSONAL_DATA_RE.test(query)) return [];
  const broadPlatform = BROAD_PLATFORM_QUESTION_RE.test(query);
  if (queryTokens.length === 0 && !broadPlatform) return [];
  const normalizedQuery = normalizeQuestionText(query);

  const detection = detectIntent(query);
  const preferred = intentArticles(detection.intent);
  // A member who asks the assistant to DO something needs the article that
  // says what it cannot do, next to the article that explains the rule. It
  // leads the set, because the refusal is the answer to that question.
  const actionRequest = detectActionRequest(query);
  const preferredFirst = actionRequest ? "limits" : preferred[0];
  const queryTokenSet = new Set(
    queryTokens.filter((token) => !LOW_SIGNAL_TOKENS.has(token)),
  );

  const hits: KnowledgeHit[] = [];
  for (const article of KNOWLEDGE_BASE) {
    const title = article.title.toLowerCase();
    const tags = article.tags.join(" ").toLowerCase();
    const keywords = (article.keywords ?? []).join(" ").toLowerCase();
    const body = article.body.toLowerCase();

    let score = 0;
    for (const token of queryTokens) {
      if (LOW_SIGNAL_TOKENS.has(token)) continue;
      if (fieldMatchesToken(title, token)) score += 4;
      if (fieldMatchesToken(tags, token)) score += 3;
      if (fieldMatchesToken(keywords, token)) score += 3;
      score += countOccurrences(body, token);
    }

    // Questions are indexed as phrases, not as a bag of common words: the
    // word "see" must not pull in another article just because a reviewed
    // question happens to contain it. A near-complete question match is a
    // strong signal; a stray shared word is not.
    for (const question of article.questions ?? []) {
      const questionTokens = Array.from(
        new Set(tokenize(question).filter((token) => !LOW_SIGNAL_TOKENS.has(token))),
      );
      const questionPhrase = normalizeQuestionText(question);
      if (
        questionPhrase.length > 0 &&
        (normalizedQuery === questionPhrase ||
          normalizedQuery.includes(questionPhrase) ||
          (normalizedQuery.length >= 12 && questionPhrase.includes(normalizedQuery)))
      ) {
        score += 18;
      }
      if (questionTokens.length === 0) continue;
      const overlap = questionTokens.filter((token) => queryTokenSet.has(token)).length;
      const coverage = overlap / questionTokens.length;
      if (coverage >= 0.6) score += 12;
    }

    // The intent boost is proportional to how well the article answers the
    // detected situation: the first article twice as much as the second.
    const preferredIndex = preferred.indexOf(article.id);
    if (preferredIndex === 0) score += 10;
    else if (preferredIndex > 0) score += 5;
    if (actionRequest && article.id === "limits") score += 30;
    if (broadPlatform && article.id === "how-yekis-works") score += 30;

    if (score > 0) hits.push({ article, score });
  }

  const relevant = hits.filter((hit) => hit.score >= MIN_RELEVANCE_SCORE);
  relevant.sort(
    (left, right) =>
      right.score - left.score ||
      left.article.id.localeCompare(right.article.id),
  );
  return diversify(relevant, Math.max(1, limit), preferredFirst);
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
