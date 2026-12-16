import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  AGENT_SETTINGS_TARGET_WAIT_MS,
  getAgentModelConnectionSettingsId
} from '@/components/settings/agents/agent-settings-navigation'
import { useAppStore } from '@/store'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import {
  ModelConnectionAgentSchema,
  type ModelConnectionAgent
} from '../../../../shared/workbench/agent-model-connection'
import { normalizeGlobalWindowsRuntimeDefault } from '../../../../shared/execution-host/project-runtime-preference'
import { deriveGlobalWindowsRuntimeDefaultFromLegacySettings } from '../../../../shared/execution-host/project-runtime-legacy-migration'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

export const JIANMU_ACCOUNT_SECTION_ID = 'jianmu-account'
export const JIANMU_ACCOUNT_TITLE = '建木账户'
export const JIANMU_ACCOUNT_SEARCH = ['建木', 'Jianmu', 'MaaS']
export const JIANMU_ACCOUNT_DESCRIPTION = '登录建木以获取内置模型供应商的个人 API 密钥。'
export const MODEL_PROVIDERS_SECTION_ID = 'workbench-model-providers'
export const MODEL_PROVIDER_ACCOUNTS_DESCRIPTION = '管理本机模型供应商及原有订阅账户。'

export function showLocalModelConnections(): boolean {
  if (
    !isWorkbenchShell() ||
    isWebClientLocation() ||
    isPairedWebClientWindow() ||
    typeof window === 'undefined' ||
    !window.api?.agentModelConnection
  ) {
    return false
  }
  return true
}

export function modelConnectionAgentForSettings(
  id: string,
  settings: GlobalSettings | undefined
): ModelConnectionAgent | null {
  if (!settings || !showLocalModelConnections()) {
    return null
  }
  if (getRendererAppPlatform() === 'win32') {
    const runtime = settings.localWindowsRuntimeDefault
      ? normalizeGlobalWindowsRuntimeDefault(settings.localWindowsRuntimeDefault)
      : deriveGlobalWindowsRuntimeDefaultFromLegacySettings(settings).defaultRuntime
    if (runtime.kind === 'wsl') {
      return null
    }
  }
  const result = ModelConnectionAgentSchema.safeParse(id)
  return result.success ? result.data : null
}

let providerVisit: { agent: ModelConnectionAgent; expires: number } | null = null

export function openModelProviderSettings(agent: ModelConnectionAgent): void {
  const target = {
    pane: 'accounts',
    repoId: null,
    hostScope: { kind: 'local' },
    sectionId: MODEL_PROVIDERS_SECTION_ID
  } as const
  providerVisit = { agent, expires: Date.now() + AGENT_SETTINGS_TARGET_WAIT_MS }
  useAppStore.getState().openSettingsTarget(target)
}

export function readProviderVisit(): ModelConnectionAgent | null {
  return providerVisit && providerVisit.expires > Date.now() ? providerVisit.agent : null
}

export function finishProviderVisit(agent: ModelConnectionAgent): void {
  if (providerVisit?.agent === agent) {
    providerVisit = null
  }
}

export function openAgentModelConnectionSettings(agent: ModelConnectionAgent): void {
  const settings = useAppStore.getState().settings
  useAppStore.getState().openSettingsTarget({
    pane: 'agents',
    repoId: null,
    hostScope: { kind: 'local' },
    sectionId: modelConnectionAgentForSettings(agent, settings ?? undefined)
      ? getAgentModelConnectionSettingsId(agent)
      : undefined,
    focusFirstControl: true
  })
}
