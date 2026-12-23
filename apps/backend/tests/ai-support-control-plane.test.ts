import express from "express";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "express-async-errors";
import { prisma } from "../src/lib/prisma.js";
import { aiSupportRouter } from "../src/modules/ai-support/ai-support.routes.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";

/**
 * AI Support Center control plane - HTTP integration contract.
 *
 * Exercises the mounted router against the real test database: permission
 * ladder, lazy idempotent defaults, agent config versioning, knowledge upload,
 * workflow dry runs, conversation/handoff mutations, memory erasure, eval
 * scenarios, security service accounts/approvals and workspace settings.
 * Every fixture this file creates is tracked and removed, and the global
 * agent config/settings rows are restored to their pre-test snapshot.
 */

const app: Express = express();
app.use(express.json());
app.use("/api/v1/ai-support", aiSupportRouter);

const STAMP = Date.now();
const userIds: string[] = [];
const conversationIds: string[] = [];
const workflowIds: string[] = [];
const scenarioIds: string[] = [];
const knowledgeDocIds: string[] = [];

let admin: Awaited<ReturnType<typeof makeUser>>;
let support: Awaited<ReturnType<typeof makeUser>>;
let member: Awaited<ReturnType<typeof makeUser>>;
let invitee: Awaited<ReturnType<typeof makeUser>>;
let adminAuth = "";
let supportAuth = "";
let memberAuth = "";

let originalConfig: Record<string, unknown> | null = null;
let originalVersionIds: string[] = [];
let originalSettings: Array<{
  key: string;
  category: string;
  value: unknown;
  updatedById: string | null;
}> = [];

let phoneSeq = 0;

async function makeUser(options: {
  label: string;
  role?: "CLIENT" | "FREELANCER";
  staffRole?: "SUPER_ADMIN" | "SUPPORT" | null;
}) {
  phoneSeq += 1;
  const user = await prisma.user.create({
    data: {
      email: `ai-support-${options.label}-${STAMP}-${phoneSeq}@test.et`,
      phone: `+2519${String(
        (Number(String(STAMP).slice(-6)) * 100 + phoneSeq) % 1_000_000_000,
      ).padStart(9, "0")}`,
      passwordHash: "not-a-real-hash",
      role: options.role ?? "CLIENT",
      staffRole: options.staffRole ?? null,
      firstName: "AI",
      lastName: options.label,
      displayName: `AI ${options.label}`,
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  userIds.push(user.id);
  return user;
}

async function bearerFor(user: Awaited<ReturnType<typeof makeUser>>) {
  const session = await createAuthTokens(
    {
      id: user.id,
      role: user.role,
      ucid: user.ucid,
      staffRole: user.staffRole,
    },
    ["pwd"],
  );
  return `Bearer ${session.accessToken}`;
}

async function cleanupFixtures() {
  if (conversationIds.length > 0) {
    await prisma.aiConversationMeta.deleteMany({
      where: { conversationId: { in: conversationIds } },
    });
    await prisma.chatMessage.deleteMany({
      where: { conversationId: { in: conversationIds } },
    });
    await prisma.conversationParticipant.deleteMany({
      where: { conversationId: { in: conversationIds } },
    });
    await prisma.chatEmailReminder.deleteMany({
      where: { conversationId: { in: conversationIds } },
    });
    await prisma.conversation.deleteMany({
      where: { id: { in: conversationIds } },
    });
  }
  if (scenarioIds.length > 0) {
    await prisma.aiEvalRun.deleteMany({
      where: { scenarioId: { in: scenarioIds } },
    });
    await prisma.aiEvalScenario.deleteMany({
      where: { id: { in: scenarioIds } },
    });
  }
  if (workflowIds.length > 0) {
    await prisma.aiWorkflowRun.deleteMany({
      where: { workflowId: { in: workflowIds } },
    });
    await prisma.aiWorkflow.deleteMany({
      where: { id: { in: workflowIds } },
    });
  }
  if (knowledgeDocIds.length > 0) {
    await prisma.knowledgeChunk.deleteMany({
      where: { documentId: { in: knowledgeDocIds } },
    });
    await prisma.knowledgeDocument.deleteMany({
      where: { id: { in: knowledgeDocIds } },
    });
  }
  if (userIds.length > 0) {
    await prisma.aiInvocation.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          ...(conversationIds.length > 0
            ? [{ conversationId: { in: conversationIds } }]
            : []),
        ],
      },
    });
    await prisma.aiMemoryRecord.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          ...(conversationIds.length > 0
            ? [{ conversationId: { in: conversationIds } }]
            : []),
        ],
      },
    });
    await prisma.aiApprovalRequest.deleteMany({
      where: {
        OR: [
          { requestedById: { in: userIds } },
          { decidedById: { in: userIds } },
        ],
      },
    });
    await prisma.aiToolSetting.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    await prisma.aiWorkflow.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.aiEvalScenario.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

