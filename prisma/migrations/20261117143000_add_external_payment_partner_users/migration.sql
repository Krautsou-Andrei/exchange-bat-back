CREATE TABLE "ExternalPaymentPartnerUser" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalPaymentPartnerUser_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExternalPaymentPartnerUser_partnerId_externalUserId_key"
ON "ExternalPaymentPartnerUser"("partnerId", "externalUserId");

CREATE INDEX "ExternalPaymentPartnerUser_userId_idx"
ON "ExternalPaymentPartnerUser"("userId");

ALTER TABLE "ExternalPaymentPartnerUser"
ADD CONSTRAINT "ExternalPaymentPartnerUser_partnerId_fkey"
FOREIGN KEY ("partnerId") REFERENCES "ExternalPaymentPartner"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ExternalPaymentPartnerUser"
ADD CONSTRAINT "ExternalPaymentPartnerUser_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
