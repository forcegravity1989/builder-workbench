import { useAppStore } from '@/store'
import { INTEGRATION_SETTING_TARGET_IDS } from '@/components/settings/integrations/integrations-search'
import {
  INTERNAL_ACCOUNTS_SECTION_ID,
  W3_ACCOUNT_ROW_ID
} from './internal-accounts/internal-account-settings'

export function openW3AccountSettings(): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({
    pane: INTERNAL_ACCOUNTS_SECTION_ID,
    repoId: null,
    sectionId: W3_ACCOUNT_ROW_ID
  })
  openSettingsPage()
}

export function openWelinkIntegrationSettings(): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({
    pane: 'integrations',
    repoId: null,
    sectionId: INTEGRATION_SETTING_TARGET_IDS.welink
  })
  openSettingsPage()
}
