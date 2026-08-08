-- Add generic API external payment services.
ALTER TYPE "EXTERNAL_PAYMENT_SERVICE_TYPE" ADD VALUE IF NOT EXISTS 'API';

ALTER TABLE "ExternalPaymentService"
ADD COLUMN IF NOT EXISTS "apiKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalPaymentService_apiKey_key"
ON "ExternalPaymentService"("apiKey");
