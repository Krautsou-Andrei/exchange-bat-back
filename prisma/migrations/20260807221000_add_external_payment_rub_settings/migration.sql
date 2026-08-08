ALTER TABLE "ExternalPaymentService"
ADD COLUMN "rubPaymentApiUrl" TEXT,
ADD COLUMN "rubPaymentApiKeyAuth" TEXT,
ADD COLUMN "rubPaymentTerminalName" TEXT,
ADD COLUMN "rubPaymentTerminalKey" TEXT,
ADD COLUMN "rubPaymentCostPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "rubPaymentMarginPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;
