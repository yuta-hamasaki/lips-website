const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, mocks = {}, globals = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(code, {
    exports, URL, URLSearchParams, AbortController,
    require(name) {
      if (name in mocks) return mocks[name]
      if (name === 'react/jsx-runtime') return require(name)
      throw Error('Unexpected import ' + name)
    },
    ...globals,
  }, { filename: file })
  return exports
}
const cart = load('components/merch/cart.ts')
const quoteId = '00000000-0000-4000-8000-000000000001'
const otherQuote = '00000000-0000-4000-8000-000000000002'
const token = quoteId + '.' + 'a'.repeat(64)
const item = (overrides = {}) => ({
  lineId: 'line-original', variantId: 'variant-1', slug: 'lips-tee', name: 'LIPS Tee',
  size: 'M', color: 'Black', image: '/merch/black-tee-front.svg', price: 5000,
  quantity: 2, demo: false, ...overrides,
})
const plain = (value) => JSON.parse(JSON.stringify(value))
const initial = () => ({ items: [item()], checkouts: [] })

test('existing bags migrate with stable line identities and reject unsafe stored content', () => {
  const legacy = item()
  delete legacy.lineId
  const migrated = cart.readCart([legacy, item({ variantId: 'bad', image: 'javascript:alert(1)' })])
  assert.equal(migrated.items.length, 1)
  assert.ok(migrated.items[0].lineId)
  assert.deepEqual(plain(cart.readCart(plain(migrated))), plain(migrated))
  assert.deepEqual(plain(cart.readCart({ items: [item()], checkouts: [{ quoteId, items: [{ lineId: 'line-original', quantity: -2 }] }] })).checkouts, [])
})
test('a paid checkout removes every purchased quantity and persists an empty bag', () => {
  const pending = cart.rememberCheckout(initial(), quoteId, initial().items)
  const settled = cart.completeCheckout(cart.readCart(plain(pending)), quoteId)
  assert.deepEqual(plain(settled), { items: [], checkouts: [] })
  assert.deepEqual(plain(cart.readCart(plain(settled))), { items: [], checkouts: [] })
})
test('settlement preserves quantities added during payment and other products', () => {
  const pending = cart.rememberCheckout(initial(), quoteId, initial().items)
  pending.items = [item({ quantity: 5 }), item({ lineId: 'new-line', variantId: 'variant-2', quantity: 1 })]
  const settled = cart.completeCheckout(pending, quoteId)
  assert.deepEqual(settled.items.map((line) => [line.variantId, line.quantity]), [['variant-1', 3], ['variant-2', 1]])
})
test('removing and re-adding the same variant during payment preserves the new selection', () => {
  const pending = cart.rememberCheckout(initial(), quoteId, initial().items)
  pending.items = [item({ lineId: 'replacement-line', quantity: 1 })]
  assert.deepEqual(plain(cart.completeCheckout(pending, quoteId).items), plain(pending.items))
})
test('duplicate polling, reloads, and old success links never remove a later bag', () => {
  const settled = cart.completeCheckout(cart.rememberCheckout(initial(), quoteId, initial().items), quoteId)
  const reloaded = cart.readCart(plain({ ...settled, items: [item({ quantity: 4 })] }))
  assert.equal(cart.completeCheckout(reloaded, quoteId), reloaded)
  assert.equal(cart.completeCheckout(reloaded, otherQuote), reloaded)
  const next = cart.rememberCheckout(reloaded, otherQuote, reloaded.items)
  assert.equal(cart.completeCheckout(next, quoteId), next)
  assert.equal(cart.completeCheckout(next, otherQuote).items.length, 0)
})

// Exercise the actual components' asynchronous effects and handlers with explicit
// browser/network boundaries. No Stripe, Printful, database, or email calls occur.
function componentHarness({ search = '?token=' + token, ready = true, fetch: fetchResponse, bag: bagOverride = {} } = {}) {
  const states = [], pendingEffects = [], calls = [], timers = new Map(), redirects = []
  let cursor = 0, dirty = true, timerId = 0, rendered, component, props
  let state = cart.rememberCheckout(initial(), quoteId, initial().items)
  const bag = {
    items: state.items, ready, lang: 'en', setLang() {}, setOpen() {}, open: false,
    beginCheckout(id, items) { state = cart.rememberCheckout(state, id, items); bag.items = state.items },
    completeCheckout(id) { state = cart.completeCheckout(state, id); bag.items = state.items },
    ...bagOverride,
  }
  const React = {
    createContext: () => ({}), useContext: () => bag,
    useState(initialValue) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initialValue === 'function' ? initialValue() : initialValue
      return [states[index], (value) => {
        const next = typeof value === 'function' ? value(states[index]) : value
        if (!Object.is(next, states[index])) { states[index] = next; dirty = true }
      }]
    },
    useRef(value) {
      const index = cursor++
      if (!(index in states)) states[index] = { current: value }
      return states[index]
    },
    useEffect(effect, deps) {
      const index = cursor++, previous = states[index]
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
        pendingEffects.push(() => {
          previous?.cleanup?.()
          states[index] = { deps, cleanup: effect() }
        })
      }
    },
  }
  const module = load('components/merch/store.tsx', {
    react: React, 'next/link': { default: 'a' }, 'lucide-react': { ShoppingBag: 'span' },
    '@/components/SiteHeader': { default: 'header' }, './shop.module.css': { default: {} }, './cart': cart,
  }, {
    window: { location: { search, assign: (url) => redirects.push(url) } },
    fetch: async (url, init) => {
      calls.push({ url, init })
      const response = await fetchResponse(url, init)
      return { ok: true, json: async () => response }
    },
    setTimeout: (callback) => { const id = ++timerId; timers.set(id, callback); return id },
    clearTimeout: (id) => timers.delete(id),
    FormData: class { constructor() { return [['name', 'Test Buyer'], ['email', 'test@example.invalid']] } },
  })
  function render() {
    do {
      dirty = false; cursor = 0
      rendered = component(props)
      while (pendingEffects.length) pendingEffects.shift()()
    } while (dirty)
    return rendered
  }
  return {
    calls, bag, redirects, timers,
    get state() { return state },
    get rendered() { return rendered },
    mount(name, input = {}) { component = module[name]; props = input; return render() },
    render,
    async settle() { await new Promise(setImmediate); render(); await new Promise(setImmediate); render() },
    tick() { const active = [...timers.values()]; timers.clear(); active.forEach((callback) => callback()); render() },
  }
}
const publicOrder = (paymentStatus) => ({ orderNumber: 'LIPS-TEST', status: paymentStatus,
  paymentStatus, fulfillmentStatus: 'PENDING', total: 10000, currency: 'CAD', refundAmount: 0, items: [], shipments: [] })

