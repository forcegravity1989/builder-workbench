import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import {
  getLinksInSideTabDescription,
  getLinksInSideTabSearchEntry,
  getLinksInSideTabTitle
} from './browser-link-routing-copy'

type BrowserLinksInSideTabSettingProps = {
  settings: Pick<GlobalSettings, 'openLinksAndPreviewsInSideTab'>
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function BrowserLinksInSideTabSetting({
  settings,
  updateSettings
}: BrowserLinksInSideTabSettingProps): React.JSX.Element {
  const t = useTranslate()
  const entry = getLinksInSideTabSearchEntry(t)

  return (
    <SearchableSetting
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
    >
      <div className="ml-4 border-l border-border pl-4">
        <SettingsSwitchRow
          label={getLinksInSideTabTitle(t)}
          description={getLinksInSideTabDescription(t)}
          checked={settings.openLinksAndPreviewsInSideTab === true}
          onChange={() =>
            updateSettings({
              openLinksAndPreviewsInSideTab: settings.openLinksAndPreviewsInSideTab !== true
            })
          }
        />
      </div>
    </SearchableSetting>
  )
}
