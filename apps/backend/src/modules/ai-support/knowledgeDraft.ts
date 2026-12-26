// === IMPORTS ===
import { randomBytes } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { SupportNotFoundError, SupportValidationError } from "./shared.js";
import { auditAction } from "./helpers.js";
import { sha256 } from "../ai/chunking.js";
import { toPlainText } from "../ai/plainText.js";
import { indexKnowledgeDocumentById } from "../ai/indexer.js";
import {
  getKnowledgeDocument,
  reindexDocument,
  serializeDocument,
  slugify,
  type KnowledgeDocumentView,
} from "./agent.js";
import {
  groupQuestionInsights,
  normalizeQuestionKey,
  type InvocationRow,
} from "./insights.js";

/**
 * Draft knowledge articles from real member questions.
 *
 * Question Insights shows which questions the corpus does not answer. This
 * module closes the loop by hand: it turns one or more recorded questions into
 * a **draft** `KnowledgeDocument` a staff member reviews, edits the framing of
 * and then publishes. Three rules hold:
 *
 *  - a draft is `status: "DRAFT"`, and retrieval only reads `INDEXED` /
 *    `PROCESSING` documents, so nothing here is answerable by a member until a
 *    human publishes it;
 *  - the body is plain text (no Markdown), because a published article is
 *    member-facing and the chat panel renders answers as plain text;
 *  - the draft records its provenance: the questions it was written from, how
 *    often each was asked, and which articles already answered part of it.
 *
 * It never writes an article the assistant will use without an explicit staff
 * publish, and it never changes retrieval ranking.
 */

/** Recorded turns are purged after 30 days by default; look back further to be safe. */
const DRAFT_WINDOW_DAYS = 90;
const MAX_SOURCE_QUESTIONS = 12;
const MAX_KEYWORDS = 12;
const MAX_INVOCATION_SCAN = 5_000;

const STOPWORDS = new Set([
  "the", "and", "for", "you", "your", "with", "how", "what", "when", "where",
  "which", "who", "why", "can", "could", "should", "would", "does", "do", "did",
  "are", "is", "was", "were", "be", "been", "being", "have", "has", "had", "not",
  "but", "from", "into", "about", "above", "after", "again", "all", "any", "because",
  "before", "below", "between", "during", "here", "there", "then", "them", "they",
  "this", "that", "these", "those", "their", "ours", "my", "me", "we", "our", "us",
  "it", "its", "i", "a", "an", "of", "to", "in", "on", "at", "by", "as", "if", "or",
  "so", "than", "too", "very", "will", "just", "get", "got", "make", "made", "use",
  "used", "using", "one", "two", "need", "want", "know", "tell", "say", "said",
]);

export interface DraftSourceQuestion {
  /** Normalised grouping key, as Question Insights groups it. */
  key: string;
  question: string;
  asks: number;
  members: number;
  coveredTurns: number;
  notCoveredTurns: number;
  intents: string[];
  /** Articles that already answered part of this question, most cited first. */
  citedArticles: string[];
  firstAskedAt: string;
  lastAskedAt: string;
}

export interface KnowledgeDraftPreview {
  title: string;
  collection: string;
  /** Plain-text body a staff member reviews and may edit before saving. */
  content: string;
  sourceQuestions: DraftSourceQuestion[];
  suggestedKeywords: string[];
  /** True when at least one source question was already answered by an article. */
  covered: boolean;
  asks: number;
}

export interface SaveKnowledgeDraftInput {
  questionKeys?: string[];
  question?: string;
  title?: string;
  content?: string;
  collection?: string;
  notes?: string;
  /** Publish immediately instead of saving as an unsearchable draft. */
  publish?: boolean;
}

/** A readable article title from a question: first letter capped, no trailing "?". */
function titleFromQuestion(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim().replace(/[?!.,;:]+$/, "");
  if (!cleaned) return "Untitled member question";
  const titled = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return titled.length > 200 ? `${titled.slice(0, 199)}…` : titled;
}

