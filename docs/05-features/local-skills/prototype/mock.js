import zh from '@/i18n/locales/zh.json'
export const RailPageSearch = ({ children }) => children,
  formatClipboardFilePath = (x) => x,
  useAppStore = () => true,
  selectAppRailVisible = () => true,
  useIntlLocale = () => 'zh-CN',
  translate = (k, d, v) =>
    String(
      `${k}_other`.split('.').reduce((a, x) => a?.[x], zh) ??
        k.split('.').reduce((a, x) => a?.[x], zh) ??
        d
    ).replace(/{{(.*?)}}/g, (_, x) => v?.[x] ?? x),
  useTranslate = () => translate
