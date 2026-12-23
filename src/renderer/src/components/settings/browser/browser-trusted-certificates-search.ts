import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const getBrowserTrustedCertificatesSearchEntry = createLocalizedCatalog(
  (): SettingsSearchEntry => ({
    title: translate('settings.browser.trustedCertificates.title', 'Trusted certificates'),
    description: translate(
      'settings.browser.trustedCertificates.description',
      'Manage site certificates and custom CA certificates explicitly trusted by the built-in browser. Revoking a certificate immediately restores TLS interception.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.browser.search.2d2d995c58', 'browser'),
      ...translateSearchKeyword(
        'settings.browser.trustedCertificates.search.certificate',
        'certificate'
      ),
      ...translateSearchKeyword('settings.browser.trustedCertificates.search.ca', 'ca'),
      ...translateSearchKeyword('settings.browser.trustedCertificates.search.tls', 'tls'),
      ...translateSearchKeyword('settings.browser.trustedCertificates.search.ssl', 'ssl'),
      ...translateSearchKeyword('settings.browser.trustedCertificates.search.https', 'https'),
      ...translateSearchKeyword('settings.browser.trustedCertificates.search.security', 'security')
    ]
  })
)
