import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { WslHostWindowsDriveRefusal } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-windows-drive-refusal'

export type AddRepoGroupTarget = {
  hostId: ExecutionHostId
  label: string
  onRepositoryAdded: (repoId: string, hostId?: ExecutionHostId) => Promise<void>
}

export function readAddRepoGroupTarget(value: unknown): AddRepoGroupTarget | undefined {
  if (
    value &&
    typeof value === 'object' &&
    'hostId' in value &&
    typeof value.hostId === 'string' &&
    parseExecutionHostId(value.hostId) &&
    'label' in value &&
    typeof value.label === 'string' &&
    'onRepositoryAdded' in value &&
    typeof value.onRepositoryAdded === 'function'
  ) {
    return value as AddRepoGroupTarget
  }
  return undefined
}

export type AddRepoDialogStep = 'add' | 'clone' | 'remote' | 'server-path' | 'create' | 'nested'

export type AddProjectMenuAction = 'browse' | 'clone' | 'create'

export type AddRepoDialogEntryRequest =
  | {
      id: number
      kind: 'clone'
      hostId: ExecutionHostId | null
      /** Prefilled clone URL. */
      cloneUrl?: string
      url?: string
    }
  | {
      id: number
      kind: 'create' | 'browse-runtime'
      hostId: ExecutionHostId | null
    }
  | {
      id: number
      kind: 'picked-local-paths'
      paths: readonly string[]
      hostId: ExecutionHostId
    }
  | {
      id: number
      kind: 'picked-wsl-host-path'
      hostId: ExecutionHostId
      path: string
    }
  | {
      id: number
      kind: 'wsl-windows-drive-refusal'
      hostId: ExecutionHostId
      refusal: WslHostWindowsDriveRefusal
    }

export function defaultProjectGroupNameForPath(path: string): string {
  return (
    path
      .replace(/[\\/]+$/g, '')
      .split(/[\\/]/)
      .findLast(Boolean) ?? path
  )
}

export function createNestedRepoScanId(): string {
  return `nested-repo-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
