import Link from 'next/link'
import type { Metadata } from 'next'
import { privacyPolicyHtml } from '@/lib/content/privacy-policy'
import styles from './privacy.module.css'

export const metadata: Metadata = { title: 'Privacy Policy | LIPS', description: 'Privacy Policy for Lips Entertainment.' }

export default function PrivacyPage() {
  return <main className="policy-page">
    <Link className="brand" href="/">Lips<span>.</span></Link>
    <section aria-labelledby="apparel-privacy"><h2 id="apparel-privacy">Apparel orders</h2><p>For apparel orders, LIPS stores your contact details, delivery address, item selections and order/payment/shipment records. Delivery details and ordered items are sent to Printful for estimates, production and shipping. Stripe processes payments and billing information; Resend delivers order notifications. Your private order link gives access to order and tracking information. Keep it private. Contact LIPS using the address in the policy below for questions about your order data.</p></section>
    <article className={styles.document} aria-label="Privacy Policy" dangerouslySetInnerHTML={{ __html: privacyPolicyHtml }}/>
    <p><Link href="/terms">Ticket terms</Link> · <Link href="/">Back to home</Link></p>
  </main>
}
