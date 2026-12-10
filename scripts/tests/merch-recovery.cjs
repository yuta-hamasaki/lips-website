const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, mocks = {}, env = {}, globals = {}) {
  const exports = {}
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require(name) {
        if (name === 'server-only') return {}
        if (name in mocks) return mocks[name]
        if (name.startsWith('node:')) return require(name)
        throw Error('Unexpected import ' + name)
      },
      process: { env },
      Date,
      URL,
      Buffer,
      Headers,
      Map,
      Set,
      console: { info() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      ...globals,
    },
    { filename: file },
  )
  return exports
}

const rules = load('lib/merch/rules.ts')
const http = {
  json: (data, status = 200) => ({ data, status }),
  failure: (error) => ({
    data: { error: error instanceof rules.ShopError ? error.message : 'Unavailable' },
    status: error instanceof rules.ShopError ? error.status : 503,
  }),
}
const id = '00000000-0000-4000-8000-000000000001'

class Known extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

function paymentHarness(overrides = {}) {
  const order = {
    id,
    stripeSessionId: 'cs_recovery',
    stripePaymentIntentId: null,
    subtotal: 5000,
    shipping: 800,
    discount: 0,
    total: 5800,
    paymentStatus: 'PENDING',
    status: 'PENDING_PAYMENT',
    cancelRequestedAt: null,
    paidAt: null,
    ...overrides,
  }
  const session = {
    id: 'cs_recovery',
    client_reference_id: id,
    metadata: { orderType: 'apparel', merchOrderId: id },
    mode: 'payment',
    payment_status: 'paid',
    currency: 'cad',
    amount_subtotal: 5000,
    amount_total: 5800,
    total_details: { amount_shipping: 800, amount_discount: 0, amount_tax: 0 },
    automatic_tax: { enabled: false },
    payment_intent: 'pi_recovery',
  }
  const payment = {
    id: 'pi_recovery',
    status: 'succeeded',
    amount_received: 5800,
    currency: 'cad',
    metadata: { orderType: 'apparel', merchOrderId: id },
    latest_charge: { balance_transaction: { currency: 'cad', fee: 100 } },
  }
  const events = new Set(), jobs = new Map(), notices = new Map()
  let failJob = false
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => order,
      update: async ({ data }) => Object.assign(order, data),
    },
    webhookEvent: {
      create: async ({ data }) => {
        const key = data.provider + ':' + data.eventId
        if (events.has(key)) throw new Known('P2002')
        events.add(key)
      },
      findUnique: async ({ where }) =>
        events.has(where.provider_eventId.provider + ':' + where.provider_eventId.eventId)
          ? {}
          : null,
    },
    fulfillmentJob: {
      upsert: async ({ where, create, update }) => {
        if (failJob) throw Error('Simulated durable job write failure')
        if (jobs.has(where.orderId)) Object.assign(jobs.get(where.orderId), update)
        else jobs.set(where.orderId, { status: 'READY', ...create })
      },
    },
    merchNotification: {
      upsert: async ({ where, create, update }) => {
        if (notices.has(where.dedupeKey)) Object.assign(notices.get(where.dedupeKey), update)
        else notices.set(where.dedupeKey, { status: 'PENDING', ...create })
      },
    },
  }
  let tail = Promise.resolve()
  db.$transaction = (work) => {
    const result = tail.then(async () => {
      const previousOrder = { ...order }
      const previousEvents = [...events]
      const previousJobs = [...jobs].map(([key, value]) => [key, { ...value }])
      const previousNotices = [...notices].map(([key, value]) => [key, { ...value }])
      try { return await work(db) }
      catch (error) {
        for (const key of Object.keys(order)) delete order[key]
        Object.assign(order, previousOrder)
        events.clear()
        for (const value of previousEvents) events.add(value)
        jobs.clear()
        for (const [key, value] of previousJobs) jobs.set(key, value)
        notices.clear()
        for (const [key, value] of previousNotices) notices.set(key, value)
        throw error
      }
    })
    tail = result.catch(() => {})
    return result
  }
  const api = load('lib/merch/stripe-events.ts', {
    '@/lib/prisma': { prisma: db },
    '@/lib/stripe': {
      getStripe: () => ({
        checkout: { sessions: { retrieve: async () => session } },
        paymentIntents: { retrieve: async () => payment },
      }),
    },
    '@prisma/client': {
      Prisma: {
        PrismaClientKnownRequestError: Known,
        TransactionIsolationLevel: { Serializable: 'Serializable' },
      },
    },
    './rules': rules,
    './email': { queueNotice: async () => {} },
    './returns': { reconcileReturnRefunds: async () => {} },
  })
  return { api, order, session, payment, events, jobs, notices, failJob(value) { failJob = value } }
}

