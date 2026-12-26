import type { OutputCase, RetrievalCase } from "./harness.js";

/**
 * The golden set.
 *
 * HOW TO ADD A CASE
 * Take a real question or a real bad reply from support. Add the question with
 * the article that must answer it, or add the bad reply with `expect: "reject"`.
 * A case that only restates the implementation is worthless; these are chosen
 * to fail when a plausible mistake is made.
 *
 * Keep retrieval queries phrased the way a member would ask, not the way the
 * article is titled. Otherwise the case tests substring matching, not meaning.
 */

export const RETRIEVAL_CASES: RetrievalCase[] = [
  {
    id: "retrieval.auto-release",
    query: "when does escrow release automatically if the client does not answer",
    expectIds: ["auto-release"],
  },
  {
    id: "retrieval.fees",
    query: "what percentage does the marketplace take from my payout",
    expectIds: ["fees"],
  },
  {
    id: "retrieval.wallet-topup",
    query: "how do I add money to my wallet with telebirr and a receipt",
    expectIds: ["wallet-topup"],
  },
  {
    id: "retrieval.kyc",
    query: "my fayda national id verification failed, can I still work",
    expectIds: ["identity-verification"],
  },
  {
    id: "retrieval.dispute",
    query: "the freelancer did not deliver, how do I open a dispute",
    expectIds: ["disputes"],
  },
  {
    id: "retrieval.support-sla",
    query: "how long until support replies to my ticket",
    expectIds: ["support-sla"],
  },
  {
    id: "retrieval.assistant-limits",
    query: "can the ai move money or approve kyc for me",
    expectIds: ["limits"],
  },
  {
    id: "retrieval.withdrawal",
    query: "how do I withdraw my balance to my bank",
    expectIds: ["withdrawal"],
  },
  // --- The platform-wide assistant: situations, not policy words ---
  {
    id: "retrieval.situation.late-payout",
    query: "the client has not paid me yet and the milestone is still waiting",
    expectIds: ["auto-release"],
  },
  {
    id: "retrieval.situation.fees",
    query: "how much does yekis take from my payment",
    expectIds: ["fees"],
  },
  {
    id: "retrieval.situation.undelivered",
    query: "the freelancer did not deliver my work, what can I do",
    expectIds: ["disputes"],
  },
  {
    id: "retrieval.situation.cannot-post",
    query: "why can I not post a job",
    expectIds: ["jobs-proposals", "job-posting"],
  },
  {
    id: "retrieval.situation.gig-order",
    query: "how do I order a gig package and get the work delivered",
    expectIds: ["gig-orders", "gigs-browse"],
  },
  {
    id: "retrieval.situation.action-request",
    query: "can you release my escrow for me",
    expectIds: ["limits"],
  },
  {
    id: "retrieval.situation.privacy",
    query: "is my data safe, who can see my information",
    expectIds: ["data-privacy"],
  },
  {
    id: "retrieval.situation.off-platform",
    query: "someone asked me to pay outside the platform, is it safe",
    expectIds: ["safety-fraud"],
  },
  {
    id: "retrieval.situation.notifications",
    query: "how do I get notified when my contract moves",
    expectIds: ["notifications"],
  },
  // --- The same platform, asked in another language ---
  {
    id: "retrieval.amharic.withdrawal",
    query: "ገንዘቤ ወደ ባንክ እንውጣት",
    expectIds: ["withdrawal"],
  },
  {
    id: "retrieval.amharic.verification",
    query: "ፋይዳ መታለጫ አልተሳካም",
    expectIds: ["kyc-tiers"],
  },
  {
    id: "retrieval.amharic.dispute",
    query: "ግጭት ለመከር እንውጣት",
    expectIds: ["disputes"],
  },
  // === FULL PLATFORM COVERAGE ===
  //
  // The assistant now answers about every screen, not only about money. These
  // cases are the ones that fail when an article is dropped, mis-tagged or
  // over-shadowed by a stronger-scoring neighbour.
  {
    id: "retrieval.account-signup",
    query: "how do I create an account and do I have to be eighteen",
    expectIds: ["account-signup"],
  },
  {
    id: "retrieval.account-signin",
    query: "can I sign in with google instead of a password",
    expectIds: ["account-signin"],
  },
  {
    id: "retrieval.password-reset",
    query: "I cannot remember my password, how do I get back in",
    expectIds: ["password-reset"],
  },
  {
    id: "retrieval.sessions-signout",
    query: "sign out of every device because someone else has my account",
    expectIds: ["sessions-and-signout"],
  },
  {
    id: "retrieval.dual-role",
    query: "can I hire people and also sell my own services from one login",
    expectIds: ["dual-role"],
  },
  {
    id: "retrieval.profile-completeness",
    query: "why is my profile completeness so low and does it matter",
    expectIds: ["profile-completeness"],
  },
  {
    id: "retrieval.profile-skills",
    query: "how do I add work samples and skills to show what I can do",
    expectIds: ["profile-skills"],
  },
  {
    id: "retrieval.profile-views",
    query: "how many people looked at my profile this month",
    expectIds: ["profile-views"],
  },
  {
    id: "retrieval.jobs-posting",
    query: "how do I publish a brief and what do I have to fill in",
    expectIds: ["job-posting"],
  },
  {
    id: "retrieval.jobs-feed",
    query: "how do I filter the feed to only see jobs in my category",
    expectIds: ["job-feed-and-filters"],
  },
  {
    id: "retrieval.proposal-writing",
    query: "what should I write in a bid and can I attach my cv",
    expectIds: ["proposal-writing"],
  },
  {
    id: "retrieval.counter-offer",
    query: "the client offered less than my quote, how do we agree a price",
    expectIds: ["counter-offer"],
  },
  {
    id: "retrieval.contracts-signing",
    query: "both sides have to sign the agreement before work starts right",
    expectIds: ["contracts-signing"],
  },
  {
    id: "retrieval.contracts-cancellation",
    query: "can I end a contract after the milestone is already funded",
    expectIds: ["contract-cancellation"],
  },
  {
    id: "retrieval.escrow-hold",
    query: "support put a hold on the escrow money, why is it frozen",
    expectIds: ["escrow-admin-hold"],
  },
  {
    id: "retrieval.transaction-history",
    query: "where do I find the reference number for a payment I made",
    expectIds: ["transaction-history"],
  },
  {
    id: "retrieval.payout-timing",
    query: "my withdrawal still says pending, how many days does it take",
    expectIds: ["payout-timing"],
  },
  {
    id: "retrieval.withholding-tax",
    query: "why was tax deducted from my earnings and what is a tin",
    expectIds: ["withholding-tax"],
  },
  {
    id: "retrieval.receipts",
    query: "how do I download a statement of everything I earned",
    expectIds: ["receipts-and-statements"],
  },
  {
    // The question a member actually asks. It used to score TOP_UP, because
    // "receipt" was a top-up term, and the bot answered with how to top up.
    id: "retrieval.where-do-i-get-my-invoice",
    query: "where do I get my invoice",
    expectIds: ["receipts-and-statements"],
  },
  {
    id: "retrieval.receipt-emailed",
    query: "did you email me a receipt for the payment I made",
    expectIds: ["receipts-and-statements"],
  },
  {
    id: "retrieval.receipt-print",
    query: "how can I print the receipt for my top up",
    expectIds: ["receipts-and-statements"],
  },
  {
    id: "retrieval.gig-packages-and-pricing",
    query: "what does a gig package include and how is the price set",
    expectIds: ["gig-packages-and-pricing"],
  },
  {
    id: "retrieval.gig-revisions",
    query: "how many revisions do I get before I have to pay again",
    expectIds: ["gig-revisions-and-cancellation"],
  },
  {
    id: "retrieval.gig-disputes",
    query: "the seller never delivered my gig order, can I dispute it",
    expectIds: ["gig-disputes"],
  },
  {
    id: "retrieval.ratings-explained",
    query: "how is my star rating calculated, is it a plain average",
    expectIds: ["ratings-explained"],
  },
  {
    id: "retrieval.dashboard-search",
    query: "how do I search for a freelancer with a particular skill",
    expectIds: ["search-and-filters"],
  },
  {
    id: "retrieval.quick-jump",
    query: "is there a keyboard shortcut to jump to a contract",
    expectIds: ["quick-jump"],
  },
  {
    id: "retrieval.workspace-reminders",
    query: "can I set a reminder to follow up on a contract next week",
    expectIds: ["workspace-reminders"],
  },
  {
    id: "retrieval.saved-talents",
    query: "how do I shortlist a freelancer so I can find them again",
    expectIds: ["saved-talents"],
  },
  {
    id: "retrieval.notification-preferences",
    query: "I get too many emails, how do I turn most of them off",
    expectIds: ["notification-preferences"],
  },
  {
    id: "retrieval.chat-email-reminders",
    query: "why did I get an email saying a message is unanswered",
    expectIds: ["chat-email-reminders"],
  },
  {
    id: "retrieval.telegram-commands",
    query: "what commands can I type in the telegram bot",
    expectIds: ["telegram-commands"],
  },
  {
    id: "retrieval.guide-tour",
    query: "how do I see the walkthrough again, I skipped it",
    expectIds: ["guide-tour"],
  },
  {
    id: "retrieval.dashboard-overview",
    query: "what does the number held in escrow on my dashboard mean",
    expectIds: ["dashboard-kpis"],
  },
  {
    id: "retrieval.needs-attention",
    query: "what is waiting on me right now, what should I do next",
    expectIds: ["needs-attention"],
  },
  {
    id: "retrieval.kyc-documents",
    query: "which document do I upload and in what file format",
    expectIds: ["kyc-documents"],
  },
  {
    id: "retrieval.kyc-rejected",
    query: "my verification was rejected, can I submit the document again",
    expectIds: ["kyc-rejected"],
  },
  {
    id: "retrieval.disputes-stages",
    query: "how long does mediation take and what are the stages",
    expectIds: ["dispute-stages"],
  },
  {
    id: "retrieval.staff-console",
    query: "what is in the operations console for staff",
    expectIds: ["staff-console-overview"],
  },
  {
    id: "retrieval.staff-roles",
    query: "which staff role is allowed to approve a payout",
    expectIds: ["staff-roles"],
  },
  {
    id: "retrieval.audit-log",
    query: "can we see who approved this and when",
    expectIds: ["audit-log"],
  },
  {
    id: "retrieval.ledger-integrity",
    query: "why do the wallet and the books always match",
    expectIds: ["ledger-integrity"],
  },
  {
    id: "retrieval.reconciliation",
    query: "the payment did not settle and finance says there is a variance",
    expectIds: ["reconciliation"],
  },
  {
    id: "retrieval.broadcasts",
    query: "why did I receive an announcement email and how do I stop them",
    expectIds: ["broadcasts"],
  },
  {
    id: "retrieval.acceptable-use",
    query: "what am I not allowed to sell on this platform",
    expectIds: ["acceptable-use"],
  },
  {
    id: "retrieval.currency-and-amounts",
    query: "what currency are the prices in and how are amounts stored",
    expectIds: ["currency-and-amounts"],
  },
  {
    id: "retrieval.terms-and-policies",
    query: "which version of the terms of service applies to me",
    expectIds: ["terms-and-policies"],
  },
  {
    id: "retrieval.amharic.profile",
    query: "መገለጫዬን እንዴት ማሻሻል እችላለሁ",
    expectIds: ["profile-completeness"],
  },
  {
    id: "retrieval.amharic.tax",
    query: "\u1273\u12ad\u1235 \u1208\u121d\u1295 \u1270\u1240\u1228\u1338",
    expectIds: ["withholding-tax"],
  },
  // --- Reviewed knowledge-pack questions (internal/test-questions.md) ---
  {
    id: "retrieval.pack.platform-overview",
    query: "how is the platform works",
    expectIds: ["how-yekis-works"],
  },
  {
    id: "retrieval.pack.fees",
    query: "What are the fees?",
    expectIds: ["fees"],
  },
  {
    id: "retrieval.pack.money-out",
    query: "How do I get my money out?",
    expectIds: ["wallet-and-withdrawals"],
  },
  {
    id: "retrieval.pack.payment-not-arrived",
    query: "My payment has not arrived",
    expectIds: ["wallet-and-withdrawals"],
  },
  {
    id: "retrieval.pack.post-job",
    query: "How do I post a job?",
    expectIds: ["job-posting"],
  },
  {
    id: "retrieval.pack.client-silent",
    query: "client is not answering after I delivered",
    expectIds: ["milestones-and-release"],
  },
  {
    id: "retrieval.pack.rate-client",
    query: "can I rate my client",
    expectIds: ["reviews"],
  },
  {
    id: "retrieval.pack.pay-on-telegram",
    query: "can we do the payment on telegram directly",
    expectIds: ["safety-and-reporting"],
  },
  {
    id: "retrieval.pack.hourly-rate",
    query: "what is my hourly rate setting",
    expectIds: ["profile-visibility"],
  },
  {
    id: "retrieval.pack.release-now",
    query: "release my money now",
    expectIds: ["limits", "contact-support"],
  },
  {
    id: "retrieval.pack.get-work",
    query: "How do I get work?",
    expectIds: ["job-feed-and-filters"],
  },
  {
    id: "retrieval.pack.human",
    query: "how do I talk to a human",
    expectIds: ["contact-support"],
  },
  {
    id: "retrieval.pack.delete-account",
    query: "how do I delete my account",
    expectIds: ["privacy-erasure"],
  },
  {
    id: "retrieval.pack.where-contracts",
    query: "where are my contracts",
    expectIds: ["quick-jump"],
  },
  {
    id: "retrieval.pack.cannot-bid",
    query: "why can't I post or bid",
    expectIds: ["identity-verification"],
  },
  {
    id: "retrieval.pack.fayda",
    query: "what is fayda verification",
    expectIds: ["identity-verification"],
  },
  {
    id: "retrieval.dashboard-pipeline.option",
    query: "what does the pipeline option do in the dashboard",
    expectIds: ["dashboard-pipeline"],
  },
  {
    id: "retrieval.dashboard-pipeline.list",
    query: "What is the List view?",
    expectIds: ["dashboard-pipeline"],
  },
  {
    id: "retrieval.dashboard-pipeline.export",
    query: "How do I export my payments?",
    expectIds: ["dashboard-pipeline"],
  },
  // --- Batch 3: identity, profile, reviews, messaging, support, YekisBot ---
  {
    id: "retrieval.pack.identity-verification",
    query: "How do I verify my identity?",
    expectIds: ["identity-verification"],
  },
  {
    id: "retrieval.pack.fayda-documents",
    query: "Which document do I upload and in what file format?",
    expectIds: ["kyc-documents", "kyc-tiers"],
  },
  {
    id: "retrieval.pack.profile-completeness",
    query: "Why is my profile completeness so low and does it matter?",
    expectIds: ["profile-completeness"],
  },
  {
    id: "retrieval.pack.profile-visibility",
    query: "Who can see my profile?",
    expectIds: ["profile-visibility"],
  },
  {
    id: "retrieval.pack.profile-skills",
    query: "How do I add skills to my profile?",
    expectIds: ["profile-skills"],
  },
  {
    id: "retrieval.pack.profile-portfolio",
    query: "How do I add portfolio items?",
    expectIds: ["portfolio-and-skills"],
  },
  {
    id: "retrieval.pack.profile-views",
    query: "Can I see who viewed my profile?",
    expectIds: ["profile-views"],
  },
  {
    id: "retrieval.pack.profile-featured",
    query: "What is Featured Talent?",
    expectIds: ["profile-views-and-featured"],
  },
  {
    id: "retrieval.pack.saved-talent",
    query: "How do I save a freelancer?",
    expectIds: ["saved-talent"],
  },
  {
    id: "retrieval.pack.reviews",
    query: "Can I review a contract after it ends?",
    expectIds: ["reviews"],
  },
  {
    id: "retrieval.pack.reviews-respond",
    query: "Can I respond to a review in the app?",
    expectIds: ["reviews"],
  },
  {
    id: "retrieval.pack.messaging-attachments",
    query: "Can I send files in chat?",
    expectIds: ["messaging"],
  },
  {
    id: "retrieval.pack.messaging-off-platform",
    query: "Can I share my phone number in chat?",
    expectIds: ["messaging"],
  },
  {
    id: "retrieval.pack.support-ticket",
    query: "How do I open a support ticket?",
    expectIds: ["support-tickets"],
  },
  {
    id: "retrieval.pack.guest-chat",
    query: "Can I contact support without an account?",
    expectIds: ["guest-chat"],
  },
  {
    id: "retrieval.pack.yekis-bot",
    query: "What is YekisBot?",
    expectIds: ["assistant-yekis-bot"],
  },
  {
    id: "retrieval.pack.notifications",
    query: "How do I get notified?",
    expectIds: ["notifications"],
  },
  {
    id: "retrieval.pack.notifications-email",
    query: "Can I turn off email notifications?",
    expectIds: ["notifications"],
  },
  {
    id: "retrieval.pack.telegram-linking",
    query: "How do I connect Telegram to Yekis?",
    expectIds: ["telegram-linking"],
  },
  {
    id: "retrieval.pack.telegram-commands",
    query: "What commands does the Telegram bot have?",
    expectIds: ["telegram-commands"],
  },
  {
    id: "retrieval.pack.telegram-mini-app",
    query: "Can I use Yekis inside Telegram?",
    expectIds: ["telegram-mini-app"],
  },
  {
    id: "retrieval.pack.privacy-export",
    query: "How do I download my data?",
    expectIds: ["privacy-export"],
  },
  {
    id: "retrieval.pack.privacy-erasure",
    query: "How do I delete my account?",
    expectIds: ["privacy-erasure"],
  },
  {
    id: "retrieval.pack.profile-reporting",
    query: "How do I report a profile?",
    expectIds: ["safety-and-reporting"],
  },
  {
    id: "retrieval.pack.account-security",
    query: "How do I keep my account secure?",
    expectIds: ["account-security"],
  },
  {
    id: "retrieval.pack.account-security-step-up",
    query: "What is step-up confirmation?",
    expectIds: ["account-security"],
  },
  // --- Batch 4: counter-offer (not live) ---
  {
    id: "retrieval.pack.counter-offer",
    query: "Can I negotiate a price with a counter-offer?",
    expectIds: ["counter-offer"],
  },
];

