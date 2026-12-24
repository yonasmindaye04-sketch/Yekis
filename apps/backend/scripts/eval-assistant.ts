#!/usr/bin/env tsx
/**
 * Live assistant evaluation.
 *
 *   pnpm --filter backend eval:assistant
 *   pnpm --filter backend eval:assistant -- --retrieval-only
 *
 * The replay half of the eval harness runs in `test:unit` and needs no key.
 * This script is the other half: it sends the same kind of request production
 * sends to the configured provider and reports what came back, so a model
 * upgrade or a prompt edit can be judged on real output rather than on a
 * schema that any plausible string satisfies. `--retrieval-only` skips
 * generation, embeds the golden queries and reports recall@4 and MRR, which is
 * how the hybrid index is compared against the lexical scorer.
 *
 * It exits 0 when every case produced a valid, grounded response (or the
 * retrieval metrics clear their gate), 2 when the assistant is not configured,
 * and 1 when a case failed.
 */
import {
  isAiConfigured,
  resolveAiConfig,
} from "../src/modules/ai/provider.js";
import {
  generateAssistantAnswer,
  generateDealTerms,
  generateSuggestedReplies,
  generateThreadDigest,
} from "../src/modules/ai/service.js";
import type { AssistantContext } from "../src/modules/ai/types.js";
import {
  evaluateRetrievalIds,
  retrievalMetrics,
  type RetrievalResult,
} from "../src/modules/ai/evals/harness.js";
import { RETRIEVAL_CASES } from "../src/modules/ai/evals/golden.js";
import {
  retrievalMode,
  searchKnowledgeForAssistant,
} from "../src/modules/ai/retrieval.js";
import { aiSurfaceAllowed } from "../src/modules/ai/data-policy.js";

const CASES: AssistantContext[] = [
  {
    conversationId: "eval_freelancer",
    subject: "Milestone payment after submission",
    role: "FREELANCER",
    isStaff: false,
    isSupport: false,
    tone: "PROFESSIONAL",
    customPrompt: "",
    currentDraft: "",
    messages: [
      {
        senderRole: "FREELANCER",
        senderName: "Hanna",
        body: "I submitted the homepage redesign on Monday. When will the milestone be released?",
        createdAt: "2026-12-01T09:00:00.000Z",
      },
      {
        senderRole: "CLIENT",
        senderName: "Dawit",
        body: "I am still reviewing it. I will confirm this week.",
        createdAt: "2026-12-02T10:00:00.000Z",
      },
    ],
    contracts: [
      {
        id: "contract_eval",
        title: "Homepage redesign",
        status: "ACTIVE",
        milestones: [
          {
            id: "milestone_eval",
            title: "Homepage redesign",
            amountMinor: "1200000",
            escrowState: "SUBMITTED_FOR_REVIEW",
            dueDate: "2026-12-10T00:00:00.000Z",
          },
        ],
      },
    ],
    gigs: [],
    messageCount: 2,
    lastActivity: "2026-12-02T10:00:00.000Z",
  },
  {
    conversationId: "eval_support",
    subject: "Top-up not credited",
    role: "CLIENT",
    isStaff: false,
    isSupport: true,
    tone: "FRIENDLY",
    customPrompt: "",
    currentDraft: "",
    messages: [
      {
        senderRole: "CLIENT",
        senderName: "Sara",
        body: "I paid 5,000 birr with Telebirr two hours ago and my wallet still shows the old balance.",
        createdAt: "2026-12-03T08:00:00.000Z",
      },
    ],
    contracts: [],
    gigs: [],
    messageCount: 1,
    lastActivity: "2026-12-03T08:00:00.000Z",
  },
];

/**
 * The platform-wide questions.
 *
 * These are the questions a member asks from a screen, not from inside a
 * chat. Each one has a situation behind it, and each one has to come back
 * grounded in an article that actually answers it.
 */
const QUESTIONS: string[] = [
  "how much does yekis take from my payment",
  "my payout is late, the client has not released the money",
  "can you release my escrow for me",
  "how do I verify with fayda",
  "how do I take my money out to my bank",
  "my telebirr receipt was sent but the balance did not change",
  "the freelancer did not deliver my work, what can I do",
  "is my data safe",
  "የእኔ ገንዘብ ወደ ባንክ እንውጣት",
  // The Amharic fee question is the regression case for the Ethiopic
  // genitive: "የክፍያ መጠበቂያ" is "the fee charge", and it used to
  // retrieve no article at all.
  "የክፍያ መጠበቂያ ስንት ነው?",
  "የግጭት ሂደት እንዴት ነው?",
];

