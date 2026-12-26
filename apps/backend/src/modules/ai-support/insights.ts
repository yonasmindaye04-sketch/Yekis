// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { redactPii } from "../ai/redaction.js";
import {
  parseRange,
  pct,
  rangeDays,
  rangeStart,
  type RangeKey,
} from "./helpers.js";

/**
 * Question insights — what members actually ask, and where the corpus fails.
 *
 * Every turn the assistant answers is already persisted in `AiInvocation`
 * (question, intent, who answered it, whether it was grounded, the article
 * sources it cited, confidence and latency) and every member rating in
 * `AiAssistantFeedback` (helpful or not, the prompt, an answer excerpt and
 * any comment). This module turns those two tables into the three lists a
 * knowledge curator needs:
 *
 *  - `questions`  — the most asked questions, with coverage per question
 *  - `uncovered`  — questions no article answered (no source cleared the
 *                   relevance floor), ranked by how often they were asked
 *  - `unhelpful`  — answers members rated unhelpful, with their comments
 *
 * It is read-only and never changes what the assistant says: turning a
 * question into an article stays a staff decision in the Knowledge Base
 * screen. Question text, comments and answer excerpts are redacted before
 * they leave the server, so an email or phone number a member typed into the
 * chat never reaches this console.
 */

/** Bound one window's aggregation so a busy host cannot load unbounded rows. */
const MAX_INVOCATIONS = 5_000;
const MAX_FEEDBACK = 2_000;
const MAX_COMMENTS_PER_QUESTION = 5;
const MAX_QUESTION_LENGTH = 300;
const TOP_INTENTS = 8;
const TOP_SOURCES = 3;

export interface InvocationRow {
  id: string;
  question: string | null;
  intent: string | null;
  answeredBy: string;
  outcome: string;
  grounded: boolean | null;
  confidence: string | null;
  sources: string[];
  latencyMs: number;
  actionRequest: boolean;
  userId: string | null;
  createdAt: Date;
}

export interface FeedbackRow {
  id: string;
  helpful: boolean;
  comment: string | null;
  prompt: string | null;
  answerExcerpt: string | null;
  sources: string[];
  createdAt: Date;
}

export interface QuestionFeedback {
  helpful: number;
  unhelpful: number;
  comments: string[];
}

export interface QuestionInsight {
  /** Grouping key: the normalised question text. */
  key: string;
  /** The question as a member typed it, redacted. */
  question: string;
  count: number;
  members: number;
  firstAskedAt: string;
  lastAskedAt: string;
  intents: string[];
  answeredBy: string[];
  coveredTurns: number;
  notCoveredTurns: number;
  /** True when at least one turn cited an article above the relevance floor. */
  covered: boolean;
  groundedTurns: number;
  /** The weakest confidence any turn of this question reached. */
  lowestConfidence: "HIGH" | "MEDIUM" | "LOW" | null;
  /** The articles that answered this question most often. */
  sources: string[];
  actionRequests: number;
  feedback: QuestionFeedback;
}

export interface UnhelpfulFeedback {
  id: string;
  prompt: string;
  comment: string | null;
  answerExcerpt: string | null;
  sources: string[];
  createdAt: string;
}

export interface IntentInsight {
  intent: string;
  count: number;
  covered: number;
  notCovered: number;
}

export interface InsightSummary {
  totalTurns: number;
  uniqueQuestions: number;
  uniqueMembers: number;
  coveredTurns: number;
  notCoveredTurns: number;
  coveredPct: number | null;
  aiAnsweredTurns: number;
  aiAnsweredPct: number | null;
  knowledgeAnsweredTurns: number;
  groundedTurns: number;
  groundedPct: number | null;
  lowConfidenceTurns: number;
  errorTurns: number;
  invalidTurns: number;
  actionRequestTurns: number;
  feedbackCount: number;
  helpfulCount: number;
  unhelpfulCount: number;
  helpfulPct: number | null;
  avgLatencyMs: number | null;
  truncated: boolean;
}

const CONFIDENCE_RANK: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/**
 * The grouping key for a question: case-, whitespace- and trailing-punctuation
 * insensitive, so "How do I save a freelancer?", "how do i save a freelancer"
 * and "How do I save a freelancer?" are one question, not three.
 */