for (const paymentStatus of ['PENDING', 'FAILED', 'REFUNDED']) {
  test(`a ${paymentStatus} success URL preserves the cart`, async () => {
    const h = componentHarness({ fetch: async () => publicOrder(paymentStatus) })
    h.mount('Track', { success: true }); await h.settle()
    assert.equal(h.state.items[0].quantity, 2)
    assert.equal(h.state.checkouts.length, 1)
  })
}
test('a fabricated success URL or failed tracking response preserves the cart', async () => {
  const h = componentHarness({ fetch: async () => { throw Error('Order not found.') } })
  h.mount('Track', { success: true }); await h.settle()
  assert.equal(h.state.items.length, 1)
  assert.equal(h.state.checkouts.length, 1)
})
test('paid tracking waits for bag hydration and ordinary tracking does not clear it', async () => {
  const h = componentHarness({ ready: false, fetch: async () => publicOrder('PAID') })
  h.mount('Track', { success: true }); await h.settle()
  assert.equal(h.calls.length, 0)
  h.bag.ready = true; h.render(); await h.settle()
  assert.equal(h.calls.length, 1)
  assert.equal(h.state.items.length, 0)
  const tracking = componentHarness({ fetch: async () => publicOrder('PAID') })
  tracking.mount('Track'); await tracking.settle()
  assert.equal(tracking.state.items.length, 1)
})
test('success return recovers Stripe payment before clearing and retries a pending verification', async () => {
  let paid = false
  const h = componentHarness({ search: '?token=' + token + '&session_id=cs_test_1', fetch: async (url, init) => {
    if (url === '/api/shop/complete') {
      assert.deepEqual(JSON.parse(init.body), { token, sessionId: 'cs_test_1' })
      return { paid }
    }
    return publicOrder(paid ? 'PAID' : 'PENDING')
  } })
  h.mount('Track', { success: true }); await h.settle()
  assert.equal(h.calls[0].url, '/api/shop/complete')
  assert.equal(h.state.items.length, 1)
  paid = true; h.tick(); await h.settle()
  assert.equal(h.calls.filter((call) => call.url === '/api/shop/complete').length, 2)
  assert.equal(h.state.items.length, 0)
  assert.equal(h.state.checkouts.length, 0)
})
test('recovery errors keep polling and a later verified payment still clears the purchased bag', async () => {
  let paid = false
  const h = componentHarness({ search: '?token=' + token + '&session_id=cs_test_1', fetch: async (url) => {
    if (url === '/api/shop/complete') throw Error('Temporary outage')
    return publicOrder(paid ? 'PAID' : 'PENDING')
  } })
  h.mount('Track', { success: true }); await h.settle()
  assert.equal(h.state.items.length, 1)
  assert.equal(h.timers.size, 1)
  paid = true; h.tick(); await h.settle()
  assert.equal(h.state.items.length, 0)
})
function findElement(tree, predicate) {
  if (!tree || typeof tree !== 'object') return undefined
  if (predicate(tree)) return tree
  for (const child of [tree.props?.children].flat(Infinity)) {
    const found = findElement(child, predicate)
    if (found) return found
  }
}
for (const allowed of [false, true]) {
  test(`checkout snapshots are saved only before an approved Stripe redirect (${allowed ? 'valid' : 'invalid'} URL)`, async () => {
    const snapshots = []
    const h = componentHarness({ bag: { beginCheckout: (id, items) => snapshots.push({ id, items }) }, fetch: async (url) => {
      if (url === '/api/shop/quote') return { quoteId, total: 10000, subtotal: 10000, shipping: 0, discount: 0, tax: 0,
        expiresAt: new Date(Date.now() + 600000).toISOString(), shippingService: 'STANDARD', taxMode: 'none' }
      return { url: allowed ? 'https://checkout.stripe.com/c/pay/cs_test_1' : 'https://example.invalid/pay' }
    } })
    h.mount('Checkout')
    await findElement(h.rendered, (node) => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: {} })
    h.render()
    assert.equal(snapshots.length, 0)
    const pay = findElement(h.rendered, (node) => node.type === 'button' && node.props.onClick)
    await pay.props.onClick(); await h.settle()
    assert.equal(snapshots.length, allowed ? 1 : 0)
    assert.equal(h.redirects.length, allowed ? 1 : 0)
    assert.equal(h.state.items.length, 1)
    if (allowed) assert.equal(snapshots[0].items[0].quantity, 2)
  })
}
