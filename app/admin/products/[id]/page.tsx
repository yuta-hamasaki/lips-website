import Link from 'next/link'
import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { requireAdminSession } from '@/lib/require-admin-session'
import { ProductEditorForm } from '@/components/merch/ProductEditorForm'
import s from '@/components/merch/admin.module.css'
export const dynamic = 'force-dynamic'
export default async function EditProduct({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string; saved?: string }>
}) {
  await requireAdminSession()
  const { id } = await params,
    q = await searchParams,
    p = await prisma.product.findUnique({
      where: { id },
      include: { variants: true, images: { orderBy: { position: 'asc' } } },
    })
  if (!p) notFound()
  const collections = await prisma.collection.findMany({
    orderBy: { position: 'asc' },
  })
  return (
    <main className="admin-page">
      <section>
        <Link href="/admin/products">← 商品一覧</Link>
        <h1>{p.name}</h1>
        <p>
          Printful #{p.printfulProductId} · 同期:{' '}
          {p.syncedAt?.toISOString() || '未同期'}
        </p>
        {q.error && (
          <p role="alert" className={s.error}>
            {q.error}
          </p>
        )}
        {q.saved && <p role="status">保存しました。</p>}
        <form method="post" action="/api/admin/merch">
          <input type="hidden" name="action" value="sync" />
          <input type="hidden" name="id" value={p.id} />
          <button className="outline-button">Printful情報を再同期</button>
        </form>
        <ProductEditorForm>
          <input type="hidden" name="action" value="save" />
          <input type="hidden" name="id" value={p.id} />
          <div className={s.grid}>
            {[
              ['name', '商品名', p.name],
              ['slug', 'URL slug', p.slug],
              ['category', 'カテゴリー', p.category],
              ['position', '掲載順（小さい順）', String(p.position)],
            ].map(([key, label, value]) => (
              <label key={key}>
                {label}
                <input name={key} required defaultValue={value} />
              </label>
            ))}
            <label>
              コレクション
              <select name="collectionId" defaultValue={p.collectionId}>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {[
            ['description', '商品説明（公開時必須）', p.description],
            ['material', '素材・フィット（公開時必須）', p.material],
            ['care', '洗濯方法（公開時必須）', p.care],
            [
              'images',
              '画像（公開時必須。1行に HTTPS URL | alt text | 色。色は任意）',
              p.images
                .map((i) => [i.url, i.alt, i.color || ''].join(' | '))
                .join('\n'),
            ],
          ].map(([key, label, value]) => (
            <label key={key}>
              {label}
              <textarea
                name={key}
                rows={key === 'images' ? 6 : 4}
                defaultValue={value}
              />
            </label>
          ))}
          <p>
            公開するには上記4項目を入力し、下の表で販売するサイズ・色を1つ以上選んでください。公開を外すと、未入力の項目があっても下書き保存できます。
          </p>
          <div className={s.checks}>
            {[
              ['published', '公開', p.published],
              ['featured', '注目商品', p.featured],
              ['discontinued', '販売停止', p.discontinued],
            ].map(([key, label, value]) => (
              <label key={String(key)}>
                <input
                  type="checkbox"
                  name={String(key)}
                  defaultChecked={Boolean(value)}
                />
                {label}
              </label>
            ))}
          </div>
          <h2>バリエーション / CAD</h2>
          <p>
            原価はCADが確認できた参考値です。0は未取得を意味します。実際の製造原価・送料・税は注文見積もりで確定します。
          </p>
          <p>販売するバリエーションは「販売」にチェックを入れ、0より大きい販売価格を設定してください。</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>サイズ・色</th>
                  <th>販売価格</th>
                  <th>原価（参考）</th>
                  <th>粗利益（参考）</th>
                  <th>販売</th>
                  <th>在庫</th>
                  <th>Sync ID</th>
                </tr>
              </thead>
              <tbody>
                {p.variants.map((v) => (
                  <tr key={v.id}>
                    <td>
                      {v.size} / {v.color}
                    </td>
                    <td>
                      <input
                        type="number"
                        name={'price_' + v.id}
                        min="0"
                        step=".01"
                        required
                        defaultValue={(v.price / 100).toFixed(2)}
                        aria-label={v.size + ' ' + v.color + ' retail price'}
                      />
                    </td>
                    <td>{v.cost ? (v.cost / 100).toFixed(2) : '未取得'}</td>
                    <td>
                      {v.cost ? ((v.price - v.cost) / 100).toFixed(2) : '—'}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        name={'active_' + v.id}
                        defaultChecked={v.active}
                        aria-label={v.size + ' ' + v.color + ' active'}
                      />
                    </td>
                    <td>{v.available ? '販売可能' : '在庫なし / 未同期'}</td>
                    <td>{v.printfulSyncVariantId.toString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="outline-button">変更を保存</button>
        </ProductEditorForm>
      </section>
    </main>
  )
}
