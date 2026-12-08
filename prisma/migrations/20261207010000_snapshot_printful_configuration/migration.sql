-- Null remains safe for legacy pending orders: fulfillment refuses missing snapshots.
ALTER TABLE "MerchOrderItem" ADD COLUMN "printfulConfigHash" TEXT;
