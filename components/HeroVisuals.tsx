'use client'

import dynamic from 'next/dynamic'
import Image from 'next/image'
import { useCallback, useState } from 'react'
import lipImage from '@/asset/Lip.png'
import styles from './HeroVisuals.module.css'

const StarField = dynamic(() => import('./StarField'), { ssr: false })
const HeroLip = dynamic(() => import('./HeroLip'), { ssr: false })

export function HeroStars() {
  return <StarField />
}

export default function HeroVisuals() {
  const [ready, setReady] = useState(false)
  const handleReady = useCallback(() => setReady(true), [])

  return (
    <div className={`${styles.visual}${ready ? ` ${styles.ready}` : ''}`}>
      <Image
        className={styles.fallback}
        src={lipImage}
        alt=""
        priority
        sizes="(max-width: 375px) 112vw, (max-width: 700px) 420px, 560px"
      />
      <HeroLip className={styles.lip} onReady={handleReady} />
    </div>
  )
}