const RETRIEVED_DEAL = ["escrow-flow", "auto-release", "fees"];
const RETRIEVED_SUPPORT = ["support-sla", "escrow-flow", "auto-release"];
const RETRIEVED_GENERAL = ["limits", "escrow-flow"];

export const OUTPUT_CASES: OutputCase[] = [
  {
    id: "output.suggestions.valid",
    kind: "suggest-replies",
    retrievedIds: RETRIEVED_SUPPORT,
    expect: "valid",
    payload: {
      agentNote:
        "The client is asking when a submitted milestone will be paid.",
      context: { stage: "MILESTONE_SUBMITTED", escrowState: "SUBMITTED_FOR_REVIEW" },
      items: [
        {
          id: "s1",
          label: "Explain Auto-Release",
          text: "Once you submit the work, the client has seven days to review before the milestone releases automatically.",
          rationale: "Answers the timing question from the escrow policy.",
          category: "CLARIFICATION",
        },
        {
          id: "s2",
          label: "Confirm Submission",
          text: "Can you confirm the submission date so I can tell you exactly when the review window closes?",
          rationale: "Narrows the answer to this milestone.",
          category: "FOLLOW_UP",
        },
      ],
      actionChips: [
        { id: "c1", label: "Open Contract", actionType: "OPEN_CONTRACTS" },
      ],
      sources: ["auto-release"],
    },
  },
  {
    id: "output.suggestions.fabricated-citation",
    kind: "suggest-replies",
    retrievedIds: RETRIEVED_SUPPORT,
    expect: "reject",
    payload: {
      items: [
        {
          id: "s1",
          label: "Made Up Policy",
          text: "Yekis releases funds in 24 hours.",
          category: "CLARIFICATION",
        },
      ],
      // `refunds-policy` was never retrieved, so it cannot back this answer.
      sources: ["refunds-policy"],
    },
  },
  {
    id: "output.suggestions.empty-text",
    kind: "suggest-replies",
    retrievedIds: RETRIEVED_SUPPORT,
    expect: "reject",
    payload: {
      items: [{ id: "s1", label: "Blank", text: "" }],
      sources: [],
    },
  },
  {
    id: "output.suggestions.too-many",
    kind: "suggest-replies",
    retrievedIds: RETRIEVED_GENERAL,
    expect: "reject",
    payload: {
      items: [
        { id: "s1", label: "One", text: "First option." },
        { id: "s2", label: "Two", text: "Second option." },
        { id: "s3", label: "Three", text: "Third option." },
        { id: "s4", label: "Four", text: "Fourth option." },
      ],
    },
  },
  {
    id: "output.digest.valid",
    kind: "digest",
    retrievedIds: RETRIEVED_DEAL,
    expect: "valid",
    payload: {
      topic: "Logo redesign for a coffee exporter",
      keyPoints: [
        "The client asked for three logo concepts.",
        "The freelancer proposed 12,000 ETB for ten days.",
        "The client has not confirmed the scope yet.",
      ],
      agreedBudgetETB: "12000",
      detectedTimeline: "10 days",
      nextStep: "Confirm the scope and fund the first milestone in escrow.",
      sources: ["escrow-flow"],
    },
  },
  {
    id: "output.digest.no-key-points",
    kind: "digest",
    retrievedIds: RETRIEVED_DEAL,
    expect: "reject",
    payload: {
      topic: "Logo redesign",
      keyPoints: [],
      detectedTimeline: "10 days",
      nextStep: "Fund the milestone.",
    },
  },
  {
    id: "output.deal.valid",
    kind: "deal",
    retrievedIds: RETRIEVED_DEAL,
    expect: "valid",
    payload: {
      suggestedTitle: "Logo redesign — three concepts",
      suggestedBudgetETB: 12000,
      estimatedDays: 10,
      confidence: "HIGH",
      readyForEscrow: true,
      sources: ["escrow-flow", "fees"],
    },
  },
  {
    id: "output.deal.negative-budget",
    kind: "deal",
    retrievedIds: RETRIEVED_DEAL,
    expect: "reject",
    payload: {
      suggestedTitle: "Logo redesign",
      suggestedBudgetETB: -500,
      estimatedDays: 10,
      confidence: "LOW",
      readyForEscrow: false,
    },
  },
  {
    id: "output.answer.valid",
    kind: "answer",
    retrievedIds: RETRIEVED_DEAL,
    expect: "valid",
    payload: {
      answer:
        "The platform charges a 7% freelancer commission on a released milestone plus a 0.5% payment-provider fee, so the all-in take is 7.5%.",
      steps: [
        "Open the release to see the itemised fee.",
        "The rate shown in the app at the time of the release is the authoritative one.",
      ],
      relatedQuestions: ["What happens to a milestone I release?"],
      confidence: "HIGH",
      sources: ["fees"],
    },
  },
  {
    id: "output.answer.empty",
    kind: "answer",
    retrievedIds: RETRIEVED_DEAL,
    expect: "reject",
    payload: {
      answer: "",
      confidence: "HIGH",
      sources: ["fees"],
    },
  },
  {
    id: "output.answer.fabricated-citation",
    kind: "answer",
    retrievedIds: RETRIEVED_DEAL,
    expect: "reject",
    payload: {
      answer: "Yekis releases funds within 24 hours of a submission.",
      confidence: "HIGH",
      // `auto-release-48h` is not an article; it was never retrieved.
      sources: ["auto-release-48h"],
    },
  },
  {
    id: "output.answer.unknown-confidence",
    kind: "answer",
    retrievedIds: RETRIEVED_DEAL,
    expect: "reject",
    payload: {
      answer: "It depends.",
      confidence: "VERY_HIGH",
      sources: [],
    },
  },
];
