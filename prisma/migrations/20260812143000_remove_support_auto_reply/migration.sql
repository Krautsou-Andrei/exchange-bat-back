ALTER TABLE "User"
DROP COLUMN IF EXISTS "supportAutoReplyPending",
DROP COLUMN IF EXISTS "supportAutoReplyWindowDate";

ALTER TABLE "DiditConfig"
DROP COLUMN IF EXISTS "supportAutoReplyEnabled",
DROP COLUMN IF EXISTS "supportAutoReplyLastResetDate",
DROP COLUMN IF EXISTS "supportAutoReplyIntervalMinutes";

DELETE FROM "TelegramMessage"
WHERE "key" = 'SUPPORT_OPERATOR_ON_WAY';
