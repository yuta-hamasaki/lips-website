'use client'

import { useEffect, useState } from 'react'
import LoadingScreen from './LoadingScreen'

export default function HomeLoader({ ready }: { ready: boolean }) {
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (ready) return
    // Do not let unavailable WebGL, a failed chunk, or a slow texture block use.
    const timeout = window.setTimeout(() => setTimedOut(true), 4000)
    return () => window.clearTimeout(timeout)
  }, [ready])

  return ready || timedOut ? null : <LoadingScreen overlay />
}
