import 'server-only'
import { randomUUID, createHash } from 'node:crypto'
import type {
  MerchOrder,
  MerchOrderItem,
  MerchFulfillmentStatus,
  MerchOrderStatus,
} from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getStripe } from '@/lib/stripe'
import {
  printful,
  printfulId,
  findPrintfulOrder,
  costSnapshot,
  configurationHash,
  type PFOrder,
} from './printful'
import {
  canConfirm,
  decimal,
  ShopError,
  safeImage,
  type Recipient,
} from './rules'
import { queueNotice, sendNotices } from './email'

type Order = MerchOrder & { items: MerchOrderItem[] }
export const externalId = (id: string) =>
  'lips' + createHash('sha256').update(id).digest('hex').slice(0, 28)
export function verifyIdentity(order: MerchOrder, remote: PFOrder) {
  if (
    remote.external_id !== externalId(order.id) ||
    String(remote.store) !== process.env.PRINTFUL_STORE_ID ||
    (order.printfulOrderId && remote.id !== order.printfulOrderId)
  )
    throw new ShopError('Remote order identity mismatch.', 409)
}
export function verifyRemote(order: Order, remote: PFOrder) {
  verifyIdentity(order, remote)
  if (remote.items.length !== order.items.length)
    throw new ShopError('Remote order items mismatch.', 409)
  for (const item of order.items) {
    const found = remote.items.find((i) => i.external_id === item.id)
    if (
      !found ||
      found.sync_variant_id !== printfulId(item.printfulSyncVariantId) ||
      found.variant_id !== item.printfulVariantId ||
      found.quantity !== item.quantity ||
      found.discontinued ||
      found.out_of_stock
    )
      throw new ShopError('Remote variant mismatch or unavailable.', 409)
    if (
      !item.printfulConfigHash ||
      configurationHash(found) !== item.printfulConfigHash
    )
      throw new ShopError(
        'Production artwork or placement changed. Review the order before manufacturing.',
        409,
      )
  }
  const address = order.recipient as unknown as Recipient
  for (const key of [
    'address1',
    'address2',
    'city',
    'state_code',
    'country_code',
    'zip',
  ] as const) {
    const normalize = (s: string) => (s || '').replace(/\s+/g, '').toUpperCase()
    if (normalize(remote.recipient[key]) !== normalize(address[key]))
      throw new ShopError('Remote destination mismatch.', 409)
  }
  if (remote.shipping !== order.shippingMethod)
    throw new ShopError('Remote shipping method mismatch.', 409)
}

function mappedStatus(remote: PFOrder): {
  fulfillmentStatus: MerchFulfillmentStatus
  status: MerchOrderStatus
} {
  switch (remote.status) {
    case 'draft':
      return { fulfillmentStatus: 'DRAFT', status: 'FULFILLMENT_PENDING' }
    case 'pending':
      return { fulfillmentStatus: 'SUBMITTED', status: 'FULFILLMENT_PENDING' }
    case 'inprocess':
      return { fulfillmentStatus: 'IN_PRODUCTION', status: 'IN_PRODUCTION' }
    case 'partial':
      return {
        fulfillmentStatus: 'PARTIALLY_SHIPPED',
        status: 'PARTIALLY_SHIPPED',
      }
    case 'fulfilled':
      return { fulfillmentStatus: 'SHIPPED', status: 'SHIPPED' }
    case 'canceled':
      return { fulfillmentStatus: 'CANCELLED', status: 'CANCELLED' }
    case 'failed':
      return { fulfillmentStatus: 'FAILED', status: 'FAILED' }
    case 'onhold':
      return { fulfillmentStatus: 'HELD', status: 'FULFILLMENT_PENDING' }
    default:
      throw new ShopError('Unrecognized Printful order status.', 502)
  }
}

