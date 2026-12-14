import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { equalSecret, tokenHash, rateLimit } from '@/lib/merch/access'
import { printful, type PFOrder } from '@/lib/merch/printful'
import { reconcileOrder } from '@/lib/merch/fulfillment'
import { json, failure } from '@/lib/merch/http'
import { ShopError } from '@/lib/merch/rules'
import { recordPackageReturn } from '@/lib/merch/returns'
import { scheduleMerchJobs } from '@/lib/merch/dispatch'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(request: NextRequest) {
  try {
    const expected = process.env.PRINTFUL_WEBHOOK_SECRET
    const secret = request.nextUrl.searchParams.get('secret') || ''
    if (!expected || expected.length < 32 || !equalSecret(secret, expected))
      throw new ShopError('Unauthorized.', 401)
    await rateLimit('printful')
    if (Number(request.headers.get('content-length')) > 65536)
      throw new ShopError('Request too large.', 413)
    const text = await request.text()
    if (text.length > 65536) throw new ShopError('Request too large.', 413)
    let body: {
      store: number
      type: string
      data: { order?: { id?: number }; id?: number; shipment?: { id?: number }; reason?: string }
    }
    try {
      body = JSON.parse(text)
    } catch {
      throw new ShopError('Invalid event.')
    }
    if (
      !body || typeof body !== 'object' ||
      String(body.store) !== process.env.PRINTFUL_STORE_ID ||
      !body.data ||
      typeof body.data !== 'object' ||
      typeof body.type !== 'string'
    )
      throw new ShopError('Invalid event.')
    const remoteId = body.data.order?.id ?? body.data.id
    if (!Number.isSafeInteger(remoteId) || !remoteId || remoteId < 0)
      throw new ShopError('Invalid Printful order identity.')
    const order = await prisma.merchOrder.findUnique({
      where: { printfulOrderId: remoteId },
    })
    if (!order) return json({ received: true })
    // Printful v1 callbacks do not offer a Stripe-style signature. Authenticate the URL
    // and re-fetch everything, including shipments, from the configured store.
    const remote = await printful<PFOrder>('/orders/' + remoteId)
    await reconcileOrder(order.id, remote)
    if (body.type === 'package_returned') {
      await recordPackageReturn(
        order.id,
        remote,
        body.data.shipment?.id as number,
        typeof body.data.reason === 'string' ? body.data.reason : '',
      )
    }
    const eventId = body.type === 'package_returned'
      ? tokenHash(JSON.stringify({ type: body.type, order: remoteId, shipment: body.data.shipment?.id }))
      : tokenHash(text)
    await prisma.webhookEvent.upsert({
      where: {
        provider_eventId: { provider: 'printful', eventId },
      },
      create: { provider: 'printful', eventId },
      update: {},
    })
    scheduleMerchJobs()
    return json({ received: true })
  } catch (error) {
    return failure(error)
  }
}
