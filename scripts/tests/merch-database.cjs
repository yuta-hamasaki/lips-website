const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PrismaClient } = require('@prisma/client')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const testUrl = process.env.MERCH_TEST_DATABASE_URL
test(
  'disposable PostgreSQL: atomic job claims, lease fencing, snapshot preservation and transaction rollback',
  { skip: !testUrl },
  async () => {
    const url = new URL(testUrl)
    assert.equal(
      decodeURIComponent(url.pathname),
      '/lips_merch_test',
      'Use only the dedicated lips_merch_test database',
    )
    assert.notEqual(
      testUrl,
      process.env.DATABASE_URL,
      'Never target the application database',
    )
    const db = new PrismaClient({ datasourceUrl: testUrl }),
      suffix = randomUUID(),
      prefix = 'integration-' + suffix
    let collection, product, order
    try {
      collection = await db.collection.create({
        data: { slug: prefix, name: 'Integration test' },
      })
      product = await db.product.create({
        data: {
          slug: prefix,
          name: 'Integration tee',
          printfulProductId: 1900000000,
          collectionId: collection.id,
          variants: {
            create: {
              printfulSyncVariantId: 5701868184n,
              printfulVariantId: 1,
              size: 'M',
              color: 'Black',
              price: 5000,
              cost: 2000,
            },
          },
        },
        include: { variants: true },
      })
      const v = product.variants[0]
      assert.equal(v.printfulSyncVariantId, 5701868184n)
      order = await db.merchOrder.create({
        data: {
          orderNumber: prefix,
          trackingToken: prefix,
          quoteExpiresAt: new Date(Date.now() + 60000),
          email: 'integration@example.invalid',
          recipient: { country_code: 'CA' },
          subtotal: 5000,
          shipping: 800,
          total: 5800,
          productionCost: 2000,
          productionShipping: 800,
          productionTotal: 2800,
          approvedProductionTotal: 2800,
          shippingMethod: 'STANDARD',
          items: {
            create: {
              productId: product.id,
              variantId: v.id,
              productName: 'Integration tee',
              collectionName: 'Integration test',
              collectionSlug: prefix,
              size: 'M',
              color: 'Black',
              quantity: 1,
              unitPrice: 5000,
              unitCost: 2000,
              printfulSyncVariantId: v.printfulSyncVariantId,
              printfulVariantId: 1,
            },
          },
          job: { create: {} },
        },
      })
      const claims = await Promise.all(
        Array.from({ length: 20 }, () =>
          db.fulfillmentJob.updateMany({
            where: { orderId: order.id, status: 'READY' },
            data: {
              status: 'RUNNING',
              lockToken: randomUUID(),
              lockedAt: new Date(),
              attempts: { increment: 1 },
            },
          }),
        ),
      )
      assert.equal(
        claims.reduce((a, r) => a + r.count, 0),
        1,
      )
      assert.equal(
        (await db.fulfillmentJob.findUnique({ where: { orderId: order.id } }))
          .attempts,
        1,
      )
      assert.equal(
        (
          await db.fulfillmentJob.updateMany({
            where: { orderId: order.id, lockToken: 'stale-worker' },
            data: { status: 'DONE' },
          })
        ).count,
        0,
      )
      await db.productVariant.update({
        where: { id: v.id },
        data: { price: 9900 },
      })
      assert.equal(
        (await db.merchOrderItem.findFirst({ where: { orderId: order.id } }))
          .unitPrice,
        5000,
      )
      assert.equal(
        (await db.merchOrderItem.findFirst({ where: { orderId: order.id } }))
          .printfulSyncVariantId,
        5701868184n,
      )
      await db.webhookEvent.create({
        data: { provider: 'integration-test', eventId: prefix },
      })
      await assert.rejects(
        db.$transaction(async (tx) => {
          await tx.merchOrder.update({
            where: { id: order.id },
            data: { paymentStatus: 'PAID' },
          })
          await tx.webhookEvent.create({
            data: { provider: 'integration-test', eventId: prefix },
          })
        }),
      )
      assert.equal(
        (await db.merchOrder.findUnique({ where: { id: order.id } }))
          .paymentStatus,
        'PENDING',
      )
      await assert.rejects(
        db.merchOrderItem.updateMany({
          where: { orderId: order.id },
          data: { quantity: -1 },
        }),
      )
      await db.merchOrder.update({
        where: { id: order.id },
        data: {
          paidAt: new Date(),
          total: 6600,
          tax: 800,
          refundAmount: 6600,
          paymentStatus: 'REFUNDED',
          status: 'REFUNDED',
        },
      })
      const analytics = {}
      vm.runInNewContext(
        ts.transpileModule(fs.readFileSync('lib/merch/analytics.ts', 'utf8'), {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
        {
          exports: analytics,
          require(name) {
            if (name === 'server-only') return {}
            if (name === '@/lib/prisma') return { prisma: db }
            throw Error('Unexpected import ' + name)
          },
        },
      )
      const report = await analytics.merchAnalytics()
      assert.equal(
        report.netRevenue,
        0,
        'Full refunds must not subtract the refunded tax twice',
      )
      assert.equal(
        report.products.find((p) => p.name === 'Integration tee').units,
        1,
      )
    } finally {
      if (order) await db.merchOrder.delete({ where: { id: order.id } })
      if (product) await db.product.delete({ where: { id: product.id } })
      if (collection)
        await db.collection.delete({ where: { id: collection.id } })
      await db.webhookEvent.deleteMany({
        where: { provider: 'integration-test', eventId: prefix },
      })
      await db.$disconnect()
    }
  },
)
