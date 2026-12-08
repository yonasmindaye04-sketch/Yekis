-- Chat email reminders.
--
-- Chat used to email the recipient for every single message. That is the
-- noise this table replaces: one row per (conversation, member) pair that
-- has been sent ONE batched "waiting for your reply" email, so the same
-- unanswered message is never emailed twice. The row is deleted when the
-- member reads the conversation, which starts a fresh unread streak.

-- CreateTable
CREATE TABLE "ChatEmailReminder" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastNotifiedMessageId" TEXT NOT NULL,
    "reminderCount" INTEGER NOT NULL DEFAULT 1,
    "lastSentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatEmailReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatEmailReminder_conversationId_userId_key" ON "ChatEmailReminder"("conversationId", "userId");

-- CreateIndex
CREATE INDEX "ChatEmailReminder_userId_idx" ON "ChatEmailReminder"("userId");

-- CreateIndex
CREATE INDEX "ChatEmailReminder_conversationId_idx" ON "ChatEmailReminder"("conversationId");

-- AddForeignKey
ALTER TABLE "ChatEmailReminder" ADD CONSTRAINT "ChatEmailReminder_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatEmailReminder" ADD CONSTRAINT "ChatEmailReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
