import { toast } from 'sonner'
import { sanitizeCrashReportString } from '../../../shared/crash-reporting/crash-report-redaction'
import { hasRuntimeRpcErrorCode } from '../../../shared/remote-runtime/rpc/runtime-rpc-error-code'

/**
 * The workspace a screen is bound to no longer resolves: version cleanup deleted its worktree
 * after the BW resolver has received explicit disappearance evidence. A bare native
 * `selector_not_found` remains UNKNOWN and must keep its retry path (#727).
 */
export function isWorkspaceGoneError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'workspace-gone' || hasRuntimeRpcErrorCode(error, 'workspace-gone')
}

export function workspaceGoneMessage(): string {
  return '工作区的工作树已删除；版本材料与目录已保留，可在版本总览回看，继续工作请重新准备工作区。'
}

// Structured team failures carry category + raw CLI output. Packaged stacks are minified and
// useless to the reader, so prefer this shape over `error.stack` when present (#870).
function isStructuredFailure(
  value: unknown
): value is { error: string; errorCode?: string; errorDetail?: string } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const candidate = value as { ok?: unknown; error?: unknown }
  return candidate.ok === false && typeof candidate.error === 'string'
}

function diagnosticText(error: unknown): string {
  if (isStructuredFailure(error)) {
    const header = error.errorCode ? `类别：${error.errorCode}` : error.error
    const detail =
      error.errorDetail && error.errorDetail !== error.error ? `\n\n${error.errorDetail}` : ''
    return sanitizeCrashReportString(`${header}${detail}`, 12_000)
  }
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error ?? '')
  return sanitizeCrashReportString(text, 12_000)
}

export function ErrorDetails({
  summary = '查看详情',
  detail,
  className
}: {
  summary?: string
  detail: unknown
  className?: string
}) {
  return (
    <details className={className}>
      <summary className="cursor-pointer">{summary}</summary>
      <div className="scrollbar-sleek mt-1 max-h-48 max-w-full overflow-auto whitespace-pre-wrap break-words text-xs">
        {diagnosticText(detail)}
      </div>
    </details>
  )
}

export function logWorkbenchError(title: string, error: unknown): void {
  console.error(`[Workbench] ${title}`, diagnosticText(error))
}

export function notifyWorkbenchError(title: string, error: unknown, description?: string): void {
  logWorkbenchError(title, error)
  if (isWorkspaceGoneError(error)) {
    // The caller's title and retry-oriented description no longer fit: nothing at the old
    // scope can succeed, and the way forward is the version overview, not another attempt.
    toast.error('工作树已删除', {
      description: (
        <div>
          <div>{workspaceGoneMessage()}</div>
          <ErrorDetails detail={error} />
        </div>
      )
    })
    return
  }
  toast.error(title, {
    description: (
      <div>
        {description && <div>{description}</div>}
        {error != null && error !== '' && <ErrorDetails detail={error} />}
      </div>
    )
  })
}
