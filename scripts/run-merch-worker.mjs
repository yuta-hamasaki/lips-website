// Run under a process supervisor, with deployment environment variables loaded.
// Requests are sequential: a slow batch never overlaps the next minute's work.
const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || '')
const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
const secret = process.env.MERCH_JOB_SECRET || process.env.CRON_SECRET || ''
if ((origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) ||
    origin.username || origin.password || secret.length < 32) {
  throw new Error('Set a public HTTPS NEXT_PUBLIC_APP_URL and a worker secret of at least 32 characters.')
}
let stopped = false
let wake
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopped = true
  wake?.()
})
do {
  const started = Date.now()
  try {
    const response = await fetch(new URL('/api/merch/jobs', origin), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(290000),
    })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    console.info('Merch worker batch completed.')
  } catch {
    console.error('Merch worker request failed; durable work remains queued for retry.')
    if (process.argv.includes('--once')) process.exitCode = 1
  }
  if (process.argv.includes('--once') || stopped) break
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(1000, 60000 - (Date.now() - started)))
    wake = () => { clearTimeout(timer); resolve() }
    if (stopped) wake()
  })
} while (!stopped)
