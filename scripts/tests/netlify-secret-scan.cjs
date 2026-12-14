const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

function load(env = {}) {
  const filename = path.join(__dirname, '../../netlify/plugins/merch-tax-scan/index.js')
  const module = { exports: {} }
  const logs = []
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module,
    process: { env },
    console: { log: (...args) => logs.push(args.join(' ')) },
  }, { filename, timeout: 1000 })
  return { plugin: module.exports, logs }
}

test('Netlify omits only the known non-secret configuration keys by default', () => {
  const { plugin, logs } = load()
  const environment = {
    MICROCMS_EVENTS_ENDPOINT: 'events',
    MERCH_TAX_MODE: 'automatic',
    MICROCMS_SERVICE_DOMAIN: 'dummy-cms-service',
    MICROCMS_ARTISTS_ENDPOINT: 'artists',
    MERCH_ADMIN_EMAIL: 'admin@example.invalid',
    MICROCMS_API_KEY: 'dummy-cms-credential',
    STRIPE_SECRET_KEY: 'dummy-stripe-credential',
    STRIPE_WEBHOOK_SECRET: 'dummy-webhook-credential',
    DATABASE_URL: 'dummy-database-credential',
    ADMIN_1_PASSWORD: 'dummy-admin-credential',
  }
  const original = { ...environment }

  plugin.onPreBuild({ netlifyConfig: { build: { environment } } })

  assert.deepEqual(environment, {
    ...original,
    SECRETS_SCAN_OMIT_KEYS: 'MERCH_TAX_MODE,MICROCMS_EVENTS_ENDPOINT,MICROCMS_SERVICE_DOMAIN,MICROCMS_ARTISTS_ENDPOINT,MERCH_ADMIN_EMAIL',
  })
  for (const value of Object.values(original)) {
    assert.ok(logs.every(line => !line.includes(value)))
  }
})

test('Netlify preserves resolved omissions, scan settings and unrelated configuration across repeated hooks', () => {
  const { plugin, logs } = load({ SECRETS_SCAN_OMIT_KEYS: 'PROCESS_ONLY_SETTING' })
  const netlifyConfig = {
    build: {
      command: 'npm run build',
      environment: {
        SECRETS_SCAN_OMIT_KEYS: ' PUBLIC_SETTING, MERCH_TAX_MODE, PUBLIC_SETTING, MICROCMS_ARTISTS_ENDPOINT, , ',
        SECRETS_SCAN_ENABLED: 'true',
        SECRETS_SCAN_OMIT_PATHS: 'existing/path/**',
        SECRETS_SCAN_SMART_DETECTION_ENABLED: 'true',
      },
    },
  }
  const original = structuredClone(netlifyConfig)

  plugin.onPreBuild({ netlifyConfig })
  plugin.onPreBuild({ netlifyConfig })

  original.build.environment.SECRETS_SCAN_OMIT_KEYS = 'PUBLIC_SETTING,MERCH_TAX_MODE,MICROCMS_ARTISTS_ENDPOINT,MICROCMS_EVENTS_ENDPOINT,MICROCMS_SERVICE_DOMAIN,MERCH_ADMIN_EMAIL'
  assert.deepEqual(netlifyConfig, original)
  assert.equal(logs.length, 2)
  assert.ok(logs.every(line => !line.includes('PUBLIC_SETTING') && !line.includes('PROCESS_ONLY_SETTING')))
})

test('Netlify merges process-level omissions when resolved configuration has no omit list', () => {
  const { plugin, logs } = load({ SECRETS_SCAN_OMIT_KEYS: ' MASKED_EXISTING_SETTING, MICROCMS_EVENTS_ENDPOINT, ' })
  const environment = {}

  plugin.onPreBuild({ netlifyConfig: { build: { environment } } })

  assert.equal(environment.SECRETS_SCAN_OMIT_KEYS, 'MASKED_EXISTING_SETTING,MICROCMS_EVENTS_ENDPOINT,MERCH_TAX_MODE,MICROCMS_SERVICE_DOMAIN,MICROCMS_ARTISTS_ENDPOINT,MERCH_ADMIN_EMAIL')
  assert.ok(logs.every(line => !line.includes('MASKED_EXISTING_SETTING')))
})

test('Netlify respects an explicitly empty resolved omit list over a process-level fallback', () => {
  const { plugin } = load({ SECRETS_SCAN_OMIT_KEYS: 'PROCESS_ONLY_SETTING' })
  const environment = { SECRETS_SCAN_OMIT_KEYS: '' }

  plugin.onPreBuild({ netlifyConfig: { build: { environment } } })

  assert.equal(environment.SECRETS_SCAN_OMIT_KEYS, 'MERCH_TAX_MODE,MICROCMS_EVENTS_ENDPOINT,MICROCMS_SERVICE_DOMAIN,MICROCMS_ARTISTS_ENDPOINT,MERCH_ADMIN_EMAIL')
})
