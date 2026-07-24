CREATE TYPE "QR_BOT_STAFF_ROLE" AS ENUM ('MANAGER', 'SELLER');

CREATE TABLE "QrBotStaff" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "role" "QR_BOT_STAFF_ROLE" NOT NULL,
  "telegramId" TEXT NOT NULL,
  "username" TEXT,
  "name" TEXT,
  "minRatePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "hasAccess" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdByAdminId" TEXT,
  "parentStaffId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QrBotStaff_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Exchange"
ADD COLUMN IF NOT EXISTS "qrBotStaffId" TEXT;

CREATE UNIQUE INDEX "QrBotStaff_botId_telegramId_key" ON "QrBotStaff"("botId", "telegramId");
CREATE INDEX "QrBotStaff_botId_role_hasAccess_idx" ON "QrBotStaff"("botId", "role", "hasAccess");
CREATE INDEX "QrBotStaff_parentStaffId_idx" ON "QrBotStaff"("parentStaffId");
CREATE INDEX "QrBotStaff_createdByAdminId_idx" ON "QrBotStaff"("createdByAdminId");
CREATE INDEX "Exchange_qrBotStaffId_idx" ON "Exchange"("qrBotStaffId");

ALTER TABLE "QrBotStaff"
ADD CONSTRAINT "QrBotStaff_botId_fkey"
FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "QrBotStaff"
ADD CONSTRAINT "QrBotStaff_parentStaffId_fkey"
FOREIGN KEY ("parentStaffId") REFERENCES "QrBotStaff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Exchange"
ADD CONSTRAINT "Exchange_qrBotStaffId_fkey"
FOREIGN KEY ("qrBotStaffId") REFERENCES "QrBotStaff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
