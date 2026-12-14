import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { adminRequestOrigin } from '@/lib/admin-request-origin'
import { ShopError } from './rules'
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })
}
export function failure(error: unknown) {
  if (error instanceof ShopError)
    return json({ error: error.message }, error.status)
  console.error('Apparel request failed', { stage: 'api' })
  return json(
    { error: 'The shop is temporarily unavailable. Please try again.' },
    503,
  )
}
export async function shopBody(request: NextRequest) {
  if (!adminRequestOrigin(request))
    throw new ShopError('Invalid request origin.', 403)
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new ShopError('Expected JSON.')
  if (Number(request.headers.get('content-length')) > 32768)
    throw new ShopError('Request too large.', 413)
  const text = await request.text()
  if (text.length > 32768) throw new ShopError('Request too large.', 413)
  try {
    const body = JSON.parse(text)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error()
    return body as Record<string, unknown>
  } catch {
    throw new ShopError('Invalid request.')
  }
}
