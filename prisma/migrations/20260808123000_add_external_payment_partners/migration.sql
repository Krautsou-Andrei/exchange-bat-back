-- Multiple partners for one external payment service.
CREATE TABLE IF NOT EXISTS "ExternalPaymentPartner" (
  "id" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "apiKey" TEXT NOT NULL,
  "secret" TEXT NOT NULL,
  "allowedIps" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExternalPaymentPartner_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalPaymentPartner_apiKey_key"
ON "ExternalPaymentPartner"("apiKey");

CREATE INDEX IF NOT EXISTS "ExternalPaymentPartner_serviceId_isActive_idx"
ON "ExternalPaymentPartner"("serviceId", "isActive");

ALTER TABLE "ExternalPaymentPartner"
ADD CONSTRAINT "ExternalPaymentPartner_serviceId_fkey"
FOREIGN KEY ("serviceId") REFERENCES "ExternalPaymentService"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ExternalPaymentInvoice"
ADD COLUMN IF NOT EXISTS "partnerId" TEXT;

INSERT INTO "ExternalPaymentPartner" (
  "id",
  "serviceId",
  "title",
  "apiKey",
  "secret",
  "allowedIps",
  "isActive",
  "createdAt",
  "updatedAt"
)
SELECT
  concat('legacy_', "id"),
  "id",
  concat("title", ' partner'),
  "apiKey",
  "secret",
  "allowedIps",
  "isActive",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ExternalPaymentService"
WHERE "type" = 'API'
  AND "apiKey" IS NOT NULL
  AND "apiKey" <> ''
ON CONFLICT ("apiKey") DO NOTHING;

UPDATE "ExternalPaymentInvoice" invoice
SET "partnerId" = partner."id"
FROM "ExternalPaymentPartner" partner
WHERE invoice."serviceId" = partner."serviceId"
  AND invoice."partnerId" IS NULL;

ALTER TABLE "ExternalPaymentInvoice"
DROP CONSTRAINT IF EXISTS "ExternalPaymentInvoice_serviceId_invoiceId_key";

CREATE INDEX IF NOT EXISTS "ExternalPaymentInvoice_serviceId_invoiceId_idx"
ON "ExternalPaymentInvoice"("serviceId", "invoiceId");

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalPaymentInvoice_partnerId_invoiceId_key"
ON "ExternalPaymentInvoice"("partnerId", "invoiceId");

CREATE INDEX IF NOT EXISTS "ExternalPaymentInvoice_partnerId_status_idx"
ON "ExternalPaymentInvoice"("partnerId", "status");

ALTER TABLE "ExternalPaymentInvoice"
ADD CONSTRAINT "ExternalPaymentInvoice_partnerId_fkey"
FOREIGN KEY ("partnerId") REFERENCES "ExternalPaymentPartner"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
