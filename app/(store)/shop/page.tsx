import { getShopProducts } from '@/lib/merch/catalog'
import { ShopHome } from '@/components/merch/store'
export const dynamic = 'force-dynamic'
export default async function ShopPage() {
  return <ShopHome products={await getShopProducts()} />
}
