const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, mocks) {
  const filename = path.join(__dirname, '../..', file)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports, console: { info() {}, error() {} },
    require(name) {
      if (name === 'react/jsx-runtime') return require(name)
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  }, { filename })
  return exports
}

test('checkout allows quantity changes with the same bounds used for issuance', async () => {
  let params
  const { MAX_TICKETS_PER_ORDER } = load('lib/ticket-sales.ts', {})
  const { POST } = load('app/api/stripe/checkout/route.ts', {
    '@/lib/ticket-sales': { MAX_TICKETS_PER_ORDER, ticketSalesOpen: () => true },
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/env': { appUrl: () => 'https://example.com' },
    '@/lib/events/get-event': { getEventBySlug: async () => ({ status: 'published', stripePriceId: 'price-1', slug: 'event' }) },
    '@/lib/events/sync-event': { syncEvent: async () => ({ id: 'event-1' }) },
    '@/lib/stripe': { getStripe: () => ({ checkout: { sessions: { create: async input => {
      params = input
      return { id: 'session-1', url: 'https://checkout.stripe.com/test' }
    } } } }) },
  })
  const response = await POST({ json: async () => ({ eventSlug: 'event' }) })
  assert.equal(response.status, 200)
  assert.equal(params.line_items[0].quantity, 1)
  assert.equal(params.line_items[0].adjustable_quantity.enabled, true)
  assert.equal(params.line_items[0].adjustable_quantity.minimum, 1)
  assert.equal(params.line_items[0].adjustable_quantity.maximum, MAX_TICKETS_PER_ORDER)
})

for (const fallback of [false, true]) {
  test(`success page renders every ticket and QR (${fallback ? 'Stripe fallback' : 'existing order'})`, async () => {
    const tickets = [1, 2].map(index => ({ id: `ticket-${index}`, accessToken: `access-${index}`, qrToken: `qr-${index}` }))
    let emails = 0
    const { default: SuccessPage } = load('app/payment/success/page.tsx', {
      '@/components/TicketActions': { default: () => React.createElement('p', null, 'Waiting') },
      '@/components/TicketSaveReminder': { default: () => null },
      '@/components/TicketCard': { default: ({ ticket }) => React.createElement('article', null,
        React.createElement('img', { src: `data:image/png;base64,${ticket.qrToken}`, alt: ticket.id })) },
      '@/lib/tickets/get-ticket': { getTicketByAccessToken: async token => tickets.find(ticket => ticket.accessToken === token) },
      '@/lib/prisma': { prisma: { order: { findUnique: async () => fallback ? null : { id: 'order-1', tickets } } } },
      '@/lib/stripe': { getStripe: () => ({ checkout: { sessions: { retrieve: async () => ({ id: 'session-1' }) } } }) },
      '@/lib/tickets/create-ticket': { issueTicketForSession: async () => ({ id: 'order-1', tickets }) },
      '@/lib/tickets/send-ticket-email': { sendTicketEmailOnce: async () => { emails++ } },
    })
    const markup = renderToStaticMarkup(await SuccessPage({ searchParams: Promise.resolve({ session_id: 'session-1' }) }))
    assert.equal(emails, 1)
    assert.equal((markup.match(/<article>/g) ?? []).length, 2)
    assert.ok(markup.includes('qr-1'))
    assert.ok(markup.includes('qr-2'))
    assert.ok(markup.includes('TICKET 1 OF 2'))
    assert.ok(markup.includes('TICKET 2 OF 2'))
  })
}
