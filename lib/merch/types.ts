export type ShopCollection = { slug: string; name: string; description: string }
export type ShopVariant = {
  id: string
  size: string
  color: string
  colorCode: string
  price: number
  available: boolean
  imageUrl?: string
}
export type ShopProduct = {
  id: string
  slug: string
  name: string
  description: string
  collection: ShopCollection
  category: string
  material: string
  care: string
  featured: boolean
  createdAt: string
  images: { url: string; alt: string; color?: string }[]
  variants: ShopVariant[]
  demo?: boolean
}
