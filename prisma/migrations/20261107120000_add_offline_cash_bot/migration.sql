CREATE TYPE "OFFLINE_CASHIER_STATUS" AS ENUM ('ACTIVE', 'DEACTIVATED');
CREATE TYPE "OFFLINE_SHIFT_STATUS" AS ENUM ('OPEN', 'CLOSING', 'DISCREPANCY_PENDING', 'CLOSED', 'CANCELED');
CREATE TYPE "OFFLINE_MOVEMENT_TYPE" AS ENUM ('OPEN_SHIFT', 'DEPOSIT', 'WITHDRAWAL', 'EXCHANGE', 'ADJUSTMENT', 'CLOSE_SHIFT');
CREATE TYPE "OFFLINE_MOVEMENT_STATUS" AS ENUM ('DRAFT', 'ADMIN_CONFIRMED', 'CASHIER_PENDING', 'CASHIER_CONFIRMED', 'ADMIN_RECEIPT_PENDING', 'POSTED', 'CANCELED');
CREATE TYPE "OFFLINE_EXCHANGE_STATUS" AS ENUM ('DRAFT', 'AWAITING_ADMIN_APPROVAL', 'KYC_PENDING', 'KYC_APPROVED', 'APPROVED', 'COMPLETED', 'REJECTED', 'KYC_FAILED', 'CANCELED');
CREATE TYPE "OFFLINE_KYC_STATUS" AS ENUM ('NOT_STARTED', 'PENDING', 'VERIFIED', 'REJECTED', 'MANUAL_REVIEW', 'FAILED');

ALTER TYPE "TELEGRAM_BOT_FUNCTIONALITY" ADD VALUE IF NOT EXISTS 'OFFLINE_CASH';

ALTER TABLE "CurrencyRate"
  ADD COLUMN IF NOT EXISTS "offlineCashEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "offlineCashSuspended" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "offlineRoundingFromStep" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "offlineRoundingToStep" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "offlineCostRate" DOUBLE PRECISION;

