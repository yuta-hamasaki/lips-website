import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { requireAdminSession } from '@/lib/require-admin-session'
import { merchAnalytics } from '@/lib/merch/analytics'
import s from '@/components/merch/admin.module.css'
export const dynamic = 'force-dynamic'
const money = (n: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    n / 100,
  )
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; after?: string }>
}) {
  await requireAdminSession()
  const q = await searchParams
  if (process.env.MERCH_CATALOG_ENABLED !== 'true')
    return (
      <main className="admin-page">
        <section>
          <h1>Apparel orders</h1>
          <p>
            Apparel administration is disabled until its migration and
            configuration are approved.
          </p>
        </section>
      </main>
    )
  const [orders, analytics] = await Promise.all([
    prisma.merchOrder.findMany({
      where: { stripeSessionId: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(q.after ? { cursor: { id: q.after }, skip: 1 } : {}),
    }),
    merchAnalytics(),
  ])
  const sum = analytics.totals._sum,
    net = analytics.netRevenue,
    profit = net - (sum.productionTotal || 0) - (sum.stripeFee || 0)
  return (
    <main className="admin-page">
      <section>
        <p className="micro">APPAREL / OPERATIONS</p>
        <h1>アパレル注文・売上</h1>
        <p>
          通貨
          CAD。イベント売上とは別集計です。見積もり原価を含む概算値です。返金による税調整、Printful返金、未取得のStripe手数料は会計帳簿で照合してください。
        </p>
        <p>
          <Link href="/admin/events">イベント売上 ↗</Link> ·{' '}
          <Link href="/admin/products">商品管理 ↗</Link>
        </p>
        {q.error && (
          <p role="alert" className={s.error}>
            {q.error}
          </p>
        )}
        <div className={s.metric}>
          {[
            ['売上（税抜・返金差引）', money(net)],
            ['製造原価', money(sum.productionCost || 0)],
            ['配送原価', money(sum.productionShipping || 0)],
            [
              '製造税・その他原価',
              money(
                (sum.productionTotal || 0) -
                  (sum.productionCost || 0) -
                  (sum.productionShipping || 0),
              ),
            ],
            ['Stripe手数料（取得済み）', money(sum.stripeFee || 0)],
            ['返金額', money(sum.refundAmount || 0)],
            ['概算利益', money(profit)],
            [
              '販売数',
              String(analytics.products.reduce((a, p) => a + p.units, 0)),
            ],
          ].map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        <form method="post" action="/api/admin/merch">
          <input type="hidden" name="action" value="run-jobs" />
          <button className="outline-button">保留中ジョブ・通知を実行</button>
        </form>
        <p>継続的な自動処理には /api/merch/jobs の定期実行が必要です。</p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>注文</th>
                <th>顧客</th>
                <th>合計</th>
                <th>決済</th>
                <th>製造・配送</th>
                <th>Printful</th>
                <th>作成日</th>
              </tr>
            </thead>
            <tbody>
              {orders.slice(0, 50).map((o) => (
                <tr key={o.id}>
                  <td>
                    <Link href={'/admin/merch-orders/' + o.id}>
                      {o.orderNumber} ↗
                    </Link>
                  </td>
                  <td>{o.email}</td>
                  <td>{money(o.total)}</td>
                  <td>{o.paymentStatus}</td>
                  <td>{o.fulfillmentStatus}</td>
                  <td>{o.printfulOrderId || '—'}</td>
                  <td>{o.createdAt.toISOString().slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {orders.length > 50 && (
          <Link href={'/admin/merch-orders?after=' + orders[49].id}>
            次の50件 →
          </Link>
        )}
        {[
          ['商品別（上位50件）', analytics.products],
          ['コレクション別', analytics.collections],
        ].map(([title, rows]) => (
          <div key={String(title)} className={s.card}>
            <h2>{String(title)}</h2>
            <p>
              割引・送料・税・返金を配賦する前の商品価格に基づく販売金額です。
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>販売数</th>
                    <th>販売金額</th>
                  </tr>
                </thead>
                <tbody>
                  {(rows as typeof analytics.products).map((r) => (
                    <tr key={r.name}>
                      <td>{r.name}</td>
                      <td>{r.units}</td>
                      <td>{money(r.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </section>
    </main>
  )
}
