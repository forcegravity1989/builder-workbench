import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'

export const INTERNAL_ACCOUNTS_SECTION_ID = 'internal-accounts'
export const INTERNAL_ACCOUNTS_TITLE = '内网账户'
export const INTERNAL_ACCOUNTS_DESCRIPTION = '登录 W3 访问内网，登录建木使用内置模型提供商。'

export const W3_ACCOUNT_ROW_ID = 'internal-accounts-w3'
export const AXODENDRON_ACCOUNT_ROW_ID = 'internal-accounts-axodendron'

export const internalAccountSearchEntries: SettingsSearchEntry[] = [
  {
    title: 'W3 账户',
    targetSectionId: W3_ACCOUNT_ROW_ID,
    keywords: ['W3账户', 'W3 account', 'Huawei', '免密登录']
  },
  {
    title: '建木账户',
    targetSectionId: AXODENDRON_ACCOUNT_ROW_ID,
    keywords: ['建木', 'Axodendron', 'MaaS']
  }
]
