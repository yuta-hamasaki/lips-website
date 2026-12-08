-- Printful Sync Variant IDs exceed the signed 32-bit integer range.
-- Widen both the catalog ID and its immutable order snapshot without changing values.
BEGIN;
ALTER TABLE "ProductVariant"
  ALTER COLUMN "printfulSyncVariantId" TYPE BIGINT;
ALTER TABLE "MerchOrderItem"
  ALTER COLUMN "printfulSyncVariantId" TYPE BIGINT;
COMMIT;
