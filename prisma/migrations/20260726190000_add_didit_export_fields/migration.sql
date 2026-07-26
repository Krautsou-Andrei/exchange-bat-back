INSERT INTO "User" ("id", "createdAt", "updatedAt")
SELECT DISTINCT missing_user_id, NOW(), NOW()
FROM (
  SELECT "userId" AS missing_user_id FROM "Exchange"
  UNION
  SELECT "userId" AS missing_user_id FROM "Payment"
  UNION
  SELECT "userId" AS missing_user_id FROM "Payout"
  UNION
  SELECT "userId" AS missing_user_id FROM "Referral_Payment"
  UNION
  SELECT "userId" AS missing_user_id FROM "Withdraw"
  UNION
  SELECT "userId" AS missing_user_id FROM "Transaction"
  UNION
  SELECT "userId" AS missing_user_id FROM "UserSupportTopic"
  UNION
  SELECT "userId" AS missing_user_id FROM "SupportMessage"
) AS referenced_users
WHERE missing_user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "User" AS user_table
    WHERE user_table."id" = referenced_users.missing_user_id
  )
ON CONFLICT ("id") DO NOTHING;

UPDATE "TelegramAuthSession" AS session
SET "userId" = NULL
WHERE session."userId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "User" AS user_table
    WHERE user_table."id" = session."userId"
  );

UPDATE "PhoneAuthCode" AS code
SET "userId" = NULL
WHERE code."userId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "User" AS user_table
    WHERE user_table."id" = code."userId"
  );

ALTER TABLE "User"
ADD COLUMN "diditExportedAt" TIMESTAMP(3),
ADD COLUMN "diditExportError" TEXT,
ADD COLUMN "diditExportChatId" TEXT;

ALTER TABLE "DiditConfig"
ADD COLUMN "diditExportTelegramChatId" TEXT;
