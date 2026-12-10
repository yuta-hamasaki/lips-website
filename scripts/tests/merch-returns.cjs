const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')

function load(file, mocks, env = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(code, {
    exports,
    require(name) {
      if (name === 'server-only') return {}
      if (name in mocks) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      throw Error('Unexpected import ' + name)
    },
    process: { env }, Date, URL, Buffer, console,
  }, { filename: file })
  return exports
}
const rules = load('lib/merch/rules.ts', {})
function harness(overrides = {}) {
  const order = {
    id: 'order-1', orderNumber: 'LIPS-RETURN', paidAt: new Date(),
    fulfillmentStatus: 'SHIPPED', paymentStatus: 'PAID', total: 5800, refundAmount: 0,
    stripePaymentIntentId: 'pi_1', printfulOrderId: 10, cancelRefundRequestedAt: null,
    ...overrides,
  }
  let row = null
  const notices = new Set(), requests = [], providerResults = new Map()
  const history = { data: [], has_more: false }
  let failCreate = false, failRefresh = false
  const withOrder = (include) => row && (include ? { ...row, order } : { ...row })
  const db = {
    merchOrder: { findUniqueOrThrow: async () => order },
    merchReturn: {
      upsert: async ({ create, include }) => {
        row ||= {
          id: 'return-1', status: 'OPEN', source: 'ADMIN', reason: '', reviewNotes: '',
          returnRequired: true, refundAmount: 0, approvedAt: null, receivedAt: null,
          refundAttemptId: null, refundRequestedAt: null, stripeRefundId: null,
          completedAt: null, lastError: null, ...create,
        }
        return withOrder(include)
      },
      findUnique: async () => withOrder(false),
      findUniqueOrThrow: async ({ include }) => {
        if (!row) throw Error('Return case missing')
        return withOrder(include)
      },
      update: async ({ data }) => Object.assign(row, data),
      updateMany: async ({ where, data }) => {
        if (('status' in where && row.status !== where.status) ||
            ('refundAttemptId' in where && row.refundAttemptId !== where.refundAttemptId))
          return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      },
    },
  }
  const stripe = {
    paymentIntents: { retrieve: async () => ({
      id: 'pi_1', status: 'succeeded', currency: 'cad', amount_received: order.total,
      metadata: { orderType: 'apparel', merchOrderId: order.id },
    }) },
    refunds: {
      list: async () => history,
      create: async (data, options) => {
        requests.push({ data: JSON.parse(JSON.stringify(data)), key: options.idempotencyKey })
        if (failCreate) throw Error('Ambiguous timeout')
        if (!providerResults.has(options.idempotencyKey)) {
          const result = { id: 're_1', status: 'pending', currency: 'cad', ...data }
          providerResults.set(options.idempotencyKey, result)
          history.data.push(result)
        }
        return providerResults.get(options.idempotencyKey)
      },
    },
  }
  const verifyIdentity = (local, remote) => {
    if (local.printfulOrderId !== remote.id || remote.store !== 12 || remote.external_id !== 'owned-order')
      throw new rules.ShopError('Remote order identity mismatch.', 409)
  }
  const api = load('lib/merch/returns.ts', {
    '@/lib/prisma': { prisma: db }, '@/lib/stripe': { getStripe: () => stripe },
    './rules': rules, './email': { queueNotice: async (id, kind, version) => notices.add(id + ':' + kind + ':' + version) },
    './fulfillment': { verifyIdentity },
    './stripe-events': { refreshApparelRefunds: async () => { if (failRefresh) throw Error('Ledger temporarily unavailable') } },
  })
  return {
    api, order, stripe, notices, requests, history, db,
    get row() { return row },
    set failCreate(value) { failCreate = value },
    set failRefresh(value) { failRefresh = value },
    async ready(amount = 2000, returnRequired = false) {
      await api.openMerchReturn(order.id, 'Buyer reported a damaged print.')
      await api.reviewMerchReturn(order.id, 'approve', 'Policy, photos and amount checked; return waived due to damage.', amount, returnRequired)
    },
  }
}

