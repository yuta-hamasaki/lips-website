const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')
function load(file, mocks = {}, env = {}, globals = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  vm.runInNewContext(
    code,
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
      AbortSignal,
      Map,
      Set,
      console: { info() {}, error() {} },
      setTimeout,
      clearTimeout,
      ...globals,
    },
    { filename: file },
  )
  return exports
}
const rules = load('lib/merch/rules.ts')
const { configurationHash, printfulId } = load('lib/merch/printful.ts', {
  './rules': rules,
})
const printConfig = {
  files: [{ id: 9, type: 'default', hash: 'artwork-hash' }],
  options: [],
}
const recipient = {
  name: 'Test Buyer',
  email: 'test@example.invalid',
  address1: '123 Test St',
  address2: '',
  city: 'Vancouver',
  state_code: 'BC',
  country_code: 'CA',
  zip: 'V6B 1A1',
  phone: '',
}
const costs = {
  currency: 'CAD',
  subtotal: '20.00',
  shipping: '8.00',
  tax: '0',
  vat: '0',
  total: '28.00',
}
const id = '00000000-0000-4000-8000-000000000001'
const item = {
  id: 'item-1',
  variantId: 'v1',
  productName: 'LIPS Tee',
  quantity: 1,
  unitPrice: 5000,
  unitCost: 2000,
  printfulSyncVariantId: 5701868184n,
  printfulVariantId: 22,
  printfulConfigHash: configurationHash(printConfig),
}
function order(overrides = {}) {
  return {
    id,
    orderNumber: 'LIPS-TEST',
    trackingToken: 'hash',
    email: recipient.email,
    recipient,
    currency: 'CAD',
    subtotal: 5000,
    shipping: 800,
    discount: 0,
    tax: 0,
    total: 5800,
    productionCost: 2000,
    productionShipping: 800,
    productionTotal: 2800,
    approvedProductionTotal: 2800,
    shippingMethod: 'STANDARD',
    quoteExpiresAt: new Date(Date.now() + 1800000),
    createdAt: new Date(),
    paymentStatus: 'PENDING',
    fulfillmentStatus: 'PENDING',
    status: 'PENDING_PAYMENT',
    stripeSessionId: null,
    stripePaymentIntentId: null,
    stripeFee: 100,
    paidAt: null,
    cancelRequestedAt: null,
    items: [item],
    ...overrides,
  }
}
const variant = {
  id: 'v1',
  productId: 'p1',
  active: true,
  available: true,
  price: 5000,
  cost: 2000,
  currency: 'CAD',
  size: 'M',
  color: 'Black',
  printfulSyncVariantId: 5701868184n,
  printfulVariantId: 22,
  product: {
    printfulProductId: 33,
    published: true,
    discontinued: false,
    name: 'LIPS Tee',
    collection: { name: 'After Hours', slug: 'after-hours' },
    images: [],
  },
}
async function pf(path) {
  if (path.startsWith('/store/variants/'))
    return {
      id: 5701868184,
      sync_product_id: 33,
      variant_id: 22,
      synced: true,
      is_ignored: false,
      ...printConfig,
    }
  if (path.startsWith('/products/variant/'))
    return { variant: { id: 22, in_stock: true } }
  if (path === '/shipping/rates')
    return [
      {
        id: 'STANDARD',
        name: 'Standard delivery',
        rate: '8.00',
        currency: 'CAD',
      },
    ]
  if (path === '/orders/estimate-costs') return { costs }
  throw Error(path)
}
const costSnapshot = (c) => {
  if (c.currency !== 'CAD') throw new rules.ShopError('CAD required', 503)
  return {
    productionCost: rules.cents(c.subtotal),
    productionShipping: rules.cents(c.shipping),
    productionTax: rules.cents(c.tax) + rules.cents(c.vat),
    productionTotal: rules.cents(c.total),
  }
}
function checkoutModule(db, stripe, printful = pf, taxMode = 'none') {
  return load('lib/merch/checkout.ts', {
    '@/lib/prisma': { prisma: db },
    '@/lib/stripe': { getStripe: () => stripe },
    '@/lib/env': { appUrl: () => 'https://lips.example.invalid' },
    './config': {
      shopConfig: () => ({
        countries: ['CA'],
        currency: 'CAD',
        taxMode,
      }),
    },
    './rules': rules,
    './printful': { printful, printfulId, costSnapshot, configurationHash },
    './access': {
      trackingToken: (id) => id + '.private',
      tokenHash: (v) => crypto.createHash('sha256').update(v).digest('hex'),
    },
  })
}

