import {
  CodexOptimizerDiagnosticsSchema,
  type CodexOptimizerDiagnostics
} from '../../shared/workbench/codex-request-optimizer'
import { readCodexDiagnosticThreads } from './codex-optimizer-diagnostic-threads'
import { callCodexOptimizer } from './codex-optimizer-control'

export async function readCodexOptimizerDiagnostics(
  directory: string,
  enabled?: boolean
): Promise<CodexOptimizerDiagnostics> {
  let result: unknown
  try {
    result = await callCodexOptimizer(directory, { op: 'diagnostics', enabled }, 3000)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && enabled !== true) {
      return { enabled: false, records: [], threads: {} }
    }
    throw error
  }
  const diagnostics = CodexOptimizerDiagnosticsSchema.parse(result)
  return { ...diagnostics, threads: readCodexDiagnosticThreads(diagnostics.records) }
}
