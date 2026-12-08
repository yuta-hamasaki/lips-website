import { notFound } from 'next/navigation'
import { getShopProducts, getShopCollections } from '@/lib/merch/catalog'
import { ProductGrid } from '@/components/merch/store'
export const dynamic = 'force-dynamic'
export default async function CollectionPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const collection = (await getShopCollections()).find((c) => c.slug === slug)
  if (!collection) notFound()
  return (
    <main>
      <ProductGrid
        products={(await getShopProducts()).filter(
          (p) => p.collection.slug === slug,
        )}
        title={collection.name}
        description={collection.description}
        collection={slug}
      />
    </main>
  )
}
