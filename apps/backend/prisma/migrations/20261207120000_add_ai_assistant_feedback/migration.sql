-- CreateTable
CREATE TABLE "AiAssistantFeedback" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "comment" VARCHAR(600),
    "prompt" VARCHAR(600),
    "answerExcerpt" VARCHAR(600),
    "sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conversationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAssistantFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiAssistantFeedback_userId_createdAt_idx" ON "AiAssistantFeedback"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiAssistantFeedback_kind_createdAt_idx" ON "AiAssistantFeedback"("kind", "createdAt");
