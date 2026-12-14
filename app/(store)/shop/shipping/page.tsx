import Link from 'next/link'
import s from '@/components/merch/shop.module.css'
export const metadata = { title: 'Shipping' }
export const dynamic = 'force-dynamic'
export default function ShippingPage() {
  return (
    <main className={s.policy}>
      <p className={s.eyebrow}>CUSTOMER CARE / 配送</p>
      <h1>Made for your next chapter.</h1>
      <h2>Delivery / 配送について</h2>
      <p>
        {process.env.MERCH_SHIPPING_POLICY ||
          'Shipping terms are being finalized. Checkout remains closed until LIPS confirms the policy. 配送条件を準備中です。正式なポリシー確認後に販売を開始します。'}
      </p>
      <p>
        Each item is produced to order by Printful. Available services and the
        shipping price are calculated for your exact address before payment.
        Production time is additional to transit time. Delivery dates are
        estimates.
        商品はPrintfulで受注生産されます。製造期間と配送期間は別です。
      </p>
      <p>
        Current destinations:{' '}
        {(process.env.MERCH_SHIPPING_COUNTRIES || 'CA').split(',').join(', ')}.
        All retail prices are in CAD. Applicable sales tax is shown during
        payment.
        商品価格はカナダドルです。適用される税金は決済時に表示されます。
      </p>
      <Link href="/shop/track">Track your order / 注文状況 ↗</Link>
    </main>
  )
}
