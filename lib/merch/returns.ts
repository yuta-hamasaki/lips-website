import 'server-only'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { prisma } from '@/lib/prisma'
import { getStripe } from '@/lib/stripe'
import { ShopError } from './rules'
import { queueNotice } from './email'
import { verifyIdentity } from './fulfillment'
import type { PFOrder } from './printful'

const shipped = ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED']
function validateRefundHistory(refunds: Stripe.Refund[]) {
  if (refunds.some((refund) => refund.currency !== 'cad' || !Number.isSafeInteger(refund.amount) || refund.amount < 0))
    throw new ShopError('Refund history is invalid. Reconcile Stripe before taking action.', 409)
}
const note = (value: string) => {
  const text = value.trim()
  if (!text || text.length > 4000)
    throw new ShopError('理由・確認記録を1〜4000文字で入力してください。')
  return text
}

export async function openMerchReturn(orderId: string, reason: string) {
  const order = await prisma.merchOrder.findUniqueOrThrow({
    where: { id: orderId },
  })
  if (!order.paidAt || !shipped.includes(order.fulfillmentStatus))
    throw new ShopError('発送済みの注文で返品を受付できます。発送前はキャンセルを使用してください。', 409)
  return prisma.merchReturn.upsert({
    where: { orderId },
    create: { orderId, reason: note(reason) },
    update: {},
  })
}

// Printful v1 return callbacks are hints, not proof of return eligibility. Only
// record a case for a shipment found on the authenticated, re-fetched order.
export async function recordPackageReturn(
  orderId: string,
  remote: PFOrder,
  shipmentId: number,
  reason: string,
) {
  const order = await prisma.merchOrder.findUniqueOrThrow({
    where: { id: orderId },
  })
  verifyIdentity(order, remote)
  if (
    !Number.isSafeInteger(shipmentId) ||
    shipmentId <= 0 ||
    !remote.shipments?.some((shipment) => shipment.id === shipmentId)
  )
    throw new ShopError('Returned shipment does not belong to this order.', 409)
  const returnCase = await prisma.merchReturn.upsert({
    where: { orderId },
    create: {
      orderId,
      source: 'PRINTFUL',
      reason: 'Printful returned-package notification: ' + String(reason || 'Reason unavailable').slice(0, 2000),
      printfulShipmentId: shipmentId,
    },
    update: {},
  })
  const marker = '[Printful returned shipment ' + shipmentId + ']'
  if (returnCase.printfulShipmentId !== shipmentId && !returnCase.reviewNotes.includes(marker)) {
    const recorded = await prisma.merchReturn.updateMany({
      where: { id: returnCase.id, updatedAt: returnCase.updatedAt },
      data: {
        reviewNotes: [returnCase.reviewNotes, marker + ' Callback reason (requires review): ' + String(reason || 'Unavailable').slice(0, 2000)].filter(Boolean).join('\n\n'),
      },
    })
    if (!recorded.count) throw new ShopError('Return case changed while recording a shipment. Retry the callback.', 503)
  }
  await queueNotice(orderId, 'error', 'return-' + shipmentId)
}

export async function reviewMerchReturn(
  orderId: string,
  decision: 'approve' | 'reject' | 'received',
  notes: string,
  amount = 0,
  returnRequired = true,
) {
  const reviewNotes = note(notes)
  const row = await prisma.merchReturn.findUniqueOrThrow({
    where: { orderId },
    include: { order: true },
  })
  if (row.refundAttemptId || !['OPEN', 'APPROVED'].includes(row.status))
    throw new ShopError('この返品は変更できません。返金状況と対応記録を確認してください。', 409)
  if (decision === 'received' && (row.status !== 'APPROVED' || !row.returnRequired))
    throw new ShopError('返送が必要な承認済み返品だけを受領済みにできます。', 409)
  if (decision === 'approve' && (
    !Number.isSafeInteger(amount) || amount <= 0 ||
    amount > row.order.total - row.order.refundAmount ||
    !['PAID', 'PARTIALLY_REFUNDED'].includes(row.order.paymentStatus)
  ))
    throw new ShopError('返金額は未返金の支払額以内で指定してください。', 409)
  const updated = await prisma.merchReturn.updateMany({
    where: { id: row.id, status: row.status, refundAttemptId: null, updatedAt: row.updatedAt },
    data: {
      reviewNotes: row.reviewNotes ? row.reviewNotes + '\n\n' + reviewNotes : reviewNotes,
      status: decision === 'reject' ? 'REJECTED' : decision === 'received' ? 'RECEIVED' : 'APPROVED',
      ...(decision === 'approve' ? { refundAmount: amount, returnRequired, approvedAt: new Date() } : {}),
      ...(decision === 'received' ? { receivedAt: new Date() } : {}),
      lastError: null,
    },
  })
  if (!updated.count) throw new ShopError('返品情報が更新されました。再読み込みしてください。', 409)
}

