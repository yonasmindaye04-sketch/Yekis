-- Channel delivery for the Telegram broadcast center.
-- A broadcast may now go to linked bot users, to one configured channel, or
-- both. The channel post is tracked separately from the per-member fan-out.

ALTER TABLE "TelegramBroadcast"
  ADD COLUMN "sendToUsers" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "channelTarget" VARCHAR(100),
  ADD COLUMN "channelStatus" "BroadcastDeliveryStatus",
  ADD COLUMN "channelMessageId" BIGINT,
  ADD COLUMN "channelError" TEXT,
  ADD COLUMN "channelSentAt" TIMESTAMP(3);
