import s from '@/components/merch/shop.module.css'
import { contactEmail } from '@/lib/contact'
export const metadata = { title: 'Returns & exchanges' }
export const dynamic = 'force-dynamic'
export default function ReturnsPage() {
  return (
    <main className={s.policy}>
      <p className={s.eyebrow}>CUSTOMER CARE / 返品・交換</p>
      <h1>A considered choice.</h1>
      <h2>Returns & exchanges / 返品と交換</h2>
      <p>
        {process.env.MERCH_RETURNS_POLICY ||
          'Our apparel return and exchange terms are awaiting confirmation. Checkout is closed until these terms are approved. アパレル商品の返品・交換条件は確認中です。ポリシー承認後に販売を開始します。'}
      </p>
      <p>
        Review the product-specific size guide before ordering. If your order
        arrives damaged, incorrect or with a print issue, contact LIPS with your
        order number and a description of the problem.
        ご注文前にサイズガイドをご確認ください。破損・誤配送・印刷不良の場合は注文番号と状況を添えてご連絡ください。
      </p>
      <p>
        <a href={'mailto:' + contactEmail}>{contactEmail}</a>
      </p>
    </main>
  )
}
