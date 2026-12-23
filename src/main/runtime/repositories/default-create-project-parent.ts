import { homedir } from 'node:os'
import { isAbsolute, join, win32 } from 'node:path'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getDefaultWorkspaceDir } from '../../../shared/orca-profiles/constants'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getEffectiveHostSetting } from '../../../shared/execution-host/host-setting-overrides'
import {
  isWorkbenchProduct,
  WORKBENCH_DEFAULT_WINDOWS_WORKSPACE_DIR
} from '../../startup/workbench-product'
import {
  defaultWorkspaceDirOutsideInstall,
  isPathInsideInstallDir,
  packagedWindowsInstallDir
} from './install-dir-project-location'

/** Where Create project suggests new projects on this host. Ignores the seeded workspaceDir (treating it as user intent nests projects inside the worktree root) and repo-relative ones like .orca/worktrees, which name no folder until there is a repo. */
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
  if (isPathInsideInstallDir(configured, installDir)) {
    configured = defaultWorkspaceDirOutsideInstall(installDir, context?.windowsDriveReady)
  }
  // Keep the sibling projects folder for existing profiles without rewriting their workspace.
  const workspace = normalizeRuntimePathForComparison(configured)
  const preset =
    isWorkbenchProduct() &&
    [WORKBENCH_DEFAULT_WINDOWS_WORKSPACE_DIR, 'D:\\builders-workbench\\workspaces'].find(
      (dir) => normalizeRuntimePathForComparison(dir) === workspace
    )
  if (preset) {
    const projects = win32.join(preset, '..', 'projects')
    if (!isPathInsideInstallDir(projects, installDir)) {
      return projects
    }
    configured = ''
  }
  const isUntouchedDefault =
    normalizeRuntimePathForComparison(configured) ===
    normalizeRuntimePathForComparison(getDefaultWorkspaceDir(home))
  if (
    configured &&
    (installDir ? win32.isAbsolute(configured) : isAbsolute(configured)) &&
    !isUntouchedDefault
  ) {
    return configured
  }
  return (
    [join(home, 'orca', 'projects'), join(home, 'Documents', 'monica-projects')].find(
      (candidate) => !isPathInsideInstallDir(candidate, installDir)
    ) ?? ''
  )
}
