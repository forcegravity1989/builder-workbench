import React, { useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { resolvePresentationSettings } from '../../../../../shared/presentation/presentation-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { SettingsSegmentedControl, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { GENERAL_SETTING_ANCHORS } from '../general/general-setting-anchors'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getGeneralEditorSettingKeywords } from './general-editor-search'

type PresentationSettingsSectionProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function PresentationSettingsSection({
  settings,
  updateSettings
}: PresentationSettingsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const resolved = resolvePresentationSettings(settings)
  const [clearingCache, setClearingCache] = useState(false)
  const [cacheMessage, setCacheMessage] = useState<string | null>(null)

  const handleClearCache = async (): Promise<void> => {
    const clearCache = window.api?.presentation?.clearCache
    if (!clearCache) {
      const msg = t(
        'auto.components.settings.presentation.cacheApiUnavailable',
        'Presentation cache clearing is unavailable in this environment.'
      )
      setCacheMessage(msg)
      toast.error(msg)
      return
    }
    setClearingCache(true)
    setCacheMessage(null)
    try {
      const result = await clearCache()
      if (result.ok) {
        const msg =
          result.removedFiles > 0
            ? t(
                'auto.components.settings.presentation.cacheCleared',
                'Cleared {{count}} cached file(s) ({{size}} freed).',
                { count: result.removedFiles, size: formatBytes(result.freedBytes) }
              )
            : t(
                'auto.components.settings.presentation.cacheAlreadyEmpty',
                'No cached HD preview files to clear.'
              )
        setCacheMessage(msg)
        toast.success(msg)
      } else {
        setCacheMessage(result.reason)
        toast.error(result.reason)
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      const msg = t(
        'auto.components.settings.presentation.cacheClearFailed',
        'Failed to clear cache: {{detail}}',
        { detail }
      )
      setCacheMessage(msg)
      toast.error(msg)
    } finally {
      setClearingCache(false)
    }
  }

  return (
    <SettingsGroup
      title={t('auto.components.settings.presentation.groupTitle', 'Presentation (PPT) preview')}
    >
      <SearchableSetting
        id={GENERAL_SETTING_ANCHORS.presentationPreview}
        title={t('auto.components.settings.presentation.enableTitle', 'Enable native PPT preview')}
        description={t(
          'auto.components.settings.presentation.enableDesc',
          'Open .pptx files in the native presentation viewer instead of the binary placeholder.'
        )}
        keywords={getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.presentationPreview)}
      >
        <div data-testid="setting-ppt-enabled">
          <SettingsSwitchRow
            label={t(
              'auto.components.settings.presentation.enableTitle',
              'Enable native PPT preview'
            )}
            description={t(
              'auto.components.settings.presentation.enableDesc',
              'Open .pptx files in the native presentation viewer instead of the binary placeholder.'
            )}
            checked={resolved.presentationPreviewEnabled}
            onChange={() =>
              updateSettings({
                presentationPreviewEnabled: !resolved.presentationPreviewEnabled
              })
            }
          />
        </div>
      </SearchableSetting>

      <SearchableSetting
        id={GENERAL_SETTING_ANCHORS.presentationRenderMode}
        title={t('auto.components.settings.presentation.renderModeTitle', 'Default render mode')}
        description={t(
          'auto.components.settings.presentation.renderModeDesc',
          'Fast preview renders locally; Office HD silently upgrades on Windows when PowerPoint or WPS is available.'
        )}
        keywords={getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.presentationRenderMode)}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
      >
        <div className="min-w-0 grow basis-44 space-y-0.5">
          <Label>
            {t('auto.components.settings.presentation.renderModeTitle', 'Default render mode')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.presentation.renderModeDesc',
              'Fast preview renders locally; Office HD silently upgrades on Windows when PowerPoint or WPS is available.'
            )}
          </p>
        </div>
        <div data-testid="setting-ppt-render-mode">
          <SettingsSegmentedControl
            ariaLabel={t(
              'auto.components.settings.presentation.renderModeTitle',
              'Default render mode'
            )}
            value={resolved.presentationDefaultRenderMode}
            onChange={(option) =>
              updateSettings({
                presentationDefaultRenderMode: option === 'office-hd' ? 'office-hd' : 'fast'
              })
            }
            options={[
              {
                value: 'fast',
                label: t('auto.components.settings.presentation.modeFast', 'Fast preview')
              },
              {
                value: 'office-hd',
                label: t('auto.components.settings.presentation.modeOfficeHd', 'Office HD')
              }
            ]}
          />
        </div>
      </SearchableSetting>

      <SearchableSetting
        id={GENERAL_SETTING_ANCHORS.presentationHotspots}
        title={t(
          'auto.components.settings.presentation.hotspotsTitle',
          'Show shape hotspots by default'
        )}
        description={t(
          'auto.components.settings.presentation.hotspotsDesc',
          'Enable element selection and annotation overlays when opening a presentation.'
        )}
        keywords={getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.presentationHotspots)}
      >
        <div data-testid="setting-ppt-hotspots">
          <SettingsSwitchRow
            label={t(
              'auto.components.settings.presentation.hotspotsTitle',
              'Show shape hotspots by default'
            )}
            description={t(
              'auto.components.settings.presentation.hotspotsDesc',
              'Enable element selection and annotation overlays when opening a presentation.'
            )}
            checked={resolved.presentationShowHotspotsByDefault}
            onChange={() =>
              updateSettings({
                presentationShowHotspotsByDefault: !resolved.presentationShowHotspotsByDefault
              })
            }
          />
        </div>
      </SearchableSetting>

      <SearchableSetting
        id={GENERAL_SETTING_ANCHORS.presentationCache}
        title={t('auto.components.settings.presentation.cacheTitle', 'Local HD preview cache')}
        description={t(
          'auto.components.settings.presentation.cacheDesc',
          'Remove cached PDF frames generated by local Office conversion.'
        )}
        keywords={getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.presentationCache)}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
      >
        <div className="min-w-0 grow basis-44 space-y-0.5">
          <Label>
            {t('auto.components.settings.presentation.cacheTitle', 'Local HD preview cache')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {cacheMessage ??
              t(
                'auto.components.settings.presentation.cacheDesc',
                'Remove cached PDF frames generated by local Office conversion.'
              )}
          </p>
        </div>
        <Button
          type="button"
          size="toolbar"
          variant="outline"
          data-testid="setting-ppt-clear-cache"
          disabled={clearingCache}
          onClick={() => void handleClearCache()}
        >
          {clearingCache ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Trash2 className="size-3.5" />
          )}
          {t('auto.components.settings.presentation.clearCacheButton', 'Clear PPT cache')}
        </Button>
      </SearchableSetting>
    </SettingsGroup>
  )
}
