import Image from 'next/image'
import lipImage from '@/asset/Lip-loading.webp'
import styles from './LoadingScreen.module.css'

export default function LoadingScreen({ overlay = false }: { overlay?: boolean }) {
  return <>
    <div className={`${styles.screen}${overlay ? ` ${styles.overlay}` : ''}`} role="status" aria-live="polite">
      <div className={styles.content}>
        <Image className={styles.lip} src={lipImage} alt="" width={128} height={128} priority unoptimized />
        <p className={styles.label}>Loading<span aria-hidden="true">...</span></p>
      </div>
    </div>
    {overlay && <noscript><style>{`.${styles.overlay}{display:none!important}`}</style></noscript>}
  </>
}
