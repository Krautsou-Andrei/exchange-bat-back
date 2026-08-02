ALTER TABLE "TelegramBot"
DROP COLUMN IF EXISTS "businessAdminTelegramId",
DROP COLUMN IF EXISTS "businessConnectionId",
DROP COLUMN IF EXISTS "mtprotoEnabled",
DROP COLUMN IF EXISTS "mtprotoAdminTelegramId",
DROP COLUMN IF EXISTS "mtprotoPhone",
DROP COLUMN IF EXISTS "mtprotoApiId",
DROP COLUMN IF EXISTS "mtprotoApiHash",
DROP COLUMN IF EXISTS "mtprotoSession";
