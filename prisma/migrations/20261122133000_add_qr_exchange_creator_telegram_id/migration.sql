ALTER TABLE "Exchange"
ADD COLUMN IF NOT EXISTS "qrBotCreatorTelegramId" TEXT;

CREATE INDEX IF NOT EXISTS "Exchange_qrBotCreatorTelegramId_idx"
ON "Exchange"("qrBotCreatorTelegramId");
