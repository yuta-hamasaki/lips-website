import 'server-only'
import { ShopError } from './rules'

export function shopConfig() {
  const countries = (process.env.MERCH_SHIPPING_COUNTRIES || 'CA')
    .split(',')
    .map((c) => c.trim().toUpperCase())
  if (!countries.length || countries.some((c) => !/^[A-Z]{2}$/.test(c)))
    throw new ShopError('Shop delivery configuration is incomplete.', 503)
  const taxMode = process.env.MERCH_TAX_MODE
  if (!['automatic', 'none'].includes(taxMode || ''))
    throw new ShopError('The shop is waiting for its tax configuration.', 503)
  if (
    !process.env.MERCH_TRACKING_SECRET ||
    process.env.MERCH_TRACKING_SECRET.length < 32
  )
    throw new ShopError('The shop is not configured.', 503)
  if (
    process.env.MERCH_CHECKOUT_ENABLED !== 'true' ||
    process.env.MERCH_DEMO_MODE === 'true'
  )
    throw new ShopError('Checkout is not open yet.', 503)
  if (
    process.env.MERCH_POLICIES_CONFIRMED !== 'true' ||
    !process.env.MERCH_RETURNS_POLICY ||
    !process.env.MERCH_SHIPPING_POLICY
  )
    throw new ShopError(
      'The shop is waiting for its delivery and return terms.',
      503,
    )
  if (
    !process.env.MERCH_ADMIN_EMAIL ||
    !process.env.RESEND_API_KEY ||
    !(process.env.MERCH_FROM_EMAIL || process.env.RESEND_FROM_EMAIL)
  )
    throw new ShopError('Order notifications are not configured yet.', 503)
  if (
    process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_') &&
    (process.env.NODE_ENV !== 'production' ||
      process.env.MERCH_LIVE_PAYMENTS !== 'true')
  )
    throw new ShopError('Live checkout is disabled.', 503)
  return { countries, taxMode, currency: 'CAD' as const }
}
