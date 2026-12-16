-- Phase B of the engagement / retention system.
--
-- Two additive pieces:
--   1. "NotificationPreference" - one row per user holding the lifecycle
--      mute flag and the channel the member chose. Locale and timezone are
--      deliberately NOT duplicated here: they stay on "User" so there is one
--      source of truth for them.
--   2. "MessageSend" - one row per lifecycle delivery attempt. The unique
--      "dedupeKey" is the idempotency record: the same logical message can
--      only ever be attempted once.
--
-- Nothing here changes transactional notification behaviour. Lifecycle
-- delivery is gated by LIFECYCLE_MESSAGING_ENABLED, which defaults to false.

CREATE TYPE "LifecycleChannel" AS ENUM (
  'IN_APP',
  'TELEGRAM',
  'EMAIL',
  'SMS'
);

CREATE TYPE "LifecycleSendStatus" AS ENUM (
  'SENDING',
  'SENT',
  'FAILED'
);

CREATE TYPE "LifecycleMessageCategory" AS ENUM (
  'SERVICE',
  'PROMOTIONAL'
);

CREATE TABLE "NotificationPreference" (
  "id"                  TEXT              NOT NULL,
  "userId"              TEXT              NOT NULL,
  "lifecycleMutedAt"    TIMESTAMP(3),
  "lifecycleChannel"    "LifecycleChannel",
  "lifecycleUpdatedAt"  TIMESTAMP(3),
  "createdAt"           TIMESTAMP(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3)      NOT NULL,

  CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MessageSend" (
  "id"                TEXT                      NOT NULL,
  "userId"            TEXT                      NOT NULL,
  "role"              "UserRole"                NOT NULL,
  "dedupeKey"         VARCHAR(240)              NOT NULL,
  "templateKey"       VARCHAR(80)               NOT NULL,
  "stage"             "LifecycleStage"          NOT NULL,
  "category"          "LifecycleMessageCategory" NOT NULL,
  "channel"           "LifecycleChannel"        NOT NULL,
  "status"            "LifecycleSendStatus"     NOT NULL DEFAULT 'SENDING',
  "requestedLocale"   VARCHAR(8)                NOT NULL,
  "locale"            VARCHAR(8)                NOT NULL,
  "localeFallback"    BOOLEAN                   NOT NULL DEFAULT false,
  "providerMessageId" VARCHAR(200),
  "failureReason"     VARCHAR(300),
  "sentAt"            TIMESTAMP(3),
  "createdAt"         TIMESTAMP(3)              NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3)              NOT NULL,

  CONSTRAINT "MessageSend_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationPreference_userId_key"
  ON "NotificationPreference" ("userId");

CREATE UNIQUE INDEX "MessageSend_dedupeKey_key"
  ON "MessageSend" ("dedupeKey");

CREATE INDEX "MessageSend_userId_status_sentAt_idx"
  ON "MessageSend" ("userId", "status", "sentAt");

CREATE INDEX "MessageSend_userId_role_createdAt_idx"
  ON "MessageSend" ("userId", "role", "createdAt");

CREATE INDEX "MessageSend_status_createdAt_idx"
  ON "MessageSend" ("status", "createdAt");

ALTER TABLE "NotificationPreference"
  ADD CONSTRAINT "NotificationPreference_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MessageSend"
  ADD CONSTRAINT "MessageSend_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
