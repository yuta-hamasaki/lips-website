const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')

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
const id = '00000000-0000-4000-8000-000000000001'
const config = { files: [{ id: 9, type: 'default', status: 'ok', hash: null }], options: [] }
const costs = { currency: 'CAD', subtotal: '20.00', shipping: '8.00', tax: '0', vat: '0', total: '28.00' }
const recipient = { name: 'Test', address1: '123 Test St', address2: '', city: 'Vancouver', state_code: 'BC', country_code: 'CA', zip: 'V6B 1A1' }

// Model the predicates the production functions send to Prisma, including
// lease ownership and due times. Reads return snapshots, as real DB reads do.
function matches(row, where = {}) {
  if (!row) return false
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((part) => matches(row, part))
    if (key === 'AND') return value.every((part) => matches(row, part))
    const actual = row[key]
    if (value === null || typeof value !== 'object' || value instanceof Date) return actual === value
    return Object.entries(value).every(([operator, expected]) => {
      if (operator === 'lt') return actual !== null && actual < expected
      if (operator === 'lte') return actual !== null && actual <= expected
      if (operator === 'gt') return actual !== null && actual > expected
      if (operator === 'gte') return actual !== null && actual >= expected
      if (operator === 'in') return expected.includes(actual)
      if (operator === 'notIn') return !expected.includes(actual)
      if (operator === 'not') return actual !== expected
      if (operator === 'is') return expected === null ? actual === null : matches(actual, expected)
      throw Error('Unhandled Prisma predicate ' + operator)
    })
  })
}
function apply(row, data) {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'increment' in value) row[key] += value.increment
    else row[key] = value
  }
  return structuredClone(row)
}

