import type { Metadata } from 'next'
import { ApparelCatalog } from '@/components/merch/store'
import { getShopProducts } from '@/lib/merch/catalog'

export const metadata: Metadata = {
  title: 'All apparel / 服の一覧',
  description: 'Browse all LIPS apparel.',
}
export const dynamic = 'force-dynamic'

export default async function ApparelProductsPage() {
  return <ApparelCatalog products={await getShopProducts()} />
}
