import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthedRequest } from "../src/middleware/auth.js";

const prismaMock = vi.hoisted(() => ({
  aiInvocation: { findMany: vi.fn() },
  knowledgeDocument: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  knowledgeChunk: { deleteMany: vi.fn(), createMany: vi.fn() },
  user: { findMany: vi.fn() },
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: prismaMock }));

// The draft lifecycle is tested against the knowledge module's own contracts:
// the document/indexer/audit boundaries are mocked so a failure points at the
// draft code, not at chunking, embedding or the audit writer.
const agentMock = vi.hoisted(() => ({
  getKnowledgeDocument: vi.fn(async (id: string) => ({
    document: { id, status: "draft", title: "Drafted article" },
    content: "plain text body",
    chunks: [],
  })),
  reindexDocument: vi.fn(async () => 3),
  serializeDocument: vi.fn((doc: { id: string }) => ({
    id: doc.id,
    status: "draft",
    title: "Drafted article",
  })),
  slugify: (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "draft",
}));
vi.mock("../src/modules/ai-support/agent.js", () => agentMock);

const indexerMock = vi.hoisted(() => ({
  indexKnowledgeDocumentById: vi.fn(async () => ({ indexed: 0 })),
}));
vi.mock("../src/modules/ai/indexer.js", () => indexerMock);

const auditMock = vi.hoisted(() => ({ recordAuditEvent: vi.fn(async () => undefined) }));
vi.mock("../src/lib/audit.js", () => auditMock);

import {
  buildDraftPreview,
  composeDraftBody,
  listKnowledgeDrafts,
  publishKnowledgeDraft,
  saveKnowledgeDraft,
  type DraftSourceQuestion,
} from "../src/modules/ai-support/knowledgeDraft.js";
import { normalizeQuestionKey } from "../src/modules/ai-support/insights.js";
import { SupportNotFoundError, SupportValidationError } from "../src/modules/ai-support/shared.js";

/**
 * Draft knowledge articles from member questions.
 *
 * These run in `test:unit`: the database, the indexer and the audit writer are
 * mocked, so the suite checks the draft contract — plain-text body, `DRAFT`
 * status that retrieval ignores, provenance, and the publish gate.
 */

const staff = { user: { id: "staff-1" } } as unknown as AuthedRequest;

function sourceQuestion(
  overrides: Partial<DraftSourceQuestion> & { question: string },
): DraftSourceQuestion {
  return {
    key: normalizeQuestionKey(overrides.question),
    asks: 4,
    members: 3,
    coveredTurns: 2,
    notCoveredTurns: 2,
    intents: ["GENERAL"],
    citedArticles: ["saved-talent"],
    firstAskedAt: "2026-12-01T09:00:00.000Z",
    lastAskedAt: "2026-12-20T09:00:00.000Z",
    ...overrides,
  };
}

function invocationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: `inv-${Math.random().toString(36).slice(2)}`,
    question: "How do I save a freelancer?",
    intent: "GENERAL",
    answeredBy: "knowledge",
    outcome: "ok",
    grounded: true,
    confidence: "HIGH",
    sources: ["saved-talent"],
    latencyMs: 100,
    actionRequest: false,
    userId: "member-1",
    createdAt: new Date("2026-12-20T10:00:00.000Z"),
    ...overrides,
  };
}

