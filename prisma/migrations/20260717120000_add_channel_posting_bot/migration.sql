ALTER TYPE "TELEGRAM_BOT_FUNCTIONALITY" ADD VALUE IF NOT EXISTS 'CHANNEL_POSTING';

ALTER TABLE "TelegramBot"
ADD COLUMN IF NOT EXISTS "channelConfigs" JSONB;

CREATE TABLE IF NOT EXISTS "TelegramPost" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "channelChatId" TEXT NOT NULL,
  "scheduleType" TEXT NOT NULL DEFAULT 'NONE',
  "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "dates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "timeOfDay" TEXT,
  "intervalHours" INTEGER,
  "timeZone" TEXT NOT NULL DEFAULT 'UTC+7',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastSentAt" TIMESTAMP(3),
  "lastManualSentAt" TIMESTAMP(3),
  "nextRunAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelegramPost_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'TelegramPost_botId_fkey'
  ) THEN
    ALTER TABLE "TelegramPost"
    ADD CONSTRAINT "TelegramPost_botId_fkey"
    FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "TelegramPost_botId_idx" ON "TelegramPost"("botId");
CREATE INDEX IF NOT EXISTS "TelegramPost_isActive_nextRunAt_idx" ON "TelegramPost"("isActive", "nextRunAt");