async function restoreGlobalState() {
  if (originalConfig) {
    const { id: _id, createdAt: _c, updatedAt: _u, ...data } = originalConfig;
    await prisma.aiAgentConfig.update({
      where: { id: "default" },
      data: data as never,
    });
  }
  if (originalVersionIds.length > 0) {
    await prisma.aiAgentConfigVersion.deleteMany({
      where: { id: { notIn: originalVersionIds } },
    });
  }
  if (originalSettings.length > 0) {
    const keys = originalSettings.map((row) => row.key);
    await prisma.aiSetting.deleteMany({ where: { key: { notIn: keys } } });
    for (const row of originalSettings) {
      await prisma.aiSetting.upsert({
        where: { key: row.key },
        create: {
          key: row.key,
          category: row.category,
          value: row.value as never,
          updatedById: row.updatedById,
        },
        update: {
          category: row.category,
          value: row.value as never,
          updatedById: row.updatedById,
        },
      });
    }
  }
}

beforeAll(async () => {
  admin = await makeUser({ label: "admin", role: "CLIENT", staffRole: "SUPER_ADMIN" });
  support = await makeUser({ label: "support", role: "CLIENT", staffRole: "SUPPORT" });
  member = await makeUser({ label: "member", role: "CLIENT" });
  invitee = await makeUser({ label: "invitee", role: "CLIENT" });
  adminAuth = await bearerFor(admin);
  supportAuth = await bearerFor(support);
  memberAuth = await bearerFor(member);

  // First request seeds configuration/settings/tools/built-in eval scenarios.
  const seeded = await request(app)
    .get("/api/v1/ai-support/shell")
    .set("Authorization", adminAuth);
  expect(seeded.status).toBe(200);

  originalConfig = (await prisma.aiAgentConfig.findUniqueOrThrow({
    where: { id: "default" },
  })) as unknown as Record<string, unknown>;
  originalVersionIds = (
    await prisma.aiAgentConfigVersion.findMany({ select: { id: true } })
  ).map((row) => row.id);
  const settings = await prisma.aiSetting.findMany();
  originalSettings = settings.map((row) => ({
    key: row.key,
    category: row.category,
    value: row.value,
    updatedById: row.updatedById,
  }));
});

afterAll(async () => {
  // Let best-effort invocation telemetry settle before deleting the fixtures.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await cleanupFixtures();
  await restoreGlobalState();
});

