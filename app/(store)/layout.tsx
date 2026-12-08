import type { Metadata } from 'next'
import { ShopShell } from '@/components/merch/store'
export const metadata: Metadata = {
  title: {
    default: 'LIPS Apparel — More Than Music.',
    template: '%s | LIPS Apparel',
  },
  description:
    'Vancouver culture, worn everyday. Discover After Hours and Essentials by LIPS.',
}
export default function StoreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <ShopShell>{children}</ShopShell>
}
