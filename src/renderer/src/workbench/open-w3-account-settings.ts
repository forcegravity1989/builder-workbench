import { useAppStore } from '@/store'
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