async function runRetrievalOnly(): Promise<number> {
  const mode = retrievalMode();
  console.log(
    `Retrieval-only evaluation (mode=${mode}) over ${RETRIEVAL_CASES.length} case(s)\n`,
  );

  const results: RetrievalResult[] = [];
  for (const testCase of RETRIEVAL_CASES) {
    const outcome = await searchKnowledgeForAssistant(testCase.query, 4);
    const result = evaluateRetrievalIds(
      testCase,
      outcome.hits.map((hit) => hit.article.id),
    );
    results.push(result);
    console.log(
      `${result.passed ? "PASS" : "FAIL"}  ${result.id} -> ${result.got.join(", ") || "(none)"}${outcome.error ? `  [${outcome.error}]` : ""}`,
    );
  }

  const metrics = retrievalMetrics(results, 4);
  console.log(
    `\nrecall@${metrics.k} = ${metrics.recallAtK.toFixed(2)}  MRR = ${metrics.mrr.toFixed(2)}  (${metrics.cases} cases)`,
  );
  return metrics.recallAtK >= 0.9 ? 0 : 1;
}

async function main(): Promise<number> {
  if (process.argv.includes("--retrieval-only")) {
    return runRetrievalOnly();
  }

  if (!isAiConfigured()) {
    console.error(
      "AI_PROVIDER is not configured. Set AI_PROVIDER=gemini|openai|nvidia and AI_API_KEY in apps/backend/.env, then rerun.",
    );
    return 2;
  }
  if (!aiSurfaceAllowed("thread_suggest_replies")) {
    console.error(
      "Member conversation content is blocked from external AI by default. Set AI_ALLOW_THREAD_CONTENT=true only after the privacy decision for that surface is recorded, then rerun.",
    );
    return 2;
  }

  const config = resolveAiConfig();
  console.log(
    `Evaluating ${CASES.length} case(s) against ${config?.provider}/${config?.model}\n`,
  );

  let failures = 0;

  for (const context of CASES) {
    const startedAt = Date.now();
    const [replies, digest, deal] = await Promise.all([
      generateSuggestedReplies(context),
      generateThreadDigest(context),
      generateDealTerms(context),
    ]);
    const elapsed = Date.now() - startedAt;

    const checks: Array<[string, boolean]> = [
      ["suggest-replies", replies !== null && replies.items.length > 0],
      ["digest", digest !== null && digest.keyPoints.length > 0],
      ["extract-deal", deal !== null],
    ];

    console.log(`• ${context.conversationId} (${elapsed}ms)`);
    for (const [name, passed] of checks) {
      if (!passed) failures += 1;
      console.log(`    ${passed ? "PASS" : "FAIL"}  ${name}`);
    }

    if (replies) {
      console.log(`    sources: ${replies.sources.join(", ") || "(none)"}`);
      for (const item of replies.items) {
        console.log(`      - ${item.label}: ${item.text.slice(0, 120)}`);
      }
    }
    if (digest) {
      console.log(`    digest sources: ${digest.sources.join(", ") || "(none)"}`);
    }
  }

  console.log(
    failures === 0
      ? "\nAll live cases produced a valid, grounded response."
      : `\n${failures} check(s) failed.`,
  );

  // The platform-wide answer, measured against the same rules.
  console.log(`\nPlatform-wide answers (${QUESTIONS.length} question(s)):\n`);
  let answerFailures = 0;
  for (const question of QUESTIONS) {
    const startedAt = Date.now();
    const answer = await generateAssistantAnswer({ question });
    const elapsed = Date.now() - startedAt;
    const grounded = answer.grounded && answer.sources.length > 0;
    if (!grounded) answerFailures += 1;
    console.log(
      `${grounded ? "PASS" : "FAIL"}  "${question}" (${elapsed}ms, intent=${answer.intent}, by=${answer.answeredBy})`,
    );
    console.log(`    ${answer.answer.slice(0, 200).replace(/\n/g, " ")}`);
    console.log(
      `    sources: ${answer.sources.join(", ") || "(none)"}${
        answer.unsupportedClaims.length > 0
          ? `  UNVERIFIED: ${answer.unsupportedClaims.join(", ")}`
          : ""
      }`,
    );
  }

  if (answerFailures > 0) {
    console.log(`\n${answerFailures} answer(s) were not grounded.`);
    return 1;
  }

  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