test('returns require a paid shipped order, reason and an explicit approved amount', async () => {
  const unshipped = harness({ fulfillmentStatus: 'IN_PRODUCTION' })
  await assert.rejects(unshipped.api.openMerchReturn('order-1', 'Issue'), /発送済み/)
  const h = harness()
  await assert.rejects(h.api.openMerchReturn('order-1', ''), /理由/)
  await h.api.openMerchReturn('order-1', 'Damaged print')
  await assert.rejects(h.api.reviewMerchReturn('order-1', 'approve', '', 2000), /理由/)
  await assert.rejects(h.api.reviewMerchReturn('order-1', 'approve', 'Review', 5801), /返金額/)
  await assert.rejects(h.api.refundMerchReturn('order-1'), /承認/)
  assert.equal(h.requests.length, 0)
})

test('returned-package hints must match the authenticated order and known shipment, and never refund', async () => {
  const h = harness()
  const remote = { id: 10, store: 12, external_id: 'owned-order', shipments: [{ id: 81 }] }
  await assert.rejects(h.api.recordPackageReturn('order-1', { ...remote, id: 11 }, 81, 'Returned'), /identity/)
  await assert.rejects(h.api.recordPackageReturn('order-1', remote, 82, 'Returned'), /shipment/)
  assert.equal(h.row, null)
  await h.api.recordPackageReturn('order-1', remote, 81, 'Wrong address')
  await h.api.recordPackageReturn('order-1', remote, 81, 'Repeated callback')
  assert.equal(h.row.status, 'OPEN')
  assert.equal(h.row.printfulShipmentId, 81)
  assert.equal(h.notices.size, 1)
  assert.equal(h.requests.length, 0)
  assert.equal(h.order.paymentStatus, 'PAID')
  remote.shipments.push({ id: 82 })
  await h.api.recordPackageReturn('order-1', remote, 82, 'Second parcel returned')
  await h.api.recordPackageReturn('order-1', remote, 82, 'Repeated callback')
  assert.equal(h.row.reviewNotes.split('[Printful returned shipment 82]').length, 2)
  assert.equal(h.notices.size, 2)
})

test('required returns cannot refund before receipt and rejected returns remain closed', async () => {
  const h = harness()
  await h.ready(2000, true)
  await assert.rejects(h.api.refundMerchReturn('order-1'), /返送/)
  await h.api.reviewMerchReturn('order-1', 'received', 'One tee received; print damage confirmed.')
  await h.api.refundMerchReturn('order-1')
  assert.equal(h.row.status, 'REFUND_PENDING')
  assert.equal(h.requests.length, 1)
  const rejected = harness()
  await rejected.api.openMerchReturn('order-1', 'Return request')
  await rejected.api.reviewMerchReturn('order-1', 'reject', 'Request reviewed against approved terms.')
  await assert.rejects(rejected.api.refundMerchReturn('order-1'), /承認/)
  assert.equal(rejected.requests.length, 0)
})

test('approved waived return refunds only its amount and repeat clicks reuse the durable result', async () => {
  const h = harness()
  await h.ready()
  await h.api.refundMerchReturn('order-1')
  await h.api.refundMerchReturn('order-1')
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].data.amount, 2000)
  assert.equal(h.requests[0].data.metadata.merchReturnId, h.row.id)
  assert.ok(h.row.refundAttemptId)
  assert.equal(h.row.status, 'REFUND_PENDING')
  assert.equal(h.order.paymentStatus, 'PAID', 'payment state remains owned by the Stripe webhook')
  h.history.data[0].status = 'succeeded'
  await h.api.refreshMerchReturnRefund('order-1')
  await h.api.refundMerchReturn('order-1')
  assert.equal(h.row.status, 'REFUNDED')
  assert.ok(h.row.completedAt)
  assert.equal(h.requests.length, 1)
  await h.api.reconcileReturnRefunds('order-1', [{ ...h.history.data[0], status: 'pending' }])
  assert.equal(h.row.status, 'REFUNDED', 'A delayed pending response cannot regress a succeeded refund')
})

test('pending external refunds and cumulative successful refunds prevent over-refunding', async () => {
  const pending = harness()
  await pending.ready()
  pending.history.data.push({ id: 're_external', status: 'pending', amount: 1000, currency: 'cad' })
  await assert.rejects(pending.api.refundMerchReturn('order-1'), /別の返金/)
  assert.equal(pending.requests.length, 0)
  const over = harness()
  await over.ready(4000)
  over.history.data.push({ id: 're_external', status: 'succeeded', amount: 2000, currency: 'cad' })
  await assert.rejects(over.api.refundMerchReturn('order-1'), /残り/)
  assert.equal(over.requests.length, 0)
  over.history.has_more = true
  await assert.rejects(over.api.refundMerchReturn('order-1'), /manual reconciliation/)
})

