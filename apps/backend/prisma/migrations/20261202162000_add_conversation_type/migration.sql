-- Add ConversationType ('SUPPORT' | 'DIRECT') so private 1-on-1 member chats
-- are structurally isolated from staff support desk queues, SLAs, and alerts.
DO $$
BEGIN
  CREATE TYPE "ConversationType" AS ENUM ('SUPPORT', 'DIRECT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Conversation"
  ADD COLUMN IF NOT EXISTS "type" "ConversationType" NOT NULL DEFAULT 'SUPPORT';

-- Backfill historical 1-on-1 member discussions created prior to this column.
UPDATE "Conversation" c
SET "type" = 'DIRECT'
WHERE c."type" = 'SUPPORT'
  AND c."assignedStaffId" IS NULL
  AND c."contactEmail" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "User" u
    WHERE u."id" = c."creatorId"
      AND u."isGuestContact" = false
      AND u."staffRole" IS NULL
  )
  AND (
    EXISTS (
      SELECT 1
      FROM "AuditLog" a
      WHERE a."entityType" = 'Conversation'
        AND a."entityId" = c."id"
        AND a."eventType" = 'DIRECT_CONVERSATION_CREATED'
    )
    OR (
      NOT EXISTS (
        SELECT 1
        FROM "ConversationParticipant" cp
        JOIN "User" pu ON pu."id" = cp."userId"
        WHERE cp."conversationId" = c."id"
          AND pu."staffRole" IS NOT NULL
      )
      AND (
        SELECT COUNT(DISTINCT cp."userId")
        FROM "ConversationParticipant" cp
        WHERE cp."conversationId" = c."id"
      ) >= 2
    )
  );

CREATE INDEX IF NOT EXISTS "Conversation_type_status_idx" ON "Conversation"("type", "status");
CREATE INDEX IF NOT EXISTS "Conversation_type_assignedStaffId_idx" ON "Conversation"("type", "assignedStaffId");
