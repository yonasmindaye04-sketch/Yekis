-- AlterTable
ALTER TABLE "KnowledgeDocument" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "byteSize" INTEGER,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "content" TEXT,
ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "mimeType" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'INDEXED',
ADD COLUMN     "uploadedById" TEXT;

-- CreateTable
CREATE TABLE "AiAgentConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL DEFAULT 'Yekis Support Agent',
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "instructions" TEXT NOT NULL,
    "behaviorInstructions" TEXT NOT NULL DEFAULT '',
    "policyConstraints" TEXT NOT NULL DEFAULT '',
    "tone" TEXT NOT NULL DEFAULT 'PROFESSIONAL',
    "provider" TEXT NOT NULL DEFAULT 'auto',
    "model" TEXT NOT NULL DEFAULT 'auto',
    "temperature" DOUBLE PRECISION NOT NULL DEFAULT 0.4,
    "topP" DOUBLE PRECISION NOT NULL DEFAULT 0.9,
    "maxTokens" INTEGER NOT NULL DEFAULT 1200,
    "timeoutMs" INTEGER NOT NULL DEFAULT 20000,
    "retrievalTopK" INTEGER NOT NULL DEFAULT 4,
    "confidenceThreshold" DOUBLE PRECISION NOT NULL DEFAULT 0.55,
    "maxSteps" INTEGER NOT NULL DEFAULT 6,
    "retries" INTEGER NOT NULL DEFAULT 1,
    "memoryEnabled" BOOLEAN NOT NULL DEFAULT true,
    "memoryRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "escalationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "escalationThreshold" DOUBLE PRECISION NOT NULL DEFAULT 0.45,
    "escalationKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "escalationNotify" BOOLEAN NOT NULL DEFAULT true,
    "approvalRefundLimitMinor" INTEGER NOT NULL DEFAULT 25000,
    "approvalRequiredRole" TEXT NOT NULL DEFAULT 'SUPPORT',
    "approvalTimeoutMinutes" INTEGER NOT NULL DEFAULT 30,
    "autoEscalateOnTimeout" BOOLEAN NOT NULL DEFAULT true,
    "locale" TEXT NOT NULL DEFAULT 'auto',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiAgentConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAgentConfigVersion" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "changeNote" VARCHAR(400),
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAgentConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSetting" (
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AiToolSetting" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiToolSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiToolExecution" (
    "id" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "conversationId" TEXT,
    "workflowRunId" TEXT,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'success',
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "input" JSONB,
    "output" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiToolExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiWorkflow" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT 'Support',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "definition" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "publishedAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiWorkflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiWorkflowRun" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "workflowVersion" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "input" JSONB,
    "output" JSONB,
    "steps" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "triggeredById" TEXT,

    CONSTRAINT "AiWorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiMemoryRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "conversationId" TEXT,
    "scope" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "key" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiMemoryRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiEvalScenario" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "suite" TEXT NOT NULL DEFAULT 'General',
    "kind" TEXT NOT NULL DEFAULT 'answer',
    "question" TEXT NOT NULL,
    "expectedOutcome" TEXT,
    "expectedKeywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expectedArticleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "severity" TEXT NOT NULL DEFAULT 'normal',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiEvalScenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiEvalRun" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "suite" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "passed" BOOLEAN NOT NULL DEFAULT false,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "model" TEXT,
    "provider" TEXT,
    "answeredBy" TEXT,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "question" TEXT NOT NULL,
    "actualAnswer" TEXT,
    "expectedOutcome" TEXT,
    "failureReason" TEXT,
    "sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "grounding" JSONB,
    "configVersion" INTEGER,
    "triggeredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiEvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiConversationMeta" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "topic" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'chat',
    "aiEnabled" BOOLEAN NOT NULL DEFAULT true,
    "resolutionSource" TEXT,
    "escalationReason" TEXT,
    "escalatedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "summary" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastAiReplyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiConversationMeta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiApprovalRequest" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT,
    "workflowRunId" TEXT,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "amountMinor" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "AiApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiInvocation" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "question" VARCHAR(600),
    "answer" TEXT,
    "conversationId" TEXT,
    "userId" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "intent" TEXT,
    "answeredBy" TEXT NOT NULL DEFAULT 'knowledge',
    "outcome" TEXT NOT NULL DEFAULT 'ok',
    "grounded" BOOLEAN,
    "confidence" TEXT,
    "actionRequest" BOOLEAN NOT NULL DEFAULT false,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "error" TEXT,
    "configVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiInvocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiAgentConfigVersion_createdAt_idx" ON "AiAgentConfigVersion"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiAgentConfigVersion_version_key" ON "AiAgentConfigVersion"("version");

-- CreateIndex
CREATE INDEX "AiSetting_category_idx" ON "AiSetting"("category");

-- CreateIndex
CREATE UNIQUE INDEX "AiToolSetting_name_key" ON "AiToolSetting"("name");

-- CreateIndex
CREATE INDEX "AiToolSetting_category_idx" ON "AiToolSetting"("category");

-- CreateIndex
CREATE INDEX "AiToolExecution_toolName_createdAt_idx" ON "AiToolExecution"("toolName", "createdAt");

-- CreateIndex
CREATE INDEX "AiToolExecution_conversationId_idx" ON "AiToolExecution"("conversationId");

-- CreateIndex
CREATE INDEX "AiToolExecution_createdAt_idx" ON "AiToolExecution"("createdAt");

-- CreateIndex
CREATE INDEX "AiWorkflow_status_idx" ON "AiWorkflow"("status");

-- CreateIndex
CREATE INDEX "AiWorkflow_category_idx" ON "AiWorkflow"("category");

-- CreateIndex
CREATE INDEX "AiWorkflowRun_workflowId_startedAt_idx" ON "AiWorkflowRun"("workflowId", "startedAt");

-- CreateIndex
CREATE INDEX "AiWorkflowRun_startedAt_idx" ON "AiWorkflowRun"("startedAt");

-- CreateIndex
CREATE INDEX "AiMemoryRecord_userId_isActive_idx" ON "AiMemoryRecord"("userId", "isActive");

-- CreateIndex
CREATE INDEX "AiMemoryRecord_conversationId_idx" ON "AiMemoryRecord"("conversationId");

-- CreateIndex
CREATE INDEX "AiMemoryRecord_expiresAt_idx" ON "AiMemoryRecord"("expiresAt");

-- CreateIndex
CREATE INDEX "AiEvalScenario_suite_idx" ON "AiEvalScenario"("suite");

-- CreateIndex
CREATE INDEX "AiEvalScenario_isEnabled_idx" ON "AiEvalScenario"("isEnabled");

-- CreateIndex
CREATE INDEX "AiEvalRun_scenarioId_createdAt_idx" ON "AiEvalRun"("scenarioId", "createdAt");

-- CreateIndex
CREATE INDEX "AiEvalRun_suite_createdAt_idx" ON "AiEvalRun"("suite", "createdAt");

-- CreateIndex
CREATE INDEX "AiEvalRun_createdAt_idx" ON "AiEvalRun"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiConversationMeta_conversationId_key" ON "AiConversationMeta"("conversationId");

-- CreateIndex
CREATE INDEX "AiConversationMeta_status_idx" ON "AiConversationMeta"("status");

-- CreateIndex
CREATE INDEX "AiConversationMeta_priority_idx" ON "AiConversationMeta"("priority");

-- CreateIndex
CREATE INDEX "AiApprovalRequest_status_createdAt_idx" ON "AiApprovalRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AiInvocation_createdAt_idx" ON "AiInvocation"("createdAt");

-- CreateIndex
CREATE INDEX "AiInvocation_kind_createdAt_idx" ON "AiInvocation"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "AiInvocation_conversationId_idx" ON "AiInvocation"("conversationId");

-- CreateIndex
CREATE INDEX "KnowledgeDocument_sourceType_status_idx" ON "KnowledgeDocument"("sourceType", "status");

-- AddForeignKey
ALTER TABLE "AiWorkflowRun" ADD CONSTRAINT "AiWorkflowRun_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "AiWorkflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiEvalRun" ADD CONSTRAINT "AiEvalRun_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "AiEvalScenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

