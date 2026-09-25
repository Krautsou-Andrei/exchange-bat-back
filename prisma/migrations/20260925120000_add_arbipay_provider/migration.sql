ALTER TABLE "ExternalPaymentService"
ADD COLUMN IF NOT EXISTS "rubPaymentProvider" TEXT NOT NULL DEFAULT 'CBR';

UPDATE "ExternalPaymentService"
SET "rubPaymentProvider" = CASE
  WHEN UPPER("rubPaymentRateSource") = 'RAPIRA' THEN 'RAPIRA'
  ELSE 'CBR'
END
WHERE "rubPaymentProvider" = 'CBR';

ALTER TABLE "DiditConfig"
ADD COLUMN IF NOT EXISTS "rubPaymentProvider" TEXT NOT NULL DEFAULT 'CBR';
