import Link from 'next/link'
import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { requireAdminSession } from '@/lib/require-admin-session'
import type { Recipient } from '@/lib/merch/rules'
import s from '@/components/merch/admin.module.css'
export const dynamic = 'force-dynamic'
const money = (n: number) => 'CA$' + (n / 100).toFixed(2)
export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string; saved?: string }>
}) {
  await requireAdminSession()
  const { id } = await params,
    q = await searchParams,
    o = await prisma.merchOrder.findUnique({
      where: { id },
      include: {
        items: true,
        shipments: true,
        job: true,
        notifications: { orderBy: { createdAt: 'asc' } },
      },
    })
  if (!o) notFound()
  const address = o.recipient as unknown as Recipient
  const action = (kind: string, label: string) => (
    <form method="post" action="/api/admin/merch">
      <input type="hidden" name="action" value={kind} />
      <input type="hidden" name="id" value={id} />
      <button className="outline-button">{label}</button>
    </form>
  )
  return (
    <main className="admin-page">
      <section>
        <Link href="/admin/merch-orders">← 注文一覧</Link>
        <h1>{o.orderNumber}</h1>
        {q.error && (
          <p role="alert" className={s.error}>
            {q.error}
          </p>
        )}
        {q.saved && <p role="status">処理が完了しました。</p>}
        <p>
          決済: {o.paymentStatus} · 製造・配送: {o.fulfillmentStatus}
          <br />
          Stripe: {o.stripeSessionId}
          <br />
          Printful: {o.printfulOrderId || '未作成'}
          <br />
          キャンセル要求: {o.cancelRequestedAt?.toISOString() || 'なし'}
        </p>
        <div className={s.actions}>
          {action('refresh', 'Printful状況を再確認')}
          {action('retry', '発注を手動再試行')}
        </div>
        {o.lastError && (
          <div className={s.card}>
            <h2>要対応</h2>
            <p role="alert">{o.lastError}</p>
          </div>
        )}
        <div className={s.card}>
          <h2>配送先</h2>
          <p>
            {address.name}
            <br />
            {o.email}
            <br />
            {address.address1}
            <br />
            {address.address2}
            <br />
            {address.city}, {address.state_code} {address.zip}
            <br />
            {address.country_code}
            <br />
            {address.phone}
          </p>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>商品</th>
                <th>色・サイズ</th>
                <th>数量</th>
                <th>販売単価</th>
                <th>原価単価（登録時）</th>
              </tr>
            </thead>
            <tbody>
              {o.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.productName}</td>
                  <td>
                    {i.color} / {i.size}
                  </td>
                  <td>{i.quantity}</td>
                  <td>{money(i.unitPrice)}</td>
                  <td>{i.unitCost ? money(i.unitCost) : '未取得'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={s.card}>
          <p>
            商品小計: {money(o.subtotal)}
            <br />
            送料: {money(o.shipping)}
            <br />
            割引: {money(o.discount)}
            <br />
            税: {money(o.tax)}
            <br />
            合計: {money(o.total)}
            <br />
            Printful製造・送料・税・手数料合計: {money(o.productionTotal)}
            <br />
            Stripe手数料: {o.stripeFee === null ? '未取得' : money(o.stripeFee)}
            <br />
            返金: {money(o.refundAmount)}
          </p>
        </div>
        <div className={s.card}>
          <h2>配送情報</h2>
          {!o.shipments.length && <p>発送通知を待っています。</p>}
          {o.shipments.map((sh) => (
            <p key={sh.id}>
              {sh.carrier} · {sh.trackingNumber}
              <br />
              {sh.shippedAt?.toISOString()}
              {sh.trackingUrl && (
                <>
                  <br />
                  <a
                    href={sh.trackingUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    配送を追跡 ↗
                  </a>
                </>
              )}
            </p>
          ))}
        </div>
        <div className={s.card}>
          <h2>発注ジョブ</h2>
          <p>
            {o.job
              ? o.job.status + ' · ' + o.job.attempts + ' attempts'
              : 'なし'}
            <br />
            {o.job?.lastError}
            <br />
            次回: {o.job?.nextAttemptAt.toISOString()}
          </p>
        </div>
        <div className={s.card}>
          <h2>通知</h2>
          <p>
            REVIEW状態の再送はResendの履歴で送信済みでないことを確認し、RESENDと入力してください。
          </p>
          {o.notifications.map((n) => (
            <form key={n.id} method="post" action="/api/admin/merch">
              <p>
                {n.kind} · {n.status} · {n.attempts} attempts
              </p>
              <input type="hidden" name="action" value="email-retry" />
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="notificationId" value={n.id} />
              {n.status === 'REVIEW' && (
                <input
                  className={s.confirmation}
                  name="confirm"
                  aria-label="Type RESEND"
                  placeholder="RESEND"
                />
              )}
              <button
                className="outline-button"
                disabled={['SENT', 'SENDING'].includes(n.status)}
              >
                通知を再送
              </button>
            </form>
          ))}
        </div>
        <div className={s.card}>
          <h2>キャンセル・全額返金</h2>
          <p>
            製造前の注文に限り、Printfulのキャンセル確認後にStripeへ全額返金を依頼します。製造開始済み・状態不明の場合は停止します。Printful側で対応後に再度確認してください。
          </p>
          <form method="post" action="/api/admin/merch">
            <input type="hidden" name="action" value="refund" />
            <input type="hidden" name="id" value={id} />
            <label>
              確認のため REFUND {o.orderNumber} と入力
              <input
                className={s.confirmation}
                name="confirm"
                required
                autoComplete="off"
              />
            </label>
            <button
              className="outline-button"
              disabled={
                !['PAID', 'PARTIALLY_REFUNDED'].includes(o.paymentStatus)
              }
            >
              キャンセル・全額返金を実行
            </button>
          </form>
        </div>
      </section>
    </main>
  )
}
