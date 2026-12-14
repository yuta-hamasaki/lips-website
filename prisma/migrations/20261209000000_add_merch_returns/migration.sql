ALTER TABLE "MerchOrder"
  ADD COLUMN "cancelRefundRequestedAt" TIMESTAMP(3),
  ADD COLUMN "cancelRefundAttemptedAt" TIMESTAMP(3),
  ADD COLUMN "cancelRefundAmount" INTEGER,
  ADD COLUMN "cancelStripeRefundId" TEXT,
  ADD CONSTRAINT "MerchOrder_cancelRefundAmount_check" CHECK ("cancelRefundAmount" >= 0);

CREATE TABLE "MerchReturn" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "source" TEXT NOT NULL DEFAULT 'ADMIN',
    "reason" TEXT NOT NULL,
    "reviewNotes" TEXT NOT NULL DEFAULT '',
    "returnRequired" BOOLEAN NOT NULL DEFAULT true,
    "refundAmount" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "refundAttemptId" TEXT,
    "refundRequestedAt" TIMESTAMP(3),
    "stripeRefundId" TEXT,
    "completedAt" TIMESTAMP(3),
    "printfulShipmentId" INTEGER,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MerchReturn_refundAmount_check" CHECK ("refundAmount" >= 0)
);

CREATE UNIQUE INDEX "MerchReturn_orderId_key" ON "MerchReturn"("orderId");
CREATE UNIQUE INDEX "MerchReturn_refundAttemptId_key" ON "MerchReturn"("refundAttemptId");
CREATE UNIQUE INDEX "MerchReturn_stripeRefundId_key" ON "MerchReturn"("stripeRefundId");
CREATE INDEX "MerchReturn_status_updatedAt_idx" ON "MerchReturn"("status", "updatedAt");
ALTER TABLE "MerchReturn" ADD CONSTRAINT "MerchReturn_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "MerchOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
