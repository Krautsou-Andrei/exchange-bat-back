CREATE TABLE "Office" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "titleEn" TEXT,
  "address" TEXT NOT NULL,
  "addressEn" TEXT,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "workStartTime" TEXT,
  "workEndTime" TEXT,
  "workTimeZone" TEXT,
  "isOpen" BOOLEAN NOT NULL DEFAULT true,
  "order" INTEGER NOT NULL DEFAULT 0,
  "image" BYTEA,
  "imageMimeType" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Office_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Office_order_idx" ON "Office"("order");
