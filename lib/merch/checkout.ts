import 'server-only'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { prisma } from '@/lib/prisma'
import { getStripe } from '@/lib/stripe'
import { appUrl } from '@/lib/env'
import { shopConfig } from './config'
import {
  cartInput,
  recipientInput,
  ShopError,
  cents,
  type Recipient,
} from './rules'
import {
  printful,
  printfulId,
  costSnapshot,
  configurationHash,
  type PFCosts,
  type PFRate,
} from './printful'
import { trackingToken, tokenHash } from './access'

export async function validateVariants(
  items: { variantId: string; quantity: number }[],
) {
  const variants = await prisma.productVariant.findMany({
    where: { id: { in: items.map((i) => i.variantId) } },
    include: {
      product: {
        include: {
          collection: true,
          images: { orderBy: { position: 'asc' }, take: 1 },
        },
      },
    },
  })
  if (variants.length !== items.length)
    throw new ShopError('A cart item no longer exists.', 409)
  const configurations = new Map<string, string>()
  for (const variant of variants) {
    if (
      !variant.active ||
      !variant.available ||
      !variant.product.published ||
      variant.product.discontinued ||
      variant.price <= 0 ||
      variant.currency !== 'CAD'
    )
      throw new ShopError(
        'A selected item is unavailable. Update your bag.',
        409,
      )
    const remote = await printful<{
      id: number
      sync_product_id: number
      variant_id: number
      synced: boolean
      is_ignored: boolean
      availability_status?: string
      files: unknown[]
      options: unknown[]
    }>('/store/variants/' + variant.printfulSyncVariantId)
    if (
      remote.id !== printfulId(variant.printfulSyncVariantId) ||
      remote.sync_product_id !== variant.product.printfulProductId ||
      !remote.synced ||
      remote.is_ignored ||
      remote.variant_id !== variant.printfulVariantId ||
      ['discontinued', 'out_of_stock'].includes(
        remote.availability_status || '',
      )
    )
      throw new ShopError('A selected variation is unavailable.', 409)
    configurations.set(variant.id, configurationHash(remote))
    const catalog = await printful<{
      variant: { id: number; in_stock: boolean }
    }>('/products/variant/' + variant.printfulVariantId)
    if (
      catalog.variant?.id !== variant.printfulVariantId ||
      catalog.variant.in_stock !== true
    )
      throw new ShopError('A selected variation is out of stock.', 409)
  }
  return variants.map((v) => ({
    ...v,
    printfulConfigHash: configurations.get(v.id)!,
  }))
}

async function promotion(code: unknown, subtotal: number) {
  if (code === undefined || code === '')
    return { discount: 0, promotionCodeId: null }
  if (typeof code !== 'string' || !/^[a-z0-9]{1,64}$/i.test(code))
    throw new ShopError('Invalid discount code.')
  const found = (
    await getStripe().promotionCodes.list({ code, active: true, limit: 1 })
  ).data[0]
  const coupon = found?.coupon
  if (
    !found ||
    !coupon?.valid ||
    found.customer ||
    coupon.applies_to?.products?.length ||
    (found.expires_at && found.expires_at * 1000 <= Date.now()) ||
    (found.max_redemptions && found.times_redeemed >= found.max_redemptions)
  )
    throw new ShopError('This discount code is unavailable.')
  if (
    found.restrictions.minimum_amount &&
    (found.restrictions.minimum_amount_currency !== 'cad' ||
      subtotal < found.restrictions.minimum_amount)
  )
    throw new ShopError('The discount minimum has not been reached.')
  if (coupon.amount_off && coupon.currency !== 'cad')
    throw new ShopError('This discount is not available in CAD.')
  const discount = Math.min(
    subtotal,
    coupon.percent_off
      ? Math.round((subtotal * coupon.percent_off) / 100)
      : coupon.amount_off || 0,
  )
  return { discount, promotionCodeId: found.id }
}