function harness(options = {}) {
  const item = {
    id: 'item-1', variantId: 'variant-1', quantity: 1, unitPrice: 5000,
    printfulSyncVariantId: 5701868184n, printfulVariantId: 22,
    printfulConfigHash: pfHelpers.configurationHash(config),
  }
  const order = {
    id, stripePaymentIntentId: 'pi_recovery', paymentStatus: 'PAID',
    total: 5800, tax: 0, stripeFee: 100, refundAmount: 0,
    fulfillmentStatus: 'PENDING', status: 'PAID',
    approvedProductionTotal: 2800, productionCost: 2000,
    productionShipping: 800, productionTax: 0, productionTotal: 2800,
    shippingMethod: 'STANDARD', recipient, items: [item],
    cancelRequestedAt: null, cancelRefundRequestedAt: null,
    cancelRefundAttemptedAt: null, cancelRefundAmount: null,
    cancelStripeRefundId: null, printfulOrderId: options.remote === false ? null : 77,
    updatedAt: new Date(), ...options.order,
  }
  let job = options.job === null ? null : {
    orderId: id, status: 'READY', attempts: 0, lockToken: null,
    lockedAt: null, nextAttemptAt: new Date(0), ...options.job,
  }
  let remote = options.remote === false ? null : makeRemote(options.status || 'draft')
  function makeRemote(status) {
    return {
      id: 77, store: 7,
      external_id: 'lips' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 28),
      status, shipping: 'STANDARD', recipient, costs: { ...costs }, shipments: [],
      items: [{ id: 70, external_id: item.id, sync_variant_id: 5701868184, variant_id: 22, quantity: 1, ...config }],
    }
  }
  const notices = new Map(), history = structuredClone(options.refunds || [])
  const attempts = [], idempotentRefunds = new Map()
  const counts = { finds: 0, deletes: 0, creates: 0, confirms: 0, refundCreates: 0, sent: 0 }
  let failConfirmed = false, failJobUpsert = false
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => structuredClone(order),
      findUnique: async () => structuredClone(order),
      update: async ({ data }) => apply(order, data),
      findMany: async ({ where, take }) => matches({ ...order, job }, where)
        ? [structuredClone(order)].slice(0, take)
        : [],
    },
    merchReturn: { findUnique: async () => null, findMany: async () => [] },
    fulfillmentJob: {
      findUnique: async () => structuredClone(job),
      findMany: async ({ where, take }) => matches(job, where)
        ? [structuredClone(job)].slice(0, take)
        : [],
      upsert: async ({ create, update }) => {
        if (failJobUpsert) throw Error('Interrupted before durable job creation')
        if (!job) job = { status: 'READY', attempts: 0, lockToken: null, lockedAt: null, nextAttemptAt: new Date(0), ...create }
        else apply(job, update)
        return structuredClone(job)
      },
      updateMany: async ({ where, data }) => {
        if (!matches(job, where)) return { count: 0 }
        apply(job, data)
        return { count: 1 }
      },
    },
    shipment: { upsert: async () => {} },
    merchNotification: {
      upsert: async ({ where, create, update }) => {
        if (create.kind === 'confirmed' && failConfirmed) throw Error('Confirmation queue unavailable')
        if (!notices.has(where.dedupeKey)) notices.set(where.dedupeKey, structuredClone(create))
        else apply(notices.get(where.dedupeKey), update)
      },
    },
  }
  db.$transaction = async (work) => {
    const previousOrder = structuredClone(order), previousJob = structuredClone(job)
    const previousNotices = structuredClone([...notices])
    try { return await work(db) }
    catch (error) {
      for (const key of Object.keys(order)) delete order[key]
      Object.assign(order, previousOrder)
      job = previousJob
      notices.clear()
      for (const [key, value] of previousNotices) notices.set(key, value)
      throw error
    }
  }
  const stripe = {
    paymentIntents: { retrieve: async () => ({
      livemode: true, status: 'succeeded', currency: 'cad', amount_received: 5800,
      metadata: { orderType: 'apparel', merchOrderId: id }, latest_charge: null,
    }) },
    refunds: {
      list: async () => ({ data: structuredClone(history), has_more: false }),
      create: async (body, request) => {
        attempts.push({ body: structuredClone(body), request: structuredClone(request) })
        if (!idempotentRefunds.has(request.idempotencyKey)) {
          counts.refundCreates++
          const refund = { id: 're_cancel', amount: body.amount, currency: 'cad', status: options.refundStatus || 'succeeded', metadata: structuredClone(body.metadata) }
          idempotentRefunds.set(request.idempotencyKey, refund)
          if (!options.hiddenRefund) history.push(refund)
        }
        if (options.refundTimeout && attempts.length === 1) throw Error('Ambiguous Stripe refund timeout')
        return structuredClone(idempotentRefunds.get(request.idempotencyKey))
      },
    },
  }
  const printful = async (path, init = {}) => {
    if (path.startsWith('/store/variants/')) return { id: 5701868184, variant_id: 22, synced: true, is_ignored: false, ...config }
    if (init.method === 'DELETE') {
      counts.deletes++
      assert.equal(path, '/orders/77')
      remote.status = 'canceled'
      if (options.deleteTimeout && counts.deletes === 1) throw Error('Ambiguous Printful cancellation timeout')
      return structuredClone(remote)
    }
    if (path.startsWith('/orders?')) {
      counts.creates++
      remote = makeRemote('draft')
      return structuredClone(remote)
    }
    if (path.endsWith('/confirm')) {
      counts.confirms++
      remote.status = options.confirmDraftOnce && counts.confirms === 1 ? 'draft' : 'pending'
      return structuredClone(remote)
    }
    throw Error('Unexpected Printful request ' + path)
  }
  const queueNotice = async (orderId, kind, version = '') => db.merchNotification.upsert({
    where: { dedupeKey: orderId + ':' + kind + ':' + version },
    create: { orderId, kind, dedupeKey: orderId + ':' + kind + ':' + version }, update: {},
  })
  const api = load('lib/merch/fulfillment.ts', {
    '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe },
    './printful': { ...pfHelpers, printful, findPrintfulOrder: async () => { counts.finds++; return structuredClone(remote) } },
    './rules': rules, './email': { queueNotice, sendNotices: async () => { counts.sent++ } },
  }, { NODE_ENV: 'production', MERCH_LIVE_FULFILLMENT: 'true', PRINTFUL_AUTO_CONFIRM: 'true', PRINTFUL_STORE_ID: '7' })
  return {
    api, order, notices, history, attempts, counts,
    get job() { return job }, get remote() { return remote },
    failConfirmed(value) { failConfirmed = value },
    failJobUpsert(value) { failJobUpsert = value },
    due() { if (job) job.nextAttemptAt = new Date(0) },
  }
}

test('cancellation intent survives an active manufacturing lease and resumes without premature refund', async () => {
  const h = harness({ job: { status: 'RUNNING', lockToken: 'manufacturing-worker', lockedAt: new Date(), attempts: 1 } })
  await h.api.cancelAndRefund(id)
  assert.ok(h.order.cancelRequestedAt)
  assert.ok(h.order.cancelRefundRequestedAt)
  assert.equal(h.job.status, 'RUNNING')
  assert.equal(h.counts.finds, 0)
  assert.equal(h.attempts.length, 0)
  h.job.lockedAt = new Date(Date.now() - 6 * 60000)
  await h.api.runMerchJobs()
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.job.status, 'CANCELLED')
  assert.equal(h.counts.confirms, 0)
  assert.equal(h.counts.deletes, 1)
  assert.equal(h.counts.refundCreates, 1)
})

