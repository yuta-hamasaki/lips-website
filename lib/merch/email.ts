import 'server-only'
import { prisma } from '@/lib/prisma'
import { getResend } from '@/lib/resend'
import { appUrl } from '@/lib/env'
import { trackingToken } from './access'
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  )
const money = (n: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    n / 100,
  )
export async function queueNotice(orderId: string, kind: string, version = '') {
  await prisma.merchNotification.upsert({
    where: { dedupeKey: orderId + ':' + kind + ':' + version },
    create: { orderId, kind, dedupeKey: orderId + ':' + kind + ':' + version },
    update: {},
  })
}
export async function sendNotices(limit = 20) {
  const rows = await prisma.merchNotification.findMany({
    where: {
      attempts: { lt: 8 },
      OR: [
        { status: 'PENDING' },
        {
          status: 'SENDING',
          lockedAt: { lt: new Date(Date.now() - 10 * 60000) },
        },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
  })
  for (const row of rows) {
    // Resend's idempotency window is 24h. An uncertain delivery after it needs human review.
    if (row.attempts && row.createdAt.getTime() < Date.now() - 23 * 3600000) {
      await prisma.merchNotification.update({
        where: { id: row.id },
        data: { status: 'REVIEW' },
      })
      continue
    }
    const claimed = await prisma.merchNotification.updateMany({
      where: {
        id: row.id,
        OR: [
          { status: 'PENDING' },
          {
            status: 'SENDING',
            lockedAt: { lt: new Date(Date.now() - 10 * 60000) },
          },
        ],
      },
      data: {
        status: 'SENDING',
        lockedAt: new Date(),
        attempts: { increment: 1 },
      },
    })
    if (!claimed.count) continue
    try {
      const order = await prisma.merchOrder.findUniqueOrThrow({
        where: { id: row.orderId },
        include: { items: true, shipments: true },
      })
      const titles: Record<string, string> = {
        paid: 'Payment received',
        confirmed: 'Your order is confirmed',
        shipped: 'Your order is on the way',
        cancelled: 'Your order was cancelled',
        refunded: 'Your refund update',
        error: 'Apparel order needs attention',
      }
      const title = titles[row.kind] || 'Your order update'
      const to =
        row.kind === 'error' ? process.env.MERCH_ADMIN_EMAIL : order.email
      const from = process.env.MERCH_FROM_EMAIL || process.env.RESEND_FROM_EMAIL
      if (!to || !from) throw new Error('Email configuration missing')
      const url =
        appUrl() +
        '/shop/track?token=' +
        encodeURIComponent(trackingToken(order.id))
      const html =
        '<div style="background:#141414;color:#e2dac5;padding:40px;font-family:Arial,sans-serif;max-width:600px"><p style="color:#c4f527;font-size:30px;font-weight:bold">LIPS.</p><h1>' +
        title +
        '</h1><p>Order ' +
        escape(order.orderNumber) +
        '</p>' +
        '<table style="width:100%">' +
        order.items
          .map(
            (i) =>
              '<tr><td style="padding:12px 0">' +
              escape(i.productName) +
              '<br/>' +
              escape(i.color + ' / ' + i.size) +
              ' × ' +
              i.quantity +
              '</td><td>' +
              money(i.unitPrice * i.quantity) +
              '</td></tr>',
          )
          .join('') +
        '</table>' +
        '<p>Total: ' +
        money(order.total) +
        ' CAD<br/>Payment: ' +
        escape(order.paymentStatus) +
        '<br/>Fulfillment: ' +
        escape(order.fulfillmentStatus) +
        (order.refundAmount
          ? '<br/>Refunded: ' + money(order.refundAmount)
          : '') +
        '</p>' +
        order.shipments
          .map(
            (s) =>
              '<p>' + escape(s.carrier + ' · ' + s.trackingNumber) + '</p>',
          )
          .join('') +
        '<p><a style="color:#c4f527" href="' +
        escape(url) +
        '">View your order &amp; tracking</a></p><p style="font-size:12px">MORE THAN MUSIC. · Vancouver</p></div>'
      // Persist the exact message before contacting Resend so retries use identical content.
      const payload = row.payload as {
        from: string
        to: string
        subject: string
        html: string
      } | null
      const message = payload || {
        from,
        to,
        subject: title + ' · ' + order.orderNumber,
        html,
      }
      if (!payload)
        await prisma.merchNotification.update({
          where: { id: row.id },
          data: { payload: message },
        })
      const result = await getResend().emails.send(message, {
        idempotencyKey: 'merch-' + row.id,
      })
      if (result.error) throw new Error('Delivery failed')
      await prisma.merchNotification.update({
        where: { id: row.id },
        data: { status: 'SENT', sentAt: new Date() },
      })
    } catch {
      await prisma.merchNotification.update({
        where: { id: row.id },
        data: { status: row.attempts >= 7 ? 'REVIEW' : 'PENDING' },
      })
      console.error('Apparel email delivery failed', { notificationId: row.id })
    }
  }
}
