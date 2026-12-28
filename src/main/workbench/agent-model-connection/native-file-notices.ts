import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ModelConnectionAgent,
  ModelConnectionNotice
} from '../../../shared/workbench/agent-model-connection'
import { ancestry } from '../../native-chat/agent-model-catalog/agent-project-model-override'

export async function nativeFileNotices(
  agent: ModelConnectionAgent,
  home: string,
  documents: string | null,
  workdirs: string[]
): Promise<ModelConnectionNotice[]> {
  const candidates = new Set<string>()
  if (process.platform === 'win32' && documents) {
    for (const folder of ['PowerShell', 'WindowsPowerShell']) {
      for (const file of ['profile.ps1', 'Microsoft.PowerShell_profile.ps1']) {
        candidates.add(join(documents, folder, file))
      }
    }
  } else if (process.platform !== 'win32') {
    for (const file of ['.profile', '.bashrc', '.bash_profile', '.zshrc', '.zprofile']) {
      candidates.add(join(home, file))
    }
  }
  if (agent === 'claude') {
    for (const file of ['remote-settings.json', 'plugins']) {
      candidates.add(join(home, '.claude', file))
    }
    for (const root of new Set(workdirs.flatMap(ancestry))) {
      for (const file of ['settings.local.json', 'settings.json']) {
        const path = join(root, '.claude', file)
        if (path !== join(home, '.claude', 'settings.json')) {
          candidates.add(path)
        }
      }
    }
    const machine =
      process.platform === 'win32'
        ? join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode')
        : process.platform === 'darwin'
          ? '/Library/Application Support/ClaudeCode'
          : '/etc/claude-code'
    candidates.add(join(machine, 'managed-settings.json'))
    candidates.add(join(machine, 'managed-settings.d'))
  }
  const notices: ModelConnectionNotice[] = []
  for (const source of candidates) {
    try {
      const info = await lstat(source)
      if (info.isDirectory() || info.size > 0) {
        notices.push({
          kind: 'runtime',
          source,
          message:
            '此初始化、项目、插件或管理配置可能影响会话。存在不等于必然覆盖；本次不修改它，默认文件仍可安全保存。'
        })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        notices.push({
          kind: 'runtime',
          source,
          message: '无法核对此覆盖来源。默认文件与会话生效分别判断，本次不修改它。'
        })
      }
    }
  }
  return notices.slice(0, 64)
}