export async function createQuote(body: Record<string, unknown>) {
  const config = shopConfig()
  const input = cartInput(body.items),
    recipient = recipientInput(body.recipient, config.countries)
  const variants = await validateVariants(input)
  const subtotal = variants.reduce(
    (sum, v) =>
      sum + v.price * input.find((i) => i.variantId === v.id)!.quantity,
    0,
  )
  const items = variants.map((v) => ({
    sync_variant_id: printfulId(v.printfulSyncVariantId),
    variant_id: v.printfulVariantId,
    quantity: input.find((i) => i.variantId === v.id)!.quantity,
  }))
  const rates = await printful<PFRate[]>('/shipping/rates', {
    method: 'POST',
    body: JSON.stringify({
      recipient,
      items: items.map((i) => ({
        variant_id: i.variant_id,
        quantity: i.quantity,
      })),
      currency: config.currency,
    }),
  })
  const eligible = rates.filter(
    (r) => r.currency?.toUpperCase() === config.currency,
  )
  eligible.sort((a, b) => cents(a.rate) - cents(b.rate))
  if (!eligible.length)
    throw new ShopError(
      'No shipping service is available for this address.',
      409,
    )
  const selected =
    eligible.find((r) => r.id === body.shippingMethod) ?? eligible[0]
  const estimate = await printful<{ costs: PFCosts }>(
    '/orders/estimate-costs',
    {
      method: 'POST',
      body: JSON.stringify({
        recipient,
        items: items.map((i) => ({
          sync_variant_id: i.sync_variant_id,
          quantity: i.quantity,
        })),
        shipping: selected.id,
      }),
    },
  )
  const cost = costSnapshot(estimate.costs)
  // Estimate-costs applies store shipping settings; this is the charged shipping snapshot.
  const shipping = cost.productionShipping
  const promo = await promotion(body.discountCode, subtotal)
  const total = subtotal + shipping - promo.discount
  if (total < cost.productionTotal || total < 50)
    throw new ShopError(
      'This order requires a price review. Please contact LIPS.',
      409,
    )
  const id = randomUUID(),
    quoteExpiresAt = new Date(Date.now() + 30 * 60000)
  await prisma.merchOrder.create({
    data: {
      id,
      orderNumber: 'LIPS-' + randomUUID().slice(0, 8).toUpperCase(),
      trackingToken: tokenHash(trackingToken(id)),
      email: recipient.email,
      recipient,
      currency: config.currency,
      subtotal,
      shipping,
      ...promo,
      total,
      ...cost,
      approvedProductionTotal: cost.productionTotal,
      shippingMethod: selected.id,
      quoteExpiresAt,
      items: {
        create: variants.map((v) => ({
          productId: v.productId,
          variantId: v.id,
          productName: v.product.name,
          collectionName: v.product.collection.name,
          collectionSlug: v.product.collection.slug,
          size: v.size,
          color: v.color,
          imageUrl: v.imageUrl || v.product.images[0]?.url,
          quantity: input.find((i) => i.variantId === v.id)!.quantity,
          unitPrice: v.price,
          unitCost: v.cost,
          printfulSyncVariantId: v.printfulSyncVariantId,
          printfulVariantId: v.printfulVariantId,
          printfulConfigHash: v.printfulConfigHash,
        })),
      },
    },
  })
  return {
    quoteId: id,
    subtotal,
    shipping,
    discount: promo.discount,
    tax: 0,
    total,
    currency: config.currency,
    taxMode: config.taxMode,
    expiresAt: quoteExpiresAt.toISOString(),
    shippingService: selected.name,
  }
}

