CREATE TYPE "EXTERNAL_PAYMENT_SERVICE_TYPE" AS ENUM ('DIGISELLER');

CREATE TYPE "EXTERNAL_PAYMENT_STATUS" AS ENUM ('WAIT', 'PAID', 'CANCELED', 'REFUNDED', 'ERROR');

CREATE TABLE "ExternalPaymentService" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "EXTERNAL_PAYMENT_SERVICE_TYPE" NOT NULL DEFAULT 'DIGISELLER',
    "sellerId" TEXT,
    "paymentMethodId" TEXT,
    "secret" TEXT NOT NULL,
    "allowedIps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalPaymentService_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ExternalPaymentInvoice" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "description" TEXT,
    "email" TEXT,
    "lang" TEXT,
    "digisellerPaymentId" TEXT,
    "returnUrl" TEXT,
    "exchangeId" TEXT,
    "paymentId" TEXT,
    "status" "EXTERNAL_PAYMENT_STATUS" NOT NULL DEFAULT 'WAIT',
    "lastStatusSentAt" TIMESTAMP(3),
    "lastStatusSendError" TEXT,
    "rawInitPayload" JSONB,
    "rawStatusPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalPaymentInvoice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExternalPaymentService_type_isActive_idx" ON "ExternalPaymentService"("type", "isActive");
CREATE UNIQUE INDEX "ExternalPaymentInvoice_exchangeId_key" ON "ExternalPaymentInvoice"("exchangeId");
CREATE UNIQUE INDEX "ExternalPaymentInvoice_paymentId_key" ON "ExternalPaymentInvoice"("paymentId");
CREATE UNIQUE INDEX "ExternalPaymentInvoice_serviceId_invoiceId_key" ON "ExternalPaymentInvoice"("serviceId", "invoiceId");
CREATE INDEX "ExternalPaymentInvoice_serviceId_status_idx" ON "ExternalPaymentInvoice"("serviceId", "status");
CREATE INDEX "ExternalPaymentInvoice_exchangeId_idx" ON "ExternalPaymentInvoice"("exchangeId");
CREATE INDEX "ExternalPaymentInvoice_paymentId_idx" ON "ExternalPaymentInvoice"("paymentId");

ALTER TABLE "ExternalPaymentInvoice" ADD CONSTRAINT "ExternalPaymentInvoice_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "ExternalPaymentService"("id") ON DELETE CASCADE ON UPDATE CASCADE;
