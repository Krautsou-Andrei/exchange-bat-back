ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "supportAutoReplyWindowDate" TEXT;

CREATE INDEX IF NOT EXISTS "User_inviterCode_idx" ON "User"("inviterCode");

CREATE INDEX IF NOT EXISTS "Referral_Payment_userId_idx" ON "Referral_Payment"("userId");