const paidEvent = {
  id: 'evt_paid_recovery',
  type: 'checkout.session.completed',
  data: { object: { id: 'cs_recovery', metadata: { orderType: 'apparel' } } },
}

test('success recovery and delayed payment webhooks preserve one durable job and receipt in either order', async () => {
  for (const recoveryFirst of [true, false]) {
    const h = paymentHarness()
    if (recoveryFirst) assert.equal(await h.api.verifyCheckoutPayment('cs_recovery'), true)
    await h.api.processApparelEvent(paidEvent)
    if (!recoveryFirst) assert.equal(await h.api.verifyCheckoutPayment('cs_recovery'), true)
    const firstPaidAt = h.order.paidAt
    const job = h.jobs.get(id)
    job.status = 'DONE'
    const receipt = [...h.notices.values()][0]
    receipt.status = 'SENT'
    receipt.payload = { subject: 'Original receipt' }
    await Promise.all([
      h.api.verifyCheckoutPayment('cs_recovery'),
      h.api.verifyCheckoutPayment('cs_recovery'),
      h.api.processApparelEvent(paidEvent),
      h.api.processApparelEvent({ ...paidEvent, id: 'evt_async_recovery', type: 'checkout.session.async_payment_succeeded' }),
    ])
    assert.equal(h.order.paymentStatus, 'PAID')
    assert.equal(h.order.stripePaymentIntentId, 'pi_recovery')
    assert.equal(h.order.paidAt, firstPaidAt)
    assert.equal(h.jobs.size, 1)
    assert.deepEqual(h.jobs.get(id), job)
    assert.equal(h.jobs.get(id).status, 'DONE', 'Reloading success must not re-arm completed manufacturing')
    assert.equal(h.notices.size, 1)
    const savedReceipt = [...h.notices.values()][0]
    assert.deepEqual(savedReceipt, receipt)
    assert.equal(savedReceipt.status, 'SENT')
    assert.equal(savedReceipt.payload.subject, 'Original receipt')
  }
})

test('recovery never dispatches an unpaid session or a cancelled/refunded order', async () => {
  const unpaid = paymentHarness()
  unpaid.session.payment_status = 'unpaid'
  assert.equal(await unpaid.api.verifyCheckoutPayment('cs_recovery'), false)
  assert.equal(unpaid.order.paymentStatus, 'PENDING')
  assert.equal(unpaid.jobs.size, 0)
  assert.equal(unpaid.notices.size, 0)
  for (const paymentStatus of ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED']) {
    const h = paymentHarness({ paymentStatus, cancelRequestedAt: new Date(), status: 'CANCELLED' })
    await h.api.verifyCheckoutPayment('cs_recovery')
    assert.equal(h.order.paymentStatus, paymentStatus)
    assert.equal(h.jobs.size, 0)
  }
})

test('success recovery uses authoritative session and PaymentIntent amounts and identity', async () => {
  for (const change of [
    { id: 'cs_foreign' },
    { client_reference_id: 'foreign-order' },
    { mode: 'subscription' },
    { metadata: { orderType: 'tickets', merchOrderId: id } },
    { metadata: { orderType: 'apparel' } },
    { currency: 'usd' },
    { amount_subtotal: 1 },
    { amount_total: 1 },
    { total_details: { amount_shipping: 1, amount_discount: 0, amount_tax: 0 } },
    { payment_intent: null },
  ]) {
    const h = paymentHarness()
    Object.assign(h.session, change)
    await assert.rejects(h.api.verifyCheckoutPayment('cs_recovery'))
    assert.equal(h.jobs.size, 0)
    assert.equal(h.notices.size, 0)
    assert.equal(h.order.paymentStatus, 'PENDING')
  }
  for (const change of [
    { status: 'processing' },
    { currency: 'usd' },
    { amount_received: 1 },
    { metadata: { orderType: 'apparel', merchOrderId: 'foreign-order' } },
  ]) {
    const h = paymentHarness()
    Object.assign(h.payment, change)
    await assert.rejects(h.api.verifyCheckoutPayment('cs_recovery'))
    assert.equal(h.jobs.size, 0)
    assert.equal(h.notices.size, 0)
  }
})