export async function reconcileOrder(orderId: string, supplied?: PFOrder) {
  const order = await prisma.merchOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: { items: true },
  })
  const remote = supplied || (await findPrintfulOrder(externalId(order.id)))
  if (!remote) return null
  verifyIdentity(order, remote)
  const state = mappedStatus(remote)
  const cost = costSnapshot(remote.costs)
  // Retrieval is authoritative; callbacks are only hints. Refund state never regresses.
  const rank: Record<string, number> = {
    PENDING: 0,
    HELD: 0,
    DRAFT: 1,
    SUBMITTED: 2,
    IN_PRODUCTION: 3,
    PARTIALLY_SHIPPED: 4,
    SHIPPED: 5,
    DELIVERED: 6,
    CANCELLED: 7,
    FAILED: 0,
  }
  const advance =
    rank[state.fulfillmentStatus] >= rank[order.fulfillmentStatus] ||
    ['HELD', 'FAILED', 'CANCELLED'].includes(state.fulfillmentStatus)
  await prisma.$transaction(async (tx) => {
    await tx.merchOrder.update({
      where: { id: order.id },
      data: {
        printfulOrderId: remote.id,
        ...cost,
        ...(advance
          ? {
              fulfillmentStatus: state.fulfillmentStatus,
              ...(order.paymentStatus !== 'REFUNDED' &&
              order.paymentStatus !== 'PARTIALLY_REFUNDED'
                ? { status: state.status }
                : {}),
            }
          : {}),
      },
    })
    for (const shipment of remote.shipments || []) {
      if (!Number.isSafeInteger(shipment.id) || !shipment.tracking_number)
        continue
      const fields = {
        carrier: String(shipment.carrier || ''),
        trackingNumber: String(shipment.tracking_number),
        trackingUrl: safeImage(shipment.tracking_url) || null,
        shippedAt: shipment.shipped_at
          ? new Date(shipment.shipped_at * 1000)
          : null,
        items: shipment.items || [],
      }
      await tx.shipment.upsert({
        where: {
          orderId_printfulShipmentId: {
            orderId: order.id,
            printfulShipmentId: shipment.id,
          },
        },
        create: {
          orderId: order.id,
          printfulShipmentId: shipment.id,
          ...fields,
        },
        update: fields,
      })
      await tx.merchNotification.upsert({
        where: { dedupeKey: order.id + ':shipped:' + shipment.id },
        create: {
          orderId: order.id,
          kind: 'shipped',
          dedupeKey: order.id + ':shipped:' + shipment.id,
        },
        update: {},
      })
    }
  })
  if (state.fulfillmentStatus === 'CANCELLED')
    await queueNotice(order.id, 'cancelled')
  return remote
}

async function stillOwnJob(id: string, token: string) {
  const renewed = await prisma.fulfillmentJob.updateMany({
    where: {
      orderId: id,
      lockToken: token,
      status: 'RUNNING',
      lockedAt: { gte: new Date(Date.now() - 5 * 60000) },
    },
    data: { lockedAt: new Date() },
  })
  if (!renewed.count)
    throw new ShopError('Fulfillment lease expired or was replaced.', 409)
  const job = await prisma.fulfillmentJob.findUnique({ where: { orderId: id } })
  const order = await prisma.merchOrder.findUniqueOrThrow({ where: { id } })
  if (
    job?.lockToken !== token ||
    job.status !== 'RUNNING' ||
    order.paymentStatus !== 'PAID' ||
    order.cancelRequestedAt
  )
    throw new ShopError('Fulfillment is blocked or lease was lost.', 409)
  return order
}

