module.exports = {
  onPreBuild({ netlifyConfig }) {
    const environment = netlifyConfig.build.environment
    const existing = environment.SECRETS_SCAN_OMIT_KEYS ?? process.env.SECRETS_SCAN_OMIT_KEYS ?? ''
    const omittedKeys = new Set(existing.split(',').map((key) => key.trim()).filter(Boolean))

    // This public enum is returned in quotes; its value "automatic" also occurs in ordinary prose.
    omittedKeys.add('MERCH_TAX_MODE')
    environment.SECRETS_SCAN_OMIT_KEYS = [...omittedKeys].join(',')

    // Do not print the existing environment variable values, which Netlify may mask as secrets.
    console.log('[merch-tax-scan] MERCH_TAX_MODE excluded; existing omit keys and scan settings preserved.')
  },
}