test('failed durable dispatch rolls back payment/event writes and recovery can retry', async () => {
  const h = paymentHarness()
  h.failJob(true)
  await assert.rejects(h.api.verifyCheckoutPayment('cs_recovery'), /durable job write/)
  assert.equal(h.order.paymentStatus, 'PENDING')
  assert.equal(h.order.paidAt, null)
  assert.equal(h.events.size, 0)
  assert.equal(h.jobs.size, 0)
  assert.equal(h.notices.size, 0)
  h.failJob(false)
  assert.equal(await h.api.verifyCheckoutPayment('cs_recovery'), true)
  assert.equal(h.order.paymentStatus, 'PAID')
  assert.equal(h.jobs.size, 1)
  assert.equal(h.notices.size, 1)
})

test('after-response worker failure is contained and leaves durable work for the scheduled worker', async () => {
  const callbacks = [], errors = [], queued = new Set([id])
  let calls = 0
  const runMerchJobs = async () => {
    calls++
    if (calls === 1) throw Error('Simulated worker interruption')
    queued.delete(id)
    return { processed: 1 }
  }
  const { scheduleMerchJobs } = load('lib/merch/dispatch.ts', {
    'next/server': { after: (callback) => callbacks.push(callback) },
    './fulfillment': { runMerchJobs },
  }, {}, { console: { error: (...args) => errors.push(args) } })
  scheduleMerchJobs()
  assert.equal(calls, 0, 'Provider work must run after the response')
  assert.equal(callbacks.length, 1)
  await assert.doesNotReject(callbacks[0]())
  assert.equal(errors.length, 1)
  assert.equal(queued.size, 1)
  const access = load('lib/merch/access.ts', { '@/lib/prisma': { prisma: {} }, './rules': rules })
  const route = load('app/api/merch/jobs/route.ts', {
    '@/lib/merch/fulfillment': { runMerchJobs },
    '@/lib/merch/access': access,
    '@/lib/merch/http': http,
  }, { MERCH_JOB_SECRET: 'worker-secret-'.repeat(4) })
  const response = await route.GET({ headers: new Headers({ authorization: 'Bearer ' + 'worker-secret-'.repeat(4) }) })
  assert.equal(response.status, 200)
  assert.equal(queued.size, 0)
})

test('GET and POST workers accept only configured long bearer secrets and report failures for retries', async () => {
  const access = load('lib/merch/access.ts', { '@/lib/prisma': { prisma: {} }, './rules': rules })
  for (const name of ['MERCH_JOB_SECRET', 'CRON_SECRET']) {
    for (const method of ['GET', 'POST']) {
      let calls = 0
      const secret = name.toLowerCase() + '-'.repeat(40)
      const route = load('app/api/merch/jobs/route.ts', {
        '@/lib/merch/fulfillment': { runMerchJobs: async () => { calls++; return { processed: 2 } } },
        '@/lib/merch/access': access,
        '@/lib/merch/http': http,
      }, { [name]: secret })
      for (const authorization of ['', secret, 'Bearer wrong', 'bearer ' + secret]) {
        const response = await route[method]({ headers: new Headers({ authorization }) })
        assert.equal(response.status, 401)
      }
      assert.equal(calls, 0)
      const response = await route[method]({ headers: new Headers({ authorization: 'Bearer ' + secret }) })
      assert.equal(response.status, 200)
      assert.equal(response.data.processed, 2)
      assert.equal(calls, 1)
    }
  }
  const short = load('app/api/merch/jobs/route.ts', {
    '@/lib/merch/fulfillment': { runMerchJobs: async () => assert.fail('Short secret must not authorize a worker') },
    '@/lib/merch/access': access,
    '@/lib/merch/http': http,
  }, { MERCH_JOB_SECRET: 'short', CRON_SECRET: 'also-short' })
  assert.equal((await short.GET({ headers: new Headers({ authorization: 'Bearer short' }) })).status, 401)
  const failed = load('app/api/merch/jobs/route.ts', {
    '@/lib/merch/fulfillment': { runMerchJobs: async () => { throw Error('Database interruption') } },
    '@/lib/merch/access': access,
    '@/lib/merch/http': http,
  }, { CRON_SECRET: 'x'.repeat(32) })
  assert.equal((await failed.GET({ headers: new Headers({ authorization: 'Bearer ' + 'x'.repeat(32) }) })).status, 503)
})

