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
        <nav className={s.navigation} aria-label="Main navigation">
          <Link
            className={s.navLink}
            href="/shop"
            aria-current={!home ? 'page' : undefined}
          >
            Shop
          </Link>
          {home && (
            <a className={s.navLink} href={ticketUrl || '#events'}>
              {ticketUrl ? 'Tickets' : 'Events'}
            </a>
          )}
        </nav>
        {actions}
      </div>
    </header>
  )
}
