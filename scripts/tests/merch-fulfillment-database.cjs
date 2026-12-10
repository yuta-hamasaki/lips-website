const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')
const { PrismaClient } = require('@prisma/client')

function load(file, mocks = {}, env = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    require(name) {
      if (name === 'server-only') return {}
      if (name in mocks) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      throw Error('Unexpected import ' + name)
    },
    process: { env }, Date, URL, Buffer, Map, Set,
    console: { info() {}, error() {} }, setTimeout, clearTimeout,
  }, { filename: file })
  return exports
}
const rules = load('lib/merch/rules.ts')
const pfHelpers = load('lib/merch/printful.ts', { './rules': rules })
const config = { files: [{ id: 9, type: 'default', hash: null, status: 'ok' }], options: [] }
const costs = { currency: 'CAD', subtotal: '20.00', shipping: '8.00', tax: '0', vat: '0', total: '28.00' }
const testUrl = process.env.MERCH_TEST_DATABASE_URL

test('disposable PostgreSQL: actual fulfillment and cancellation survive races and interrupted transactions', { skip: !testUrl }, async (t) => {
  const url = new URL(testUrl)
  assert.equal(decodeURIComponent(url.pathname), '/lips_merch_test', 'Use only the dedicated lips_merch_test database')
  assert.notEqual(testUrl, process.env.DATABASE_URL, 'Never target the application database')
  const db = new PrismaClient({ datasourceUrl: testUrl })
  const fixtureIds = [], provider = new Map()
  let failConfirmation = false
  const prisma = new Proxy(db, {
    get(target, property) {
      if (property !== '$transaction') return Reflect.get(target, property)
      return (work, options) => target.$transaction((tx) => work(new Proxy(tx, {
        get(transaction, key) {
          if (key !== 'merchNotification') return Reflect.get(transaction, key)
          return new Proxy(transaction.merchNotification, {
            get(delegate, method) {
              if (method !== 'upsert') return Reflect.get(delegate, method)
              return (args) => {
                if (failConfirmation && args.create.kind === 'confirmed') throw Error('Interrupted confirmation notice write')
                return delegate.upsert(args)
              }
            },
          })
        },
      })), options)
    },
  })
  const externalId = (id) => 'lips' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 28)
  async function fixture({ remote = false, pendingRefund = false, activeLease = false } = {}) {
    const suffix = crypto.randomUUID()
    const order = await db.merchOrder.create({
      data: {
        id: crypto.randomUUID(), orderNumber: 'DB-RECOVERY-' + suffix, trackingToken: suffix,
        quoteExpiresAt: new Date(Date.now() + 60000), email: 'integration@example.invalid',
        recipient: { name: 'Database Test', address1: '123 Test St', address2: '', city: 'Vancouver', state_code: 'BC', country_code: 'CA', zip: 'V6B 1A1' },
        subtotal: 5000, shipping: 800, total: 5800, tax: 0,
        productionCost: 2000, productionShipping: 800, productionTax: 0,
        productionTotal: 2800, approvedProductionTotal: 2800, shippingMethod: 'STANDARD',
        stripePaymentIntentId: 'pi_db_' + suffix, stripeFee: 100,
        paymentStatus: pendingRefund ? 'PARTIALLY_REFUNDED' : 'PAID',
        refundAmount: pendingRefund ? 2000 : 0, status: 'PAID', paidAt: new Date(),
        items: { create: {
          productId: 'integration-product-' + suffix, variantId: 'integration-variant-' + suffix,
          productName: 'Integration tee', collectionName: 'Integration', collectionSlug: 'integration',
          size: 'M', color: 'Black', quantity: 1, unitPrice: 5000, unitCost: 2000,
          printfulSyncVariantId: 5701868184n, printfulVariantId: 22,
          printfulConfigHash: pfHelpers.configurationHash(config),
        } },
        job: { create: activeLease ? { status: 'RUNNING', lockToken: 'active-integration-worker', lockedAt: new Date(), attempts: 1 } : {} },
      }, include: { items: true },
    })
    fixtureIds.push(order.id)
    const state = {
      order, remote: null, history: pendingRefund ? [
        { id: 're_prior', amount: 2000, currency: 'cad', status: 'succeeded' },
        { id: 're_pending', amount: 3800, currency: 'cad', status: 'pending' },
      ] : [],
      creates: 0, confirms: 0, deletes: 0, refunds: 0,
      printfulId: 1800000000 + crypto.randomInt(100000000),
    }
    if (remote) {
      state.remote = makeRemote(state, 'pending')
      await db.merchOrder.update({ where: { id: order.id }, data: { printfulOrderId: state.remote.id } })
    }
    provider.set(externalId(order.id), state)
    return state
  }
  function makeRemote(state, status) {
    return {
      id: state.printfulId, external_id: externalId(state.order.id), store: 7,
      status, shipping: 'STANDARD', recipient: state.order.recipient,
      costs: { ...costs }, shipments: [],
      items: state.order.items.map((item, index) => ({
        id: index + 1, external_id: item.id, sync_variant_id: Number(item.printfulSyncVariantId),
        variant_id: item.printfulVariantId, quantity: item.quantity, ...config,
      })),
    }
  }
  function byPaymentIntent(paymentIntent) {
    const state = [...provider.values()].find((s) => s.order.stripePaymentIntentId === paymentIntent)
    assert.ok(state, 'Provider mocks must only receive this test\'s fixtures')
    return state
  }
  const stripe = {
    paymentIntents: { retrieve: async (paymentIntent) => {
      const state = byPaymentIntent(paymentIntent)
      return { livemode: true, status: 'succeeded', currency: 'cad', amount_received: 5800,
        metadata: { orderType: 'apparel', merchOrderId: state.order.id }, latest_charge: null }
    } },
    refunds: {
      list: async ({ payment_intent }) => ({ has_more: false, data: structuredClone(byPaymentIntent(payment_intent).history) }),
      create: async (body) => {
        const state = byPaymentIntent(body.payment_intent)
        state.refunds++
        const refund = { id: 're_db_' + crypto.randomUUID(), amount: body.amount, currency: 'cad', status: 'succeeded', metadata: body.metadata }
        state.history.push(refund)
        return structuredClone(refund)
      },
    },
  }
  const printful = async (path, init = {}) => {
    if (path.startsWith('/store/variants/')) return { id: 5701868184, variant_id: 22, synced: true, is_ignored: false, ...config }
    if (path.startsWith('/orders?')) {
      const body = JSON.parse(init.body), state = provider.get(body.external_id)
      assert.ok(state, 'Only test fixtures may reach the mock provider')
      state.creates++
      state.remote = makeRemote(state, 'draft')
      return structuredClone(state.remote)
    }
    const match = /^\/orders\/(\d+)(\/confirm)?$/.exec(path)
    assert.ok(match, 'Unexpected provider route ' + path)
    const state = [...provider.values()].find((s) => s.remote?.id === Number(match[1]))
    assert.ok(state, 'Only test fixtures may reach the mock provider')
    if (init.method === 'DELETE') { state.deletes++; state.remote.status = 'canceled' }
    else if (match[2]) { state.confirms++; state.remote.status = 'pending' }
    else assert.fail('Unexpected provider operation')
    return structuredClone(state.remote)
  }
  const queueNotice = async (orderId, kind, version = '') => db.merchNotification.upsert({
    where: { dedupeKey: orderId + ':' + kind + ':' + version },
    create: { orderId, kind, dedupeKey: orderId + ':' + kind + ':' + version }, update: {},
  })
  const api = load('lib/merch/fulfillment.ts', {
    '@/lib/prisma': { prisma }, '@/lib/stripe': { getStripe: () => stripe },
    './printful': { ...pfHelpers, printful, findPrintfulOrder: async (key) => structuredClone(provider.get(key)?.remote || null) },
    './rules': rules, './email': { queueNotice, sendNotices: async () => {} },
  }, { NODE_ENV: 'production', MERCH_LIVE_FULFILLMENT: 'true', PRINTFUL_AUTO_CONFIRM: 'true', PRINTFUL_STORE_ID: '7' })
  try {
    await t.test('concurrent actual fulfillment claims create and confirm one provider order', async () => {
      const state = await fixture()
      await Promise.all(Array.from({ length: 12 }, () => api.runFulfillment(state.order.id)))
      assert.equal(state.creates, 1)
      assert.equal(state.confirms, 1)
      assert.equal((await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })).status, 'DONE')
      assert.equal(await db.merchNotification.count({ where: { orderId: state.order.id, kind: 'confirmed' } }), 1)
    })
    await t.test('job completion and confirmation notification roll back together and retry safely', async () => {
      const state = await fixture()
      failConfirmation = true
      await api.runFulfillment(state.order.id)
      failConfirmation = false
      assert.equal(state.confirms, 1)
      const job = await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })
      assert.equal(job.status, 'READY')
      assert.equal(await db.merchNotification.count({ where: { orderId: state.order.id, kind: 'confirmed' } }), 0)
      await db.fulfillmentJob.update({ where: { orderId: state.order.id }, data: { nextAttemptAt: new Date(0) } })
      await api.runFulfillment(state.order.id)
      assert.equal(state.creates, 1)
      assert.equal(state.confirms, 1)
      assert.equal((await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })).status, 'DONE')
      assert.equal(await db.merchNotification.count({ where: { orderId: state.order.id, kind: 'confirmed' } }), 1)
    })
    await t.test('active cancellation intent persists and the worker waits for pending partial refunds', async () => {
      const state = await fixture({ remote: true, pendingRefund: true, activeLease: true })
      await api.cancelAndRefund(state.order.id)
      const durable = await db.merchOrder.findUniqueOrThrow({ where: { id: state.order.id } })
      const leased = await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })
      assert.ok(durable.cancelRequestedAt)
      assert.ok(durable.cancelRefundRequestedAt)
      assert.equal(leased.status, 'RUNNING')
      assert.equal(leased.lockToken, 'active-integration-worker')
      assert.equal(state.deletes, 0)
      assert.equal(state.refunds, 0)
      await db.fulfillmentJob.update({ where: { orderId: state.order.id }, data: { lockedAt: new Date(Date.now() - 6 * 60000) } })
      await api.runMerchJobs()
      assert.equal(state.deletes, 1)
      assert.equal(state.refunds, 0)
      assert.equal((await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })).status, 'CANCEL_READY')
      assert.equal((await db.merchOrder.findUniqueOrThrow({ where: { id: state.order.id } })).paymentStatus, 'PARTIALLY_REFUNDED')
      state.history[1].status = 'succeeded'
      await db.fulfillmentJob.update({ where: { orderId: state.order.id }, data: { nextAttemptAt: new Date(0) } })
      await api.runMerchJobs()
      const refunded = await db.merchOrder.findUniqueOrThrow({ where: { id: state.order.id } })
      assert.equal(refunded.paymentStatus, 'REFUNDED')
      assert.equal(refunded.refundAmount, 5800)
      assert.equal(state.refunds, 0, 'Existing pending refunds must never cause an excess refund')
      assert.equal(state.confirms, 0)
      assert.equal((await db.fulfillmentJob.findUniqueOrThrow({ where: { orderId: state.order.id } })).status, 'CANCELLED')
      assert.equal(await db.merchNotification.count({ where: { orderId: state.order.id, kind: 'refunded' } }), 1)
    })
  } finally {
    failConfirmation = false
    await db.merchOrder.deleteMany({ where: { id: { in: fixtureIds } } })
    await db.$disconnect()
  }
})