function completionHarness({ storedSession = 'cs_recovery', paid = true } = {}) {
  const access = load('lib/merch/access.ts', {
    '@/lib/prisma': { prisma: {} },
    './rules': rules,
  }, { MERCH_TRACKING_SECRET: 'tracking-secret-'.repeat(4) })
  const token = access.trackingToken(id)
  let verified = 0, scheduled = 0, queried = 0
  const route = load('app/api/shop/complete/route.ts', {
    '@/lib/prisma': { prisma: { merchOrder: { findUnique: async ({ where }) => {
      queried++
      return where.trackingToken === access.tokenHash(token)
        ? { id, stripeSessionId: storedSession }
        : null
    } } } },
    '@/lib/merch/access': { ...access, rateLimit: async () => {} },
    '@/lib/merch/stripe-events': { verifyCheckoutPayment: async (sessionId) => {
      verified++
      assert.equal(sessionId, storedSession)
      return paid
    } },
    '@/lib/merch/dispatch': { scheduleMerchJobs: () => scheduled++ },
    '@/lib/merch/http': { ...http, shopBody: async (request) => request.body },
    '@/lib/merch/rules': rules,
  })
  return { token, route, counts: () => ({ verified, scheduled, queried }) }
}

test('completion rejects forged private links and mismatched sessions before Stripe access', async () => {
  const h = completionHarness()
  for (const token of ['', 'LIPS-guessed', id + '.' + '0'.repeat(64), h.token.replace(id, '00000000-0000-4000-8000-000000000002')]) {
    assert.equal((await h.route.POST({ body: { token, sessionId: 'cs_recovery' } })).status, 404)
  }
  assert.equal(h.counts().queried, 0)
  for (const sessionId of [undefined, null, 42, 'cs_foreign']) {
    assert.equal((await h.route.POST({ body: { token: h.token, sessionId } })).status, 404)
  }
  assert.equal(h.counts().verified, 0)
  assert.equal(h.counts().scheduled, 0)
  const missing = completionHarness({ storedSession: null })
  assert.equal((await missing.route.POST({ body: { token: missing.token, sessionId: 'cs_recovery' } })).status, 404)
  assert.equal(missing.counts().verified, 0)
})

test('completion schedules payment recovery only after authoritative payment verification succeeds', async () => {
  for (const paid of [false, true]) {
    const h = completionHarness({ paid })
    const response = await h.route.POST({ body: { token: h.token, sessionId: 'cs_recovery' } })
    assert.equal(response.status, 200)
    assert.equal(response.data.paid, paid)
    assert.equal(h.counts().verified, 1)
    assert.equal(h.counts().scheduled, Number(paid))
  }
})

