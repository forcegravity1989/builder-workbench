import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { getDefaultWorkspaceDir } from '../../../shared/orca-profiles/constants'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getEffectiveHostSetting } from '../../../shared/execution-host/host-setting-overrides'
import { isWorkbenchProduct, WORKBENCH_WINDOWS_SPACE_NAME } from '../../startup/workbench-product'
import {
  defaultWorkspaceDirOutsideInstall,
  shouldAvoidInstallPath,
  packagedWindowsInstallDir
} from './install-dir-project-location'

/** Shared by local project creation and Monica clone dialogs. Relative worktree paths require a repository first. */
export function getDefaultCreateProjectParent(
  settings: Pick<GlobalSettings, 'hostSettingOverrides'> & { workspaceDir?: string },
  context?: { installDir: string | null; windowsDriveReady?: boolean }
): string {
  const home = homedir()
  const installDir = context ? context.installDir : packagedWindowsInstallDir()
  let configured = getEffectiveHostSetting(
    settings,
    LOCAL_EXECUTION_HOST_ID,
    'defaultWorktreeLocation',
    settings.workspaceDir ?? ''
  ).trim()
  if (shouldAvoidInstallPath(configured, installDir)) {
    configured = defaultWorkspaceDirOutsideInstall(installDir, context?.windowsDriveReady)
  }
  const windows = process.platform === 'win32' || !!installDir
  const paths =
    process.platform === 'win32' || (installDir && !posix.isAbsolute(configured)) ? win32 : posix
  const monica = isWorkbenchProduct()
  const nativeDefault =
    !monica &&
    normalizeRuntimePathForComparison(configured) ===
      normalizeRuntimePathForComparison(getDefaultWorkspaceDir(home))
  if (configured && paths.isAbsolute(configured) && !nativeDefault) {
    const leaf = paths.basename(configured)
    const sibling = monica && (windows ? leaf.toLowerCase() : leaf) === 'workspaces'
    const parent = sibling ? paths.join(paths.dirname(configured), 'projects') : configured
    if (!shouldAvoidInstallPath(parent, installDir)) {
      return parent
    }
  }
  const root = monica && windows ? WORKBENCH_WINDOWS_SPACE_NAME : 'orca'
  return (
    [
      join(home, root, 'projects'),
      join(home, 'Documents', WORKBENCH_WINDOWS_SPACE_NAME, 'projects')
    ].find((candidate) => !shouldAvoidInstallPath(candidate, installDir)) ?? ''
  )
}
