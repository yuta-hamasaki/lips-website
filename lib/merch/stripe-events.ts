import 'server-only'
import type Stripe from 'stripe'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getStripe } from '@/lib/stripe'
import { ShopError } from './rules'
import { queueNotice } from './email'
import { reconcileReturnRefunds } from './returns'

export async function processApparelEvent(
  event: Stripe.Event,
): Promise<boolean> {
  return handleApparelEvent(event)
}

export async function verifyCheckoutPayment(sessionId: string): Promise<boolean> {
  const session = await getStripe().checkout.sessions.retrieve(sessionId)
  if (session.metadata?.orderType !== 'apparel')
    throw new ShopError('Apparel metadata mismatch.', 409)
  // Recovery and webhook delivery use identical validation. The stable recovery
  // event ID makes reloads idempotent without pretending a URL is a paid event.
  await handleApparelEvent({
    id: 'checkout:' + session.id,
    type: 'checkout.session.completed',
    data: { object: session },
  }, session)
  return session.payment_status === 'paid'
}

export async function refreshApparelRefunds(paymentIntentId: string) {
  const payment = await getStripe().paymentIntents.retrieve(paymentIntentId)
  if (payment.metadata.orderType !== 'apparel')
    throw new ShopError('Apparel payment identity mismatch.', 409)
  const charge = typeof payment.latest_charge === 'string'
    ? payment.latest_charge : payment.latest_charge?.id
  if (!charge) throw new ShopError('Refund payment charge is unavailable.', 503)
  await handleApparelEvent({
    id: 'refund-recovery:' + paymentIntentId,
    type: 'charge.refunded',
    data: { object: { id: charge } as Stripe.Charge },
  })
}

