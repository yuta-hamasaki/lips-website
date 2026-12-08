export class ShopError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
    this.name = 'ShopError'
  }
}

export function cents(value: unknown): number {
  const text = String(value)
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text))
    throw new ShopError('Invalid monetary amount.', 502)
  const [whole, fraction = ''] = text.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function decimal(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new ShopError('Invalid amount.')
  return Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0')
}

export type CartInput = { variantId: string; quantity: number }
export function cartInput(value: unknown): CartInput[] {
  if (!Array.isArray(value) || !value.length || value.length > 20)
    throw new ShopError('Choose between 1 and 20 items.')
  const grouped = new Map<string, number>()
  for (const item of value) {
    if (
      !item ||
      typeof item.variantId !== 'string' ||
      item.variantId.length > 100 ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 10
    )
      throw new ShopError('Invalid cart item.')
    grouped.set(
      item.variantId,
      (grouped.get(item.variantId) ?? 0) + item.quantity,
    )
  }
  if (
    [...grouped.values()].some((qty) => qty > 10) ||
    [...grouped.values()].reduce((a, b) => a + b, 0) > 30
  )
    throw new ShopError('Maximum 10 per variant and 30 per order.')
  return [...grouped].map(([variantId, quantity]) => ({ variantId, quantity }))
}

export type Recipient = {
  name: string
  email: string
  address1: string
  address2: string
  city: string
  state_code: string
  country_code: string
  zip: string
  phone: string
}
export function recipientInput(value: unknown, countries: string[]): Recipient {
  if (!value || typeof value !== 'object')
    throw new ShopError('Enter a delivery address.')
  const source = value as Record<string, unknown>
  const out = {} as Recipient
  for (const key of [
    'name',
    'email',
    'address1',
    'address2',
    'city',
    'state_code',
    'country_code',
    'zip',
    'phone',
  ] as const) {
    const input = source[key] ?? ''
    if (
      typeof input !== 'string' ||
      input.length > (key === 'email' ? 254 : 150) ||
      /[\x00-\x1f]/.test(input)
    )
      throw new ShopError('Invalid delivery information.')
    out[key] = input.trim()
  }
  out.country_code = out.country_code.toUpperCase()
  out.state_code = out.state_code.toUpperCase()
  if (!countries.includes(out.country_code))
    throw new ShopError('Delivery is unavailable in this country.')
  if (
    !out.name ||
    !out.address1 ||
    !out.city ||
    !out.zip ||
    !out.state_code ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)
  )
    throw new ShopError('Complete your name, email and delivery address.')
  if (
    out.country_code === 'CA' &&
    (!/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] ?\d[ABCEGHJ-NPRSTV-Z]\d$/i.test(
      out.zip,
    ) ||
      ![
        'AB',
        'BC',
        'MB',
        'NB',
        'NL',
        'NS',
        'NT',
        'NU',
        'ON',
        'PE',
        'QC',
        'SK',
        'YT',
      ].includes(out.state_code))
  )
    throw new ShopError('Enter a valid Canadian province and postal code.')
  return out
}

export function safeImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

export function canConfirm(env: Record<string, string | undefined>): boolean {
  return (
    env.NODE_ENV === 'production' &&
    env.PRINTFUL_AUTO_CONFIRM === 'true' &&
    env.MERCH_LIVE_FULFILLMENT === 'true'
  )
}
