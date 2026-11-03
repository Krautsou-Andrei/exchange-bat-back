CREATE TABLE "QrExchangeWallet" (
    "id" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QrExchangeWallet_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QrExchangeWallet_isActive_order_idx" ON "QrExchangeWallet"("isActive", "order");

INSERT INTO "QrExchangeWallet" ("id", "exchange", "wallet", "order", "updatedAt") VALUES
  ('qr-wallet-bingx', 'BingX', '15520563', 10, CURRENT_TIMESTAMP),
  ('qr-wallet-bybit', 'Bybit', '564464789', 20, CURRENT_TIMESTAMP),
  ('qr-wallet-htx', 'HTX', '559077610', 30, CURRENT_TIMESTAMP),
  ('qr-wallet-okx', 'OKX', '357944324425713392', 40, CURRENT_TIMESTAMP),
  ('qr-wallet-binance', 'Binance', '1082434526', 50, CURRENT_TIMESTAMP);
