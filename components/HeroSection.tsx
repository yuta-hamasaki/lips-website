import { ArrowRight } from 'lucide-react'
import type { HeroEvent } from '@/lib/content/types'
import HeroVisuals, { HeroStars } from './HeroVisuals'
import SiteHeader from './SiteHeader'
import styles from './HeroSection.module.css'

export default function HeroSection({ event }: { event: HeroEvent }) {
  return (
    <section className={styles.section} id="home" aria-labelledby="hero-title">
      <HeroStars />
      <SiteHeader home ticketUrl={event.ticketUrl} />
      <div className={styles.content}>
        <div className={styles.copy}>
          <p className={styles.eyebrow}>{event.eyebrow}</p>
          <h1 className={styles.title} id="hero-title">Lips<span>.</span></h1>
          <p className={styles.subtitle}>R&amp;B / Hip-hop nights</p>
          {event.isFallback ? (
            <div className={styles.upcoming}>
              <p>Next event coming soon</p>
              <span>{event.city}</span>
            </div>
          ) : (
            <dl className={styles.eventDetails}>
              <div>
                <dt>Date</dt>
                <dd>{event.date}<span>{event.timing}</span></dd>
              </div>
              <div>
                <dt>Location</dt>
                <dd>{event.venue}<span>{event.city}</span></dd>
              </div>
            </dl>
          )}
          <a className={styles.primary} href={event.ticketUrl ?? '#events'}>
            {event.ticketUrl ? 'Get tickets' : 'View events'}
            <ArrowRight size={18} strokeWidth={1.5} aria-hidden="true" />
          </a>
        </div>
        <div className={styles.visual} aria-hidden="true">
          <HeroVisuals />
        </div>
      </div>
    </section>
  )
}
