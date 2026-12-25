import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { SettingsSection } from '@/components/settings/section-layout/SettingsSection'
import { W3Login } from './W3Login'
import {
  INTERNAL_ACCOUNTS_DESCRIPTION,
  INTERNAL_ACCOUNTS_SECTION_ID,
  INTERNAL_ACCOUNTS_TITLE,
  W3_ACCOUNT_ROW_ID
} from './internal-account-settings'

export function InternalAccountsSettings({
  searchEntries
}: {
  searchEntries: SettingsSearchEntry[]
}) {
  return (
    <SettingsSection
      id={INTERNAL_ACCOUNTS_SECTION_ID}
      title={INTERNAL_ACCOUNTS_TITLE}
      description={INTERNAL_ACCOUNTS_DESCRIPTION}
      searchEntries={searchEntries}
    >
      <div id={W3_ACCOUNT_ROW_ID}>
        <W3Login />
      </div>
    </SettingsSection>
  )
}
