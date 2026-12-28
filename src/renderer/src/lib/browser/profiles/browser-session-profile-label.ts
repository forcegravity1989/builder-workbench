import { translate } from '@/i18n/i18n'
import { getW3LocalBrowserDefault } from '@/lib/w3-local-browser-default'
import { browserSessionProfileLabel } from '../../../../../shared/browser/profiles/browser-session-profile-label'

/** Display-time label for a browser session profile, including Default and internal W3 Account. */
export function translateBrowserSessionProfileLabel(
  label: string | null | undefined,
  profileId?: string | null,
  t = translate
): string {
  if (!label?.trim() && profileId) {
    const w3Default = getW3LocalBrowserDefault()
    if (w3Default && profileId === w3Default.sessionProfileId) {
      return translate('auto.components.settings.w3Account.title', 'W3 Account')
    }
  }
  return browserSessionProfileLabel(
    label,
    profileId,
    t('auto.components.settings.BrowserPane.4399c77caa', 'Default')
  )
}
