import { notFound } from 'next/navigation'
import { getShopProduct, getShopProducts } from '@/lib/merch/catalog'
import { ProductDetail, ProductGrid } from '@/components/merch/store'
export const dynamic = 'force-dynamic'
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const p = await getShopProduct((await params).slug)
  return { title: p?.name || 'Product not found' }
}
export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const p = await getShopProduct((await params).slug)
  if (!p) notFound()
  const related = (await getShopProducts())
    .filter((i) => i.id !== p.id && i.collection.slug === p.collection.slug)
    .slice(0, 3)
  return (
    <>
      <ProductDetail product={p} />
      {related.length > 0 && (
        <ProductGrid products={related} title="Keep the rhythm." />
      )}
    </>
  )
}