function refundHarness({ amount = 5800, pending = false, returnCase = null, jobStatus = 'READY' } = {}) {
  const order = {
    id, stripePaymentIntentId: 'pi_recovery', total: 5800, refundAmount: 0,
    paymentStatus: 'PAID', status: 'FULFILLMENT_PENDING', fulfillmentStatus: 'DRAFT',
    printfulOrderId: 77, cancelRequestedAt: null, cancelRefundRequestedAt: null,
    cancelRefundAttemptedAt: null, cancelRefundAmount: null, cancelStripeRefundId: null,
  }
  const job = {
    orderId: id, status: jobStatus, attempts: 1, lockToken: 'original-lease',
    lockedAt: new Date(), nextAttemptAt: new Date(0),
  }
  const notices = new Map(), calls = { deletes: 0, refunds: 0, resumed: [] }
  const history = [{ id: 're_external', amount, currency: 'cad', status: pending ? 'pending' : 'succeeded' }]
  const remote = {
    id: 77, store: 7, external_id: 'lips' + require('node:crypto').createHash('sha256').update(id).digest('hex').slice(0, 28),
    status: 'pending', items: [], costs: null, shipments: [],
  }
  function match(row, where = {}) {
    if (!row) return false
    return Object.entries(where).every(([key, value]) => {
      if (key === 'OR') return value.some((part) => match(row, part))
      const actual = row[key]
      if (value === null || typeof value !== 'object' || value instanceof Date) return actual === value
      return Object.entries(value).every(([operator, expected]) => {
        if (operator === 'notIn') return !expected.includes(actual)
        if (operator === 'in') return expected.includes(actual)
        if (operator === 'not') return actual !== expected
        if (operator === 'lt') return actual !== null && actual < expected
        if (operator === 'lte') return actual !== null && actual <= expected
        if (operator === 'gte') return actual !== null && actual >= expected
        if (operator === 'is') return match(actual, expected)
        throw Error('Unexpected predicate ' + operator)
      })
    })
  }
  function update(row, data) {
    for (const [key, value] of Object.entries(data))
      row[key] = value && typeof value === 'object' && 'increment' in value ? row[key] + value.increment : value
    return structuredClone(row)
  }
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => structuredClone(order),
      update: async ({ data }) => update(order, data),
      updateMany: async ({ where, data }) => {
        if (!match(order, where)) return { count: 0 }
        update(order, data)
        return { count: 1 }
      },
      findMany: async ({ where }) => match({ ...order, job }, where) ? [structuredClone(order)] : [],
    },
    fulfillmentJob: {
      findUnique: async () => structuredClone(job),
      findMany: async ({ where }) => match(job, where) ? [structuredClone(job)] : [],
      updateMany: async ({ where, data }) => {
        if (!match(job, where)) return { count: 0 }
        update(job, data)
        return { count: 1 }
      },
      upsert: async ({ update: data }) => update(job, data),
    },
    merchReturn: {
      findUnique: async () => structuredClone(returnCase),
      findMany: async ({ where }) => match(returnCase, where) ? [structuredClone(returnCase)] : [],
    },
    merchNotification: { upsert: async ({ where, create }) => {
      if (!notices.has(where.dedupeKey)) notices.set(where.dedupeKey, structuredClone(create))
    } },
    shipment: { upsert: async () => {} },
  }
  db.$transaction = async (work) => work(db)
  const stripe = {
    charges: { retrieve: async () => ({ id: 'ch_recovery', payment_intent: 'pi_recovery', currency: 'cad', amount: 5800 }) },
    paymentIntents: { retrieve: async () => ({ status: 'succeeded', currency: 'cad', amount_received: 5800, metadata: { orderType: 'apparel', merchOrderId: id } }) },
    refunds: {
      list: async () => ({ has_more: false, data: structuredClone(history) }),
      create: async () => { calls.refunds++; assert.fail('Authoritative full refund must not cause another refund') },
    },
  }
  const queueNotice = async (orderId, kind, version = '') => db.merchNotification.upsert({
    where: { dedupeKey: orderId + ':' + kind + ':' + version },
    create: { orderId, kind, dedupeKey: orderId + ':' + kind + ':' + version }, update: {},
  })
  const returnApi = {
    reconcileReturnRefunds: async () => {},
    resumeMerchReturnRefund: async (orderId) => { calls.resumed.push(orderId) },
  }
  const paymentApi = load('lib/merch/stripe-events.ts', {
    '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe },
    '@prisma/client': { Prisma: {} }, './rules': rules, './email': { queueNotice }, './returns': returnApi,
  })
  const fulfillmentApi = load('lib/merch/fulfillment.ts', {
    '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe },
    './rules': rules,
    './printful': {
      findPrintfulOrder: async () => structuredClone(remote),
      printful: async (path, init) => {
        assert.equal(path, '/orders/77')
        assert.equal(init.method, 'DELETE')
        calls.deletes++
        remote.status = 'canceled'
        return structuredClone(remote)
      },
    },
    './email': { queueNotice, sendNotices: async () => {} }, './returns': returnApi,
  }, { PRINTFUL_STORE_ID: '7' })
  const event = { id: 'evt_external_refund', type: 'refund.updated', data: { object: { charge: 'ch_recovery' } } }
  return { order, job, notices, calls, event, paymentApi, fulfillmentApi }
}