test('money is exact integer cents; malformed, negative and excessive values fail', () => {
  for (const [s, n] of [
    ['19.99', 1999],
    ['0.10', 10],
    ['9', 900],
    ['12.3', 1230],
  ])
    assert.equal(rules.cents(s), n)
  for (const s of [
    '-1',
    '1.001',
    'NaN',
    'Infinity',
    '1e3',
    '1,000',
    '100000000',
    null,
  ])
    assert.throws(() => rules.cents(s), /Invalid monetary/)
  assert.equal(rules.decimal(1999), '19.99')
})
test('cart validation combines duplicates and rejects invalid quantities and unsupported addresses', () => {
  assert.equal(
    rules.cartInput([
      { variantId: 'v1', quantity: 2 },
      { variantId: 'v1', quantity: 3 },
    ])[0].quantity,
    5,
  )
  for (const items of [
    [],
    [{ variantId: 'v1', quantity: 0 }],
    [{ variantId: 'v1', quantity: 1.5 }],
    [
      { variantId: 'v1', quantity: 8 },
      { variantId: 'v1', quantity: 8 },
    ],
  ])
    assert.throws(() => rules.cartInput(items))
  assert.equal(rules.recipientInput(recipient, ['CA']).country_code, 'CA')
  assert.throws(
    () => rules.recipientInput({ ...recipient, country_code: 'US' }, ['CA']),
    /unavailable/,
  )
  assert.throws(
    () => rules.recipientInput({ ...recipient, zip: 'invalid' }, ['CA']),
    /postal/,
  )
  assert.equal(rules.safeImage('javascript:alert(1)'), undefined)
  assert.equal(
    rules.safeImage('https://user:pass@example.invalid/p.png'),
    undefined,
  )
})
test('manufacturing requires all three independent live gates', () => {
  const env = {
    NODE_ENV: 'production',
    PRINTFUL_AUTO_CONFIRM: 'true',
    MERCH_LIVE_FULFILLMENT: 'true',
  }
  assert.equal(rules.canConfirm(env), true)
  for (const key of Object.keys(env))
    assert.equal(rules.canConfirm({ ...env, [key]: undefined }), false)
})
test('checkout fails closed for demo mode, unconfirmed policies, test environments with a live key', () => {
  const env = {
    MERCH_TAX_MODE: 'none',
    MERCH_TRACKING_SECRET: 'x'.repeat(32),
    MERCH_CHECKOUT_ENABLED: 'true',
    MERCH_POLICIES_CONFIRMED: 'true',
    MERCH_RETURNS_POLICY: 'Approved',
    MERCH_SHIPPING_POLICY: 'Approved',
    STRIPE_SECRET_KEY: 'sk_test_example',
    MERCH_ADMIN_EMAIL: 'admin@example.invalid',
    RESEND_API_KEY: 'test',
    RESEND_FROM_EMAIL: 'test@example.invalid',
  }
  const config = (extra) =>
    load(
      'lib/merch/config.ts',
      { './rules': rules },
      { ...env, ...extra },
    ).shopConfig()
  assert.equal(config({}).currency, 'CAD')
  for (const extra of [
    { MERCH_DEMO_MODE: 'true' },
    { MERCH_POLICIES_CONFIRMED: 'false' },
    { MERCH_TAX_MODE: '' },
    { STRIPE_SECRET_KEY: 'sk_live_example' },
  ])
    assert.throws(() => config(extra))
})
test('Printful client sets server-only store context; an ambiguous mutation is not automatically repeated', async () => {
  let calls = 0
  const client = load(
    'lib/merch/printful.ts',
    { './rules': rules },
    { PRINTFUL_API_TOKEN: 'test-token', PRINTFUL_STORE_ID: '7' },
    {
      fetch: async (url, options) => {
        calls++
        assert.equal(url, 'https://api.printful.com/store/products')
        assert.equal(options.headers['X-PF-Store-Id'], '7')
        assert.equal(options.headers.Authorization, 'Bearer test-token')
        return { ok: true, json: async () => ({ code: 200, result: [] }) }
      },
    },
  )
  await client.printful('/store/products')
  assert.equal(calls, 1)
  const failed = load(
    'lib/merch/printful.ts',
    { './rules': rules },
    { PRINTFUL_API_TOKEN: 'test-token', PRINTFUL_STORE_ID: '7' },
    {
      fetch: async () => {
        calls++
        throw Error('PII must not escape')
      },
    },
  )
  await assert.rejects(failed.printful('/orders', { method: 'POST' }), /504/)
  assert.equal(calls, 2)
})
test('ready Printful artwork with a null checksum retains file and placement identity', () => {
  const file = {
    id: 1137593917,
    type: 'front_dtfabric',
    status: 'ok',
    hash: null,
  }
  const snapshot = configurationHash({ files: [file] })
  assert.equal(
    snapshot,
    configurationHash({
      files: [{ ...file, hash: undefined }, { type: 'preview', hash: null }],
    }),
  )
  for (const change of [
    { id: 1137593918 },
    { type: 'back_dtfabric' },
    { position: { width: 100, height: 100, top: 10, left: 0 } },
    { options: [{ id: 'template_type', value: 'native' }] },
  ])
    assert.notEqual(
      snapshot,
      configurationHash({ files: [{ ...file, ...change }] }),
    )
  assert.notEqual(
    snapshot,
    configurationHash({
      files: [file],
      options: [{ id: 'embroidery_type', value: 'flat' }],
    }),
  )
  // Existing snapshots with a checksum keep exactly the same fingerprint.
  const previous = crypto.createHash('sha256').update(JSON.stringify({
    files: [{
      hash: 'artwork-hash', id: 9, options: [], position: null, type: 'default',
    }],
    options: [],
  })).digest('hex')
  assert.equal(configurationHash(printConfig), previous)
})
test('missing artwork identities and files that are not ready still block checkout', () => {
  const ready = {
    id: 1137593917,
    type: 'front_dtfabric',
    status: 'ok',
    hash: null,
  }
  for (const change of [
    { id: null }, { id: 0 }, { id: '1137593917' }, { type: '' }, { hash: {} },
  ])
    assert.throws(
      () => configurationHash({ files: [{ ...ready, ...change }] }),
      /Print file identity/,
    )
  for (const status of ['waiting', 'failed', 'unknown', undefined])
    assert.throws(
      () => configurationHash({ files: [{ ...ready, status }] }),
      /Print file is not ready/,
    )
  assert.throws(
    () => configurationHash({ files: [{ ...printConfig.files[0], status: 'failed' }] }),
    /Print file is not ready/,
  )
  assert.throws(
    () => configurationHash({ files: [{ type: 'preview', hash: null }] }),
    /No production artwork/,
  )
})
test('quote accepts ready generated artwork without a checksum and saves its fingerprint', async () => {
  const config = {
    files: [{ id: 1137593917, type: 'front_dtfabric', status: 'ok', hash: null }],
  }
  let saved
  const db = {
    productVariant: { findMany: async () => [variant] },
    merchOrder: { create: async ({ data }) => { saved = data } },
  }
  const printful = async (path) => {
    const result = await pf(path)
    return path.startsWith('/store/variants/') ? { ...result, ...config } : result
  }
  const quote = await checkoutModule(db, {}, printful).createQuote({
    items: [{ variantId: 'v1', quantity: 1 }],
    recipient,
  })
  assert.equal(quote.total, 5800)
  assert.equal(
    saved.items.create[0].printfulConfigHash,
    configurationHash(config),
  )
})
test('quote ignores supplied prices and preserves a 64-bit Sync Variant ID through Printful JSON and the order snapshot', async () => {
  let saved
  const db = {
    productVariant: { findMany: async () => [variant] },
    merchOrder: {
      create: async ({ data }) => {
        saved = data
      },
    },
  }
  const { createQuote } = checkoutModule(db, {})
  const quote = await createQuote({
    items: [{ variantId: 'v1', quantity: 1, price: 1 }],
    recipient,
    shipping: 0,
    total: 1,
  })
  assert.equal(quote.subtotal, 5000)
  assert.equal(quote.shipping, 800)
  assert.equal(quote.total, 5800)
  assert.equal(saved.items.create[0].unitPrice, 5000)
  assert.equal(saved.items.create[0].printfulSyncVariantId, 5701868184n)
  assert.equal(saved.recipient.address1, recipient.address1)
  assert.equal(saved.productionTotal, 2800)
  assert.notEqual(saved.trackingToken, id + '.private')
})
test('Printful IDs retain safe 64-bit values and reject values that JSON numbers would round', () => {
  assert.equal(printfulId(5701868184n), 5701868184)
  for (const id of [0n, -1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, NaN])
    assert.throws(() => printfulId(id), /Invalid Printful identifier/)
})
test('product import persists large Sync Variant IDs and reports provider failures without exposing raw errors', async () => {
  const stored = []
  let dbFailure = false
  const tx = {
    product: {
      findUnique: async () => null,
      create: async () => ({ id: 'p1', name: 'Imported tee', discontinued: false }),
    },
    productVariant: {
      upsert: async ({ where, create }) => {
        assert.equal(where.printfulSyncVariantId, 5701868184n)
        assert.equal(create.printfulSyncVariantId, 5701868184n)
        if (dbFailure) throw Error('private database connection details')
        stored.push(create)
      },
      updateMany: async () => {},
    },
  }
  const db = {
    collection: {
      upsert: async () => {},
      findUniqueOrThrow: async () => ({ id: 'collection' }),
    },
    productVariant: { updateMany: async () => {} },
    $transaction: async (fn) => fn(tx),
  }
  let providerFailure = false
  const sync = load('lib/merch/sync.ts', {
    '@/lib/prisma': { prisma: db },
    './rules': rules,
    './mock': { collections: [] },
    './printful': {
      printfulId,
      printful: async (path) => {
        if (path.startsWith('/store/products?')) return [{ id: 505593035 }]
        if (providerFailure) throw new rules.ShopError('Printful request failed (429).', 503)
        if (path === '/store/products/505593035')
          return {
            sync_product: { id: 505593035, name: 'Imported tee', is_ignored: false },
            sync_variants: [{ id: 5701868184, variant_id: 12761, synced: true, is_ignored: false, currency: 'CAD', retail_price: '50.00', files: [] }],
          }
        if (path === '/products/variant/12761')
          return { variant: { id: 12761, size: 'M', color: 'Black', in_stock: true, price: '20.00' }, product: { id: 71, currency: 'CAD' } }
        throw Error('Unexpected Printful request')
      },
    },
  })
  assert.equal(await sync.importPrintfulProducts(), 1)
  assert.equal(stored.length, 1)
  assert.equal(stored[0].active, false)
  assert.equal(stored[0].price, 5000)
  providerFailure = true
  await assert.rejects(sync.importPrintfulProducts(), /505593035.*First failure: Printful request failed \(429\)/)
  providerFailure = false
  dbFailure = true
  await assert.rejects(sync.importPrintfulProducts(), (error) =>
    /pending migrations/.test(error.message) && !/private database/.test(error.message),
  )
})
function catalogSyncHarness() {
  const product = {
    id: 'p1', printfulProductId: 505593035,
    slug: 'lips-custom-tee', name: 'LIPS custom tee',
    description: 'LIPS description', material: 'LIPS material', care: 'LIPS care',
    category: 'LIPS category', collectionId: 'collection', position: 7,
    published: true, featured: true, discontinued: false,
  }
  const images = [
    { productId: product.id, url: 'https://example.invalid/lips.jpg', alt: 'LIPS photo', color: 'Black', position: 0 },
  ]
  const variants = new Map([true, false].map((active, index) => {
    const syncId = 5701868184n + BigInt(index)
    return [syncId, {
      id: 'v' + index, productId: product.id, printfulSyncVariantId: syncId,
      printfulVariantId: 1, size: 'Old size', color: 'Old color', colorCode: '#000000',
      price: 7200 + index, cost: 1000, currency: 'CAD', active, available: true,
      imageUrl: 'https://example.invalid/lips-variant.jpg',
    }]
  }))
  const remoteVariant = (id) => ({
    id: Number(id), variant_id: 12761, synced: true, is_ignored: false,
    currency: 'CAD', retail_price: '50.00',
    files: [{ type: 'preview', preview_url: 'https://example.invalid/printful.jpg' }],
  })
  const remote = {
    listed: true, inStock: true, ignored: false, discontinued: false,
    variants: [...variants.keys()].map(remoteVariant),
  }
  const tx = {
    product: {
      findUnique: async () => product,
      update: async ({ data }) => Object.assign(product, data),
    },
    productVariant: {
      upsert: async ({ where, create, update }) => {
        const existing = variants.get(where.printfulSyncVariantId)
        if (existing) return Object.assign(existing, update)
        const added = { id: 'v' + variants.size, ...create }
        variants.set(where.printfulSyncVariantId, added)
        return added
      },
      updateMany: async ({ where, data }) => {
        for (const variant of variants.values()) {
          if (where.productId && where.productId !== variant.productId) continue
          if (where.printfulSyncVariantId?.notIn.includes(variant.printfulSyncVariantId)) continue
          if (where.product?.printfulProductId.notIn.includes(product.printfulProductId)) continue
          Object.assign(variant, data)
        }
      },
    },
    productImage: {
      createMany: async ({ data }) => images.push(...data),
      deleteMany: async () => { images.length = 0 },
    },
  }
  const db = {
    ...tx,
    collection: {
      upsert: async () => {},
      findUniqueOrThrow: async () => ({ id: 'collection' }),
    },
    $transaction: async (fn) => fn(tx),
  }
  const sync = load('lib/merch/sync.ts', {
    '@/lib/prisma': { prisma: db }, './rules': rules, './mock': { collections: [] },
    './printful': {
      printfulId,
      printful: async (path) => {
        if (path.startsWith('/store/products?'))
          return remote.listed ? [{ id: product.printfulProductId }] : []
        if (path === '/store/products/' + product.printfulProductId)
          return {
            sync_product: { id: product.printfulProductId, name: 'Printful name', thumbnail_url: 'https://example.invalid/thumbnail.jpg', is_ignored: remote.ignored },
            sync_variants: structuredClone(remote.variants),
          }
        if (path === '/products/variant/12761')
          return {
            variant: { id: 12761, size: 'M', color: 'Black', color_code: '#141414', in_stock: remote.inStock, price: '24.00' },
            product: { id: 71, description: 'Printful description', currency: 'CAD', is_discontinued: remote.discontinued },
          }
        throw Error('Unexpected Printful request ' + path)
      },
    },
  })
  return { product, images, variants, remote, remoteVariant, sync }
}

