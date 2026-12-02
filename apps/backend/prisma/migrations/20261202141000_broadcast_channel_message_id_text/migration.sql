-- Telegram message ids do not need 64-bit arithmetic and are returned to
-- the console as JSON; a string column avoids BigInt serialization entirely.

ALTER TABLE "TelegramBroadcast"
  ALTER COLUMN "channelMessageId" TYPE VARCHAR(32)
  USING "channelMessageId"::text;
