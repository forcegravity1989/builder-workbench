import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { ErrorDetails } from './error-feedback'

export function VersionCatalogSourceProblem({
  hostId,
  errors,
  loading,
  retry
}: {
  hostId: ExecutionHostId
  errors: readonly string[]
  loading: boolean
  retry: () => void
}) {
  const label = useAppStore((state) => selectExecutionHostDisplayLabel(state, hostId))
  const primaryError = errors[0]?.split('\n')[0]?.trim()
  const hasMoreDetail = errors.length > 1 || (errors[0]?.includes('\n') ?? false)
  return (
    <div className="px-2 py-1 text-[11px] text-muted-foreground">
      <div className="break-words text-destructive/90">
        {primaryError ? `${label} 版本读取失败：${primaryError}` : `${label} 的版本暂未读全`}
      </div>
      {hasMoreDetail ? <ErrorDetails summary="查看完整详情" detail={errors.join('\n')} /> : null}
      <button
        type="button"
        className="underline disabled:opacity-50"
        disabled={loading}
        onClick={retry}
        aria-label={`重试读取 ${label} 的版本`}
      >
        重试
      </button>
    </div>
  )
}
