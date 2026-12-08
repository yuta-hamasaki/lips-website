import { Checkout } from '@/components/merch/store'
export const metadata = {
  title: 'Checkout',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'
export default function CheckoutPage() {
  return (
    <Checkout
      countries={(process.env.MERCH_SHIPPING_COUNTRIES || 'CA')
        .split(',')
        .map((c) => c.trim().toUpperCase())}
    />
  )
}
