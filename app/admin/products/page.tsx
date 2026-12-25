import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { requireAdminSession } from '@/lib/require-admin-session'
export const dynamic = 'force-dynamic'
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>
}) {
  await requireAdminSession()
  const q = await searchParams
  if (process.env.MERCH_CATALOG_ENABLED !== 'true')
    return (
      <main className="admin-page">
        <section>
          <h1>Apparel products</h1>
          <p>
            Apply the approved apparel migration and set
            MERCH_CATALOG_ENABLED=true to enable product administration. See
            docs/merch/OPERATIONS.md.
          </p>
        </section>
      </main>
    )
  const products = await prisma.product.findMany({
    include: { variants: true },
    orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
    take: 200,
  })
  return (
    <main className="admin-page">
      <section>
        <p className="micro">APPAREL / CATALOG</p>
        <h1>商品管理</h1>
        <p>
          Printfulから読み取り専用でインポートします。新商品と新バリエーションは非公開・販売停止で登録されます。価格・素材・画像を確認してから公開してください。
        </p>
        <p>
          再同期しても、LIPSで保存した商品情報・画像・販売価格・公開設定・「販売」のチェックは保持されます。Printfulの在庫・原価などは更新され、提供されなくなった商品やバリエーションは購入できなくなります。
        </p>
        {q.error && <p role="alert">{q.error}</p>}
        {q.saved && <p role="status">保存しました。</p>}
        <form method="post" action="/api/admin/merch">
          <input type="hidden" name="action" value="import" />
          <button className="outline-button">
            Printfulの商品をインポート・同期
          </button>
        </form>
        <p>
          <Link href="/admin/merch-orders">アパレル注文と売上 ↗</Link>
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>商品</th>
                <th>状態</th>
                <th>バリエーション</th>
                <th>Printful</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={'/admin/products/' + p.id}>{p.name} ↗</Link>
                  </td>
                  <td>
                    {p.discontinued
                      ? '販売停止'
                      : p.published
                        ? '公開'
                        : '非公開'}
                  </td>
                  <td>
                    {p.variants.filter((v) => v.active && v.available).length} /{' '}
                    {p.variants.length}
                  </td>
                  <td>{p.printfulProductId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
