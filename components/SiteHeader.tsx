import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import s from './SiteHeader.module.css'

export default function SiteHeader({
  home = false,
  ticketUrl,
  actions,
}: {
  home?: boolean
  ticketUrl?: string | null
  actions?: ReactNode
}) {
  return (
    <header className={`${s.header} ${home ? s.overlay : s.solid}`}>
      <Link
        className={s.brand}
        href={home ? '#home' : '/'}
        aria-label="LIPS home"
      >
        Lips<span>.</span>
      </Link>
      <div className={s.controls}>
        <Link
          className={s.shopLink}
          href="/shop"
          aria-current={!home ? 'page' : undefined}
        >
          SHOP <ArrowRight size={14} aria-hidden="true" />
        </Link>
        {home && (
          <a className={s.tickets} href={ticketUrl || '#events'}>
            {ticketUrl ? 'GET TICKETS' : 'VIEW EVENTS'}{' '}
            <ArrowRight size={14} aria-hidden="true" />
          </a>
        )}
        {actions}
      </div>
    </header>
  )
}
