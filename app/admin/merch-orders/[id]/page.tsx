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
        returnCase: true,
        notifications: { orderBy: { createdAt: 'asc' } },
      },
    })
  if (!o) notFound()
  const address = o.recipient as unknown as Recipient
  const returns = o.returnCase
  const returnAction = (kind: string) => <>
    <input type="hidden" name="action" value={kind} />
    <input type="hidden" name="id" value={id} />
  </>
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
        {q.saved && <p role="status">操作を受け付けました。下の最新状態をご確認ください。</p>}
        {o.cancelRefundRequestedAt && o.job?.status !== 'CANCELLED' && (
          <p role="status">
            キャンセル・返金の要求を記録しています。Printfulの停止確認とStripeの返金完了まで処理を継続します。要対応の表示がある場合は内容を確認してください。
          </p>
        )}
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
            製造前の下書き・受付待ち注文に限り、Printfulのキャンセル確認後にStripeへ未返金分の返金を依頼します。製造開始済み・状態不明の場合は停止します。Printful側で対応後に再度確認してください。発送後の返品は下の返品対応を使用してください。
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
              キャンセル・返金を依頼
            </button>
          </form>
        </div>
        <div className={s.card}>
          <h2>返品・不良品対応</h2>
          <p>
            購入者からの連絡を受けたら、公開済みの返品条件とPrintful側の対応を確認して記録してください。配送会社の返送通知だけでは返金しません。返送先の案内や交換品の手配は個別に確認が必要です。
          </p>
          {!returns ? (
            <form method="post" action="/api/admin/merch-returns" className={s.form}>
              {returnAction('open')}
              <label>購入者の申告内容・受付理由
                <textarea name="reason" required maxLength={4000} rows={3} />
              </label>
              <button className="outline-button" disabled={!o.paidAt || !['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED'].includes(o.fulfillmentStatus)}>返品対応を記録</button>
            </form>
          ) : <>
            <p>状態: {returns.status === 'REFUND_CONFIRMED' ? 'Stripe返金確認済み・注文記録の照合待ち' : returns.status}<br />受付: {returns.createdAt.toISOString()} · {returns.source}</p>
            <p>{returns.reason}</p>
            {returns.reviewNotes && <pre>{returns.reviewNotes}</pre>}
            <p>承認した返金額: {money(returns.refundAmount)}<br />
              返送: {returns.returnRequired ? (returns.receivedAt ? '受領済み' : '必要・未受領') : '返送不要と判断'}<br />
              Stripe返金ID: {returns.stripeRefundId || '未確認'}
            </p>
            {returns.lastError && <p role="alert" className={s.error}>{returns.lastError}</p>}
            {['OPEN', 'APPROVED'].includes(returns.status) && !returns.refundAttemptId && <>
              <form method="post" action="/api/admin/merch-returns" className={s.form}>
                {returnAction('approve')}
                <label>返金額（CAD・税と送料の扱いも確認）
                  <input name="amount" type="number" min="0.01" step="0.01" max={((o.total - o.refundAmount) / 100).toFixed(2)} defaultValue={returns.refundAmount ? (returns.refundAmount / 100).toFixed(2) : ''} required />
                </label>
                <label><span><input type="checkbox" name="returnRequired" defaultChecked={returns.returnRequired} /> 返送を受け取ってから返金する</span></label>
                <label>返品条件・対象商品・数量・Printful対応・返金額の確認記録（返送不要なら理由も記載）
                  <textarea name="notes" required maxLength={4000} rows={3} />
                </label>
                <button className="outline-button">返品・返金額を承認</button>
              </form>
              <form method="post" action="/api/admin/merch-returns" className={s.form}>
                {returnAction('reject')}
                <label>対応を終了する理由（返金なし）<textarea name="notes" required maxLength={4000} rows={2} /></label>
                <button className="outline-button">返金せず終了</button>
              </form>
            </>}
            {returns.status === 'APPROVED' && returns.returnRequired && <form method="post" action="/api/admin/merch-returns" className={s.form}>
              {returnAction('received')}
              <label>受領した商品・数量・状態の記録<textarea name="notes" required maxLength={4000} rows={3} /></label>
              <label>確認のため RECEIVED {o.orderNumber} と入力<input className={s.confirmation} name="confirm" required autoComplete="off" /></label>
              <button className="outline-button">返送を受領済みにする</button>
            </form>}
            {(returns.status === 'RECEIVED' || (returns.status === 'APPROVED' && !returns.returnRequired) || returns.status === 'REFUND_PENDING') && <form method="post" action="/api/admin/merch-returns" className={s.form}>
              {returnAction('refund')}
              <p>承認額のみをStripeへ返金依頼します。返金完了はStripeの結果で確認します。</p>
              <label>確認のため RETURN REFUND {o.orderNumber} と入力<input className={s.confirmation} name="confirm" required autoComplete="off" /></label>
              <button className="outline-button">{returns.status === 'REFUND_PENDING' ? '返金依頼の状況を再確認' : '承認した返品の返金を実行'}</button>
            </form>}
            {returns.refundAttemptId && <form method="post" action="/api/admin/merch-returns">
              {returnAction('refresh')}
              <button className="outline-button">Stripe返金状況を照合</button>
            </form>}
          </>}
        </div>
      </section>
    </main>
  )
}
