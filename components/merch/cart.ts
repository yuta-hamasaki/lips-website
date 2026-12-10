export const CART_STORAGE_KEY = 'lips-merch-cart-v1'

export type CartItem = {
  lineId: string
  variantId: string
  slug: string
  name: string
  size: string
  color: string
  image: string
  price: number
  quantity: number
  demo: boolean
}
type CheckoutSnapshot = {
  quoteId: string
  items: Pick<CartItem, 'lineId' | 'variantId' | 'quantity'>[]
}
export type CartState = { items: CartItem[]; checkouts: CheckoutSnapshot[] }
export const emptyCart = (): CartState => ({ items: [], checkouts: [] })
export const cartLineId = () =>
  globalThis.crypto?.randomUUID?.() ||
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length < 1000
const validQuantity = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 10

export function readCart(value: unknown): CartState {
  const envelope =
    value && typeof value === 'object' ? (value as Partial<CartState>) : {}
  const source = Array.isArray(value) ? value : envelope.items
  if (!Array.isArray(source)) return emptyCart()
  const ids = new Set<string>(),
    lines = new Set<string>()
  const items = source
    .filter((item): item is CartItem => {
      const valid =
        item &&
        ['variantId', 'slug', 'name', 'size', 'color', 'image'].every(
          (key) => typeof item[key] === 'string' && item[key].length < 1000,
        ) &&
        /^[a-z0-9-]+$/i.test(item.slug) &&
        (/^\/(?!\/)/.test(item.image) || /^https:\/\//.test(item.image)) &&
        Number.isSafeInteger(item.price) &&
        item.price >= 0 &&
        item.price < 10000000 &&
        validQuantity(item.quantity) &&
        typeof item.demo === 'boolean' &&
        !ids.has(item.variantId)
      if (valid) ids.add(item.variantId)
      return valid
    })
    .slice(0, 20)
    .map((item) => {
      // Old bags had no line identity. Give them one before taking any checkout snapshot.
      const lineId =
        validId(item.lineId) && !lines.has(item.lineId)
          ? item.lineId
          : cartLineId()
      lines.add(lineId)
      return { ...item, lineId }
    })
  const quotes = new Set<string>()
  const checkouts = Array.isArray(envelope.checkouts)
    ? envelope.checkouts
        .filter((entry): entry is CheckoutSnapshot => {
          if (
            !entry ||
            !/^[0-9a-f-]{36}$/.test(entry.quoteId) ||
            quotes.has(entry.quoteId) ||
            !Array.isArray(entry.items) ||
            !entry.items.length ||
            entry.items.length > 20
          ) return false
          const seen = new Set<string>()
          const valid = entry.items.every((item) => {
            if (
              !item ||
              !validId(item.lineId) ||
              !validId(item.variantId) ||
              !validQuantity(item.quantity) ||
              seen.has(item.lineId)
            ) return false
            seen.add(item.lineId)
            return true
          })
          if (valid) quotes.add(entry.quoteId)
          return valid
        })
        .slice(-20)
    : []
  return { items, checkouts }
}

export function rememberCheckout(
  cart: CartState,
  quoteId: string,
  purchased: CartItem[],
): CartState {
  if (
    !/^[0-9a-f-]{36}$/.test(quoteId) ||
    !purchased.length ||
    cart.checkouts.some((entry) => entry.quoteId === quoteId)
  ) return cart
  return {
    ...cart,
    checkouts: [
      ...cart.checkouts,
      {
        quoteId,
        items: purchased.map(({ lineId, variantId, quantity }) => ({
          lineId,
          variantId,
          quantity,
        })),
      },
    ].slice(-20),
  }
}

export function completeCheckout(cart: CartState, quoteId: string): CartState {
  const checkout = cart.checkouts.find((entry) => entry.quoteId === quoteId)
  if (!checkout) return cart
  return {
    items: cart.items.flatMap((item) => {
      const purchased = checkout.items.find(
        (line) => line.lineId === item.lineId && line.variantId === item.variantId,
      )
      const quantity = item.quantity - (purchased?.quantity || 0)
      return quantity > 0 ? [{ ...item, quantity }] : []
    }),
    // Persist the consumed snapshot and bag together so reloads cannot consume it twice.
    checkouts: cart.checkouts.filter((entry) => entry.quoteId !== quoteId),
  }
}
