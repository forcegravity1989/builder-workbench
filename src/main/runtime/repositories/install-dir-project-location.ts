import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { clearHostSettingOverride } from '../../../shared/execution-host/host-setting-overrides'
import { isPathInsideOrEqual } from '../../../shared/file-access/cross-platform-path'
import { getDefaultWorkspaceDir } from '../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { isWorkbenchProduct, WORKBENCH_WINDOWS_SPACE_NAME } from '../../startup/workbench-product'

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
    return win32.dirname(exePath)
  } catch {
    return null
  }
}

// A proposed directory may not exist yet. Resolve its nearest existing ancestor,
// but never walk past a dangling junction or an inaccessible directory.
function physicalPath(path: string): string | null {
  let current = win32.normalize(path)
  const tail: string[] = []
  while (true) {
    try {
      return win32.join(realpathSync.native(current), ...tail)
    } catch (error) {
      const parent = win32.dirname(current)
      if (
        !(error instanceof Error && 'code' in error && error.code === 'ENOENT') ||
        parent === current
      ) {
        return null
      }
      try {
        if (lstatSync(current, { throwIfNoEntry: false })) {
          return null
        }
      } catch {
        return null
      }
      tail.unshift(win32.basename(current))
      current = parent
    }
  }
}

function installConflict(candidate: string, installDir: string | null): boolean | null {
  if (!installDir || !candidate.trim() || !win32.isAbsolute(candidate)) {
    return false
  }
  if (isPathInsideOrEqual(win32.normalize(installDir), win32.normalize(candidate))) {
    return true
  }
  if (process.platform !== 'win32') {
    return false
  }
  const root = physicalPath(installDir)
  const target = physicalPath(candidate)
  return root && target ? isPathInsideOrEqual(root, target) : null
}

// Unknown paths are unsuitable for recommendations. Only confirmed conflicts
// justify changing a saved setting (for example, a disconnected drive may return).
export function shouldAvoidInstallPath(candidate: string, installDir: string | null): boolean {
  return installConflict(candidate, installDir) !== false
}

export function defaultWorkspaceDirOutsideInstall(
  installDir: string | null,
  windowsDriveReady = process.platform === 'win32' && existsSync('D:\\')
): string {
  const candidates = [
    isWorkbenchProduct() && windowsDriveReady
      ? win32.join('D:\\', WORKBENCH_WINDOWS_SPACE_NAME, 'workspaces')
      : null,
    isWorkbenchProduct()
      ? join(homedir(), WORKBENCH_WINDOWS_SPACE_NAME, 'workspaces')
      : getDefaultWorkspaceDir(homedir()),
    join(homedir(), 'Documents', WORKBENCH_WINDOWS_SPACE_NAME, 'workspaces')
  ].filter((candidate): candidate is string => candidate !== null)
  return candidates.find((candidate) => !shouldAvoidInstallPath(candidate, installDir)) ?? ''
}

/** A saved workspace or local worktree root inside the install directory is replaced before the next worktree is created there. */
export function relocateWorkspaceSettingsOutOfInstall(
  settings: WorkspaceSettings,
  installDir: string | null,
  windowsDriveReady?: boolean
): boolean {
  if (!installDir) {
    return false
  }
  let changed = false
  if (installConflict(settings.workspaceDir, installDir)) {
    settings.workspaceDir = defaultWorkspaceDirOutsideInstall(installDir, windowsDriveReady)
    changed = true
  }
  const hostId = LOCAL_EXECUTION_HOST_ID
  const location = settings.hostSettingOverrides?.[hostId]?.defaultWorktreeLocation
  if (location && installConflict(location, installDir)) {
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
  if (newestParent && !shouldAvoidInstallPath(newestParent, installDir)) {
    return newestParent
  }
  return shouldAvoidInstallPath(suggestedParent, installDir) ? '' : suggestedParent
}
