import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

/** A desktop skill id only identifies a file on this computer. */
export function canPickBotLocalSkills(hostId: ExecutionHostId): boolean {
  return hostId === LOCAL_EXECUTION_HOST_ID && isWorkbenchShell() && !!window.api?.localSkills
}
