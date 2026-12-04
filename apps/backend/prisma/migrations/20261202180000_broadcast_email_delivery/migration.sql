-- AlterTable
ALTER TABLE "TelegramBroadcast" ADD COLUMN     "emailDeliveredCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "emailError" TEXT,
ADD COLUMN     "emailFailedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "emailRecipientCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "emailSentAt" TIMESTAMP(3),
ADD COLUMN     "emailSubject" VARCHAR(160),
ADD COLUMN     "sendToEmail" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailBroadcastOptOutAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "BroadcastEmailDelivery" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "status" "BroadcastDeliveryStatus" NOT NULL,
    "messageId" VARCHAR(64),
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BroadcastEmailDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BroadcastEmailDelivery_broadcastId_status_idx" ON "BroadcastEmailDelivery"("broadcastId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BroadcastEmailDelivery_broadcastId_userId_key" ON "BroadcastEmailDelivery"("broadcastId", "userId");

-- AddForeignKey
ALTER TABLE "BroadcastEmailDelivery" ADD CONSTRAINT "BroadcastEmailDelivery_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "TelegramBroadcast"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BroadcastEmailDelivery" ADD CONSTRAINT "BroadcastEmailDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
