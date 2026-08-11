ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "supportAutoReplyPending" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "DiditConfig"
ADD COLUMN IF NOT EXISTS "supportAutoReplyEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "DiditConfig"
ADD COLUMN IF NOT EXISTS "supportAutoReplyLastResetDate" TEXT;

ALTER TABLE "DiditConfig"
DROP COLUMN IF EXISTS "supportAutoReplyIntervalMinutes";
