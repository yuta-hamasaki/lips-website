-- CreateEnum
CREATE TYPE "MerchOrderStatus" AS ENUM ('PENDING_PAYMENT', 'PAID', 'FULFILLMENT_PENDING', 'IN_PRODUCTION', 'PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED', 'FAILED');

-- CreateEnum
CREATE TYPE "MerchPaymentStatus" AS ENUM ('PENDING', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED');

-- CreateEnum
CREATE TYPE "MerchFulfillmentStatus" AS ENUM ('PENDING', 'HELD', 'DRAFT', 'SUBMITTED', 'IN_PRODUCTION', 'PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'FAILED');

-- CreateTable
CREATE TABLE "Collection" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Collection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT 'T-shirts',
    "material" TEXT NOT NULL DEFAULT '',
    "care" TEXT NOT NULL DEFAULT '',
    "published" BOOLEAN NOT NULL DEFAULT false,
    "discontinued" BOOLEAN NOT NULL DEFAULT false,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "printfulProductId" INTEGER NOT NULL,
    "collectionId" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductVariant" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "printfulSyncVariantId" INTEGER NOT NULL,
    "printfulVariantId" INTEGER NOT NULL,
    "size" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "colorCode" TEXT NOT NULL DEFAULT '#141414',
    "price" INTEGER NOT NULL DEFAULT 0,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "available" BOOLEAN NOT NULL DEFAULT false,
    "imageUrl" TEXT,
    "syncedAt" TIMESTAMP(3),

    CONSTRAINT "ProductVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductImage" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "color" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchOrder" (
    "id" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "trackingToken" TEXT NOT NULL,
    "quoteExpiresAt" TIMESTAMP(3) NOT NULL,
    "email" TEXT NOT NULL,
    "recipient" JSONB NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "subtotal" INTEGER NOT NULL,
    "shipping" INTEGER NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "tax" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL,
    "productionCost" INTEGER NOT NULL,
    "productionShipping" INTEGER NOT NULL,
    "productionTax" INTEGER NOT NULL DEFAULT 0,
    "productionTotal" INTEGER NOT NULL,
    "approvedProductionTotal" INTEGER NOT NULL,
    "shippingMethod" TEXT NOT NULL,
    "promotionCodeId" TEXT,
    "stripeSessionId" TEXT,
    "stripePaymentIntentId" TEXT,
    "stripeFee" INTEGER,
    "refundAmount" INTEGER NOT NULL DEFAULT 0,
    "printfulOrderId" INTEGER,
    "status" "MerchOrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "paymentStatus" "MerchPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "fulfillmentStatus" "MerchFulfillmentStatus" NOT NULL DEFAULT 'PENDING',
    "lastError" TEXT,
    "cancelRequestedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "collectionName" TEXT NOT NULL,
    "collectionSlug" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "imageUrl" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "unitCost" INTEGER NOT NULL,
    "printfulSyncVariantId" INTEGER NOT NULL,
    "printfulVariantId" INTEGER NOT NULL,

    CONSTRAINT "MerchOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "printfulShipmentId" INTEGER NOT NULL,
    "carrier" TEXT NOT NULL,
    "trackingNumber" TEXT NOT NULL,
    "trackingUrl" TEXT,
    "shippedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "items" JSONB,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FulfillmentJob" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockToken" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FulfillmentJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchNotification" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MerchNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchRateLimit" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MerchRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "Collection_slug_key" ON "Collection"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Product_slug_key" ON "Product"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Product_printfulProductId_key" ON "Product"("printfulProductId");

-- CreateIndex
CREATE INDEX "Product_published_collectionId_position_idx" ON "Product"("published", "collectionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "ProductVariant_printfulSyncVariantId_key" ON "ProductVariant"("printfulSyncVariantId");

-- CreateIndex
CREATE INDEX "ProductVariant_productId_active_available_idx" ON "ProductVariant"("productId", "active", "available");

-- CreateIndex
CREATE INDEX "ProductImage_productId_position_idx" ON "ProductImage"("productId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "MerchOrder_orderNumber_key" ON "MerchOrder"("orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "MerchOrder_trackingToken_key" ON "MerchOrder"("trackingToken");

-- CreateIndex
CREATE UNIQUE INDEX "MerchOrder_stripeSessionId_key" ON "MerchOrder"("stripeSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "MerchOrder_stripePaymentIntentId_key" ON "MerchOrder"("stripePaymentIntentId");

-- CreateIndex
CREATE UNIQUE INDEX "MerchOrder_printfulOrderId_key" ON "MerchOrder"("printfulOrderId");

-- CreateIndex
CREATE INDEX "MerchOrder_createdAt_idx" ON "MerchOrder"("createdAt");

-- CreateIndex
CREATE INDEX "MerchOrder_paymentStatus_fulfillmentStatus_idx" ON "MerchOrder"("paymentStatus", "fulfillmentStatus");

-- CreateIndex
CREATE INDEX "MerchOrderItem_orderId_idx" ON "MerchOrderItem"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_orderId_printfulShipmentId_key" ON "Shipment"("orderId", "printfulShipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookEvent_provider_eventId_key" ON "WebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "FulfillmentJob_orderId_key" ON "FulfillmentJob"("orderId");

-- CreateIndex
CREATE INDEX "FulfillmentJob_status_nextAttemptAt_idx" ON "FulfillmentJob"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "MerchNotification_dedupeKey_key" ON "MerchNotification"("dedupeKey");

-- CreateIndex
CREATE INDEX "MerchNotification_status_createdAt_idx" ON "MerchNotification"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchOrderItem" ADD CONSTRAINT "MerchOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "MerchOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "MerchOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FulfillmentJob" ADD CONSTRAINT "FulfillmentJob_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "MerchOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchNotification" ADD CONSTRAINT "MerchNotification_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "MerchOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Non-destructive constraints apply only to newly introduced apparel tables.
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_money_check" CHECK ("price" >= 0 AND "cost" >= 0 AND "currency" = 'CAD');
ALTER TABLE "MerchOrderItem" ADD CONSTRAINT "MerchOrderItem_money_quantity_check" CHECK ("quantity" BETWEEN 1 AND 10 AND "unitPrice" >= 0 AND "unitCost" >= 0);
ALTER TABLE "MerchOrder" ADD CONSTRAINT "MerchOrder_money_check" CHECK ("currency" = 'CAD' AND "subtotal" >= 0 AND "shipping" >= 0 AND "discount" BETWEEN 0 AND "subtotal" AND "tax" >= 0 AND "total" >= 0 AND "productionTotal" >= 0 AND "approvedProductionTotal" >= 0 AND "refundAmount" >= 0);
INSERT INTO "Collection" ("id", "slug", "name", "description", "position") VALUES
('lips-after-hours', 'after-hours', 'AFTER HOURS', 'Japanese street culture meets the energy after dark.', 0),
('lips-essentials', 'essentials', 'ESSENTIALS', 'Quiet details. An everyday rhythm.', 1)
ON CONFLICT ("slug") DO NOTHING;
