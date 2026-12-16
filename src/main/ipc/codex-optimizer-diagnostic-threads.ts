import type {
  CodexOptimizerDiagnostic,
  CodexOptimizerDiagnostics,
  CodexOptimizerThread
} from '../../shared/workbench/codex-request-optimizer'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-paths'
import {
  findNewestCodexStateDbPath,
  resolveCodexSqliteHome
} from '../codex/history/index/codex-state-db'
import { agentSessionRecordShownName } from '../runtime/agent-session/records/agent-session-record-shown-name'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import SyncDatabase from '../sqlite/sync-database'

const titleColumns = ['name', 'title', 'first_user_message'] as const

function readPersistedThreads(ids: readonly string[]): Map<string, CodexOptimizerThread> {
  const threads = new Map<string, CodexOptimizerThread>()
  if (!ids.length) {
    return threads
  }
  const path = findNewestCodexStateDbPath(
    resolveCodexSqliteHome(getSystemCodexHomePath(), process.env.CODEX_SQLITE_HOME ?? null)
  )
  if (!path) {
    return threads
  }
  let database: SyncDatabase | undefined
  try {
    database = new SyncDatabase(path, { readonly: true, fileMustExist: true, timeout: 0 })
    const columns = new Set(
      database
        .prepare('PRAGMA table_info(threads)')
        .all()
        .map((column) => column.name)
    )
    const titles = titleColumns.filter((column) => columns.has(column))
    const fields = [...titles, 'cwd'].filter((column) => columns.has(column))
    const projections = fields.map((column) => `substr(${column}, 1, 4096) AS ${column}`)
    const rows = database
      .prepare(
        `SELECT ${['id', ...projections].join(', ')} FROM threads WHERE id IN (${ids.map(() => '?').join(', ')})`
      )
      .all(...ids)
    for (const row of rows) {
      if (typeof row.id === 'string') {
        threads.set(row.id, {
          title: titles.map((column) => normalizeTitle(row[column])).find(Boolean) ?? null,
          workspace: typeof row.cwd === 'string' ? row.cwd.trim() || null : null
        })
      }
    }
  } catch {
    // Codex history can be unavailable while the request metrics are still readable.
  } finally {
    try {
      database?.close()
    } catch {
      // A history database failure must not interrupt diagnostics.
    }
  }
  return threads
}

function normalizeTitle(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  return value.replace(/\s+/g, ' ').trim() || null
}

export function readCodexDiagnosticThreads(
  records: readonly CodexOptimizerDiagnostic[]
): CodexOptimizerDiagnostics['threads'] {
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
  for (const [id, persisted] of readPersistedThreads(missing)) {
    threads[id] = {
      title: threads[id]?.title ?? persisted.title,
      workspace: threads[id]?.workspace ?? persisted.workspace
    }
  }
  return threads
}
