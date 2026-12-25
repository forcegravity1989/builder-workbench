import { isReadOnlyHost } from '../../../shared/workbench/execution-access'
import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { toRuntimeExecutionHostId } from '../../../shared/execution-host/execution-host'

// Viewing keeps the complete catalog. Creation and personal history follow live grants.
export function useExecutionAccess() {
  const environments = useAppStore((s) => s.runtimeEnvironments)
  const statuses = useRuntimeStatusByEnvironmentId()
  return useMemo(() => {
    const denied = new Set<string>()
    const runtimeEnvironments = (environments ?? []).filter((env) => {
      if (!isReadOnlyHost(env.accessMode, statuses?.get(env.id)?.status?.accessMode)) {
        return true
      }
      denied.add(toRuntimeExecutionHostId(env.id))
      return false
    })
    return { runtimeEnvironments, denied }
  }, [environments, statuses])
}
