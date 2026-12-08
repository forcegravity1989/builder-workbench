import { createReadStream } from 'node:fs'
import { copyFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { toWindowsWslPath } from '../../shared/file-access/wsl-paths'
import { wslDistroForPath } from '../wsl/filesystem/wsl-unc-access-gate'
import {
  canContinueAiVaultSessionInNewSession,
  prepareAiVaultSessionContinuation
} from '../../shared/ai-vault/resume/ai-vault-session-continuation'
import {
  aiVaultSessionInScope,
  createAiVaultScopeCwdMatcher
} from '../../shared/ai-vault/scanning/ai-vault-scope-cwd-match'
import { isAiVaultDatabaseSession } from '../../shared/ai-vault/contracts/ai-vault-session-handoff'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import type { AgentSessionContinuationSource } from '../../shared/agent-session/conversation-context/agent-session-continuation'
import { writeAgentSessionContextSnapshot } from '../native-chat/conversation-context/agent-session-context-snapshots'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { writeAiVaultSessionHandoffSnapshot } from '../ai-vault/session-handoff-snapshot'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export async function listCopySessions(
  runtime: OrcaRuntimeService,
  root: string,
  signal?: AbortSignal
) {
  const result = await runtime.listAiVaultSessions({ scopePaths: [root], scopeOnly: true }, signal)
  const matcher = createAiVaultScopeCwdMatcher([root])
  return result.sessions.filter(
    (row) =>
      aiVaultSessionInScope(matcher, row) && canContinueAiVaultSessionInNewSession(row, 'source')
  )
}

export function copySessionHasTranscript(row: AiVaultSession): boolean {
  return (
    isAiVaultDatabaseSession(row) ||
    Boolean(
      prepareAiVaultSessionContinuation({
        session: row,
        targetWorktreeId: '',
        targetWorkspacePath: ''
      }).source.transcriptPath
    )
  )
}

export async function exportCopySession(
  row: AiVaultSession,
  scratch: string
): Promise<AgentSessionContinuationSource> {
  const saved = await writeAiVaultSessionHandoffSnapshot(row)
  const { source } = prepareAiVaultSessionContinuation({
    session: row,
    targetWorktreeId: '',
    targetWorkspacePath: '',
    savedTranscriptPath: saved.transcriptPath
  })
  const path = source.transcriptPath
  if (path) {
    const distro = process.platform === 'win32' ? wslDistroForPath(row.filePath) : null
    const nativePath = distro && path.startsWith('/') ? toWindowsWslPath(path, distro) : path
    if (!(await lstat(nativePath)).isFile()) {
      throw new Error('无法读取来源会话记录。')
    }
    await copyFile(nativePath, join(scratch, 'conversation.txt'))
  }
  return {
    ...source,
    ...(source.capturedText ? { sourceKind: 'chat' as const } : {}),
    transcriptPath: path ? 'conversation.txt' : null
  }
}

export async function importCopySession(
  source: AgentSessionContinuationSource | undefined,
  scratch: string,
  transferId: string
): Promise<AgentSessionContinuationSource | undefined> {
  if (!source?.transcriptPath) {
    return source
  }
  const file = createReadStream(join(scratch, 'parts', 'conversation.txt'), { encoding: 'utf8' })
  return {
    ...source,
    transcriptPath: await writeAgentSessionContextSnapshot(
      getProfileUserDataPath(),
      `worktree-copy:${transferId}`,
      file
    )
  }
}
