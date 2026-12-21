-- AlterTable
ALTER TABLE "User" ADD COLUMN     "smsBroadcastOptOutAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TelegramBroadcast" ADD COLUMN     "sendToSms" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "smsDeliveredCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "smsError" TEXT,
ADD COLUMN     "smsFailedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "smsRecipientCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "smsSentAt" TIMESTAMP(3);

-- CreateEnum
CREATE TYPE "BroadcastSmsDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "BroadcastSmsDelivery" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "status" "BroadcastSmsDeliveryStatus" NOT NULL,
    "provider" VARCHAR(32),
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BroadcastSmsDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BroadcastSmsDelivery_broadcastId_status_idx" ON "BroadcastSmsDelivery"("broadcastId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BroadcastSmsDelivery_broadcastId_userId_key" ON "BroadcastSmsDelivery"("broadcastId", "userId");

-- CreateIndex
CREATE INDEX "BroadcastSmsDelivery_userId_idx" ON "BroadcastSmsDelivery"("userId");

-- AddForeignKey
ALTER TABLE "BroadcastSmsDelivery" ADD CONSTRAINT "BroadcastSmsDelivery_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "TelegramBroadcast"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BroadcastSmsDelivery" ADD CONSTRAINT "BroadcastSmsDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
