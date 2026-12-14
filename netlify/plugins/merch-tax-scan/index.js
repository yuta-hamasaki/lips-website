module.exports = {
  onPreBuild({ netlifyConfig }) {
    const environment = netlifyConfig.build.environment
    const existing = environment.SECRETS_SCAN_OMIT_KEYS ?? process.env.SECRETS_SCAN_OMIT_KEYS ?? ''
    const omittedKeys = new Set(existing.split(',').map((key) => key.trim()).filter(Boolean))

    // This public enum is returned in quotes; its value "automatic" also occurs in ordinary prose.
    omittedKeys.add('MERCH_TAX_MODE')
    // This API ID defaults to "events", which also occurs in source, docs and dependency filenames.
    // The API key remains secret and must still be scanned.
    omittedKeys.add('MICROCMS_EVENTS_ENDPOINT')
    // API locations and the notification recipient are configuration, not credentials.
    omittedKeys.add('MICROCMS_SERVICE_DOMAIN')
    omittedKeys.add('MICROCMS_ARTISTS_ENDPOINT')
    omittedKeys.add('MERCH_ADMIN_EMAIL')
    environment.SECRETS_SCAN_OMIT_KEYS = [...omittedKeys].join(',')

    // Do not print the existing environment variable values, which Netlify may mask as secrets.
    console.log('[merch-tax-scan] Non-secret configuration keys excluded; existing omit keys and scan settings preserved.')
  },
}
