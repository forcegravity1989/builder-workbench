import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { syncBrowserLinkPlacementSettings } from '../../../../../../shared/browser/navigation/browser-link-opening-settings'
import { openLinksAndPreviewsInSideTabEnabled } from '@/workbench/browser/open-entry-placement'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsRow, SettingsSegmentedControl } from '../../form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import {
  getLinksInSideTabCurrentPaneLabel,
  getLinksInSideTabSearchEntry,
  getLinksInSideTabSplitPaneLabel
} from './browser-link-routing-copy'

type BrowserLinksDisplayMode = 'current' | 'split'

type BrowserLinksInSideTabSettingProps = {
  settings: Pick<GlobalSettings, 'openLinksInAppPlacement' | 'openLinksAndPreviewsInSideTab'>
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function BrowserLinksInSideTabSetting({
  settings,
  updateSettings
}: BrowserLinksInSideTabSettingProps): React.JSX.Element {
  const t = useTranslate()
  const entry = getLinksInSideTabSearchEntry(t)
  const value: BrowserLinksDisplayMode = openLinksAndPreviewsInSideTabEnabled(settings)
    ? 'split'
    : 'current'

  return (
    <SearchableSetting
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
    >
      <div className="ml-4 border-l border-border pl-4">
        <SettingsRow
          label={entry.title}
          description={entry.description}
          control={
            <SettingsSegmentedControl<BrowserLinksDisplayMode>
              size="sm"
              ariaLabel={entry.title}
              value={value}
              onChange={(nextMode) =>
                updateSettings(
                  syncBrowserLinkPlacementSettings(nextMode === 'split' ? 'split' : 'tab')
                )
              }
              options={[
                {
                  value: 'current',
                  label: getLinksInSideTabCurrentPaneLabel(t)
                },
                {
                  value: 'split',
                  label: getLinksInSideTabSplitPaneLabel(t)
                }
              ]}
            />
          }
        />
      </div>
    </SearchableSetting>
  )
}
