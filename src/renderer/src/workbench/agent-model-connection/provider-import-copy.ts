import { useTranslation } from 'react-i18next'

export function useProviderImportCopy() {
  const { i18n, t } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const zh = locale.startsWith('zh')
  return {
    lang: zh ? 'zh' : 'en',
    agents: zh ? '智能体' : 'Agents',
    apps: zh ? '配置管理应用' : 'Config managers',
    import: zh ? '导入模型提供商' : 'Import model providers',
    reading: zh ? '读取中' : 'Reading',
    unreadable: zh ? '读取失败' : 'Read failed',
    empty: zh ? '未找到可导入的配置' : 'No configurations to import',
    from: (name: string) => (zh ? `从 ${name} 导入` : `Import from ${name}`),
    new: zh ? '新增' : 'New',
    update: zh ? '更新' : 'Update',
    name: zh ? '提供商名称' : 'Provider name',
    target: zh ? '选择提供商' : 'Choose a provider',
    taken: zh ? '本批已选' : 'Selected in this batch',
    models: zh ? '模型' : 'Models',
    key: zh ? 'API 密钥' : 'API key',
    skip: t('components.onboarding.skipConfirmation.skip', { defaultValue: 'Skip' }),
    copy: t('browser.import.actionShort', { defaultValue: 'Import' }),
    keep: t('bots.items.cancel.keep', { defaultValue: 'Keep' }),
    replace: t('auto.components.settings.AccountsPane.f38b9cc4bd', { defaultValue: 'Replace' }),
    keyLang: locale,
    cancel: zh ? '取消' : 'Cancel',
    saving: zh ? '正在保存…' : 'Saving…',
    retry: zh ? '重试保存' : 'Retry save',
    retryPreview: zh ? '重新预览' : 'Review again',
    confirm: (count: number) =>
      zh ? `确认导入${count ? `（${count}）` : ''}` : `Confirm import${count ? ` (${count})` : ''}`,
    saved: (count: number) =>
      zh
        ? `已导入 ${count} 项配置`
        : `Imported ${count} ${count === 1 ? 'configuration' : 'configurations'}`,
    partial: (saved: number, pending: number) =>
      zh
        ? `已导入 ${saved} 项，${pending} 项有变动未导入`
        : `Imported ${saved}; ${pending} changed and ${pending === 1 ? 'was' : 'were'} not imported`,
    pending: (count: number) =>
      zh
        ? `${count} 项配置已变化，请重新预览`
        : `${count} ${count === 1 ? 'configuration changed' : 'configurations changed'}; review again`,
    failed: zh ? '未保存配置，可以重试' : 'No configurations saved; try again'
  }
}