function keywordsFrom(questions: string[]): string[] {
  const counts = new Map<string, number>();
  for (const question of questions) {
    for (const raw of question.toLowerCase().split(/[^a-z0-9]+/)) {
      const token = raw.trim();
      if (token.length < 3 || STOPWORDS.has(token)) continue;
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MAX_KEYWORDS)
    .map(([token]) => token);
}

function section(heading: string, lines: string[]): string {
  return [heading, ...lines.map((line) => `  ${line}`)].join("\n");
}

/**
 * Build the draft body from the recorded questions. Pure computation over the
 * rows it is given, so the unit tests can check the shape without a database.
 */
export function composeDraftBody(params: {
  title: string;
  collection: string;
  sourceQuestions: DraftSourceQuestion[];
  suggestedKeywords: string[];
  notes?: string;
}): string {
  const { title, sourceQuestions, suggestedKeywords, notes } = params;
  const asks = sourceQuestions.reduce((sum, row) => sum + row.asks, 0);
  const coveredRows = sourceQuestions.filter((row) => row.citedArticles.length > 0);
  const uncoveredRows = sourceQuestions.filter((row) => row.citedArticles.length === 0);

  const askLines = sourceQuestions.map(
    (row) =>
      `${row.question} — asked ${row.asks} time${row.asks === 1 ? "" : "s"} by ${row.members} member${row.members === 1 ? "" : "s"}` +
      (row.intents.length > 0 ? ` (intent: ${row.intents.join(", ")})` : ""),
  );

  const todayLines =
    coveredRows.length > 0
      ? coveredRows.map(
          (row) =>
            `${row.question} — partly answered by ${row.citedArticles.join(", ")}`,
        )
      : [
          "No article answered these questions: none cleared the relevance floor, so the assistant could only point the member to Support.",
        ];

  const missingLines =
    uncoveredRows.length > 0
      ? [
          `${uncoveredRows.length} of ${sourceQuestions.length} recorded question${sourceQuestions.length === 1 ? "" : "s"} got no article at all.`,
          "Write the rule, the steps the member follows and the limits of what is possible. One topic per article, plain text, under 60 lines.",
        ]
      : [
          "These questions are already partly covered. Extend the existing articles rather than duplicating them, and check the cited articles above for what is missing.",
        ];

  const sourceLines = sourceQuestions.map(
    (row) =>
      `${row.question} — first asked ${row.firstAskedAt.slice(0, 10)}, last asked ${row.lastAskedAt.slice(0, 10)}, ${row.coveredTurns} covered / ${row.notCoveredTurns} not covered turns`,
  );

  return toPlainText(
    [
      title,
      "",
      section("What members ask", askLines),
      "",
      section("What the assistant answers today", todayLines),
      "",
      section("What is still missing", missingLines),
      "",
      section("Suggested keywords", suggestedKeywords.length > 0 ? [suggestedKeywords.join(", ")] : ["None detected."]),
      "",
      section("Recorded source questions", sourceLines),
      "",
      section("Review notes", notes?.trim() ? [notes.trim()] : ["None recorded."]),
      "",
      `Drafted from ${asks} recorded assistant turn${asks === 1 ? "" : "s"} in the last ${DRAFT_WINDOW_DAYS} days. Review every line before publishing: this article is what the assistant will answer members from.`,
    ].join("\n"),
  );
}

/**
 * Read the recorded turns for the requested questions and build the draft
 * preview. Nothing is written: the caller decides whether to save it.
 */
export async function buildDraftPreview(
  input: SaveKnowledgeDraftInput & { now?: Date },
): Promise<KnowledgeDraftPreview> {
  const keys = (input.questionKeys ?? [])
    .map((key) => normalizeQuestionKey(key))
    .filter((key) => key.length > 0);
  const single = input.question ? normalizeQuestionKey(input.question) : "";
  if (keys.length === 0 && !single) {
    throw new SupportValidationError(
      "Provide a question or at least one question key to draft an article from",
    );
  }

  const now = input.now ?? new Date();
  const start = new Date(now.getTime() - DRAFT_WINDOW_DAYS * 86_400_000);
  const rows = await prisma.aiInvocation.findMany({
    where: {
      kind: "answer",
      question: { not: null },
      createdAt: { gte: start, lt: now },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_INVOCATION_SCAN,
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
  });

  const grouped = groupQuestionInsights(rows as InvocationRow[], []);
  const wanted = new Set([...keys, ...(single ? [single] : [])]);
  const matched = grouped.filter((row) => wanted.has(row.key));

  const sourceQuestions: DraftSourceQuestion[] = matched
    .slice(0, MAX_SOURCE_QUESTIONS)
    .map((row) => ({
      key: row.key,
      question: row.question,
      asks: row.count,
      members: row.members,
      coveredTurns: row.coveredTurns,
      notCoveredTurns: row.notCoveredTurns,
      intents: row.intents,
      citedArticles: row.sources,
      firstAskedAt: row.firstAskedAt,
      lastAskedAt: row.lastAskedAt,
    }));

  // A question with no recorded turns yet (typed by hand, or older than the
  // telemetry window) still deserves a draft: record it with zero asks.
  if (sourceQuestions.length === 0 && single) {
    sourceQuestions.push({
      key: single,
      question: input.question!.trim(),
      asks: 0,
      members: 0,
      coveredTurns: 0,
      notCoveredTurns: 0,
      intents: [],
      citedArticles: [],
      firstAskedAt: now.toISOString(),
      lastAskedAt: now.toISOString(),
    });
  }
  if (sourceQuestions.length === 0) {
    throw new SupportValidationError(
      "No recorded assistant turns match those questions in the last 90 days",
    );
  }

  const title = (input.title?.trim() || titleFromQuestion(sourceQuestions[0]!.question)).slice(0, 200);
  const collection = input.collection?.trim().slice(0, 120) || "Member questions";
  const suggestedKeywords = keywordsFrom(sourceQuestions.map((row) => row.question));
  const asks = sourceQuestions.reduce((sum, row) => sum + row.asks, 0);

  return {
    title,
    collection,
    content: composeDraftBody({
      title,
      collection,
      sourceQuestions,
      suggestedKeywords,
      ...(input.notes ? { notes: input.notes } : {}),
    }),
    sourceQuestions,
    suggestedKeywords,
    covered: sourceQuestions.some((row) => row.citedArticles.length > 0),
    asks,
  };
}

export interface SavedKnowledgeDraft {
  document: KnowledgeDocumentView;
  content: string;
  chunks: Array<{
    id: string;
    index: number;
    content: string;
    tokenCount: number;
    hash: string;
    createdAt: string;
  }>;
  sourceQuestions: DraftSourceQuestion[];
  suggestedKeywords: string[];
}

/**
 * Save a draft `KnowledgeDocument` (status `DRAFT`, no chunks, therefore not
 * retrievable) and optionally publish it in the same call.
 */
export async function saveKnowledgeDraft(
  req: AuthedRequest,
  input: SaveKnowledgeDraftInput,
): Promise<SavedKnowledgeDraft> {
  const preview = await buildDraftPreview(input);
  const title = (input.title?.trim() || preview.title).slice(0, 200);
  if (title.length < 2) {
    throw new SupportValidationError("Title must be at least 2 characters");
  }
  const content = toPlainText(input.content?.trim() || preview.content);
  if (content.length < 10) {
    throw new SupportValidationError("Draft content must be at least 10 characters");
  }
  if (content.length > 600_000) {
    throw new SupportValidationError("Draft is too large (max 600,000 characters)");
  }
  const collection = input.collection?.trim().slice(0, 120) || preview.collection;

  const created = await prisma.knowledgeDocument.create({
    data: {
      articleId: `doc.${slugify(title)}-${randomBytes(3).toString("hex")}`,
      sourceType: "draft",
      sourceRef: "ai-support:insights",
      title,
      locale: "en",
      contentHash: sha256(content),
      // DRAFT is deliberately not INDEXED/PROCESSING, so retrieval ignores it
      // until a staff member publishes.
      status: "DRAFT",
      category: collection || null,
      content,
      fileName: `${slugify(title)}.txt`,
      mimeType: "text/plain",
      byteSize: Buffer.byteLength(content, "utf8"),
      uploadedById: req.user!.id,
    },
  });

  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_DRAFT_CREATED",
    entityType: "KnowledgeDocument",
    entityId: created.id,
    action: "knowledge.draft",
    metadata: {
      title: created.title,
      collection: created.category,
      sourceQuestions: preview.sourceQuestions.length,
      asks: preview.asks,
    },
  });

  if (input.publish) {
    return publishKnowledgeDraft(req, created.id, preview);
  }

  const saved = await getKnowledgeDocument(created.id);
  return {
    document: saved.document,
    content: saved.content,
    chunks: saved.chunks,
    sourceQuestions: preview.sourceQuestions,
    suggestedKeywords: preview.suggestedKeywords,
  };
}