test('ambiguous refund retries keep payload and idempotency identity, then stop before key expiry', async () => {
  const h = harness()
  await h.ready()
  h.failCreate = true
  await assert.rejects(h.api.refundMerchReturn('order-1'), /返金結果/)
  assert.equal(h.row.status, 'REFUND_PENDING')
  const attempt = h.row.refundAttemptId
  await assert.rejects(h.api.refundMerchReturn('order-1'), /返金結果/)
  assert.equal(h.row.refundAttemptId, attempt)
  assert.deepEqual(h.requests[0], h.requests[1])
  h.row.refundRequestedAt = new Date(Date.now() - 24 * 3600000)
  await assert.rejects(h.api.refundMerchReturn('order-1'), /時間/)
  assert.equal(h.row.status, 'REVIEW')
  assert.equal(h.requests.length, 2)
})

test('failed and mismatched refund results require review; no automatic second refund', async () => {
  const h = harness()
  await h.ready()
  await h.api.refundMerchReturn('order-1')
  h.history.data[0].status = 'failed'
  await h.api.refreshMerchReturnRefund('order-1')
  assert.equal(h.row.status, 'REVIEW')
  await assert.rejects(h.api.refundMerchReturn('order-1'), /承認/)
  assert.equal(h.requests.length, 1)
  h.history.data[0].status = 'succeeded'
  h.history.data[0].amount++
  await h.api.refreshMerchReturnRefund('order-1')
  assert.equal(h.row.status, 'REVIEW')
  assert.match(h.row.lastError, /identity or amount/)
})

test('parallel return refund clicks claim one attempt and cancellation intent blocks return refunds', async () => {
  const h = harness()
  await h.ready()
  await Promise.allSettled([h.api.refundMerchReturn('order-1'), h.api.refundMerchReturn('order-1')])
  assert.equal(h.requests.length, 1)
  const canceled = harness({ cancelRefundRequestedAt: new Date() })
  await canceled.ready()
  await assert.rejects(canceled.api.refundMerchReturn('order-1'), /重複返金/)
  assert.equal(canceled.requests.length, 0)
})

test('return worker resumes a persisted unsubmitted intent and recovers a confirmed refund before completing its ledger', async () => {
  const h = harness()
  await h.ready()
  h.failCreate = true
  await assert.rejects(h.api.refundMerchReturn('order-1'), /返金結果/)
  const attempt = h.row.refundAttemptId
  h.failCreate = false
  await h.api.resumeMerchReturnRefund('order-1')
  assert.equal(h.row.refundAttemptId, attempt)
  assert.equal(h.requests[0].key, h.requests[1].key)
  h.history.data[0].status = 'succeeded'
  h.failRefresh = true
  await assert.rejects(h.api.resumeMerchReturnRefund('order-1'), /Ledger/)
  assert.equal(h.row.status, 'REFUND_CONFIRMED', 'A confirmed refund remains pollable until its order ledger is reconciled')
  h.failRefresh = false
  await h.api.resumeMerchReturnRefund('order-1')
  assert.equal(h.row.status, 'REFUNDED')
  assert.equal(h.requests.length, 2)
})

function callbackHarness() {
  const h = harness()
  const events = new Map()
  let schedules = 0, reconciles = 0, reads = 0
  const remote = { id: 10, store: 12, external_id: 'owned-order', shipments: [{ id: 81 }] }
  const api = load('app/api/printful/webhook/route.ts', {
    '@/lib/prisma': { prisma: {
      merchOrder: { findUnique: async () => h.order },
      webhookEvent: { upsert: async ({ create }) => events.set(create.eventId, create) },
    } },
    '@/lib/merch/access': {
      equalSecret: (a, b) => a === b, rateLimit: async () => {},
      tokenHash: (value) => crypto.createHash('sha256').update(value).digest('hex'),
    },
    '@/lib/merch/printful': { printful: async () => { reads++; return remote } },
    '@/lib/merch/fulfillment': { reconcileOrder: async () => { reconciles++ } },
    '@/lib/merch/returns': h.api,
    '@/lib/merch/dispatch': { scheduleMerchJobs: () => { schedules++ } },
    '@/lib/merch/http': {
      json: (body, status = 200) => ({ body, status }),
      failure: (error) => ({ status: error.status || 503, error: error.message }),
    },
    '@/lib/merch/rules': rules,
  }, { PRINTFUL_STORE_ID: '12', PRINTFUL_WEBHOOK_SECRET: 's'.repeat(32) })
  const request = (body, secret = 's'.repeat(32)) => ({
    nextUrl: new URL('https://example.invalid/api/printful/webhook?secret=' + secret),
    headers: new Headers(), text: async () => typeof body === 'string' ? body : JSON.stringify(body),
  })
  return { h, api, remote, request, events, counts: () => ({ schedules, reconciles, reads }) }
}

