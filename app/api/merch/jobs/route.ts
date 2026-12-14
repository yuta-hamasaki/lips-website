import type { NextRequest } from 'next/server'
import { runMerchJobs } from '@/lib/merch/fulfillment'
import { equalSecret } from '@/lib/merch/access'
import { json, failure } from '@/lib/merch/http'
export const runtime = 'nodejs'
export const maxDuration = 300
export const dynamic = 'force-dynamic'
export async function POST(request: NextRequest) {
  const authorization = request.headers.get('authorization') || ''
  const authorized = [process.env.MERCH_JOB_SECRET, process.env.CRON_SECRET]
    .some((secret) => secret && secret.length >= 32 &&
      equalSecret(authorization, 'Bearer ' + secret))
  if (!authorized)
    return json({ error: 'Unauthorized.' }, 401)
  try {
    return json(await runMerchJobs())
  } catch (error) {
    return failure(error)
  }
}

// Vercel Cron invokes GET; external schedulers may use either method.
export const GET = POST