/** List the drafts waiting for review, newest first. */
export async function listKnowledgeDrafts() {
  const now = new Date();
  const docs = await prisma.knowledgeDocument.findMany({
    where: { status: "DRAFT", archivedAt: null },
    include: { _count: { select: { chunks: true } } },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  const ownerIds = Array.from(
    new Set(docs.map((doc) => doc.uploadedById).filter((id): id is string => Boolean(id))),
  );
  const owners = ownerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: ownerIds } },
        select: { id: true, email: true, displayName: true, firstName: true, lastName: true },
      })
    : [];
  const ownerById = new Map(
    owners.map((owner) => [
      owner.id,
      owner.displayName?.trim() ||
        [owner.firstName, owner.lastName].filter(Boolean).join(" ").trim() ||
        owner.email,
    ]),
  );
  return {
    documents: docs.map((doc) =>
      serializeDocument(doc, doc.uploadedById ? ownerById.get(doc.uploadedById) ?? null : null, now),
    ),
    generatedAt: now.toISOString(),
  };
}

/**
 * Publish a saved draft: chunk it, mark it indexed and start the best-effort
 * embedding pass. Only a `DRAFT` document can be published, so a live article
 * is never re-chunked behind a staff member's back.
 */
export async function publishKnowledgeDraft(
  req: AuthedRequest,
  id: string,
  preview?: KnowledgeDraftPreview,
): Promise<SavedKnowledgeDraft> {
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id } });
  if (!doc) throw new SupportNotFoundError("Document not found");
  if (doc.archivedAt) throw new SupportValidationError("Document is archived");
  if (doc.status.toUpperCase() !== "DRAFT") {
    throw new SupportValidationError(
      `Only a draft can be published (current status: ${doc.status})`,
    );
  }
  const chunks = await reindexDocument(id);
  // Embedding is best-effort: without a provider the article stays lexically
  // searchable, which is how every uploaded document behaves today.
  void indexKnowledgeDocumentById(id, { force: true }).catch((err) =>
    logger.warn({ err, documentId: id }, "ai_support.draft_embedding_failed"),
  );
  await auditAction(req, {
    eventType: "AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED",
    entityType: "KnowledgeDocument",
    entityId: id,
    action: "knowledge.draft.publish",
    metadata: {
      title: doc.title,
      collection: doc.category,
      chunks,
      ...(preview ? { sourceQuestions: preview.sourceQuestions.length } : {}),
    },
  });
  const published = await getKnowledgeDocument(id);
  return {
    document: published.document,
    content: published.content,
    chunks: published.chunks,
    sourceQuestions: preview?.sourceQuestions ?? [],
    suggestedKeywords: [],
  };
}