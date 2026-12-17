import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import { clearHostSettingOverride } from '../../../shared/execution-host/host-setting-overrides'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import { getDefaultWorkspaceDir } from '../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  isWorkbenchProduct,
  WORKBENCH_DEFAULT_WINDOWS_WORKSPACE_DIR
} from '../../startup/workbench-product'

const require = createRequire(import.meta.url)

function packagedElectronExePath(loaded: unknown): string | null {
  if (typeof loaded !== 'object' || loaded === null || !('app' in loaded)) {
    return null
  }
  const app: unknown = loaded.app
  if (
    typeof app !== 'object' ||
    app === null ||
    !('isPackaged' in app) ||
    !('getPath' in app) ||
    app.isPackaged !== true ||
    typeof app.getPath !== 'function'
  ) {
    return null
  }
  const exePath: unknown = app.getPath('exe')
  return typeof exePath === 'string' && exePath ? exePath : null
}

type WorkspaceSettings = {
  workspaceDir: string
  hostSettingOverrides?: GlobalSettings['hostSettingOverrides']
}

/** Packaged Windows installs only. Node and dev builds do not treat the Electron binary directory as an install root. */
export function packagedWindowsInstallDir(): string | null {
  if (process.platform !== 'win32') {
    return null
  }
  try {
    const exePath = packagedElectronExePath(require('electron'))
    if (!exePath) {
      return null
    }
    const separator = Math.max(exePath.lastIndexOf('\\'), exePath.lastIndexOf('/'))
    return separator <= 0 ? null : exePath.slice(0, separator)
  } catch {
    return null
  }
}

export function isPathInsideInstallDir(candidate: string, installDir: string | null): boolean {
  if (!installDir || !candidate.trim()) {
    return false
  }
  const root = normalizeRuntimePathForComparison(installDir)
  const path = normalizeRuntimePathForComparison(candidate)
  if (!root || !path) {
    return false
  }
  return path === root || path.startsWith(`${root}/`)
}

export function defaultWorkspaceDirOutsideInstall(
  installDir: string | null,
  windowsDriveReady = process.platform === 'win32' && existsSync('D:\\')
): string {
  const candidates = [
    isWorkbenchProduct() && windowsDriveReady ? WORKBENCH_DEFAULT_WINDOWS_WORKSPACE_DIR : null,
    getDefaultWorkspaceDir(homedir()),
    join(homedir(), 'Documents', 'monica-workspaces')
  ].filter((candidate): candidate is string => candidate !== null)
  return (
    candidates.find((candidate) => !isPathInsideInstallDir(candidate, installDir)) ?? candidates[0]
  )
}

/** A saved workspace or per-host worktree root inside the install directory is replaced before the next worktree is created there. */
export function relocateWorkspaceSettingsOutOfInstall(
  settings: WorkspaceSettings,
  installDir: string | null,
  windowsDriveReady?: boolean
): boolean {
  if (!installDir) {
    return false
  }
  let changed = false
  if (isPathInsideInstallDir(settings.workspaceDir, installDir)) {
    settings.workspaceDir = defaultWorkspaceDirOutsideInstall(installDir, windowsDriveReady)
    changed = true
  }
  for (const key of Object.keys(settings.hostSettingOverrides ?? {})) {
    const hostId = parseExecutionHostId(key)?.id
    if (!hostId) {
      continue
    }
    const location = settings.hostSettingOverrides?.[hostId]?.defaultWorktreeLocation
    if (!location || !isPathInsideInstallDir(location, installDir)) {
      continue
    }
    settings.hostSettingOverrides = clearHostSettingOverride(
      settings,
      hostId,
      'defaultWorktreeLocation'
    )
    changed = true
  }
  return changed
}

/** Keep offering the folder the user last added, unless that folder is the install directory the overlay installer deletes. */
export function chooseProjectPickerStart(
  newestParent: string | undefined,
  suggestedParent: string,
  installDir: string | null
): string {
  if (newestParent && !isPathInsideInstallDir(newestParent, installDir)) {
    return newestParent
  }
  return suggestedParent
}
