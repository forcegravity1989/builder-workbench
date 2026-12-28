import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { runProcess } from '@orca/process-host'
import { access } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import {
  CodexOptimizerSharingRequestSchema,
  CodexOptimizerSharingStateSchema,
  CodexRequestOptimizerPatchSchema,
  CodexRequestOptimizerStateSchema,
  type CodexRequestOptimizerState
} from '../../shared/workbench/codex-request-optimizer'
import { callCodexOptimizer } from './codex-optimizer-control'
import { resolveCodexCommandAsync } from '../codex-cli/command'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-paths'
import {
  readCodexOptimizerDiagnostics,
  readCodexOptimizerRetries
} from './codex-optimizer-diagnostics'
import { isAppWindowTopFrame } from './renderer-requests/main-renderer-sender-trust'

function assertWindow(event: IpcMainInvokeEvent, scope: 'main' | 'full' = 'main'): void {
  if (!isAppWindowTopFrame(event, scope)) {
    throw new Error('请在 Monica 主窗口中管理请求优化。')
  }
}

function optimizerDataDirectory(): string {
  return join(app.getPath('appData'), 'Monica', 'codex-request-optimizer')
}

async function optimizerCommand(
  operation: 'get' | 'apply',
  flags: string[] = [],
  cli?: string
): Promise<CodexRequestOptimizerState> {
  const root = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  const executable = join(
    root,
    'workbench',
    'codex-request-optimizer',
    'bin',
    'monica-codex-optimizer.exe'
  )
  // This service also serves clients outside Monica; all Monica profiles use the same owner and config.
  const args = [
    operation,
    '--data-dir',
    optimizerDataDirectory(),
    '--config',
    join(getSystemCodexHomePath(), 'config.toml'),
    ...flags
  ]
  try {
    const env = cli && isAbsolute(cli) ? { ...process.env, CODEX_CLI_PATH: cli } : process.env
    const { stdout, stderr, code } = await runProcess({
      program: executable,
      args,
      env,
      maxOutputBytes: 64 * 1024,
      killOnOutputLimit: true,
      timeoutMs: null
    })
    if (code !== 0) {
      throw Object.assign(new Error('Optimizer exited unsuccessfully'), { stderr })
    }
    return CodexRequestOptimizerStateSchema.parse(JSON.parse(stdout))
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error('未找到请求优化组件，请修复或更新 Monica。')
    }
    const reason =
      error && typeof error === 'object' && 'stderr' in error && typeof error.stderr === 'string'
        ? error.stderr.trim()
        : ''
    throw new Error(
      reason && !/[\r\n]/.test(reason) && reason.length <= 200
        ? reason
        : '无法读取或更新请求优化配置。'
    )
  }
}

export function registerCodexRequestOptimizerHandlers(): void {
  // An enabled relay outlives the app. Hand it the installed build on upgrade even
  // when the next client to use it never visits Settings.
  if (app.isPackaged) {
    void access(join(optimizerDataDirectory(), 'controller.json')).then(
      () =>
        optimizerCommand('get').catch((error: unknown) => {
          console.warn('[codex-request-optimizer] startup reconciliation failed', error)
        }),
      () => {}
    )
  }
  ipcMain.handle('workbench:codex-optimizer:retries', async (event) => {
    assertWindow(event, 'full')
    try {
      return await readCodexOptimizerRetries(optimizerDataDirectory())
    } catch {
      // A missing, stopped or older relay has no live progress to report.
      return []
    }
  })
  ipcMain.handle('workbench:codex-optimizer:diagnostics', async (event, enabled: unknown) => {
    assertWindow(event)
    if (enabled !== undefined && enabled !== 'clear' && typeof enabled !== 'boolean') {
      throw new Error('无效的请求诊断设置。')
    }
    try {
      return await readCodexOptimizerDiagnostics(optimizerDataDirectory(), enabled)
    } catch {
      throw new Error('无法连接请求优化服务，请稍后重试。')
    }
  })
  // The CLI get operation can restore the native config or upgrade the relay.
  ipcMain.handle('workbench:codex-optimizer:read', (event) => {
    assertWindow(event)
    return optimizerCommand('get')
  })
  ipcMain.handle('workbench:codex-optimizer:sharing', async (event, input: unknown) => {
    assertWindow(event, 'full')
    const parsed = CodexOptimizerSharingRequestSchema.safeParse(input)
    if (!parsed.success) {
      throw new Error('Invalid LAN sharing request.')
    }
    if (parsed.data.action !== 'read') {
      assertWindow(event)
    }
    try {
      const result = await callCodexOptimizer(
        optimizerDataDirectory(),
        { op: 'sharing', request: parsed.data },
        30_000
      )
      return CodexOptimizerSharingStateSchema.parse(result)
    } catch {
      throw new Error('LAN sharing operation failed.')
    }
  })
  ipcMain.handle('workbench:codex-optimizer:apply', async (event, input: unknown) => {
    assertWindow(event)
    const patch = CodexRequestOptimizerPatchSchema.parse(input)
    const flags: string[] = []
    if (patch.enabled !== undefined) {
      flags.push('--enabled', String(patch.enabled))
    }
    if (patch.budgetBytes !== undefined) {
      flags.push('--budget-bytes', String(patch.budgetBytes))
    }
    if (patch.isolatedVision !== undefined) {
      flags.push('--isolated-vision', String(patch.isolatedVision))
    }
    const cli = patch.enabled || patch.isolatedVision ? await resolveCodexCommandAsync() : undefined
    return optimizerCommand('apply', flags, cli)
  })
}
