-- Lifecycle messaging correctness (Step 4): a lapse episode for win-back
-- dedupe keys, a rotating dispatch cursor, a bounded FAILED-retry counter,
-- and the index the dispatch query walks.
--
-- All three columns are additive with safe defaults, so existing rows keep
-- working: episode 0 is the first lapse, lastEvaluatedAt NULL puts a row at
-- the front of the rotating cursor exactly once, and attemptCount 0 lets a
-- previously failed send be retried under the new bounded policy.
ALTER TABLE "UserLifecycle" ADD COLUMN "lapseEpisode" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "UserLifecycle" ADD COLUMN "lastEvaluatedAt" TIMESTAMP(3);
ALTER TABLE "MessageSend" ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "UserLifecycle_stage_sunsetAt_stageChangedAt_idx"
  ON "UserLifecycle"("stage", "sunsetAt", "stageChangedAt");
