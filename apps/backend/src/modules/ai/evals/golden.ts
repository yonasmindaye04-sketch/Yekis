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
    id: "retrieval.top-up",
    query: "how do I add money to my wallet with telebirr and a receipt",
    expectIds: ["top-up"],
  },
  {
    id: "retrieval.kyc",
    query: "my fayda national id verification failed, can I still work",
    expectIds: ["kyc-tiers"],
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
];
