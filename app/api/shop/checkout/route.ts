import type { NextRequest } from 'next/server'
import { createCheckout } from '@/lib/merch/checkout'
import { rateLimit } from '@/lib/merch/access'
import { json, failure, shopBody } from '@/lib/merch/http'
export const runtime = 'nodejs'
export async function POST(request: NextRequest) {
  try {
    const body = await shopBody(request)
    await rateLimit('checkout')
    return json(await createCheckout(body.quoteId))
  } catch (error) {
    return failure(error)
  }
}
