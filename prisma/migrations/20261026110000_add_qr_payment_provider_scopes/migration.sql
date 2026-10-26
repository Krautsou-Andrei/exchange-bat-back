ALTER TABLE "DiditConfig"
ADD COLUMN "adminQrPaymentProvider" TEXT NOT NULL DEFAULT 'CBR',
ADD COLUMN "staffQrPaymentProvider" TEXT NOT NULL DEFAULT 'CBR';

UPDATE "DiditConfig"
SET
  "adminQrPaymentProvider" = "rubPaymentProvider",
  "staffQrPaymentProvider" = "rubPaymentProvider";

ALTER TABLE "Exchange"
ADD COLUMN "qrPaymentProviderScope" TEXT;

UPDATE "Exchange"
SET "qrPaymentProviderScope" = CASE
  WHEN "telegramBotId" IS NOT NULL AND "qrBotStaffId" IS NULL THEN 'admin'
  ELSE 'staff'
END;
