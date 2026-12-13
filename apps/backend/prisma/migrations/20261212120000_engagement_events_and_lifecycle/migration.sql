-- Phase A of the engagement / retention system.
--
-- Two additive pieces:
--   1. "EngagementEvent" - an append-only behavioural log, written AFTER a
--      business transaction commits (never inside it).
--   2. "UserLifecycle" - the derived state and message budget for one
--      (user, role) pair. A dual-role account has two rows, because the client
--      journey and the freelancer journey lapse independently.
--
-- User.lastActiveAt is a throttled mirror of the newest event, kept on User so
-- the lifecycle scan does not have to aggregate the event log per person.

CREATE TYPE "LifecycleStage" AS ENUM (
  'SIGNED_UP',
  'ONBOARDING',
  'ACTIVE',
  'DORMANT',
  'LAPSED',
  'SUNSET'
);

ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

CREATE TABLE "EngagementEvent" (
  "id"         TEXT         NOT NULL,
  "userId"     TEXT         NOT NULL,
  "role"       "UserRole"   NOT NULL,
  "eventName"  VARCHAR(80)  NOT NULL,
  "metadata"   JSONB,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "EngagementEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserLifecycle" (
  "id"                TEXT            NOT NULL,
  "userId"            TEXT            NOT NULL,
  "role"              "UserRole"      NOT NULL,
  "stage"             "LifecycleStage" NOT NULL DEFAULT 'SIGNED_UP',
  "stageChangedAt"    TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastActiveAt"      TIMESTAMP(3),
  "lapseMessageCount" INTEGER         NOT NULL DEFAULT 0,
  "lastMessageAt"     TIMESTAMP(3),
  "sunsetAt"          TIMESTAMP(3),
  "createdAt"         TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3)    NOT NULL,

  CONSTRAINT "UserLifecycle_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EngagementEvent_userId_occurredAt_idx"
  ON "EngagementEvent" ("userId", "occurredAt");

CREATE INDEX "EngagementEvent_eventName_occurredAt_idx"
  ON "EngagementEvent" ("eventName", "occurredAt");

CREATE INDEX "EngagementEvent_occurredAt_idx"
  ON "EngagementEvent" ("occurredAt");

CREATE UNIQUE INDEX "UserLifecycle_userId_role_key"
  ON "UserLifecycle" ("userId", "role");

CREATE INDEX "UserLifecycle_stage_lastActiveAt_idx"
  ON "UserLifecycle" ("stage", "lastActiveAt");

CREATE INDEX "UserLifecycle_lastMessageAt_idx"
  ON "UserLifecycle" ("lastMessageAt");

CREATE INDEX "User_lastActiveAt_idx"
  ON "User" ("lastActiveAt");

ALTER TABLE "EngagementEvent"
  ADD CONSTRAINT "EngagementEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UserLifecycle"
  ADD CONSTRAINT "UserLifecycle_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