test('repeated single and bulk sync preserve LIPS settings while refreshing provider data and adding inactive variants', async () => {
  const h = catalogSyncHarness()
  const savedProduct = structuredClone(h.product)
  const savedImages = structuredClone(h.images)
  const savedVariants = [...h.variants.values()].map((v) => ({
    price: v.price, active: v.active, currency: v.currency, imageUrl: v.imageUrl,
  }))
  h.remote.variants.push(h.remoteVariant(5701868186n))
  assert.equal(await h.sync.syncPrintfulProduct(h.product.printfulProductId), h.product.id)
  assert.equal(await h.sync.importPrintfulProducts(), 1)
  for (const [key, value] of Object.entries(savedProduct)) assert.equal(h.product[key], value, key)
  assert.deepEqual(h.images, savedImages)
  assert.ok(h.product.syncedAt instanceof Date)
  assert.equal(h.variants.size, 3)
  for (const [index, v] of [...h.variants.values()].entries()) {
    assert.equal(v.printfulVariantId, 12761)
    assert.equal(v.size, 'M')
    assert.equal(v.color, 'Black')
    assert.equal(v.colorCode, '#141414')
    assert.equal(v.cost, 2400)
    assert.equal(v.available, true)
    assert.ok(v.syncedAt instanceof Date)
    if (index < 2) {
      for (const [key, value] of Object.entries(savedVariants[index])) assert.equal(v[key], value, key)
    } else {
      assert.equal(v.active, false)
      assert.equal(v.price, 5000)
      assert.equal(v.imageUrl, 'https://example.invalid/printful.jpg')
    }
  }
})

