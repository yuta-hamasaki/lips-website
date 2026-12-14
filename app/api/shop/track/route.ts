import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  tokenHash,
  trackingToken,
  equalSecret,
  rateLimit,
} from '@/lib/merch/access'
import { json, failure } from '@/lib/merch/http'
import { ShopError } from '@/lib/merch/rules'
export async function GET(request: NextRequest) {
  try {
    await rateLimit('track')
    const token = request.nextUrl.searchParams.get('token') || ''
    if (
      !/^[0-9a-f-]{36}\.[a-f0-9]{64}$/.test(token) ||
      !equalSecret(token, trackingToken(token.split('.')[0]))
    )
      throw new ShopError(
        'Use the private order link in your confirmation email.',
        404,
      )
    const order = await prisma.merchOrder.findUnique({
      where: { trackingToken: tokenHash(token) },
      include: { items: true, shipments: true },
    })
    if (!order) throw new ShopError('Order not found.', 404)
    return json({
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      total: order.total,
      currency: order.currency,
      refundAmount: order.refundAmount,
      items: order.items.map((i) => ({
        name: i.productName,
        color: i.color,
        size: i.size,
        quantity: i.quantity,
      })),
      shipments: order.shipments.map((s) => ({
        carrier: s.carrier,
        trackingNumber: s.trackingNumber,
        trackingUrl: s.trackingUrl,
        shippedAt: s.shippedAt,
        deliveredAt: s.deliveredAt,
      })),
    })
  } catch (error) {
    return failure(error)
  }
}
