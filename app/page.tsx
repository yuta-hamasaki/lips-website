import { Suspense } from 'react'
import EventsSection from '@/components/EventsSection'
import HeroSection from '@/components/HeroSection'
import HomeApparelSection from '@/components/HomeApparelSection'
import LineupSection from '@/components/LineupSection'
import SiteFooter from '@/components/SiteFooter'
import TicketsSection from '@/components/TicketsSection'
import { getNearestUpcomingEvent, toHeroEvent } from '@/lib/content/events'
import { getArtists, getEvents } from '@/lib/content/source'

// Re-evaluate event dates on every request so an expired event automatically
// falls back to the "coming soon" state. `revalidate` is used instead of the
// route option named `dynamic`, which can collide with `next/dynamic` imports
// when this file is merged with older hero implementations.
export const revalidate = 0

export default async function Home() {
  const [events, artists] = await Promise.all([getEvents(), getArtists()])
  const now = new Date()
  const heroEvent = toHeroEvent(getNearestUpcomingEvent(events, now))

  return <main>
    <HeroSection event={heroEvent}/>
    <EventsSection events={events} now={now}/>
    <Suspense fallback={null}><HomeApparelSection/></Suspense>
    <LineupSection artists={artists}/>
    <TicketsSection event={heroEvent}/>
    <SiteFooter/>
  </main>
}
