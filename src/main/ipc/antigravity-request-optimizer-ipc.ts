import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  AntigravityRequestOptimizerPatchSchema,
  type AntigravityOptimizerDiagnostics,
  type AntigravityRequestOptimizerState
} from '../../shared/workbench/antigravity-request-optimizer'
import {
  hasAntigravityAutoCompactEnvOverride,
  resolveAntigravityAutoCompactTokenThreshold
} from '../antigravity/antigravity-auto-compact'
import {
  hasAntigravityGzipRelayEnvOverride,
  isAntigravityGzipRelayEnabled
} from '../antigravity/antigravity-gzip-relay'
import {
  antigravityRequestDiagnostics,
  type AntigravityRequestDiagnosticsStore
} from '../antigravity/antigravity-request-diagnostics'
import {
  getConfiguredAntigravityRequestOptimizerState,
  normalizeAntigravityRequestOptimizerState,
  setConfiguredAntigravityRequestOptimizerState
} from '../antigravity/antigravity-request-optimizer-config'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { isTrustedBrowserRenderer } from './browser/browser-renderer-trust'

export type AntigravityOptimizerSettingsStore = {
  getSettings: () => Pick<GlobalSettings, 'antigravityRequestOptimizer'>
  updateSettingsAndFlush: (
    patch: Partial<GlobalSettings>,
    options?: { notifyListeners?: boolean }
  ) => Promise<unknown>
}

function assertMainWindow(event: IpcMainInvokeEvent): void {
  if (!isTrustedBrowserRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('请在 Monica 主窗口中管理请求优化。')
  }
}

export type AntigravityRequestOptimizerHandlers = {
  read: () => AntigravityRequestOptimizerState
  apply: (input: unknown) => Promise<AntigravityRequestOptimizerState>
  diagnostics: () => AntigravityOptimizerDiagnostics
  clearDiagnostics: () => AntigravityOptimizerDiagnostics
}

export function createAntigravityRequestOptimizerHandlers(
  store: AntigravityOptimizerSettingsStore,
  options: {
    diagnosticsStore?: AntigravityRequestDiagnosticsStore
    env?: Readonly<Record<string, string | undefined>>
  } = {}
): AntigravityRequestOptimizerHandlers {
  const diagnosticsStore = options.diagnosticsStore ?? antigravityRequestDiagnostics
  const getEnv = () => options.env ?? process.env

  setConfiguredAntigravityRequestOptimizerState(store.getSettings().antigravityRequestOptimizer)

  const read = (): AntigravityRequestOptimizerState => {
    const state = normalizeAntigravityRequestOptimizerState(
      store.getSettings().antigravityRequestOptimizer
    )
    setConfiguredAntigravityRequestOptimizerState(state)
    return state
  }

  const buildSnapshot = (): AntigravityOptimizerDiagnostics => {
    const env = getEnv()
    return diagnosticsStore.snapshot({
      relayEnabled: isAntigravityGzipRelayEnabled(env),
      envRelayOverride: hasAntigravityGzipRelayEnvOverride(env),
      autoCompactTokens: resolveAntigravityAutoCompactTokenThreshold(env),
      envAutoCompactOverride: hasAntigravityAutoCompactEnvOverride(env)
    })
  }

  const apply = async (input: unknown): Promise<AntigravityRequestOptimizerState> => {
    const patch = AntigravityRequestOptimizerPatchSchema.parse(input)
    const current = read()
    const next: AntigravityRequestOptimizerState = {
      ...current,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.autoCompactTokens !== undefined
        ? { autoCompactTokens: patch.autoCompactTokens }
        : {})
    }
    const previous = getConfiguredAntigravityRequestOptimizerState()
    setConfiguredAntigravityRequestOptimizerState(next)
    try {
      await store.updateSettingsAndFlush(
        { antigravityRequestOptimizer: next },
        { notifyListeners: true }
      )
      return next
    } catch (error) {
      setConfiguredAntigravityRequestOptimizerState(previous)
      throw error
    }
  }

  return {
    read,
    apply,
    diagnostics: buildSnapshot,
    clearDiagnostics: () => {
      diagnosticsStore.clear()
      return buildSnapshot()
    }
  }
}

export function registerAntigravityRequestOptimizerHandlers(
  store: AntigravityOptimizerSettingsStore
): void {
  const handlers = createAntigravityRequestOptimizerHandlers(store)

  ipcMain.handle('workbench:antigravity-optimizer:read', (event) => {
    assertMainWindow(event)
    return handlers.read()
  })
  ipcMain.handle('workbench:antigravity-optimizer:apply', (event, input: unknown) => {
    assertMainWindow(event)
    return handlers.apply(input)
  })
  ipcMain.handle('workbench:antigravity-optimizer:diagnostics', (event) => {
    assertMainWindow(event)
    return handlers.diagnostics()
  })
  ipcMain.handle('workbench:antigravity-optimizer:clear-diagnostics', (event) => {
    assertMainWindow(event)
    return handlers.clearDiagnostics()
  })
}
