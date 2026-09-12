ALTER TABLE "ExternalPaymentService" ADD COLUMN IF NOT EXISTS "rubPaymentRateSource" TEXT NOT NULL DEFAULT 'CBR';