test('Printful callback rejects bad authentication, malformed bodies and unknown returned shipments', async () => {
  const c = callbackHarness()
  const event = { type: 'package_returned', store: 12, data: { order: { id: 10 }, shipment: { id: 81 }, reason: 'Unclaimed' } }
  assert.equal((await c.api.POST(c.request(event, 'wrong'))).status, 401)
  for (const body of ['{', 'null', { ...event, store: 13 }, { ...event, data: { order: { id: '10' } } }])
    assert.equal((await c.api.POST(c.request(body))).status, 400)
  assert.equal(c.counts().reads, 0)
  assert.equal((await c.api.POST(c.request({ ...event, data: { ...event.data, shipment: { id: 82 } } }))).status, 409)
  assert.equal(c.h.row, null)
  assert.equal(c.counts().schedules, 0)
  c.remote.external_id = 'other-order'
  assert.equal((await c.api.POST(c.request(event))).status, 409)
  assert.equal(c.h.row, null)
})

test('repeated Printful return callbacks dedupe across retry counters and only open a review case', async () => {
  const c = callbackHarness()
  const event = { type: 'package_returned', store: 12, data: { order: { id: 10 }, shipment: { id: 81 }, reason: 'Unclaimed' } }
  assert.equal((await c.api.POST(c.request({ ...event, retries: 0 }))).status, 200)
  assert.equal((await c.api.POST(c.request({ ...event, retries: 1 }))).status, 200)
  assert.equal(c.events.size, 1)
  assert.equal(c.h.row.status, 'OPEN')
  assert.equal(c.h.notices.size, 1)
  assert.equal(c.h.requests.length, 0)
  assert.equal(c.counts().schedules, 2)
})

test('return admin route enforces authentication, same origin and typed refund confirmation', async () => {
  let authenticated = false, origin = 'https://shop.example.invalid'
  const operations = []
  const api = load('app/api/admin/merch-returns/route.ts', {
    'next/server': { NextResponse: {
      json: (body, { status }) => ({ body, status }),
      redirect: (url, status) => ({ url: url.href, status }),
    } },
    '@/lib/prisma': { prisma: { merchOrder: { findUniqueOrThrow: async () => ({ id: 'order-1', orderNumber: 'LIPS-RETURN' }) } } },
    '@/lib/admin-auth': { isAdminRequest: async () => authenticated },
    '@/lib/admin-request-origin': { adminRequestOrigin: () => origin },
    '@/lib/merch/rules': rules,
    '@/lib/merch/returns': {
      openMerchReturn: async (...args) => operations.push(['open', ...args]),
      reviewMerchReturn: async (...args) => operations.push(['review', ...args]),
      refundMerchReturn: async (...args) => operations.push(['refund', ...args]),
      refreshMerchReturnRefund: async (...args) => operations.push(['refresh', ...args]),
    },
    '@/lib/merch/dispatch': { scheduleMerchJobs() {} },
  })
  const request = (data) => ({
    headers: new Headers(), formData: async () => new Map(Object.entries({ id: 'order-1', ...data })),
  })
  assert.equal((await api.POST(request({ action: 'refund' }))).status, 401)
  authenticated = true
  origin = null
  assert.equal((await api.POST(request({ action: 'refund' }))).status, 403)
  origin = 'https://shop.example.invalid'
  const rejected = await api.POST(request({ action: 'refund', confirm: 'REFUND LIPS-RETURN' }))
  assert.match(rejected.url, /error=/)
  assert.equal(operations.length, 0)
  const accepted = await api.POST(request({ action: 'refund', confirm: 'RETURN REFUND LIPS-RETURN' }))
  assert.match(accepted.url, /saved=1/)
  assert.deepEqual(operations, [['refund', 'order-1']])
  await api.POST(request({ action: 'approve', notes: 'Policy checked, return required.', amount: '20.25', returnRequired: 'on' }))
  assert.deepEqual(operations[1], ['review', 'order-1', 'approve', 'Policy checked, return required.', 2025, true])
})
