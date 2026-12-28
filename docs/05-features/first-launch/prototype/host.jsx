import { savedYoloPermissions } from '@/components/onboarding/use-onboarding-yolo-permissions'
import { getDefaultNotificationSettings } from '@/../../shared/notifications/notification-settings-defaults'
import { useState } from 'react'
import { create } from 'zustand'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import zh from '@/i18n/locales/zh.json'
import { applyMonicaProductCopy } from '@/../../shared/i18n/monica-product-copy'
import { buildDefaultSettings } from '@/../../shared/settings/default-global-settings'
import { STEPS } from '@/components/onboarding/use-onboarding-flow-types'
export const i18n = i18next.use(initReactI18next)
i18n.init({
  lng: 'zh',
  resources: { zh: { translation: applyMonicaProductCopy(zh) } },
  interpolation: { escapeValue: false },
  initImmediate: false
})
export const translate = (k, d, o) => i18n.t(k, { defaultValue: d, ...o })
export const useTranslate = () => translate
export const useUiLanguageRevision = () => 0
export const addAppKeyListener = window.addEventListener.bind(window)
export const removeAppKeyListener = window.removeEventListener.bind(window)
export const useOnboardingLanguageOffer = () => null
export const track = () => {}
const empty = []
export const usePluginThemes = () => empty,
  usePluginTerminalThemes = () => empty
export const useWindowsTerminalCapabilities = () => ({ wslDistros: [], gitBashAvailable: true })
export const useIsLocalCliScope = () => true
export const hint = () => window.alert('仅预览首装向导，外部操作和系统设置未连接。')
export const useCliInstall = () => ({ startInstall: hint })
export const openAppHttpLink = hint
export const LinearApiKeyDialog = () => null
export const OnboardingInlineCommandTerminal = () => <p>演示环境未连接终端</p>
export function LanguagePickerDialog({ open, onOpenChange }) {
  return open ? (
    <dialog open style={{ position: 'fixed', inset: 0, zIndex: 250, margin: 'auto', padding: 30 }}>
      <button onClick={() => onOpenChange(false)}>仅预览简体中文 · 返回</button>
    </dialog>
  ) : null
}
const noop = async () => {}
export const useAppStore = create(() => ({
  settingsSearchQuery: '',
  preflightStatus: {
    gh: { installed: false },
    codehub: { installed: false },
    welink: { installed: false }
  },
  refreshPreflightStatus: noop,
  checkLinearConnection: noop,
  linearStatus: { connected: false }
}))
export function useOnboardingFlow(_, finish) {
  const params = new URLSearchParams(location.search)
  const installed = params.has('installed')
  const [stepIndex, jumpToStep] = useState(0)
  const [agentSurface, setAgentSurface] = useState('chat')
  const [selectedAgent, setSelectedAgent] = useState(installed ? 'claude' : null)

  const [settings, save] = useState(() =>
    buildDefaultSettings({
      notifications: getDefaultNotificationSettings(),
      terminalRightClickToPaste: true,
      appFontFamily: 'Geist',
      terminalFontFamily: 'Consolas',
      terminalFontWeight: 400
    })
  )
  const [yoloPermissions, setYoloPermissions] = useState(() => savedYoloPermissions(settings))
  const [theme, setTheme] = useState(settings.theme)
  document.documentElement.classList.toggle(
    'dark',
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  )
  const [themeLookBaseline, setThemeLookBaseline] = useState(settings)
  return {
    settings,
    updateSettings: async (patch) => save((s) => ({ ...s, ...patch })),
    theme,
    setTheme,
    themeLookBaseline,
    setThemeLookBaseline,
    agentSurface,
    setAgentSurface,
    selectedAgent,
    setSelectedAgent,
    yoloPermissions,
    setYoloPermissions,
    isTreatment: params.has('compact'),
    chatAgents: ['claude', 'codex'],
    chatDetected: installed ? ['claude'] : [],
    detectedSet: new Set(installed ? ['claude'] : []),
    isDetectingAgents: false,
    stepIndex,
    jumpToStep,
    currentStep: STEPS[stepIndex],
    progressSteps: STEPS.map((step, index) => ({ step, index })),
    progressStepIndex: stepIndex,
    canNavigate: () => true,
    back: () => jumpToStep(Math.max(0, stepIndex - 1)),
    next: () => (stepIndex === 5 ? finish('添加首个项目') : jumpToStep(stepIndex + 1)),
    setUpLater: () => finish('稍后设置'),
    dismissOnboarding: () => finish('已跳过引导')
  }
}
export const usePluginThemeStore = useAppStore,
  usePluginTerminalThemeStore = useAppStore

export const sendNotificationSettingsTestNotification = async () => {
  hint()
  return 'not-sent'
}
export const appStoreActions = useAppStore.getState()
