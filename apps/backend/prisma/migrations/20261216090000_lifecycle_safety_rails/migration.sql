-- Lifecycle safety rails (Step 5): a SKIPPED status for dry runs, the reason
-- for the skip, and the auditable runtime pause/per-template switches.
ALTER TYPE "LifecycleSendStatus" ADD VALUE IF NOT EXISTS 'SKIPPED';

ALTER TABLE "MessageSend" ADD COLUMN "skipReason" VARCHAR(80);

CREATE TABLE "LifecycleControl" (
  "key" VARCHAR(100) NOT NULL,
  "disabledAt" TIMESTAMP(3),
  "disabledByUserId" TEXT,
  "reason" VARCHAR(300),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LifecycleControl_pkey" PRIMARY KEY ("key")
);
