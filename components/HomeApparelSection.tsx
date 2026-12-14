import Link from 'next/link'
import Image from 'next/image'
import { ArrowUpRight } from 'lucide-react'
import { getShopProducts } from '@/lib/merch/catalog'
import type { ShopProduct } from '@/lib/merch/types'
import styles from './HomeApparelSection.module.css'

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
})

function ApparelCard({ product }: { product: ShopProduct }) {
  const variants = product.variants.filter((variant) => variant.available)
  const prices = variants.map((variant) => variant.price)
  const lowestPrice = prices.length ? Math.min(...prices) : null
  const image = product.images[0]
  const alternateImage = product.images[1]

  return (
    <Link className={styles.card} href={'/shop/' + product.slug}>
      <div className={styles.image}>
        {image ? (
          <Image
            src={image.url}
            alt={image.alt || product.name}
            fill
            unoptimized
            sizes="(max-width: 700px) 44vw, 31vw"
          />
        ) : (
          <span className={styles.imagePlaceholder}>LIPS APPAREL</span>
        )}
        {image && alternateImage && (
          <Image
            className={styles.alternateImage}
            src={alternateImage.url}
            alt=""
            fill
            unoptimized
            sizes="(max-width: 700px) 44vw, 31vw"
          />
        )}
        {(product.demo || !variants.length) && (
          <span className={styles.tag}>
            {product.demo ? 'Design preview' : 'Unavailable'}
          </span>
        )}
      </div>
      <div className={styles.details}>
        <p className={styles.category}>{product.category}</p>
        <h3>{product.name}</h3>
        <p className={styles.price}>
          {lowestPrice !== null
            ? `${prices.some((price) => price !== lowestPrice) ? 'From ' : ''}${money.format(lowestPrice / 100)} CAD`
            : 'Currently unavailable'}
        </p>
        <ArrowUpRight size={19} aria-hidden="true" />
      </div>
    </Link>
  )
}

export default async function HomeApparelSection() {
  let products: ShopProduct[]
  try {
    products = await getShopProducts()
  } catch {
    // A catalog outage must not prevent customers from browsing event tickets.
    console.error('Unable to load homepage apparel')
    return null
  }
  if (!products.length) return null

  return (
    <section className={styles.section} id="apparel" aria-labelledby="apparel-title">
      <div className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>LIPS APPAREL</p>
          <h2 id="apparel-title">MORE THAN <em>MUSIC.</em></h2>
        </div>
      </div>
      <div className={styles.grid}>
        {products.slice(0, 6).map((product) => (
          <ApparelCard key={product.id} product={product} />
        ))}
      </div>
      <div className={styles.more}>
        <Link className={styles.moreLink} href="/shop/products" aria-label="服をすべて見る">
          View More <ArrowUpRight size={18} aria-hidden="true" />
        </Link>
      </div>
    </section>
  )
}
