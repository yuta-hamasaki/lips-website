import 'server-only'
import { after } from 'next/server'
import { runMerchJobs } from './fulfillment'

// The database job is the durable queue. This wake-up reduces latency; the
// authenticated scheduled worker recovers work if the request process stops.
export function scheduleMerchJobs() {
  after(async () => {
    try {
      await runMerchJobs()
    } catch {
      console.error('Apparel worker wake-up failed; queued work will be retried.')
    }
  })
}
