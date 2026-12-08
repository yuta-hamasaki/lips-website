import type { NextRequest } from 'next/server'
import { runMerchJobs } from '@/lib/merch/fulfillment'
import { equalSecret } from '@/lib/merch/access'
import { json, failure } from '@/lib/merch/http'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(request: NextRequest) {
  const secret = process.env.MERCH_JOB_SECRET
  if (
    !secret ||
    secret.length < 32 ||
    !equalSecret(request.headers.get('authorization') || '', 'Bearer ' + secret)
  )
    return json({ error: 'Unauthorized.' }, 401)
  try {
    return json(await runMerchJobs())
  } catch (error) {
    return failure(error)
  }
}
