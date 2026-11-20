ALTER TABLE "DiditConfig"
ADD COLUMN "errorLogTelegramChatId" TEXT;

ALTER TABLE "Payment"
ADD COLUMN "payerName" TEXT;

ALTER TABLE "Payment"
ADD COLUMN "responseAmount" DOUBLE PRECISION;

ALTER TABLE "Payment"
ADD COLUMN "responseCurrency" TEXT;

ALTER TABLE "ExternalPaymentInvoice"
ADD COLUMN "payerName" TEXT;

ALTER TABLE "ExternalPaymentInvoice"
ADD COLUMN "responseAmount" DOUBLE PRECISION;

ALTER TABLE "ExternalPaymentInvoice"
ADD COLUMN "responseCurrency" TEXT;

CREATE TABLE "TelegramErrorLogTopic" (
  "id" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "threadId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "TelegramErrorLogTopic_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TelegramErrorLogTopic_chatId_key_key"
ON "TelegramErrorLogTopic"("chatId", "key");

CREATE INDEX "TelegramErrorLogTopic_chatId_idx"
ON "TelegramErrorLogTopic"("chatId");
