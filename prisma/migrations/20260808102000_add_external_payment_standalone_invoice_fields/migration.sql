ALTER TABLE "ExternalPaymentInvoice"
ADD COLUMN "standaloneExternalId" TEXT,
ADD COLUMN "providerPaymentId" TEXT,
ADD COLUMN "paymentUrl" TEXT,
ADD COLUMN "qrUrl" TEXT,
ADD COLUMN "providerStatus" TEXT,
ADD COLUMN "providerPayload" JSONB,
ADD COLUMN "callbackPayload" JSONB;

CREATE INDEX "ExternalPaymentInvoice_standaloneExternalId_idx" ON "ExternalPaymentInvoice"("standaloneExternalId");
CREATE INDEX "ExternalPaymentInvoice_providerPaymentId_idx" ON "ExternalPaymentInvoice"("providerPaymentId");