export async function runFulfillment(orderId: string) {
  const lease = randomUUID(),
    stale = new Date(Date.now() - 5 * 60000)
  const claimed = await prisma.fulfillmentJob.updateMany({
    where: {
      orderId,
      attempts: { lt: 8 },
      OR: [
        { status: 'READY', nextAttemptAt: { lte: new Date() } },
        { status: 'RUNNING', lockedAt: { lt: stale } },
      ],
    },
    data: {
      status: 'RUNNING',
      lockToken: lease,
      lockedAt: new Date(),
      attempts: { increment: 1 },
    },
  })
  if (!claimed.count) return
  try {
    const order = await prisma.merchOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    })
    await stillOwnJob(orderId, lease)
    // A test-mode Stripe payment can never create or confirm a Printful order.
    if (!order.stripePaymentIntentId)
      throw new ShopError('Missing payment identity.', 409)
    const payment = await getStripe().paymentIntents.retrieve(
      order.stripePaymentIntentId,
      { expand: ['latest_charge.balance_transaction'] },
    )
    if (
      !payment.livemode ||
      process.env.NODE_ENV !== 'production' ||
      process.env.MERCH_LIVE_FULFILLMENT !== 'true'
    ) {
      await prisma.merchOrder.update({
        where: { id: orderId },
        data: {
          fulfillmentStatus: 'HELD',
          status: 'FULFILLMENT_PENDING',
          lastError:
            'Manufacturing disabled: test payment or live fulfillment gate is off.',
        },
      })
      await prisma.fulfillmentJob.updateMany({
        where: { orderId, lockToken: lease, status: 'RUNNING' },
        data: { status: 'HELD', lockToken: null, lockedAt: null },
      })
      return
    }
    if (
      payment.status !== 'succeeded' ||
      payment.currency !== 'cad' ||
      payment.amount_received !== order.total ||
      payment.metadata.merchOrderId !== order.id
    )
      throw new ShopError('Payment verification failed.', 409)
    const charge = payment.latest_charge
    let stripeFee = order.stripeFee
    if (
      charge &&
      typeof charge !== 'string' &&
      charge.balance_transaction &&
      typeof charge.balance_transaction !== 'string' &&
      charge.balance_transaction.currency === 'cad'
    )
      stripeFee = charge.balance_transaction.fee
    if (stripeFee === null)
      throw new ShopError(
        'Waiting for the CAD Stripe processing fee before manufacturing.',
        503,
      )
    await prisma.merchOrder.update({
      where: { id: orderId },
      data: { stripeFee },
    })
    let remote = await findPrintfulOrder(externalId(order.id))
    if (!remote) {
      for (const item of order.items) {
        await stillOwnJob(orderId, lease)
        const current = await printful<{
          id: number
          variant_id: number
          synced: boolean
          is_ignored: boolean
          files: unknown[]
          options: unknown[]
        }>('/store/variants/' + item.printfulSyncVariantId)
        if (
          !current.synced ||
          current.is_ignored ||
          current.id !== printfulId(item.printfulSyncVariantId) ||
          current.variant_id !== item.printfulVariantId ||
          !item.printfulConfigHash ||
          configurationHash(current) !== item.printfulConfigHash
        )
          throw new ShopError('Production artwork changed after checkout.', 409)
      }
      await stillOwnJob(orderId, lease)
      remote = await printful<PFOrder>(
        '/orders?confirm=false&update_existing=false',
        {
          method: 'POST',
          body: JSON.stringify({
            external_id: externalId(order.id),
            shipping: order.shippingMethod,
            recipient: order.recipient,
            items: order.items.map((i) => ({
              external_id: i.id,
              sync_variant_id: printfulId(i.printfulSyncVariantId),
              quantity: i.quantity,
              retail_price: decimal(i.unitPrice),
            })),
          }),
        },
      )
    }
    verifyRemote(order, remote)
    await prisma.merchOrder.update({
      where: { id: orderId },
      data: { printfulOrderId: remote.id },
    })
    const actual = costSnapshot(remote.costs)
    const allowance = Number(process.env.MERCH_MAX_COST_INCREASE_CENTS || 0)
    if (
      !Number.isSafeInteger(allowance) ||
      allowance < 0 ||
      actual.productionTotal > order.approvedProductionTotal + allowance ||
      actual.productionTotal > order.total - order.tax - stripeFee
    )
      throw new ShopError('Production costs exceed the approved limit.', 409)
    if (remote.status === 'canceled') {
      await reconcileOrder(orderId, remote)
      await prisma.fulfillmentJob.updateMany({
        where: { orderId, lockToken: lease, status: 'RUNNING' },
        data: { status: 'DONE', lockToken: null, lockedAt: null },
      })
      return
    }
    if (remote.status === 'draft') {
      await stillOwnJob(orderId, lease)
      if (!canConfirm(process.env)) {
        await reconcileOrder(orderId, remote)
        await prisma.fulfillmentJob.updateMany({
          where: { orderId, lockToken: lease, status: 'RUNNING' },
          data: {
            status: 'HELD',
            lockToken: null,
            lockedAt: null,
            lastError:
              'Draft requires explicit production confirmation configuration.',
          },
        })
        return
      }
      remote = await printful<PFOrder>('/orders/' + remote.id + '/confirm', {
        method: 'POST',
      })
    }
    await reconcileOrder(orderId, remote)
    if (['failed', 'onhold'].includes(remote.status))
      throw new ShopError('Printful order needs attention.', 409)
    await prisma.fulfillmentJob.updateMany({
      where: { orderId, lockToken: lease, status: 'RUNNING' },
      data: {
        status: 'DONE',
        lockToken: null,
        lockedAt: null,
        lastError: null,
      },
    })
    const latest = await prisma.merchOrder.findUniqueOrThrow({
      where: { id: orderId },
    })
    if (latest.paymentStatus === 'PAID' && !latest.cancelRequestedAt) {
      await prisma.merchOrder.update({
        where: { id: orderId },
        data: { lastError: null },
      })
      await queueNotice(orderId, 'confirmed')
    }
  } catch (error) {
    const job = await prisma.fulfillmentJob.findUnique({ where: { orderId } })
    if (job?.lockToken !== lease || job.status !== 'RUNNING') return
    const message =
      error instanceof ShopError
        ? error.message
        : 'Fulfillment failed; reconcile Printful before retrying.'
    const terminal = error instanceof ShopError && error.status === 409
    await prisma.fulfillmentJob.updateMany({
      where: { orderId, lockToken: lease, status: 'RUNNING' },
      data: {
        status: terminal || job.attempts >= 8 ? 'FAILED' : 'READY',
        lastError: message,
        lockToken: null,
        lockedAt: null,
        nextAttemptAt: new Date(
          Date.now() + Math.min(3600000, 30000 * 2 ** job.attempts),
        ),
      },
    })
    await prisma.merchOrder.update({
      where: { id: orderId },
      data: { lastError: message },
    })
    await queueNotice(orderId, 'error', String(job.attempts))
    console.error('Apparel fulfillment failed', {
      orderId,
      attempt: job.attempts,
    })
  }
}

