CREATE TABLE "TelegramBot" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "botToken" TEXT NOT NULL,
  "botUsername" TEXT NOT NULL,
  "adminChatId" TEXT,
  "appUrl" TEXT NOT NULL,
  "telegramChannelApp" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramBot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramBot_botToken_key" ON "TelegramBot"("botToken");
CREATE UNIQUE INDEX "TelegramBot_botUsername_key" ON "TelegramBot"("botUsername");