test('draft and pending orders are cancelled before refunding only the remaining paid balance', async () => {
  for (const status of ['draft', 'pending']) {
    const h = harness({ status, order: { paymentStatus: 'PARTIALLY_REFUNDED', refundAmount: 2000 }, refunds: [{ id: 're_prior', amount: 2000, currency: 'cad', status: 'succeeded' }] })
    await h.api.cancelAndRefund(id)
    assert.equal(h.counts.deletes, 1)
    assert.equal(h.remote.status, 'canceled')
    assert.equal(h.attempts[0].body.amount, 3800)
    assert.equal(h.order.refundAmount, 5800)
    assert.equal(h.order.paymentStatus, 'REFUNDED')
    assert.equal(h.job.status, 'CANCELLED')
    await h.api.cancelAndRefund(id)
    assert.equal(h.counts.deletes, 1)
    assert.equal(h.counts.refundCreates, 1)
    assert.equal([...h.notices.values()].filter((n) => n.kind === 'refunded').length, 1)
  }
})

test('pending partial refunds remain durable poll work and never create an excess refund', async () => {
  const h = harness({ refunds: [
    { id: 're_prior', amount: 2000, currency: 'cad', status: 'succeeded' },
    { id: 're_pending', amount: 3800, currency: 'cad', status: 'pending' },
  ] })
  await h.api.cancelAndRefund(id)
  assert.equal(h.counts.refundCreates, 0)
  assert.equal(h.order.paymentStatus, 'PAID')
  assert.equal(h.job.status, 'CANCEL_READY')
  assert.equal([...h.notices.values()].some((n) => n.kind === 'refunded'), false)
  h.history[1].status = 'succeeded'
  h.due()
  await h.api.runCancellation(id)
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.order.refundAmount, 5800)
  assert.equal(h.counts.refundCreates, 0)
})

test('ambiguous Printful deletion recovers the cancelled remote order before issuing a refund', async () => {
  const h = harness({ deleteTimeout: true })
  await h.api.cancelAndRefund(id)
  assert.equal(h.remote.status, 'canceled')
  assert.equal(h.job.status, 'CANCEL_READY')
  assert.equal(h.counts.refundCreates, 0)
  h.due()
  await h.api.runCancellation(id)
  assert.equal(h.counts.deletes, 1)
  assert.equal(h.counts.refundCreates, 1)
  assert.equal(h.order.paymentStatus, 'REFUNDED')
})

test('ambiguous Stripe refund retries retain the original amount, metadata and idempotency key', async () => {
  const h = harness({ refundTimeout: true, hiddenRefund: true })
  await h.api.cancelAndRefund(id)
  assert.ok(h.order.cancelRefundAttemptedAt)
  assert.equal(h.order.cancelRefundAmount, 5800)
  assert.equal(h.job.status, 'CANCEL_READY')
  assert.equal(h.order.paymentStatus, 'PAID')
  h.due()
  await h.api.runCancellation(id)
  assert.equal(h.attempts.length, 2)
  assert.deepEqual(h.attempts[1], h.attempts[0])
  assert.equal(h.counts.refundCreates, 1)
  assert.equal(h.order.paymentStatus, 'REFUNDED')
})

test('an unknown refund outcome beyond the idempotency window requires manual review', async () => {
  const h = harness({ status: 'canceled', order: { cancelRefundAttemptedAt: new Date(Date.now() - 24 * 3600000), cancelRefundAmount: 5800 } })
  await assert.rejects(h.api.cancelAndRefund(id), /safe retry window/)
  assert.equal(h.job.status, 'CANCEL_REVIEW')
  assert.equal(h.counts.refundCreates, 0)
  assert.equal(h.order.paymentStatus, 'PAID')
  assert.ok([...h.notices.values()].some((n) => n.kind === 'error'))
})

test('missing expected Printful orders and production/review states never refund automatically', async () => {
  const missing = harness({ remote: false, order: { printfulOrderId: 77 } })
  await assert.rejects(missing.api.cancelAndRefund(id), /Expected Printful order/)
  assert.equal(missing.counts.refundCreates, 0)
  for (const status of ['inprocess', 'inreview', 'fulfilled', 'partial', 'onhold', 'failed', 'archived']) {
    const h = harness({ status })
    await assert.rejects(h.api.cancelAndRefund(id), /Contact Printful/)
    assert.equal(h.counts.deletes, 0)
    assert.equal(h.counts.refundCreates, 0)
    assert.equal(h.job.status, 'CANCEL_REVIEW')
    assert.ok(h.order.cancelRequestedAt)
    assert.equal(h.order.cancelRefundRequestedAt, null)
  }
})

