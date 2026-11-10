CREATE TYPE "OFFLINE_CASH_OPERATION_STATUS" AS ENUM ('DRAFT', 'CASHIER_PENDING', 'ADMIN_RECEIPT_PENDING', 'POSTED', 'CANCELED');

ALTER TABLE "OfflineCashDesk"
  ADD COLUMN "assignedByAdminId" TEXT;

CREATE TABLE "OfflineCashOperation" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "deskId" TEXT NOT NULL,
  "cashierId" TEXT NOT NULL,
  "createdByAdminId" TEXT,
  "type" "OFFLINE_MOVEMENT_TYPE" NOT NULL,
  "status" "OFFLINE_CASH_OPERATION_STATUS" NOT NULL DEFAULT 'DRAFT',
  "correlationId" TEXT NOT NULL,
  "reviewChatId" TEXT,
  "reviewMessageId" INTEGER,
  "postedAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCashOperation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OfflineCashMovement"
  ADD COLUMN "operationId" TEXT;

CREATE UNIQUE INDEX "OfflineCashOperation_correlationId_key" ON "OfflineCashOperation"("correlationId");
CREATE INDEX "OfflineCashOperation_botId_status_idx" ON "OfflineCashOperation"("botId", "status");
CREATE INDEX "OfflineCashOperation_deskId_status_idx" ON "OfflineCashOperation"("deskId", "status");
CREATE INDEX "OfflineCashOperation_cashierId_status_idx" ON "OfflineCashOperation"("cashierId", "status");
CREATE INDEX "OfflineCashDesk_assignedByAdminId_idx" ON "OfflineCashDesk"("assignedByAdminId");
CREATE INDEX "OfflineCashMovement_operationId_idx" ON "OfflineCashMovement"("operationId");
CREATE UNIQUE INDEX "OfflineCashMovement_operationId_currency_key" ON "OfflineCashMovement"("operationId", "currency");

ALTER TABLE "OfflineCashOperation"
  ADD CONSTRAINT "OfflineCashOperation_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "OfflineCashDesk"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OfflineCashOperation_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "OfflineCashier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "OfflineCashMovement"
  ADD CONSTRAINT "OfflineCashMovement_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "OfflineCashOperation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