export async function retryFulfillment(orderId: string) {
  const order = await prisma.merchOrder.findUniqueOrThrow({
    where: { id: orderId },
  })
  if (order.paymentStatus !== 'PAID' || order.cancelRequestedAt)
    throw new ShopError('Only paid, uncancelled orders can be retried.', 409)
  const result = await prisma.fulfillmentJob.updateMany({
    where: { orderId, status: { in: ['FAILED', 'HELD', 'READY'] } },
    data: {
      status: 'READY',
      attempts: 0,
      nextAttemptAt: new Date(),
      lastError: null,
    },
  })
  if (!result.count)
    throw new ShopError('A job is running or already complete.', 409)
  await runFulfillment(orderId)
}

export async function cancelAndRefund(orderId: string) {
  const order = await prisma.merchOrder.findUniqueOrThrow({
    where: { id: orderId },
  })
  if (
    !order.stripePaymentIntentId ||
    !['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)
  )
    throw new ShopError('Order is not refundable.', 409)
  // The cancellation request is durable before any remote work; workers must stop.
  await prisma.merchOrder.update({
    where: { id: orderId },
    data: { cancelRequestedAt: new Date() },
  })
  const job = await prisma.fulfillmentJob.findUnique({ where: { orderId } })
  if (
    job?.status === 'RUNNING' &&
    job.lockedAt &&
    job.lockedAt.getTime() > Date.now() - 5 * 60000
  )
    throw new ShopError(
      'Cancellation requested. Wait for the active worker, then retry.',
      409,
    )
  const remote = await findPrintfulOrder(externalId(orderId))
  if (remote) {
    verifyIdentity(order, remote)
    if (!['draft', 'canceled'].includes(remote.status))
      throw new ShopError(
        'Contact Printful to cancel this production order before refunding.',
        409,
      )
    if (remote.status === 'draft') {
      const cancelled = await printful<PFOrder>('/orders/' + remote.id, {
        method: 'DELETE',
      })
      if (cancelled.status !== 'canceled')
        throw new ShopError('Printful did not confirm cancellation.', 409)
    }
  }
  await prisma.fulfillmentJob.updateMany({
    where: { orderId },
    data: { status: 'HELD', lockToken: null, lockedAt: null },
  })
  await prisma.merchOrder.update({
    where: { id: orderId },
    data: { fulfillmentStatus: 'CANCELLED' },
  })
  // Stripe webhook is authoritative for refund success, including delayed/failed refunds.
  await getStripe().refunds.create(
    {
      payment_intent: order.stripePaymentIntentId,
      metadata: { orderType: 'apparel', merchOrderId: orderId },
    },
    { idempotencyKey: 'merch-full-refund-' + orderId },
  )
  await queueNotice(orderId, 'cancelled')
}

export async function runMerchJobs() {
  const jobs = await prisma.fulfillmentJob.findMany({
    where: {
      attempts: { lt: 8 },
      OR: [
        { status: 'READY', nextAttemptAt: { lte: new Date() } },
        {
          status: 'RUNNING',
          lockedAt: { lt: new Date(Date.now() - 5 * 60000) },
        },
      ],
    },
    take: 5,
    orderBy: { nextAttemptAt: 'asc' },
  })
  for (const job of jobs) await runFulfillment(job.orderId)
  // Poll a bounded set as a fallback when Printful webhook delivery is interrupted.
  const orders = await prisma.merchOrder.findMany({
    where: {
      printfulOrderId: { not: null },
      fulfillmentStatus: {
        in: ['SUBMITTED', 'IN_PRODUCTION', 'PARTIALLY_SHIPPED', 'HELD'],
      },
    },
    orderBy: { updatedAt: 'asc' },
    take: 5,
  })
  for (const order of orders) {
    try {
      await reconcileOrder(order.id)
    } catch {
      await queueNotice(order.id, 'error', 'reconcile')
    }
  }
  await sendNotices()
  return { processed: jobs.length }
}
