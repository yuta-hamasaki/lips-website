import { Track } from '@/components/merch/store'
export const metadata = {
  title: 'Your order',
  robots: { index: false, follow: false },
}
export default function SuccessPage() {
  return <Track success />
}
