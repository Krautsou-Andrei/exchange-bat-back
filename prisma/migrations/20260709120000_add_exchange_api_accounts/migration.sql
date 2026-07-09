CREATE TYPE "EXCHANGE_API_PROVIDER" AS ENUM ('BYBIT');
ALTER TYPE "TELEGRAM_BOT_FUNCTIONALITY" ADD VALUE IF NOT EXISTS 'EXCHANGE_BALANCES';

CREATE TABLE "ExchangeApiAccount" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "exchangeId" "EXCHANGE_API_PROVIDER" NOT NULL,
  "apiBaseUrl" TEXT NOT NULL DEFAULT 'https://api.bybit.com',
  "apiKey" TEXT NOT NULL,
  "apiSecret" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExchangeApiAccount_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExchangeApiAccount_exchangeId_isActive_idx" ON "ExchangeApiAccount"("exchangeId", "isActive");
