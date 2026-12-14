import 'server-only'
import { createHash } from 'node:crypto'
import { ShopError, cents } from './rules'

// Printful REST API v1: Sync Products / Orders / Shipping for Manual/API Stores.
export class PrintfulError extends ShopError {
  constructor(public code: number) {
    super('Printful request failed (' + code + ').', code === 429 ? 503 : 502)
  }
}

// Store Sync Variant IDs as bigint in PostgreSQL; send JSON integers to Printful.
export function printfulId(value: number | bigint): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new ShopError('Invalid Printful identifier.', 502)
  return id
}

export async function printful<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!path.startsWith('/') || path.startsWith('//'))
    throw new Error('Invalid Printful path')
  const token = process.env.PRINTFUL_API_TOKEN
  const store = process.env.PRINTFUL_STORE_ID
  if (!token || !store || !/^\d+$/.test(store))
    throw new ShopError('Printful is not configured.', 503)
  for (let attempt = 0; ; attempt++) {
    let response: Response
    try {
      response = await fetch('https://api.printful.com' + path, {
        ...init,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
        headers: {
          ...init.headers,
          Authorization: 'Bearer ' + token,
          'X-PF-Store-Id': store,
          'Content-Type': 'application/json',
        },
      })
    } catch {
      throw new PrintfulError(504)
    }
    // Mutation timeouts are deliberately not blindly retried. Order workers reconcile external_id.
    if (response.status === 429 && attempt < 2) {
      const retry = Number(response.headers.get('retry-after') || 1)
      if (!Number.isFinite(retry) || retry > 4) throw new PrintfulError(429)
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(1, retry) * 1000),
      )
      continue
    }
    if (!response.ok) throw new PrintfulError(response.status)
    const body = (await response.json()) as { code: number; result: T }
    if (body.code !== 200 || body.result === undefined)
      throw new PrintfulError(body.code || 502)
    return body.result
  }
}

export type PFCosts = {
  currency: string
  subtotal: string
  shipping: string
  tax: string
  vat: string
  total: string
}
export type PFItem = {
  id: number
  external_id?: string
  sync_variant_id: number
  variant_id: number
  quantity: number
  price: string
  discontinued?: boolean
  out_of_stock?: boolean
  files?: unknown[]
  options?: unknown[]
}
export type PFShipment = {
  id: number
  carrier: string
  tracking_number: string
  tracking_url: string
  shipped_at?: number
  items?: { item_id: number; quantity: number }[]
}
export type PFOrder = {
  id: number
  external_id: string
  store: number
  status: string
  shipping: string
  recipient: Record<string, string>
  items: PFItem[]
  costs: PFCosts
  shipments: PFShipment[]
}
export type PFRate = {
  id: string
  name: string
  rate: string
  currency: string
  minDeliveryDays?: number
  maxDeliveryDays?: number
}

export function costSnapshot(costs: PFCosts) {
  if (!costs || costs.currency?.toUpperCase() !== 'CAD')
    throw new ShopError('Printful store costs must be in CAD.', 503)
  return {
    productionCost: cents(costs.subtotal),
    productionShipping: cents(costs.shipping),
    productionTax: cents(costs.tax || '0') + cents(costs.vat || '0'),
    productionTotal: cents(costs.total),
  }
}

export async function findPrintfulOrder(
  externalId: string,
): Promise<PFOrder | null> {
  try {
    return await printful<PFOrder>('/orders/@' + encodeURIComponent(externalId))
  } catch (error) {
    if (error instanceof PrintfulError && error.code === 404) return null
    throw error
  }
}

export function configurationHash(value: {
  files?: unknown[]
  options?: unknown[]
}): string {
  const canonical = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(canonical)
    if (input && typeof input === 'object')
      return Object.fromEntries(
        Object.entries(input)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, v]) => [key, canonical(v)]),
      )
    return input
  }
  if (!Array.isArray(value.files))
    throw new ShopError('Print configuration is unavailable.', 409)
  const files = value.files
    .filter(
      (f): f is Record<string, unknown> =>
        !!f &&
        typeof f === 'object' &&
        (f as { type?: string }).type !== 'preview',
    )
    .map((f) => {
      const hash = f.hash ?? null
      if (
        !Number.isSafeInteger(f.id) ||
        Number(f.id) <= 0 ||
        typeof f.type !== 'string' ||
        !f.type.trim() ||
        (hash !== null && (typeof hash !== 'string' || !hash))
      )
        throw new ShopError('Print file identity is unavailable.', 409)
      // Generated Sync Variant artwork can be ready with a null checksum.
      // Keep its file ID and placement in the snapshot; never use a preview URL
      // as a substitute or accept an unprocessed file without a checksum.
      if (
        (f.status !== undefined && f.status !== 'ok') ||
        (hash === null && f.status !== 'ok')
      )
        throw new ShopError(
          'Print file is not ready. Please try again after Printful finishes processing it.',
          409,
        )
      return {
        id: f.id,
        type: f.type,
        hash,
        position: f.position || null,
        options: f.options || [],
      }
    })
    .sort(
      (a, b) =>
        String(a.type).localeCompare(String(b.type)) ||
        Number(a.id) - Number(b.id),
    )
  if (!files.length)
    throw new ShopError('No production artwork is configured.', 409)
  const options = [...(value.options || [])].sort((a, b) =>
    JSON.stringify(canonical(a)).localeCompare(JSON.stringify(canonical(b))),
  )
  return createHash('sha256')
    .update(JSON.stringify(canonical({ files, options })))
    .digest('hex')
}
