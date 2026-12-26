import {
  CodexOptimizerDiagnosticsSchema,
  CodexOptimizerRetriesSchema,
  type CodexOptimizerRetry,
  type CodexOptimizerDiagnostics
} from '../../shared/workbench/codex-request-optimizer'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { readCodexDiagnosticThreads } from './codex-optimizer-diagnostic-threads'
import { callCodexOptimizer } from './codex-optimizer-control'

export async function readCodexOptimizerRetries(directory: string): Promise<CodexOptimizerRetry[]> {
  const result = await callCodexOptimizer(
    directory,
    { op: 'retries', includeCoverage: true, includeHistorySize: true },
    1500
  )
  const { active } = CodexOptimizerRetriesSchema.parse(result)
  const store = readAgentSessionRecordStore()
  // The system relay serves other clients too. Only expose mapped, local Monica turns.
  return active.flatMap(({ threadId, turn, ...progress }) => {
    const sessionId = store?.providerAliasOwner?.(threadId)
    const record = sessionId ? store?.getRecord(sessionId) : null
    return sessionId &&
      turn &&
      record?.provider === 'codex' &&
      isNativeLocalLocation(record.location)
      ? [{ sessionId, turn, ...progress }]
      : []
  })
}

export async function readCodexOptimizerDiagnostics(
  directory: string,
  enabled?: boolean | 'clear'
): Promise<CodexOptimizerDiagnostics> {
  let result: unknown
  try {
    result = await callCodexOptimizer(
      directory,
      {
        op: 'diagnostics',
        retention: true,
        ...(enabled === 'clear' ? { clear: true } : { enabled })
      },
      3000
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && enabled === undefined) {
      return { enabled: false, records: [], threads: {} }
    }
    throw error
  }
  const diagnostics = CodexOptimizerDiagnosticsSchema.parse(result)
  return { ...diagnostics, threads: await readCodexDiagnosticThreads(diagnostics.records) }
}
