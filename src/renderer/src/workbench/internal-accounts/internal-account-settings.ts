import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'

export const INTERNAL_ACCOUNTS_SECTION_ID = 'internal-accounts'
export const INTERNAL_ACCOUNTS_TITLE = '内网账户'
export const INTERNAL_ACCOUNTS_DESCRIPTION = '使用 W3 账户访问内网和建木。'

export const W3_ACCOUNT_ROW_ID = 'internal-accounts-w3'
export const internalAccountSearchEntries: SettingsSearchEntry[] = [
  {
    title: 'W3 账户',
    targetSectionId: W3_ACCOUNT_ROW_ID,
    keywords: [
      'W3账户',
      'W3 account',
      'Huawei',
      '免密登录',
      '建木账户',
      '建木',
      'Axodendron',
      'MaaS'
    ]
  }
]
