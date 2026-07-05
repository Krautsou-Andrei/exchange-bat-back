ALTER TABLE "Exchange"
ADD COLUMN "telegramBotId" TEXT,
ADD COLUMN "notificationChatId" TEXT,
ADD COLUMN "notificationThreadId" INTEGER;

CREATE INDEX "Exchange_telegramBotId_idx" ON "Exchange"("telegramBotId");