describe("AI Support control plane API", () => {
  it("enforces authentication, support.handle and settings.manage", async () => {
    const anonymous = await request(app).get("/api/v1/ai-support/shell");
    expect(anonymous.status).toBe(401);

    const memberAttempt = await request(app)
      .get("/api/v1/ai-support/shell")
      .set("Authorization", memberAuth);
    expect(memberAttempt.status).toBe(403);

    const supportRead = await request(app)
      .get("/api/v1/ai-support/shell")
      .set("Authorization", supportAuth);
    expect(supportRead.status).toBe(200);
    expect(typeof supportRead.body.agent).toBe("object");
    expect(typeof supportRead.body.counts.openConversations).toBe("number");

    const supportWrite = await request(app)
      .put("/api/v1/ai-support/agent-config")
      .set("Authorization", supportAuth)
      .send({ name: "Not Allowed" });
    expect(supportWrite.status).toBe(403);
    expect(supportWrite.body.error).toBe("PERMISSION_DENIED");

    const adminRead = await request(app)
      .get("/api/v1/ai-support/agent-config")
      .set("Authorization", adminAuth);
    expect(adminRead.status).toBe(200);
    expect(adminRead.body.config.id).toBe("default");
  });

  it("returns persisted shell, overview, analytics and settings data", async () => {
    const shell = await request(app)
      .get("/api/v1/ai-support/shell")
      .set("Authorization", supportAuth);
    expect(shell.status).toBe(200);
    expect(typeof shell.body.agent.name).toBe("string");
    expect(typeof shell.body.agent.version).toBe("number");
    expect(Array.isArray(shell.body.notifications)).toBe(true);

    const overview = await request(app)
      .get("/api/v1/ai-support/overview?range=7d")
      .set("Authorization", supportAuth);
    expect(overview.status).toBe(200);
    expect(overview.body.range).toBe("7d");
    expect(overview.body.summary).toBeTruthy();
    expect(Array.isArray(overview.body.metricTrend.volume)).toBe(true);

    const analytics = await request(app)
      .get("/api/v1/ai-support/analytics?period=30d")
      .set("Authorization", supportAuth);
    expect(analytics.status).toBe(200);
    expect(analytics.body.period).toBe("30d");
    expect(analytics.body.summary.totalConversations).toBeGreaterThanOrEqual(0);

    const settings = await request(app)
      .get("/api/v1/ai-support/settings")
      .set("Authorization", adminAuth);
    expect(settings.status).toBe(200);
    expect(settings.body.system.databaseOk).toBe(true);
    expect(settings.body.settings.general.workspaceIdentifier).toBeTruthy();
  });

  it("saves agent configuration as immutable versions and restores one", async () => {
    const before = await request(app)
      .get("/api/v1/ai-support/agent-config")
      .set("Authorization", adminAuth);
    const previousVersion = before.body.config.version as number;

    const update = await request(app)
      .put("/api/v1/ai-support/agent-config")
      .set("Authorization", adminAuth)
      .send({
        name: `Control Plane Test Agent ${STAMP}`,
        tone: "FRIENDLY",
        confidenceThreshold: 0.6,
        changeNote: "Integration test update",
      });
    expect(update.status).toBe(200);
    expect(update.body.config.name).toBe(`Control Plane Test Agent ${STAMP}`);
    expect(update.body.config.tone).toBe("FRIENDLY");
    expect(update.body.config.version).toBe(previousVersion + 1);

    const versions = await request(app)
      .get("/api/v1/ai-support/agent-config/versions")
      .set("Authorization", adminAuth);
    expect(versions.status).toBe(200);
    const latest = versions.body.versions.find(
      (row: { note?: string | null }) => row.note === "Integration test update",
    );
    expect(latest).toBeTruthy();
    expect(latest.version).toBe(previousVersion + 1);

    const restore = await request(app)
      .post(`/api/v1/ai-support/agent-config/versions/${latest.id}/restore`)
      .set("Authorization", adminAuth);
    expect(restore.status).toBe(200);
    expect(restore.body.config.name).toBe(`Control Plane Test Agent ${STAMP}`);
    expect(restore.body.config.version).toBe(previousVersion + 2);
  });

  it("uploads, lists, reads, retrieves and archives a knowledge document", async () => {
    const title = `Integration Test Article ${STAMP}`;
    const upload = await request(app)
      .post("/api/v1/ai-support/knowledge/upload")
      .set("Authorization", adminAuth)
      .send({
        title,
        content:
          "Yekis escrow releases milestone funds when the client accepts the delivered work. This is a test knowledge article body.",
        collection: "Support Operations",
        fileName: "integration-test.md",
      });
    expect(upload.status).toBe(201);
    const docId = upload.body.document.id as string;
    knowledgeDocIds.push(docId);
    expect(upload.body.document.title).toBe(title);
    expect(upload.body.chunks.length).toBeGreaterThan(0);

    const list = await request(app)
      .get(`/api/v1/ai-support/knowledge?q=${encodeURIComponent(title)}`)
      .set("Authorization", supportAuth);
    expect(list.status).toBe(200);
    expect(
      list.body.documents.some((row: { id: string }) => row.id === docId),
    ).toBe(true);

    const detail = await request(app)
      .get(`/api/v1/ai-support/knowledge/docs/${docId}`)
      .set("Authorization", supportAuth);
    expect(detail.status).toBe(200);
    expect(detail.body.document.id).toBe(docId);

    const retrieval = await request(app)
      .post("/api/v1/ai-support/knowledge/retrieval-test")
      .set("Authorization", supportAuth)
      .send({ query: "When does escrow release milestone funds?", topK: 5 });
    expect(retrieval.status).toBe(200);

    const archive = await request(app)
      .delete(`/api/v1/ai-support/knowledge/docs/${docId}`)
      .set("Authorization", adminAuth);
    expect(archive.status).toBe(200);
  });

  it("validates, publishes and dry-runs a workflow without side effects", async () => {
    const create = await request(app)
      .post("/api/v1/ai-support/workflows")
      .set("Authorization", adminAuth)
      .send({
        name: `Integration Test Workflow ${STAMP}`,
        description: "Tests the workflow dry-run control plane.",
        category: "Support",
        trigger: "manual",
      });
    expect(create.status).toBe(201);
    const workflowId = create.body.workflow.id as string;
    workflowIds.push(workflowId);
    expect(create.body.workflow.status).toBe("draft");

    const publish = await request(app)
      .post(`/api/v1/ai-support/workflows/${workflowId}/publish`)
      .set("Authorization", adminAuth);
    expect(publish.status).toBe(200);
    expect(publish.body.workflow.status).toBe("published");
    expect(publish.body.workflow.version).toBeGreaterThan(1);

    const run = await request(app)
      .post(`/api/v1/ai-support/workflows/${workflowId}/run`)
      .set("Authorization", adminAuth)
      .send({ dryRun: true });
    expect(run.status).toBe(201);
    expect(run.body.run.status).toBe("success");
    expect(run.body.run.output.mode).toBe("dry_run");

    const runDetail = await request(app)
      .get(`/api/v1/ai-support/workflows/runs/${run.body.run.id}`)
      .set("Authorization", supportAuth);
    expect(runDetail.status).toBe(200);
    expect(runDetail.body.output.mode).toBe("dry_run");
    expect(Array.isArray(runDetail.body.stepDetails)).toBe(true);
  });

  it("handles conversation replies, escalation handoff, notes and resolution", async () => {
    const conversation = await prisma.conversation.create({
      data: {
        type: "SUPPORT",
        creatorId: member.id,
        subject: `AI Support test ticket ${STAMP}`,
        participants: { create: [{ userId: member.id }] },
      },
    });
    conversationIds.push(conversation.id);

    const list = await request(app)
      .get(
        `/api/v1/ai-support/conversations?q=${encodeURIComponent(
          `AI Support test ticket ${STAMP}`,
        )}`,
      )
      .set("Authorization", supportAuth);
    expect(list.status).toBe(200);
    expect(
      list.body.items.some((row: { id: string }) => row.id === conversation.id),
    ).toBe(true);

    const reply = await request(app)
      .post(`/api/v1/ai-support/conversations/${conversation.id}/messages`)
      .set("Authorization", supportAuth)
      .send({ body: "A support agent is looking into this.", internal: false });
    expect(reply.status).toBe(201);

    const internalNote = await request(app)
      .post(`/api/v1/ai-support/conversations/${conversation.id}/messages`)
      .set("Authorization", supportAuth)
      .send({ body: "Internal triage note.", internal: true });
    expect(internalNote.status).toBe(201);

    const meta = await request(app)
      .patch(`/api/v1/ai-support/conversations/${conversation.id}/meta`)
      .set("Authorization", supportAuth)
      .send({
        priority: "high",
        tags: ["integration", "escrow"],
        summary: "Member needs escrow release guidance.",
        aiEnabled: false,
      });
    expect(meta.status).toBe(200);
    const metaRow = await prisma.aiConversationMeta.findUniqueOrThrow({
      where: { conversationId: conversation.id },
    });
    expect(metaRow.priority).toBe("high");
    expect(metaRow.tags).toEqual(["integration", "escrow"]);
    expect(metaRow.summary).toBe("Member needs escrow release guidance.");
    expect(metaRow.aiEnabled).toBe(false);

    const escalate = await request(app)
      .patch(`/api/v1/ai-support/conversations/${conversation.id}/status`)
      .set("Authorization", supportAuth)
      .send({ status: "escalated", reason: "Needs human review" });
    expect(escalate.status).toBe(200);

    const handoff = await request(app)
      .get("/api/v1/ai-support/handoff?tab=pending")
      .set("Authorization", supportAuth);
    expect(handoff.status).toBe(200);
    expect(
      handoff.body.items.some((row: { id: string }) => row.id === conversation.id),
    ).toBe(true);

    const assign = await request(app)
      .post(`/api/v1/ai-support/handoff/${conversation.id}/assign`)
      .set("Authorization", supportAuth)
      .send({ staffId: support.id });
    expect(assign.status).toBe(200);

    const note = await request(app)
      .post(`/api/v1/ai-support/handoff/${conversation.id}/notes`)
      .set("Authorization", supportAuth)
      .send({ note: "Handoff note for the team." });
    expect(note.status).toBe(201);

    const resolve = await request(app)
      .post(`/api/v1/ai-support/handoff/${conversation.id}/resolve`)
      .set("Authorization", supportAuth)
      .send({ note: "Resolved after member confirmation." });
    expect(resolve.status).toBe(200);
    const resolvedMeta = await prisma.aiConversationMeta.findUniqueOrThrow({
      where: { conversationId: conversation.id },
    });
    expect(resolvedMeta.status).toBe("RESOLVED");
    expect(resolvedMeta.resolutionSource).toBe("HUMAN");
  });

  it("manages memory records and completes an erasure request", async () => {
    const created = await request(app)
      .post("/api/v1/ai-support/memory/records")
      .set("Authorization", adminAuth)
      .send({
        userId: member.id,
        key: "pref.language",
        content: "Member prefers Amharic follow-ups.",
      });
    expect(created.status).toBe(201);
    expect(created.body.record).toBeTruthy();
    const recordId = created.body.record.id as string;

    const updated = await request(app)
      .patch(`/api/v1/ai-support/memory/records/${recordId}`)
      .set("Authorization", adminAuth)
      .send({ content: "Member prefers English follow-ups." });
    expect(updated.status).toBe(200);

    const stored = await prisma.aiMemoryRecord.findUniqueOrThrow({
      where: { id: recordId },
    });
    expect(stored.content).toBe("Member prefers English follow-ups.");

    const overview = await request(app)
      .get(`/api/v1/ai-support/memory?q=${encodeURIComponent("English follow-ups")}`)
      .set("Authorization", supportAuth);
    expect(overview.status).toBe(200);

    const erasure = await request(app)
      .post("/api/v1/ai-support/memory/erasure")
      .set("Authorization", adminAuth)
      .send({ userId: member.id, reason: "Integration test erasure" });
    expect(erasure.status).toBe(200);
    expect(erasure.body.recordsRemoved).toBeGreaterThanOrEqual(1);
    expect(erasure.body.request.status).toBe("completed");

    const remaining = await prisma.aiMemoryRecord.count({
      where: { id: recordId },
    });
    expect(remaining).toBe(0);
  });

  it("creates an eval scenario and persists a real run", async () => {
    const suite = `Regression ${STAMP}`;
    const create = await request(app)
      .post("/api/v1/ai-support/testing/scenarios")
      .set("Authorization", adminAuth)
      .send({
        name: `Fee policy scenario ${STAMP}`,
        suite,
        kind: "answer",
        question: "What commission does Yekis charge freelancers?",
        expectedKeywords: ["7%"],
        expectedArticleIds: ["fees"],
        severity: "normal",
      });
    expect(create.status).toBe(201);
    const scenarioId = create.body.scenario.id as string;
    scenarioIds.push(scenarioId);

    const run = await request(app)
      .post(`/api/v1/ai-support/testing/scenarios/${scenarioId}/run`)
      .set("Authorization", adminAuth);
    expect(run.status).toBe(201);
    expect(run.body.run.scenarioId).toBe(scenarioId);
    expect(typeof run.body.run.actualAnswer).toBe("string");
    expect(run.body.run.actualAnswer.length).toBeGreaterThan(0);

    const stored = await prisma.aiEvalRun.findFirst({
      where: { scenarioId },
      orderBy: { createdAt: "desc" },
    });
    expect(stored).toBeTruthy();
    expect(stored?.id).toBe(run.body.run.id);

    const overview = await request(app)
      .get(`/api/v1/ai-support/testing?suite=${encodeURIComponent(suite)}`)
      .set("Authorization", adminAuth);
    expect(overview.status).toBe(200);
    expect(
      overview.body.scenarios.some((row: { id: string }) => row.id === scenarioId),
    ).toBe(true);
  });

  it("hashes service account tokens, enforces approval policy and grants a staff role", async () => {
    const created = await request(app)
      .post("/api/v1/ai-support/security/service-accounts")
      .set("Authorization", adminAuth)
      .send({
        name: `Integration Bot ${STAMP}`,
        description: "Integration test service account",
        scopes: ["knowledge:read"],
      });
    expect(created.status).toBe(201);
    expect(created.body.token).toMatch(/^yk_sa_/);
    expect(created.body.serviceAccount.tokenPrefix).toBeTruthy();
    const storedSetting = await prisma.aiSetting.findUnique({
      where: { key: "security.serviceAccounts" },
    });
    const serialized = JSON.stringify(storedSetting?.value ?? []);
    expect(serialized).not.toContain(created.body.token);

    const revoke = await request(app)
      .post(
        `/api/v1/ai-support/security/service-accounts/${created.body.serviceAccount.id}/revoke`,
      )
      .set("Authorization", adminAuth);
    expect(revoke.status).toBe(200);
    expect(revoke.body.serviceAccount.status).toBe("revoked");

    const approval = await request(app)
      .post("/api/v1/ai-support/security/approvals")
      .set("Authorization", adminAuth)
      .send({
        action: "billing.issue_refund",
        summary: "Integration test refund request",
        amountMinor: 5_000,
      });
    expect(approval.status).toBe(201);
    const approvalId = approval.body.approval.id as string;

    const selfDenied = await request(app)
      .post(`/api/v1/ai-support/security/approvals/${approvalId}/decide`)
      .set("Authorization", adminAuth)
      .send({ decision: "APPROVED", note: "Self approval attempt" });
    expect(selfDenied.status).toBe(403);

    const policy = await request(app)
      .put("/api/v1/ai-support/security/approval-policy")
      .set("Authorization", adminAuth)
      .send({ allowSelfApproval: true });
    expect(policy.status).toBe(200);

    const decided = await request(app)
      .post(`/api/v1/ai-support/security/approvals/${approvalId}/decide`)
      .set("Authorization", adminAuth)
      .send({ decision: "APPROVED", note: "Approved by integration test" });
    expect(decided.status).toBe(200);
    expect(decided.body.approval.status).toBe("APPROVED");

    const invite = await request(app)
      .post("/api/v1/ai-support/security/invite")
      .set("Authorization", adminAuth)
      .send({ email: invitee.email, staffRole: "SUPPORT" });
    expect(invite.status).toBe(201);
    expect(invite.body.user.staffRole).toBe("SUPPORT");
  });

  it("updates workspace settings, manages integrations and resets a section", async () => {
    const update = await request(app)
      .put("/api/v1/ai-support/settings")
      .set("Authorization", adminAuth)
      .send({
        section: "general",
        values: { workspaceName: `Integration Workspace ${STAMP}` },
      });
    expect(update.status).toBe(200);

    const add = await request(app)
      .post("/api/v1/ai-support/settings/integrations")
      .set("Authorization", adminAuth)
      .send({
        name: `Integration Hook ${STAMP}`,
        description: "Test integration",
        endpoint: "https://example.test/hooks/ai-support",
      });
    expect(add.status).toBe(201);
    const integrationId = add.body.integration.id as string;

    const patch = await request(app)
      .patch(`/api/v1/ai-support/settings/integrations/${integrationId}`)
      .set("Authorization", adminAuth)
      .send({ description: "Updated integration description" });
    expect(patch.status).toBe(200);
    expect(patch.body.integration.description).toBe("Updated integration description");

    const remove = await request(app)
      .delete(`/api/v1/ai-support/settings/integrations/${integrationId}`)
      .set("Authorization", adminAuth);
    expect(remove.status).toBe(200);

    const reset = await request(app)
      .post("/api/v1/ai-support/settings/reset")
      .set("Authorization", adminAuth)
      .send({ section: "general" });
    expect(reset.status).toBe(200);
    expect(reset.body.settings.general.workspaceName).not.toBe(
      `Integration Workspace ${STAMP}`,
    );

    const monitoring = await request(app)
      .get("/api/v1/ai-support/settings/monitoring")
      .set("Authorization", adminAuth);
    expect(monitoring.status).toBe(200);
    expect(monitoring.body.system.databaseOk).toBe(true);
  });
});