describe("the drafted article body", () => {
  it("is plain text with no Markdown markers", () => {
    const body = composeDraftBody({
      title: "How do I save a freelancer",
      collection: "Member questions",
      sourceQuestions: [
        sourceQuestion({ question: "How do I save a freelancer?" }),
        sourceQuestion({
          question: "Can I save a suspended freelancer?",
          citedArticles: [],
          coveredTurns: 0,
          notCoveredTurns: 3,
        }),
      ],
      suggestedKeywords: ["save", "freelancer", "suspended"],
      notes: "Confirm the suspended-account rule.",
    });
    expect(body).not.toContain("**");
    expect(body).not.toMatch(/(^|\n)\s*#{1,6}\s/);
    expect(body).not.toMatch(/(^|\n)\s*[-*+]\s/);
    expect(body).not.toContain("`");
    expect(body).toContain("How do I save a freelancer");
    expect(body).toContain("saved-talent");
    expect(body).toContain("save, freelancer, suspended");
    expect(body).toContain("Confirm the suspended-account rule.");
  });

  it("says so plainly when no article answered the question", () => {
    const body = composeDraftBody({
      title: "Invoice in Amharic",
      collection: "Member questions",
      sourceQuestions: [
        sourceQuestion({
          question: "Can I get my invoice in Amharic?",
          citedArticles: [],
          coveredTurns: 0,
          notCoveredTurns: 5,
        }),
      ],
      suggestedKeywords: ["invoice", "amharic"],
    });
    expect(body).toContain("none cleared the relevance floor");
    expect(body).toContain("1 of 1 recorded question got no article at all.");
    expect(body).toContain("None recorded.");
  });
});

describe("building a draft preview", () => {
  beforeEach(() => {
    prismaMock.aiInvocation.findMany.mockReset();
    prismaMock.knowledgeDocument.create.mockReset();
    prismaMock.knowledgeDocument.findUnique.mockReset();
    prismaMock.knowledgeDocument.findMany.mockReset();
    agentMock.reindexDocument.mockClear();
    agentMock.getKnowledgeDocument.mockClear();
    indexerMock.indexKnowledgeDocumentById.mockClear();
    auditMock.recordAuditEvent.mockClear();
  });

  it("refuses to draft without a question", async () => {
    await expect(buildDraftPreview({})).rejects.toBeInstanceOf(SupportValidationError);
  });

  it("groups the recorded turns and reports coverage and keywords", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([
      invocationRow({ id: "1", userId: "a" }),
      invocationRow({ id: "2", userId: "b", sources: [] }),
      invocationRow({ id: "3", userId: "a", question: "how do i save a freelancer?" }),
      invocationRow({
        id: "4",
        userId: "c",
        question: "Can I get my invoice in Amharic?",
        sources: [],
        intent: "RECEIPTS",
      }),
    ]);
    const preview = await buildDraftPreview({
      questionKeys: [normalizeQuestionKey("How do I save a freelancer?")],
      now: new Date("2026-12-26T12:00:00.000Z"),
    });
    expect(preview.sourceQuestions).toHaveLength(1);
    expect(preview.sourceQuestions[0]!.asks).toBe(3);
    expect(preview.sourceQuestions[0]!.members).toBe(2);
    expect(preview.sourceQuestions[0]!.coveredTurns).toBe(2);
    expect(preview.sourceQuestions[0]!.notCoveredTurns).toBe(1);
    expect(preview.covered).toBe(true);
    expect(preview.asks).toBe(3);
    // The derived title drops the trailing question mark.
    expect(preview.title).toBe("How do I save a freelancer");
    expect(preview.collection).toBe("Member questions");
    expect(preview.suggestedKeywords).toContain("freelancer");
    expect(preview.suggestedKeywords).not.toContain("how");
    expect(preview.content).toContain("How do I save a freelancer?");
    // The window is bounded and only answer turns are read.
    expect(prismaMock.aiInvocation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ kind: "answer", question: { not: null } }),
        take: 5_000,
      }),
    );
  });

  it("keeps a hand-typed question that has no recorded turns", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([]);
    const preview = await buildDraftPreview({
      question: "Can I export my invoices as a PDF?",
    });
    expect(preview.sourceQuestions).toHaveLength(1);
    expect(preview.sourceQuestions[0]!.asks).toBe(0);
    expect(preview.covered).toBe(false);
    expect(preview.title).toBe("Can I export my invoices as a PDF");
  });

  it("refuses keys that match nothing in the window", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([invocationRow()]);
    await expect(
      buildDraftPreview({ questionKeys: ["a question nobody asked"] }),
    ).rejects.toBeInstanceOf(SupportValidationError);
  });

  it("derives a title from the question and honours staff overrides", async () => {
    prismaMock.aiInvocation.findMany.mockResolvedValue([invocationRow()]);
    const preview = await buildDraftPreview({
      question: "what are the platform fees",
      title: "  Platform and payment fees  ",
      collection: "Fees",
      notes: "Merged from the fees article.",
    });
    expect(preview.title).toBe("Platform and payment fees");
    expect(preview.collection).toBe("Fees");
    expect(preview.content).toContain("Merged from the fees article.");
  });
});

