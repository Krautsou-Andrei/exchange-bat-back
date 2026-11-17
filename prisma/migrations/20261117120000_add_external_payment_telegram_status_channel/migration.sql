ALTER TABLE "ExternalPaymentService"
  ADD COLUMN "telegramStatusChatId" TEXT;

ALTER TABLE "ExternalPaymentInvoice"
  ADD COLUMN "telegramStatusChatId" TEXT,
  ADD COLUMN "telegramStatusMessageId" INTEGER,
  ADD COLUMN "telegramStatusValue" TEXT;