export function normalizeQuestionKey(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    // Trim before stripping so a trailing space cannot hide the punctuation.
    .replace(/[?!.,;:]+$/, "")
    .trim();
}

/** Question/comment text as the console shows it: redacted, single-spaced. */
export function displayText(text: string | null | undefined): string {
  if (!text) return "";
  const cleaned = redactPii(text).replace(/\s+/g, " ").trim();
  return cleaned.length > MAX_QUESTION_LENGTH
    ? `${cleaned.slice(0, MAX_QUESTION_LENGTH - 1)}…`
    : cleaned;
}

function worstConfidence(values: (string | null)[]): "HIGH" | "MEDIUM" | "LOW" | null {
  let worstRank = Number.POSITIVE_INFINITY;
  let worst: "HIGH" | "MEDIUM" | "LOW" | null = null;
  for (const value of values) {
    const rank = value ? CONFIDENCE_RANK[value.toUpperCase()] : undefined;
    if (rank === undefined || rank >= worstRank) continue;
    worstRank = rank;
    worst = value!.toUpperCase() as "HIGH" | "MEDIUM" | "LOW";
  }
  return worst;
}

function topCounts(values: string[], limit: number): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([value]) => value);
}

/**
 * Group invocation rows into one insight per distinct question. Feedback is
 * attached by the normalised prompt, so a rating lands on the same row as the
 * turns it was given about even when the wording differs.
 */
export function groupQuestionInsights(
  invocations: InvocationRow[],
  feedback: FeedbackRow[],
): QuestionInsight[] {
  const feedbackByKey = new Map<string, FeedbackRow[]>();
  for (const row of feedback) {
    const key = normalizeQuestionKey(row.prompt);
    if (!key) continue;
    const list = feedbackByKey.get(key) ?? [];
    list.push(row);
    feedbackByKey.set(key, list);
  }

  const groups = new Map<
    string,
    {
      rows: InvocationRow[];
      question: string;
      lastAskedAt: Date;
    }
  >();
  for (const row of invocations) {
    const key = normalizeQuestionKey(row.question);
    if (!key) continue;
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
      if (row.createdAt > group.lastAskedAt) {
        group.lastAskedAt = row.createdAt;
        group.question = displayText(row.question);
      }
    } else {
      groups.set(key, {
        rows: [row],
        question: displayText(row.question),
        lastAskedAt: row.createdAt,
      });
    }
  }

  const insights: QuestionInsight[] = [];
  for (const [key, group] of groups) {
    const rows = group.rows;
    const coveredTurns = rows.filter((row) => row.sources.length > 0).length;
    const memberIds = new Set(
      rows.map((row) => row.userId).filter((id): id is string => Boolean(id)),
    );
    const related = feedbackByKey.get(key) ?? [];
    const comments: string[] = [];
    for (const row of related) {
      if (!row.comment?.trim()) continue;
      const text = displayText(row.comment);
      if (!comments.includes(text)) comments.push(text);
      if (comments.length >= MAX_COMMENTS_PER_QUESTION) break;
    }
    insights.push({
      key,
      question: group.question,
      count: rows.length,
      members: memberIds.size,
      firstAskedAt: [...rows]
        .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
        .at(0)!
        .createdAt.toISOString(),
      lastAskedAt: group.lastAskedAt.toISOString(),
      intents: Array.from(
        new Set(rows.map((row) => row.intent).filter((value): value is string => Boolean(value))),
      ).sort(),
      answeredBy: Array.from(new Set(rows.map((row) => row.answeredBy))).sort(),
      coveredTurns,
      notCoveredTurns: rows.length - coveredTurns,
      covered: coveredTurns > 0,
      groundedTurns: rows.filter((row) => row.grounded === true).length,
      lowestConfidence: worstConfidence(rows.map((row) => row.confidence)),
      sources: topCounts(
        rows.flatMap((row) => row.sources),
        TOP_SOURCES,
      ),
      actionRequests: rows.filter((row) => row.actionRequest).length,
      feedback: {
        helpful: related.filter((row) => row.helpful).length,
        unhelpful: related.filter((row) => !row.helpful).length,
        comments,
      },
    });
  }

  return insights.sort(
    (left, right) =>
      right.count - left.count ||
      right.lastAskedAt.localeCompare(left.lastAskedAt) ||
      left.question.localeCompare(right.question),
  );
}

