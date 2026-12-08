import { Cart } from '@/components/merch/store'
export const metadata = {
  title: 'Your bag',
  robots: { index: false, follow: false },
}
export default function CartPage() {
  return <Cart />
}