describe("saving and publishing a draft", () => {
  beforeEach(() => {
    prismaMock.aiInvocation.findMany.mockReset();
    prismaMock.knowledgeDocument.create.mockReset();
    prismaMock.knowledgeDocument.findUnique.mockReset();
    prismaMock.knowledgeDocument.findMany.mockReset();
    prismaMock.user.findMany.mockReset();
    agentMock.reindexDocument.mockClear();
    agentMock.getKnowledgeDocument.mockClear();
    agentMock.serializeDocument.mockClear();
    indexerMock.indexKnowledgeDocumentById.mockClear();
    auditMock.recordAuditEvent.mockClear();
    prismaMock.aiInvocation.findMany.mockResolvedValue([invocationRow()]);
  });

  it("saves a DRAFT document that retrieval ignores, with provenance", async () => {
    prismaMock.knowledgeDocument.create.mockResolvedValue({ id: "doc-1" });
    const saved = await saveKnowledgeDraft(staff, {
      question: "How do I save a freelancer?",
    });

    expect(prismaMock.knowledgeDocument.create).toHaveBeenCalledTimes(1);
    const data = prismaMock.knowledgeDocument.create.mock.calls[0]![0].data;
    expect(data.status).toBe("DRAFT");
    expect(data.sourceType).toBe("draft");
    expect(data.sourceRef).toBe("ai-support:insights");
    expect(data.articleId).toMatch(/^doc\./);
    expect(data.content).not.toContain("**");
    expect(data.fileName).toMatch(/\.txt$/);
    expect(data.uploadedById).toBe("staff-1");
    // A draft is not chunked, so it cannot be retrieved.
    expect(prismaMock.knowledgeChunk.createMany).not.toHaveBeenCalled();
    expect(indexerMock.indexKnowledgeDocumentById).not.toHaveBeenCalled();
    expect(agentMock.reindexDocument).not.toHaveBeenCalled();
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "AI_SUPPORT_KNOWLEDGE_DRAFT_CREATED" }),
    );
    expect(saved.document.id).toBe("doc-1");
    expect(saved.sourceQuestions).toHaveLength(1);
  });

  it("publishes in the same call when asked", async () => {
    prismaMock.knowledgeDocument.create.mockResolvedValue({ id: "doc-2" });
    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: "doc-2",
      title: "Drafted",
      category: "Member questions",
      status: "DRAFT",
      archivedAt: null,
    });
    await saveKnowledgeDraft(staff, {
      question: "How do I save a freelancer?",
      publish: true,
    });
    expect(agentMock.reindexDocument).toHaveBeenCalledWith("doc-2");
    expect(indexerMock.indexKnowledgeDocumentById).toHaveBeenCalledWith("doc-2", {
      force: true,
    });
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED" }),
    );
  });

  it("publishes only a draft, never a live or archived article", async () => {
    prismaMock.knowledgeDocument.findUnique.mockResolvedValue(null);
    await expect(publishKnowledgeDraft(staff, "missing")).rejects.toBeInstanceOf(
      SupportNotFoundError,
    );

    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: "doc-3",
      status: "INDEXED",
      archivedAt: null,
    });
    await expect(publishKnowledgeDraft(staff, "doc-3")).rejects.toBeInstanceOf(
      SupportValidationError,
    );

    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: "doc-4",
      status: "DRAFT",
      archivedAt: new Date(),
    });
    await expect(publishKnowledgeDraft(staff, "doc-4")).rejects.toBeInstanceOf(
      SupportValidationError,
    );

    prismaMock.knowledgeDocument.findUnique.mockResolvedValue({
      id: "doc-5",
      title: "Drafted",
      category: null,
      status: "DRAFT",
      archivedAt: null,
    });
    await publishKnowledgeDraft(staff, "doc-5");
    expect(agentMock.reindexDocument).toHaveBeenCalledWith("doc-5");
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED" }),
    );
  });

  it("lists the drafts waiting for review", async () => {
    prismaMock.knowledgeDocument.findMany.mockResolvedValue([
      { id: "doc-6", uploadedById: "staff-1" },
    ]);
    prismaMock.user.findMany.mockResolvedValue([
      { id: "staff-1", email: "staff@yekis.com", displayName: "Staff", firstName: null, lastName: null },
    ]);
    const result = await listKnowledgeDrafts();
    expect(prismaMock.knowledgeDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "DRAFT", archivedAt: null }),
      }),
    );
    expect(agentMock.serializeDocument).toHaveBeenCalled();
    expect(result.documents).toHaveLength(1);
  });
});