export async function reconcileReturnRefunds(orderId: string, refunds: Stripe.Refund[]) {
  const row = await prisma.merchReturn.findUnique({ where: { orderId } })
  if (!row?.refundAttemptId) return
  const matching = refunds.filter((refund) =>
    refund.id === row.stripeRefundId || (
      refund.metadata?.orderType === 'apparel' &&
      refund.metadata?.merchOrderId === orderId &&
      refund.metadata?.merchReturnId === row.id &&
      refund.metadata?.refundAttemptId === row.refundAttemptId
    ),
  )
  if (!matching.length) return
  const refund = matching[0]
  if (matching.length !== 1 || refund.amount !== row.refundAmount || refund.currency !== 'cad') {
    await prisma.merchReturn.update({
      where: { id: row.id },
      data: { status: 'REVIEW', lastError: 'Refund identity or amount mismatch. Reconcile Stripe before taking action.' },
    })
    await queueNotice(orderId, 'error', 'return-refund-review')
    return
  }
  // A delayed create response can arrive after a succeeded-refund webhook.
  // Preserve that authoritative completion instead of returning to pending.
  if (row.completedAt && refund.status !== 'succeeded') return
  const failed = ['failed', 'canceled'].includes(refund.status || '')
  await prisma.merchReturn.update({
    where: { id: row.id },
    data: {
      stripeRefundId: refund.id,
      status: refund.status === 'succeeded'
        ? (row.status === 'REFUNDED' ? 'REFUNDED' : 'REFUND_CONFIRMED')
        : failed ? 'REVIEW' : 'REFUND_PENDING',
      ...(refund.status === 'succeeded' ? { completedAt: row.completedAt || new Date() } : {}),
      lastError: failed ? 'Stripe refund failed or was canceled. Review Stripe; do not issue a second refund blindly.' : null,
    },
  })
  if (failed) await queueNotice(orderId, 'error', 'return-refund-review')
}

export async function refreshMerchReturnRefund(orderId: string) {
  const row = await prisma.merchReturn.findUnique({ where: { orderId } })
  if (!row?.refundAttemptId) throw new ShopError('返品の返金依頼がありません。', 409)
  const order = await prisma.merchOrder.findUniqueOrThrow({ where: { id: orderId } })
  if (!order.stripePaymentIntentId) throw new ShopError('Payment identity missing.', 409)
  const stripe = getStripe()
  const payment = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId)
  if (payment.currency !== 'cad' || payment.amount_received !== order.total ||
      payment.metadata.orderType !== 'apparel' || payment.metadata.merchOrderId !== orderId)
    throw new ShopError('Return payment identity mismatch.', 409)
  const history = await stripe.refunds.list({ payment_intent: payment.id, limit: 100 })
  if (history.has_more) throw new ShopError('Refund history requires manual reconciliation.', 409)
  validateRefundHistory(history.data)
  await reconcileReturnRefunds(orderId, history.data)
  // Recover both the return case and the order ledger if Stripe webhook
  // delivery was interrupted. This only retrieves provider state.
  const { refreshApparelRefunds } = await import('./stripe-events')
  await refreshApparelRefunds(order.stripePaymentIntentId)
  await prisma.merchReturn.updateMany({
    where: { orderId, status: 'REFUND_CONFIRMED' },
    data: { status: 'REFUNDED' },
  })
}

export async function resumeMerchReturnRefund(orderId: string) {
  const row = await prisma.merchReturn.findUnique({ where: { orderId } })
  if (!row || !['REFUND_PENDING', 'REFUND_CONFIRMED'].includes(row.status)) return
  // A crash may occur after recording intent but before Stripe receives it.
  // Replay only that persisted intent, using the same safe idempotency window.
  if (row.status === 'REFUND_PENDING' && !row.stripeRefundId)
    await refundMerchReturn(orderId)
  await refreshMerchReturnRefund(orderId)
}