test('missing and returning Printful variants retain manual sale selections and prices', async () => {
  const h = catalogSyncHarness()
  const saved = structuredClone([...h.variants.values()])
  h.remote.variants = []
  await h.sync.syncPrintfulProduct(h.product.printfulProductId)
  for (const v of saved) {
    const current = h.variants.get(v.printfulSyncVariantId)
    assert.equal(current.available, false)
    assert.equal(current.active, v.active)
    assert.equal(current.price, v.price)
  }
  h.remote.variants = saved.map((v) => h.remoteVariant(v.printfulSyncVariantId))
  await h.sync.syncPrintfulProduct(h.product.printfulProductId)
  for (const v of saved) {
    const current = h.variants.get(v.printfulSyncVariantId)
    assert.equal(current.available, true)
    assert.equal(current.active, v.active)
    assert.equal(current.price, v.price)
  }
})

test('bulk import preserves sale selections for absent products and recovers them when returned', async () => {
  const h = catalogSyncHarness()
  const savedProduct = structuredClone(h.product)
  const savedImages = structuredClone(h.images)
  h.remote.listed = false
  assert.equal(await h.sync.importPrintfulProducts(), 0)
  for (const [index, v] of [...h.variants.values()].entries()) {
    assert.equal(v.available, false)
    assert.equal(v.active, index === 0)
    assert.equal(v.price, 7200 + index)
  }
  h.remote.listed = true
  assert.equal(await h.sync.importPrintfulProducts(), 1)
  for (const [index, v] of [...h.variants.values()].entries()) {
    assert.equal(v.available, true)
    assert.equal(v.active, index === 0)
    assert.equal(v.price, 7200 + index)
  }
  for (const [key, value] of Object.entries(savedProduct)) assert.equal(h.product[key], value, key)
  assert.deepEqual(h.images, savedImages)
})

