// === IMPORTS ===
import {
  HIGH_CONFIDENCE_NORMALIZED,
  articleById,
  normalizeRelevanceScore,
  type KnowledgeHit,
} from "./knowledge.js";
import type { AssistantIntent } from "./intent.js";
import { toPlainText } from "./plainText.js";
import type {
  AssistantActionType,
  AssistantAnswerResponse,
  AssistantCitation,
  AssistantQuestion,
} from "./types.js";

/** Citation with provenance metadata when the hit came from a managed document. */
export function citationForHit(hit: KnowledgeHit): AssistantCitation {
  const article = hit.article;
  return {
    id: article.id,
    title: article.title,
    ...(article.sourceType ? { sourceType: article.sourceType } : {}),
    ...(article.sourceRef ? { sourceRef: article.sourceRef } : {}),
    ...(article.contentHash
      ? { version: article.contentHash.slice(0, 16) }
      : {}),
    ...(article.updatedAt ? { updatedAt: article.updatedAt } : {}),
  };
}

/**
 * The deterministic answer.
 *
 * WHY THIS EXISTS
 * The assistant is an enhancement, not a dependency — but that rule used to
 * mean "with no provider configured, the assistant says nothing". That is a
 * waste of a corpus the platform already owns. A member who asks "what are
 * the fees?" deserves an answer whether or not a model is configured.
 *
 * So the platform answers from its own policy articles: ONE best article is
 * shown with its title and id, and the next step is named. There is no
 * generation in this path, so there is nothing to hallucinate — the answer is
 * the platform's own wording. Never several articles joined together: the
 * member asked one question and the message reads as one answer.
 *
 * When a provider IS configured, the model answers instead and this file
 * supplies the steps, the follow-up questions and the next screen.
 */

/** The concrete next action for each intent. Reviewed, not generated. */
const INTENT_NEXT_STEPS: Record<AssistantIntent, string[]> = {
  ESCROW_RELEASE: [
    "Open the contract and check the milestone state.",
    "If the work is submitted and the client is silent, the milestone releases automatically after seven days.",
  ],
  ESCROW_FUNDING: [
    "Open the milestone you want to fund.",
    "Fund it from your wallet balance, and check that the top-up behind that balance has cleared.",
  ],
  FEES: [
    "Open the release or the wallet to see the itemised fee on the payment.",
    "The rate shown in the app at the time of the release is the authoritative one.",
  ],
  KYC: [
    "Open Verification and submit your Fayda national ID.",
    "A failed or unavailable check goes to manual review rather than auto-failing.",
  ],
  WITHDRAWAL: [
    "Open Wallet, choose Withdraw and confirm with the step-up code.",
    "The payout status in the app is the source of truth until it settles.",
  ],
  TOP_UP: [
    "Send the payment through a supported rail and submit the reference.",
    "Staff verify the reference before the wallet is credited.",
  ],
  RECEIPTS: [
    "Open Wallet → Ledger Statement & Activity and press Receipt on the movement you need.",
    "The same receipt was emailed to your account address; its subject line starts with the receipt number.",
    "Use Print / Save PDF on the receipt to keep a copy or send it to your accountant.",
  ],
  DISPUTE: [
    "Open the milestone and raise the dispute.",
    "Add your evidence and try to settle it with the other party first.",
  ],
  GIGS: [
    "Open the gig or the marketplace and pick a published package.",
    "The order is funded into escrow before the work starts.",
  ],
  JOBS: [
    "Open Jobs and post the job, or send a proposal on a job that matches.",
    "Verification has to be complete before you can post or propose.",
  ],
  CONTRACTS: [
    "Open the contract and read the milestones and their amounts.",
    "Work is submitted and reviewed one milestone at a time.",
  ],
  REVIEWS: [
    "Finish the review on the other side, or wait fourteen days.",
    "A review stays hidden from its target until both sides submit.",
  ],
  SUPPORT: [
    "Open Support and describe what happened with the reference you have.",
    "The first-response target is 24 hours and the resolution target is 72 hours.",
  ],
  TELEGRAM: [
    "Open Settings, then connect Telegram with the one-time link.",
    "The bot can then send notifications and open the web app.",
  ],
  PRIVACY: [
    "Open Settings to read, export or delete your personal data.",
    "The platform is deployed inside Ethiopia and records the consent behind each use.",
  ],
  SAFETY: [
    "Keep the payment and the conversation on Yekis.",
    "Report the account or the gig if a message asks you to move money off-platform.",
  ],
  ACCOUNT: [
    "Open Settings to change your email, phone or password.",
    "Sensitive actions ask for a step-up confirmation first.",
  ],
  NOTIFICATIONS: [
    "Open Settings to choose which channels notify you.",
    "The in-app record of an event is always kept.",
  ],
  ONBOARDING: [
    "Complete your profile and add two or three pieces of real work.",
    "Get verified — that is what unlocks posting, proposing, funding and withdrawing.",
  ],
  ASSISTANT: [
    "Ask the question again with the detail you have — the answer comes from Yekis's own policy articles.",
    "For anything that moves money or needs an approval, a human performs it.",
  ],
  TAX: [
    "Open Wallet to see the release line by line: platform fee, provider fee and any withholding.",
    "Add your TIN in Settings so the statutory rate applies to your earnings.",
  ],
  SEARCH: [
    "Use Quick jump (Ctrl+K) to go straight to a record by name.",
    "Narrow the job feed or the marketplace with the category, budget and rating filters.",
  ],
  PROFILE: [
    "Open your profile and fill the parts that are still empty — photo, summary, skills, portfolio.",
    "Verification is the only gate; a complete profile ranks better in talent search.",
  ],
  STAFF: [
    "Open the queue for the item you are deciding and read it before acting.",
    "Every decision writes an audit entry with the actor, the previous state and the new one.",
  ],
  GENERAL: [
    "Open Support and describe what you need — a human can confirm anything the articles do not cover.",
  ],
};