export function summarizeInvocations(
  invocations: InvocationRow[],
  feedback: FeedbackRow[],
  truncated: boolean,
): InsightSummary {
  const total = invocations.length;
  const covered = invocations.filter((row) => row.sources.length > 0).length;
  const groundedKnown = invocations.filter((row) => row.grounded !== null);
  const aiAnswered = invocations.filter((row) => row.answeredBy === "ai").length;
  const helpful = feedback.filter((row) => row.helpful).length;
  const latency = invocations.reduce((sum, row) => sum + row.latencyMs, 0);
  return {
    totalTurns: total,
    uniqueQuestions: new Set(
      invocations
        .map((row) => normalizeQuestionKey(row.question))
        .filter((key) => key.length > 0),
    ).size,
    uniqueMembers: new Set(
      invocations.map((row) => row.userId).filter((id): id is string => Boolean(id)),
    ).size,
    coveredTurns: covered,
    notCoveredTurns: total - covered,
    coveredPct: total === 0 ? null : pct(covered, total),
    aiAnsweredTurns: aiAnswered,
    aiAnsweredPct: total === 0 ? null : pct(aiAnswered, total),
    knowledgeAnsweredTurns: total - aiAnswered,
    groundedTurns: groundedKnown.filter((row) => row.grounded === true).length,
    groundedPct:
      groundedKnown.length === 0 ? null : pct(
        groundedKnown.filter((row) => row.grounded === true).length,
        groundedKnown.length,
      ),
    lowConfidenceTurns: invocations.filter(
      (row) => row.confidence?.toUpperCase() === "LOW",
    ).length,
    errorTurns: invocations.filter((row) => row.outcome === "error").length,
    invalidTurns: invocations.filter((row) => row.outcome === "invalid").length,
    actionRequestTurns: invocations.filter((row) => row.actionRequest).length,
    feedbackCount: feedback.length,
    helpfulCount: helpful,
    unhelpfulCount: feedback.length - helpful,
    helpfulPct: feedback.length === 0 ? null : pct(helpful, feedback.length),
    avgLatencyMs:
      total === 0 ? null : Math.round(latency / total),
    truncated,
  };
}

export function buildIntentInsights(invocations: InvocationRow[]): IntentInsight[] {
  const groups = new Map<
    string,
    { count: number; covered: number; notCovered: number }
  >();
  for (const row of invocations) {
    const intent = row.intent?.trim();
    if (!intent) continue;
    const group = groups.get(intent) ?? { count: 0, covered: 0, notCovered: 0 };
    group.count += 1;
    if (row.sources.length > 0) group.covered += 1;
    else group.notCovered += 1;
    groups.set(intent, group);
  }
  return Array.from(groups.entries())
    .map(([intent, group]) => ({ intent, ...group }))
    .sort((left, right) => right.count - left.count || left.intent.localeCompare(right.intent))
    .slice(0, TOP_INTENTS);
}

export function unhelpfulFeedback(rows: FeedbackRow[]): UnhelpfulFeedback[] {
  return rows
    .filter((row) => !row.helpful)
    .map((row) => ({
      id: row.id,
      prompt: displayText(row.prompt),
      comment: row.comment?.trim() ? displayText(row.comment) : null,
      answerExcerpt: row.answerExcerpt?.trim()
        ? displayText(row.answerExcerpt)
        : null,
      sources: row.sources,
      createdAt: row.createdAt.toISOString(),
    }));
}

function clampLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return 50;
  return Math.max(1, Math.min(200, Math.round(parsed)));
}

export interface QuestionInsightsResponse {
  range: RangeKey;
  days: number;
  from: string;
  to: string;
  generatedAt: string;
  summary: InsightSummary;
  topIntents: IntentInsight[];
  questions: QuestionInsight[];
  uncovered: QuestionInsight[];
  unhelpful: UnhelpfulFeedback[];
}

/**
 * Read the invocation and feedback windows and build the insight lists. With
 * no activity every array is empty and every rate is `null`, so the console
 * shows an honest empty state instead of invented numbers.
 */
