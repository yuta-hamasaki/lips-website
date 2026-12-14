import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { ShopError } from './rules'
export const tokenHash = (value: string) =>
  createHash('sha256').update(value).digest('hex')
export function trackingToken(orderId: string): string {
  const secret = process.env.MERCH_TRACKING_SECRET
  if (!secret || secret.length < 32)
    throw new ShopError('Order access is unavailable.', 503)
  return (
    orderId + '.' + createHmac('sha256', secret).update(orderId).digest('hex')
  )
}
export function equalSecret(a: string, b: string): boolean {
  const left = Buffer.from(tokenHash(a)),
    right = Buffer.from(tokenHash(b))
  return timingSafeEqual(left, right)
}
// Fixed global DB buckets are bounded and shared by every app instance.
export async function rateLimit(
  bucket: 'quote' | 'checkout' | 'track' | 'printful',
) {
  const now = new Date(),
    resetAt = new Date(Date.now() + 60000)
  const rows = await prisma.$queryRaw<Array<{ attempts: number }>>`
    INSERT INTO "MerchRateLimit" ("key", "attempts", "resetAt") VALUES (${bucket}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "MerchRateLimit"."resetAt" <= ${now} THEN 1 ELSE "MerchRateLimit"."attempts" + 1 END,
      "resetAt" = CASE WHEN "MerchRateLimit"."resetAt" <= ${now} THEN ${resetAt} ELSE "MerchRateLimit"."resetAt" END
    RETURNING "attempts"
  `
  if (rows[0].attempts > (bucket === 'quote' ? 30 : 120))
    throw new ShopError('Please try again in a minute.', 429)
}