/** Follow-up questions that the answer makes obvious. */
const INTENT_RELATED_QUESTIONS: Record<AssistantIntent, string[]> = {
  ESCROW_RELEASE: [
    "How long does the client have to review my work?",
    "What happens if I raise a dispute?",
  ],
  ESCROW_FUNDING: ["How do I top up my wallet?", "When does the money reach my wallet?"],
  FEES: ["What happens to a milestone I release?", "Is there a charge on the deposit?"],
  KYC: ["What can I do before verification?", "How long does verification take?"],
  WITHDRAWAL: ["Which payout rails are supported?", "What do I need to withdraw?"],
  TOP_UP: ["How long does a top-up take to clear?", "What if my reference is wrong?"],
  RECEIPTS: [
    "Was my receipt emailed to me?",
    "How do I print or save my receipt as a PDF?",
    "Is the receipt a tax invoice?",
  ],
  DISPUTE: ["What evidence do I need?", "How long does a dispute take?"],
  GIGS: ["How do I order a gig?", "How do I get my gig published?"],
  JOBS: ["How do I write a good proposal?", "How do I get paid on a job?"],
  CONTRACTS: ["How do milestones work?", "Can I cancel a contract?"],
  REVIEWS: ["When do reviews become visible?", "How are ratings calculated?"],
  SUPPORT: ["How do I open a support ticket?", "How long does support take?"],
  TELEGRAM: ["What can the Telegram bot do?", "How do I turn notifications off?"],
  PRIVACY: ["What data does Yekis hold about me?", "How do I delete my account?"],
  SAFETY: ["How do I report a suspicious account?", "Why was my message blocked?"],
  ACCOUNT: ["How do I reset my password?", "What is a step-up confirmation?"],
  NOTIFICATIONS: ["How do I get email notifications?", "What does the Telegram bot send?"],
  ONBOARDING: ["What do I need to get verified?", "How do I make my profile stronger?"],
  ASSISTANT: ["What can you do?", "How do I get my money out?"],
  TAX: ["What is the withholding rate?", "How do I add my TIN?", "Where is my receipt?"],
  SEARCH: ["How do I filter jobs?", "How do I find a freelancer?", "What is Quick jump?"],
  PROFILE: [
    "How do I make my profile stronger?",
    "Do portfolio items need verification?",
    "Why is my profile completeness low?",
  ],
  STAFF: ["What are the queue targets?", "Who can release escrow?", "What does the audit log show?"],
  GENERAL: ["What are the platform fees?", "How do I get verified?"],
};

/** The screen each intent sends the member to next. */
const INTENT_ACTIONS: Record<AssistantIntent, AssistantActionType[]> = {
  ESCROW_RELEASE: ["OPEN_CONTRACTS", "OPEN_ESCROW"],
  ESCROW_FUNDING: ["OPEN_WALLET", "OPEN_ESCROW"],
  FEES: ["OPEN_ESCROW", "OPEN_WALLET"],
  KYC: ["OPEN_VERIFICATION"],
  WITHDRAWAL: ["OPEN_WALLET"],
  TOP_UP: ["OPEN_WALLET"],
  DISPUTE: ["OPEN_DISPUTES", "OPEN_CONTRACTS"],
  GIGS: ["OPEN_GIGS", "OPEN_CONTRACTS"],
  JOBS: ["OPEN_JOBS", "OPEN_PROFILE"],
  CONTRACTS: ["OPEN_CONTRACTS"],
  REVIEWS: ["OPEN_PROFILE"],
  SUPPORT: ["OPEN_SUPPORT"],
  TELEGRAM: ["OPEN_SETTINGS", "OPEN_NOTIFICATIONS"],
  PRIVACY: ["OPEN_SETTINGS"],
  SAFETY: ["OPEN_SUPPORT"],
  ACCOUNT: ["OPEN_SETTINGS"],
  NOTIFICATIONS: ["OPEN_NOTIFICATIONS", "OPEN_SETTINGS"],
  ONBOARDING: ["OPEN_PROFILE", "OPEN_VERIFICATION"],
  ASSISTANT: ["OPEN_SUPPORT"],
  TAX: ["OPEN_WALLET", "OPEN_SETTINGS"],
  RECEIPTS: ["OPEN_WALLET"],
  SEARCH: ["OPEN_JOBS", "OPEN_GIGS"],
  PROFILE: ["OPEN_PROFILE"],
  STAFF: ["OPEN_SUPPORT"],
  GENERAL: ["OPEN_SUPPORT"],
};

