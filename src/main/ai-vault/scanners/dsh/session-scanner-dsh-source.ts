import type { Dirent } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { getDshHome } from '../../../dsh/hook-settings'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import type { AiVaultAgentSource } from '../../discovery/session-scanner-agent-sources'

const DSH_SESSION_LOG_NAME = /^session\.v(\d{1,8})\.jsonl(\.zstd)?$/

/** Higher format generations win; the compressed copy wins a same-generation tie. */
function selectDshSessionLog(entries: readonly Dirent[]): string | undefined {
  let selected: string | undefined
  let highestRank = -1
  for (const entry of entries) {
    const match = entry.isFile() ? DSH_SESSION_LOG_NAME.exec(entry.name) : null
    if (!match) {
      continue
    }
    const rank = Number(match[1]) * 2 + (match[2] ? 1 : 0)
    if (rank > highestRank) {
      highestRank = rank
      selected = entry.name
    }
  }
  return selected
}

export const DSH_AGENT_SOURCE: AiVaultAgentSource = {
  rootDirs: (options) => {
    const path = options.dshSessionsDir ?? join(getDshHome(), 'sessions')
    return !options.excludeLocalDsh &&
      (options.platform ?? process.platform) === 'win32' &&
      isAbsolute(path) &&
      !isWslUncPath(path)
      ? [path]
      : []
  },
  extensions: ['.zstd', '.jsonl'],
  directoryPredicate: (_name, depth) => depth < 2,
  selectDirectoryFile: selectDshSessionLog
}