test('provider unavailability and a LIPS sales stop retain manual selections while preventing availability', async () => {
  const h = catalogSyncHarness()
  for (const [target, key] of [
    [h.remote, 'inStock'], [h.remote, 'ignored'],
    [h.remote, 'discontinued'], [h.product, 'discontinued'],
  ]) {
    const original = target[key]
    target[key] = !original
    await h.sync.syncPrintfulProduct(h.product.printfulProductId)
    for (const [index, v] of [...h.variants.values()].entries()) {
      assert.equal(v.available, false, key)
      assert.equal(v.active, index === 0, key)
    }
    target[key] = original
  }
})

test('unavailable or unmapped variations cannot obtain a quote', async () => {
  for (const unavailable of [{ active: false }, { active: true, available: false }]) {
    const db = {
      productVariant: { findMany: async () => [{ ...variant, ...unavailable }] },
    }
    await assert.rejects(
      checkoutModule(db, {}).createQuote({
        items: [{ variantId: 'v1', quantity: 1 }],
        recipient,
      }),
      /unavailable/,
    )
  }
  const mismatched = async (path) =>
    path.startsWith('/store/variants/')
      ? { id: 11, variant_id: 999, synced: true }
      : pf(path)
  const db = { productVariant: { findMany: async () => [variant] } }
  await assert.rejects(
    checkoutModule(db, {}, mismatched).createQuote({
      items: [{ variantId: 'v1', quantity: 1 }],
      recipient,
    }),
    /unavailable/,
  )
})
test('concurrent checkout uses one provider idempotency key; DB persistence failure recovers the same session', async () => {
  const o = order(),
    keys = new Map()
  let providerCreates = 0,
    failSave = true
  const db = {
    productVariant: { findMany: async () => [variant] },
    merchOrder: {
      findUnique: async () => o,
      update: async ({ data }) => {
        if (failSave) {
          failSave = false
          throw Error('DB unavailable')
        }
        Object.assign(o, data)
      },
    },
  }
  const stripe = {
    customers: { create: async () => ({ id: 'cus_1' }) },
    checkout: {
      sessions: {
        create: async (params, options) => {
          if (!keys.has(options.idempotencyKey)) {
            providerCreates++
            keys.set(options.idempotencyKey, {
              id: 'cs_1',
              url: 'https://checkout.stripe.com/example',
              total_details: { amount_discount: 0 },
            })
          }
          assert.equal(params.line_items[0].price_data.unit_amount, 5000)
          assert.equal(params.metadata.orderType, 'apparel')
          return keys.get(options.idempotencyKey)
        },
        retrieve: async () => ({
          status: 'open',
          url: 'https://checkout.stripe.com/example',
        }),
      },
    },
  }
  const { createCheckout } = checkoutModule(db, stripe)
  await assert.rejects(createCheckout(id), /DB unavailable/)
  const results = await Promise.all([createCheckout(id), createCheckout(id)])
  assert.equal(results[0].url, results[1].url)
  assert.equal(providerCreates, 1)
  assert.equal(o.stripeSessionId, 'cs_1')
})
test('checkout supports automatic tax using the saved customer delivery address and retains shipping in none mode', async () => {
  for (const taxMode of ['automatic', 'none']) {
    const o = order()
    const originalRecipient = structuredClone(o.recipient)
    const delivery = {
      name: recipient.name,
      address: {
        line1: recipient.address1,
        line2: recipient.address2 || undefined,
        city: recipient.city,
        state: recipient.state_code,
        postal_code: recipient.zip,
        country: recipient.country_code,
      },
      phone: recipient.phone || undefined,
    }
    const db = {
      merchOrder: {
        findUnique: async () => o,
        update: async ({ data }) => Object.assign(o, data),
      },
      productVariant: { findMany: async () => [variant] },
    }
    let sessionParams
    const stripe = {
      customers: { create: async (params) => {
        assert.deepEqual(structuredClone(params.shipping), delivery)
        assert.deepEqual(structuredClone(params.address), delivery.address)
        return { id: 'cus_1' }
      } },
      checkout: { sessions: { create: async (params) => {
        // Stripe rejects this combination before creating a Checkout Session.
        if (params.automatic_tax.enabled && params.payment_intent_data.shipping)
          throw Error('You cannot enable automatic tax calculation with `payment_intent_data[shipping]` set.')
        sessionParams = params
        return { id: 'cs_1', url: 'https://checkout.stripe.com/example' }
      } } },
    }
    const result = await checkoutModule(db, stripe, pf, taxMode).createCheckout(id)
    assert.equal(result.url, 'https://checkout.stripe.com/example')
    assert.equal(o.stripeSessionId, 'cs_1')
    assert.equal(sessionParams.automatic_tax.enabled, taxMode === 'automatic')
    assert.equal(sessionParams.customer, 'cus_1')
    assert.deepEqual(structuredClone(sessionParams.payment_intent_data.metadata), {
      orderType: 'apparel', merchOrderId: id,
    })
    if (taxMode === 'automatic')
      assert.equal(Object.hasOwn(sessionParams.payment_intent_data, 'shipping'), false)
    else
      assert.deepEqual(structuredClone(sessionParams.payment_intent_data.shipping), delivery)
    assert.equal(sessionParams.shipping_options[0].shipping_rate_data.fixed_amount.amount, o.shipping)
    assert.deepEqual(o.recipient, originalRecipient)
  }
})
test('expired quotes, changed prices and increased shipping costs are blocked before Stripe session creation', async () => {
  let o = order({ quoteExpiresAt: new Date(0) })
  const db = {
    merchOrder: { findUnique: async () => o },
    productVariant: { findMany: async () => [variant] },
  }
  await assert.rejects(checkoutModule(db, {}).createCheckout(id), /expired/)
  o = order({ items: [{ ...item, unitPrice: 1 }] })
  await assert.rejects(checkoutModule(db, {}).createCheckout(id), /changed/)
  o = order()
  const costly = async (path, init) =>
    path === '/orders/estimate-costs'
      ? { costs: { ...costs, shipping: '9.00', total: '29.00' } }
      : pf(path, init)
  await assert.rejects(
    checkoutModule(db, {}, costly).createCheckout(id),
    /costs changed/,
  )
})
class Known extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}
function webhookHarness(overrides = {}) {
  const o = order({ stripeSessionId: 'cs_1', ...overrides }),
    events = new Set(),
    jobs = new Map(),
    notices = new Map()
  const session = {
    id: 'cs_1',
    client_reference_id: id,
    metadata: { orderType: 'apparel', merchOrderId: id },
    mode: 'payment',
    payment_status: 'paid',
    currency: 'cad',
    amount_subtotal: 5000,
    amount_total: 5800,
    total_details: { amount_shipping: 800, amount_discount: 0, amount_tax: 0 },
    automatic_tax: { enabled: false },
    payment_intent: 'pi_1',
  }
  const stripe = {
    checkout: { sessions: { retrieve: async () => session } },
    paymentIntents: {
      retrieve: async () => ({
        status: 'succeeded',
        amount_received: 5800,
        currency: 'cad',
        metadata: { orderType: 'apparel', merchOrderId: id },
        latest_charge: { balance_transaction: { currency: 'cad', fee: 100 } },
      }),
    },
  }
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => o,
      update: async ({ data }) => Object.assign(o, data),
    },
    webhookEvent: {
      create: async ({ data }) => {
        if (events.has(data.eventId)) throw new Known('P2002')
        events.add(data.eventId)
      },
      findUnique: async ({ where }) =>
        events.has(where.provider_eventId.eventId) ? {} : null,
    },
    fulfillmentJob: {
      upsert: async ({ where, create }) => jobs.set(where.orderId, create),
    },
    merchNotification: {
      upsert: async ({ where, create }) => notices.set(where.dedupeKey, create),
    },
  }
  db.$transaction = async (work) => work(db)
  const api = load('lib/merch/stripe-events.ts', {
    '@/lib/prisma': { prisma: db },
    '@/lib/stripe': { getStripe: () => stripe },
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
  return { o, session, jobs, notices, api }
}
test('duplicate apparel payment events create one durable fulfillment job and one receipt', async () => {
  const h = webhookHarness(),
    event = {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', metadata: { orderType: 'apparel' } } },
    }
  await h.api.processApparelEvent(event)
  await h.api.processApparelEvent(event)
  await h.api.processApparelEvent({
    ...event,
    id: 'evt_2',
    type: 'checkout.session.async_payment_succeeded',
  })
  assert.equal(h.jobs.size, 1)
  assert.equal(h.notices.size, 1)
  assert.equal(h.o.paymentStatus, 'PAID')
})
test('unpaid, wrong amount/currency/session and refund-before-payment never dispatch manufacturing', async () => {
  const event = {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', metadata: { orderType: 'apparel' } } },
  }
  for (const change of [
    { currency: 'usd' },
    { amount_total: 1 },
    { id: 'cs_foreign' },
    { amount_subtotal: 1 },
  ]) {
    const h = webhookHarness()
    Object.assign(h.session, change)
    await assert.rejects(h.api.processApparelEvent(event))
    assert.equal(h.jobs.size, 0)
  }
  const unpaid = webhookHarness()
  unpaid.session.payment_status = 'unpaid'
  await unpaid.api.processApparelEvent(event)
  assert.equal(unpaid.jobs.size, 0)
  const refunded = webhookHarness({
    paymentStatus: 'REFUNDED',
    status: 'REFUNDED',
    cancelRequestedAt: new Date(),
  })
  await refunded.api.processApparelEvent(event)
  assert.equal(refunded.jobs.size, 0)
  assert.equal(refunded.o.paymentStatus, 'REFUNDED')
  assert.ok(refunded.o.paidAt)
})
function fulfillmentHarness({
  live = false,
  remoteInitially = false,
  timeout = false,
  confirmTimeout = false,
  cost = '28.00',
  status = 'draft',
  config = printConfig,
} = {}) {
  const o = order({
      paymentStatus: 'PAID',
      stripePaymentIntentId: 'pi_1',
      items: [{ ...item, printfulConfigHash: configurationHash(config) }],
    }),
    job = { status: 'READY', attempts: 0, lockToken: null, lockedAt: null }
  let remote = remoteInitially ? makeRemote() : null,
    creates = 0,
    confirms = 0
  function makeRemote() {
    return {
      id: 77,
      store: 7,
      external_id:
        'lips' +
        crypto.createHash('sha256').update(id).digest('hex').slice(0, 28),
      status,
      shipping: 'STANDARD',
      recipient,
      items: [
        {
          ...item,
          ...config,
          external_id: item.id,
          sync_variant_id: 5701868184,
          variant_id: 22,
          quantity: 1,
        },
      ],
      costs: { ...costs, total: cost },
      shipments: [],
    }
  }
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => o,
      update: async ({ data }) => Object.assign(o, data),
    },
    merchReturn: { findUnique: async () => null },
    fulfillmentJob: {
      findUnique: async () => job,
      upsert: async () => job,
      updateMany: async ({ where, data }) => {
        if (where.lockToken && job.lockToken !== where.lockToken)
          return { count: 0 }
        if (data.status === 'RUNNING' || data.status === 'CANCELLING') {
          if (!['READY', 'CANCEL_READY'].includes(job.status)) return { count: 0 }
          Object.assign(job, data, { attempts: job.attempts + 1 })
        } else Object.assign(job, data)
        return { count: 1 }
      },
    },
    shipment: { upsert: async () => {} },
    merchNotification: { upsert: async () => {} },
  }
  db.$transaction = async (fn) => fn(db)
  const printful = async (path) => {
    if (path.startsWith('/store/variants/'))
      return {
        id: 5701868184,
        variant_id: 22,
        synced: true,
        is_ignored: false,
        ...config,
      }
    if (path.startsWith('/orders?')) {
      creates++
      remote = makeRemote()
      if (timeout && creates === 1) throw Error('Ambiguous timeout')
      return remote
    }
    if (path.endsWith('/confirm')) {
      confirms++
      remote.status = 'pending'
      if (confirmTimeout && confirms === 1)
        throw Error('Ambiguous confirmation')
      return remote
    }
    throw Error(path)
  }
  const api = load(
    'lib/merch/fulfillment.ts',
    {
      '@/lib/prisma': { prisma: db },
      '@/lib/stripe': {
        getStripe: () => ({
          paymentIntents: {
            retrieve: async () => ({
              livemode: live,
              status: 'succeeded',
              currency: 'cad',
              amount_received: 5800,
              metadata: { merchOrderId: id },
              latest_charge: null,
            }),
          },
        }),
      },
      './printful': {
        printful,
        printfulId,
        findPrintfulOrder: async () => remote,
        costSnapshot,
        configurationHash,
      },
      './rules': rules,
      './email': { queueNotice: async () => {}, sendNotices: async () => {} },
    },
    {
      NODE_ENV: 'production',
      MERCH_LIVE_FULFILLMENT: 'true',
      PRINTFUL_AUTO_CONFIRM: 'true',
      PRINTFUL_STORE_ID: '7',
    },
  )
  return { api, o, job, counts: () => ({ creates, confirms }) }
}
test('test-mode payments stay held even with production manufacturing flags enabled', async () => {
  const h = fulfillmentHarness()
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'HELD')
  assert.equal(h.o.fulfillmentStatus, 'HELD')
  assert.deepEqual(h.counts(), { creates: 0, confirms: 0 })
})
test('fulfillment compares ready null-checksum artwork in the variant and order responses', async () => {
  const h = fulfillmentHarness({
    live: true,
    config: {
      files: [{ id: 1137593917, type: 'front_dtfabric', status: 'ok', hash: null }],
    },
  })
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'DONE')
  assert.deepEqual(h.counts(), { creates: 1, confirms: 1 })
})
test('ambiguous Printful creation recovers the existing external ID without another draft', async () => {
  const h = fulfillmentHarness({ live: true, timeout: true })
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'READY')
  h.job.nextAttemptAt = new Date(0)
  await h.api.runFulfillment(id)
  assert.deepEqual(h.counts(), { creates: 1, confirms: 1 })
  assert.equal(h.job.status, 'DONE')
})
test('cost increases block confirmation and duplicate workers cannot claim an active job', async () => {
  const h = fulfillmentHarness({
    live: true,
    remoteInitially: true,
    cost: '29.00',
  })
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'FAILED')
  assert.equal(h.counts().confirms, 0)
  const concurrent = fulfillmentHarness({ live: true })
  await Promise.all([
    concurrent.api.runFulfillment(id),
    concurrent.api.runFulfillment(id),
  ])
  assert.deepEqual(concurrent.counts(), { creates: 1, confirms: 1 })
})
test('an ambiguous confirmation is reconciled without confirming a second time', async () => {
  const h = fulfillmentHarness({ live: true, confirmTimeout: true })
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'READY')
  h.job.nextAttemptAt = new Date(0)
  await h.api.runFulfillment(id)
  assert.equal(h.job.status, 'DONE')
  assert.deepEqual(h.counts(), { creates: 1, confirms: 1 })
})
test('cancellation is durable before refusing a refund for an order already in production', async () => {
  const h = fulfillmentHarness({
    live: true,
    remoteInitially: true,
    status: 'inprocess',
  })
  await assert.rejects(h.api.cancelAndRefund(id), /Contact Printful/)
  assert.ok(h.o.cancelRequestedAt)
  assert.deepEqual(h.counts(), { creates: 0, confirms: 0 })
})
test('artwork/configuration changes are detected independently of retail price', async () => {
  assert.notEqual(
    configurationHash(printConfig),
    configurationHash({
      files: [{ id: 10, type: 'default', hash: 'different' }],
      options: [],
    }),
  )
  const o = order(),
    db = {
      merchOrder: { findUnique: async () => o },
      productVariant: { findMany: async () => [variant] },
    }
  const changed = async (path, init) =>
    path.startsWith('/store/variants/')
      ? {
          ...(await pf(path)),
          files: [{ id: 10, type: 'default', hash: 'different' }],
        }
      : pf(path, init)
  await assert.rejects(
    checkoutModule(db, {}, changed).createCheckout(id),
    /item changed/,
  )
})
test('tracking rejects session IDs and guessed order numbers without disclosing personal information', async () => {
  let queried = false
  const { GET } = load('app/api/shop/track/route.ts', {
    '@/lib/prisma': {
      prisma: {
        merchOrder: {
          findUnique: async () => {
            queried = true
          },
        },
      },
    },
    '@/lib/merch/access': {
      rateLimit: async () => {},
      trackingToken: () => '',
      equalSecret: () => false,
      tokenHash: () => '',
    },
    '@/lib/merch/http': {
      json: (data, status = 200) => ({ data, status }),
      failure: (e) => ({ data: { error: e.message }, status: e.status }),
    },
    '@/lib/merch/rules': rules,
  })
  const result = await GET({
    nextUrl: new URL(
      'https://example.invalid/api/shop/track?session_id=cs_1&token=LIPS-TEST',
    ),
  })
  assert.equal(result.status, 404)
  assert.equal(queried, false)
})
test('pending refunds do not mark an order refunded; succeeded partial/full refunds are cumulative', async () => {
  const o = order({
      stripePaymentIntentId: 'pi_1',
      paymentStatus: 'PAID',
      refundAmount: 0,
    }),
    notices = new Map()
  let refundStatus = 'pending',
    amount = 2000
  const db = {
    merchOrder: {
      findUniqueOrThrow: async () => o,
      update: async ({ data }) => Object.assign(o, data),
      updateMany: async ({ where, data }) => {
        if (o.refundAmount >= where.refundAmount.lt) return { count: 0 }
        Object.assign(o, data)
        return { count: 1 }
      },
    },
    fulfillmentJob: { updateMany: async () => ({ count: 1 }), upsert: async () => ({}) },
    merchReturn: { findUnique: async () => null },
    merchNotification: {
      upsert: async ({ where, create }) => notices.set(where.dedupeKey, create),
    },
  }
  db.$transaction = async (fn) => fn(db)
  const stripe = {
    charges: {
      retrieve: async () => ({
        id: 'ch_1',
        payment_intent: 'pi_1',
        currency: 'cad',
        amount: 5800,
      }),
    },
    paymentIntents: {
      retrieve: async () => ({
        metadata: { orderType: 'apparel', merchOrderId: id },
        amount_received: 5800,
      }),
    },
    refunds: {
      list: async () => ({
        has_more: false,
        data: [{ status: refundStatus, amount, currency: 'cad' }],
      }),
    },
  }
  const { processApparelEvent } = load('lib/merch/stripe-events.ts', {
    '@/lib/prisma': { prisma: db },
    '@/lib/stripe': { getStripe: () => stripe },
    '@prisma/client': { Prisma: {} },
    './rules': rules,
    './email': { queueNotice: async () => {} },
    './returns': { reconcileReturnRefunds: async () => {} },
  })
  const event = {
    id: 'evt_refund',
    type: 'refund.updated',
    data: { object: { charge: 'ch_1' } },
  }
  await processApparelEvent(event)
  assert.equal(o.paymentStatus, 'PAID')
  assert.equal(o.refundAmount, 0)
  assert.equal(notices.size, 0)
  refundStatus = 'succeeded'
  await processApparelEvent(event)
  assert.equal(o.paymentStatus, 'PARTIALLY_REFUNDED')
  assert.equal(o.refundAmount, 2000)
  amount = 5800
  await processApparelEvent(event)
  assert.equal(o.paymentStatus, 'REFUNDED')
  assert.equal(o.refundAmount, 5800)
  await processApparelEvent(event)
  assert.equal(notices.size, 2)
})
test('forged Printful callbacks and unauthenticated admin writes are refused before side effects', async () => {
  let called = false
  const http = {
    json: (data, status = 200) => ({ data, status }),
    failure: (e) => ({ data: { error: e.message }, status: e.status }),
  }
  const pf = load(
    'app/api/printful/webhook/route.ts',
    {
      '@/lib/prisma': { prisma: {} },
      '@/lib/merch/access': {
        equalSecret: () => false,
        rateLimit: async () => {
          called = true
        },
        tokenHash: () => '',
      },
      '@/lib/merch/printful': {
        printful: async () => {
          called = true
        },
      },
      '@/lib/merch/fulfillment': {
        reconcileOrder: async () => {
          called = true
        },
      },
      '@/lib/merch/returns': { recordPackageReturn: async () => { called = true } },
      '@/lib/merch/dispatch': { scheduleMerchJobs: () => { called = true } },
      '@/lib/merch/http': http,
      '@/lib/merch/rules': rules,
    },
    { PRINTFUL_WEBHOOK_SECRET: 'x'.repeat(32) },
  )
  const result = await pf.POST({
    nextUrl: new URL(
      'https://example.invalid/api/printful/webhook?secret=forged',
    ),
  })
  assert.equal(result.status, 401)
  assert.equal(called, false)
  const admin = load('app/api/admin/merch/route.ts', {
    'next/server': {
      NextResponse: {
        json: (data, options) => ({ data, status: options.status }),
      },
    },
    '@/lib/prisma': { prisma: {} },
    '@/lib/admin-auth': { isAdminRequest: async () => false },
    '@/lib/admin-request-origin': {},
    '@/lib/merch/sync': {},
    '@/lib/merch/fulfillment': {},
    '@/lib/merch/email': {},
    '@/lib/merch/dispatch': {},
    '@/lib/merch/rules': rules,
  })
  assert.equal((await admin.POST({})).status, 401)
})
test('an unsigned apparel Stripe webhook never reaches payment or fulfillment logic', async () => {
  let called = false
  const route = load(
    'app/api/stripe/webhook/route.ts',
    {
      'next/server': {
        NextResponse: {
          json: (data, options) => ({ data, status: options?.status || 200 }),
        },
      },
      '@/lib/stripe': {
        getStripe: () => {
          called = true
        },
      },
      '@/lib/tickets/create-ticket': {},
      '@/lib/tickets/send-ticket-email': {},
      '@/lib/tickets/refund-ticket': {},
    },
    { STRIPE_WEBHOOK_SECRET: 'test' },
  )
  assert.equal((await route.POST({ headers: new Headers() })).status, 400)
  assert.equal(called, false)
})
