import 'server-only'
import { prisma } from '@/lib/prisma'
import type { ShopProduct } from './types'
import { collections, mockProducts } from './mock'
export async function getShopProducts(): Promise<ShopProduct[]> {
  if (process.env.MERCH_DEMO_MODE === 'true') return mockProducts
  // Deployment may serve the existing ticket site before the additive migration is approved.
  if (process.env.MERCH_CATALOG_ENABLED !== 'true') return []
  const products = await prisma.product.findMany({
    where: { published: true, discontinued: false },
    include: {
      collection: true,
      images: { orderBy: { position: 'asc' } },
      variants: true,
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
  })
  return products.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    collection: {
      slug: p.collection.slug,
      name: p.collection.name,
      description: p.collection.description,
    },
    category: p.category,
    material: p.material,
    care: p.care,
    featured: p.featured,
    createdAt: p.createdAt.toISOString(),
    images: p.images.map((i) => ({
      url: i.url,
      alt: i.alt,
      ...(i.color ? { color: i.color } : {}),
    })),
    variants: p.variants.map((v) => ({
      id: v.id,
      size: v.size,
      color: v.color,
      colorCode: v.colorCode,
      price: v.price,
      available: v.active && v.available && v.price > 0 && v.currency === 'CAD',
      ...(v.imageUrl ? { imageUrl: v.imageUrl } : {}),
    })),
  }))
}
export async function getShopProduct(slug: string) {
  return (await getShopProducts()).find((p) => p.slug === slug)
}
export async function getShopCollections() {
  return collections
}
