import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { SearchableSetting } from '@/components/settings/section-layout/SearchableSetting'
import { SettingsSwitchRow } from '@/components/settings/form-controls/SettingsFormControls'
import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { isBrowserStandaloneAnnotateButtonEnabled } from './annotate-shortcut-toggle'

const SEARCH_KEYWORDS = [
  'browser',
  'annotate',
  'annotation',
  'comment',
  'toolbar',
  'shortcut',
  'element',
  '浏览器',
  '注释',
  '批注',
  '工具栏',
  '快捷按钮'
]

export function getBrowserStandaloneAnnotateTitle(t: Translate = translate): string {
  return t('settings.browser.standaloneAnnotateButton.title', 'Standalone annotate button')
}

export function getBrowserStandaloneAnnotateDescription(t: Translate = translate): string {
  return t(
    'settings.browser.standaloneAnnotateButton.description',
    'Show a dedicated Annotate page element button in the built-in browser toolbar for one-click annotation. Turn off to restore the combined tool button.'
  )
}

export function getBrowserStandaloneAnnotateSearchEntry(
  t: Translate = translate
): SettingsSearchEntry {
  return {
    title: getBrowserStandaloneAnnotateTitle(t),
    description: getBrowserStandaloneAnnotateDescription(t),
    keywords: SEARCH_KEYWORDS
  }
}

type BrowserStandaloneAnnotateSettingProps = {
  settings: Pick<GlobalSettings, 'browserStandaloneAnnotateButton'>
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function BrowserStandaloneAnnotateSetting({
  settings,
  updateSettings
}: BrowserStandaloneAnnotateSettingProps): React.JSX.Element {
  const t = useTranslate()
  const entry = getBrowserStandaloneAnnotateSearchEntry(t)
  const enabled = isBrowserStandaloneAnnotateButtonEnabled(settings)

  return (
    <SearchableSetting
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
    >
      <SettingsSwitchRow
        label={entry.title}
        description={entry.description}
        checked={enabled}
        onChange={() => updateSettings({ browserStandaloneAnnotateButton: !enabled })}
      />
    </SearchableSetting>
  )
}