test('a full refund initiated outside the app durably cancels Printful without issuing another refund', async () => {
  const h = refundHarness()
  await h.paymentApi.processApparelEvent(h.event)
  await h.paymentApi.processApparelEvent(h.event)
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.order.refundAmount, 5800)
  assert.ok(h.order.cancelRefundRequestedAt)
  assert.equal(h.job.status, 'CANCEL_READY')
  assert.equal([...h.notices.values()].filter((n) => n.kind === 'refunded').length, 1)
  await h.fulfillmentApi.runMerchJobs()
  assert.equal(h.calls.deletes, 1)
  assert.equal(h.calls.refunds, 0)
  assert.equal(h.job.status, 'CANCELLED')
  await h.paymentApi.processApparelEvent(h.event)
  await h.fulfillmentApi.runMerchJobs()
  assert.equal(h.calls.deletes, 1)
  assert.equal(h.calls.refunds, 0)
})

test('an external partial refund pauses manufacturing without requesting full cancellation or another refund', async () => {
  const h = refundHarness({ amount: 2000 })
  await h.paymentApi.processApparelEvent(h.event)
  assert.equal(h.order.paymentStatus, 'PARTIALLY_REFUNDED')
  assert.equal(h.order.refundAmount, 2000)
  assert.ok(h.order.cancelRequestedAt)
  assert.equal(h.order.cancelRefundRequestedAt, null)
  assert.equal(h.job.status, 'HELD')
  assert.equal(h.calls.deletes, 0)
  assert.equal(h.calls.refunds, 0)
})

test('a reviewed shipped return refund does not trigger Printful cancellation intent', async () => {
  const h = refundHarness({ returnCase: { orderId: id, status: 'REFUNDED', stripeRefundId: 're_external' }, jobStatus: 'DONE' })
  h.order.fulfillmentStatus = 'SHIPPED'
  await h.paymentApi.processApparelEvent(h.event)
  assert.equal(h.order.paymentStatus, 'REFUNDED')
  assert.equal(h.order.cancelRefundRequestedAt, null)
  assert.equal(h.job.status, 'DONE')
  assert.equal([...h.notices.values()].some((n) => n.dedupeKey.endsWith(':refund-requires-cancellation')), false)
  assert.equal(h.calls.deletes, 0)
  assert.equal(h.calls.refunds, 0)
})

test('refund webhook deliveries preserve active cancellation lease ownership', async () => {
  for (const pending of [true, false]) {
    const h = refundHarness({ pending, jobStatus: 'CANCELLING' })
    const lockedAt = h.job.lockedAt
    await h.paymentApi.processApparelEvent(h.event)
    assert.equal(h.job.status, 'CANCELLING')
    assert.equal(h.job.lockToken, 'original-lease')
    assert.equal(h.job.lockedAt, lockedAt)
    assert.equal(h.job.attempts, 1)
    assert.equal(h.calls.deletes, 0)
    assert.equal(h.calls.refunds, 0)
  }
})

test('the scheduled worker resumes both pending and confirmed return refund intent', async () => {
  for (const status of ['REFUND_PENDING', 'REFUND_CONFIRMED']) {
    const h = refundHarness({ returnCase: { orderId: id, status, stripeRefundId: null }, jobStatus: 'DONE' })
    h.order.fulfillmentStatus = 'SHIPPED'
    await h.fulfillmentApi.runMerchJobs()
    assert.deepEqual(h.calls.resumed, [id])
    assert.equal(h.calls.deletes, 0)
    assert.equal(h.calls.refunds, 0)
  }
})
