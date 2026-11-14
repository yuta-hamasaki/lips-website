'use client'

import dynamic from 'next/dynamic'
import { useCallback, useState } from 'react'
import HomeLoader from './HomeLoader'

const StarField = dynamic(() => import('./StarField'), { ssr: false })
const HeroLip = dynamic(() => import('./HeroLip'), { ssr: false })

export default function HeroVisuals() {
  const [ready, setReady] = useState(false)
  const handleReady = useCallback(() => setReady(true), [])

  return <><HomeLoader ready={ready} /><StarField /><HeroLip onReady={handleReady} /></>
}