test('cancelled and review orders reconcile without costs while retaining the approved cost snapshot', async () => {
  for (const [status, expected] of [['inreview', 'SUBMITTED'], ['canceled', 'CANCELLED']]) {
    const h = harness({ status })
    h.remote.costs = null
    await h.api.reconcileOrder(id)
    assert.equal(h.order.fulfillmentStatus, expected)
    assert.equal(h.order.productionTotal, 2800)
    assert.equal(h.order.productionCost, 2000)
    assert.equal(h.counts.confirms, 0)
  }
  const h = harness()
  h.remote.costs = null
  await h.api.runFulfillment(id)
  assert.equal(h.counts.confirms, 0, 'Missing costs must still block manufacturing')
  assert.equal(h.job.status, 'READY')
})

test('authoritative Printful failure and hold states queue one administrator notice per condition', async () => {
  const h = harness({ status: 'failed' })
  await h.api.reconcileOrder(id)
  await h.api.reconcileOrder(id)
  assert.equal(h.order.fulfillmentStatus, 'FAILED')
  assert.equal([...h.notices.values()].filter((n) => n.kind === 'error').length, 1)
  h.remote.status = 'onhold'
  await h.api.reconcileOrder(id)
  await h.api.reconcileOrder(id)
  assert.equal(h.order.fulfillmentStatus, 'HELD')
  assert.equal([...h.notices.values()].filter((n) => n.kind === 'error').length, 2)
})

test('interrupted final-attempt manufacturing and cancellation leases become visible review work', async () => {
  for (const status of ['RUNNING', 'CANCELLING']) {
    const h = harness({ remote: false, job: { status, attempts: 8, lockToken: 'dead-worker', lockedAt: new Date(Date.now() - 6 * 60000) } })
    await h.api.runMerchJobs()
    assert.equal(h.job.status, status === 'RUNNING' ? 'FAILED' : 'CANCEL_REVIEW')
    assert.equal(h.job.lockToken, null)
    assert.ok([...h.notices.values()].some((n) => n.dedupeKey.endsWith(':exhausted-worker')))
  }
})

test('a failed confirmation notice transaction leaves the job retryable without duplicate manufacturing', async () => {
  const h = harness({ remote: false })
  h.failConfirmed(true)
  await h.api.runFulfillment(id)
  assert.equal(h.remote.status, 'pending')
  assert.equal(h.counts.creates, 1)
  assert.equal(h.counts.confirms, 1)
  assert.equal(h.job.status, 'READY', 'DONE and its confirmation notice must roll back together')
  assert.equal([...h.notices.values()].some((n) => n.kind === 'confirmed'), false)
  h.failConfirmed(false)
  h.due()
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'DONE')
  assert.equal(h.counts.creates, 1)
  assert.equal(h.counts.confirms, 1)
  assert.equal([...h.notices.values()].filter((n) => n.kind === 'confirmed').length, 1)
})

test('a Printful confirmation that remains draft stays retryable until submission succeeds', async () => {
  const h = harness({ remote: false, confirmDraftOnce: true })
  await h.api.runFulfillment(id)
  assert.equal(h.remote.status, 'draft')
  assert.equal(h.job.status, 'READY')
  assert.equal(h.counts.creates, 1)
  assert.equal(h.counts.confirms, 1)
  assert.equal([...h.notices.values()].some((notice) => notice.kind === 'confirmed'), false)
  h.due()
  await h.api.runFulfillment(id)
  assert.equal(h.remote.status, 'pending')
  assert.equal(h.job.status, 'DONE')
  assert.equal(h.counts.creates, 1, 'Retry must reuse the existing Printful draft')
  assert.equal(h.counts.confirms, 2)
  assert.equal([...h.notices.values()].filter((notice) => notice.kind === 'confirmed').length, 1)
})

test('cancellation intent and its job commit together and the worker can recover older orphaned intent', async () => {
  const h = harness({ job: null })
  h.failJobUpsert(true)
  await assert.rejects(h.api.cancelAndRefund(id), /durable job creation/)
  assert.equal(h.order.cancelRefundRequestedAt, null)
  assert.equal(h.order.cancelRequestedAt, null)
  assert.equal(h.job, null)
  h.failJobUpsert(false)
  h.order.cancelRequestedAt = new Date()
  h.order.cancelRefundRequestedAt = new Date()
  await h.api.runMerchJobs()
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.job.status, 'CANCELLED')
})

test('a cancellation request can recover a manufacturing lease killed on its final attempt', async () => {
  const h = harness({
    job: { status: 'RUNNING', attempts: 8, lockToken: 'dead-worker', lockedAt: new Date(Date.now() - 6 * 60000) },
    order: { cancelRequestedAt: new Date(), cancelRefundRequestedAt: new Date() },
  })
  await h.api.runMerchJobs()
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.job.status, 'CANCELLED')
  assert.equal(h.counts.confirms, 0)
})
