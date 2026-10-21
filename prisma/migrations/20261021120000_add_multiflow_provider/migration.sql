ALTER TABLE "TelegramBot" ADD COLUMN IF NOT EXISTS "multiflowKycUserId" TEXT;
ALTER TABLE "ExternalPaymentService" ADD COLUMN IF NOT EXISTS "multiflowKycUserId" TEXT;