CREATE TABLE "OfflineBotSettings" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "documentChatId" TEXT,
  "adminChatId" TEXT,
  "diditApiKey" TEXT,
  "diditWebhookSecret" TEXT,
  "diditWorkflowId" TEXT,
  "diditApplicationId" TEXT,
  "diditKycValidityDays" INTEGER NOT NULL DEFAULT 0,
  "driveCredentials" TEXT,
  "driveSharedDriveId" TEXT,
  "driveFolderId" TEXT,
  "driveExportEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "taxPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reportCurrency" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineBotSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineCashier" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "telegramId" TEXT NOT NULL,
  "username" TEXT,
  "displayName" TEXT NOT NULL,
  "status" "OFFLINE_CASHIER_STATUS" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCashier_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineCashDesk" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "assignedCashierId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "isStopped" BOOLEAN NOT NULL DEFAULT FALSE,
  "stoppedReason" TEXT,
  "stoppedAt" TIMESTAMP(3),
  "stoppedByAdminId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCashDesk_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineCashDeskCurrency" (
  "id" TEXT NOT NULL,
  "deskId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "removalRequested" BOOLEAN NOT NULL DEFAULT FALSE,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCashDeskCurrency_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineShift" (
  "id" TEXT NOT NULL,
  "deskId" TEXT NOT NULL,
  "cashierId" TEXT NOT NULL,
  "status" "OFFLINE_SHIFT_STATUS" NOT NULL DEFAULT 'OPEN',
  "activeDeskKey" TEXT,
  "activeCashierKey" TEXT,
  "openingBalances" JSONB NOT NULL,
  "closingBalances" JSONB,
  "actualBalances" JSONB,
  "discrepancy" JSONB,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "forceClosedByAdminId" TEXT,
  "forceCloseReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineShift_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineCustomer" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "internalReference" TEXT NOT NULL,
  "fullName" TEXT,
  "phone" TEXT,
  "documentNumberHash" TEXT,
  "nationality" TEXT,
  "diditSessionId" TEXT,
  "diditDecisionId" TEXT,
  "diditVerifiedAt" TIMESTAMP(3),
  "kycStatus" "OFFLINE_KYC_STATUS" NOT NULL DEFAULT 'NOT_STARTED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCustomer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineExchange" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "deskId" TEXT NOT NULL,
  "cashierId" TEXT NOT NULL,
  "shiftId" TEXT,
  "customerId" TEXT,
  "status" "OFFLINE_EXCHANGE_STATUS" NOT NULL DEFAULT 'DRAFT',
  "kycStatus" "OFFLINE_KYC_STATUS" NOT NULL DEFAULT 'NOT_STARTED',
  "fromCurrency" TEXT NOT NULL,
  "toCurrency" TEXT NOT NULL,
  "fromAmount" DOUBLE PRECISION NOT NULL,
  "toAmount" DOUBLE PRECISION NOT NULL,
  "enteredCurrency" TEXT NOT NULL,
  "rateId" TEXT,
  "rateSnapshot" JSONB NOT NULL,
  "costSnapshot" JSONB,
  "roundingRuleSnapshot" JSONB,
  "margin" DOUBLE PRECISION,
  "taxAmount" DOUBLE PRECISION,
  "netProfit" DOUBLE PRECISION,
  "diditSessionId" TEXT,
  "diditDecisionId" TEXT,
  "approvedByAdminId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "cancellationReason" TEXT,
  "correlationId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineExchange_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineCashMovement" (
  "id" TEXT NOT NULL,
  "deskId" TEXT NOT NULL,
  "cashierId" TEXT,
  "shiftId" TEXT,
  "exchangeId" TEXT,
  "type" "OFFLINE_MOVEMENT_TYPE" NOT NULL,
  "status" "OFFLINE_MOVEMENT_STATUS" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "reason" TEXT,
  "rateSnapshot" JSONB,
  "costSnapshot" JSONB,
  "roundingRuleSnapshot" JSONB,
  "correctionOfMovementId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "correlationId" TEXT NOT NULL,
  "postedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineCashMovement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineAuditLog" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "exchangeId" TEXT,
  "actorKind" TEXT NOT NULL,
  "actorId" TEXT,
  "event" TEXT NOT NULL,
  "entityKind" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "beforeState" JSONB,
  "afterState" JSONB,
  "correlationId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfflineAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfflineExchangeDocument" (
  "id" TEXT NOT NULL,
  "exchangeId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "driveFileId" TEXT NOT NULL,
  "checksum" TEXT,
  "telegramSentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OfflineExchangeDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OfflineBotSettings_botId_key" ON "OfflineBotSettings"("botId");
CREATE UNIQUE INDEX "OfflineCashier_botId_telegramId_key" ON "OfflineCashier"("botId", "telegramId");
CREATE INDEX "OfflineCashier_botId_status_idx" ON "OfflineCashier"("botId", "status");
CREATE INDEX "OfflineCashDesk_botId_isActive_idx" ON "OfflineCashDesk"("botId", "isActive");
CREATE INDEX "OfflineCashDesk_assignedCashierId_idx" ON "OfflineCashDesk"("assignedCashierId");
CREATE UNIQUE INDEX "OfflineCashDeskCurrency_deskId_currency_key" ON "OfflineCashDeskCurrency"("deskId", "currency");
CREATE INDEX "OfflineCashDeskCurrency_deskId_isActive_idx" ON "OfflineCashDeskCurrency"("deskId", "isActive");
CREATE UNIQUE INDEX "OfflineShift_activeDeskKey_key" ON "OfflineShift"("activeDeskKey");
CREATE UNIQUE INDEX "OfflineShift_activeCashierKey_key" ON "OfflineShift"("activeCashierKey");
CREATE INDEX "OfflineShift_deskId_status_idx" ON "OfflineShift"("deskId", "status");
CREATE INDEX "OfflineShift_cashierId_status_idx" ON "OfflineShift"("cashierId", "status");
CREATE INDEX "OfflineShift_openedAt_idx" ON "OfflineShift"("openedAt");
CREATE UNIQUE INDEX "OfflineCustomer_internalReference_key" ON "OfflineCustomer"("internalReference");
CREATE INDEX "OfflineCustomer_botId_kycStatus_idx" ON "OfflineCustomer"("botId", "kycStatus");
CREATE INDEX "OfflineCustomer_botId_documentNumberHash_idx" ON "OfflineCustomer"("botId", "documentNumberHash");
CREATE UNIQUE INDEX "OfflineExchange_correlationId_key" ON "OfflineExchange"("correlationId");
CREATE INDEX "OfflineExchange_botId_status_idx" ON "OfflineExchange"("botId", "status");
CREATE INDEX "OfflineExchange_deskId_createdAt_idx" ON "OfflineExchange"("deskId", "createdAt");
CREATE INDEX "OfflineExchange_cashierId_status_idx" ON "OfflineExchange"("cashierId", "status");
CREATE INDEX "OfflineExchange_customerId_idx" ON "OfflineExchange"("customerId");
CREATE UNIQUE INDEX "OfflineCashMovement_idempotencyKey_key" ON "OfflineCashMovement"("idempotencyKey");
CREATE INDEX "OfflineCashMovement_deskId_currency_status_idx" ON "OfflineCashMovement"("deskId", "currency", "status");
CREATE INDEX "OfflineCashMovement_shiftId_status_idx" ON "OfflineCashMovement"("shiftId", "status");
CREATE INDEX "OfflineCashMovement_exchangeId_idx" ON "OfflineCashMovement"("exchangeId");
CREATE INDEX "OfflineCashMovement_correlationId_idx" ON "OfflineCashMovement"("correlationId");
CREATE INDEX "OfflineAuditLog_botId_createdAt_idx" ON "OfflineAuditLog"("botId", "createdAt");
CREATE INDEX "OfflineAuditLog_entityKind_entityId_idx" ON "OfflineAuditLog"("entityKind", "entityId");
CREATE INDEX "OfflineAuditLog_exchangeId_idx" ON "OfflineAuditLog"("exchangeId");
CREATE UNIQUE INDEX "OfflineExchangeDocument_driveFileId_key" ON "OfflineExchangeDocument"("driveFileId");
CREATE UNIQUE INDEX "OfflineExchangeDocument_exchangeId_kind_driveFileId_key" ON "OfflineExchangeDocument"("exchangeId", "kind", "driveFileId");
CREATE INDEX "OfflineExchangeDocument_exchangeId_idx" ON "OfflineExchangeDocument"("exchangeId");

ALTER TABLE "OfflineBotSettings" ADD CONSTRAINT "OfflineBotSettings_botId_fkey" FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineCashier" ADD CONSTRAINT "OfflineCashier_botId_fkey" FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineCashDesk" ADD CONSTRAINT "OfflineCashDesk_botId_fkey" FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineCashDesk" ADD CONSTRAINT "OfflineCashDesk_assignedCashierId_fkey" FOREIGN KEY ("assignedCashierId") REFERENCES "OfflineCashier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineCashDeskCurrency" ADD CONSTRAINT "OfflineCashDeskCurrency_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "OfflineCashDesk"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineShift" ADD CONSTRAINT "OfflineShift_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "OfflineCashDesk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineShift" ADD CONSTRAINT "OfflineShift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "OfflineCashier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineCustomer" ADD CONSTRAINT "OfflineCustomer_botId_fkey" FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineExchange" ADD CONSTRAINT "OfflineExchange_botId_fkey" FOREIGN KEY ("botId") REFERENCES "TelegramBot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineExchange" ADD CONSTRAINT "OfflineExchange_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "OfflineCashDesk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineExchange" ADD CONSTRAINT "OfflineExchange_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "OfflineCashier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineExchange" ADD CONSTRAINT "OfflineExchange_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "OfflineShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineExchange" ADD CONSTRAINT "OfflineExchange_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "OfflineCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineCashMovement" ADD CONSTRAINT "OfflineCashMovement_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "OfflineCashDesk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OfflineCashMovement" ADD CONSTRAINT "OfflineCashMovement_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "OfflineCashier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineCashMovement" ADD CONSTRAINT "OfflineCashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "OfflineShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineCashMovement" ADD CONSTRAINT "OfflineCashMovement_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "OfflineExchange"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineAuditLog" ADD CONSTRAINT "OfflineAuditLog_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "OfflineExchange"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfflineExchangeDocument" ADD CONSTRAINT "OfflineExchangeDocument_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "OfflineExchange"("id") ON DELETE CASCADE ON UPDATE CASCADE;
