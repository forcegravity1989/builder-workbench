import type {
  CodexOptimizerDiagnostic,
  CodexOptimizerDiagnostics
} from '../../shared/workbench/codex-request-optimizer'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-paths'
import { readCodexStateDbIndexedThreadsOffMain } from '../codex/history/index/codex-state-db-off-main'
import { agentSessionRecordShownName } from '../runtime/agent-session/records/agent-session-record-shown-name'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'

function normalizeTitle(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  return value.replace(/\s+/g, ' ').trim() || null
}

export async function readCodexDiagnosticThreads(
  records: readonly CodexOptimizerDiagnostic[]
): Promise<CodexOptimizerDiagnostics['threads']> {
  const ids = new Set(records.flatMap(({ threadId }) => (threadId ? [threadId] : [])))
  const threads: CodexOptimizerDiagnostics['threads'] = {}
  const store = readAgentSessionRecordStore()
  for (const id of ids) {
    const owner = store?.providerAliasOwner?.(id)
    const record = owner ? store?.getRecord(owner) : null
    if (store && record?.provider === 'codex') {
      const worktree = splitWorktreeIdForFilesystem(record.location.workspaceId)
      threads[id] = {
        title: normalizeTitle(agentSessionRecordShownName(store, record)),
        workspace: worktree?.worktreePath ?? record.launchDirectory ?? null
      }
    }
  }
  const missing = [...ids].filter((id) => !threads[id]?.title || !threads[id]?.workspace)
  if (missing.length === 0) {
    return threads
  }
  const persistedRead = await readCodexStateDbIndexedThreadsOffMain(
    getSystemCodexHomePath(),
    missing,
    true
  )
  if (persistedRead.kind !== 'ok') {
    return threads
  }
  for (const [id, persisted] of Object.entries(persistedRead.details ?? {})) {
    threads[id] = {
      title: threads[id]?.title ?? normalizeTitle(persisted.title),
      workspace: threads[id]?.workspace ?? persisted.workspace
    }
  }
  return threads
}
