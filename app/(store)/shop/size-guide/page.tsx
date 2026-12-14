import Link from 'next/link'
import { getShopProduct, getShopProducts } from '@/lib/merch/catalog'
import { prisma } from '@/lib/prisma'
import { printful } from '@/lib/merch/printful'
import s from '@/components/merch/shop.module.css'
type Guide = {
  available_sizes: string[]
  size_tables: {
    type: string
    unit: string
    description?: string
    measurements: {
      type_label: string
      values: {
        size: string
        value?: string
        min_value?: string
        max_value?: string
      }[]
    }[]
  }[]
}
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Size guide' }
export default async function SizeGuide({
  searchParams,
}: {
  searchParams: Promise<{ product?: string }>
}) {
  const slug = (await searchParams).product,
    products = await getShopProducts(),
    product = slug ? await getShopProduct(slug) : null
  let guide: Guide | null = null
  if (product && !product.demo) {
    try {
      const variant = await prisma.productVariant.findFirst({
        where: { productId: product.id },
      })
      if (variant) {
        const info = await printful<{ product: { id: number } }>(
          '/products/variant/' + variant.printfulVariantId,
        )
        guide = await printful<Guide>(
          '/products/' + info.product.id + '/sizes?unit=cm',
        )
      }
    } catch {
      /* Display an honest unavailable state rather than invented measurements. */
    }
  }
  return (
    <main className={s.policy}>
      <p className={s.eyebrow}>THE RIGHT FIT / サイズガイド</p>
      <h1>Find your rhythm.</h1>
      <p>
        Fit varies by garment. Choose your product for measurements supplied by
        Printful. Compare a favorite garment laid flat, and check the
        measurement type and units.
        商品によりサイズが異なります。お持ちの洋服と寸法を比較してください。
      </p>
      <form>
        <label>
          Product / 商品{' '}
          <select name="product" defaultValue={slug || ''}>
            <option value="">Select a product</option>
            {products.map((p) => (
              <option key={p.id} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        </label>{' '}
        <button type="submit">View guide ↗</button>
      </form>
      {product && <h2>{product.name}</h2>}
      {guide?.size_tables?.length
        ? guide.size_tables.map((table, n) => (
            <div key={n}>
              <h2>
                {table.type.replaceAll('_', ' ')} ({table.unit})
              </h2>
              {table.description && (
                <p>{table.description.replace(/<[^>]*>/g, ' ')}</p>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Measurement</th>
                      {guide.available_sizes.map((z) => (
                        <th key={z}>{z}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.measurements.map((m, i) => (
                      <tr key={i}>
                        <td>{m.type_label}</td>
                        {guide.available_sizes.map((z) => {
                          const v = m.values.find((v) => v.size === z)
                          return (
                            <td key={z}>
                              {v?.value ||
                                (v?.min_value && v.max_value
                                  ? v.min_value + '–' + v.max_value
                                  : '—')}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        : product && (
            <p>
              {product.demo
                ? 'Measurements are unavailable for design previews. Final measurements will follow the imported garment. プレビュー商品の寸法は未確定です。'
                : 'The size guide is temporarily unavailable. Please contact LIPS before ordering. サイズガイドは現在確認できません。ご注文前にお問い合わせください。'}
            </p>
          )}
      <Link href="/shop/products">Back to all apparel ↗</Link>
    </main>
  )
}