/** The screens the assistant can point at for an intent. */
export function actionsForIntent(intent: AssistantIntent): AssistantActionType[] {
  return INTENT_ACTIONS[intent] ?? ["OPEN_SUPPORT"];
}

/** The reviewed next steps for an intent. */
export function stepsForIntent(intent: AssistantIntent): string[] {
  return INTENT_NEXT_STEPS[intent] ?? INTENT_NEXT_STEPS.GENERAL!;
}

/** The reviewed follow-up questions for an intent. */
export function relatedQuestionsForIntent(
  intent: AssistantIntent,
): string[] {
  return INTENT_RELATED_QUESTIONS[intent] ?? INTENT_RELATED_QUESTIONS.GENERAL!;
}

/**
 * Quote the platform's own policy articles.
 *
 * The answer is the article title followed by the article body — the same
 * words that appear in `docs/` and in the app. Nothing is reworded, so there
 * is no way for the fallback to say something the platform does not do.
 */
export function quoteArticles(hits: KnowledgeHit[]): string {
  if (hits.length === 0) {
    return "I do not have a Yekis policy article that covers that yet. Support can confirm it for you.";
  }
  const first = hits[0];
  if (!first) {
    return "I do not have a Yekis policy article that covers that yet. Support can confirm it for you.";
  }
  const title = toPlainText(first.article.title).trim();
  const body = toPlainText(first.article.body).trim();
  // Articles often open with their own title (the generated bodies keep the
  // first sentence, and a bold lead phrase may repeat it). Prefixing the title
  // again is what made answers say "Saving a freelancer" three times.
  const normalizedTitle = title.toLowerCase().replace(/[.!?:]+$/, "");
  const firstBodyLine = (body.split("\n")[0] ?? "").trim().toLowerCase();
  const bodyStartsWithTitle =
    normalizedTitle.length > 0 &&
    (firstBodyLine === normalizedTitle ||
      firstBodyLine.startsWith(`${normalizedTitle} `) ||
      firstBodyLine.startsWith(`${normalizedTitle}.`) ||
      firstBodyLine.startsWith(`${normalizedTitle}:`) ||
      firstBodyLine.startsWith(`${normalizedTitle},`));
  return bodyStartsWithTitle ? body : `${title}. ${body}`;
}

/**
 * Build the answer the platform can always give.
 *
 * Used when no provider is configured, when the provider fails, and when the
 * model's answer claims a privileged action.
 */
export function buildGroundedAnswer(params: {
  question: AssistantQuestion;
  hits: KnowledgeHit[];
  intent: AssistantIntent;
  actionRequest: boolean;
}): AssistantAnswerResponse {
  const { question, hits, intent, actionRequest } = params;

  const first = hits[0] ?? null;
  const used = first ? [first] : [];
  const citationList = used.map(citationForHit);
  const topRelevance = first ? normalizeRelevanceScore(first.score) : 0;
  const confidence = !first
    ? "LOW"
    : topRelevance >= HIGH_CONFIDENCE_NORMALIZED
      ? "HIGH"
      : "MEDIUM";

  const answer = actionRequest
    ? `I cannot move money, approve a verification or rule on a dispute — those are actions a person takes inside Yekis. Here is what the platform does:\n\n${quoteArticles(hits)}`
    : quoteArticles(hits);

  return {
    answer,
    steps: stepsForIntent(intent),
    relatedQuestions: relatedQuestionsForIntent(intent),
    confidence,
    grounded: true,
    unsupportedClaims: [],
    sources: used.map((hit) => hit.article.id),
    citations: citationList,
    intent,
    actionRequest,
    actionTypes: actionsForIntent(intent),
    answeredBy: "knowledge",
  };
}

/**
 * The article that explains what the assistant cannot do.
 *
 * It is pulled into the retrieved set whenever the member asks the assistant
 * to act, so the refusal and the explanation come from the same corpus.
 */
export function limitsHit(): KnowledgeHit | null {
  const article = articleById("limits");
  return article ? { article, score: 0 } : null;
}
