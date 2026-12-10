const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { randomUUID } = require('node:crypto')
const { PrismaClient } = require('@prisma/client')
const Stripe = require('stripe')

// Explicit opt-in only: creates a Stripe TEST payment and TEST refunds.
const enabled = process.env.MERCH_STRIPE_SANDBOX_TEST === '1'
function load(file, mocks = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, require(name) {
      if (name === 'server-only') return {}
      if (name in mocks) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      throw Error('Unexpected import ' + name)
    },
    process: { env: {} }, Date, URL, Buffer, Map, Set,
    console: { info() {}, error() {} },
  }, { filename: file })
  return exports
}

test('Stripe sandbox and disposable DB: partial refund then durable cancellation refunds only the remaining amount',
  { skip: !enabled }, async () => {
    assert.ok(process.env.MERCH_STRIPE_TEST_KEY?.startsWith('sk_test_'), 'Only a Stripe test key is allowed')
    const testUrl = process.env.MERCH_TEST_DATABASE_URL
    assert.equal(new URL(testUrl).pathname, '/lips_merch_test')
    assert.notEqual(testUrl, process.env.DATABASE_URL)
    const db = new PrismaClient({ datasourceUrl: testUrl })
    const stripe = new Stripe(process.env.MERCH_STRIPE_TEST_KEY)
    const id = randomUUID()
    let created = false
    try {
      await db.merchOrder.create({ data: {
        id, orderNumber: 'sandbox-' + id, trackingToken: 'sandbox-' + id,
        quoteExpiresAt: new Date(Date.now() + 60000),
        email: 'sandbox@example.invalid', recipient: { country_code: 'CA' },
        subtotal: 5000, shipping: 800, total: 5800,
        productionCost: 2000, productionShipping: 800,
        productionTotal: 2800, approvedProductionTotal: 2800,
        shippingMethod: 'STANDARD',
      } })
      created = true
      const payment = await stripe.paymentIntents.create({
        amount: 5800, currency: 'cad', payment_method: 'pm_card_visa',
        payment_method_types: ['card'], confirm: true,
        metadata: { orderType: 'apparel', merchOrderId: id },
      }, { idempotencyKey: 'lips-sandbox-payment-' + id })
      assert.equal(payment.livemode, false)
      assert.equal(payment.status, 'succeeded')
      await db.merchOrder.update({ where: { id }, data: {
        stripePaymentIntentId: payment.id, paymentStatus: 'PAID', status: 'PAID', paidAt: new Date(),
      } })
      const partial = await stripe.refunds.create({ payment_intent: payment.id, amount: 1000 },
        { idempotencyKey: 'lips-sandbox-partial-' + id })
      assert.equal(partial.status, 'succeeded')
      const rules = load('lib/merch/rules.ts')
      const api = load('lib/merch/fulfillment.ts', {
        '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe },
        './rules': rules,
        './printful': {
          findPrintfulOrder: async () => null,
          printful: async () => { throw Error('No Printful mutation is allowed in this test') },
        },
        './email': {
          queueNotice: async () => {}, sendNotices: async () => {},
        },
      })
      await api.cancelAndRefund(id)
      let order = await db.merchOrder.findUniqueOrThrow({ where: { id } })
      assert.equal(order.paymentStatus, 'REFUNDED')
      assert.equal(order.refundAmount, 5800)
      assert.equal(order.cancelRefundAmount, 4800)
      assert.equal(order.fulfillmentStatus, 'CANCELLED')
      assert.ok(order.cancelStripeRefundId)
      await api.cancelAndRefund(id)
      const refunds = await stripe.refunds.list({ payment_intent: payment.id, limit: 100 })
      assert.equal(refunds.data.length, 2)
      assert.equal(refunds.data.reduce((sum, refund) => sum + refund.amount, 0), 5800)
      assert.equal(await db.merchNotification.count({ where: { orderId: id, kind: 'refunded' } }), 1)
      order = await db.merchOrder.findUniqueOrThrow({ where: { id } })
      assert.equal(order.refundAmount, 5800)
    } finally {
      if (created) await db.merchOrder.delete({ where: { id } })
      await db.$disconnect()
    }
  })