export async function getQuestionInsights(params: {
  range?: unknown;
  limit?: unknown;
  now?: Date;
}): Promise<QuestionInsightsResponse> {
  const range = parseRange(params.range);
  const now = params.now ?? new Date();
  const start = rangeStart(range, now);
  const limit = clampLimit(params.limit);

  const [invocationRows, feedbackRows] = await Promise.all([
    prisma.aiInvocation.findMany({
      where: { kind: "answer", createdAt: { gte: start, lt: now } },
      orderBy: { createdAt: "desc" },
      take: MAX_INVOCATIONS,
      select: {
        id: true,
        question: true,
        intent: true,
        answeredBy: true,
        outcome: true,
        grounded: true,
        confidence: true,
        sources: true,
        latencyMs: true,
        actionRequest: true,
        userId: true,
        createdAt: true,
      },
    }),
    prisma.aiAssistantFeedback.findMany({
      where: { kind: "answer", createdAt: { gte: start, lt: now } },
      orderBy: { createdAt: "desc" },
      take: MAX_FEEDBACK,
      select: {
        id: true,
        helpful: true,
        comment: true,
        prompt: true,
        answerExcerpt: true,
        sources: true,
        createdAt: true,
      },
    }),
  ]);

  const questions = groupQuestionInsights(
    invocationRows as InvocationRow[],
    feedbackRows as FeedbackRow[],
  );
  return {
    range,
    days: rangeDays(range),
    from: start.toISOString(),
    to: now.toISOString(),
    generatedAt: now.toISOString(),
    summary: summarizeInvocations(
      invocationRows as InvocationRow[],
      feedbackRows as FeedbackRow[],
      invocationRows.length >= MAX_INVOCATIONS,
    ),
    topIntents: buildIntentInsights(invocationRows as InvocationRow[]),
    questions: questions.slice(0, limit),
    uncovered: questions.filter((row) => !row.covered).slice(0, limit),
    unhelpful: unhelpfulFeedback(feedbackRows as FeedbackRow[]).slice(0, limit),
  };
}

function csvEscape(value: unknown): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Flat CSV of the same three lists, for a curator working in a spreadsheet. */
export async function exportQuestionInsightsCsv(range: string): Promise<{
  filename: string;
  csv: string;
  rows: number;
}> {
  const data = await getQuestionInsights({ range, limit: 200 });
  const lines: string[] = [];
  lines.push("section,metric,value");
  for (const [key, value] of Object.entries(data.summary)) {
    if (typeof value === "object" && value !== null) continue;
    lines.push(["summary", key, value].map(csvEscape).join(","));
  }
  lines.push("");
  lines.push("question,asks,members,covered,not_covered,grounded,lowest_confidence,sources,intents,last_asked,helpful,unhelpful,comments");
  for (const row of data.questions) {
    lines.push(
      [
        row.question,
        row.count,
        row.members,
        row.covered ? "yes" : "no",
        row.notCoveredTurns,
        row.groundedTurns,
        row.lowestConfidence ?? "",
        row.sources.join(" | "),
        row.intents.join(" | "),
        row.lastAskedAt,
        row.feedback.helpful,
        row.feedback.unhelpful,
        row.feedback.comments.join(" | "),
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  lines.push("");
  lines.push("uncovered_question,asks,members,intents,last_asked");
  for (const row of data.uncovered) {
    lines.push(
      [row.question, row.count, row.members, row.intents.join(" | "), row.lastAskedAt]
        .map(csvEscape)
        .join(","),
    );
  }
  lines.push("");
  lines.push("unhelpful_prompt,comment,answer_excerpt,sources,asked_at");
  for (const row of data.unhelpful) {
    lines.push(
      [row.prompt, row.comment ?? "", row.answerExcerpt ?? "", row.sources.join(" | "), row.createdAt]
        .map(csvEscape)
        .join(","),
    );
  }
  return {
    filename: `ai-support-question-insights-${data.range}-${new Date().toISOString().slice(0, 10)}.csv`,
    csv: lines.join("\n"),
    rows: data.questions.length + data.uncovered.length + data.unhelpful.length,
  };
}