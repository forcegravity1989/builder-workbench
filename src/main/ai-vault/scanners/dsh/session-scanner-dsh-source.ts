import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import {
  isDshSessionLogPath,
  selectDshCanonicalGenerationFiles
} from '../../../../shared/dsh-session-log'
import { getDshHome } from '../../../dsh/hook-settings'
import type { AiVaultAgentSource } from '../../discovery/session-scanner-agent-sources'

export const DSH_AGENT_SOURCE: AiVaultAgentSource = {
  rootDirs: (options, wslHomeDirs) => {
    if (options.excludeLocalDsh) {
      return []
    }
    const path = options.dshSessionsDir ?? join(getDshHome(), 'sessions')
    const defaultPath = join(homedir(), '.dsh', 'sessions')
    const roots = isAbsolute(path) ? [path] : []
    if (!options.dshSessionsDir && path !== defaultPath) {
      roots.push(defaultPath)
    }
    return [...roots, ...wslHomeDirs.map((home) => join(home, '.dsh', 'sessions'))]
  },
  extensions: ['.jsonl', '.zstd'],
  filePredicate: isDshSessionLogPath,
  selectFiles: selectDshCanonicalGenerationFiles,
  dedupeRealRootDirs: true
}
