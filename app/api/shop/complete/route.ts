import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { equalSecret, rateLimit, tokenHash, trackingToken } from '@/lib/merch/access'
import { verifyCheckoutPayment } from '@/lib/merch/stripe-events'
import { scheduleMerchJobs } from '@/lib/merch/dispatch'
import { json, failure, shopBody } from '@/lib/merch/http'
import { ShopError } from '@/lib/merch/rules'

export const runtime = 'nodejs'
export const maxDuration = 300

// A verified return from Checkout recovers a delayed webhook through the same
// payment validation and transaction. The success URL itself never proves payment.
export async function POST(request: NextRequest) {
  try {
    const body = await shopBody(request)
    await rateLimit('track')
    const token = typeof body.token === 'string' ? body.token : ''
    if (
      !/^[0-9a-f-]{36}\.[a-f0-9]{64}$/.test(token) ||
      !equalSecret(token, trackingToken(token.split('.')[0]))
    ) throw new ShopError('Order not found.', 404)
    const order = await prisma.merchOrder.findUnique({
      where: { trackingToken: tokenHash(token) },
    })
    if (!order || typeof body.sessionId !== 'string' ||
      body.sessionId !== order.stripeSessionId)
      throw new ShopError('Order not found.', 404)
    const paid = await verifyCheckoutPayment(order.stripeSessionId!)
    if (paid) scheduleMerchJobs()
    return json({ paid })
  } catch (error) {
    return failure(error)
  }
}
