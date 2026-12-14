const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PrismaClient } = require('@prisma/client')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, mocks = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, Date, console,
    require(name) {
      if (name === 'server-only') return {}
      if (name in mocks) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      throw Error('Unexpected import ' + name)
    },
  }, { filename: file })
  return exports
}

const testUrl = process.env.MERCH_TEST_DATABASE_URL
test('disposable PostgreSQL: return approval, receipt and refund request survive reconnect without duplicate refunds', { skip: !testUrl }, async () => {
  const url = new URL(testUrl)
  assert.equal(decodeURIComponent(url.pathname), '/lips_merch_test')
  assert.notEqual(testUrl, process.env.DATABASE_URL, 'Never target the application database')
  let db = new PrismaClient({ datasourceUrl: testUrl }), order
  const rules = load('lib/merch/rules.ts')
  const requests = [], history = { data: [], has_more: false }
  let failCreate = true
  const stripe = {
    paymentIntents: { retrieve: async () => ({
      id: order.stripePaymentIntentId, status: 'succeeded', currency: 'cad', amount_received: 5800,
      latest_charge: 'ch_' + order.id,
      metadata: { orderType: 'apparel', merchOrderId: order.id },
    }) },
    charges: { retrieve: async () => ({ id: 'ch_' + order.id, payment_intent: order.stripePaymentIntentId, currency: 'cad', amount: 5800 }) },
    refunds: {
      list: async () => history,
      create: async (data, options) => {
        requests.push(JSON.parse(JSON.stringify({ data, key: options.idempotencyKey })))
        if (failCreate) throw Error('Ambiguous provider timeout')
        const refund = { id: 're_' + order.id, status: 'pending', currency: 'cad', ...data }
        history.data.push(refund)
        return refund
      },
    },
  }
  const email = { queueNotice: async (orderId, kind, version) => {
    const dedupeKey = orderId + ':' + kind + ':' + version
    await db.merchNotification.upsert({ where: { dedupeKey }, create: { orderId, kind, dedupeKey }, update: {} })
  } }
  const api = () => load('lib/merch/returns.ts', {
    '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe }, './rules': rules,
    './email': email,
    './fulfillment': { verifyIdentity() { throw Error('No Printful calls expected') } },
    './stripe-events': load('lib/merch/stripe-events.ts', {
      '@prisma/client': require('@prisma/client'), '@/lib/prisma': { prisma: db },
      '@/lib/stripe': { getStripe: () => stripe }, './rules': rules, './email': email,
      './returns': { reconcileReturnRefunds: (...args) => api().reconcileReturnRefunds(...args) },
    }),
  })
  try {
    const suffix = randomUUID()
    order = await db.merchOrder.create({ data: {
      orderNumber: 'return-integration-' + suffix, trackingToken: suffix,
      quoteExpiresAt: new Date(), email: 'integration@example.invalid', recipient: { country_code: 'CA' },
      subtotal: 5000, shipping: 800, total: 5800, productionCost: 2000, productionShipping: 800,
      productionTotal: 2800, approvedProductionTotal: 2800, shippingMethod: 'STANDARD',
      paymentStatus: 'PAID', fulfillmentStatus: 'SHIPPED', status: 'SHIPPED', paidAt: new Date(),
      stripePaymentIntentId: 'pi_' + suffix,
    } })
    await api().openMerchReturn(order.id, 'Buyer reported print damage.')
    await api().reviewMerchReturn(order.id, 'approve', 'Photos and refund amount reviewed.', 2000, true)
    await assert.rejects(api().refundMerchReturn(order.id), /返送/)
    await api().reviewMerchReturn(order.id, 'received', 'One damaged tee received.')
    await assert.rejects(api().refundMerchReturn(order.id), /返金結果/)
    let persisted = await db.merchReturn.findUniqueOrThrow({ where: { orderId: order.id } })
    assert.equal(persisted.status, 'REFUND_PENDING')
    assert.equal(persisted.refundAmount, 2000)
    assert.ok(persisted.approvedAt)
    assert.ok(persisted.receivedAt)
    assert.ok(persisted.refundAttemptId)
    assert.ok(persisted.refundRequestedAt)
    await db.$disconnect()
    db = new PrismaClient({ datasourceUrl: testUrl })
    failCreate = false
    await api().refundMerchReturn(order.id)
    assert.deepEqual(requests[0], requests[1], 'Reconnect must reuse exactly the persisted request identity and amount')
    await Promise.all(Array.from({ length: 10 }, () => api().refundMerchReturn(order.id)))
    assert.equal(requests.length, 2, 'Existing provider refund prevents a second create request')
    history.data[0].status = 'succeeded'
    await api().refreshMerchReturnRefund(order.id)
    persisted = await db.merchReturn.findUniqueOrThrow({ where: { orderId: order.id } })
    assert.equal(persisted.status, 'REFUNDED')
    assert.equal(persisted.stripeRefundId, history.data[0].id)
    assert.ok(persisted.completedAt)
    const reconciledOrder = await db.merchOrder.findUniqueOrThrow({ where: { id: order.id } })
    assert.equal(reconciledOrder.paymentStatus, 'PARTIALLY_REFUNDED', 'Authoritative Stripe recovery updates the order ledger even without a webhook')
    assert.equal(reconciledOrder.refundAmount, 2000)
    assert.equal(await db.merchNotification.count({ where: { orderId: order.id, kind: 'refunded' } }), 1)
    await assert.rejects(db.merchReturn.update({ where: { orderId: order.id }, data: { refundAmount: -1 } }))
  } finally {
    if (order) await db.merchOrder.delete({ where: { id: order.id } })
    await db.$disconnect()
  }
})