export async function refundMerchReturn(orderId: string) {
  let row = await prisma.merchReturn.findUniqueOrThrow({
    where: { orderId },
    include: { order: true },
  })
  if (['REFUNDED', 'REFUND_CONFIRMED'].includes(row.status)) return
  if (!row.approvedAt || (row.returnRequired && !row.receivedAt) ||
      !['APPROVED', 'RECEIVED', 'REFUND_PENDING'].includes(row.status))
    throw new ShopError('返品を承認し、必要な返送を受領してから返金してください。', 409)
  const order = row.order
  if (order.cancelRefundRequestedAt)
    throw new ShopError('キャンセル返金の処理中です。返品からの重複返金はできません。', 409)
  if (!order.stripePaymentIntentId || !order.paidAt || !shipped.includes(order.fulfillmentStatus))
    throw new ShopError('支払済み・発送済みの返品だけを返金できます。', 409)
  const stripe = getStripe()
  const payment = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId)
  if (payment.status !== 'succeeded' || payment.currency !== 'cad' ||
      payment.amount_received !== order.total || payment.metadata.orderType !== 'apparel' ||
      payment.metadata.merchOrderId !== orderId)
    throw new ShopError('Return payment identity mismatch.', 409)
  const history = await stripe.refunds.list({ payment_intent: payment.id, limit: 100 })
  if (history.has_more) throw new ShopError('Refund history requires manual reconciliation.', 409)
  validateRefundHistory(history.data)
  await reconcileReturnRefunds(orderId, history.data)
  row = await prisma.merchReturn.findUniqueOrThrow({ where: { orderId }, include: { order: true } })
  if (['REFUNDED', 'REFUND_CONFIRMED'].includes(row.status) || row.stripeRefundId) return
  if (row.status === 'REVIEW') throw new ShopError('Stripeの返金履歴を確認してください。自動再返金は停止しています。', 409)
  if (history.data.some((refund) => !['succeeded', 'failed', 'canceled'].includes(refund.status || '')))
    throw new ShopError('別の返金が処理中です。Stripeで完了を確認してください。', 409)
  const alreadyRefunded = history.data.filter((refund) => refund.status === 'succeeded').reduce((sum, refund) => sum + refund.amount, 0)
  if (!Number.isSafeInteger(row.refundAmount) || row.refundAmount <= 0 || row.refundAmount > payment.amount_received - alreadyRefunded)
    throw new ShopError('返金額が残りの支払額を超えています。Stripeの返金履歴を確認してください。', 409)
  // Stripe may discard idempotency keys after 24 hours. An ambiguous old request
  // must be reconciled by a person, never replayed with a potentially new charge.
  if (row.refundRequestedAt && row.refundRequestedAt.getTime() < Date.now() - 23 * 3600000) {
    await prisma.merchReturn.update({
      where: { id: row.id },
      data: { status: 'REVIEW', lastError: 'Refund outcome is uncertain beyond the safe retry window. Check Stripe before retrying.' },
    })
    await queueNotice(orderId, 'error', 'return-refund-review')
    throw new ShopError('返金依頼から時間が経過しています。Stripeで結果を確認してください。', 409)
  }
  if (!row.refundAttemptId) {
    const refundAttemptId = randomUUID()
    const claimed = await prisma.merchReturn.updateMany({
      where: {
        id: row.id, status: row.status, refundAttemptId: null,
        refundAmount: row.refundAmount, approvedAt: row.approvedAt,
        returnRequired: row.returnRequired, receivedAt: row.receivedAt,
        order: { cancelRefundRequestedAt: null },
      },
      data: { status: 'REFUND_PENDING', refundAttemptId, refundRequestedAt: new Date(), lastError: null },
    })
    if (!claimed.count) throw new ShopError('返金処理が開始されました。状況を再確認してください。', 409)
    row = { ...row, refundAttemptId }
  }
  try {
    const refund = await stripe.refunds.create({
      payment_intent: payment.id,
      amount: row.refundAmount,
      metadata: { orderType: 'apparel', merchOrderId: orderId, merchReturnId: row.id, refundAttemptId: row.refundAttemptId! },
    }, { idempotencyKey: 'merch-return-' + row.refundAttemptId })
    await reconcileReturnRefunds(orderId, [refund])
  } catch {
    await prisma.merchReturn.update({
      where: { id: row.id },
      data: { lastError: 'Refund request outcome needs reconciliation. Retry within the safe window to retrieve the same request.' },
    })
    await queueNotice(orderId, 'error', 'return-refund-review')
    throw new ShopError('返金結果を確認できません。Stripeの履歴を確認し、この画面から再確認してください。', 503)
  }
}