async function handleApparelEvent(
  event: Pick<Stripe.Event, 'id' | 'type' | 'data'>,
  verifiedSession?: Stripe.Checkout.Session,
): Promise<boolean> {
  const supported = [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.expired',
    'checkout.session.async_payment_failed',
  ]
  if (supported.includes(event.type)) {
    const reference = event.data.object as Stripe.Checkout.Session
    if (reference.metadata?.orderType !== 'apparel') return false
    const session = verifiedSession || await getStripe().checkout.sessions.retrieve(reference.id)
    const id = session.metadata?.merchOrderId
    if (!id || session.metadata?.orderType !== 'apparel')
      throw new ShopError('Apparel metadata mismatch.', 409)
    const order = await prisma.merchOrder.findUniqueOrThrow({ where: { id } })
    if (
      session.id !== order.stripeSessionId ||
      session.client_reference_id !== id ||
      session.mode !== 'payment'
    )
      throw new ShopError('Apparel session mismatch.', 409)
    if (
      [
        'checkout.session.expired',
        'checkout.session.async_payment_failed',
      ].includes(event.type)
    ) {
      await prisma.merchOrder.updateMany({
        where: { id, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED', status: 'FAILED' },
      })
      return true
    }
    if (session.payment_status !== 'paid') return true
    const tax = session.total_details?.amount_tax ?? 0
    const discount = session.total_details?.amount_discount ?? 0
    if (
      session.currency !== 'cad' ||
      session.amount_subtotal !== order.subtotal ||
      session.total_details?.amount_shipping !== order.shipping ||
      discount !== order.discount ||
      session.amount_total !==
        order.subtotal + order.shipping - discount + tax ||
      (tax > 0 && !session.automatic_tax.enabled)
    )
      throw new ShopError('Apparel payment amount mismatch.', 409)
    const pi =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id
    if (!pi) throw new ShopError('Payment identity missing.', 409)
    let fee: number | null = null
    const payment = await getStripe().paymentIntents.retrieve(pi, {
      expand: ['latest_charge.balance_transaction'],
    })
    if (
      payment.status !== 'succeeded' ||
      payment.amount_received !== session.amount_total ||
      payment.metadata.merchOrderId !== id ||
      payment.currency !== 'cad'
    )
      throw new ShopError('Payment confirmation mismatch.', 409)
    const charge = payment.latest_charge
    if (
      charge &&
      typeof charge !== 'string' &&
      charge.balance_transaction &&
      typeof charge.balance_transaction !== 'string' &&
      charge.balance_transaction.currency === 'cad'
    )
      fee = charge.balance_transaction.fee
    try {
      await prisma.$transaction(
        async (tx) => {
          await tx.webhookEvent.create({
            data: { provider: 'stripe', eventId: event.id },
          })
          const fresh = await tx.merchOrder.findUniqueOrThrow({ where: { id } })
          // A refund may precede the completed-session delivery.
          const refunded = ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(
            fresh.paymentStatus,
          )
          await tx.merchOrder.update({
            where: { id },
            data: {
              stripePaymentIntentId: pi,
              total: session.amount_total!,
              tax,
              ...(fee !== null ? { stripeFee: fee } : {}),
              paidAt: fresh.paidAt || new Date(),
              ...(refunded
                ? {}
                : {
                    paymentStatus: 'PAID',
                    ...(!fresh.paidAt
                      ? {
                          status: fresh.cancelRequestedAt
                            ? 'CANCELLED'
                            : 'PAID',
                        }
                      : {}),
                  }),
            },
          })
          if (!refunded && !fresh.cancelRequestedAt)
            await tx.fulfillmentJob.upsert({
              where: { orderId: id },
              create: { orderId: id },
              update: {},
            })
          await tx.merchNotification.upsert({
            where: { dedupeKey: id + ':paid:' },
            create: { orderId: id, kind: 'paid', dedupeKey: id + ':paid:' },
            update: {},
          })
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    } catch (error) {
      if (!(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ))
        throw error
      if (
        !(await prisma.webhookEvent.findUnique({
          where: {
            provider_eventId: { provider: 'stripe', eventId: event.id },
          },
        }))
      )
        throw error
    }
    return true
  }
  if (
    [
      'charge.refunded',
      'refund.created',
      'refund.updated',
      'refund.failed',
    ].includes(event.type)
  ) {
    const refund = event.data.object as Stripe.Refund
    const chargeId =
      event.type === 'charge.refunded'
        ? (event.data.object as Stripe.Charge).id
        : typeof refund.charge === 'string'
          ? refund.charge
          : refund.charge?.id
    if (!chargeId) return false
    const source = await getStripe().charges.retrieve(chargeId)
    const pi =
      typeof source.payment_intent === 'string'
        ? source.payment_intent
        : source.payment_intent?.id
    if (!pi) return false
    const payment = await getStripe().paymentIntents.retrieve(pi)
    if (payment.metadata.orderType !== 'apparel') return false
    const charge = source
    const order = await prisma.merchOrder.findUniqueOrThrow({
      where: { id: payment.metadata.merchOrderId },
    })
    if (
      charge.currency !== 'cad' ||
      payment.metadata.merchOrderId !== order.id ||
      (order.stripePaymentIntentId && order.stripePaymentIntentId !== pi) ||
      charge.amount !== payment.amount_received
    )
      throw new ShopError('Refund identity mismatch.', 409)
    const refunds = await getStripe().refunds.list({
      charge: charge.id,
      limit: 100,
    })
    if (refunds.has_more)
      throw new ShopError('Refund history requires manual reconciliation.', 409)
    if (refunds.data.some((refund) => refund.currency !== 'cad' || !Number.isSafeInteger(refund.amount) || refund.amount < 0))
      throw new ShopError('Refund history is invalid.', 409)
    await reconcileReturnRefunds(order.id, refunds.data)
    const returnCase = await prisma.merchReturn.findUnique({ where: { orderId: order.id } })
    const reviewedReturn = returnCase && refunds.data.some((refund) =>
      refund.id === returnCase.stripeRefundId && refund.status === 'succeeded')
    const succeeded = refunds.data
      .filter((r) => r.status === 'succeeded')
      .reduce((total, r) => total + r.amount, 0)
    if (succeeded > charge.amount)
      throw new ShopError('Refund amount exceeds the payment.', 409)
    const full = succeeded === charge.amount
    // Pending and failed refunds never produce a successful refund notice.
    if (
      refunds.data.some(
        (r) =>
          r.status === 'pending' ||
          r.status === 'requires_action' ||
          r.status === 'failed',
      )
    ) {
      await prisma.merchOrder.update({
        where: { id: order.id },
        data: {
          cancelRequestedAt: new Date(),
          lastError:
            'Refund is pending, failed or requires action. Check Stripe.',
        },
      })
      await prisma.fulfillmentJob.updateMany({
        where: { orderId: order.id, status: { notIn: ['DONE', 'CANCELLING', 'CANCELLED'] } },
        data: { status: 'HELD' },
      })
      await queueNotice(order.id, 'error', 'refund-review')
    }
    await prisma.$transaction(async (tx) => {
      const updated = await tx.merchOrder.updateMany({
        where: { id: order.id, refundAmount: { lt: succeeded } },
        data: {
          stripePaymentIntentId: pi,
          refundAmount: succeeded,
          paymentStatus: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          ...(full ? { status: 'REFUNDED' } : {}),
          cancelRequestedAt: new Date(),
        },
      })
      if (updated.count) {
        await tx.fulfillmentJob.updateMany({
          where: { orderId: order.id, status: { notIn: ['DONE', 'CANCELLING', 'CANCELLED'] } },
          data: { status: 'HELD' },
        })
        await tx.merchNotification.upsert({
          where: { dedupeKey: order.id + ':refunded:' + succeeded },
          create: {
            orderId: order.id,
            kind: 'refunded',
            dedupeKey: order.id + ':refunded:' + succeeded,
          },
          update: {},
        })
      }
      // A full refund initiated in Stripe must also stop any remote order.
      // This durable intent never creates another refund: authoritative history
      // already contains the full amount. Reviewed shipped returns are excluded.
      if (full && !reviewedReturn) {
        await tx.merchOrder.update({
          where: { id: order.id },
          data: { cancelRefundRequestedAt: order.cancelRefundRequestedAt || new Date() },
        })
        await tx.fulfillmentJob.upsert({
          where: { orderId: order.id }, create: { orderId: order.id, status: 'CANCEL_READY' }, update: {},
        })
        await tx.fulfillmentJob.updateMany({
          where: { orderId: order.id, status: { notIn: ['RUNNING', 'CANCELLING', 'CANCELLED'] } },
          data: { status: 'CANCEL_READY', attempts: 0, nextAttemptAt: new Date() },
        })
      }
    })
    if (order.fulfillmentStatus !== 'CANCELLED' && !reviewedReturn)
      await queueNotice(order.id, 'error', 'refund-requires-cancellation')
    return true
  }
  return false
}
