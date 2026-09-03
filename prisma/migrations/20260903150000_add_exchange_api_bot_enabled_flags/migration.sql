ALTER TABLE "ExchangeApiAccount"
ADD COLUMN IF NOT EXISTS "balanceBotEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "p2pBotEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "ExchangeApiAccount_isActive_balanceBotEnabled_idx"
ON "ExchangeApiAccount"("isActive", "balanceBotEnabled");

CREATE INDEX IF NOT EXISTS "ExchangeApiAccount_isActive_p2pBotEnabled_idx"
ON "ExchangeApiAccount"("isActive", "p2pBotEnabled");
