'use client'
import Link from 'next/link'
import s from '@/components/merch/shop.module.css'
export default function ShopError({ reset }: { reset: () => void }) {
  return (
    <main className={s.page}>
      <h1>We’ll be right back.</h1>
      <p>
        The shop is temporarily unavailable. Please try again.
        ショップは一時的にご利用いただけません。
      </p>
      <button className={s.secondary} onClick={reset}>
        Try again / 再試行
      </button>
      <Link className={s.textLink} href="/">
        Back to LIPS ↗
      </Link>
    </main>
  )
}
