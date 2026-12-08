import Link from 'next/link'
import s from '@/components/merch/shop.module.css'
export default function ShopNotFound() {
  return (
    <main className={s.page}>
      <p className={s.eyebrow}>404 / NOT FOUND</p>
      <h1>This piece has left the floor.</h1>
      <p>
        We could not find this product or collection.
        商品が見つかりませんでした。
      </p>
      <Link className={s.textLink} href="/shop">
        Explore the collection ↗
      </Link>
    </main>
  )
}