export async function createCheckout(quoteId: unknown) {
  const config = shopConfig()
  if (typeof quoteId !== 'string' || !/^[0-9a-f-]{36}$/.test(quoteId))
    throw new ShopError('Invalid quote.')
  const order = await prisma.merchOrder.findUnique({
    where: { id: quoteId },
    include: { items: true },
  })
  if (!order || order.paymentStatus !== 'PENDING' || order.cancelRequestedAt)
    throw new ShopError('This quote is unavailable.', 409)
  if (order.stripeSessionId) {
    const existing = await getStripe().checkout.sessions.retrieve(
      order.stripeSessionId,
    )
    if (existing.status === 'open' && existing.url) return { url: existing.url }
    throw new ShopError('This checkout has ended. Request a new quote.', 409)
  }
  if (order.quoteExpiresAt.getTime() <= Date.now())
    throw new ShopError('Your quote expired. Calculate shipping again.', 409)
  const variants = await validateVariants(
    order.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
  )
  if (
    variants.some((v) => {
      const i = order.items.find((i) => i.variantId === v.id)!
      return (
        v.price !== i.unitPrice ||
        v.printfulSyncVariantId !== i.printfulSyncVariantId ||
        v.printfulVariantId !== i.printfulVariantId ||
        v.printfulConfigHash !== i.printfulConfigHash
      )
    })
  )
    throw new ShopError('An item changed. Request a new quote.', 409)
  const estimate = await printful<{ costs: PFCosts }>(
    '/orders/estimate-costs',
    {
      method: 'POST',
      body: JSON.stringify({
        recipient: order.recipient,
        shipping: order.shippingMethod,
        items: order.items.map((i) => ({
          sync_variant_id: printfulId(i.printfulSyncVariantId),
          quantity: i.quantity,
        })),
      }),
    },
  )
  const current = costSnapshot(estimate.costs)
  if (
    current.productionTotal > order.productionTotal ||
    current.productionShipping !== order.productionShipping
  )
    throw new ShopError(
      'Shipping or production costs changed. Calculate shipping again.',
      409,
    )
  const recipient = order.recipient as unknown as Recipient
  const address = {
    line1: recipient.address1,
    line2: recipient.address2 || undefined,
    city: recipient.city,
    state: recipient.state_code,
    postal_code: recipient.zip,
    country: recipient.country_code,
  }
  const customer = await getStripe().customers.create(
    {
      name: recipient.name,
      email: order.email,
      address,
      shipping: {
        name: recipient.name,
        address,
        phone: recipient.phone || undefined,
      },
    },
    { idempotencyKey: 'merch-customer-' + order.id },
  )
  const metadata = { orderType: 'apparel', merchOrderId: order.id }
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'payment',
    payment_method_types: ['card'],
    customer: customer.id,
    billing_address_collection: 'required',
    client_reference_id: order.id,
    metadata,
    automatic_tax: { enabled: config.taxMode === 'automatic' },
    line_items: order.items.map((item) => ({
      price_data: {
        currency: 'cad',
        unit_amount: item.unitPrice,
        tax_behavior: 'exclusive',
        product_data: {
          name: item.productName + ' / ' + item.color + ' / ' + item.size,
          ...(process.env.MERCH_STRIPE_TAX_CODE
            ? { tax_code: process.env.MERCH_STRIPE_TAX_CODE }
            : {}),
        },
      },
      quantity: item.quantity,
    })),
    shipping_options: [
      {
        shipping_rate_data: {
          display_name: 'Delivery · ' + order.shippingMethod,
          type: 'fixed_amount',
          fixed_amount: { amount: order.shipping, currency: 'cad' },
          tax_behavior: 'exclusive',
        },
      },
    ],
    ...(order.promotionCodeId
      ? { discounts: [{ promotion_code: order.promotionCodeId }] }
      : {}),
    payment_intent_data: {
      metadata,
      // Stripe rejects explicit PaymentIntent shipping with automatic tax.
      // Tax uses the saved Customer.shipping address created from this quote.
      ...(config.taxMode === 'automatic'
        ? {}
        : {
            shipping: {
              name: recipient.name,
              address,
              phone: recipient.phone || undefined,
            },
          }),
    },
    // Fixed expiry keeps retries byte-for-byte identical under the Stripe idempotency key.
    expires_at: Math.floor(order.createdAt.getTime() / 1000) + 3600,
    success_url:
      appUrl() +
      '/shop/success?session_id={CHECKOUT_SESSION_ID}&token=' +
      trackingToken(order.id),
    cancel_url: appUrl() + '/shop/checkout?cancelled=1',
  }
  const session = await getStripe().checkout.sessions.create(params, {
    idempotencyKey: 'merch-checkout-' + order.id,
  })
  if (!session.url) throw new ShopError('Checkout is unavailable.', 502)
  const discount = session.total_details?.amount_discount ?? order.discount
  if (order.subtotal + order.shipping - discount < order.productionTotal) {
    await getStripe().checkout.sessions.expire(session.id)
    throw new ShopError('This discount requires a price review.', 409)
  }
  await prisma.merchOrder.update({
    where: { id: order.id },
    data: { stripeSessionId: session.id, discount },
  })
  return { url: session.url }
}
